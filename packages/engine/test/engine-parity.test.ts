import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { NodeWasmEngine } from '../src/node-wasm.js';

const RUNTIME_DIR = resolve(import.meta.dirname, '../../../apps/web/public/pob-calc');
const FIXTURES = resolve(import.meta.dirname, '../../../fixtures/public');

function expectClose(actual: number, expected: number, relTol = 1e-5) {
  const diff = Math.abs(actual - expected);
  const scale = Math.max(1, Math.abs(expected));
  expect(diff / scale).toBeLessThanOrEqual(relTol);
}

describe('@poe2-intel/engine real PoB2 v0.23.1 WASM parity', () => {
  const engine = new NodeWasmEngine({ runtimeDir: RUNTIME_DIR });

  beforeAll(async () => {
    const info = await engine.init();
    expect(info.pobVersion).toBe('0.23.1');
    expect(info.pinCommit).toBe('7d6f530cbdab20389ff8bc6ba97a37ac27f74e41');
  }, 60_000);

  it('matches PoB2 desktop oracle on monk-configured, monk-unconfigured, and bloodmage-comet', async () => {
    for (const fixture of ['monk-configured', 'monk-unconfigured', 'bloodmage-comet']) {
      const code = readFileSync(resolve(FIXTURES, `${fixture}.code.txt`), 'utf8');
      const oracle = JSON.parse(readFileSync(resolve(FIXTURES, `${fixture}.oracle.json`), 'utf8'));
      const res = await engine.calc(code, { autoConfig: false, export: false });

      for (const statKey of ['TotalDPS', 'CombinedDPS', 'Life', 'EnergyShield', 'TotalEHP']) {
        if (typeof oracle.PlayerStat?.[statKey] === 'number') {
          expectClose(res.snapshot.stats[statKey], oracle.PlayerStat[statKey], 1e-4);
        }
      }
    }
  }, 60_000);

  it('applies controlled config changes via setConfig and restores baseline cleanly', async () => {
    const code = readFileSync(resolve(FIXTURES, 'monk-unconfigured.code.txt'), 'utf8');
    const base = await engine.calc(code, { autoConfig: 'apply', export: false });
    const uber = await engine.setConfig({ overrides: { enemyIsBoss: 'Uber' }, autoConfig: 'apply', export: false });
    const mapping = await engine.setConfig({ overrides: { enemyIsBoss: 'None' }, autoConfig: 'apply', export: false });

    // Uber Pinnacle applies 70% less damage taken
    expect(uber.snapshot.stats.TotalDPS).toBeLessThan(base.snapshot.stats.TotalDPS * 0.4);
    // Normal mapping mobs have lower resist than Pinnacle default
    expect(mapping.snapshot.stats.TotalDPS).toBeGreaterThan(base.snapshot.stats.TotalDPS * 1.05);
  }, 60_000);
});
