import { Worker } from 'node:worker_threads';
import type { EngineInitInfo } from '@poe2-intel/engine';
import type { EngineJob, ThreadMessage } from './engine-thread.js';

export class EngineJobError extends Error {
  constructor(
    message: string,
    readonly code: 'calc_timeout' | 'engine_crashed' | 'decode_error' | 'engine_error' | 'engine_unavailable'
  ) {
    super(message);
    this.name = 'EngineJobError';
  }
}

export interface EngineHostOptions {
  runtimeDir: string;
  /** Wall-clock limit per job; the thread is terminated and respawned when exceeded. */
  timeoutMs: number;
  /** Respawn the thread between jobs once WASM memory grows past this. */
  heapRecycleBytes: number;
  bootTimeoutMs?: number;
  /** Override the thread entry (tests). */
  threadUrl?: URL;
}

interface Pending {
  id: number;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * Owns one engine worker thread and runs one job at a time on it (callers serialize).
 * Recovers from timeouts, crashes and heap growth by terminating and respawning the thread.
 */
export class EngineHost {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private pending: Pending | null = null;
  private nextId = 1;
  private closed = false;
  info: EngineInitInfo | null = null;
  restarts = 0;
  lastRestartReason: string | null = null;
  lastHeapBytes = 0;

  constructor(private readonly opts: EngineHostOptions) {}

  private get threadUrl(): URL {
    return this.opts.threadUrl ?? new URL('./engine-thread.js', import.meta.url);
  }

  /** Boot the first thread. Rejects if the engine cannot start at all. */
  async start(): Promise<EngineInitInfo> {
    this.ready = this.spawn();
    await this.ready;
    return this.info!;
  }

  get isReady(): boolean {
    return this.worker !== null && this.info !== null;
  }

  private spawn(): Promise<void> {
    const worker = new Worker(this.threadUrl, {
      workerData: { runtimeDir: this.opts.runtimeDir },
      // The JS heap stays tiny (the engine lives in WASM linear memory + MEMFS buffers), so cap
      // V8's young generation to keep the thread's overhead low on 512 MB instances.
      resourceLimits: { maxYoungGenerationSizeMb: 4 },
    });
    this.worker = worker;
    return new Promise<void>((resolve, reject) => {
      let booted = false;
      const bootTimer = setTimeout(() => {
        if (booted) return;
        void worker.terminate();
        reject(new EngineJobError('Engine thread boot timed out.', 'engine_unavailable'));
      }, this.opts.bootTimeoutMs ?? 120_000);

      worker.on('message', (msg: ThreadMessage) => {
        if (msg.type === 'ready') {
          booted = true;
          clearTimeout(bootTimer);
          this.info = { ...(msg.info as EngineInitInfo) };
          resolve();
          return;
        }
        if (msg.type === 'boot-error') {
          clearTimeout(bootTimer);
          reject(new EngineJobError(`Engine boot failed: ${msg.error}`, 'engine_unavailable'));
          return;
        }
        if (msg.type === 'result') this.onResult(worker, msg);
      });

      const onDeath = (reason: string) => {
        if (worker !== this.worker) return; // intentionally replaced; ignore
        clearTimeout(bootTimer);
        if (!booted) {
          reject(new EngineJobError(`Engine thread died during boot: ${reason}`, 'engine_unavailable'));
          return;
        }
        this.failPending(new EngineJobError(`PoB2 engine crashed (${reason}); it has been restarted.`, 'engine_crashed'));
        this.respawn(`crash: ${reason}`);
      };
      worker.on('error', (err) => onDeath(err?.message ?? 'error'));
      worker.on('exit', (code) => onDeath(`exit ${code}`));
    });
  }

  private onResult(worker: Worker, msg: Extract<ThreadMessage, { type: 'result' }>): void {
    if (worker !== this.worker || !this.pending || this.pending.id !== msg.id) return;
    const p = this.pending;
    this.pending = null;
    clearTimeout(p.timer);
    this.lastHeapBytes = msg.heapBytes;
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new EngineJobError(msg.error, msg.errorKind === 'decode' ? 'decode_error' : 'engine_error'));
    if (msg.heapBytes > this.opts.heapRecycleBytes) {
      this.respawn(`heap ${Math.round(msg.heapBytes / 1048576)} MB > recycle threshold`);
    }
  }

  private failPending(err: Error): void {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    this.pending.reject(err);
    this.pending = null;
  }

  private respawn(reason: string): void {
    if (this.closed) return;
    this.restarts += 1;
    this.lastRestartReason = reason;
    const old = this.worker;
    this.worker = null; // detach first so its exit event is ignored
    this.info = null;
    const next = (old ? old.terminate().catch(() => 0) : Promise.resolve(0)).then(() => this.spawn());
    this.ready = next;
    next.catch((e) => {
      console.error('[calc-worker] engine respawn failed:', e?.message ?? e);
    });
  }

  async run(job: EngineJob): Promise<unknown> {
    if (this.closed) throw new EngineJobError('Engine host closed.', 'engine_unavailable');
    try {
      await this.ready;
    } catch {
      // Last respawn failed: try once more before giving up on this job.
      this.ready = this.spawn();
      await this.ready.catch((e) => {
        throw new EngineJobError(`PoB2 engine unavailable: ${e?.message ?? e}`, 'engine_unavailable');
      });
    }
    const worker = this.worker;
    if (!worker) throw new EngineJobError('PoB2 engine unavailable.', 'engine_unavailable');
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending?.id !== id) return;
        this.pending = null;
        reject(new EngineJobError(`PoB2 calc exceeded ${this.opts.timeoutMs} ms and was aborted.`, 'calc_timeout'));
        this.respawn('timeout');
      }, this.opts.timeoutMs);
      this.pending = { id, resolve, reject, timer };
      worker.postMessage({ id, job });
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.failPending(new EngineJobError('Engine host closed.', 'engine_unavailable'));
    const w = this.worker;
    this.worker = null;
    await w?.terminate();
  }
}
