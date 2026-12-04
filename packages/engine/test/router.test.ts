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
    const router = new EngineRouter({ local, remote, mode: 'auto', expectedPinCommit: PIN });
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
    const router = new EngineRouter({ local, remote, mode: 'auto', expectedPinCommit: PIN });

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
    const router = new EngineRouter({ local, remote, mode: 'auto', expectedPinCommit: PIN });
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
    const router = new EngineRouter({ local, remote, mode: 'auto', expectedPinCommit: PIN });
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
    const router = new EngineRouter({ local, remote, mode: 'auto', expectedPinCommit: PIN });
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
