/**
 * Worker-thread entry: owns one NodeWasmEngine. The PoB2 WASM calc is synchronous, so running it here
 * keeps the HTTP thread responsive and lets the host terminate a runaway or crashed engine.
 *
 * Every stateful job replays its build (`state`) first: the server is shared, so no job may depend on
 * what a previous job loaded.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { getHeapStatistics } from 'node:v8';
import { NodeWasmEngine } from '@poe2-intel/engine/node';
import type { EngineCalcOptions, EngineSetConfigOptions } from '@poe2-intel/engine';

export interface ReplayState {
  codeOrXml: string;
  calcOpts: EngineCalcOptions;
  setConfig?: EngineSetConfigOptions;
  setFullDps?: { indexes: number[]; opts?: { export?: boolean } };
}

export type EngineJob =
  | { op: 'calc'; codeOrXml: string; opts: EngineCalcOptions }
  | { op: 'setConfig'; state: ReplayState; opts: EngineSetConfigOptions }
  | { op: 'setFullDps'; state: ReplayState; indexes: number[]; opts: { export?: boolean } }
  | { op: 'measure'; state: ReplayState; specs: Array<{ key: string; values?: number[] }> };

export type ThreadMessage =
  | { type: 'ready'; info: unknown }
  | { type: 'boot-error'; error: string }
  | { type: 'result'; id: number; ok: true; result: unknown; heapBytes: number; jsHeapBytes: number; growRefusals: number }
  | {
      type: 'result';
      id: number;
      ok: false;
      error: string;
      errorKind?: 'decode' | 'oom';
      heapBytes: number;
      jsHeapBytes: number;
      growRefusals: number;
    };

/** This thread's V8 heap (MEMFS file buffers and decoded XML live here, outside WASM linear memory). */
const jsHeapBytes = () => getHeapStatistics().used_heap_size;

const port = parentPort;
if (!port) throw new Error('engine-thread must run inside a worker_thread');

const { runtimeDir, wasmMaxBytes } = workerData as { runtimeDir: string; wasmMaxBytes?: number };

/**
 * Cap WASM linear-memory growth. The PoB2 module starts at 256 MB and Lua's incremental GC lets the heap
 * grow well past its live set (an autoConfig:'apply' trial grows it to 443-531 MB), which OOM-kills a
 * 512 MB instance. Emscripten's growMemory() catches a failed grow, malloc returns NULL, and Lua 5.2 runs
 * an emergency full GC and retries, so refusing growth past the cap trades a little GC time for a bounded
 * heap; results are unchanged (verified against the oracle fixtures). Only a build whose live set really
 * exceeds the cap fails, as a clean "not enough memory" engine error instead of a process kill.
 * Scoped to this thread: the patch never touches the HTTP thread or other isolates.
 */
let growRefusals = 0;
if (wasmMaxBytes && wasmMaxBytes > 0) {
  const grow = WebAssembly.Memory.prototype.grow;
  WebAssembly.Memory.prototype.grow = function (this: WebAssembly.Memory, deltaPages: number): number {
    if (this.buffer.byteLength + deltaPages * 65536 > wasmMaxBytes) {
      growRefusals += 1;
      throw new RangeError(`WASM memory capped at ${wasmMaxBytes} bytes`);
    }
    return grow.call(this, deltaPages);
  };
}

const engine = new NodeWasmEngine({ runtimeDir });

async function replay(state: ReplayState): Promise<void> {
  await engine.calc(state.codeOrXml, state.calcOpts);
  if (state.setConfig) await engine.setConfig(state.setConfig);
  if (state.setFullDps) await engine.setFullDps(state.setFullDps.indexes, state.setFullDps.opts ?? {});
}

async function run(job: EngineJob): Promise<unknown> {
  switch (job.op) {
    case 'calc':
      return engine.calc(job.codeOrXml, job.opts);
    case 'setConfig':
      await replay(job.state);
      return engine.setConfig(job.opts);
    case 'setFullDps':
      await replay(job.state);
      return engine.setFullDps(job.indexes, job.opts);
    case 'measure':
      await replay(job.state);
      return engine.measure(job.specs);
  }
}

engine
  .init()
  .then((info) => {
    port.postMessage({ type: 'ready', info } satisfies ThreadMessage);
    port.on('message', async ({ id, job }: { id: number; job: EngineJob }) => {
      try {
        const result = await run(job);
        port.postMessage({ type: 'result', id, ok: true, result, heapBytes: engine.heapBytes(), jsHeapBytes: jsHeapBytes(), growRefusals } satisfies ThreadMessage);
      } catch (e: any) {
        port.postMessage({
          type: 'result',
          id,
          ok: false,
          error: String(e?.message ?? e),
          errorKind: e?.kind === 'decode' ? 'decode' : /not enough memory|out of memory/i.test(String(e?.message)) ? 'oom' : undefined,
          heapBytes: engine.heapBytes(),
          jsHeapBytes: jsHeapBytes(),
          growRefusals,
        } satisfies ThreadMessage);
      }
    });
  })
  .catch((e: any) => {
    port.postMessage({ type: 'boot-error', error: String(e?.message ?? e) } satisfies ThreadMessage);
  });
