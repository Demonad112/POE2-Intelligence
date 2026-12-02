import type { StatDelta } from '@poe2-intel/core';
import { TRACKED_DELTA_STATS } from './constants.js';

export function num(stats: Record<string, number> | undefined, key: string, fallback = 0): number {
  const v = stats?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function formatCompact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
  if (abs >= 1_000) return Math.round(value).toLocaleString('en-US');
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(1);
}

export function formatSignedPct(pct: number): string {
  if (!Number.isFinite(pct) || Math.abs(pct) < 0.05) return '0.0%';
  return `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

export function computeStatDelta(key: string, label: string, fromVal: number, toVal: number): StatDelta {
  const delta = toVal - fromVal;
  let pct = 0;
  if (Math.abs(fromVal) > 1e-6) {
    pct = (delta / Math.abs(fromVal)) * 100;
  } else if (Math.abs(toVal) > 1e-6) {
    pct = toVal > 0 ? 100 : -100;
  }
  return {
    key,
    label,
    from: fromVal,
    to: toVal,
    delta,
    pct: Number(pct.toFixed(2)),
  };
}

export function computeTrackedDeltas(
  fromStats: Record<string, number>,
  toStats: Record<string, number>
): StatDelta[] {
  return TRACKED_DELTA_STATS.map(({ key, label }) =>
    computeStatDelta(key, label, num(fromStats, key, 0), num(toStats, key, 0))
  );
}
