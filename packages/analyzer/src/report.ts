import type { CalcResult, DualText, EngineBackendLabel, PobBuildModel, ProvenanceSource, ViewMode } from '@poe2-intel/core';
import { auditBuild, type AuditFinding } from './auditor.js';
import { evaluateBossReadiness, type BossReadinessMatrix } from './boss-matrix.js';
import { formatCompact, num } from './format.js';

export interface OffenseSummary {
  mainSkill: string;
  showAverage: boolean;
  totalDps: number;
  combinedDps: number;
  fullDps: number;
  averageDamage: number;
  speed: number;
  critChance: number;
  critMultiplier: number;
  hitChance: number;
}

export interface DefenseSummary {
  life: number;
  energyShield: number;
  totalPool: number;
  totalEhp: number;
  armour: number;
  evasion: number;
  evadeChance: number;
  blockChance: number;
  physDr: number;
  resists: {
    fire: { value: number; max: number; overcap: number };
    cold: { value: number; max: number; overcap: number };
    lightning: { value: number; max: number; overcap: number };
    chaos: { value: number; max: number; overcap: number };
  };
  maxHits: {
    physical: number;
    fire: number;
    cold: number;
    lightning: number;
    chaos: number;
  };
}

export interface ResourceSummary {
  mana: number;
  manaCost: number;
  manaRegen: number;
  manaSpendPerSec: number;
  spirit: number;
  spiritUnreserved: number;
  str: number;
  dex: number;
  int: number;
}

export interface BuildIntelligenceReport {
  generatedAt: string;
  pobVersion: string;
  pinCommit: string;
  provenance: ProvenanceSource;
  /** Runtime that executed the calc (same pinned WASM everywhere); separate from provenance. */
  engineBackend?: EngineBackendLabel;
  character: PobBuildModel['character'];
  headline: DualText;
  offense: OffenseSummary;
  defense: DefenseSummary;
  resources: ResourceSummary;
  bossMatrix: BossReadinessMatrix;
  findings: AuditFinding[];
  counts: {
    critical: number;
    warning: number;
    info: number;
    good: number;
  };
}

export function analyzeBuild(model: PobBuildModel, calc: CalcResult): BuildIntelligenceReport {
  const s = calc.snapshot.stats;
  const mainGroup = model.skills.groups[Math.max(0, model.skills.mainSocketGroup - 1)];
  const mainSkill = calc.mainSkill?.skill ?? mainGroup?.gems.find((g) => !g.isSupport)?.name ?? 'Main Skill';

  const offense: OffenseSummary = {
    mainSkill,
    showAverage: Boolean(calc.mainSkill?.showAverage),
    totalDps: num(s, 'TotalDPS', 0),
    combinedDps: num(s, 'CombinedDPS', 0),
    fullDps: num(s, 'FullDPS', 0),
    averageDamage: num(s, 'AverageDamage', 0),
    speed: num(s, 'Speed', 0),
    critChance: num(s, 'CritChance', 0),
    critMultiplier: num(s, 'CritMultiplier', 1),
    hitChance: num(s, 'HitChance', 100),
  };

  const life = Math.round(num(s, 'Life', 0));
  const energyShield = Math.round(num(s, 'EnergyShield', 0));

  const defense: DefenseSummary = {
    life,
    energyShield,
    totalPool: life + energyShield,
    totalEhp: Math.round(num(s, 'TotalEHP', 0)),
    armour: Math.round(num(s, 'Armour', 0)),
    evasion: Math.round(num(s, 'Evasion', 0)),
    evadeChance: Math.round(num(s, 'EvadeChance', 0)),
    blockChance: Math.round(num(s, 'EffectiveBlockChance', num(s, 'BlockChance', 0))),
    physDr: Math.round(num(s, 'PhysicalDamageReduction', 0)),
    resists: {
      fire: {
        value: Math.round(num(s, 'FireResist', 0)),
        max: Math.round(num(s, 'FireResistMax', 75)),
        overcap: Math.round(num(s, 'FireResistOverCap', 0)),
      },
      cold: {
        value: Math.round(num(s, 'ColdResist', 0)),
        max: Math.round(num(s, 'ColdResistMax', 75)),
        overcap: Math.round(num(s, 'ColdResistOverCap', 0)),
      },
      lightning: {
        value: Math.round(num(s, 'LightningResist', 0)),
        max: Math.round(num(s, 'LightningResistMax', 75)),
        overcap: Math.round(num(s, 'LightningResistOverCap', 0)),
      },
      chaos: {
        value: Math.round(num(s, 'ChaosResist', 0)),
        max: Math.round(num(s, 'ChaosResistMax', 75)),
        overcap: Math.round(num(s, 'ChaosResistOverCap', 0)),
      },
    },
    maxHits: {
      physical: Math.round(num(s, 'PhysicalMaximumHitTaken', 0)),
      fire: Math.round(num(s, 'FireMaximumHitTaken', 0)),
      cold: Math.round(num(s, 'ColdMaximumHitTaken', 0)),
      lightning: Math.round(num(s, 'LightningMaximumHitTaken', 0)),
      chaos: Math.round(num(s, 'ChaosMaximumHitTaken', 0)),
    },
  };

  const manaCost = num(s, 'ManaCost', 0);
  const resources: ResourceSummary = {
    mana: Math.round(num(s, 'Mana', 0)),
    manaCost,
    manaRegen: Number(num(s, 'ManaRegenRecovery', num(s, 'ManaRegen', 0)).toFixed(1)),
    manaSpendPerSec: Number((manaCost * offense.speed).toFixed(1)),
    spirit: Math.round(num(s, 'Spirit', 0)),
    spiritUnreserved: Math.round(num(s, 'SpiritUnreserved', 0)),
    str: Math.round(num(s, 'Str', 0)),
    dex: Math.round(num(s, 'Dex', 0)),
    int: Math.round(num(s, 'Int', 0)),
  };

  const bossMatrix = evaluateBossReadiness(s);
  const findings = auditBuild(model, calc);
  const counts = {
    critical: findings.filter((f) => f.severity === 'critical').length,
    warning: findings.filter((f) => f.severity === 'warning').length,
    info: findings.filter((f) => f.severity === 'info').length,
    good: findings.filter((f) => f.severity === 'good').length,
  };

  const ascLabel =
    model.character.ascendName && model.character.ascendName !== 'None'
      ? model.character.ascendName
      : model.character.className;

  const headline: DualText = {
    beginner: `Level ${model.character.level} ${ascLabel} (${mainSkill}) deals ${formatCompact(offense.totalDps)} DPS with ${formatCompact(defense.totalPool)} Life+ES. ${counts.critical > 0 ? `Fix ${counts.critical} urgent defense issue(s) first.` : `Ready to optimize ${bossMatrix.lowestMaxHit.label} survivability (${formatCompact(bossMatrix.lowestMaxHit.actualMaxHit)} max hit).`}`,
    pro: `L${model.character.level} ${ascLabel} | ${mainSkill}: TotalDPS ${formatCompact(offense.totalDps)} / Combined ${formatCompact(offense.combinedDps)} | EHP ${formatCompact(defense.totalEhp)} | Lowest Max Hit: ${bossMatrix.lowestMaxHit.label} ${formatCompact(bossMatrix.lowestMaxHit.actualMaxHit)} | Findings: ${counts.critical}C/${counts.warning}W/${counts.info}I.`,
  };

  return {
    generatedAt: new Date().toISOString(),
    pobVersion: calc.pobVersion,
    pinCommit: calc.pinCommit,
    provenance: calc.provenance,
    engineBackend: calc.engineBackend,
    character: model.character,
    headline,
    offense,
    defense,
    resources,
    bossMatrix,
    findings,
    counts,
  };
}

export function exportReportMarkdown(report: BuildIntelligenceReport, mode: ViewMode): string {
  const lines: string[] = [];
  const asc =
    report.character.ascendName && report.character.ascendName !== 'None'
      ? `${report.character.ascendName} (${report.character.className})`
      : report.character.className;

  lines.push(`# POE2 Intelligence Report — Level ${report.character.level} ${asc}`);
  lines.push(`- **Mode**: ${mode === 'beginner' ? 'Beginner Guide' : 'Pro Technical Telemetry'}`);
  lines.push(
    `- **Engine**: PoB2 v${report.pobVersion} (\`${report.pinCommit.slice(0, 10)}\`, provenance: \`${report.provenance}\`${report.engineBackend ? `, ran on: \`${report.engineBackend}\`` : ''})`
  );
  lines.push(`- **Main Skill**: ${report.offense.mainSkill}`);
  lines.push('');
  lines.push(`> ${report.headline[mode]}`);
  lines.push('');
  lines.push('## Core Metrics');
  lines.push(`| Metric | Value |`);
  lines.push(`|---|---|`);
  lines.push(`| Sustained DPS (TotalDPS) | ${formatCompact(report.offense.totalDps)} |`);
  lines.push(`| Combined DPS | ${formatCompact(report.offense.combinedDps)} |`);
  lines.push(`| Full DPS | ${formatCompact(report.offense.fullDps)} |`);
  lines.push(`| Life / Energy Shield | ${report.defense.life} / ${report.defense.energyShield} (Pool: ${report.defense.totalPool}) |`);
  lines.push(`| Effective Hit Pool (EHP) | ${formatCompact(report.defense.totalEhp)} |`);
  lines.push(
    `| Resistances (F/C/L/Ch) | ${report.defense.resists.fire.value}% / ${report.defense.resists.cold.value}% / ${report.defense.resists.lightning.value}% / ${report.defense.resists.chaos.value}% |`
  );
  lines.push(
    `| Max Hits (Phys/Fire/Cold/Light/Chaos) | ${formatCompact(report.defense.maxHits.physical)} / ${formatCompact(report.defense.maxHits.fire)} / ${formatCompact(report.defense.maxHits.cold)} / ${formatCompact(report.defense.maxHits.lightning)} / ${formatCompact(report.defense.maxHits.chaos)} |`
  );
  lines.push('');
  lines.push('## Boss Readiness Matrix');
  for (const t of report.bossMatrix.tiers) {
    lines.push(`- **${t.preset.label}** (${t.overallGrade.toUpperCase()}): ${t.summary[mode]}`);
  }
  lines.push('');
  lines.push('## Audit Findings');
  for (const f of report.findings) {
    lines.push(`- **[${f.severity.toUpperCase()}] ${f.title[mode]}**: ${f.detail[mode]} _Action_: ${f.action[mode]}`);
  }
  return lines.join('\n');
}
