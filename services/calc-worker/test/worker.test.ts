import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EngineRouter, RemoteNativeEngine } from '@poe2-intel/engine';
import { NodeWasmEngine } from '@poe2-intel/engine/node';
import { createCalcWorkerServer } from '../src/server.js';

const RUNTIME_DIR = resolve(import.meta.dirname, '../../../apps/web/public/pob-calc');
const FIXTURES = resolve(import.meta.dirname, '../../../fixtures/public');
const SECRET_TOKEN = 'test-render-worker-token';

describe('@poe2-intel/calc-worker HTTP + EngineRouter integration', () => {
  let baseUrl = '';
  let closeServer: () => Promise<void>;

  beforeAll(async () => {
    const worker = await createCalcWorkerServer({
      runtimeDir: RUNTIME_DIR,
      apiToken: SECRET_TOKEN,
      allowedOrigins: ['*'],
    });
    closeServer = worker.close;
    await new Promise<void>((res) => worker.server.listen(0, '127.0.0.1', () => res()));
    const addr = worker.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }, 60_000);

  afterAll(async () => {
    await closeServer?.();
  });

  it('rejects unauthorized requests and calculates monk-configured accurately with valid Bearer token', async () => {
    const unauth = new RemoteNativeEngine({ endpoint: baseUrl, token: 'wrong-token' });
    const code = readFileSync(resolve(FIXTURES, 'monk-configured.code.txt'), 'utf8');
    await expect(unauth.calc(code)).rejects.toThrow(/Unauthorized/i);

    const remote = new RemoteNativeEngine({ endpoint: baseUrl, token: SECRET_TOKEN });
    const info = await remote.init();
    expect(info.backend).toBe('remote-native');
    expect(info.pobVersion).toBe('0.23.1');

    const res = await remote.calc(code, { autoConfig: false, export: false });
    expect(Math.round(res.snapshot.stats.TotalDPS)).toBe(420111);
  }, 60_000);

  it('EngineRouter automatically falls back to local WASM when remote is unreachable', async () => {
    const local = new NodeWasmEngine({ runtimeDir: RUNTIME_DIR });
    const brokenRemote = new RemoteNativeEngine({ endpoint: 'http://127.0.0.1:1', timeoutMs: 1000 });
    const router = new EngineRouter({ local, remote: brokenRemote, mode: 'remote-native' });

    const code = readFileSync(resolve(FIXTURES, 'monk-configured.code.txt'), 'utf8');
    const res = await router.calc(code, { autoConfig: false, export: false });
    expect(Math.round(res.snapshot.stats.TotalDPS)).toBe(420111);
    expect(router.kind).toBe('node-wasm');
    expect(router.lastFallbackReason).toMatch(/fell back to local WASM/i);
  }, 60_000);
});
