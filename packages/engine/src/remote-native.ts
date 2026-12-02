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
  token?: string;
  timeoutMs?: number;
}

export class RemoteNativeEngine implements CalcEngineAdapter {
  readonly kind = 'remote-native' as const;
  private readonly endpoint: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private info: EngineInitInfo | null = null;

  constructor(options: RemoteNativeEngineOptions) {
    this.endpoint = options.endpoint.trim().replace(/\/+$/, '');
    this.token = (options.token ?? '').trim();
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  private async request<T>(path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (this.token) headers['Authorization'] = `Bearer ${this.token}`;

      const res = await fetch(`${this.endpoint}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const text = await res.text();
      let parsed: any = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = { error: text };
      }
      if (!res.ok) {
        throw new Error(parsed?.error || `Remote engine HTTP ${res.status}`);
      }
      return parsed as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async init(opts: { onProgress?: (p: EngineProgress) => void } = {}): Promise<EngineInitInfo> {
    const t0 = performance.now();
    opts.onProgress?.({ phase: 'remote-health', message: `Connecting to remote calc worker (${this.endpoint})...` });
    const health = await this.request<{ ok: boolean; pobVersion: string; pinCommit: string; bootMs?: number }>(
      '/health',
      'GET'
    );
    if (!health?.ok) {
      throw new Error('Remote calc worker health check returned not-ok.');
    }
    this.info = {
      backend: 'remote-native',
      pobVersion: health.pobVersion,
      pinCommit: health.pinCommit,
      bootMs: Math.round(performance.now() - t0),
    };
    return this.info;
  }

  async calc(codeOrXml: string, opts: EngineCalcOptions = {}): Promise<CalcResult> {
    const res = await this.request<CalcResult>('/v1/calc', 'POST', { codeOrXml, opts });
    return res;
  }

  async setConfig(opts: EngineSetConfigOptions = {}): Promise<CalcResult> {
    return await this.request<CalcResult>('/v1/set-config', 'POST', { opts });
  }

  async setFullDps(indexes: number[], opts: { export?: boolean } = {}): Promise<CalcResult> {
    return await this.request<CalcResult>('/v1/set-full-dps', 'POST', { indexes, opts });
  }

  async measure(specs: Array<{ key: string; values?: number[] }>): Promise<{ measured: any[]; ms?: number }> {
    return await this.request<{ measured: any[]; ms?: number }>('/v1/measure', 'POST', { specs });
  }

  getInfo(): EngineInitInfo | null {
    return this.info;
  }
}
