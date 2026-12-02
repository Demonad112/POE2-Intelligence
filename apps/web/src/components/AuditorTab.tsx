import React, { useState } from 'react';
import { AlertOctagon, AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import type { Severity, ViewMode } from '@poe2-intel/core';
import { formatCompact, type BuildIntelligenceReport } from '@poe2-intel/analyzer';

interface AuditorTabProps {
  report: BuildIntelligenceReport;
  mode: ViewMode;
}

const SEV_STYLE: Record<Severity, { border: string; badge: string; icon: React.ReactNode }> = {
  critical: {
    border: 'border-rose-500/40 bg-rose-500/5',
    badge: 'bg-rose-500/20 text-rose-300',
    icon: <AlertOctagon className="h-4 w-4 text-rose-400" />,
  },
  warning: {
    border: 'border-amber-500/40 bg-amber-500/5',
    badge: 'bg-amber-500/20 text-amber-300',
    icon: <AlertTriangle className="h-4 w-4 text-amber-400" />,
  },
  info: {
    border: 'border-sky-500/30 bg-sky-500/5',
    badge: 'bg-sky-500/20 text-sky-300',
    icon: <Info className="h-4 w-4 text-sky-400" />,
  },
  good: {
    border: 'border-emerald-500/30 bg-emerald-500/5',
    badge: 'bg-emerald-500/20 text-emerald-300',
    icon: <CheckCircle2 className="h-4 w-4 text-emerald-400" />,
  },
};

export const AuditorTab: React.FC<AuditorTabProps> = ({ report, mode }) => {
  const [filter, setFilter] = useState<'all' | Severity>('all');
  const findings = filter === 'all' ? report.findings : report.findings.filter((f) => f.severity === filter);

  return (
    <div className="space-y-6">
      {/* Boss Readiness Matrix */}
      <div className="panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <ShieldAlert className="h-4 w-4 text-brass-400" />
              {mode === 'beginner' ? 'Boss Survivability Check (Can You Survive Big Hits?)' : 'Boss Readiness & Max Hit Matrix'}
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              {mode === 'beginner'
                ? 'Compares the biggest single hit your character can survive against T15 maps, Pinnacle bosses, and Uber bosses.'
                : 'Evaluates Physical, Fire, Cold, Lightning, and Chaos MaximumHitTaken against T15 / Pinnacle / Uber thresholds.'}
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          {report.bossMatrix.tiers.map((tier) => {
            const gradeColor =
              tier.overallGrade === 'pass'
                ? 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10'
                : tier.overallGrade === 'warn'
                  ? 'border-amber-500/40 text-amber-300 bg-amber-500/10'
                  : 'border-rose-500/40 text-rose-300 bg-rose-500/10';
            return (
              <div key={tier.preset.id} className="panel-subtle flex flex-col justify-between p-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-100">{tier.preset.label}</span>
                    <span className={`rounded border px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${gradeColor}`}>
                      {tier.overallGrade}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">{tier.summary[mode]}</p>

                  <div className="mt-3 space-y-2">
                    {tier.checks.map((c) => {
                      const barPct = Math.min(100, Math.round(c.ratio * 100));
                      const barColor =
                        c.grade === 'pass' ? 'bg-emerald-500' : c.grade === 'warn' ? 'bg-amber-400' : 'bg-rose-500';
                      return (
                        <div key={c.type}>
                          <div className="flex justify-between text-[11px]">
                            <span className="text-slate-300">{c.label}</span>
                            <span className="font-mono text-slate-200">
                              {formatCompact(c.actualMaxHit)}{' '}
                              <span className="text-slate-500">/ {formatCompact(c.threshold)}</span>
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-graphite-700">
                            <div className={`h-full ${barColor}`} style={{ width: `${barPct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Audit Findings */}
      <div className="panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-slate-100">
            {mode === 'beginner' ? 'Step-by-Step Build Checkup' : 'Automated Diagnostic Audit'}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {(['all', 'critical', 'warning', 'info', 'good'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setFilter(s)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition ${
                  filter === s
                    ? 'bg-brass-500 text-graphite-950'
                    : 'bg-graphite-800 text-slate-300 hover:bg-graphite-700'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 space-y-3">
          {findings.map((f) => {
            const st = SEV_STYLE[f.severity];
            return (
              <div key={f.id} className={`rounded-lg border p-4 ${st.border}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {st.icon}
                    <h4 className="text-sm font-semibold text-slate-100">{f.title[mode]}</h4>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${st.badge}`}>
                      {f.severity}
                    </span>
                    <span className="rounded bg-graphite-800 px-2 py-0.5 font-mono text-[10px] uppercase text-slate-400">
                      {f.provenance}
                    </span>
                  </div>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-300">{f.detail[mode]}</p>
                <div className="mt-2.5 rounded-md bg-graphite-950/60 px-3 py-2 text-xs text-brass-300">
                  <span className="font-semibold">{mode === 'beginner' ? 'What to do: ' : 'Action: '}</span>
                  {f.action[mode]}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
