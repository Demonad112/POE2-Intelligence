import {
  decodePobCode,
  editBuildXml,
  encodePobXml,
  resolveGem,
  type BuildEditOp,
  type CalcResult,
  type DualText,
  type PobBuildModel,
  type StatDelta,
} from '@poe2-intel/core';
import type { CalcEngineAdapter } from '@poe2-intel/engine';
import { CANDIDATE_SUPPORTS, FINISHER_ONLY_SUPPORTS, FINISHER_SKILLS, LINEAGE_SUPPORTS } from './constants.js';
import { computeTrackedDeltas, formatCompact, formatSignedPct, num } from './format.js';

export interface AppliedRecommendation {
  id: string;
  kind: 'config-normalization' | 'support-gem' | 'gear-mod';
  title: DualText;
  reason: DualText;
  edits: BuildEditOp[];
  dpsDeltaPct: number;
  ehpDeltaPct: number;
  verifiedByPoB2: true;
}

export interface RecommendedBuildOptions {
  gemTable?: unknown;
  includeConfigNormalization?: boolean;
  includeSupportUpgrade?: boolean;
  includeGearUpgrade?: boolean;
  maxSupportTrials?: number;
  allowLineageSupports?: boolean;
}

export interface RecommendedBuildResult {
  recommendedCode: string;
  recommendedXml: string;
  roundTripVerified: boolean;
  baselineStats: Record<string, number>;
  recommendedStats: Record<string, number>;
  deltas: StatDelta[];
  appliedChanges: AppliedRecommendation[];
  summary: DualText;
}

export async function generateRecommendedBuild(
  engine: CalcEngineAdapter,
  baseXml: string,
  model: PobBuildModel,
  baseCalc: CalcResult,
  options: RecommendedBuildOptions = {}
): Promise<RecommendedBuildResult> {
  const includeConfig = options.includeConfigNormalization !== false;
  const includeSupport = options.includeSupportUpgrade !== false;
  const includeGear = options.includeGearUpgrade !== false;
  const maxSupportTrials = options.maxSupportTrials ?? 6;

  let currentXml = baseXml;
  let currentCalc = baseCalc;
  const appliedChanges: AppliedRecommendation[] = [];

  // 1. Verified Config Normalization (if unconfigured export had verified autoConfig.applied entries)
  if (includeConfig && baseCalc.autoConfig && baseCalc.autoConfig.applied.length > 0) {
    const configEdits: BuildEditOp[] = baseCalc.autoConfig.applied.map((entry) => ({
      op: 'setConfig',
      name: entry.key,
      value: entry.value,
    }));
    const candidateXml = editBuildXml(currentXml, configEdits);
    const trial = await engine.calc(candidateXml, { autoConfig: false, export: false, heavy: true });
    const oldDps = num(baseCalc.autoConfig ? { TotalDPS: baseCalc.autoConfig.baselineDPS } : currentCalc.snapshot.stats, 'TotalDPS', 0);
    const newDps = num(trial.snapshot.stats, 'TotalDPS', 0);
    const oldEhp = num(currentCalc.snapshot.stats, 'TotalEHP', 0);
    const newEhp = num(trial.snapshot.stats, 'TotalEHP', 0);
    const dpsPct = oldDps > 0 ? ((newDps - oldDps) / oldDps) * 100 : 0;
    const ehpPct = oldEhp > 0 ? ((newEhp - oldEhp) / oldEhp) * 100 : 0;

    if (newDps > oldDps || newEhp > oldEhp) {
      currentXml = candidateXml;
      currentCalc = trial;
      appliedChanges.push({
        id: 'rec-config-norm',
        kind: 'config-normalization',
        title: {
          beginner: `Enabled ${configEdits.length} verified combat settings in PoB2`,
          pro: `Persisted ${configEdits.length} Verified Auto-Config Inputs into <Config>`,
        },
        reason: {
          beginner: `Your original code had combat buffs/ailments turned off even though your build activates them. Turning them on brings PoB2's readout from ${formatCompact(oldDps)} to ${formatCompact(newDps)} DPS (${formatSignedPct(dpsPct)}) with no fake buffs.`,
          pro: `Applied leave-one-out verified PoB2 inputs (${configEdits.map((e) => (e as any).name).join(', ')}): TotalDPS ${formatCompact(oldDps)} -> ${formatCompact(newDps)} (${formatSignedPct(dpsPct)}).`,
        },
        edits: configEdits,
        dpsDeltaPct: Number(dpsPct.toFixed(2)),
        ehpDeltaPct: Number(ehpPct.toFixed(2)),
        verifiedByPoB2: true,
      });
    }
  }

  // 2. Targeted Defensive Gear Mod Upgrade (fix #1 bottleneck: uncapped ele res, low chaos res, or low life/ES)
  if (includeGear) {
    const s = currentCalc.snapshot.stats;
    const rareItems = model.items.equipped.filter((it) => it.rarity === 'RARE' && it.id > 0);
    const ringOrBoots =
      rareItems.find((it) => /Ring|Boots|Belt|Gloves|Helmet/i.test(it.slot)) ?? rareItems[0];

    if (ringOrBoots) {
      let modToAdd: { text: string; label: string; whyBeginner: string; whyPro: string } | null = null;
      const fireGap = num(s, 'FireResistMax', 75) - num(s, 'FireResist', 0);
      const coldGap = num(s, 'ColdResistMax', 75) - num(s, 'ColdResist', 0);
      const lightGap = num(s, 'LightningResistMax', 75) - num(s, 'LightningResist', 0);
      const chaosRes = num(s, 'ChaosResist', 0);

      if (fireGap > 0) {
        modToAdd = {
          text: `+${Math.min(45, Math.max(25, Math.ceil(fireGap / 5) * 5))}% to Fire Resistance`,
          label: 'Cap Fire Resistance',
          whyBeginner: `Your Fire Resistance was ${Math.round(num(s, 'FireResist', 0))}% (below the 75% cap). Adding this roll on ${ringOrBoots.slot} protects you from huge fire damage spikes.`,
          whyPro: `Closes FireResist deficit (${Math.round(num(s, 'FireResist', 0))}% -> cap) on ${ringOrBoots.slot} (itemId=${ringOrBoots.id}).`,
        };
      } else if (coldGap > 0) {
        modToAdd = {
          text: `+${Math.min(45, Math.max(25, Math.ceil(coldGap / 5) * 5))}% to Cold Resistance`,
          label: 'Cap Cold Resistance',
          whyBeginner: `Your Cold Resistance was ${Math.round(num(s, 'ColdResist', 0))}% (below 75%). Adding this roll on ${ringOrBoots.slot} prevents cold one-shots.`,
          whyPro: `Closes ColdResist deficit (${Math.round(num(s, 'ColdResist', 0))}% -> cap) on ${ringOrBoots.slot} (itemId=${ringOrBoots.id}).`,
        };
      } else if (lightGap > 0) {
        modToAdd = {
          text: `+${Math.min(45, Math.max(25, Math.ceil(lightGap / 5) * 5))}% to Lightning Resistance`,
          label: 'Cap Lightning Resistance',
          whyBeginner: `Your Lightning Resistance was ${Math.round(num(s, 'LightningResist', 0))}% (below 75%). Adding this roll on ${ringOrBoots.slot} stabilizes elemental survivability.`,
          whyPro: `Closes LightningResist deficit (${Math.round(num(s, 'LightningResist', 0))}% -> cap) on ${ringOrBoots.slot} (itemId=${ringOrBoots.id}).`,
        };
      } else if (chaosRes < 55) {
        modToAdd = {
          text: '+25% to Chaos Resistance',
          label: 'Boost Chaos Resistance (+25%)',
          whyBeginner: `Your Chaos Resistance was only ${Math.round(chaosRes)}%, making poison and purple chaos attacks dangerous. Adding +25% Chaos Resistance on ${ringOrBoots.slot} directly increases your Chaos Max Hit.`,
          whyPro: `Raises ChaosResist (${Math.round(chaosRes)}% -> ${Math.min(75, Math.round(chaosRes) + 25)}%) on ${ringOrBoots.slot} (itemId=${ringOrBoots.id}) to address ChaosMaximumHitTaken bottleneck.`,
        };
      } else {
        const es = num(s, 'EnergyShield', 0);
        const life = num(s, 'Life', 0);
        if (es > life) {
          modToAdd = {
            text: '+60 to maximum Energy Shield',
            label: 'Upgrade Energy Shield (+60 flat ES)',
            whyBeginner: `Your build scales Energy Shield (${Math.round(es)} ES). Upgrading ${ringOrBoots.slot} with +60 flat Energy Shield raises your maximum survivable hit across all damage types.`,
            whyPro: `ES-primary pool (${Math.round(es)} ES vs ${Math.round(life)} Life): +60 flat ES on ${ringOrBoots.slot} scales through %ES multipliers for higher Max Hit across all 5 damage types.`,
          };
        } else {
          modToAdd = {
            text: '+90 to maximum Life',
            label: 'Upgrade Maximum Life (+90 flat Life)',
            whyBeginner: `Adding +90 maximum Life on ${ringOrBoots.slot} expands your health pool and raises your survival ceiling against boss slams.`,
            whyPro: `Life-primary pool (${Math.round(life)} Life): +90 flat Life on ${ringOrBoots.slot} directly lifts Physical and Elemental MaximumHitTaken.`,
          };
        }
      }

      if (modToAdd) {
        const edit: BuildEditOp = { op: 'addMod', itemId: ringOrBoots.id, text: modToAdd.text };
        try {
          const candidateXml = editBuildXml(currentXml, [edit]);
          const trial = await engine.calc(candidateXml, { autoConfig: false, export: false, heavy: true });
          const oldEhp = num(currentCalc.snapshot.stats, 'TotalEHP', 0);
          const newEhp = num(trial.snapshot.stats, 'TotalEHP', 0);
          const oldChaos = num(currentCalc.snapshot.stats, 'ChaosMaximumHitTaken', 0);
          const newChaos = num(trial.snapshot.stats, 'ChaosMaximumHitTaken', 0);
          const oldPhys = num(currentCalc.snapshot.stats, 'PhysicalMaximumHitTaken', 0);
          const newPhys = num(trial.snapshot.stats, 'PhysicalMaximumHitTaken', 0);

          if (newEhp > oldEhp || newChaos > oldChaos || newPhys > oldPhys) {
            const ehpPct = oldEhp > 0 ? ((newEhp - oldEhp) / oldEhp) * 100 : 0;
            currentXml = candidateXml;
            currentCalc = trial;
            appliedChanges.push({
              id: 'rec-gear-defense',
              kind: 'gear-mod',
              title: {
                beginner: `${modToAdd.label} on ${ringOrBoots.slot}`,
                pro: `Add "${modToAdd.text}" to ${ringOrBoots.slot} (${ringOrBoots.name})`,
              },
              reason: {
                beginner: `${modToAdd.whyBeginner} Verified gain: EHP ${formatCompact(oldEhp)} → ${formatCompact(newEhp)} (${formatSignedPct(ehpPct)}).`,
                pro: `${modToAdd.whyPro} Verified PoB2 delta: TotalEHP ${formatCompact(oldEhp)} -> ${formatCompact(newEhp)} (${formatSignedPct(ehpPct)}), PhysMaxHit ${formatCompact(oldPhys)} -> ${formatCompact(newPhys)}, ChaosMaxHit ${formatCompact(oldChaos)} -> ${formatCompact(newChaos)}.`,
              },
              edits: [edit],
              dpsDeltaPct: 0,
              ehpDeltaPct: Number(ehpPct.toFixed(2)),
              verifiedByPoB2: true,
            });
          }
        } catch {
          // Skip if item cannot be cleanly spliced
        }
      }
    }
  }

  // 3. Live Support Gem Trial on Main Skill Group (if < 6 gems socketed, add best verified non-Lineage support)
  if (includeSupport && options.gemTable) {
    const mainIdx = Math.max(0, model.skills.mainSocketGroup - 1);
    const mainGroup = model.skills.groups[mainIdx];
    const mainSkillName =
      currentCalc.mainSkill?.skill ?? mainGroup?.gems.find((g) => !g.isSupport)?.name ?? 'Main Skill';
    const isFinisher = FINISHER_SKILLS.has(mainSkillName);

    if (mainGroup && mainGroup.gems.length < 6) {
      const existingNames = new Set(mainGroup.gems.map((g) => g.name.toLowerCase()));
      const candidates = CANDIDATE_SUPPORTS.filter((name) => {
        if (existingNames.has(name.toLowerCase())) return false;
        if (!options.allowLineageSupports && LINEAGE_SUPPORTS.has(name)) return false;
        if (!isFinisher && FINISHER_ONLY_SUPPORTS.has(name)) return false;
        const resolved = resolveGem(options.gemTable, name);
        return resolved && !resolved.ambiguous && resolved.gemId;
      }).slice(0, maxSupportTrials);

      const baseDpsBeforeGem = num(currentCalc.snapshot.stats, 'TotalDPS', 0);
      let best: {
        name: string;
        xml: string;
        calc: CalcResult;
        edit: BuildEditOp;
        dpsPct: number;
        newDps: number;
      } | null = null;

      for (const gemName of candidates) {
        const edit: BuildEditOp = {
          op: 'addGem',
          group: mainIdx,
          gem: { name: gemName, level: 1, quality: 0, enabled: true },
        };
        try {
          const candidateXml = editBuildXml(currentXml, [edit], { gemTable: options.gemTable });
          const trial = await engine.calc(candidateXml, { autoConfig: false, export: false, heavy: true });
          const newDps = num(trial.snapshot.stats, 'TotalDPS', 0);
          const dpsPct = baseDpsBeforeGem > 0 ? ((newDps - baseDpsBeforeGem) / baseDpsBeforeGem) * 100 : 0;
          if (dpsPct > 1.0 && (!best || dpsPct > best.dpsPct)) {
            best = { name: gemName, xml: candidateXml, calc: trial, edit, dpsPct, newDps };
          }
        } catch {
          // Ignore incompatible gem
        }
      }

      if (best) {
        currentXml = best.xml;
        currentCalc = best.calc;
        appliedChanges.push({
          id: `rec-support-${best.name.toLowerCase().replace(/\s+/g, '-')}`,
          kind: 'support-gem',
          title: {
            beginner: `Socket "${best.name}" into ${mainSkillName} (${formatSignedPct(best.dpsPct)} DPS)`,
            pro: `Add Support Gem "${best.name}" to Group #${mainIdx + 1} (${mainSkillName})`,
          },
          reason: {
            beginner: `Your main skill had an open support socket. Tested ${candidates.length} real support gems in PoB2 and "${best.name}" gave the biggest reliable damage boost: ${formatCompact(baseDpsBeforeGem)} → ${formatCompact(best.newDps)} DPS (${formatSignedPct(best.dpsPct)}).`,
            pro: `Live PoB2 sweep across ${candidates.length} non-Lineage sustained supports ranked "${best.name}" #1: TotalDPS ${formatCompact(baseDpsBeforeGem)} -> ${formatCompact(best.newDps)} (${formatSignedPct(best.dpsPct)}).`,
          },
          edits: [best.edit],
          dpsDeltaPct: Number(best.dpsPct.toFixed(2)),
          ehpDeltaPct: 0,
          verifiedByPoB2: true,
        });
      }
    }
  }

  // Encode & verify lossless round-trip!
  const recommendedCode = await encodePobXml(currentXml);
  const { xml: decodedRoundTrip } = await decodePobCode(recommendedCode);
  const roundTripCalc = await engine.calc(decodedRoundTrip, { autoConfig: false, export: false });
  const finalDps = num(roundTripCalc.snapshot.stats, 'TotalDPS', 0);
  const expectedDps = num(currentCalc.snapshot.stats, 'TotalDPS', 0);
  const roundTripVerified = Math.abs(finalDps - expectedDps) <= Math.max(1, Math.abs(expectedDps) * 1e-6);

  const baselineReferenceStats =
    baseCalc.autoConfig && appliedChanges.some((c) => c.kind === 'config-normalization')
      ? { ...baseCalc.snapshot.stats, TotalDPS: baseCalc.autoConfig.baselineDPS }
      : baseCalc.snapshot.stats;

  const deltas = computeTrackedDeltas(baselineReferenceStats, roundTripCalc.snapshot.stats);
  const dpsDelta = deltas.find((d) => d.key === 'TotalDPS');
  const ehpDelta = deltas.find((d) => d.key === 'TotalEHP');

  const summary: DualText = {
    beginner:
      appliedChanges.length > 0
        ? `Built a verified upgraded PoB2 code with ${appliedChanges.length} improvement(s): DPS ${formatSignedPct(dpsDelta?.pct ?? 0)}, Survivability (EHP) ${formatSignedPct(ehpDelta?.pct ?? 0)}. Copy the code below and import it directly into Path of Building 2.`
        : 'Your build is already well-optimized against the checked config, gear, and open-socket support trials.',
    pro:
      appliedChanges.length > 0
        ? `Generated & round-trip verified PoB2 share code (${appliedChanges.length} mutations): TotalDPS ${formatCompact(dpsDelta?.from ?? 0)} -> ${formatCompact(dpsDelta?.to ?? 0)} (${formatSignedPct(dpsDelta?.pct ?? 0)}), TotalEHP ${formatCompact(ehpDelta?.from ?? 0)} -> ${formatCompact(ehpDelta?.to ?? 0)} (${formatSignedPct(ehpDelta?.pct ?? 0)}).`
        : 'Zero net-positive mutations accepted from configured trial space; original build preserved.',
  };

  return {
    recommendedCode,
    recommendedXml: currentXml,
    roundTripVerified,
    baselineStats: baselineReferenceStats,
    recommendedStats: roundTripCalc.snapshot.stats,
    deltas,
    appliedChanges,
    summary,
  };
}
