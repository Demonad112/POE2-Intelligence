export type ViewMode = 'beginner' | 'pro';

export type ProvenanceSource =
  | 'exported'
  | 'live'
  | 'auto-configured'
  | 'scenario'
  | 'recommended'
  | 'unsupported';

export interface DualText {
  beginner: string;
  pro: string;
}

export type Severity = 'critical' | 'warning' | 'info' | 'good';

export type BossTier = 'None' | 'Boss' | 'Pinnacle' | 'Uber';

export interface BuildCharacter {
  className: string;
  ascendName: string;
  level: number;
  bandit?: string;
  mainSocketGroup: number;
  viewMode?: string;
}

export interface GemEntry {
  name: string;
  level: number;
  quality: number;
  enabled: boolean;
  gemId?: string;
  skillId?: string;
  variantId?: string;
  isSupport?: boolean;
  count?: number;
}

export interface SkillGroup {
  index: number;
  slot?: string;
  label?: string;
  enabled: boolean;
  includeInFullDPS: boolean;
  mainActiveSkill?: number;
  gems: GemEntry[];
}

export interface ItemModLine {
  text: string;
  implicit?: boolean;
  crafted?: boolean;
  enchant?: boolean;
  fractured?: boolean;
  tier?: number | null;
  tierLabel?: string | null;
  maxTier?: number | null;
  rollPct?: number | null;
  affixName?: string | null;
  affixType?: string | null;
}

export interface EquippedItem {
  id: number;
  slot: string;
  name: string;
  base: string;
  rarity: string;
  itemLevel?: number;
  quality?: number;
  rawText: string;
  implicits: ItemModLine[];
  explicits: ItemModLine[];
  mods: ItemModLine[];
}

export interface PobBuildModel {
  character: BuildCharacter;
  skills: {
    mainSocketGroup: number;
    groups: SkillGroup[];
  };
  items: {
    activeSetId?: string;
    equipped: EquippedItem[];
    all: EquippedItem[];
  };
  tree: {
    activeSpec: number;
    treeVersion: string;
    nodeCount: number;
    nodes: number[];
    specs: Array<{ title?: string; treeVersion: string; nodes: number[] }>;
  };
  config: {
    activeSetId?: string;
    inputs: Record<string, boolean | number | string>;
  };
  exportedStats: Record<string, number>;
  notes: string;
  raw: Record<string, any>;
}

export interface DecodedBuild {
  xml: string;
  code: string;
  inputFormat: 'code' | 'xml';
  treeVersions: string[];
  model: PobBuildModel;
}

export interface AutoConfigEntry {
  key: string;
  label?: string;
  value: boolean | number | string;
  source?: string;
  contribution?: Record<string, number>;
}

export interface ConfigCatalogOption {
  key: string;
  label: string;
  section?: string;
  type: 'check' | 'list' | 'count' | string;
  state: 'export' | 'auto' | 'manual' | 'available' | string;
  value: boolean | number | string | null;
  default?: boolean | number | string | null;
  tooltip?: string;
  measured?: boolean;
  effect?: Record<string, { from: number; to: number; pct: number }>;
  options?: Array<{
    label: string;
    val: string;
    selected?: boolean;
    vsSelected?: Record<string, { from: number; to: number; pct: number }>;
  }>;
  perUnit?: Record<string, { from: number; to: number; pct: number }>;
}

export interface AutoConfigSummary {
  baselineDPS: number;
  configuredDPS: number;
  baselineFullDPS?: number;
  configuredFullDPS?: number;
  baselineEHP: number;
  configuredEHP: number;
  applied: AutoConfigEntry[];
  inert: AutoConfigEntry[];
  suggested: AutoConfigEntry[];
  catalog?: ConfigCatalogOption[];
}

/** Runtime that executed a calc. Orthogonal to provenance (which says what the numbers mean). */
export type EngineBackendLabel = 'browser-wasm' | 'node-wasm' | 'remote-wasm';

export interface CalcResult {
  pobVersion: string;
  pinCommit: string;
  provenance: ProvenanceSource;
  engineBackend?: EngineBackendLabel;
  snapshot: {
    pobVersion?: string;
    pinCommit?: string;
    loadError?: string | null;
    stats: Record<string, number>;
    fullDpsSkills?: Array<{ name: string; dps: number; count?: number }>;
  };
  mainSkill?: {
    skill: string;
    mainSocketGroup: number;
    showAverage: boolean;
    mainHand?: Record<string, number>;
  };
  groups?: {
    groups: unknown[];
    rows: Array<Record<string, any>>;
  } | null;
  autoConfig?: AutoConfigSummary | null;
  fullDps?: {
    mode: string;
    total: number;
    exportedTotal?: number;
    included?: number[];
    skills?: Array<Record<string, any>>;
  } | null;
  timings?: Record<string, any>;
  ms?: number;
}

export type BuildEditOp =
  | { op: 'setConfig'; name: string; value: boolean | number | string | null }
  | { op: 'setMod'; itemId: number; index: number; text: string }
  | { op: 'addMod'; itemId: number; text: string }
  | { op: 'removeMod'; itemId: number; index: number }
  | { op: 'setItem'; itemId: number; text: string; ranges?: Array<{ id: number; range: string | number }> }
  | {
      op: 'addGem';
      group: number;
      gem: {
        name: string;
        gemId?: string;
        skillId?: string;
        variantId?: string;
        level?: number;
        quality?: number;
        enabled?: boolean;
      };
    }
  | { op: 'removeGem'; group: number; index: number }
  | { op: 'setGem'; group: number; index: number; level?: number; quality?: number; enabled?: boolean }
  | { op: 'setGroup'; group: number; enabled?: boolean; includeInFullDPS?: boolean; label?: string };

export interface StatDelta {
  key: string;
  label: string;
  from: number;
  to: number;
  delta: number;
  pct: number;
}
