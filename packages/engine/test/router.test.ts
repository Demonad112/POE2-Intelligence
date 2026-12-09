import { describe, expect, it } from 'vitest';
import type { CalcResult } from '@poe2-intel/core';
import { EngineRouter, RemoteHttpError, type ProbeableRemote, type RemoteHealth } from '../src/index.js';
import type { CalcEngineAdapter, EngineBackendKind, EngineCalcOptions } from '../src/types.js';

const PIN = '7d6f530cbdab20389ff8bc6ba97a37ac27f74e41';

function result(backend: EngineBackendKind, tag: string): CalcResult {
  return {
    pobVersion: '0.23.1',
    pinCommit: PIN,
    provenance: 'live',
    engineBackend: backend,
    snapshot: { stats: { TotalDPS: 1 } },
    timings: { tag },
  } as CalcResult;
}

class FakeLocal implements CalcEngineAdapter {
  readonly kind = 'browser-wasm' as const;
  calls: string[] = [];
  async init() {
    return { backend: this.kind, pobVersion: '0.23.1', pinCommit: PIN, bootMs: 1 };
  }
  async calc(code: string) {
    this.calls.push(`calc:${code}`);
    return result(this.kind, code);
  }
  async setConfig() {
    this.calls.push('setConfig');
    return result(this.kind, 'cfg');
  }
  async setFullDps() {
    return result(this.kind, 'fdps');
  }
  async measure() {
    return { measured: [] };
  }
  getInfo() {
    return null;
  }
}

class FakeRemote implements ProbeableRemote {
  readonly kind = 'remote-wasm' as const;
  calls: string[] = [];
  healthImpl: () => Promise<RemoteHealth> = async () => ({ ok: true, pobVersion: '0.23.1', pinCommit: PIN });
  calcImpl: (code: string, opts: EngineCalcOptions) => Promise<CalcResult> = async (code) => result(this.kind, code);
  setConfigImpl: () => Promise<CalcResult> = async () => result(this.kind, 'cfg');
  async health() {
    this.calls.push('health');
    return this.healthImpl();
  }
  async init() {
    await this.health();
    return { backend: this.kind, pobVersion: '0.23.1', pinCommit: PIN, bootMs: 1 };
  }
  async calc(code: string, opts: EngineCalcOptions = {}) {
    this.calls.push(`calc:${code}`);
    return this.calcImpl(code, opts);
  }
  async setConfig() {
    this.calls.push('setConfig');
    return this.setConfigImpl();
  }
  async setFullDps() {
    return result(this.kind, 'fdps');
  }
  async measure() {
    return { measured: [] };
  }
  getInfo() {
    return null;
  }
}

describe('EngineRouter hybrid routing', () => {
  it('keeps normal calcs local and sends heavy calcs to a healthy remote in auto mode', async () => {
    const local = new FakeLocal();
    const remote = new FakeRemote();
    const router = new EngineRouter({ local, remote, mode: 'auto', expectedPinCommit: PIN, latencyGate: false });
    expect(await router.warmRemote()).toBe('ready');

    const a = await router.calc('base', {});
    expect(a.engineBackend).toBe('browser-wasm');
    const b = await router.calc('trial', { heavy: true });
    expect(b.engineBackend).toBe('remote-wasm');
    expect(router.kind).toBe('remote-wasm');
    expect(remote.calls).toEqual(['health', 'calc:trial']);
  });

  it('does not block on a cold remote in auto mode: runs locally and warms in the background', async () => {
    const local = new FakeLocal();
    const remote = new FakeRemote();
    let release!: () => void;
    remote.healthImpl = () =>
      new Promise((res) => {
        release = () => res({ ok: true, pobVersion: '0.23.1', pinCommit: PIN });
      });
    const router = new EngineRouter({ local, remote, mode: 'auto', expectedPinCommit: PIN, latencyGate: false });

    const first = await router.calc('trial-1', { heavy: true });
    expect(first.engineBackend).toBe('browser-wasm');
    expect(router.getStatus().remote).toBe('waking');

    release();
    await router.warmRemote();
    const second = await router.calc('trial-2', { heavy: true });
    expect(second.engineBackend).toBe('remote-wasm');
  });

  it('never uses a remote whose PoB2 pin differs from the local runtime', async () => {
    const local = new FakeLocal();
    const remote = new FakeRemote();
    remote.healthImpl = async () => ({ ok: true, pobVersion: '0.23.0', pinCommit: 'deadbeef'.repeat(5) });
    const router = new EngineRouter({ local, remote, mode: 'remote', expectedPinCommit: PIN });

    const res = await router.calc('x', { heavy: true });
    expect(res.engineBackend).toBe('browser-wasm');
    expect(router.getStatus().remote).toBe('pin-mismatch');
    expect(router.lastFallbackReason).toMatch(/pin/i);
    expect(remote.calls.filter((c) => c.startsWith('calc'))).toEqual([]);
  });

  it('falls back on backpressure without marking the remote offline', async () => {
    const local = new FakeLocal();
    const remote = new FakeRemote();
    remote.calcImpl = async () => {
      throw new RemoteHttpError('busy', 503, 'busy');
    };
    const router = new EngineRouter({ local, remote, mode: 'auto', expectedPinCommit: PIN, latencyGate: false });
    await router.warmRemote();

    const res = await router.calc('x', { heavy: true });
    expect(res.engineBackend).toBe('browser-wasm');
    expect(router.getStatus().remote).toBe('ready');
    expect(router.lastFallbackReason).toMatch(/declined/);
  });

  it('marks the remote offline after a network failure so the rest of a batch stays local', async () => {
    const local = new FakeLocal();
    const remote = new FakeRemote();
    remote.calcImpl = async () => {
      throw new TypeError('fetch failed');
    };
    const router = new EngineRouter({ local, remote, mode: 'auto', expectedPinCommit: PIN, latencyGate: false });
    await router.warmRemote();

    await router.calc('t1', { heavy: true });
    remote.healthImpl = () => new Promise(() => undefined); // still down; probe never resolves
    await router.calc('t2', { heavy: true });
    expect(remote.calls.filter((c) => c.startsWith('calc'))).toEqual(['calc:t1']);
    expect(router.getStatus().remote).not.toBe('ready');
  });

  it('reloads the last build locally before a stateful op falls back from the remote', async () => {
    const local = new FakeLocal();
    const remote = new FakeRemote();
    remote.setConfigImpl = async () => {
      throw new TypeError('fetch failed');
    };
    const router = new EngineRouter({ local, remote, mode: 'auto', expectedPinCommit: PIN, latencyGate: false });
    await router.warmRemote();

    await router.calc('older', {}); // local
    await router.calc('latest', { heavy: true }); // remote
    const res = await router.setConfig({ overrides: { enemyIsBoss: 'Uber' } });
    expect(res.engineBackend).toBe('browser-wasm');
    expect(local.calls).toEqual(['calc:older', 'calc:latest', 'setConfig']);
  });

  it('browser-wasm mode never touches the remote', async () => {
    const local = new FakeLocal();
    const remote = new FakeRemote();
    const router = new EngineRouter({ local, remote, mode: 'browser-wasm' });
    await router.calc('x', { heavy: true, groups: true });
    expect(remote.calls).toEqual([]);
  });
});

describe('EngineRouter latency gate (auto mode)', () => {
  /** Fake clock: each fake calc advances it by that backend's configured duration. */
  function setup(localMs: number, remoteMs: number, extra: Record<string, unknown> = {}) {
    let clock = 0;
    const local = new FakeLocal();
    const remote = new FakeRemote();
    const origLocal = local.calc.bind(local);
    local.calc = async (code: string) => {
      clock += localMs;
      return origLocal(code);
    };
    remote.calcImpl = async (code) => {
      clock += remoteMs;
      return result('remote-wasm', code);
    };
    const router = new EngineRouter({ local, remote, mode: 'auto', expectedPinCommit: PIN, now: () => clock, ...extra });
    return { local, remote, router, advance: (ms: number) => (clock += ms) };
  }
  const remoteCalcs = (r: FakeRemote) => r.calls.filter((c) => c.startsWith('calc'));

  it('keeps heavy calcs local when the browser is fast; never probes the remote', async () => {
    const { remote, router } = setup(900, 9000);
    await router.warmRemote();
    for (let i = 0; i < 5; i++) expect((await router.calc(`t${i}`, { heavy: true })).engineBackend).toBe('browser-wasm');
    expect(remoteCalcs(remote)).toEqual([]);
    expect(router.getStatus().latency).toEqual({ localMs: 900, remoteMs: null });
  });

  it('probes once when local is slow, then stays local if the remote is slower (Render Free case)', async () => {
    const { remote, router } = setup(2000, 17000);
    await router.warmRemote();
    expect((await router.calc('t1', { heavy: true })).engineBackend).toBe('browser-wasm'); // measure local first
    expect((await router.calc('t2', { heavy: true })).engineBackend).toBe('remote-wasm'); // one probe
    for (let i = 3; i < 6; i++) expect((await router.calc(`t${i}`, { heavy: true })).engineBackend).toBe('browser-wasm');
    expect(remoteCalcs(remote)).toEqual(['calc:t2']);
    expect(router.lastFallbackReason).toMatch(/Kept heavy calcs in the browser: calc worker 17\.0 s\/calc vs browser 2\.0 s/);
  });

  it('offloads heavy calcs when the remote is clearly faster (slow phone, fast worker)', async () => {
    const { remote, router } = setup(8000, 1500);
    await router.warmRemote();
    await router.calc('t1', { heavy: true });
    for (let i = 2; i < 6; i++) expect((await router.calc(`t${i}`, { heavy: true })).engineBackend).toBe('remote-wasm');
    expect(remoteCalcs(remote)).toHaveLength(4);
  });

  it('re-probes a slow remote after the sample TTL', async () => {
    const { remote, router, advance } = setup(2000, 17000, { remoteSampleTtlMs: 60_000, healthTtlMs: 10 * 60_000 });
    await router.warmRemote();
    await router.calc('t1', { heavy: true });
    await router.calc('t2', { heavy: true }); // probe
    await router.calc('t3', { heavy: true }); // local
    advance(61_000);
    expect((await router.calc('t4', { heavy: true })).engineBackend).toBe('remote-wasm');
    expect(remoteCalcs(remote)).toEqual(['calc:t2', 'calc:t4']);
  });

  it('treats a failed heavy probe as slow: no retry until the sample TTL', async () => {
    const { remote, router, advance } = setup(2000, 1000, { remoteSampleTtlMs: 60_000 });
    let fail = true;
    remote.calcImpl = async (code) => {
      if (fail) throw new TypeError('Remote calc worker timed out after 60000ms');
      return result('remote-wasm', code);
    };
    await router.warmRemote();
    await router.calc('t1', { heavy: true }); // local sample
    expect((await router.calc('t2', { heavy: true })).engineBackend).toBe('browser-wasm'); // probe fails -> local
    await router.warmRemote(); // health recovers
    for (let i = 3; i < 6; i++) expect((await router.calc(`t${i}`, { heavy: true })).engineBackend).toBe('browser-wasm');
    expect(remoteCalcs(remote)).toEqual(['calc:t2']);
    expect(router.lastFallbackReason).toMatch(/failed its last probe/);
    fail = false;
    advance(61_000);
    expect((await router.calc('t6', { heavy: true })).engineBackend).toBe('remote-wasm');
  });

  it('does not gate explicit remote mode', async () => {
    const { remote, router } = setup(500, 17000, { mode: 'remote' });
    await router.warmRemote();
    expect((await router.calc('t1', { heavy: true })).engineBackend).toBe('remote-wasm');
    expect(remoteCalcs(remote)).toEqual(['calc:t1']);
  });
});

describe('EngineRouter health-probe backoff', () => {
  function offlineSetup(mode: 'auto' | 'remote' = 'auto') {
    let clock = 0;
    const local = new FakeLocal();
    const remote = new FakeRemote();
    remote.healthImpl = async () => {
      throw new TypeError('fetch failed');
    };
    const router = new EngineRouter({ local, remote, mode, expectedPinCommit: PIN, now: () => clock });
    const probes = () => remote.calls.filter((c) => c === 'health').length;
    return { local, remote, router, probes, advance: (ms: number) => (clock += ms) };
  }

  it('probes an offline remote once per backoff window, not once per trial', async () => {
    const { router, probes, advance } = offlineSetup();
    await router.warmRemote();
    for (let i = 0; i < 12; i++) {
      expect((await router.calc(`t${i}`, { heavy: true })).engineBackend).toBe('browser-wasm');
      await router.warmRemote();
    }
    expect(probes()).toBe(1);
    expect(router.getWarmBackoff()).toEqual({ failures: 1, nextProbeInMs: 30_000 });
    expect(router.lastFallbackReason).toMatch(/Next check in 30\.0 s/);
    advance(30_000);
    await router.calc('t-late', { heavy: true });
    await router.warmRemote();
    expect(probes()).toBe(2);
    expect(router.getWarmBackoff().nextProbeInMs).toBe(60_000);
  });

  it('doubles up to the 5 min cap, and a successful probe resets it', async () => {
    const { remote, router, probes, advance } = offlineSetup();
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      await router.warmRemote();
      const { nextProbeInMs } = router.getWarmBackoff();
      waits.push(nextProbeInMs);
      advance(nextProbeInMs);
    }
    expect(waits).toEqual([30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
    remote.healthImpl = async () => ({ ok: true, pobVersion: '0.23.1', pinCommit: PIN });
    expect(await router.warmRemote()).toBe('ready');
    expect(router.getWarmBackoff()).toEqual({ failures: 0, nextProbeInMs: 0 });
    expect(probes()).toBe(7);
  });

  it('server-first mode also backs off; force and configure() bypass the wait', async () => {
    const { remote, router, probes } = offlineSetup('remote');
    for (let i = 0; i < 5; i++) expect((await router.calc(`t${i}`, { heavy: true })).engineBackend).toBe('browser-wasm');
    expect(probes()).toBe(1);
    await router.warmRemote(undefined, { force: true });
    expect(probes()).toBe(2);
    router.configure({ remote });
    await router.warmRemote();
    expect(probes()).toBe(3);
  });
});

describe('EngineRouter browser-first Hybrid', () => {
  const fatal = () => Object.assign(new Error('Aborted(OOM)'), { kind: 'fatal' });

  it('never probes, wakes or uses the remote while the browser engine is healthy', async () => {
    const local = new FakeLocal();
    const remote = new FakeRemote();
    const router = new EngineRouter({ local, remote, mode: 'auto', autoPolicy: 'browser-first', expectedPinCommit: PIN });
    await router.init();
    await router.warmRemote();
    for (let i = 0; i < 5; i++) expect((await router.calc(`t${i}`, { heavy: true })).engineBackend).toBe('browser-wasm');
    expect((await router.calc('g', { groups: true })).engineBackend).toBe('browser-wasm');
    expect(remote.calls).toEqual([]);
    expect(router.getStatus()).toMatchObject({ autoPolicy: 'browser-first', localStruggling: false, remote: 'none' });
    // An explicit user action (saving settings) may still probe.
    expect(await router.warmRemote(undefined, { force: true })).toBe('ready');
  });

  it('retries a calc on the remote after a local OOM, then prefers the remote for heavy work', async () => {
    const local = new FakeLocal();
    const remote = new FakeRemote();
    let oom = true;
    const origCalc = local.calc.bind(local);
    local.calc = async (code: string) => {
      if (oom) throw fatal();
      return origCalc(code);
    };
    const router = new EngineRouter({ local, remote, mode: 'auto', autoPolicy: 'browser-first', expectedPinCommit: PIN });
    const first = await router.calc('big', { heavy: true });
    expect(first.engineBackend).toBe('remote-wasm');
    expect(router.getStatus().localStruggling).toBe(true);
    expect(router.lastFallbackReason).toMatch(/ran out of memory or crashed/);
    oom = false;
    // Heavy work skips the latency gate now: memory, not speed, is the constraint on this device.
    expect((await router.calc('t2', { heavy: true })).engineBackend).toBe('remote-wasm');
    // Light calcs still try the browser first.
    expect((await router.calc('light')).engineBackend).toBe('browser-wasm');
  });

  it('rethrows bad-build errors without touching the remote', async () => {
    const local = new FakeLocal();
    const remote = new FakeRemote();
    local.calc = async () => {
      throw Object.assign(new Error('not a PoB2 code'), { kind: 'decode' });
    };
    const router = new EngineRouter({ local, remote, mode: 'auto', autoPolicy: 'browser-first', expectedPinCommit: PIN });
    await expect(router.calc('junk', { heavy: true })).rejects.toThrow(/not a PoB2 code/);
    expect(remote.calls).toEqual([]);
    expect(router.getStatus().localStruggling).toBe(false);
  });

  it('rethrows the local error when the remote is down too', async () => {
    const local = new FakeLocal();
    const remote = new FakeRemote();
    remote.healthImpl = async () => {
      throw new TypeError('fetch failed');
    };
    local.calc = async () => {
      throw fatal();
    };
    const router = new EngineRouter({ local, remote, mode: 'auto', autoPolicy: 'browser-first', expectedPinCommit: PIN });
    await expect(router.calc('big', { heavy: true })).rejects.toThrow(/Aborted/);
    expect(router.getStatus().remote).toBe('offline');
  });
});

describe('PINNED_POB2', () => {
  it('matches the vendored runtime manifest', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const { PINNED_POB2 } = await import('../src/index.js');
    const manifest = JSON.parse(
      readFileSync(resolve(import.meta.dirname, '../../../apps/web/public/pob-calc/manifest.json'), 'utf8')
    );
    expect(manifest.pinCommit).toBe(PINNED_POB2.commit);
    expect(String(manifest.pobVersion)).toBe(PINNED_POB2.version);
  });
});
