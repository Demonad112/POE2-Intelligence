import type { CalcResult, DecodedBuild } from '@poe2-intel/core';
import { CALC_API_URL } from '../config.ts';

export interface SavedSnapshot {
  id: string;
  label: string;
  notes: string;
  savedAt: string;
  code: string;
  characterLabel: string;
  mainSkill: string;
  totalDps: number;
  totalEhp: number;
  life: number;
  energyShield: number;
}

const STORAGE_KEY = 'poe2_intelligence_library_v1';

export function loadSnapshots(): SavedSnapshot[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSnapshot(entry: Omit<SavedSnapshot, 'id' | 'savedAt'>): SavedSnapshot[] {
  const existing = loadSnapshots();
  const next: SavedSnapshot = {
    ...entry,
    id: `snap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    savedAt: new Date().toISOString(),
  };
  const updated = [next, ...existing].slice(0, 30);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  return updated;
}

export function deleteSnapshot(id: string): SavedSnapshot[] {
  const updated = loadSnapshots().filter((s) => s.id !== id);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  return updated;
}

let cachedTables: Promise<{ affixTable: any; gemTable: any }> | null = null;

export function loadPobDataTables(): Promise<{ affixTable: any; gemTable: any }> {
  if (!cachedTables) {
    cachedTables = Promise.all([
      fetch('/pob-calc/data/affixes.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/pob-calc/data/gems.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([affixTable, gemTable]) => ({ affixTable, gemTable }));
  }
  return cachedTables;
}

export function buildSnapshotSummary(label: string, notes: string, decoded: DecodedBuild, calc: CalcResult): Omit<SavedSnapshot, 'id' | 'savedAt'> {
  const ch = decoded.model.character;
  const asc = ch.ascendName && ch.ascendName !== 'None' ? ch.ascendName : ch.className;
  return {
    label,
    notes,
    code: decoded.code,
    characterLabel: `L${ch.level} ${asc}`,
    mainSkill: calc.mainSkill?.skill ?? 'Main Skill',
    totalDps: Math.round(calc.snapshot.stats.TotalDPS ?? 0),
    totalEhp: Math.round(calc.snapshot.stats.TotalEHP ?? 0),
    life: Math.round(calc.snapshot.stats.Life ?? 0),
    energyShield: Math.round(calc.snapshot.stats.EnergyShield ?? 0),
  };
}

export interface EngineSettings {
  /** browser-wasm: never use the server. auto (Hybrid): heavy batch work on the server. remote: server first. */
  mode: 'browser-wasm' | 'auto' | 'remote';
  endpoint: string;
  /** Only for private workers; the public worker needs none. */
  token: string;
}

const ENGINE_SETTINGS_KEY = 'poe2_intelligence_engine_settings_v1';
/** Pre-deploy guess at the Render URL; it never served. Saved settings pointing at it get the real default. */
const STALE_DEFAULT_ENDPOINTS = new Set(['https://poe2-intelligence-calc-worker.onrender.com']);

export const DEFAULT_ENGINE_SETTINGS: EngineSettings = { mode: 'auto', endpoint: CALC_API_URL, token: '' };

export function loadEngineSettings(): EngineSettings {
  try {
    const raw = localStorage.getItem(ENGINE_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_ENGINE_SETTINGS };
    const p = JSON.parse(raw);
    const mode: EngineSettings['mode'] =
      p.mode === 'remote' || p.mode === 'remote-native' ? 'remote' : p.mode === 'browser-wasm' ? 'browser-wasm' : 'auto';
    const saved = String(p.endpoint ?? '').trim().replace(/\/+$/, '');
    return {
      mode,
      endpoint: saved && !STALE_DEFAULT_ENDPOINTS.has(saved) ? saved : CALC_API_URL,
      token: String(p.token ?? ''),
    };
  } catch {
    return { ...DEFAULT_ENGINE_SETTINGS };
  }
}

export function saveEngineSettings(settings: EngineSettings): void {
  localStorage.setItem(ENGINE_SETTINGS_KEY, JSON.stringify(settings));
}

let cachedTreeData: Promise<any> | null = null;
export function loadPassiveTreeGraph(): Promise<any> {
  if (!cachedTreeData) {
    cachedTreeData = fetch('/pob-calc/data/passive-tree.json')
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return cachedTreeData;
}
