import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EngineRouter, RemoteNativeEngine } from '@poe2-intel/engine';
import { NodeWasmEngine } from '@poe2-intel/engine/node';
// The engine runs in a worker_thread that loads compiled JS, so tests exercise the built server.
import { createCalcWorkerServer, type CalcWorkerConfig } from '../dist/server.js';

const RUNTIME_DIR = resolve(import.meta.dirname, '../../../apps/web/public/pob-calc');
const FIXTURES = resolve(import.meta.dirname, '../../../fixtures/public');
const SECRET_TOKEN = 'test-render-worker-token';
const fixture = (name: string) => readFileSync(resolve(FIXTURES, `${name}.code.txt`), 'utf8');

async function boot(config: CalcWorkerConfig) {
  const worker = await createCalcWorkerServer({ runtimeDir: RUNTIME_DIR, allowedOrigins: ['*'], ...config });
  // The reference NodeWasmEngine runs on this test's main thread, so a calc blocks the event loop for
  // several seconds between requests. With Node's default 5 s keepAliveTimeout the server can close the idle
  // keep-alive socket just as fetch reuses it, which fails the next request with ECONNRESET.
  worker.server.keepAliveTimeout = 120_000;
  await new Promise<void>((res) => worker.server.listen(0, '127.0.0.1', () => res()));
  const addr = worker.server.address() as AddressInfo;
  return { ...worker, baseUrl: `http://127.0.0.1:${addr.port}` };
}

function post(baseUrl: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('@poe2-intel/calc-worker: auth, parity, isolation', () => {
  let w: Awaited<ReturnType<typeof boot>>;
  let local: NodeWasmEngine;

  beforeAll(async () => {
    w = await boot({ apiToken: SECRET_TOKEN });
    local = new NodeWasmEngine({ runtimeDir: RUNTIME_DIR });
    await local.init();
  }, 90_000);

  afterAll(async () => {
    await w?.close();
  });

  it('reports an honest /health without auth', async () => {
    const res = await fetch(`${w.baseUrl}/health`);
    const h = await res.json();
    expect(h).toMatchObject({
      ok: true,
      backend: 'node-wasm',
      served: 'remote',
      pobVersion: '0.23.1',
      pinCommit: '7d6f530cbdab20389ff8bc6ba97a37ac27f74e41',
      allowGroups: false,
      authRequired: true,
      engineReady: true,
    });
  });

  it('rejects bad tokens and calculates monk-configured with a valid token', async () => {
    const unauth = new RemoteNativeEngine({ endpoint: w.baseUrl, token: 'wrong-token' });
    await expect(unauth.calc(fixture('monk-configured'))).rejects.toThrow(/Unauthorized/i);

    const remote = new RemoteNativeEngine({ endpoint: w.baseUrl, token: SECRET_TOKEN });
    const info = await remote.init();
    expect(info.backend).toBe('remote-wasm');
    expect(info.pobVersion).toBe('0.23.1');

    const res = await remote.calc(fixture('monk-configured'), { autoConfig: false, export: false, heavy: true });
    expect(Math.round(res.snapshot.stats.TotalDPS)).toBe(420111);
    expect(res.engineBackend).toBe('remote-wasm');
    expect(res.provenance).toBe('live');
  }, 60_000);

  it('returns identical stats to local WASM for all parity fixtures', async () => {
    const remote = new RemoteNativeEngine({ endpoint: w.baseUrl, token: SECRET_TOKEN });
    for (const name of ['monk-configured', 'monk-unconfigured', 'bloodmage-comet']) {
      const r = await remote.calc(fixture(name), { autoConfig: false, export: false });
      const l = await local.calc(fixture(name), { autoConfig: false, export: false });
      for (const stat of ['TotalDPS', 'CombinedDPS', 'TotalEHP', 'Life', 'EnergyShield']) {
        expect(r.snapshot.stats[stat], `${name}.${stat}`).toBe(l.snapshot.stats[stat]);
      }
    }
  }, 120_000);

  it('isolates stateful ops between interleaved clients', async () => {
    const a = new RemoteNativeEngine({ endpoint: w.baseUrl, token: SECRET_TOKEN });
    const b = new RemoteNativeEngine({ endpoint: w.baseUrl, token: SECRET_TOKEN });
    const overrides = { enemyIsBoss: 'Uber' };

    await a.calc(fixture('monk-configured'), { autoConfig: false });
    await b.calc(fixture('bloodmage-comet'), { autoConfig: false }); // last build loaded on the shared engine
    const aCfg = await a.setConfig({ overrides });

    await local.calc(fixture('monk-configured'), { autoConfig: false });
    const expected = await local.setConfig({ overrides });
    expect(aCfg.snapshot.stats.TotalDPS).toBe(expected.snapshot.stats.TotalDPS);
    expect(aCfg.engineBackend).toBe('remote-wasm');
  }, 120_000);

  it('validates input: groups disabled, bad codes, oversize bodies, unknown routes', async () => {
    const auth = { Authorization: `Bearer ${SECRET_TOKEN}` };
    const groups = await post(w.baseUrl, '/v1/calc', { codeOrXml: fixture('monk-configured'), opts: { groups: true } }, auth);
    expect(groups.status).toBe(422);
    expect((await groups.json()).code).toBe('groups_disabled');

    const badCode = await post(w.baseUrl, '/v1/calc', { codeOrXml: 'not-a-code!!' }, auth);
    expect(badCode.status).toBe(400);
    expect((await badCode.json()).code).toBe('decode_error');

    const noState = await post(w.baseUrl, '/v1/measure', { specs: [] }, auth);
    expect(noState.status).toBe(400);

    const big = await post(w.baseUrl, '/v1/calc', { codeOrXml: 'A'.repeat(3 * 1024 * 1024) }, auth);
    expect(big.status).toBe(413);

    const unknown = await post(w.baseUrl, '/v1/nope', {}, auth);
    expect(unknown.status).toBe(404);

    const badJson = await post(w.baseUrl, '/v1/calc', '{not json', auth);
    expect(badJson.status).toBe(400);
  }, 60_000);

  it('EngineRouter falls back to local WASM when the remote is unreachable', async () => {
    const brokenRemote = new RemoteNativeEngine({ endpoint: 'http://127.0.0.1:1', timeoutMs: 1000 });
    const router = new EngineRouter({ local, remote: brokenRemote, mode: 'remote', warmTimeoutMs: 1000 });
    const res = await router.calc(fixture('monk-configured'), { autoConfig: false, export: false });
    expect(Math.round(res.snapshot.stats.TotalDPS)).toBe(420111);
    expect(router.kind).toBe('node-wasm');
    expect(router.lastFallbackReason).toMatch(/unavailable|fell back/i);
  }, 60_000);
});

describe('@poe2-intel/calc-worker: admission control', () => {
  let w: Awaited<ReturnType<typeof boot>>;
  const code = fixture('monk-configured');

  beforeAll(async () => {
    w = await boot({ ratePerMin: 3, perIpInFlight: 1, queueMax: 2 });
  }, 90_000);

  afterAll(async () => {
    await w?.close();
  });

  it('caps concurrent jobs per client IP (429)', async () => {
    const ip = { 'True-Client-IP': '203.0.113.10' };
    const [r1, r2] = await Promise.all([
      post(w.baseUrl, '/v1/calc', { codeOrXml: code }, ip),
      post(w.baseUrl, '/v1/calc', { codeOrXml: code }, ip),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 429]);
  }, 60_000);

  it('rate-limits per client IP (429 with Retry-After)', async () => {
    const ip = { 'True-Client-IP': '203.0.113.20' };
    const statuses: number[] = [];
    let retryAfter: string | null = null;
    for (let i = 0; i < 4; i++) {
      const r = await post(w.baseUrl, '/v1/calc', { codeOrXml: code }, ip);
      statuses.push(r.status);
      if (r.status === 429) retryAfter = r.headers.get('retry-after');
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
    expect(Number(retryAfter)).toBeGreaterThan(0);
  }, 60_000);

  it('sheds load when the global queue is full (503)', async () => {
    const results = await Promise.all(
      ['203.0.113.31', '203.0.113.32', '203.0.113.33'].map((addr) =>
        post(w.baseUrl, '/v1/calc', { codeOrXml: code }, { 'True-Client-IP': addr })
      )
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 503]);
    const shed = results.find((r) => r.status === 503)!;
    expect(shed.headers.get('retry-after')).toBeTruthy();
  }, 60_000);
});

describe('@poe2-intel/calc-worker: runaway calc recovery', () => {
  let w: Awaited<ReturnType<typeof boot>>;

  beforeAll(async () => {
    w = await boot({ calcTimeoutMs: 50 });
  }, 90_000);

  afterAll(async () => {
    await w?.close();
  });

  it('aborts a calc that exceeds the timeout, restarts the engine thread, and keeps serving /health', async () => {
    const r = await post(w.baseUrl, '/v1/calc', { codeOrXml: fixture('bloodmage-comet') });
    expect(r.status).toBe(504);
    expect((await r.json()).code).toBe('calc_timeout');

    const h1 = await (await fetch(`${w.baseUrl}/health`)).json();
    expect(h1.ok).toBe(true);
    expect(h1.restarts).toBeGreaterThanOrEqual(1);

    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      await new Promise((res) => setTimeout(res, 250));
      ready = (await (await fetch(`${w.baseUrl}/health`)).json()).engineReady;
    }
    expect(ready).toBe(true);
  }, 60_000);
});

describe('@poe2-intel/calc-worker: WASM memory cap (512 MB instances)', () => {
  let w: Awaited<ReturnType<typeof boot>>;
  let local: NodeWasmEngine;
  const CAP = 280 * 1024 * 1024;

  beforeAll(async () => {
    // Uncapped reference engine in this process; the worker thread is capped well below the 443-531 MB
    // an uncapped autoConfig:'apply' calc grows to.
    // memRecycleBytes off: this test process also hosts the uncapped reference engine, so its memory is
    // not the worker's alone.
    w = await boot({ wasmMaxBytes: CAP, memRecycleBytes: 0 });
    local = new NodeWasmEngine({ runtimeDir: RUNTIME_DIR });
    await local.init();
  }, 90_000);

  afterAll(async () => {
    await w?.close();
  });

  it('keeps WASM under the cap on autoConfig:"apply" trials with results identical to uncapped PoB2', async () => {
    for (const name of ['monk-unconfigured', 'monk-configured', 'bloodmage-comet']) {
      for (const autoConfig of ['apply', false] as const) {
        const opts = { autoConfig, export: false };
        const r = await post(w.baseUrl, '/v1/calc', { codeOrXml: fixture(name), opts });
        expect(r.status, `${name} ${autoConfig}`).toBe(200);
        const remote = await r.json();
        const ref = await local.calc(fixture(name), opts);
        for (const stat of ['TotalDPS', 'CombinedDPS', 'TotalEHP', 'Life', 'EnergyShield']) {
          expect(remote.snapshot.stats[stat], `${name}.${autoConfig}.${stat}`).toBe(ref.snapshot.stats[stat]);
        }
      }
    }
    const h = await (await fetch(`${w.baseUrl}/health`)).json();
    expect(h.memory.wasm).toBeLessThanOrEqual(280);
    expect(h.memory.growRefusals).toBeGreaterThan(0);
    expect(h.restarts).toBe(0);
    // The uncapped reference grew past the cap doing the same work: the cap is what kept the worker small.
    expect(local.heapBytes()).toBeGreaterThan(CAP);
  }, 180_000);
});
