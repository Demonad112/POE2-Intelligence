import React from 'react';
import { ArrowRight, Flame, Shield, Sparkles, Swords, Wand2, Zap } from 'lucide-react';
import type { CalcResult, ViewMode } from '@poe2-intel/core';
import { formatCompact, type BuildIntelligenceReport } from '@poe2-intel/analyzer';

interface OverviewTabProps {
  report: BuildIntelligenceReport;
  calc: CalcResult;
  mode: ViewMode;
  onJumpTab: (tab: 'auditor' | 'scenarios' | 'recommender' | 'inspector') => void;
}

export const OverviewTab: React.FC<OverviewTabProps> = ({ report, calc, mode, onJumpTab }) => {
  const { offense, defense, resources, bossMatrix, counts } = report;

  const resists = [
    { name: 'Fire', ...defense.resists.fire, color: 'bg-orange-500' },
    { name: 'Cold', ...defense.resists.cold, color: 'bg-sky-400' },
    { name: 'Lightning', ...defense.resists.lightning, color: 'bg-amber-400' },
    { name: 'Chaos', ...defense.resists.chaos, color: 'bg-purple-500' },
  ];

  return (
    <div className="space-y-5">
      {/* Headline Banner */}
      <div className="panel border-brass-500/30 bg-gradient-to-br from-graphite-900 via-graphite-900 to-brass-500/5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-brass-500/20 px-2.5 py-0.5 font-mono text-xs font-semibold text-brass-300">
              {report.provenance.toUpperCase()}
            </span>
            <span className="font-mono text-xs text-slate-400">
              PoB2 v{report.pobVersion} ({report.pinCommit.slice(0, 8)})
            </span>
            {report.engineBackend && (
              <span
                className="rounded-md border border-graphite-700 px-2 py-0.5 font-mono text-[10px] text-slate-400"
                title="Runtime that executed this calculation. Browser and server run the same pinned PoB2 WASM."
                data-testid="engine-backend"
              >
                ran on {report.engineBackend === 'remote-wasm' ? 'server' : report.engineBackend === 'browser-wasm' ? 'browser' : 'node'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs">
            {counts.critical > 0 && (
              <span className="rounded-full bg-rose-500/20 px-2.5 py-0.5 font-semibold text-rose-300">
                {counts.critical} Critical
              </span>
            )}
            {counts.warning > 0 && (
              <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 font-semibold text-amber-300">
                {counts.warning} Warning
              </span>
            )}
          </div>
        </div>

        <p className="mt-3 text-base font-medium leading-relaxed text-slate-100">
          {report.headline[mode]}
        </p>

        <div className="mt-4 flex flex-wrap gap-2.5">
          <button type="button" onClick={() => onJumpTab('recommender')} className="btn-brass text-xs">
            <Wand2 className="h-4 w-4" />
            Generate Recommended PoB2 Code
          </button>
          <button type="button" onClick={() => onJumpTab('scenarios')} className="btn-ghost text-xs">
            <Sparkles className="h-4 w-4 text-brass-400" />
            Open Scenario & What-If Lab
          </button>
          <button type="button" onClick={() => onJumpTab('auditor')} className="btn-ghost text-xs">
            <Shield className="h-4 w-4 text-brass-400" />
            Review Full Audit & Boss Matrix
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Auto-config delta callout */}
      {calc.autoConfig && calc.autoConfig.applied.length > 0 && (
        <div className="panel-subtle flex flex-col justify-between gap-3 border-brass-500/40 p-4 sm:flex-row sm:items-center">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-brass-300">
              Verified Auto-Config Active ({calc.autoConfig.applied.length} PoB2 inputs enabled)
            </div>
            <p className="mt-1 text-xs text-slate-300">
              {mode === 'beginner'
                ? `Your raw code showed ${formatCompact(calc.autoConfig.baselineDPS)} DPS with combat settings off. Turning on buffs your build genuinely triggers shows your true ${formatCompact(calc.autoConfig.configuredDPS)} DPS.`
                : `Baseline TotalDPS ${formatCompact(calc.autoConfig.baselineDPS)} -> Auto-Configured ${formatCompact(calc.autoConfig.configuredDPS)} (${calc.autoConfig.applied.map((a) => a.key).join(', ')}).`}
            </p>
          </div>
          <span className="shrink-0 rounded-lg bg-emerald-500/15 px-3 py-1.5 font-mono text-sm font-bold text-emerald-300">
            +{(((calc.autoConfig.configuredDPS - calc.autoConfig.baselineDPS) / Math.max(1, calc.autoConfig.baselineDPS)) * 100).toFixed(1)}% DPS
          </span>
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{mode === 'beginner' ? 'Main Skill Damage' : 'Sustained TotalDPS'}</span>
            <Swords className="h-4 w-4 text-brass-400" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-100">
            {formatCompact(offense.totalDps)}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {offense.mainSkill} • {offense.speed.toFixed(2)}/s • Crit {offense.critChance.toFixed(1)}% ({(offense.critMultiplier * 100).toFixed(0)}%)
          </div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{mode === 'beginner' ? 'Total Damage (w/ DoT & Full)' : 'Combined / FullDPS'}</span>
            <Flame className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-100">
            {formatCompact(offense.combinedDps)}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            FullDPS: <span className="font-mono text-slate-200">{formatCompact(offense.fullDps)}</span> • Hit {offense.hitChance.toFixed(0)}%
          </div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{mode === 'beginner' ? 'Health + Energy Shield' : 'Raw Pool (Life + ES)'}</span>
            <Shield className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-100">
            {formatCompact(defense.totalPool)}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Life <span className="font-mono text-rose-300">{defense.life}</span> + ES <span className="font-mono text-sky-300">{defense.energyShield}</span>
          </div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{mode === 'beginner' ? 'Overall Tankiness (EHP)' : 'Effective Hit Pool (TotalEHP)'}</span>
            <Shield className="h-4 w-4 text-brass-400" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-100">
            {formatCompact(defense.totalEhp)}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Evade {defense.evadeChance}% • Block {defense.blockChance}% • Phys DR {defense.physDr}%
          </div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{mode === 'beginner' ? 'Biggest Danger (Weakest Hit)' : 'Lowest Fatal Max Hit'}</span>
            <Zap className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-rose-300">
            {formatCompact(bossMatrix.lowestMaxHit.actualMaxHit)}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {bossMatrix.lowestMaxHit.label} Max Hit (Pinnacle target: {formatCompact(bossMatrix.lowestMaxHit.threshold)})
          </div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{mode === 'beginner' ? 'Mana & Spirit Sustain' : 'Resources & Attributes'}</span>
            <Sparkles className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-100">
            {resources.spiritUnreserved} / {resources.spirit} <span className="text-xs font-normal text-slate-400">Spirit</span>
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Mana {resources.manaCost}/cast ({resources.manaSpendPerSec}/s vs {resources.manaRegen}/s regen)
          </div>
        </div>
      </div>

      {/* Resistances Bar */}
      <div className="panel p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-200">
            {mode === 'beginner' ? 'Resistances (Aim for 75% Elemental, 50%+ Chaos)' : 'Resistances & OverCap Telemetry'}
          </h3>
          <span className="font-mono text-xs text-slate-400">
            STR {resources.str} • DEX {resources.dex} • INT {resources.int}
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {resists.map((r) => {
            const capped = r.value >= r.max;
            const pct = Math.max(0, Math.min(100, (r.value / Math.max(1, r.max)) * 100));
            return (
              <div key={r.name} className="panel-subtle p-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-medium text-slate-300">{r.name}</span>
                  <span className={`font-mono text-sm font-bold ${capped ? 'text-emerald-300' : r.value < 50 ? 'text-rose-300' : 'text-amber-300'}`}>
                    {r.value}% <span className="text-xs font-normal text-slate-400">/ {r.max}%</span>
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-graphite-700">
                  <div className={`h-full ${r.color}`} style={{ width: `${pct}%` }} />
                </div>
                <div className="mt-1.5 text-[11px] text-slate-400">
                  {r.overcap > 0 ? `+${r.overcap}% overcap` : capped ? 'At exact cap (0% buffer)' : `${r.max - r.value}% below cap`}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
