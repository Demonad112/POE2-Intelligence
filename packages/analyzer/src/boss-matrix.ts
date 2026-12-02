import type { DualText } from '@poe2-intel/core';
import { BOSS_PRESETS, type BossPresetThreshold } from './constants.js';
import { formatCompact, num } from './format.js';

export type ReadinessGrade = 'pass' | 'warn' | 'fail';

export interface DamageTypeCheck {
  type: 'physical' | 'fire' | 'cold' | 'lightning' | 'chaos';
  label: string;
  actualMaxHit: number;
  threshold: number;
  ratio: number;
  grade: ReadinessGrade;
}

export interface BossTierAssessment {
  preset: BossPresetThreshold;
  overallGrade: ReadinessGrade;
  checks: DamageTypeCheck[];
  weakestLink: DamageTypeCheck;
  summary: DualText;
}

export interface BossReadinessMatrix {
  tiers: BossTierAssessment[];
  lowestMaxHit: DamageTypeCheck;
}

const TYPE_MAP: Array<{ type: DamageTypeCheck['type']; label: string; statKey: string }> = [
  { type: 'physical', label: 'Physical', statKey: 'PhysicalMaximumHitTaken' },
  { type: 'fire', label: 'Fire', statKey: 'FireMaximumHitTaken' },
  { type: 'cold', label: 'Cold', statKey: 'ColdMaximumHitTaken' },
  { type: 'lightning', label: 'Lightning', statKey: 'LightningMaximumHitTaken' },
  { type: 'chaos', label: 'Chaos', statKey: 'ChaosMaximumHitTaken' },
];

function gradeRatio(ratio: number): ReadinessGrade {
  if (ratio >= 1.0) return 'pass';
  if (ratio >= 0.72) return 'warn';
  return 'fail';
}

export function evaluateBossReadiness(stats: Record<string, number>): BossReadinessMatrix {
  const tiers: BossTierAssessment[] = (['t15', 'pinnacle', 'uber'] as const).map((id) => {
    const preset = BOSS_PRESETS[id];
    const checks: DamageTypeCheck[] = TYPE_MAP.map(({ type, label, statKey }) => {
      const actualMaxHit = Math.round(num(stats, statKey, 0));
      const threshold = preset.thresholds[type];
      const ratio = threshold > 0 ? actualMaxHit / threshold : 1;
      return {
        type,
        label,
        actualMaxHit,
        threshold,
        ratio: Number(ratio.toFixed(2)),
        grade: gradeRatio(ratio),
      };
    });

    const weakestLink = [...checks].sort((a, b) => a.ratio - b.ratio)[0];
    const overallGrade: ReadinessGrade = checks.some((c) => c.grade === 'fail')
      ? 'fail'
      : checks.some((c) => c.grade === 'warn')
        ? 'warn'
        : 'pass';

    const summary: DualText = {
      beginner:
        overallGrade === 'pass'
          ? `Your defenses can absorb ${preset.label} big hits comfortably.`
          : `Watch out for ${weakestLink.label} hits in ${preset.label} fights — your current tankiness (${formatCompact(weakestLink.actualMaxHit)}) is below the safe target (${formatCompact(weakestLink.threshold)}).`,
      pro:
        overallGrade === 'pass'
          ? `All 5 damage-type Max Hits clear ${preset.label} thresholds (weakest: ${weakestLink.label} ${formatCompact(weakestLink.actualMaxHit)} / ${formatCompact(weakestLink.threshold)}, ${(weakestLink.ratio * 100).toFixed(0)}%).`
          : `Bottleneck: ${weakestLink.label} Max Hit ${formatCompact(weakestLink.actualMaxHit)} vs ${formatCompact(weakestLink.threshold)} target (${(weakestLink.ratio * 100).toFixed(0)}%).`,
    };

    return { preset, overallGrade, checks, weakestLink, summary };
  });

  const pinnacleChecks = tiers[1].checks;
  const lowestMaxHit = [...pinnacleChecks].sort((a, b) => a.actualMaxHit - b.actualMaxHit)[0];

  return { tiers, lowestMaxHit };
}
