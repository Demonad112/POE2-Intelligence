import React, { useState } from 'react';
import type { CalcResult, DecodedBuild, ViewMode } from '@poe2-intel/core';

interface InspectorTabProps {
  decoded: DecodedBuild;
  calc: CalcResult;
  mode: ViewMode;
}

export const InspectorTab: React.FC<InspectorTabProps> = ({ decoded, calc, mode }) => {
  const [sub, setSub] = useState<'skills' | 'gear' | 'tree' | 'config'>('skills');
  const { model } = decoded;
  const catalog = calc.autoConfig?.catalog ?? [];

  const rarityColor = (r: string) => {
    switch (r) {
      case 'UNIQUE':
        return 'text-orange-400 border-orange-500/30';
      case 'RARE':
        return 'text-amber-300 border-amber-500/30';
      case 'MAGIC':
        return 'text-sky-300 border-sky-500/30';
      default:
        return 'text-slate-200 border-graphite-700';
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['skills', `Skills (${model.skills.groups.length})`],
            ['gear', `Equipment (${model.items.equipped.length})`],
            ['tree', `Passive Tree (${model.tree.nodeCount} pts)`],
            ['config', `PoB2 Config (${catalog.length || Object.keys(model.config.inputs).length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSub(id)}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              sub === id
                ? 'bg-brass-500 text-graphite-950'
                : 'border border-graphite-700 bg-graphite-900 text-slate-300 hover:border-brass-500/50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {sub === 'skills' && (
        <div className="grid gap-3 md:grid-cols-2">
          {model.skills.groups.map((g, idx) => {
            const isMain = idx + 1 === model.skills.mainSocketGroup;
            return (
              <div
                key={idx}
                className={`panel p-4 ${isMain ? 'border-brass-500/60 ring-1 ring-brass-500/30' : ''}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-slate-500">#{idx + 1}</span>
                    <span className="text-sm font-semibold text-slate-100">
                      {g.label || g.gems.find((x) => !x.isSupport)?.name || 'Skill Group'}
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    {isMain && (
                      <span className="rounded bg-brass-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-brass-300">
                        MAIN
                      </span>
                    )}
                    {g.includeInFullDPS && (
                      <span className="rounded bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                        FULL DPS
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {g.gems.map((gem, gi) => (
                    <span
                      key={gi}
                      className={`rounded-md border px-2.5 py-1 text-xs ${
                        !gem.enabled
                          ? 'border-graphite-700 bg-graphite-950 text-slate-500 line-through'
                          : gem.isSupport
                            ? 'border-sky-500/30 bg-sky-500/10 text-sky-200'
                            : 'border-brass-500/40 bg-brass-500/10 font-semibold text-brass-200'
                      }`}
                    >
                      {gem.name}{' '}
                      <span className="font-mono text-[10px] opacity-75">
                        L{gem.level}
                        {gem.quality > 0 ? `/${gem.quality}%` : ''}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {sub === 'gear' && (
        <div className="grid gap-3 md:grid-cols-2">
          {model.items.equipped.map((item) => (
            <div key={`${item.slot}-${item.id}`} className={`panel p-4 ${rarityColor(item.rarity)}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {item.slot}
                  </div>
                  <div className="text-sm font-semibold">{item.name}</div>
                  {item.base && item.base !== item.name && (
                    <div className="text-xs text-slate-400">{item.base}</div>
                  )}
                </div>
                <span className="rounded bg-graphite-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                  {item.rarity}
                  {item.itemLevel ? ` • iLvl ${item.itemLevel}` : ''}
                </span>
              </div>
              <div className="mt-3 space-y-1 border-t border-graphite-800 pt-2.5 text-xs">
                {item.implicits.map((m, i) => (
                  <div key={`imp-${i}`} className="text-sky-300">
                    {m.text}
                  </div>
                ))}
                {item.explicits.map((m, i) => (
                  <div key={`exp-${i}`} className="flex items-start justify-between gap-2 text-slate-200">
                    <span>{m.text}</span>
                    {m.tierLabel && (
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          (m.tier ?? 9) <= 2
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : (m.tier ?? 9) <= 5
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {m.tierLabel}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {sub === 'tree' && (
        <div className="panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Passive Skill Tree Summary</h3>
              <p className="mt-1 text-xs text-slate-400">
                {mode === 'beginner'
                  ? `Your character has ${model.tree.nodeCount} passive points allocated on game tree version ${model.tree.treeVersion}.`
                  : `TreeVersion=${model.tree.treeVersion} | AllocatedNodes=${model.tree.nodeCount} | Class=${model.character.className} (${model.character.ascendName}).`}
              </p>
            </div>
          </div>
          <div className="mt-4 rounded-lg bg-graphite-950 p-3 font-mono text-xs text-slate-400">
            Allocated Node IDs ({model.tree.nodes.length}): {model.tree.nodes.slice(0, 48).join(', ')}
            {model.tree.nodes.length > 48 ? ` ... (+${model.tree.nodes.length - 48} more)` : ''}
          </div>
        </div>
      )}

      {sub === 'config' && (
        <div className="panel overflow-hidden">
          <div className="border-b border-graphite-800 p-4 text-xs text-slate-400">
            {mode === 'beginner'
              ? 'Active combat assumptions PoB2 used to compute your damage and survivability.'
              : 'Live PoB2 Config catalog (showing state: export | auto | manual | available).'}
          </div>
          <div className="max-h-[480px] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-graphite-850 text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Option</th>
                  <th className="px-4 py-2.5">State</th>
                  <th className="px-4 py-2.5">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-graphite-800">
                {(catalog.length > 0
                  ? catalog.filter((c) => c.state !== 'available' || c.measured).slice(0, 80)
                  : Object.entries(model.config.inputs).map(([k, v]) => ({
                      key: k,
                      label: k,
                      state: 'export',
                      value: v,
                    }))
                ).map((c) => (
                  <tr key={c.key} className="hover:bg-graphite-850/60">
                    <td className="px-4 py-2 font-medium text-slate-200">
                      {c.label}
                      {mode === 'pro' && <span className="ml-2 font-mono text-[10px] text-slate-500">{c.key}</span>}
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] uppercase text-brass-300">{c.state}</td>
                    <td className="px-4 py-2 font-mono text-slate-300">{String(c.value ?? '—')}</td>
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
