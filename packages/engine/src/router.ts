import type { CalcResult } from '@poe2-intel/core';
import type {
  CalcEngineAdapter,
  EngineBackendKind,
  EngineCalcOptions,
  EngineInitInfo,
  EngineProgress,
  EngineSetConfigOptions,
} from './types.js';

export type EngineRouteMode = 'browser-wasm' | 'remote-native' | 'auto';

export interface EngineRouterOptions {
  local: CalcEngineAdapter;
  remote?: CalcEngineAdapter | null;
  mode?: EngineRouteMode;
}

export class EngineRouter implements CalcEngineAdapter {
  private local: CalcEngineAdapter;
  private remote: CalcEngineAdapter | null;
  private mode: EngineRouteMode;
  private activeKind: EngineBackendKind;
  public lastFallbackReason: string | null = null;

  constructor(options: EngineRouterOptions) {
    this.local = options.local;
    this.remote = options.remote ?? null;
    this.mode = options.mode ?? 'browser-wasm';
    this.activeKind = this.local.kind;
  }

  get kind(): EngineBackendKind {
    return this.activeKind;
  }

  configure(opts: { remote?: CalcEngineAdapter | null; mode?: EngineRouteMode }): void {
    if (opts.remote !== undefined) this.remote = opts.remote;
    if (opts.mode !== undefined) this.mode = opts.mode;
    this.lastFallbackReason = null;
  }

  private preferRemote(heavy = false): boolean {
    if (!this.remote) return false;
    if (this.mode === 'remote-native') return true;
    if (this.mode === 'auto' && heavy) return true;
    return false;
  }

  async init(opts?: { onProgress?: (p: EngineProgress) => void }): Promise<EngineInitInfo> {
    if (this.preferRemote(false) && this.remote) {
      try {
        const info = await this.remote.init(opts);
        this.activeKind = this.remote.kind;
        this.lastFallbackReason = null;
        return info;
      } catch (e: any) {
        this.lastFallbackReason = `Remote worker unavailable (${e?.message ?? 'unreachable'}); fell back to local WASM.`;
      }
    }
    const info = await this.local.init(opts);
    this.activeKind = this.local.kind;
    return info;
  }

  async calc(codeOrXml: string, opts: EngineCalcOptions = {}): Promise<CalcResult> {
    const heavy = Boolean(opts.groups);
    if (this.preferRemote(heavy) && this.remote) {
      try {
        const res = await this.remote.calc(codeOrXml, opts);
        this.activeKind = this.remote.kind;
        this.lastFallbackReason = null;
        return res;
      } catch (e: any) {
        this.lastFallbackReason = `Remote worker failed (${e?.message ?? 'error'}); fell back to local WASM.`;
      }
    }
    const res = await this.local.calc(codeOrXml, opts);
    this.activeKind = this.local.kind;
    return res;
  }

  async setConfig(opts: EngineSetConfigOptions = {}): Promise<CalcResult> {
    if (this.activeKind === 'remote-native' && this.remote) {
      try {
        return await this.remote.setConfig(opts);
      } catch (e: any) {
        this.lastFallbackReason = `Remote setConfig failed (${e?.message ?? 'error'}); fell back to local WASM.`;
      }
    }
    this.activeKind = this.local.kind;
    return await this.local.setConfig(opts);
  }

  async setFullDps(indexes: number[], opts?: { export?: boolean }): Promise<CalcResult> {
    if (this.activeKind === 'remote-native' && this.remote) {
      try {
        return await this.remote.setFullDps(indexes, opts);
      } catch (e: any) {
        this.lastFallbackReason = `Remote setFullDps failed (${e?.message ?? 'error'}); fell back to local WASM.`;
      }
    }
    this.activeKind = this.local.kind;
    return await this.local.setFullDps(indexes, opts);
  }

  async measure(specs: Array<{ key: string; values?: number[] }>): Promise<{ measured: any[]; ms?: number }> {
    if (this.activeKind === 'remote-native' && this.remote) {
      try {
        return await this.remote.measure(specs);
      } catch (e: any) {
        this.lastFallbackReason = `Remote measure failed (${e?.message ?? 'error'}); fell back to local WASM.`;
      }
    }
    this.activeKind = this.local.kind;
    return await this.local.measure(specs);
  }

  getInfo(): EngineInitInfo | null {
    return this.activeKind === 'remote-native' && this.remote ? this.remote.getInfo() : this.local.getInfo();
  }
}
