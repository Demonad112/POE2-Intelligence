import type { CalcResult, PobBuildModel, StatDelta } from '@poe2-intel/core';
import { computeTrackedDeltas } from './format.js';

export interface BuildDiffResult {
  labelA: string;
  labelB: string;
  deltas: StatDelta[];
  gearChanges: Array<{ slot: string; itemA: string; itemB: string }>;
  configChanges: Array<{ key: string; valueA: string; valueB: string }>;
}

export function diffBuilds(
  labelA: string,
  calcA: CalcResult,
  modelA: PobBuildModel,
  labelB: string,
  calcB: CalcResult,
  modelB: PobBuildModel
): BuildDiffResult {
  const deltas = computeTrackedDeltas(calcA.snapshot.stats, calcB.snapshot.stats);

  const slots = new Set([
    ...modelA.items.equipped.map((i) => i.slot),
    ...modelB.items.equipped.map((i) => i.slot),
  ]);
  const gearChanges: Array<{ slot: string; itemA: string; itemB: string }> = [];
  for (const slot of slots) {
    const a = modelA.items.equipped.find((i) => i.slot === slot);
    const b = modelB.items.equipped.find((i) => i.slot === slot);
    const sigA = a ? `${a.name} (${a.explicits.length} mods)` : 'Empty';
    const sigB = b ? `${b.name} (${b.explicits.length} mods)` : 'Empty';
    if (sigA !== sigB || a?.rawText !== b?.rawText) {
      gearChanges.push({ slot, itemA: sigA, itemB: sigB });
    }
  }

  const cfgKeys = new Set([
    ...Object.keys(modelA.config.inputs),
    ...Object.keys(modelB.config.inputs),
  ]);
  const configChanges: Array<{ key: string; valueA: string; valueB: string }> = [];
  for (const key of cfgKeys) {
    const va = modelA.config.inputs[key];
    const vb = modelB.config.inputs[key];
    if (String(va ?? 'unset') !== String(vb ?? 'unset')) {
      configChanges.push({ key, valueA: String(va ?? 'unset'), valueB: String(vb ?? 'unset') });
    }
  }

  return { labelA, labelB, deltas, gearChanges, configChanges };
}
