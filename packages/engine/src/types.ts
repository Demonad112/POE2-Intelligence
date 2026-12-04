import type { CalcResult } from '@poe2-intel/core';

/** PoB2 runtime this build of the app is pinned to (must equal apps/web/public/pob-calc/manifest.json; see engine tests). */
export const PINNED_POB2 = {
  version: '0.23.1',
  commit: '7d6f530cbdab20389ff8bc6ba97a37ac27f74e41',
} as const;

/**
 * Which runtime executed a calculation. All three run the same pinned disco-pob-calc WASM;
 * `remote-wasm` is the Node WASM engine running on the Render calc-worker.
 */
export type EngineBackendKind = 'browser-wasm' | 'node-wasm' | 'remote-wasm';

export interface EngineProgress {
  phase: string;
  loaded?: number;
  total?: number;
  message?: string;
}

export interface EngineInitInfo {
  backend: EngineBackendKind;
  pobVersion: string;
  pinCommit: string;
  bootMs: number;
  wasmHeapBytes?: number;
}

export interface EngineCalcOptions {
  groups?: boolean;
  autoConfig?: boolean | 'apply' | 'suggest';
  overrides?: Record<string, boolean | number | string> | null;
  fullDps?: 'all' | 'export';
  export?: boolean;
  /**
   * Routing hint only (never sent to PoB2): marks a calc as part of a long batch
   * (optimizer/recommender/trade sweeps) that the router may offload to the remote worker.
   */
  heavy?: boolean;
}

export interface EngineSetConfigOptions {
  autoConfig?: boolean | 'apply' | 'suggest';
  overrides?: Record<string, boolean | number | string> | null;
  trials?: number;
  catalog?: boolean;
  deltas?: boolean;
  export?: boolean;
}

export interface CalcEngineAdapter {
  readonly kind: EngineBackendKind;
  init(opts?: { onProgress?: (p: EngineProgress) => void }): Promise<EngineInitInfo>;
  calc(codeOrXml: string, opts?: EngineCalcOptions): Promise<CalcResult>;
  setConfig(opts?: EngineSetConfigOptions): Promise<CalcResult>;
  setFullDps(indexes: number[], opts?: { export?: boolean }): Promise<CalcResult>;
  measure(specs: Array<{ key: string; values?: number[] }>): Promise<{ measured: any[]; ms?: number }>;
  getInfo(): EngineInitInfo | null;
}
