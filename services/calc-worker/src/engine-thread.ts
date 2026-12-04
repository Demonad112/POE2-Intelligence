/**
 * Worker-thread entry: owns one NodeWasmEngine. The PoB2 WASM calc is synchronous, so running it here
 * keeps the HTTP thread responsive and lets the host terminate a runaway or crashed engine.
 *
 * Every stateful job replays its build (`state`) first: the server is shared, so no job may depend on
 * what a previous job loaded.
 */
import { parentPort, workerData } from 'node:worker_threads';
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
  | { type: 'result'; id: number; ok: true; result: unknown; heapBytes: number }
  | { type: 'result'; id: number; ok: false; error: string; errorKind?: 'decode'; heapBytes: number };

const port = parentPort;
if (!port) throw new Error('engine-thread must run inside a worker_thread');

const engine = new NodeWasmEngine({ runtimeDir: (workerData as { runtimeDir: string }).runtimeDir });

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
        port.postMessage({ type: 'result', id, ok: true, result, heapBytes: engine.heapBytes() } satisfies ThreadMessage);
      } catch (e: any) {
        port.postMessage({
          type: 'result',
          id,
          ok: false,
          error: String(e?.message ?? e),
          errorKind: e?.kind === 'decode' ? 'decode' : undefined,
          heapBytes: engine.heapBytes(),
        } satisfies ThreadMessage);
      }
    });
  })
  .catch((e: any) => {
    port.postMessage({ type: 'boot-error', error: String(e?.message ?? e) } satisfies ThreadMessage);
  });
