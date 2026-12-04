import type { CalcResult } from '@poe2-intel/core';
import type {
  CalcEngineAdapter,
  EngineCalcOptions,
  EngineInitInfo,
  EngineProgress,
  EngineSetConfigOptions,
} from './types.js';

export interface RemoteNativeEngineOptions {
  endpoint: string;
  /** Optional Bearer token. Only meaningful for private deployments: a token held by a public web page is not secret. */
  token?: string;
  /** Per-request timeout for calc calls. */
  timeoutMs?: number;
}

/** Shape of the calc-worker's GET /health response. */
export interface RemoteHealth {
  ok: boolean;
  backend?: string;
  served?: string;
  pobVersion: string;
  pinCommit: string;
  bootMs?: number;
  queueDepth?: number;
  allowGroups?: boolean;
  authRequired?: boolean;
  uptimeS?: number;
}

/**
 * Build state the worker replays before a stateful op. The worker is shared by many clients,
 * so it never trusts "whatever build was loaded last": every stateful request carries its build.
 */
export interface RemoteSessionState {
  codeOrXml: string;
  calcOpts: Omit<EngineCalcOptions, 'heavy'>;
  setConfig?: EngineSetConfigOptions;
  setFullDps?: { indexes: number[]; opts?: { export?: boolean } };
}

export class RemoteHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
    this.name = 'RemoteHttpError';
  }

  /** Worker is up but declined this job (busy, rate-limited, or unsupported on this tier). */
  get isBackpressure(): boolean {
    return this.status === 429 || this.status === 503 || this.status === 422;
  }
}

function stripHint(opts: EngineCalcOptions): Omit<EngineCalcOptions, 'heavy'> {
  const { heavy: _heavy, ...rest } = opts;
  return rest;
}

/**
 * Client for the POE2 Intelligence calc-worker (services/calc-worker). The worker runs the same
 * pinned disco-pob-calc WASM as the browser, in Node, so results carry `engineBackend: 'remote-wasm'`.
 * (Class name kept for API compatibility.)
 */
export class RemoteNativeEngine implements CalcEngineAdapter {
  readonly kind = 'remote-wasm' as const;
  private readonly endpoint: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private info: EngineInitInfo | null = null;
  private lastHealth: RemoteHealth | null = null;
  private state: RemoteSessionState | null = null;

  constructor(options: RemoteNativeEngineOptions) {
    this.endpoint = options.endpoint.trim().replace(/\/+$/, '');
    this.token = (options.token ?? '').trim();
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  get url(): string {
    return this.endpoint;
  }

  private async request<T>(path: string, method: 'GET' | 'POST', body?: unknown, timeoutMs = this.timeoutMs): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (this.token) headers['Authorization'] = `Bearer ${this.token}`;

      let res: Response;
      try {
        res = await fetch(`${this.endpoint}${path}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
      } catch (e: any) {
        if (controller.signal.aborted) throw new Error(`Remote calc worker timed out after ${timeoutMs}ms`);
        throw e;
      }
      const text = await res.text();
      let parsed: any = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = { error: text };
      }
      if (!res.ok) {
        throw new RemoteHttpError(parsed?.error || `Remote engine HTTP ${res.status}`, res.status, parsed?.code);
      }
      return parsed as T;
    } finally {
      clearTimeout(timer);
    }
  }

  /** GET /health. A Free-tier Render service can take 30-60 s to wake, so callers warming it pass a long timeout. */
  async health(timeoutMs = this.timeoutMs): Promise<RemoteHealth> {
    const health = await this.request<RemoteHealth>('/health', 'GET', undefined, timeoutMs);
    if (!health?.ok) {
      throw new Error('Remote calc worker health check returned not-ok.');
    }
    this.lastHealth = health;
    return health;
  }

  getHealth(): RemoteHealth | null {
    return this.lastHealth;
  }

  async init(opts: { onProgress?: (p: EngineProgress) => void; timeoutMs?: number } = {}): Promise<EngineInitInfo> {
    const t0 = performance.now();
    opts.onProgress?.({ phase: 'remote-health', message: `Connecting to remote calc worker (${this.endpoint})...` });
    const health = await this.health(opts.timeoutMs);
    this.info = {
      backend: 'remote-wasm',
      pobVersion: health.pobVersion,
      pinCommit: health.pinCommit,
      bootMs: Math.round(performance.now() - t0),
    };
    return this.info;
  }

  private tag(res: CalcResult): CalcResult {
    return { ...res, engineBackend: 'remote-wasm' };
  }

  async calc(codeOrXml: string, opts: EngineCalcOptions = {}): Promise<CalcResult> {
    const calcOpts = stripHint(opts);
    if (calcOpts.groups && this.lastHealth?.allowGroups === false) {
      throw new RemoteHttpError('Remote worker tier does not run groups:true calcs.', 422, 'groups_disabled');
    }
    const res = await this.request<CalcResult>('/v1/calc', 'POST', { codeOrXml, opts: calcOpts });
    this.state = { codeOrXml, calcOpts };
    return this.tag(res);
  }

  private requireState(op: string): RemoteSessionState {
    if (!this.state) {
      throw new Error(`Remote ${op} requires a prior calc() on this client.`);
    }
    return this.state;
  }

  async setConfig(opts: EngineSetConfigOptions = {}): Promise<CalcResult> {
    const state = this.requireState('setConfig');
    const res = await this.request<CalcResult>('/v1/set-config', 'POST', { state, opts });
    this.state = { ...state, setConfig: opts };
    return this.tag(res);
  }

  async setFullDps(indexes: number[], opts: { export?: boolean } = {}): Promise<CalcResult> {
    const state = this.requireState('setFullDps');
    const res = await this.request<CalcResult>('/v1/set-full-dps', 'POST', { state, indexes, opts });
    this.state = { ...state, setFullDps: { indexes, opts } };
    return this.tag(res);
  }

  async measure(specs: Array<{ key: string; values?: number[] }>): Promise<{ measured: any[]; ms?: number }> {
    const state = this.requireState('measure');
    return await this.request<{ measured: any[]; ms?: number }>('/v1/measure', 'POST', { state, specs });
  }

  getInfo(): EngineInitInfo | null {
    return this.info;
  }
}
