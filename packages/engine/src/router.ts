import type { CalcResult } from '@poe2-intel/core';
import type {
  CalcEngineAdapter,
  EngineBackendKind,
  EngineCalcOptions,
  EngineInitInfo,
  EngineProgress,
  EngineSetConfigOptions,
} from './types.js';
import { RemoteHttpError, type RemoteHealth } from './remote-native.js';

/**
 * - `browser-wasm`: never use the remote worker.
 * - `auto` (Hybrid): heavy batch calcs (`opts.heavy` / `opts.groups`) go remote when the worker is healthy;
 *   everything else stays local. With the latency gate on (default), `heavy` calcs go remote only while the
 *   remote is measurably faster than local: a CPU-throttled host (Render Free, 0.15 vCPU) is ~9x slower than
 *   a desktop browser, so offloading there would make batch runs slower, not faster.
 * - `remote`: every calc goes remote first, local on failure. `remote-native` is the legacy name.
 */
export type EngineRouteMode = 'browser-wasm' | 'auto' | 'remote' | 'remote-native';

export type RemoteStatus = 'none' | 'waking' | 'ready' | 'offline' | 'pin-mismatch';

/** Remote adapter the router can health-probe (RemoteNativeEngine satisfies this). */
export interface ProbeableRemote extends CalcEngineAdapter {
  health(timeoutMs?: number): Promise<RemoteHealth>;
}

export interface EngineRouterOptions {
  local: CalcEngineAdapter;
  remote?: ProbeableRemote | null;
  mode?: EngineRouteMode;
  /** Local pinned PoB2 commit. A remote reporting a different pin is never used (parity rule). */
  expectedPinCommit?: string;
  /** How long a successful health check keeps the remote eligible for hybrid routing. */
  healthTtlMs?: number;
  /** Timeout for background warm-up probes (Free-tier cold start is 30-60 s). */
  warmTimeoutMs?: number;
  /** Auto mode: route `heavy` calcs remote only when remote is faster than local. Default true. */
  latencyGate?: boolean;
  /** Remote must beat local by this factor (remoteMs < localMs * ratio) to get heavy work. Default 0.8. */
  remoteWinRatio?: number;
  /** Probe the remote with a heavy calc only once local heavy calcs take at least this long. Default 1500. */
  probeMinLocalMs?: number;
  /** A remote judged too slow is re-probed after this long. Default 10 min. */
  remoteSampleTtlMs?: number;
  /** Clock for latency measurement (tests inject a fake). */
  now?: () => number;
}

/** Heavy-calc wall times (EWMA, ms) the latency gate compares. */
export interface RouterLatency {
  localMs: number | null;
  remoteMs: number | null;
}

export interface RouterStatus {
  mode: EngineRouteMode;
  remote: RemoteStatus;
  lastBackend: EngineBackendKind;
  lastFallbackReason: string | null;
  remoteHealth: RemoteHealth | null;
  latency: RouterLatency;
}

const EWMA_ALPHA = 0.3;
const ewma = (prev: number | null, sample: number) => (prev === null ? sample : prev + EWMA_ALPHA * (sample - prev));
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export class EngineRouter implements CalcEngineAdapter {
  private local: CalcEngineAdapter;
  private remote: ProbeableRemote | null;
  private mode: EngineRouteMode;
  private activeKind: EngineBackendKind;
  private readonly expectedPinCommit?: string;
  private readonly healthTtlMs: number;
  private readonly warmTimeoutMs: number;
  private remoteStatus: RemoteStatus = 'none';
  private remoteHealthyAt = 0;
  private remoteHealth: RemoteHealth | null = null;
  private warming: Promise<RemoteStatus> | null = null;
  private listeners = new Set<(s: RouterStatus) => void>();
  /** Last full calc, replayed locally if a stateful op has to fall back from remote. */
  private lastCalc: { codeOrXml: string; opts: EngineCalcOptions } | null = null;
  private localHasLastBuild = false;
  public lastFallbackReason: string | null = null;
  private readonly latencyGate: boolean;
  private readonly remoteWinRatio: number;
  private readonly probeMinLocalMs: number;
  private readonly remoteSampleTtlMs: number;
  private readonly now: () => number;
  private localHeavyMs: number | null = null;
  private remoteHeavyMs: number | null = null;
  private remoteSampledAt = 0;

  constructor(options: EngineRouterOptions) {
    this.local = options.local;
    this.remote = options.remote ?? null;
    this.mode = options.mode ?? 'browser-wasm';
    this.activeKind = this.local.kind;
    this.expectedPinCommit = options.expectedPinCommit;
    this.healthTtlMs = options.healthTtlMs ?? 5 * 60_000;
    this.warmTimeoutMs = options.warmTimeoutMs ?? 90_000;
    this.latencyGate = options.latencyGate ?? true;
    this.remoteWinRatio = options.remoteWinRatio ?? 0.8;
    this.probeMinLocalMs = options.probeMinLocalMs ?? 1500;
    this.remoteSampleTtlMs = options.remoteSampleTtlMs ?? 10 * 60_000;
    this.now = options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  }

  get kind(): EngineBackendKind {
    return this.activeKind;
  }

  getStatus(): RouterStatus {
    return {
      mode: this.mode,
      remote: this.remote ? this.remoteStatus : 'none',
      lastBackend: this.activeKind,
      lastFallbackReason: this.lastFallbackReason,
      remoteHealth: this.remoteHealth,
      latency: { localMs: this.localHeavyMs, remoteMs: this.remoteHeavyMs },
    };
  }

  subscribe(fn: (s: RouterStatus) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const s = this.getStatus();
    for (const fn of this.listeners) {
      try {
        fn(s);
      } catch {
        /* listener errors must not break routing */
      }
    }
  }

  configure(opts: { remote?: ProbeableRemote | null; mode?: EngineRouteMode }): void {
    if (opts.remote !== undefined) {
      this.remote = opts.remote;
      this.remoteStatus = 'none';
      this.remoteHealthyAt = 0;
      this.remoteHealth = null;
      this.warming = null;
      this.remoteHeavyMs = null;
      this.remoteSampledAt = 0;
    }
    if (opts.mode !== undefined) this.mode = opts.mode;
    this.lastFallbackReason = null;
    this.emit();
  }

  private get remoteMode(): boolean {
    return this.mode === 'remote' || this.mode === 'remote-native';
  }

  private remoteFresh(): boolean {
    return this.remoteStatus === 'ready' && Date.now() - this.remoteHealthyAt < this.healthTtlMs;
  }

  /**
   * Probe the remote worker in the background. Safe to call repeatedly; concurrent calls share one probe.
   * Resolves with the resulting status and never rejects.
   */
  warmRemote(timeoutMs = this.warmTimeoutMs): Promise<RemoteStatus> {
    const remote = this.remote;
    if (!remote || this.mode === 'browser-wasm') return Promise.resolve('none');
    if (this.remoteStatus === 'pin-mismatch') return Promise.resolve('pin-mismatch');
    if (this.warming) return this.warming;
    this.remoteStatus = 'waking';
    this.emit();
    this.warming = remote
      .health(timeoutMs)
      .then((h) => {
        if (remote !== this.remote) return this.remoteStatus;
        this.remoteHealth = h;
        if (this.expectedPinCommit && h.pinCommit !== this.expectedPinCommit) {
          this.remoteStatus = 'pin-mismatch';
          this.lastFallbackReason = `Remote worker runs PoB2 pin ${h.pinCommit.slice(0, 8)}, expected ${this.expectedPinCommit.slice(0, 8)}; using browser WASM only.`;
        } else {
          this.remoteStatus = 'ready';
          this.remoteHealthyAt = Date.now();
        }
        return this.remoteStatus;
      })
      .catch((e: any) => {
        if (remote !== this.remote) return this.remoteStatus;
        this.remoteStatus = 'offline';
        this.lastFallbackReason = `Remote worker unavailable (${e?.message ?? 'unreachable'}); using browser WASM.`;
        return this.remoteStatus;
      })
      .finally(() => {
        if (remote === this.remote) this.warming = null;
        this.emit();
      });
    return this.warming;
  }

  /** Decide whether this calc should go remote. May start a background warm-up as a side effect. */
  private async shouldUseRemote(opts: EngineCalcOptions): Promise<boolean> {
    if (!this.remote || this.mode === 'browser-wasm' || this.remoteStatus === 'pin-mismatch') return false;
    const wantsRemote = this.remoteMode || Boolean(opts.heavy || opts.groups);
    if (!wantsRemote) return false;
    if (this.remoteFresh()) return this.remoteMode || opts.groups ? true : this.remoteWinsLatency();
    if (this.remoteMode && this.remoteStatus !== 'offline') {
      // Server-first: wait for the probe (bounded by warmTimeoutMs) instead of silently going local.
      return (await this.warmRemote()) === 'ready';
    }
    // Hybrid (or recently offline): don't block the user on a cold start; compute locally and wake it.
    void this.warmRemote();
    return false;
  }

  /** Latency gate for auto-mode heavy calcs: measure local first, probe remote only if local is slow. */
  private remoteWinsLatency(): boolean {
    if (!this.latencyGate) return true;
    const local = this.localHeavyMs;
    if (local === null || local < this.probeMinLocalMs) return false;
    const remote = this.remoteHeavyMs;
    if (remote === null || this.now() - this.remoteSampledAt > this.remoteSampleTtlMs) return true; // probe
    if (remote < local * this.remoteWinRatio) return true;
    const note = Number.isFinite(remote)
      ? `Kept heavy calcs in the browser: calc worker ${secs(remote)}/calc vs browser ${secs(local)}.`
      : `Kept heavy calcs in the browser: calc worker failed its last probe; retrying in ${Math.round(this.remoteSampleTtlMs / 60_000)} min.`;
    if (this.lastFallbackReason !== note) {
      this.lastFallbackReason = note;
      this.emit();
    }
    return false;
  }

  private noteRemoteFailure(e: any, what: string): void {
    if (e instanceof RemoteHttpError && e.isBackpressure) {
      this.lastFallbackReason = `Remote worker declined ${what} (${e.status}${e.code ? ` ${e.code}` : ''}: ${e.message}); ran locally.`;
    } else {
      // Network error or timeout: stop routing to it until a fresh probe succeeds.
      this.remoteStatus = 'offline';
      this.remoteHealthyAt = 0;
      this.lastFallbackReason = `Remote worker failed ${what} (${e?.message ?? 'error'}); fell back to local WASM.`;
    }
    this.emit();
  }

  async init(opts?: { onProgress?: (p: EngineProgress) => void }): Promise<EngineInitInfo> {
    if (this.remote && this.remoteMode) {
      const status = await this.warmRemote();
      if (status === 'ready') {
        try {
          const info = await this.remote.init(opts);
          this.activeKind = this.remote.kind;
          this.emit();
          return info;
        } catch (e: any) {
          this.noteRemoteFailure(e, 'init');
        }
      }
    } else if (this.remote && this.mode === 'auto') {
      void this.warmRemote();
    }
    const info = await this.local.init(opts);
    this.activeKind = this.local.kind;
    this.emit();
    return info;
  }

  async calc(codeOrXml: string, opts: EngineCalcOptions = {}): Promise<CalcResult> {
    this.lastCalc = { codeOrXml, opts };
    if (this.remote && (await this.shouldUseRemote(opts))) {
      try {
        const t0 = this.now();
        const res = await this.remote.calc(codeOrXml, opts);
        if (opts.heavy) {
          this.remoteHeavyMs = ewma(this.remoteHeavyMs, this.now() - t0);
          this.remoteSampledAt = this.now();
        }
        this.activeKind = this.remote.kind;
        this.remoteHealthyAt = Date.now();
        this.localHasLastBuild = false;
        this.emit();
        return res;
      } catch (e: any) {
        this.noteRemoteFailure(e, 'calc');
        // A failed or timed-out heavy probe counts as "slower than local" until the sample expires,
        // so Hybrid mode does not keep paying a full timeout per trial against a struggling worker.
        if (opts.heavy && !this.remoteMode && !(e instanceof RemoteHttpError && e.isBackpressure)) {
          this.remoteHeavyMs = Number.POSITIVE_INFINITY;
          this.remoteSampledAt = this.now();
        }
      }
    }
    const t0 = this.now();
    const res = await this.local.calc(codeOrXml, opts);
    if (opts.heavy) this.localHeavyMs = ewma(this.localHeavyMs, this.now() - t0);
    this.activeKind = this.local.kind;
    this.localHasLastBuild = true;
    this.emit();
    return res;
  }

  /** Stateful ops follow whichever backend ran the last calc; a local fallback first reloads that build locally. */
  private async statefulOp<T>(what: string, remoteFn: () => Promise<T>, localFn: () => Promise<T>): Promise<T> {
    if (this.activeKind === 'remote-wasm' && this.remote) {
      try {
        return await remoteFn();
      } catch (e: any) {
        this.noteRemoteFailure(e, what);
      }
    }
    if (!this.localHasLastBuild && this.lastCalc) {
      await this.local.calc(this.lastCalc.codeOrXml, this.lastCalc.opts);
      this.localHasLastBuild = true;
    }
    this.activeKind = this.local.kind;
    this.emit();
    return await localFn();
  }

  async setConfig(opts: EngineSetConfigOptions = {}): Promise<CalcResult> {
    return this.statefulOp(
      'setConfig',
      () => this.remote!.setConfig(opts),
      () => this.local.setConfig(opts)
    );
  }

  async setFullDps(indexes: number[], opts?: { export?: boolean }): Promise<CalcResult> {
    return this.statefulOp(
      'setFullDps',
      () => this.remote!.setFullDps(indexes, opts),
      () => this.local.setFullDps(indexes, opts)
    );
  }

  async measure(specs: Array<{ key: string; values?: number[] }>): Promise<{ measured: any[]; ms?: number }> {
    return this.statefulOp(
      'measure',
      () => this.remote!.measure(specs),
      () => this.local.measure(specs)
    );
  }

  getInfo(): EngineInitInfo | null {
    return this.activeKind === 'remote-wasm' && this.remote ? this.remote.getInfo() : this.local.getInfo();
  }
}
