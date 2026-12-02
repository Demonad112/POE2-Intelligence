import React, { useState } from 'react';
import { GitCompare, Save, Trash2, Upload } from 'lucide-react';
import type { CalcResult, DecodedBuild, ViewMode } from '@poe2-intel/core';
import { formatCompact, formatSignedPct } from '@poe2-intel/analyzer';
import {
  buildSnapshotSummary,
  deleteSnapshot,
  loadSnapshots,
  saveSnapshot,
  type SavedSnapshot,
} from '../lib/storage.ts';

interface LibraryDiffTabProps {
  decoded: DecodedBuild | null;
  calc: CalcResult | null;
  mode: ViewMode;
  onLoadCode: (code: string, label: string) => void;
}

export const LibraryDiffTab: React.FC<LibraryDiffTabProps> = ({ decoded, calc, mode, onLoadCode }) => {
  const [snapshots, setSnapshots] = useState<SavedSnapshot[]>(() => loadSnapshots());
  const [label, setLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [compareA, setCompareA] = useState<string>('');
  const [compareB, setCompareB] = useState<string>('');

  const handleSave = () => {
    if (!decoded || !calc) return;
    const ch = decoded.model.character;
    const defaultLabel = `L${ch.level} ${ch.ascendName !== 'None' ? ch.ascendName : ch.className} — ${calc.mainSkill?.skill ?? 'Build'}`;
    const updated = saveSnapshot(buildSnapshotSummary(label.trim() || defaultLabel, notes.trim(), decoded, calc));
    setSnapshots(updated);
    setLabel('');
    setNotes('');
  };

  const handleDelete = (id: string) => {
    setSnapshots(deleteSnapshot(id));
  };

  const snapA = snapshots.find((s) => s.id === compareA);
  const snapB = snapshots.find((s) => s.id === compareB);

  const pct = (a: number, b: number) => (a > 0 ? ((b - a) / a) * 100 : 0);

  return (
    <div className="space-y-5">
      {decoded && calc && (
        <div className="panel p-5">
          <h3 className="text-sm font-semibold text-slate-100">
            {mode === 'beginner' ? 'Save This Build to Your Local Browser Library' : 'Persist Snapshot & Notes (Local Storage)'}
          </h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Snapshot name (e.g. Pre-Pinnacle Ring Swap)"
              className="rounded-lg border border-graphite-700 bg-graphite-950 px-3 py-2 text-xs text-slate-200 placeholder-slate-500"
            />
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Notes (optional)"
              className="rounded-lg border border-graphite-700 bg-graphite-950 px-3 py-2 text-xs text-slate-200 placeholder-slate-500"
            />
          </div>
          <button type="button" onClick={handleSave} className="btn-brass mt-3 text-xs">
            <Save className="h-3.5 w-3.5" />
            Save Snapshot Locally
          </button>
        </div>
      )}

      {/* Saved List */}
      <div className="panel p-5">
        <h3 className="text-sm font-semibold text-slate-100">Saved Snapshots ({snapshots.length})</h3>
        {snapshots.length === 0 ? (
          <p className="mt-2 text-xs text-slate-400">No snapshots saved yet. Save your active build above to track progression or compare revisions.</p>
        ) : (
          <div className="mt-3 space-y-2.5">
            {snapshots.map((s) => (
              <div key={s.id} className="panel-subtle flex flex-wrap items-center justify-between gap-3 p-3.5">
                <div>
                  <div className="text-sm font-semibold text-slate-100">{s.label}</div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                    {s.characterLabel} • {s.mainSkill} • DPS {formatCompact(s.totalDps)} • EHP {formatCompact(s.totalEhp)}
                  </div>
                  {s.notes && <div className="mt-1 text-xs text-slate-300">{s.notes}</div>}
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => onLoadCode(s.code, s.label)} className="btn-ghost text-xs">
                    <Upload className="h-3.5 w-3.5 text-brass-400" />
                    Load
                  </button>
                  <button type="button" onClick={() => handleDelete(s.id)} className="btn-ghost text-xs text-rose-300">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Side-by-Side Comparison */}
      {snapshots.length >= 2 && (
        <div className="panel p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <GitCompare className="h-4 w-4 text-brass-400" />
            Side-by-Side Snapshot Comparison
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <select
              value={compareA}
              onChange={(e) => setCompareA(e.target.value)}
              className="rounded-lg border border-graphite-700 bg-graphite-950 px-3 py-2 text-xs text-slate-200"
            >
              <option value="">Select Baseline (A)...</option>
              {snapshots.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <select
              value={compareB}
              onChange={(e) => setCompareB(e.target.value)}
              className="rounded-lg border border-graphite-700 bg-graphite-950 px-3 py-2 text-xs text-slate-200"
            >
              <option value="">Select Comparison (B)...</option>
              {snapshots.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          {snapA && snapB && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-graphite-700 text-slate-400">
                  <tr>
                    <th className="py-2 pr-4">Metric</th>
                    <th className="py-2 pr-4 font-mono">{snapA.label}</th>
                    <th className="py-2 pr-4 font-mono">{snapB.label}</th>
                    <th className="py-2 font-mono">Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-graphite-800">
                  {(
                    [
                      ['Total DPS', snapA.totalDps, snapB.totalDps],
                      ['Total EHP', snapA.totalEhp, snapB.totalEhp],
                      ['Life', snapA.life, snapB.life],
                      ['Energy Shield', snapA.energyShield, snapB.energyShield],
                    ] as const
                  ).map(([name, a, b]) => {
                    const p = pct(a, b);
                    return (
                      <tr key={name}>
                        <td className="py-2 pr-4 font-medium text-slate-200">{name}</td>
                        <td className="py-2 pr-4 font-mono text-slate-400">{formatCompact(a)}</td>
                        <td className="py-2 pr-4 font-mono text-slate-100">{formatCompact(b)}</td>
                        <td className={`py-2 font-mono font-semibold ${p > 0 ? 'text-emerald-400' : p < 0 ? 'text-rose-400' : 'text-slate-500'}`}>
                          {formatSignedPct(p)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
