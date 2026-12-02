import React, { useState } from 'react';
import { Check, Copy, FlaskConical, Play } from 'lucide-react';
import type { BossTier, BuildEditOp, CalcResult, DecodedBuild, ViewMode } from '@poe2-intel/core';
import type { CalcEngineAdapter } from '@poe2-intel/engine';
import {
  CANDIDATE_SUPPORTS,
  formatCompact,
  formatSignedPct,
  runScenario,
  type ScenarioResult,
} from '@poe2-intel/analyzer';

interface ScenarioLabTabProps {
  engine: CalcEngineAdapter;
  decoded: DecodedBuild;
  baseCalc: CalcResult;
  gemTable: any;
  mode: ViewMode;
}

const BOSS_OPTIONS: Array<{ val: BossTier; label: string; sub: string }> = [
  { val: 'None', label: 'Mapping (Normal)', sub: 'Standard map monsters' },
  { val: 'Boss', label: 'Standard Boss', sub: '+30% ele res' },
  { val: 'Pinnacle', label: 'Pinnacle Boss', sub: '+50% res, 3% pen' },
  { val: 'Uber', label: 'Uber Pinnacle', sub: '70% less dmg taken, 8% pen' },
];

const QUICK_MODS = [
  '+40% to Fire Resistance',
  '+40% to Cold Resistance',
  '+40% to Lightning Resistance',
  '+30% to Chaos Resistance',
  '+90 to maximum Life',
  '+75 to maximum Energy Shield',
  '25% increased Attack Speed',
  '30% increased Critical Hit Chance',
];

export const ScenarioLabTab: React.FC<ScenarioLabTabProps> = ({
  engine,
  decoded,
  baseCalc,
  gemTable,
  mode,
}) => {
  const [bossTier, setBossTier] = useState<BossTier>('Pinnacle');
  const [enemyLevel, setEnemyLevel] = useState<number>(82);
  const [enableAutoConfig, setEnableAutoConfig] = useState<boolean>(Boolean(baseCalc.autoConfig));
  const [selectedItemId, setSelectedItemId] = useState<number>(
    decoded.model.items.equipped.find((i) => i.rarity === 'RARE')?.id ?? 0
  );
  const [customMod, setCustomMod] = useState<string>('');
  const [supportToAdd, setSupportToAdd] = useState<string>('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScenarioResult | null>(null);
  const [copied, setCopied] = useState(false);

  const rareItems = decoded.model.items.equipped.filter((i) => i.rarity === 'RARE' && i.id > 0);
  const mainGroupIdx = Math.max(0, decoded.model.skills.mainSocketGroup - 1);

  const handleRun = async () => {
    setRunning(true);
    setError(null);
    try {
      const edits: BuildEditOp[] = [];
      if (selectedItemId > 0 && customMod.trim()) {
        edits.push({ op: 'addMod', itemId: selectedItemId, text: customMod.trim() });
      }
      if (supportToAdd) {
        edits.push({
          op: 'addGem',
          group: mainGroupIdx,
          gem: { name: supportToAdd, level: 1, quality: 0, enabled: true },
        });
      }
      const res = await runScenario(engine, decoded.xml, baseCalc, {
        label: `${bossTier} L${enemyLevel}${customMod ? ' + Mod' : ''}${supportToAdd ? ` + ${supportToAdd}` : ''}`,
        bossTier,
        enemyLevel,
        autoConfig: enableAutoConfig ? 'apply' : false,
        edits,
        gemTable,
      });
      setResult(res);
    } catch (e: any) {
      setError(e?.message ?? 'Scenario calculation failed.');
    } finally {
      setRunning(false);
    }
  };

  const copyCode = async () => {
    if (!result) return;
    await navigator.clipboard.writeText(result.modifiedCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-5">
      <div className="panel p-5">
        <div className="flex items-center gap-2 text-base font-semibold text-slate-100">
          <FlaskConical className="h-4 w-4 text-brass-400" />
          {mode === 'beginner' ? 'What-If Scenario Tester (Live PoB2 Engine)' : 'Controlled Scenario & Mutation Lab'}
        </div>
        <p className="mt-1 text-xs text-slate-400">
          {mode === 'beginner'
            ? 'Test how your build performs against tougher bosses, or see the real PoB2 numbers if you add a gear modifier or support gem.'
            : 'Executes live PoB2 WASM recalculations over controlled Config overrides and lossless XML splices while keeping the baseline immutable.'}
        </p>

        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          {/* Boss & Enemy Controls */}
          <div className="space-y-4">
            <div>
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Enemy / Boss Preset
              </label>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {BOSS_OPTIONS.map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => setBossTier(opt.val)}
                    className={`rounded-lg border p-2.5 text-left transition ${
                      bossTier === opt.val
                        ? 'border-brass-400 bg-brass-500/15 text-brass-200'
                        : 'border-graphite-700 bg-graphite-850 text-slate-300 hover:border-graphite-600'
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div className="text-[11px] text-slate-400">{opt.sub}</div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex justify-between text-xs">
                <span className="font-semibold uppercase tracking-wider text-slate-400">Enemy Level</span>
                <span className="font-mono font-bold text-brass-300">Level {enemyLevel}</span>
              </div>
              <input
                type="range"
                min={70}
                max={85}
                value={enemyLevel}
                onChange={(e) => setEnemyLevel(Number(e.target.value))}
                className="mt-2 w-full accent-brass-500"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={enableAutoConfig}
                onChange={(e) => setEnableAutoConfig(e.target.checked)}
                className="h-4 w-4 accent-brass-500"
              />
              <span>Apply verified Auto-Config combat buffs during simulation</span>
            </label>
          </div>

          {/* Gear Mod & Support Gem What-If */}
          <div className="space-y-4">
            <div>
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Test Adding a Gear Modifier (Optional)
              </label>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <select
                  value={selectedItemId}
                  onChange={(e) => setSelectedItemId(Number(e.target.value))}
                  className="rounded-lg border border-graphite-700 bg-graphite-950 px-3 py-2 text-xs text-slate-200"
                >
                  {rareItems.length === 0 && <option value={0}>No Rare Items Equipped</option>}
                  {rareItems.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.slot} — {it.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={customMod}
                  onChange={(e) => setCustomMod(e.target.value)}
                  placeholder="e.g. +30% to Chaos Resistance"
                  className="flex-1 rounded-lg border border-graphite-700 bg-graphite-950 px-3 py-2 font-mono text-xs text-slate-200 placeholder-slate-500"
                />
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {QUICK_MODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setCustomMod(m)}
                    className="rounded border border-graphite-700 bg-graphite-850 px-2 py-0.5 text-[10px] text-slate-300 hover:border-brass-500/60 hover:text-brass-300"
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Test Adding a Support Gem to Main Skill (Optional)
              </label>
              <select
                value={supportToAdd}
                onChange={(e) => setSupportToAdd(e.target.value)}
                className="mt-2 w-full rounded-lg border border-graphite-700 bg-graphite-950 px-3 py-2 text-xs text-slate-200"
              >
                <option value="">— None —</option>
                {CANDIDATE_SUPPORTS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-graphite-800 pt-4">
          <span className="text-xs text-slate-400">
            Baseline remains untouched. Scenario code can be exported directly to PoB2.
          </span>
          <button type="button" disabled={running} onClick={() => void handleRun()} className="btn-brass">
            <Play className="h-4 w-4" />
            {running ? 'Simulating in PoB2...' : 'Run Live Scenario'}
          </button>
        </div>

        {error && <div className="mt-3 rounded-lg bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>}
      </div>

      {result && (
        <div className="panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-brass-300">Scenario Result: {result.label}</h3>
              <p className="text-xs text-slate-400">Measured directly by PoB2 v{result.calc.pobVersion} WASM</p>
            </div>
            <button type="button" onClick={() => void copyCode()} className="btn-ghost text-xs">
              {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4 text-brass-400" />}
              {copied ? 'Copied Scenario PoB2 Code' : 'Copy Scenario PoB2 Code'}
            </button>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-graphite-700 text-slate-400">
                <tr>
                  <th className="py-2 pr-4">Metric</th>
                  <th className="py-2 pr-4 font-mono">Baseline</th>
                  <th className="py-2 pr-4 font-mono">Scenario</th>
                  <th className="py-2 font-mono">Change</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-graphite-800/80">
                {result.deltas.map((d) => (
                  <tr key={d.key}>
                    <td className="py-2 pr-4 font-medium text-slate-200">{d.label}</td>
                    <td className="py-2 pr-4 font-mono text-slate-400">{formatCompact(d.from)}</td>
                    <td className="py-2 pr-4 font-mono text-slate-100">{formatCompact(d.to)}</td>
                    <td
                      className={`py-2 font-mono font-semibold ${
                        d.pct > 0.1 ? 'text-emerald-400' : d.pct < -0.1 ? 'text-rose-400' : 'text-slate-500'
                      }`}
                    >
                      {formatSignedPct(d.pct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
