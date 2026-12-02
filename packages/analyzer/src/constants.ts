import type { BossTier } from '@poe2-intel/core';

export const LINEAGE_SUPPORTS = new Set([
  "Rakiata's Flow",
  "Garukhan's Resolve",
  "Zerphi's Infamy",
  "Dialla's Desire",
  "Atziri's Acuity",
  "Kulemak's Dominion",
]);

export const FINISHER_SKILLS = new Set([
  'Falling Thunder',
  'Hollow Resonance',
  'Hammer of the Gods',
  'Sunder',
  'Supercharged Slam',
  'Plasma Blast',
  'Snipe',
  'Comet',
  'Flameblast',
  'Detonate Dead',
  'Flicker Strike',
]);

export const FINISHER_ONLY_SUPPORTS = new Set([
  'Culmination',
  'Rageforged',
  'Hourglass',
  'Fist of War',
]);

export interface BossPresetThreshold {
  id: 't15' | 'pinnacle' | 'uber';
  bossTier: BossTier;
  enemyLevel: number;
  label: string;
  subtitle: string;
  thresholds: {
    physical: number;
    fire: number;
    cold: number;
    lightning: number;
    chaos: number;
  };
  targetDps: number;
}

export const BOSS_PRESETS: Record<'t15' | 'pinnacle' | 'uber', BossPresetThreshold> = {
  t15: {
    id: 't15',
    bossTier: 'Boss',
    enemyLevel: 79,
    label: 'T15 Map Boss',
    subtitle: 'Juiced Tier 15–16 Waystone bosses & map slam telegraphs',
    thresholds: {
      physical: 8000,
      fire: 20000,
      cold: 20000,
      lightning: 20000,
      chaos: 12000,
    },
    targetDps: 150000,
  },
  pinnacle: {
    id: 'pinnacle',
    bossTier: 'Pinnacle',
    enemyLevel: 82,
    label: 'Pinnacle Boss',
    subtitle: 'Arbiter of Ash, Xesht, Olroth, King in the Mists (Standard Pinnacle, 3% ele pen)',
    thresholds: {
      physical: 12000,
      fire: 32000,
      cold: 32000,
      lightning: 32000,
      chaos: 18000,
    },
    targetDps: 350000,
  },
  uber: {
    id: 'uber',
    bossTier: 'Uber',
    enemyLevel: 84,
    label: 'Uber Pinnacle Boss',
    subtitle: 'Uber Pinnacle encounters (70% less damage taken, 8% ele pen)',
    thresholds: {
      physical: 18000,
      fire: 45000,
      cold: 45000,
      lightning: 45000,
      chaos: 25000,
    },
    targetDps: 250000,
  },
};

/**
 * Curated high-impact, non-Lineage, non-finisher-locked PoE2 support gems for live trial testing.
 * Every candidate is resolved against gems.json before testing in PoB2 WASM.
 */
export const CANDIDATE_SUPPORTS = [
  'Concentrated Effect',
  'Martial Tempo',
  'Arcane Tempo',
  'Primal Armament',
  'Elemental Focus',
  'Lightning Infusion',
  'Cold Infusion',
  'Fire Infusion',
  'Supercritical',
  'Inevitable Critical',
  'Heft',
  'Brutality',
  'Considered Casting',
  'Controlled Destruction',
  'Close Combat',
  'Ambush',
  'Execute',
  'Rising Tempest',
];

export const TRACKED_DELTA_STATS: Array<{ key: string; label: string }> = [
  { key: 'TotalDPS', label: 'Sustained DPS (TotalDPS)' },
  { key: 'CombinedDPS', label: 'Combined DPS (incl. DoT)' },
  { key: 'FullDPS', label: 'Full DPS (Selected Groups)' },
  { key: 'TotalEHP', label: 'Effective Hit Pool (EHP)' },
  { key: 'Life', label: 'Maximum Life' },
  { key: 'EnergyShield', label: 'Energy Shield' },
  { key: 'PhysicalMaximumHitTaken', label: 'Physical Max Hit' },
  { key: 'FireMaximumHitTaken', label: 'Fire Max Hit' },
  { key: 'ColdMaximumHitTaken', label: 'Cold Max Hit' },
  { key: 'LightningMaximumHitTaken', label: 'Lightning Max Hit' },
  { key: 'ChaosMaximumHitTaken', label: 'Chaos Max Hit' },
];
