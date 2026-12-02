import type { CalcResult } from '@poe2-intel/core';
import type {
  CalcEngineAdapter,
  EngineCalcOptions,
  EngineInitInfo,
  EngineProgress,
  EngineSetConfigOptions,
} from './types.js';

export interface BrowserWasmEngineOptions {
  /** Base URL where disco-pob-calc dist files are served (default: '/pob-calc/'). */
  baseUrl?: string;
}

export class BrowserWasmEngine implements CalcEngineAdapter {
  readonly kind = 'browser-wasm' as const;
  private readonly baseUrl: string;
  private mod: any = null;
  private info: EngineInitInfo | null = null;

  constructor(options: BrowserWasmEngineOptions = {}) {
    const raw = options.baseUrl ?? '/pob-calc/';
    this.baseUrl = raw.endsWith('/') ? raw : `${raw}/`;
  }

  private async loadModule(): Promise<any> {
    if (!this.mod) {
      const url = new URL(`${this.baseUrl}pob-calc.js`, globalThis.location.href).href;
      // Dynamic runtime import of same-origin vendored disco-pob-calc ESM wrapper
      this.mod = await (new Function('u', 'return import(u)') as (u: string) => Promise<any>)(url);
    }
    return this.mod;
  }

  async init(opts: { onProgress?: (p: EngineProgress) => void } = {}): Promise<EngineInitInfo> {
    if (this.info) return this.info;
    const t0 = performance.now();
    const m = await this.loadModule();
    const res = await m.init({
      baseUrl: new URL(this.baseUrl, globalThis.location.href).href,
      onProgress: opts.onProgress,
    });
    this.info = {
      backend: 'browser-wasm',
      pobVersion: String(res.pobVersion ?? '0.23.1'),
      pinCommit: String(res.pinCommit ?? '7d6f530cbdab20389ff8bc6ba97a37ac27f74e41'),
      bootMs: Math.round(performance.now() - t0),
      wasmHeapBytes: typeof res.wasmHeapBytes === 'number' ? res.wasmHeapBytes : undefined,
    };
    return this.info;
  }

  async calc(codeOrXml: string, opts: EngineCalcOptions = {}): Promise<CalcResult> {
    const m = await this.loadModule();
    if (!this.info) await this.init();
    const res = await m.calc(codeOrXml, {
      groups: Boolean(opts.groups),
      autoConfig: opts.autoConfig ?? false,
      overrides: opts.overrides ?? null,
      fullDps: opts.fullDps ?? 'export',
      export: opts.export ?? false,
    });
    return {
      ...res,
      pobVersion: res.pobVersion ?? this.info!.pobVersion,
      pinCommit: res.pinCommit ?? this.info!.pinCommit,
      provenance: opts.autoConfig ? 'auto-configured' : opts.overrides ? 'scenario' : 'live',
    };
  }

  async setConfig(opts: EngineSetConfigOptions = {}): Promise<CalcResult> {
    const m = await this.loadModule();
    if (!this.info) await this.init();
    const res = await m.setConfig({
      autoConfig: opts.autoConfig ?? false,
      overrides: opts.overrides ?? {},
      trials: opts.trials ?? 0,
      catalog: opts.catalog ?? false,
      deltas: opts.deltas ?? false,
      export: opts.export ?? false,
    });
    return {
      ...res,
      pobVersion: res.pobVersion ?? this.info!.pobVersion,
      pinCommit: res.pinCommit ?? this.info!.pinCommit,
      provenance: 'scenario',
    };
  }

  async setFullDps(indexes: number[], opts: { export?: boolean } = {}): Promise<CalcResult> {
    const m = await this.loadModule();
    if (!this.info) await this.init();
    const res = await m.setFullDps(indexes, { export: opts.export ?? false });
    return {
      ...res,
      pobVersion: res.pobVersion ?? this.info!.pobVersion,
      pinCommit: res.pinCommit ?? this.info!.pinCommit,
      provenance: 'scenario',
    };
  }

  async measure(specs: Array<{ key: string; values?: number[] }>): Promise<{ measured: any[]; ms?: number }> {
    const m = await this.loadModule();
    if (!this.info) await this.init();
    return await m.measure(specs);
  }

  getInfo(): EngineInitInfo | null {
    return this.info;
  }
}
