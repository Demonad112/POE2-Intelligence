import type { CalcResult, DualText, PobBuildModel, ProvenanceSource, Severity } from '@poe2-intel/core';
import { FINISHER_ONLY_SUPPORTS, FINISHER_SKILLS, LINEAGE_SUPPORTS } from './constants.js';
import { formatCompact, num } from './format.js';

export interface AuditFinding {
  id: string;
  category: 'defense' | 'offense' | 'sustain' | 'config' | 'skills' | 'gear';
  severity: Severity;
  provenance: ProvenanceSource;
  title: DualText;
  detail: DualText;
  action: DualText;
  metrics?: Record<string, string | number>;
}

export function auditBuild(model: PobBuildModel, calc: CalcResult): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const stats = calc.snapshot.stats;
  const prov = calc.provenance;

  // 1. Unconfigured build check (verified via real PoB2 autoConfig)
  if (calc.autoConfig && calc.autoConfig.applied.length > 0) {
    const baseDps = calc.autoConfig.baselineDPS;
    const cfgDps = calc.autoConfig.configuredDPS;
    const pct = baseDps > 0 ? ((cfgDps - baseDps) / baseDps) * 100 : 0;
    if (pct >= 10) {
      findings.push({
        id: 'config-unconfigured',
        category: 'config',
        severity: 'warning',
        provenance: 'auto-configured',
        title: {
          beginner: 'Your PoB2 combat settings were mostly turned off',
          pro: `Unconfigured Export Detected (+${pct.toFixed(1)}% TotalDPS under verified auto-config)`,
        },
        detail: {
          beginner: `As exported, PoB2 showed ${formatCompact(baseDps)} DPS because charges, ailments, or combat buffs you actually generate weren't checked. With ${calc.autoConfig.applied.length} verified combat settings enabled, your real DPS is ${formatCompact(cfgDps)}.`,
          pro: `Baseline TotalDPS ${formatCompact(baseDps)} -> Auto-Configured ${formatCompact(cfgDps)} across ${calc.autoConfig.applied.length} verified PoB2 inputs (${calc.autoConfig.applied.map((a) => a.key).join(', ')}).`,
        },
        action: {
          beginner: 'Use the "Generate Recommended PoB2 Code" tab to save a properly configured share code.',
          pro: 'Persist verified autoConfig inputs into <Config> via Recommended Code Generator so PoB2 desktop matches live combat state.',
        },
        metrics: {
          baselineDPS: Math.round(baseDps),
          configuredDPS: Math.round(cfgDps),
          appliedToggles: calc.autoConfig.applied.length,
        },
      });
    }
  }

  // 2. Elemental resistances & OverCap
  const eleRes: Array<{ name: string; resKey: string; overKey: string; maxKey: string }> = [
    { name: 'Fire', resKey: 'FireResist', overKey: 'FireResistOverCap', maxKey: 'FireResistMax' },
    { name: 'Cold', resKey: 'ColdResist', overKey: 'ColdResistOverCap', maxKey: 'ColdResistMax' },
    { name: 'Lightning', resKey: 'LightningResist', overKey: 'LightningResistOverCap', maxKey: 'LightningResistMax' },
  ];

  const uncappedEle = eleRes.filter((r) => num(stats, r.resKey, 0) < num(stats, r.maxKey, 75));
  if (uncappedEle.length > 0) {
    const summaryList = uncappedEle
      .map((r) => `${r.name} ${Math.round(num(stats, r.resKey, 0))}%/${Math.round(num(stats, r.maxKey, 75))}%`)
      .join(', ');
    findings.push({
      id: 'defense-ele-uncapped',
      category: 'defense',
      severity: 'critical',
      provenance: prov,
      title: {
        beginner: 'Elemental resistances are not capped',
        pro: `Uncapped Elemental Resistances: ${summaryList}`,
      },
      detail: {
        beginner: `In Path of Exile 2, endgame damage assumes you have 75% Fire, Cold, and Lightning resistance. Even being 10% short makes you take 40% more elemental damage (${summaryList}).`,
        pro: `Effective elemental EHP and Max Hit collapse below cap (${summaryList}). Pinnacle bosses also apply 3% penetration (8% on Uber).`,
      },
      action: {
        beginner: 'Swap a ring, belt, or boots modifier to cap all three elemental resistances to at least 75%.',
        pro: 'Add missing elemental resistance suffixes on rings/belt/boots or allocate a resistance cluster; target >= 75% with +10% overcap.',
      },
    });
  } else {
    const lowOvercap = eleRes.filter((r) => num(stats, r.overKey, 0) < 8);
    if (lowOvercap.length > 0) {
      findings.push({
        id: 'defense-ele-low-overcap',
        category: 'defense',
        severity: 'info',
        provenance: prov,
        title: {
          beginner: 'Elemental resistances are capped, with tight room against debuffs',
          pro: `Tight Elemental Overcap (< +8%): ${lowOvercap.map((r) => `${r.name} +${Math.round(num(stats, r.overKey, 0))}%`).join(', ')}`,
        },
        detail: {
          beginner: 'You hit the 75% cap, which is great, but curses or exposure from bosses can dip you below 75%.',
          pro: 'Low overcap leaves elemental Max Hit vulnerable to Exposure/Elemental Weakness map mods.',
        },
        action: {
          beginner: 'Keep an eye out for an extra 10–15% resistance roll on future gear upgrades.',
          pro: 'Buffer elemental overcap to +15–20% when upgrading suffix slots.',
        },
      });
    }
  }

  // 3. Chaos resistance
  const chaosRes = Math.round(num(stats, 'ChaosResist', 0));
  if (chaosRes < 40) {
    findings.push({
      id: 'defense-chaos-res',
      category: 'defense',
      severity: chaosRes < 0 ? 'critical' : 'warning',
      provenance: prov,
      title: {
        beginner: `Chaos resistance is low (${chaosRes}%)`,
        pro: `Low Chaos Resistance (${chaosRes}%, Chaos Max Hit: ${formatCompact(num(stats, 'ChaosMaximumHitTaken', 0))})`,
      },
      detail: {
        beginner: `Purple/poison chaos attacks hit very hard in maps and bosses. At ${chaosRes}%, chaos hits are one of the fastest ways to get one-shot.`,
        pro: `ChaosResist=${chaosRes}% yields ChaosMaximumHitTaken=${formatCompact(num(stats, 'ChaosMaximumHitTaken', 0))}. Target >= 50–75% for T15+/Pinnacle.`,
      },
      action: {
        beginner: 'Look for +20% to +30% Chaos Resistance on a ring, amulet, or boots.',
        pro: 'Prioritize T1–T2 Chaos Resistance suffixes (Amethyst Ring base or belt/boots suffix) to raise Chaos Max Hit.',
      },
      metrics: { chaosRes, chaosMaxHit: Math.round(num(stats, 'ChaosMaximumHitTaken', 0)) },
    });
  }

  // 4. Lowest fatal Max Hit & Pool check
  const physMaxHit = Math.round(num(stats, 'PhysicalMaximumHitTaken', 0));
  const life = Math.round(num(stats, 'Life', 0));
  const es = Math.round(num(stats, 'EnergyShield', 0));
  const totalPool = life + es;
  if (physMaxHit > 0 && physMaxHit < 10000) {
    findings.push({
      id: 'defense-phys-max-hit',
      category: 'defense',
      severity: physMaxHit < 6500 ? 'critical' : 'warning',
      provenance: prov,
      title: {
        beginner: `Big physical hits can one-shot you (${formatCompact(physMaxHit)} max hit)`,
        pro: `Physical Max Hit Bottleneck: ${formatCompact(physMaxHit)} (Life ${life} + ES ${es} = ${totalPool})`,
      },
      detail: {
        beginner: `Your combined health + energy shield pool is ${formatCompact(totalPool)}, and you can survive a single physical hit up to ${formatCompact(physMaxHit)}. Heavy boss slams can exceed this.`,
        pro: `PhysicalMaximumHitTaken (${formatCompact(physMaxHit)}) is below the 12k Pinnacle threshold. EHP (${formatCompact(num(stats, 'TotalEHP', 0))}) can mask a thin single-hit ceiling when evasion/block carries EHP.`,
      },
      action: {
        beginner: 'Add flat Life or Energy Shield rolls on chest, helmet, and rings, or layer physical damage reduction.',
        pro: 'Scale raw pool (Life/ES) or physical-taken-as-elemental / armour mitigation rather than relying solely on avoidance.',
      },
      metrics: { physMaxHit, life, es, totalEHP: Math.round(num(stats, 'TotalEHP', 0)) },
    });
  }

  // 5. Hit Chance / Accuracy
  const hitChance = num(stats, 'HitChance', 100);
  if (hitChance > 0 && hitChance < 98) {
    findings.push({
      id: 'offense-hit-chance',
      category: 'offense',
      severity: hitChance < 92 ? 'critical' : 'warning',
      provenance: prov,
      title: {
        beginner: `Your attacks miss ${(100 - hitChance).toFixed(1)}% of the time`,
        pro: `Sub-100% Accuracy: HitChance ${hitChance.toFixed(1)}% (Effective DPS & Crit penalty)`,
      },
      detail: {
        beginner: `Missing attacks directly cuts your damage AND prevents critical strikes from landing cleanly.`,
        pro: `PoB2 HitChance=${hitChance.toFixed(2)}%. Accuracy scales both hit rate and crit confirmation.`,
      },
      action: {
        beginner: 'Get flat Accuracy Rating on gloves, rings, or helmet, or pick up an accuracy passive node.',
        pro: 'Cap HitChance to 100% via flat Accuracy suffixes or Dexterity/Precision scaling.',
      },
      metrics: { hitChance: Number(hitChance.toFixed(2)) },
    });
  }

  // 6. Resource Sustain (Mana & Spirit)
  const manaCost = num(stats, 'ManaCost', 0);
  const speed = num(stats, 'Speed', 0);
  const manaRegen = num(stats, 'ManaRegenRecovery', num(stats, 'ManaRegen', 0));
  const manaPerSec = manaCost * speed;
  if (manaPerSec > 0 && manaRegen > 0 && manaPerSec > manaRegen * 1.35) {
    findings.push({
      id: 'sustain-mana',
      category: 'sustain',
      severity: 'warning',
      provenance: prov,
      title: {
        beginner: 'You spend mana faster than you regenerate it',
        pro: `Mana Sustain Deficit: ${manaPerSec.toFixed(1)}/s spend vs ${manaRegen.toFixed(1)}/s regen`,
      },
      detail: {
        beginner: `Casting/attacking continuously costs ~${Math.round(manaPerSec)} mana per second, while passive regen only covers ${Math.round(manaRegen)}/s. You will rely heavily on mana flasks or leech during long boss fights.`,
        pro: `ManaCost (${manaCost}) × Speed (${speed.toFixed(2)}/s) = ${manaPerSec.toFixed(1)}/s vs ManaRegenRecovery ${manaRegen.toFixed(1)}/s.`,
      },
      action: {
        beginner: 'Look for Mana Leech, Mana Regeneration Rate, or Mana on Kill, or lower support gem cost multipliers.',
        pro: 'Close the mana gap via Mana Leech, % Mana Regen suffixes, Inspiration/cost-reduction, or passive regen nodes.',
      },
      metrics: { manaPerSec: Number(manaPerSec.toFixed(1)), manaRegen: Number(manaRegen.toFixed(1)) },
    });
  }

  const spiritUnreserved = num(stats, 'SpiritUnreserved', 0);
  const spiritTotal = num(stats, 'Spirit', 0);
  if (spiritTotal > 0 && spiritUnreserved < 0) {
    findings.push({
      id: 'sustain-spirit-overreserved',
      category: 'sustain',
      severity: 'critical',
      provenance: prov,
      title: {
        beginner: 'Your persistent buffs use more Spirit than you have',
        pro: `Negative Unreserved Spirit: ${spiritUnreserved} / ${spiritTotal}`,
      },
      detail: {
        beginner: `You are ${Math.abs(spiritUnreserved)} Spirit short, so one or more auras/heralds will not turn on in-game.`,
        pro: `SpiritUnreserved=${spiritUnreserved} (Spirit=${spiritTotal}). PoB2 reservation exceeds available pool.`,
      },
      action: {
        beginner: 'Add Spirit on your chest/amulet/sceptre or turn off one persistent buff.',
        pro: 'Increase flat Spirit (body armour/amulet/sceptre) or disable a Spirit gem to bring SpiritUnreserved >= 0.',
      },
    });
  }

  // 7. Skill & Support Gem Rules (Sustained vs Finisher, Lineage, showAverage)
  const mainGroup = model.skills.groups[Math.max(0, model.skills.mainSocketGroup - 1)];
  const mainSkillName = calc.mainSkill?.skill ?? mainGroup?.gems.find((g) => !g.isSupport)?.name ?? 'Main Skill';
  const isFinisher = FINISHER_SKILLS.has(mainSkillName);

  if (mainGroup) {
    const badFinisherSupports = mainGroup.gems.filter(
      (g) => g.enabled && FINISHER_ONLY_SUPPORTS.has(g.name) && !isFinisher
    );
    if (badFinisherSupports.length > 0) {
      findings.push({
        id: 'skills-finisher-on-spammed',
        category: 'skills',
        severity: 'warning',
        provenance: prov,
        title: {
          beginner: `Burst-only support gem used on a spammed skill (${badFinisherSupports.map((g) => g.name).join(', ')})`,
          pro: `Sustained vs Finisher Rule Violation: ${badFinisherSupports.map((g) => g.name).join(', ')} on ${mainSkillName}`,
        },
        detail: {
          beginner: `${badFinisherSupports.map((g) => g.name).join(', ')} consumes Combo/Rage or requires cooldown windows, so it looks huge on paper in PoB2 but underperforms when you spam ${mainSkillName}.`,
          pro: `Finisher-only support(s) socketed in non-finisher main skill "${mainSkillName}". Replace with consistent sustained multipliers.`,
        },
        action: {
          beginner: `Swap ${badFinisherSupports[0].name} for a reliable always-on damage support.`,
          pro: 'Test sustained non-Lineage supports in Scenario Lab to replace conditional burst supports.',
        },
      });
    }

    const lineageUsed = mainGroup.gems.filter((g) => g.enabled && LINEAGE_SUPPORTS.has(g.name));
    if (lineageUsed.length > 0) {
      findings.push({
        id: 'skills-lineage-detected',
        category: 'skills',
        severity: 'info',
        provenance: prov,
        title: {
          beginner: `Uses rare endgame Lineage support: ${lineageUsed.map((g) => g.name).join(', ')}`,
          pro: `Lineage Support Active: ${lineageUsed.map((g) => g.name).join(', ')}`,
        },
        detail: {
          beginner: 'Lineage supports are expensive pinnacle drops. Keep that in mind if you are following or budgeting this build.',
          pro: 'Lineage supports are excluded from automatic recommendations by default unless explicitly opted in.',
        },
        action: {
          beginner: 'No action needed if you already own it; otherwise test a standard support in Scenario Lab.',
          pro: 'Verify acquisition budget or benchmark a standard support fallback.',
        },
      });
    }
  }

  if (calc.mainSkill?.showAverage) {
    findings.push({
      id: 'skills-show-average',
      category: 'skills',
      severity: 'info',
      provenance: prov,
      title: {
        beginner: `${mainSkillName} is measured per-hit/per-use rather than continuous DPS`,
        pro: `showAverage=true on ${mainSkillName} (AverageDamage=${formatCompact(num(stats, 'AverageDamage', 0))} vs TotalDPS=${formatCompact(num(stats, 'TotalDPS', 0))})`,
      },
      detail: {
        beginner: 'Because this skill triggers on a cooldown or payoff window, look at Average Damage per cast alongside Total DPS.',
        pro: 'PoB2 flags mainSkill.showAverage=true; CombinedDPS may sit below theoretical sustained TotalDPS. Never sum groups blindly as rotation DPS.',
      },
      action: {
        beginner: 'Compare upgrades using both Average Damage per hit and Combined DPS.',
        pro: 'Evaluate upgrades on AverageDamage and CombinedDPS rather than raw Speed-inflated TotalDPS.',
      },
    });
  }

  // 8. Gear Affix Tier Audit (from disco affix-tiers annotations)
  const weakSlots: Array<{ slot: string; name: string; lowTierCount: number }> = [];
  for (const item of model.items.equipped) {
    if (item.rarity !== 'RARE') continue;
    const lowTiers = item.explicits.filter((m) => typeof m.tier === 'number' && m.tier >= 6);
    if (lowTiers.length >= 2) {
      weakSlots.push({ slot: item.slot, name: item.name, lowTierCount: lowTiers.length });
    }
  }
  if (weakSlots.length > 0) {
    findings.push({
      id: 'gear-low-tier-affixes',
      category: 'gear',
      severity: 'info',
      provenance: 'exported',
      title: {
        beginner: `${weakSlots.length} rare gear piece(s) have multiple low-tier modifiers`,
        pro: `Low-Tier Affix Slots (T6+ mods >= 2): ${weakSlots.map((w) => `${w.slot} (${w.lowTierCount})`).join(', ')}`,
      },
      detail: {
        beginner: `These slots are your easiest, cheapest gear upgrades: ${weakSlots.map((w) => w.slot).join(', ')}.`,
        pro: `Affix tier annotation flagged >=2 T6+ explicit rolls on: ${weakSlots.map((w) => `${w.slot} [${w.name}]`).join(', ')}.`,
      },
      action: {
        beginner: `Inspect ${weakSlots[0].slot} in the Inspector tab and test a better roll in Scenario Lab.`,
        pro: `Target ${weakSlots[0].slot} for first suffix/prefix upgrade; verify real DPS/EHP gain in Scenario Lab.`,
      },
    });
  }

  // Positive check if no criticals
  if (!findings.some((f) => f.severity === 'critical')) {
    findings.push({
      id: 'overall-no-critical',
      category: 'defense',
      severity: 'good',
      provenance: prov,
      title: {
        beginner: 'No emergency red flags detected in core resistances or Spirit',
        pro: 'Baseline Structural Checks Passed (No Critical Resistance/Spirit/Accuracy Failures)',
      },
      detail: {
        beginner: 'Your core setup is functional. Focus on the warnings below and test upgrades in Scenario Lab to push higher endgame tiers.',
        pro: 'Primary elemental caps and Spirit reservation are valid; optimize remaining Max Hit bottlenecks and DPS multipliers.',
      },
      action: {
        beginner: 'Check the Boss Readiness Matrix and try generating a recommended PoB2 code.',
        pro: 'Stress-test against Pinnacle/Uber presets and evaluate live support/affix upgrade candidates.',
      },
    });
  }

  const order: Record<Severity, number> = { critical: 0, warning: 1, info: 2, good: 3 };
  return findings.sort((a, b) => order[a.severity] - order[b.severity]);
}
