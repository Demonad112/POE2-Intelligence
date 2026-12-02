import React, { useRef, useState } from 'react';
import { FileUp, Play, Sparkles, ShieldCheck, AlertCircle } from 'lucide-react';
import type { ViewMode } from '@poe2-intel/core';

interface ImportHubProps {
  mode: ViewMode;
  busy: boolean;
  error: string | null;
  autoConfig: boolean;
  onAutoConfigChange: (v: boolean) => void;
  onImport: (rawInput: string, label?: string) => void;
}

const SAMPLES = [
  {
    id: 'monk-unconfigured',
    label: 'Monk — Storm Wave (Unconfigured)',
    tag: 'Auto-Config Demo',
    file: '/samples/monk-unconfigured.code.txt',
    desc: 'Real app export with empty Config tab; proves verified auto-config & Recommended Code upgrades.',
  },
  {
    id: 'monk-configured',
    label: 'Monk — Storm Wave (Configured)',
    tag: 'Endgame Reference',
    file: '/samples/monk-configured.code.txt',
    desc: 'Fully configured Level 90 Martial Artist Monk (420k TotalDPS, 1.59M FullDPS).',
  },
  {
    id: 'bloodmage-comet',
    label: 'Blood Mage — Cast on Crit Comet',
    tag: 'Spell / Meta-Skill',
    file: '/samples/bloodmage-comet.code.txt',
    desc: 'Level 91 Witch / Blood Mage trigger build with ES/Evasion and ailment scaling.',
  },
];

export const ImportHub: React.FC<ImportHubProps> = ({
  mode,
  busy,
  error,
  autoConfig,
  onAutoConfigChange,
  onImport,
}) => {
  const [text, setText] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleFile = async (file: File) => {
    const content = await file.text();
    setText(content);
    onImport(content, file.name.replace(/\.(txt|xml)$/i, ''));
  };

  const handleSample = async (sample: (typeof SAMPLES)[number]) => {
    const res = await fetch(sample.file);
    const code = await res.text();
    setText(code.trim());
    onImport(code, sample.label);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="panel p-6 sm:p-8">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-slate-100">
              {mode === 'beginner' ? 'Import Your Path of Building 2 Build' : 'PoB2 Build Ingestion & Live WASM Calculation'}
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              {mode === 'beginner'
                ? 'Paste your PoB2 share code or drop a .txt export file below. Everything runs privately right inside your browser.'
                : 'Accepts base64url PoB2 share codes, raw <PathOfBuilding2> XML, or .txt/.xml files. Computed locally via pinned PoB2 v0.23.1 Lua 5.2 WASM.'}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 self-start rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            100% Local Browser Engine
          </span>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) void handleFile(f);
          }}
          className={`mt-5 rounded-xl border-2 border-dashed p-4 transition ${
            dragOver ? 'border-brass-400 bg-brass-500/10' : 'border-graphite-700 bg-graphite-950/70'
          }`}
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste your PoB2 export code (e.g. eNr...) or <PathOfBuilding2> XML here, or drag & drop a .txt / .xml file..."
            rows={5}
            className="w-full resize-y bg-transparent font-mono text-xs text-slate-200 placeholder-slate-500 focus:outline-none"
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-graphite-800 pt-3">
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileRef}
                type="file"
                accept=".txt,.xml,text/plain,application/xml"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFile(f);
                }}
              />
              <button type="button" onClick={() => fileRef.current?.click()} className="btn-ghost text-xs">
                <FileUp className="h-4 w-4 text-brass-400" />
                Attach .txt / .xml File
              </button>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={autoConfig}
                  onChange={(e) => onAutoConfigChange(e.target.checked)}
                  className="h-4 w-4 rounded border-graphite-600 bg-graphite-800 accent-brass-500"
                />
                <span>
                  {mode === 'beginner'
                    ? 'Auto-enable verified combat buffs (fixes empty PoB2 configs)'
                    : 'Smart Auto-Config (apply & suggest via lua/autoconfig.lua)'}
                </span>
              </label>
            </div>

            <button
              type="button"
              disabled={busy || !text.trim()}
              onClick={() => onImport(text)}
              className="btn-brass"
            >
              <Play className="h-4 w-4" />
              {busy ? 'Calculating in PoB2 WASM...' : 'Analyze Build'}
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}
      </div>

      <div className="panel p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-brass-300">
          <Sparkles className="h-4 w-4" />
          Try a Verified Reference Build
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {SAMPLES.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={busy}
              onClick={() => void handleSample(s)}
              className="panel-subtle flex flex-col items-start gap-1.5 p-3.5 text-left transition hover:border-brass-500/60 hover:bg-graphite-800 disabled:opacity-50"
            >
              <span className="rounded bg-brass-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-brass-300">
                {s.tag}
              </span>
              <span className="text-sm font-semibold text-slate-100">{s.label}</span>
              <span className="text-xs leading-relaxed text-slate-400">{s.desc}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
