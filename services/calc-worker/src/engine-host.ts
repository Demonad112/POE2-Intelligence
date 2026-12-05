import { readFileSync } from 'node:fs';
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
  /** Refuse WASM memory growth past this (0 = uncapped). See engine-thread.ts. */
  wasmMaxBytes?: number;
  /** Respawn the thread before a job when anonymous process memory is above this (0 = off). */
  memRecycleBytes?: number;
  bootTimeoutMs?: number;
  /** Override the thread entry (tests). */
  threadUrl?: URL;
  /** Log one `[mem]` JSON line per job and around every respawn (MEM_LOG=1). */
  memLog?: boolean;
}

const MB = 1048576;
const mb = (n: number) => Math.round(n / MB);

/**
 * Anonymous resident memory of the whole process (all threads), in bytes: `RssAnon` from /proc/self/status.
 * This is what a container memory limit actually charges and what the OOM killer acts on. Plain RSS also
 * counts file-backed pages (the node binary, ~50 MB) that the kernel can drop, so it overstates pressure.
 * Falls back to RSS where /proc is unavailable.
 */
export function anonMemoryBytes(): number {
  try {
    const m = /^RssAnon:\s+(\d+)\s+kB/m.exec(readFileSync('/proc/self/status', 'utf8'));
    if (m) return Number(m[1]) * 1024;
  } catch {
    /* not Linux */
  }
  return process.memoryUsage().rss;
}

/** Process-wide memory (all threads share one address space) in MB. */
export function processMemory(): { anon: number; rss: number; heapUsed: number; external: number; arrayBuffers: number } {
  const m = process.memoryUsage();
  return {
    anon: mb(anonMemoryBytes()),
    rss: mb(m.rss),
    heapUsed: mb(m.heapUsed),
    external: mb(m.external),
    arrayBuffers: mb(m.arrayBuffers),
  };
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
  lastJsHeapBytes = 0;
  growRefusals = 0;

  constructor(private readonly opts: EngineHostOptions) {}

  private logMem(event: string, extra: Record<string, unknown> = {}): void {
    if (!this.opts.memLog) return;
    console.log(
      `[mem] ${JSON.stringify({ event, ...processMemory(), wasm: mb(this.lastHeapBytes), threadHeap: mb(this.lastJsHeapBytes), growRefusals: this.growRefusals, restarts: this.restarts, ...extra })}`
    );
  }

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
      workerData: { runtimeDir: this.opts.runtimeDir, wasmMaxBytes: this.opts.wasmMaxBytes ?? 0 },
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
    this.lastJsHeapBytes = msg.jsHeapBytes;
    this.growRefusals = msg.growRefusals;
    this.logMem('job', { id: msg.id, ok: msg.ok, ...(msg.ok ? {} : { error: msg.error.slice(0, 120) }) });
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new EngineJobError(msg.error, msg.errorKind === 'decode' ? 'decode_error' : 'engine_error'));
    if (!msg.ok && msg.errorKind === 'oom') {
      // Lua raised "not enough memory" under the cap: its state may be inconsistent, so start clean.
      this.respawn('engine out of memory under WASM cap');
    } else if (msg.heapBytes > this.opts.heapRecycleBytes) {
      this.respawn(`heap ${mb(msg.heapBytes)} MB > recycle threshold`);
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
    this.logMem('respawn-start', { reason });
    const old = this.worker;
    this.worker = null; // detach first so its exit event is ignored
    this.info = null;
    const next = (old ? old.terminate().catch(() => 0) : Promise.resolve(0))
      .then(() => this.logMem('terminated', { reason }))
      .then(() => this.spawn())
      .then(() => this.logMem('respawned', { reason }));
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
    // Check before the job too: the job about to run is what would push a high process over the limit.
    const memLimit = this.opts.memRecycleBytes ?? 0;
    if (memLimit > 0 && this.worker) {
      const anon = anonMemoryBytes();
      if (anon > memLimit) {
        this.respawn(`memory ${mb(anon)} MB > ${mb(memLimit)} MB before job`);
        await this.ready;
      }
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
