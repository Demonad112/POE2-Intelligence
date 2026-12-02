import React, { useState } from 'react';
import { Check, Copy, GitBranch, Play } from 'lucide-react';
import type { CalcResult, DecodedBuild, ViewMode } from '@poe2-intel/core';
import type { CalcEngineAdapter } from '@poe2-intel/engine';
import {
  formatCompact,
  formatSignedPct,
  rankNextPassiveNodes,
  type PassiveOptimizationResult,
} from '@poe2-intel/analyzer';
import { loadPassiveTreeGraph } from '../lib/storage.ts';

interface PassiveOptimizerTabProps {
  engine: CalcEngineAdapter;
  decoded: DecodedBuild;
  baseCalc: CalcResult;
  mode: ViewMode;
  onLoadCode: (code: string, label: string) => void;
}

export const PassiveOptimizerTab: React.FC<PassiveOptimizerTabProps> = ({
  engine,
  decoded,
  baseCalc,
  mode,
  onLoadCode,
}) => {
  const [metric, setMetric] = useState<'balanced' | 'dps' | 'ehp'>('balanced');
  const [maxSteps, setMaxSteps] = useState<number>(2);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PassiveOptimizationResult | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const handleRun = async () => {
    setRunning(true);
    setError(null);
    try {
      const treeData = await loadPassiveTreeGraph();
      if (!treeData) throw new Error('Could not load passive-tree.json graph data.');
      const res = await rankNextPassiveNodes(engine, decoded.xml, decoded.model, baseCalc, treeData, {
        metric,
        maxSteps,
        maxTrials: 8,
      });
      setResult(res);
    } catch (e: any) {
      setError(e?.message ?? 'Passive tree optimization failed.');
    } finally {
      setRunning(false);
    }
  };

  const copyCode = async (nodeId: number, code: string) => {
    await navigator.clipboard.writeText(code);
    setCopiedId(nodeId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="space-y-5">
      <div className="panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <GitBranch className="h-4 w-4 text-brass-400" />
              {mode === 'beginner'
                ? 'Next Passive Skill Point Finder (Live PoB2 Test)'
                : 'Reachable Passive Tree Optimizer & XML Exporter'}
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              {mode === 'beginner'
                ? 'Finds the strongest unallocated passive nodes right next to your current tree and tests each one inside PoB2 so you know exactly where to spend your next level-up points.'
                : 'BFS over PassiveTree-0.5 graph (4,975 nodes / 5,887 edges), allocates candidate paths via lossless editTreeNodesXml, and ranks by measured PoB2 % gain per point.'}
            </p>
          </div>

          <button type="button" disabled={running} onClick={() => void handleRun()} className="btn-brass">
            <Play className="h-4 w-4" />
            {running ? 'Testing Nodes in PoB2...' : 'Find Best Next Passives'}
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-graphite-800 pt-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-slate-400">Goal:</span>
            {(['balanced', 'dps', 'ehp'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMetric(m)}
                className={`rounded-md px-2.5 py-1 font-medium capitalize ${
                  metric === m ? 'bg-brass-500 text-graphite-950' : 'bg-graphite-800 text-slate-300'
                }`}
              >
                {m === 'balanced' ? 'Balanced' : m === 'dps' ? 'Max DPS / pt' : 'Max EHP / pt'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-slate-400">Search Radius:</span>
            {[1, 2].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setMaxSteps(s)}
                className={`rounded-md px-2.5 py-1 font-mono ${
                  maxSteps === s ? 'bg-brass-500 text-graphite-950' : 'bg-graphite-800 text-slate-300'
                }`}
              >
                {s} pt{s > 1 ? 's' : ''}
              </button>
            ))}
          </div>
        </div>

        {error && <div className="mt-3 rounded-lg bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>}
      </div>

      {result && (
        <div className="panel p-5">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="text-sm font-semibold text-brass-300">
              Top Verified Passive Upgrades ({result.candidates.length} positive out of {result.evaluatedCount} tested)
            </h4>
          </div>

          {result.candidates.length === 0 ? (
            <p className="text-xs text-slate-400">No reachable positive-gain passive nodes found within {maxSteps} point(s).</p>
          ) : (
            <div className="space-y-3">
              {result.candidates.map((c, idx) => (
                <div key={c.nodeId} className="panel-subtle p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-brass-400">#{idx + 1}</span>
                        <span className="text-sm font-semibold text-slate-100">{c.name}</span>
                        <span className="rounded bg-graphite-800 px-2 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                          {c.kind} • {c.pointCost} pt{c.pointCost > 1 ? 's' : ''}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-300">{c.reason[mode]}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {c.stats.map((st, i) => (
                          <span key={i} className="rounded bg-graphite-950 px-2 py-0.5 text-[11px] text-sky-300">
                            {st}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-2">
                      <div className="flex gap-2 font-mono text-xs">
                        <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                          DPS {formatSignedPct(c.dpsDeltaPct)} ({formatCompact(c.dpsTo)})
                        </span>
                        <span className="rounded bg-sky-500/15 px-2 py-0.5 text-sky-300">
                          EHP {formatSignedPct(c.ehpDeltaPct)}
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void copyCode(c.nodeId, c.upgradedCode)}
                          className="btn-ghost py-1 text-xs"
                        >
                          {copiedId === c.nodeId ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5 text-brass-400" />
                          )}
                          {copiedId === c.nodeId ? 'Copied!' : 'Copy PoB2 Code'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onLoadCode(c.upgradedCode, `+ ${c.name}`)}
                          className="btn-brass py-1 text-xs"
                        >
                          Inspect
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
