import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { decodePobBuild } from '@poe2-intel/core';
import { NodeWasmEngine } from '@poe2-intel/engine/node';
import {
  analyzeBuild,
  exportReportMarkdown,
  generateRecommendedBuild,
  runScenario,
} from '../src/index.js';

const RUNTIME_DIR = resolve(import.meta.dirname, '../../../apps/web/public/pob-calc');
const DATA_DIR = resolve(RUNTIME_DIR, 'data');
const FIXTURES = resolve(import.meta.dirname, '../../../fixtures/public');

describe('@poe2-intel/analyzer end-to-end with real PoB2 WASM', () => {
  const engine = new NodeWasmEngine({ runtimeDir: RUNTIME_DIR });
  let affixTable: Record<string, any>;
  let gemTable: Record<string, any>;

  beforeAll(async () => {
    await engine.init();
    affixTable = JSON.parse(readFileSync(resolve(DATA_DIR, 'affixes.json'), 'utf8'));
    gemTable = JSON.parse(readFileSync(resolve(DATA_DIR, 'gems.json'), 'utf8'));
  }, 60_000);

  it('generates Beginner & Pro reports, Boss Matrix, and Markdown export for monk-unconfigured', async () => {
    const code = readFileSync(resolve(FIXTURES, 'monk-unconfigured.code.txt'), 'utf8');
    const decoded = await decodePobBuild(code, { affixTable, gemTable });
    const calc = await engine.calc(decoded.xml, { autoConfig: 'suggest', export: false });
    const report = analyzeBuild(decoded.model, calc);

    expect(report.offense.totalDps).toBeGreaterThan(300_000);
    expect(report.bossMatrix.tiers).toHaveLength(3);
    expect(report.findings.some((f) => f.id === 'config-unconfigured')).toBe(true);
    expect(report.headline.beginner).not.toBe(report.headline.pro);

    const mdBeginner = exportReportMarkdown(report, 'beginner');
    const mdPro = exportReportMarkdown(report, 'pro');
    expect(mdBeginner).toContain('Beginner Guide');
    expect(mdPro).toContain('Pro Technical Telemetry');
  }, 60_000);

  it('executes Scenario Lab (Uber Boss preset) with exact deltas and re-encoded PoB2 code', async () => {
    const code = readFileSync(resolve(FIXTURES, 'monk-configured.code.txt'), 'utf8');
    const decoded = await decodePobBuild(code, { affixTable, gemTable });
    const baseCalc = await engine.calc(decoded.xml, { autoConfig: false, export: false });

    const scenario = await runScenario(engine, decoded.xml, baseCalc, {
      label: 'Uber Pinnacle Stress Test',
      bossTier: 'Uber',
      enemyLevel: 84,
      gemTable,
    });

    const dpsDelta = scenario.deltas.find((d) => d.key === 'TotalDPS')!;
    expect(dpsDelta.pct).toBeLessThan(-50);
    expect(scenario.modifiedCode.length).toBeGreaterThan(100);
    expect(scenario.modifiedXml).toContain('Uber');
  }, 60_000);

  it('generates a round-trip verified Recommended PoB2 Code with measured gains & reasons', async () => {
    const code = readFileSync(resolve(FIXTURES, 'monk-unconfigured.code.txt'), 'utf8');
    const decoded = await decodePobBuild(code, { affixTable, gemTable });
    const baseCalc = await engine.calc(decoded.xml, { autoConfig: 'suggest', export: false });

    const rec = await generateRecommendedBuild(engine, decoded.xml, decoded.model, baseCalc, {
      gemTable,
      maxSupportTrials: 4,
    });

    expect(rec.roundTripVerified).toBe(true);
    expect(rec.appliedChanges.length).toBeGreaterThanOrEqual(2);
    expect(rec.recommendedCode.length).toBeGreaterThan(100);
    expect(rec.recommendedStats.TotalDPS).toBeGreaterThan(rec.baselineStats.TotalDPS);
    expect(rec.recommendedStats.TotalEHP).toBeGreaterThan(rec.baselineStats.TotalEHP);
    for (const change of rec.appliedChanges) {
      expect(change.verifiedByPoB2).toBe(true);
      expect(change.reason.beginner.length).toBeGreaterThan(10);
      expect(change.reason.pro.length).toBeGreaterThan(10);
    }
  }, 90_000);
});
