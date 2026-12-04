import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodePobCode, treeVersionsOf, type CalcResult } from '@poe2-intel/core';
import type {
  CalcEngineAdapter,
  EngineCalcOptions,
  EngineInitInfo,
  EngineProgress,
  EngineSetConfigOptions,
} from './types.js';

export interface NodeWasmEngineOptions {
  /** Path to vendored disco-pob-calc runtime directory containing manifest.json & engine.wasm */
  runtimeDir: string;
  /** Tree versions to mount upfront (defaults to latestTree in manifest.json) */
  trees?: string[];
  quiet?: boolean;
}

export class NodeWasmEngine implements CalcEngineAdapter {
  readonly kind = 'node-wasm' as const;
  private readonly runtimeDir: string;
  private readonly initialTrees?: string[];
  private readonly quiet: boolean;
  private engine: any = null;
  private Module: any = null;
  private manifest: any = null;
  private readPackFn: any = null;
  private installPackFn: any = null;
  private mountedTrees = new Set<string>();
  private info: EngineInitInfo | null = null;
  readonly stderr: string[] = [];

  constructor(options: NodeWasmEngineOptions) {
    this.runtimeDir = resolve(options.runtimeDir);
    this.initialTrees = options.trees;
    this.quiet = options.quiet ?? true;
  }

  private mountTreeIfNeeded(version: string): void {
    if (this.mountedTrees.has(version)) return;
    const entry = this.manifest?.trees?.[version];
    if (!entry) return;
    const buf = gunzipSync(readFileSync(resolve(this.runtimeDir, entry.file)));
    this.installPackFn(this.Module.FS, '/pob', this.readPackFn(buf));
    this.mountedTrees.add(version);
  }

  async init(opts: { onProgress?: (p: EngineProgress) => void } = {}): Promise<EngineInitInfo> {
    if (this.info) return this.info;
    const t0 = performance.now();
    opts.onProgress?.({ phase: 'manifest', message: 'Reading PoB2 runtime manifest' });

    this.manifest = JSON.parse(readFileSync(resolve(this.runtimeDir, 'manifest.json'), 'utf8'));
    const packMod = await import(pathToFileURL(resolve(this.runtimeDir, 'pack.mjs')).href);
    const coreMod = await import(pathToFileURL(resolve(this.runtimeDir, 'engine-core.mjs')).href);
    const { default: createPobEngine } = await import(
      pathToFileURL(resolve(this.runtimeDir, this.manifest.engine.js)).href
    );

    this.readPackFn = packMod.readPack;
    this.installPackFn = packMod.installPack;

    opts.onProgress?.({ phase: 'wasm', message: 'Instantiating Lua 5.2 WebAssembly module' });
    this.Module = await createPobEngine({
      print: (s: string) => this.stderr.push(s),
      printErr: (s: string) => {
        this.stderr.push(s);
        if (!this.quiet) console.error(s);
      },
    });

    opts.onProgress?.({ phase: 'core-pack', message: 'Unpacking PoB2 core Lua data' });
    const coreBuf = gunzipSync(readFileSync(resolve(this.runtimeDir, this.manifest.core.file)));
    this.installPackFn(this.Module.FS, '/pob', this.readPackFn(coreBuf));

    const trees = this.initialTrees ?? [this.manifest.latestTree];
    for (const v of trees) this.mountTreeIfNeeded(v);

    this.engine = coreMod.wrapEngine(this.Module);
    const boot = this.engine.init({ pinCommit: this.manifest.pinCommit });
    this.info = {
      backend: 'node-wasm',
      pobVersion: String(boot.pobVersion ?? this.manifest.pobVersion),
      pinCommit: String(boot.pinCommit ?? this.manifest.pinCommit),
      bootMs: Math.round(performance.now() - t0),
      wasmHeapBytes: this.engine.heapBytes(),
    };
    opts.onProgress?.({ phase: 'ready', message: `PoB2 ${this.info.pobVersion} ready` });
    return this.info;
  }

  async calc(codeOrXml: string, opts: EngineCalcOptions = {}): Promise<CalcResult> {
    if (!this.engine) await this.init();
    const { xml } = await decodePobCode(codeOrXml);
    for (const tv of treeVersionsOf(xml)) {
      this.mountTreeIfNeeded(tv);
    }
    const t0 = performance.now();
    const res = this.engine.calc(xml, {
      groups: Boolean(opts.groups),
      autoConfig: opts.autoConfig ?? false,
      overrides: opts.overrides ?? null,
      fullDps: opts.fullDps ?? 'export',
      includeExport: opts.export ?? false,
    });
    if (res?.error) {
      throw new Error(`PoB2 engine error: ${res.error}`);
    }
    return {
      ...res,
      pobVersion: this.info!.pobVersion,
      pinCommit: this.info!.pinCommit,
      provenance: opts.autoConfig ? 'auto-configured' : opts.overrides ? 'scenario' : 'live',
      engineBackend: 'node-wasm',
      ms: Math.round(performance.now() - t0),
    };
  }

  async setConfig(opts: EngineSetConfigOptions = {}): Promise<CalcResult> {
    if (!this.engine) await this.init();
    const t0 = performance.now();
    const res = this.engine.setConfig({
      autoConfig: opts.autoConfig ?? false,
      overrides: opts.overrides ?? {},
      trials: opts.trials ?? 0,
      catalog: opts.catalog ?? false,
      deltas: opts.deltas ?? false,
      includeExport: opts.export ?? false,
    });
    if (res?.error) {
      throw new Error(`PoB2 setConfig error: ${res.error}`);
    }
    return {
      ...res,
      pobVersion: this.info!.pobVersion,
      pinCommit: this.info!.pinCommit,
      provenance: 'scenario',
      engineBackend: 'node-wasm',
      ms: Math.round(performance.now() - t0),
    };
  }

  async setFullDps(indexes: number[], opts: { export?: boolean } = {}): Promise<CalcResult> {
    if (!this.engine) await this.init();
    const t0 = performance.now();
    const res = this.engine.setFullDps(indexes, { includeExport: opts.export ?? false });
    if (res?.error) {
      throw new Error(`PoB2 setFullDps error: ${res.error}`);
    }
    return {
      ...res,
      pobVersion: this.info!.pobVersion,
      pinCommit: this.info!.pinCommit,
      provenance: 'scenario',
      engineBackend: 'node-wasm',
      ms: Math.round(performance.now() - t0),
    };
  }

  async measure(specs: Array<{ key: string; values?: number[] }>): Promise<{ measured: any[]; ms?: number }> {
    if (!this.engine) await this.init();
    const res = this.engine.measure(specs);
    if (res?.error) throw new Error(`PoB2 measure error: ${res.error}`);
    return res;
  }

  /** Current WASM linear-memory size in bytes (0 before init). Used by the calc-worker to recycle. */
  heapBytes(): number {
    return typeof this.engine?.heapBytes === 'function' ? Number(this.engine.heapBytes()) : 0;
  }

  getInfo(): EngineInitInfo | null {
    return this.info;
  }
}
