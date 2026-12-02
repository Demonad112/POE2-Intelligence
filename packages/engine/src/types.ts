import type { CalcResult } from '@poe2-intel/core';

export type EngineBackendKind = 'browser-wasm' | 'node-wasm' | 'remote-native';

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
