import {
  decodePobCode,
  encodePobXml,
  swapSlotItemXml,
  type CalcResult,
  type DualText,
  type PobBuildModel,
} from '@poe2-intel/core';
import type { CalcEngineAdapter } from '@poe2-intel/engine';
import { auditBuild } from './auditor.js';
import { formatCompact, formatSignedPct, num } from './format.js';

export type TradeRoiGoal = 'dps-per-divine' | 'ehp-per-divine' | 'fix-bottleneck';

export interface CurrencyRates {
  league: string;
  fetchedAt: string;
  source: string;
  /** Number of Exalted Orbs equal to 1 Divine Orb (live market rate). */
  divineInExalts: number;
  /** Number of Chaos Orbs equal to 1 Divine Orb (live market rate). */
  divineInChaos: number;
  /** Number of Chaos Orbs equal to 1 Exalted Orb (live market rate). */
  exaltedInChaos: number;
  /** Optional Mirror-to-Divine conversion if provided by live market feed. */
  mirrorInDivines?: number;
}

export interface TradePrice {
  amount: number;
  currency: string;
  type?: string;
}

export interface NormalizedTradePrice {
  amount: number;
  currency: string;
  divines: number;
  originalLabel: string;
  normalizedLabel: string;
}

export interface TradeItemProperty {
  name: string;
  values?: Array<[string, number]>;
}

export interface TradeCandidateInput {
  id: string;
  name?: string;
  baseType?: string;
  rarity?: string;
  itemLevel?: number;
  quality?: number;
  corrupted?: boolean;
  price: TradePrice;
  whisper?: string;
  listingUrl?: string;
  indexedAt?: string;
  seller?: string;
  /** Optional raw PoE2 copy-paste or PoB2 item text (takes precedence when present). */
  rawItemText?: string;
  implicitMods?: string[];
  explicitMods?: string[];
  enchantMods?: string[];
  fracturedMods?: string[];
  runeMods?: string[];
  properties?: TradeItemProperty[];
  requirements?: TradeItemProperty[];
}

export interface ConstraintWarning {
  kind: 'resist' | 'chaos-resist' | 'attribute' | 'spirit';
  severity: 'error' | 'warning';
  stat: string;
  message: DualText;
}

export interface EvaluatedTradeCandidate {
  id: string;
  rank: number;
  name: string;
  baseType: string;
  rarity: string;
  slot: string;
  pobItemText: string;
  price: NormalizedTradePrice;
  priceTimestamp: string;
  whisper?: string;
  listingUrl?: string;
  indexedAt?: string;
  seller?: string;
  /** Measured PoB2 TotalDPS before and after swapping this item into `slot`. */
  dpsFrom: number;
  dpsTo: number;
  dpsDelta: number;
  dpsDeltaPct: number;
  dpsPerDivine: number;
  /** Measured PoB2 TotalEHP before and after swapping this item into `slot`. */
  ehpFrom: number;
  ehpTo: number;
  ehpDelta: number;
  ehpDeltaPct: number;
  ehpPerDivine: number;
  /** Lowest MaximumHitTaken across Phys/Fire/Cold/Lightning/Chaos. */
  lowestMaxHitFrom: number;
  lowestMaxHitTo: number;
  lowestMaxHitDelta: number;
  /** Resistance / attribute / spirit break flags. */
  breaksConstraints: boolean;
  constraintWarnings: ConstraintWarning[];
  /** Composite ROI score used for sorting under the selected goal. */
  roiScore: number;
  /** Lossless, importable PoB2 share code with this item equipped. */
  upgradedCode: string;
  roundTripVerified: boolean;
  explanation: DualText;
  verifiedByPoB2: true;
}

export interface TradeSearchPlan {
  slot: string;
  tradeCategory: string;
  goal: TradeRoiGoal;
  maxBudgetDivines: number;
  maxBudgetCurrency: 'divine' | 'exalted';
  maxBudgetAmount: number;
  detectedBottlenecks: string[];
  reason: DualText;
  query: Record<string, any>;
}

export interface EvaluateTradeOptions {
  slot: string;
  goal?: TradeRoiGoal;
  rates: CurrencyRates;
  autoConfig?: boolean | 'apply' | 'suggest';
  /** Verify top-ranked candidate share code via decode + PoB2 recalc (default true). */
  verifyWinnerRoundTrip?: boolean;
  /** Maximum candidates to evaluate through PoB2 WASM (default 10). */
  maxCandidates?: number;
}

export interface TradeRoiEvaluationResult {
  slot: string;
  goal: TradeRoiGoal;
  rates: CurrencyRates;
  baselineDps: number;
  baselineEhp: number;
  baselineLowestMaxHit: number;
  evaluatedCount: number;
  candidates: EvaluatedTradeCandidate[];
  winner: EvaluatedTradeCandidate | null;
  summary: DualText;
}

export const POB_SLOT_TO_TRADE_CATEGORY: Record<string, string> = {
  'Weapon 1': 'weapon',
  'Weapon 2': 'armour.shield',
  Helmet: 'armour.helmet',
  'Body Armour': 'armour.chest',
  Gloves: 'armour.gloves',
  Boots: 'armour.boots',
  Amulet: 'accessory.amulet',
  'Ring 1': 'accessory.ring',
  'Ring 2': 'accessory.ring',
  Belt: 'accessory.belt',
};

const PSEUDO_STAT_IDS = {
  fireRes: 'pseudo.pseudo_total_fire_resistance',
  coldRes: 'pseudo.pseudo_total_cold_resistance',
  lightningRes: 'pseudo.pseudo_total_lightning_resistance',
  chaosRes: 'pseudo.pseudo_total_chaos_resistance',
  life: 'pseudo.pseudo_total_life',
  energyShield: 'explicit.stat_4052037485',
} as const;

const CURRENCY_LABELS: Record<string, string> = {
  divine: 'div',
  div: 'div',
  'divine orb': 'div',
  exalted: 'ex',
  exalt: 'ex',
  exa: 'ex',
  ex: 'ex',
  'exalted orb': 'ex',
  chaos: 'c',
  c: 'c',
  'chaos orb': 'c',
  mirror: 'mirror',
  'mirror of kalandra': 'mirror',
};

/**
 * Normalize a trade listing price into Divine Orbs strictly using live `CurrencyRates`.
 * Never falls back to hardcoded/fabricated conversion ratios.
 */
export function normalizePriceToDivines(
  price: TradePrice,
  rates: CurrencyRates
): NormalizedTradePrice {
  const amount = Number(price.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error(`Invalid trade listing price amount: ${price.amount}`);
  }
  const rawCurr = String(price.currency ?? '').trim().toLowerCase();
  if (!rawCurr) {
    throw new Error('Trade listing price currency is required.');
  }

  let divines: number;
  if (rawCurr === 'divine' || rawCurr === 'div' || rawCurr === 'divine orb') {
    divines = amount;
  } else if (rawCurr === 'exalted' || rawCurr === 'exalt' || rawCurr === 'exa' || rawCurr === 'ex' || rawCurr === 'exalted orb') {
    if (!Number.isFinite(rates.divineInExalts) || rates.divineInExalts <= 0) {
      throw new Error('Live Divine-to-Exalted exchange rate is missing or invalid.');
    }
    divines = amount / rates.divineInExalts;
  } else if (rawCurr === 'chaos' || rawCurr === 'c' || rawCurr === 'chaos orb') {
    if (!Number.isFinite(rates.divineInChaos) || rates.divineInChaos <= 0) {
      throw new Error('Live Divine-to-Chaos exchange rate is missing or invalid.');
    }
    divines = amount / rates.divineInChaos;
  } else if (rawCurr === 'mirror' || rawCurr === 'mirror of kalandra') {
    if (!rates.mirrorInDivines || rates.mirrorInDivines <= 0) {
      throw new Error('Live Mirror-to-Divine exchange rate is unavailable.');
    }
    divines = amount * rates.mirrorInDivines;
  } else {
    throw new Error(`Unsupported currency "${price.currency}" without live exchange rate.`);
  }

  const shortCurr = CURRENCY_LABELS[rawCurr] ?? rawCurr;
  const roundedDiv = Number(divines.toFixed(4));
  const originalLabel = `${Number.isInteger(amount) ? amount : amount.toFixed(1)} ${shortCurr}`;
  const normalizedLabel =
    roundedDiv >= 10
      ? `${roundedDiv.toFixed(1)} div`
      : roundedDiv >= 1
        ? `${roundedDiv.toFixed(2)} div`
        : `${roundedDiv.toFixed(3)} div`;

  return {
    amount,
    currency: rawCurr,
    divines: roundedDiv,
    originalLabel,
    normalizedLabel,
  };
}

/**
 * Convert raw PoE2 copy-paste text (in-game Ctrl+C or trade site "Copy Item") or structured
 * Trade API listing fields into clean PoB2 `<Item>` text that `disco-pob-calc` parses accurately.
 */
export function tradeItemToPobText(candidate: TradeCandidateInput): string {
  if (candidate.rawItemText && candidate.rawItemText.trim()) {
    return normalizePastedItemTextToPob(candidate.rawItemText);
  }

  const rarity = normalizeRarity(candidate.rarity ?? 'RARE');
  const lines: string[] = [`Rarity: ${rarity}`];

  const cleanName = (candidate.name ?? '').replace(/<<[^>]+>>/g, '').trim();
  const cleanBase = (candidate.baseType ?? '').replace(/<<[^>]+>>/g, '').trim();

  if (rarity === 'NORMAL' || rarity === 'MAGIC') {
    lines.push(cleanBase || cleanName || 'Unknown Item');
  } else {
    lines.push(cleanName || cleanBase || 'Trade Candidate');
    lines.push(cleanBase || cleanName || 'Unknown Base');
  }

  if (candidate.quality && candidate.quality > 0) {
    lines.push(`Quality: ${Math.round(candidate.quality)}`);
  }

  // Extract key weapon/armour properties if supplied by Trade API
  for (const prop of candidate.properties ?? []) {
    const val = prop.values?.[0]?.[0];
    if (!val) continue;
    if (/^(Armour|Evasion Rating|Energy Shield|Quality|Block Chance|Critical Hit Chance|Attacks per Second)$/i.test(prop.name)) {
      lines.push(`${prop.name}: ${val}`);
    }
  }

  if (candidate.itemLevel && candidate.itemLevel > 0) {
    lines.push(`Item Level: ${Math.round(candidate.itemLevel)}`);
  }

  const reqLevel = candidate.requirements?.find((r) => /^Level$/i.test(r.name))?.values?.[0]?.[0];
  if (reqLevel) {
    lines.push(`LevelReq: ${reqLevel}`);
  }

  const implicits: string[] = [
    ...(candidate.enchantMods ?? []).map((m) => `{crafted}${m}`),
    ...(candidate.implicitMods ?? []),
  ];
  const explicits: string[] = [
    ...(candidate.fracturedMods ?? []).map((m) => `{fractured}${m}`),
    ...(candidate.runeMods ?? []).map((m) => `{crafted}${m}`),
    ...(candidate.explicitMods ?? []),
  ];

  lines.push(`Implicits: ${implicits.length}`);
  for (const imp of implicits) lines.push(imp.trim());
  for (const exp of explicits) lines.push(exp.trim());
  if (candidate.corrupted) {
    lines.push('Corrupted');
  }

  return lines.join('\n');
}

function normalizeRarity(raw: string): string {
  const upper = raw.trim().toUpperCase();
  if (upper === 'UNIQUE' || upper === 'RARE' || upper === 'MAGIC' || upper === 'NORMAL') {
    return upper;
  }
  return 'RARE';
}

/**
 * Normalize raw in-game Ctrl+C / trade-site "Copy Item" text (with `--------` section dividers)
 * into clean PoB2 `<Item>` text. If already in PoB2 format (`Implicits: N`), preserves it cleanly.
 */
export function normalizePastedItemTextToPob(rawText: string): string {
  const cleaned = rawText.replace(/\r/g, '').trim();
  if (!cleaned) return '';

  // Already in PoB2 XML item text format
  if (/^Implicits:\s*\d+/m.test(cleaned) && !cleaned.includes('--------')) {
    return cleaned;
  }

  const sections = cleaned
    .split(/\n-{4,}\n/)
    .map((sec) =>
      sec
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
    )
    .filter((sec) => sec.length > 0);

  if (sections.length === 0) return cleaned;

  const headerSec = sections[0];
  let rarity = 'RARE';
  const nameLines: string[] = [];
  for (const line of headerSec) {
    if (/^Item Class:/i.test(line)) continue;
    const rMatch = /^Rarity:\s*(.+)$/i.exec(line);
    if (rMatch) {
      rarity = normalizeRarity(rMatch[1]);
      continue;
    }
    nameLines.push(line);
  }

  const outHeaders: string[] = [`Rarity: ${rarity}`];
  if (rarity === 'NORMAL' || rarity === 'MAGIC') {
    outHeaders.push(nameLines[0] ?? 'Unknown Item');
  } else {
    outHeaders.push(nameLines[0] ?? 'Trade Candidate');
    outHeaders.push(nameLines[1] ?? nameLines[0] ?? 'Unknown Base');
  }

  const implicits: string[] = [];
  const explicits: string[] = [];
  let corrupted = false;

  for (let i = 1; i < sections.length; i++) {
    const sec = sections[i];
    if (sec.length === 1 && /^Corrupted$/i.test(sec[0])) {
      corrupted = true;
      continue;
    }
    if (sec.every((l) => /^(Note:|Price:|~b\/o|~price)/i.test(l))) {
      continue;
    }
    // Requirements / Item Level / Properties section
    const isMetaSection = sec.some((l) =>
      /^(Requirements:|Item Level:|Sockets:|Quality:|Armour:|Evasion Rating:|Energy Shield:|Physical Damage:|Elemental Damage:|Critical Hit Chance:|Attacks per Second:|Weapon Range:)/i.test(
        l
      )
    );
    if (isMetaSection) {
      for (const line of sec) {
        if (/^Requirements:/i.test(line)) continue;
        const ilvl = /^Item Level:\s*(\d+)/i.exec(line);
        if (ilvl) {
          outHeaders.push(`Item Level: ${ilvl[1]}`);
          continue;
        }
        const lvlReq = /^Level:\s*(\d+)/i.exec(line);
        if (lvlReq) {
          outHeaders.push(`LevelReq: ${lvlReq[1]}`);
          continue;
        }
        const qual = /^Quality:\s*\+?(\d+)%/i.exec(line);
        if (qual) {
          outHeaders.push(`Quality: ${qual[1]}`);
          continue;
        }
        if (/^(Armour|Evasion Rating|Energy Shield|Physical Damage|Elemental Damage|Critical Hit Chance|Attacks per Second):/i.test(line)) {
          outHeaders.push(line.replace(/\s*\(augmented\)/gi, ''));
        }
      }
      continue;
    }

    // Flavor text / reminder text
    if (sec.every((l) => l.startsWith('(') && l.endsWith(')'))) continue;

    for (const line of sec) {
      if (/^Corrupted$/i.test(line)) {
        corrupted = true;
        continue;
      }
      if (/\(implicit\)\s*$/i.test(line)) {
        implicits.push(line.replace(/\s*\(implicit\)\s*$/i, '').trim());
      } else if (/\(enchant\)\s*$/i.test(line)) {
        implicits.push(`{crafted}${line.replace(/\s*\(enchant\)\s*$/i, '').trim()}`);
      } else if (/\(fractured\)\s*$/i.test(line)) {
        explicits.push(`{fractured}${line.replace(/\s*\(fractured\)\s*$/i, '').trim()}`);
      } else if (/\((crafted|rune)\)\s*$/i.test(line)) {
        explicits.push(`{crafted}${line.replace(/\s*\((crafted|rune)\)\s*$/i, '').trim()}`);
      } else if (!/^(Unidentified|Mirrored|Note:|~b\/o|~price)/i.test(line)) {
        explicits.push(line);
      }
    }
  }

  outHeaders.push(`Implicits: ${implicits.length}`);
  const out = [...outHeaders, ...implicits, ...explicits];
  if (corrupted) out.push('Corrupted');
  return out.join('\n');
}

/**
 * Parse pasted trade item text (from in-game Ctrl+C or trade site Copy Item) into a
 * `TradeCandidateInput` for offline/fallback ROI testing.
 */
export function parsePastedTradeItem(
  rawText: string,
  price: TradePrice,
  id = `pasted-${Date.now()}`
): TradeCandidateInput {
  const pobText = normalizePastedItemTextToPob(rawText);
  const lines = pobText.split('\n').map((l) => l.trim()).filter(Boolean);
  const rarityMatch = /^Rarity:\s*(.+)$/i.exec(lines[0] ?? '');
  const rarity = normalizeRarity(rarityMatch?.[1] ?? 'RARE');
  const startIdx = rarityMatch ? 1 : 0;
  const singleLine = rarity === 'NORMAL' || rarity === 'MAGIC';
  const name = singleLine ? (lines[startIdx] ?? 'Pasted Item') : (lines[startIdx] ?? 'Pasted Item');
  const baseType = singleLine ? name : (lines[startIdx + 1] ?? name);

  return {
    id,
    name,
    baseType,
    rarity,
    price,
    rawItemText: pobText,
  };
}

/**
 * Automatically generate a targeted PoE2 Trade API search query from the Build Auditor's
 * top bottlenecks (uncapped resists, low chaos res, thin Life/ES pool, or offensive upgrade)
 * constrained by the user's budget cap in Divines or Exalted Orbs.
 */
export function buildTradeSearchPlan(
  model: PobBuildModel,
  calc: CalcResult,
  options: {
    slot: string;
    goal: TradeRoiGoal;
    maxBudgetAmount: number;
    maxBudgetCurrency: 'divine' | 'exalted';
    rates: CurrencyRates;
  }
): TradeSearchPlan {
  const { slot, goal, maxBudgetAmount, maxBudgetCurrency, rates } = options;
  const tradeCategory = POB_SLOT_TO_TRADE_CATEGORY[slot] ?? 'accessory.ring';
  const stats = calc.snapshot.stats;
  const findings = auditBuild(model, calc);

  const fireGap = Math.max(0, Math.ceil(num(stats, 'FireResistMax', 75) - num(stats, 'FireResist', 0)));
  const coldGap = Math.max(0, Math.ceil(num(stats, 'ColdResistMax', 75) - num(stats, 'ColdResist', 0)));
  const lightGap = Math.max(0, Math.ceil(num(stats, 'LightningResistMax', 75) - num(stats, 'LightningResist', 0)));
  const chaosRes = Math.round(num(stats, 'ChaosResist', 0));
  const life = Math.round(num(stats, 'Life', 0));
  const es = Math.round(num(stats, 'EnergyShield', 0));

  const detectedBottlenecks: string[] = [];
  const statFilters: Array<{ id: string; value: { min: number } }> = [];

  if (fireGap > 0) detectedBottlenecks.push(`Fire Res -${fireGap}% below cap`);
  if (coldGap > 0) detectedBottlenecks.push(`Cold Res -${coldGap}% below cap`);
  if (lightGap > 0) detectedBottlenecks.push(`Lightning Res -${lightGap}% below cap`);
  if (chaosRes < 40) detectedBottlenecks.push(`Low Chaos Res (${chaosRes}%)`);
  if (findings.some((f) => f.id === 'defense-phys-max-hit')) {
    detectedBottlenecks.push(`Low Physical Max Hit (${formatCompact(num(stats, 'PhysicalMaximumHitTaken', 0))})`);
  }

  const isWeapon = slot === 'Weapon 1';

  if (goal === 'fix-bottleneck' && !isWeapon) {
    if (fireGap > 0) statFilters.push({ id: PSEUDO_STAT_IDS.fireRes, value: { min: Math.min(40, Math.max(15, fireGap)) } });
    if (coldGap > 0) statFilters.push({ id: PSEUDO_STAT_IDS.coldRes, value: { min: Math.min(40, Math.max(15, coldGap)) } });
    if (lightGap > 0) statFilters.push({ id: PSEUDO_STAT_IDS.lightningRes, value: { min: Math.min(40, Math.max(15, lightGap)) } });
    if (statFilters.length === 0 && chaosRes < 40) {
      statFilters.push({ id: PSEUDO_STAT_IDS.chaosRes, value: { min: 18 } });
    }
    if (statFilters.length < 2) {
      if (es > life) {
        statFilters.push({ id: PSEUDO_STAT_IDS.energyShield, value: { min: 45 } });
      } else {
        statFilters.push({ id: PSEUDO_STAT_IDS.life, value: { min: 60 } });
      }
    }
  } else if (goal === 'ehp-per-divine' && !isWeapon) {
    if (es > life) {
      statFilters.push({ id: PSEUDO_STAT_IDS.energyShield, value: { min: 50 } });
    } else {
      statFilters.push({ id: PSEUDO_STAT_IDS.life, value: { min: 70 } });
    }
    if (chaosRes < 50) {
      statFilters.push({ id: PSEUDO_STAT_IDS.chaosRes, value: { min: 15 } });
    }
  }

  const maxBudgetDivines =
    maxBudgetCurrency === 'divine'
      ? maxBudgetAmount
      : Number((maxBudgetAmount / Math.max(1, rates.divineInExalts)).toFixed(3));

  const query: Record<string, any> = {
    query: {
      status: { option: 'online' },
      stats: [
        {
          type: 'and',
          filters: statFilters,
        },
      ],
      filters: {
        type_filters: {
          filters: {
            category: { option: tradeCategory },
          },
        },
        trade_filters: {
          filters: {
            price: {
              option: maxBudgetCurrency,
              max: maxBudgetAmount,
            },
          },
        },
      },
    },
    sort: {
      price: 'asc',
    },
  };

  const bottleneckSummary =
    detectedBottlenecks.length > 0 ? detectedBottlenecks.join(', ') : 'No critical resistance caps broken';

  const reason: DualText = {
    beginner:
      goal === 'fix-bottleneck'
        ? `Searching ${slot} listings up to ${maxBudgetAmount} ${maxBudgetCurrency} to fix: ${bottleneckSummary}.`
        : goal === 'ehp-per-divine'
          ? `Searching ${slot} listings up to ${maxBudgetAmount} ${maxBudgetCurrency} with strong ${es > life ? 'Energy Shield' : 'Life'} to maximize survivability per Divine.`
          : `Searching ${slot} listings up to ${maxBudgetAmount} ${maxBudgetCurrency} to test real PoB2 DPS gain per Divine.`,
    pro: `Category=${tradeCategory}, budget<=${maxBudgetAmount} ${maxBudgetCurrency} (~${maxBudgetDivines.toFixed(2)} div @ ${rates.divineInExalts} ex/div), statFilters=${statFilters.length}, bottlenecks=[${bottleneckSummary}].`,
  };

  return {
    slot,
    tradeCategory,
    goal,
    maxBudgetDivines,
    maxBudgetCurrency,
    maxBudgetAmount,
    detectedBottlenecks,
    reason,
    query,
  };
}

function lowestMaxHit(stats: Record<string, number>): number {
  const vals = [
    num(stats, 'PhysicalMaximumHitTaken', 0),
    num(stats, 'FireMaximumHitTaken', 0),
    num(stats, 'ColdMaximumHitTaken', 0),
    num(stats, 'LightningMaximumHitTaken', 0),
    num(stats, 'ChaosMaximumHitTaken', 0),
  ].filter((v) => v > 0);
  return vals.length > 0 ? Math.min(...vals) : 0;
}

function detectConstraintWarnings(
  before: Record<string, number>,
  after: Record<string, number>,
  candidate: TradeCandidateInput
): ConstraintWarning[] {
  const warnings: ConstraintWarning[] = [];

  // 1. Elemental Resistances
  const eleRes: Array<{ name: string; key: string; maxKey: string }> = [
    { name: 'Fire', key: 'FireResist', maxKey: 'FireResistMax' },
    { name: 'Cold', key: 'ColdResist', maxKey: 'ColdResistMax' },
    { name: 'Lightning', key: 'LightningResist', maxKey: 'LightningResistMax' },
  ];
  for (const r of eleRes) {
    const prev = Math.round(num(before, r.key, 0));
    const next = Math.round(num(after, r.key, 0));
    const cap = Math.round(num(after, r.maxKey, 75));
    if (next < cap && next < prev) {
      warnings.push({
        kind: 'resist',
        severity: 'error',
        stat: r.key,
        message: {
          beginner: `Breaks ${r.name} Resistance cap (${prev}% → ${next}%, need ${cap}%).`,
          pro: `${r.key} dropped below cap: ${prev}% -> ${next}% (cap ${cap}%).`,
        },
      });
    }
  }

  // 2. Chaos Resistance drop
  const prevChaos = Math.round(num(before, 'ChaosResist', 0));
  const nextChaos = Math.round(num(after, 'ChaosResist', 0));
  if (nextChaos < prevChaos - 10 && nextChaos < 40) {
    warnings.push({
      kind: 'chaos-resist',
      severity: nextChaos < 0 ? 'error' : 'warning',
      stat: 'ChaosResist',
      message: {
        beginner: `Drops Chaos Resistance (${prevChaos}% → ${nextChaos}%).`,
        pro: `ChaosResist regressed ${prevChaos}% -> ${nextChaos}% (${nextChaos - prevChaos}%).`,
      },
    });
  }

  // 3. Attribute requirements (Str / Dex / Int)
  const attrs: Array<{ name: string; statKey: string; reqKey: string; rawRe: RegExp }> = [
    { name: 'Strength', statKey: 'Str', reqKey: 'ReqStr', rawRe: /^Str:\s*(\d+)/im },
    { name: 'Dexterity', statKey: 'Dex', reqKey: 'ReqDex', rawRe: /^Dex:\s*(\d+)/im },
    { name: 'Intelligence', statKey: 'Int', reqKey: 'ReqInt', rawRe: /^Int:\s*(\d+)/im },
  ];
  for (const a of attrs) {
    const prevVal = Math.round(num(before, a.statKey, 0));
    const nextVal = Math.round(num(after, a.statKey, 0));
    const poBReq = Math.round(num(after, a.reqKey, 0));
    const apiReq = Number(
      candidate.requirements?.find((r) => new RegExp(`^(${a.name}|${a.statKey})$`, 'i').test(r.name))?.values?.[0]?.[0] ?? 0
    );
    const textReq = Number(candidate.rawItemText?.match(a.rawRe)?.[1] ?? 0);
    const effectiveReq = Math.max(poBReq, Number.isFinite(apiReq) ? apiReq : 0, Number.isFinite(textReq) ? textReq : 0);

    if (effectiveReq > 0 && nextVal > 0 && nextVal < effectiveReq) {
      warnings.push({
        kind: 'attribute',
        severity: 'error',
        stat: a.statKey,
        message: {
          beginner: `Not enough ${a.name} (${nextVal}/${effectiveReq} required; dropped from ${prevVal}).`,
          pro: `${a.statKey} deficit: ${nextVal} < ${effectiveReq} required (was ${prevVal}).`,
        },
      });
    }
  }

  // 4. Spirit constraint check
  const prevSpirit = Math.round(num(before, 'Spirit', 0));
  const nextSpirit = Math.round(num(after, 'Spirit', 0));
  const nextSpiritUnreserved = num(after, 'SpiritUnreserved', Number.NaN);
  if (Number.isFinite(nextSpiritUnreserved) && nextSpiritUnreserved < 0) {
    warnings.push({
      kind: 'spirit',
      severity: 'error',
      stat: 'SpiritUnreserved',
      message: {
        beginner: `Not enough Spirit to run your auras/buffs (${Math.round(nextSpiritUnreserved)} Spirit short).`,
        pro: `SpiritUnreserved=${Math.round(nextSpiritUnreserved)} (< 0); total Spirit ${prevSpirit} -> ${nextSpirit}.`,
      },
    });
  } else if (prevSpirit > 0 && nextSpirit < prevSpirit) {
    warnings.push({
      kind: 'spirit',
      severity: 'warning',
      stat: 'Spirit',
      message: {
        beginner: `Loses ${prevSpirit - nextSpirit} Spirit (${prevSpirit} → ${nextSpirit}); check your Spirit gems.`,
        pro: `Total Spirit reduced ${prevSpirit} -> ${nextSpirit} (-${prevSpirit - nextSpirit}).`,
      },
    });
  }

  return warnings;
}

function computeRoiScore(
  goal: TradeRoiGoal,
  dpsDeltaPct: number,
  dpsPerDivine: number,
  ehpDeltaPct: number,
  ehpPerDivine: number,
  lowestMaxHitDelta: number,
  divines: number,
  breaksConstraints: boolean
): number {
  const safeDiv = Math.max(0.01, divines);
  let rawScore: number;
  if (goal === 'dps-per-divine') {
    rawScore = dpsPerDivine;
  } else if (goal === 'ehp-per-divine') {
    rawScore = ehpPerDivine;
  } else {
    // fix-bottleneck: prioritize max-hit / EHP recovery per divine + positive DPS bonus
    rawScore = (ehpDeltaPct * 2 + dpsDeltaPct + (lowestMaxHitDelta > 0 ? 15 : 0)) / safeDiv;
  }
  // Constraint-breaking candidates are ranked below valid upgrades while preserving relative order
  return breaksConstraints ? rawScore - 1e12 : rawScore;
}

/**
 * Evaluate real candidate trade items inside our authoritative PoB2 v0.23.1 WASM engine
 * by splicing each candidate into `options.slot`, computing exact DPS/EHP/Max-Hit per Divine,
 * flagging broken resists/attributes/Spirit, and producing round-trip verified PoB2 share codes.
 */
export async function evaluateTradeCandidates(
  engine: CalcEngineAdapter,
  baseXml: string,
  model: PobBuildModel,
  baseCalc: CalcResult,
  candidates: TradeCandidateInput[],
  options: EvaluateTradeOptions
): Promise<TradeRoiEvaluationResult> {
  const goal: TradeRoiGoal = options.goal ?? 'dps-per-divine';
  const maxCandidates = Math.max(1, Math.min(20, options.maxCandidates ?? 10));
  const verifyWinnerRoundTrip = options.verifyWinnerRoundTrip !== false;

  const baseStats = baseCalc.snapshot.stats;
  const baselineDps = num(baseStats, 'TotalDPS', 0);
  const baselineEhp = num(baseStats, 'TotalEHP', 0);
  const baselineLowestMaxHit = lowestMaxHit(baseStats);

  const evaluated: EvaluatedTradeCandidate[] = [];
  const slice = candidates.slice(0, maxCandidates);

  for (const cand of slice) {
    const normalizedPrice = normalizePriceToDivines(cand.price, options.rates);
    const pobItemText = tradeItemToPobText(cand);
    const mutatedXml = swapSlotItemXml(baseXml, options.slot, pobItemText);

    const trial = await engine.calc(mutatedXml, {
      autoConfig: options.autoConfig ?? false,
      export: false,
      heavy: true,
    });
    const nextStats = trial.snapshot.stats;

    const dpsTo = num(nextStats, 'TotalDPS', 0);
    const dpsDelta = dpsTo - baselineDps;
    const dpsDeltaPct = baselineDps > 0 ? (dpsDelta / baselineDps) * 100 : 0;
    const dpsPerDivine = dpsDelta / Math.max(0.001, normalizedPrice.divines);

    const ehpTo = num(nextStats, 'TotalEHP', 0);
    const ehpDelta = ehpTo - baselineEhp;
    const ehpDeltaPct = baselineEhp > 0 ? (ehpDelta / baselineEhp) * 100 : 0;
    const ehpPerDivine = ehpDelta / Math.max(0.001, normalizedPrice.divines);

    const lowestMaxHitTo = lowestMaxHit(nextStats);
    const lowestMaxHitDelta = lowestMaxHitTo - baselineLowestMaxHit;

    const constraintWarnings = detectConstraintWarnings(baseStats, nextStats, cand);
    const breaksConstraints = constraintWarnings.some((w) => w.severity === 'error');

    const roiScore = computeRoiScore(
      goal,
      dpsDeltaPct,
      dpsPerDivine,
      ehpDeltaPct,
      ehpPerDivine,
      lowestMaxHitDelta,
      normalizedPrice.divines,
      breaksConstraints
    );

    const upgradedCode = await encodePobXml(mutatedXml);

    const displayName = cand.name?.trim() || cand.baseType?.trim() || 'Trade Candidate';
    const displayBase = cand.baseType?.trim() || displayName;
    const warnBeginner =
      constraintWarnings.length > 0
        ? ` Caution: ${constraintWarnings.map((w) => w.message.beginner).join(' ')}`
        : ' Keeps your resistances, attributes, and Spirit intact.';
    const warnPro =
      constraintWarnings.length > 0
        ? ` Constraints: ${constraintWarnings.map((w) => w.message.pro).join(' | ')}`
        : ' Constraints: OK (ele res / attrs / Spirit satisfied).';

    const explanation: DualText = {
      beginner: `For ${normalizedPrice.originalLabel} (${normalizedPrice.normalizedLabel}), equipping ${displayName} in ${options.slot} changes your PoB2 DPS by ${formatSignedPct(dpsDeltaPct)} (${formatCompact(dpsDelta)} DPS, ${formatCompact(dpsPerDivine)} DPS/div) and EHP by ${formatSignedPct(ehpDeltaPct)}.${warnBeginner}`,
      pro: `[${options.slot}] ${displayName} (${displayBase}) @ ${normalizedPrice.originalLabel} (${normalizedPrice.normalizedLabel}): TotalDPS ${formatCompact(baselineDps)} -> ${formatCompact(dpsTo)} (${formatSignedPct(dpsDeltaPct)}, ${formatCompact(dpsPerDivine)} DPS/div), TotalEHP ${formatCompact(baselineEhp)} -> ${formatCompact(ehpTo)} (${formatSignedPct(ehpDeltaPct)}, ${formatCompact(ehpPerDivine)} EHP/div), LowestMaxHit ${formatCompact(baselineLowestMaxHit)} -> ${formatCompact(lowestMaxHitTo)} (${lowestMaxHitDelta >= 0 ? '+' : ''}${formatCompact(lowestMaxHitDelta)}).${warnPro}`,
    };

    evaluated.push({
      id: cand.id,
      rank: 0,
      name: displayName,
      baseType: displayBase,
      rarity: normalizeRarity(cand.rarity ?? 'RARE'),
      slot: options.slot,
      pobItemText,
      price: normalizedPrice,
      priceTimestamp: options.rates.fetchedAt,
      whisper: cand.whisper,
      listingUrl: cand.listingUrl,
      indexedAt: cand.indexedAt,
      seller: cand.seller,
      dpsFrom: baselineDps,
      dpsTo,
      dpsDelta,
      dpsDeltaPct: Number(dpsDeltaPct.toFixed(2)),
      dpsPerDivine: Number(dpsPerDivine.toFixed(1)),
      ehpFrom: baselineEhp,
      ehpTo,
      ehpDelta,
      ehpDeltaPct: Number(ehpDeltaPct.toFixed(2)),
      ehpPerDivine: Number(ehpPerDivine.toFixed(1)),
      lowestMaxHitFrom: baselineLowestMaxHit,
      lowestMaxHitTo,
      lowestMaxHitDelta: Math.round(lowestMaxHitDelta),
      breaksConstraints,
      constraintWarnings,
      roiScore,
      upgradedCode,
      roundTripVerified: false,
      explanation,
      verifiedByPoB2: true,
    });
  }

  evaluated.sort((a, b) => b.roiScore - a.roiScore);
  evaluated.forEach((item, i) => {
    item.rank = i + 1;
  });

  const winner = evaluated[0] ?? null;

  if (winner && verifyWinnerRoundTrip) {
    try {
      const roundTrip = await decodePobCode(winner.upgradedCode);
      const check = await engine.calc(roundTrip.xml, {
        autoConfig: options.autoConfig ?? false,
        export: false,
      });
      const checkDps = num(check.snapshot.stats, 'TotalDPS', 0);
      const tol = Math.max(1, Math.abs(winner.dpsTo) * 1e-3);
      winner.roundTripVerified = Math.abs(checkDps - winner.dpsTo) <= tol;
    } catch {
      winner.roundTripVerified = false;
    }
  }

  const summary: DualText = winner
    ? {
        beginner: `Best ${options.slot} value: ${winner.name} at ${winner.price.originalLabel} (${winner.price.normalizedLabel}) — ${formatSignedPct(winner.dpsDeltaPct)} DPS (${formatCompact(winner.dpsPerDivine)} DPS/div) and ${formatSignedPct(winner.ehpDeltaPct)} EHP.${winner.breaksConstraints ? ' Warning: check broken resist/stat flags before buying.' : ''}`,
        pro: `Evaluated ${evaluated.length} ${options.slot} candidate(s) in PoB2 v0.23.1 WASM (goal=${goal}, rates=${options.rates.league} @ ${options.rates.divineInExalts} ex/div). #1: ${winner.name} (${winner.price.normalizedLabel}) -> ${formatSignedPct(winner.dpsDeltaPct)} DPS (${formatCompact(winner.dpsPerDivine)} DPS/div), ${formatSignedPct(winner.ehpDeltaPct)} EHP, roundTripVerified=${winner.roundTripVerified}.`,
      }
    : {
        beginner: `No trade candidates were evaluated for ${options.slot}.`,
        pro: `0 candidates evaluated for slot=${options.slot}.`,
      };

  return {
    slot: options.slot,
    goal,
    rates: options.rates,
    baselineDps,
    baselineEhp,
    baselineLowestMaxHit,
    evaluatedCount: evaluated.length,
    candidates: evaluated,
    winner,
    summary,
  };
}
