import {
  editBuildXml,
  encodePobXml,
  type BossTier,
  type BuildEditOp,
  type CalcResult,
  type StatDelta,
} from '@poe2-intel/core';
import type { CalcEngineAdapter } from '@poe2-intel/engine';
import { computeTrackedDeltas } from './format.js';

export interface ScenarioRequest {
  label: string;
  bossTier?: BossTier;
  enemyLevel?: number;
  autoConfig?: boolean | 'apply' | 'suggest';
  configOverrides?: Record<string, boolean | number | string>;
  edits?: BuildEditOp[];
  fullDps?: 'all' | 'export';
  gemTable?: unknown;
}

export interface ScenarioResult {
  label: string;
  baselineStats: Record<string, number>;
  scenarioStats: Record<string, number>;
  deltas: StatDelta[];
  calc: CalcResult;
  modifiedXml: string;
  modifiedCode: string;
  appliedEdits: BuildEditOp[];
  appliedOverrides: Record<string, boolean | number | string>;
}

export async function runScenario(
  engine: CalcEngineAdapter,
  baseXml: string,
  baseCalc: CalcResult,
  request: ScenarioRequest
): Promise<ScenarioResult> {
  const overrides: Record<string, boolean | number | string> = {
    ...(request.configOverrides ?? {}),
  };
  if (request.bossTier) overrides.enemyIsBoss = request.bossTier;
  if (typeof request.enemyLevel === 'number' && Number.isFinite(request.enemyLevel)) {
    overrides.enemyLevel = request.enemyLevel;
  }

  // Persist both explicit XML edits AND boss/config overrides into the exported scenario XML
  const allEdits: BuildEditOp[] = [...(request.edits ?? [])];
  for (const [name, value] of Object.entries(overrides)) {
    allEdits.push({ op: 'setConfig', name, value });
  }

  const modifiedXml =
    allEdits.length > 0 ? editBuildXml(baseXml, allEdits, { gemTable: request.gemTable }) : baseXml;

  const scenarioCalc = await engine.calc(modifiedXml, {
    autoConfig: request.autoConfig ?? false,
    overrides: Object.keys(overrides).length > 0 ? overrides : null,
    fullDps: request.fullDps ?? 'export',
    export: false,
  });

  const modifiedCode = await encodePobXml(modifiedXml);
  const deltas = computeTrackedDeltas(baseCalc.snapshot.stats, scenarioCalc.snapshot.stats);

  return {
    label: request.label,
    baselineStats: baseCalc.snapshot.stats,
    scenarioStats: scenarioCalc.snapshot.stats,
    deltas,
    calc: scenarioCalc,
    modifiedXml,
    modifiedCode,
    appliedEdits: allEdits,
    appliedOverrides: overrides,
  };
}
