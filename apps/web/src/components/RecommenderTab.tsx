import React, { useState } from 'react';
import { Check, CheckCircle2, Copy, Download, Wand2 } from 'lucide-react';
import type { CalcResult, DecodedBuild, ViewMode } from '@poe2-intel/core';
import type { CalcEngineAdapter } from '@poe2-intel/engine';
import {
  formatCompact,
  formatSignedPct,
  generateRecommendedBuild,
  type RecommendedBuildResult,
} from '@poe2-intel/analyzer';

interface RecommenderTabProps {
  engine: CalcEngineAdapter;
  decoded: DecodedBuild;
  baseCalc: CalcResult;
  gemTable: any;
  mode: ViewMode;
  onLoadRecommended?: (code: string, label: string) => void;
}

export const RecommenderTab: React.FC<RecommenderTabProps> = ({
  engine,
  decoded,
  baseCalc,
  gemTable,
  mode,
  onLoadRecommended,
}) => {
  const [optConfig, setOptConfig] = useState(true);
  const [optGear, setOptGear] = useState(true);
  const [optSupport, setOptSupport] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RecommendedBuildResult | null>(null);
  const [copied, setCopied] = useState(false);

  const handleGenerate = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await generateRecommendedBuild(engine, decoded.xml, decoded.model, baseCalc, {
        gemTable,
        includeConfigNormalization: optConfig,
        includeGearUpgrade: optGear,
        includeSupportUpgrade: optSupport,
        maxSupportTrials: 6,
      });
      setResult(res);
    } catch (e: any) {
      setError(e?.message ?? 'Failed to generate recommended PoB2 code.');
    } finally {
      setRunning(false);
    }
  };

  const handleCopy = async () => {
    if (!result) return;
    await navigator.clipboard.writeText(result.recommendedCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    if (!result) return;
    const blob = new Blob([result.recommendedCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `poe2-intelligence-recommended-${decoded.model.character.className.toLowerCase()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <Wand2 className="h-4 w-4 text-brass-400" />
              {mode === 'beginner'
                ? 'Generate Upgraded PoB2 Code (With Reasons Why)'
                : 'Verified PoB2 Recommendation & Lossless Share-Code Generator'}
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              {mode === 'beginner'
                ? 'Tests real upgrades inside PoB2, keeps only the ones that actually raise your damage or survivability, and builds a ready-to-import PoB2 share code.'
                : 'Executes live PoB2 WASM trials, splices verified positive-gain XML mutations via editBuild, re-encodes, and verifies round-trip calculation parity.'}
            </p>
          </div>
          <button type="button" disabled={running} onClick={() => void handleGenerate()} className="btn-brass">
            <Wand2 className="h-4 w-4" />
            {running ? 'Running Live PoB2 Trials...' : 'Generate Recommended PoB2 Code'}
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-4 border-t border-graphite-800 pt-3 text-xs text-slate-300">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={optConfig} onChange={(e) => setOptConfig(e.target.checked)} className="accent-brass-500" />
            Normalize verified PoB2 Config settings
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={optGear} onChange={(e) => setOptGear(e.target.checked)} className="accent-brass-500" />
            Fix #1 defensive gear bottleneck (Res / Chaos / Life / ES)
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={optSupport} onChange={(e) => setOptSupport(e.target.checked)} className="accent-brass-500" />
            Test non-Lineage support gems on open main-skill sockets
          </label>
        </div>

        {error && <div className="mt-3 rounded-lg bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>}
      </div>

      {result && (
        <>
          <div className="panel border-emerald-500/40 bg-emerald-500/5 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                {result.roundTripVerified
                  ? 'Round-Trip Verified in PoB2 v0.23.1 WASM'
                  : 'Generated (Round-Trip Delta Detected)'}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void handleCopy()} className="btn-brass text-xs">
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied PoB2 Code!' : 'Copy PoB2 Code'}
                </button>
                <button type="button" onClick={handleDownload} className="btn-ghost text-xs">
                  <Download className="h-3.5 w-3.5" />
                  Download .txt
                </button>
                {onLoadRecommended && (
                  <button
                    type="button"
                    onClick={() => onLoadRecommended(result.recommendedCode, 'Recommended Upgrade')}
                    className="btn-ghost text-xs"
                  >
                    Inspect Upgraded Build
                  </button>
                )}
              </div>
            </div>

            <p className="mt-2.5 text-sm text-slate-200">{result.summary[mode]}</p>

            <textarea
              readOnly
              rows={3}
              value={result.recommendedCode}
              className="mt-3 w-full rounded-lg border border-graphite-700 bg-graphite-950 p-2.5 font-mono text-[11px] text-brass-200 focus:outline-none"
            />
          </div>

          {/* Itemized Reasons */}
          <div className="panel p-5">
            <h4 className="text-sm font-semibold text-slate-100">
              {mode === 'beginner' ? 'Why Each Change Was Suggested' : 'Verified Mutation Ledger'}
            </h4>
            <div className="mt-3 space-y-3">
              {result.appliedChanges.length === 0 ? (
                <p className="text-xs text-slate-400">No additional positive-gain changes were needed.</p>
              ) : (
                result.appliedChanges.map((ch) => (
                  <div key={ch.id} className="panel-subtle p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-brass-300">{ch.title[mode]}</span>
                      <div className="flex gap-2 font-mono text-xs">
                        {ch.dpsDeltaPct !== 0 && (
                          <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                            DPS {formatSignedPct(ch.dpsDeltaPct)}
                          </span>
                        )}
                        {ch.ehpDeltaPct !== 0 && (
                          <span className="rounded bg-sky-500/15 px-2 py-0.5 text-sky-300">
                            EHP {formatSignedPct(ch.ehpDeltaPct)}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{ch.reason[mode]}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Stat Delta Summary */}
          <div className="panel p-5">
            <h4 className="mb-3 text-sm font-semibold text-slate-100">Measured Before vs After (PoB2 WASM)</h4>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {result.deltas
                .filter((d) => Math.abs(d.delta) > 0.5 || ['TotalDPS', 'TotalEHP', 'PhysicalMaximumHitTaken', 'ChaosMaximumHitTaken'].includes(d.key))
                .map((d) => (
                  <div key={d.key} className="panel-subtle p-3">
                    <div className="text-[11px] text-slate-400">{d.label}</div>
                    <div className="mt-1 flex items-baseline justify-between font-mono text-sm">
                      <span className="text-slate-100">{formatCompact(d.to)}</span>
                      <span className={d.pct > 0 ? 'text-emerald-400' : d.pct < 0 ? 'text-rose-400' : 'text-slate-500'}>
                        {formatSignedPct(d.pct)}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500">from {formatCompact(d.from)}</div>
                  </div>
                ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
