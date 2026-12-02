#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  decodePobBuild,
  editTreeNodesXml,
  encodePobXml,
  type BossTier,
  type BuildEditOp,
  type ViewMode,
} from '@poe2-intel/core';
import { NodeWasmEngine } from '@poe2-intel/engine/node';
import {
  analyzeBuild,
  exportReportMarkdown,
  generateRecommendedBuild,
  rankNextPassiveNodes,
  runScenario,
  evaluateTradeCandidates,
  parsePastedTradeItem,
  type CurrencyRates,
  type TradeCandidateInput,
  type TradeRoiGoal,
} from '@poe2-intel/analyzer';

const here = fileURLToPath(new URL('.', import.meta.url));
const RUNTIME_DIR = process.env.POB2_RUNTIME_DIR ?? resolve(here, '../../web/public/pob-calc');
const DATA_DIR = resolve(RUNTIME_DIR, 'data');

let engineSingleton: NodeWasmEngine | null = null;
let cachedTables: { affixTable: any; gemTable: any; treeData: any } | null = null;

function getTables() {
  if (!cachedTables) {
    cachedTables = {
      affixTable: JSON.parse(readFileSync(resolve(DATA_DIR, 'affixes.json'), 'utf8')),
      gemTable: JSON.parse(readFileSync(resolve(DATA_DIR, 'gems.json'), 'utf8')),
      treeData: JSON.parse(readFileSync(resolve(DATA_DIR, 'passive-tree.json'), 'utf8')),
    };
  }
  return cachedTables;
}

async function getEngine(): Promise<NodeWasmEngine> {
  if (!engineSingleton) {
    engineSingleton = new NodeWasmEngine({ runtimeDir: RUNTIME_DIR, quiet: true });
    await engineSingleton.init();
  }
  return engineSingleton;
}

const server = new McpServer({
  name: 'poe2-intelligence',
  version: '0.3.0',
});

server.tool(
  'poe2_decode_build',
  'Decode a Path of Building 2 share code or XML into typed character, skills, equipment (with affix tiers), passive tree, and config.',
  {
    codeOrXml: z.string().min(10).describe('PoB2 share code or <PathOfBuilding2> XML'),
  },
  async ({ codeOrXml }) => {
    const { affixTable, gemTable } = getTables();
    const decoded = await decodePobBuild(codeOrXml, { affixTable, gemTable });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              character: decoded.model.character,
              treeVersions: decoded.treeVersions,
              treePoints: decoded.model.tree.nodeCount,
              skillGroupCount: decoded.model.skills.groups.length,
              equippedCount: decoded.model.items.equipped.length,
              configInputCount: Object.keys(decoded.model.config.inputs).length,
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

server.tool(
  'poe2_calculate_build',
  'Run authoritative PoB2 v0.23.1 WebAssembly calculations on a PoB2 code or XML.',
  {
    codeOrXml: z.string().min(10),
    autoConfig: z.enum(['off', 'apply', 'suggest']).default('suggest'),
    bossTier: z.enum(['None', 'Boss', 'Pinnacle', 'Uber']).optional(),
  },
  async ({ codeOrXml, autoConfig, bossTier }) => {
    const engine = await getEngine();
    const res = await engine.calc(codeOrXml, {
      autoConfig: autoConfig === 'off' ? false : autoConfig,
      overrides: bossTier ? { enemyIsBoss: bossTier } : null,
      export: false,
    });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              pobVersion: res.pobVersion,
              pinCommit: res.pinCommit,
              provenance: res.provenance,
              mainSkill: res.mainSkill,
              stats: res.snapshot.stats,
              autoConfig: res.autoConfig
                ? {
                    baselineDPS: res.autoConfig.baselineDPS,
                    configuredDPS: res.autoConfig.configuredDPS,
                    applied: res.autoConfig.applied,
                  }
                : null,
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

server.tool(
  'poe2_audit_build',
  'Run full Beginner or Pro Build Audit + Boss Readiness Matrix (T15 / Pinnacle / Uber) backed by real PoB2 WASM stats.',
  {
    codeOrXml: z.string().min(10),
    mode: z.enum(['beginner', 'pro']).default('pro'),
    autoConfig: z.boolean().default(true),
  },
  async ({ codeOrXml, mode, autoConfig }) => {
    const { affixTable, gemTable } = getTables();
    const decoded = await decodePobBuild(codeOrXml, { affixTable, gemTable });
    const engine = await getEngine();
    const calc = await engine.calc(decoded.xml, {
      autoConfig: autoConfig ? 'suggest' : false,
      export: false,
    });
    const report = analyzeBuild(decoded.model, calc);
    const markdown = exportReportMarkdown(report, mode as ViewMode);
    return {
      content: [{ type: 'text', text: markdown }],
    };
  }
);

server.tool(
  'poe2_run_scenario',
  'Run a controlled PoB2 scenario (boss preset, enemy level, optional item mod or support gem) and return exact deltas plus an importable PoB2 code.',
  {
    codeOrXml: z.string().min(10),
    label: z.string().default('Custom Scenario'),
    bossTier: z.enum(['None', 'Boss', 'Pinnacle', 'Uber']).optional(),
    enemyLevel: z.number().int().min(1).max(85).optional(),
    autoConfig: z.boolean().default(true),
    addModItemId: z.number().int().optional(),
    addModText: z.string().optional(),
    addSupportGem: z.string().optional(),
  },
  async ({ codeOrXml, label, bossTier, enemyLevel, autoConfig, addModItemId, addModText, addSupportGem }) => {
    const { affixTable, gemTable } = getTables();
    const decoded = await decodePobBuild(codeOrXml, { affixTable, gemTable });
    const engine = await getEngine();
    const baseCalc = await engine.calc(decoded.xml, {
      autoConfig: autoConfig ? 'apply' : false,
      export: false,
    });
    const edits: BuildEditOp[] = [];
    if (addModItemId && addModText) {
      edits.push({ op: 'addMod', itemId: addModItemId, text: addModText });
    }
    if (addSupportGem) {
      edits.push({
        op: 'addGem',
        group: Math.max(0, decoded.model.skills.mainSocketGroup - 1),
        gem: { name: addSupportGem, level: 1, quality: 0, enabled: true },
      });
    }
    const res = await runScenario(engine, decoded.xml, baseCalc, {
      label,
      bossTier: bossTier as BossTier | undefined,
      enemyLevel,
      autoConfig: autoConfig ? 'apply' : false,
      edits,
      gemTable,
    });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              label: res.label,
              deltas: res.deltas,
              modifiedCode: res.modifiedCode,
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

server.tool(
  'poe2_generate_recommended_code',
  'Run live PoB2 candidate upgrade trials, apply only verified positive-gain edits, and return a round-trip verified PoB2 share code with Beginner & Pro reasons.',
  {
    codeOrXml: z.string().min(10),
    mode: z.enum(['beginner', 'pro']).default('pro'),
  },
  async ({ codeOrXml, mode }) => {
    const { affixTable, gemTable } = getTables();
    const decoded = await decodePobBuild(codeOrXml, { affixTable, gemTable });
    const engine = await getEngine();
    const baseCalc = await engine.calc(decoded.xml, { autoConfig: 'suggest', export: false });
    const rec = await generateRecommendedBuild(engine, decoded.xml, decoded.model, baseCalc, {
      gemTable,
      maxSupportTrials: 5,
    });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              roundTripVerified: rec.roundTripVerified,
              summary: rec.summary[mode as ViewMode],
              appliedChanges: rec.appliedChanges.map((c) => ({
                kind: c.kind,
                title: c.title[mode as ViewMode],
                reason: c.reason[mode as ViewMode],
                dpsDeltaPct: c.dpsDeltaPct,
                ehpDeltaPct: c.ehpDeltaPct,
              })),
              deltas: rec.deltas,
              recommendedCode: rec.recommendedCode,
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

server.tool(
  'poe2_rank_next_passives',
  'Find reachable unallocated passive tree nodes (1-2 points away) and rank them by real PoB2 WASM % DPS and % EHP gain per point.',
  {
    codeOrXml: z.string().min(10),
    metric: z.enum(['dps', 'ehp', 'balanced']).default('balanced'),
    maxSteps: z.number().int().min(1).max(2).default(2),
    maxTrials: z.number().int().min(1).max(12).default(6),
  },
  async ({ codeOrXml, metric, maxSteps, maxTrials }) => {
    const { treeData } = getTables();
    const decoded = await decodePobBuild(codeOrXml);
    const engine = await getEngine();
    const baseCalc = await engine.calc(decoded.xml, { autoConfig: 'apply', export: false });
    const res = await rankNextPassiveNodes(engine, decoded.xml, decoded.model, baseCalc, treeData, {
      metric,
      maxSteps,
      maxTrials,
    });
    return {
      content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
    };
  }
);

server.tool(
  'poe2_export_with_tree',
  'Allocate or deallocate passive tree node IDs in a PoB2 build and return a verified PoB2 share code.',
  {
    codeOrXml: z.string().min(10),
    allocate: z.array(z.number().int()).optional(),
    deallocate: z.array(z.number().int()).optional(),
  },
  async ({ codeOrXml, allocate, deallocate }) => {
    const decoded = await decodePobBuild(codeOrXml);
    const mutatedXml = editTreeNodesXml(decoded.xml, { allocate, deallocate });
    const code = await encodePobXml(mutatedXml);
    return {
      content: [{ type: 'text', text: JSON.stringify({ code, allocate, deallocate }, null, 2) }],
    };
  }
);


server.tool(
  'poe2_evaluate_trade_candidates',
  'Evaluate real or pasted PoE2 trade item candidates inside the authoritative PoB2 v0.23.1 WASM engine by splicing each item into the target slot, ranking by measured DPS/EHP per Divine, flagging broken resists/attributes/Spirit, and returning a round-trip verified PoB2 share code.',
  {
    codeOrXml: z.string().min(10).describe('Base PoB2 share code or <PathOfBuilding2> XML'),
    slot: z.string().min(2).describe('Target PoB2 equipment slot, e.g. "Ring 1", "Ring 2", "Weapon 1", "Helmet", "Body Armour", "Gloves", "Boots", "Amulet", "Belt"'),
    goal: z.enum(['dps-per-divine', 'ehp-per-divine', 'fix-bottleneck']).default('dps-per-divine'),
    mode: z.enum(['beginner', 'pro']).default('pro'),
    autoConfig: z.boolean().default(false),
    rates: z.object({
      league: z.string().min(1),
      fetchedAt: z.string().min(1),
      source: z.string().default('live-feed'),
      divineInExalts: z.number().positive(),
      divineInChaos: z.number().positive(),
      exaltedInChaos: z.number().positive(),
      mirrorInDivines: z.number().positive().optional(),
    }).describe('Live league currency exchange rates (never fabricated)'),
    candidates: z.array(
      z.object({
        id: z.string().optional(),
        name: z.string().optional(),
        baseType: z.string().optional(),
        rarity: z.string().optional(),
        itemLevel: z.number().int().optional(),
        corrupted: z.boolean().optional(),
        rawItemText: z.string().optional(),
        implicitMods: z.array(z.string()).optional(),
        explicitMods: z.array(z.string()).optional(),
        enchantMods: z.array(z.string()).optional(),
        fracturedMods: z.array(z.string()).optional(),
        whisper: z.string().optional(),
        listingUrl: z.string().optional(),
        seller: z.string().optional(),
        price: z.object({
          amount: z.number().positive(),
          currency: z.string().min(1),
        }),
      })
    ).min(1).max(15),
  },
  async ({ codeOrXml, slot, goal, mode, autoConfig, rates, candidates }) => {
    const decoded = await decodePobBuild(codeOrXml);
    const engine = await getEngine();
    const baseCalc = await engine.calc(decoded.xml, {
      autoConfig: autoConfig ? 'apply' : false,
      export: false,
    });

    const normalizedCandidates: TradeCandidateInput[] = candidates.map((c, idx) => {
      const id = c.id ?? `cand-${idx + 1}`;
      if (c.rawItemText && !c.name && !c.baseType) {
        return {
          ...parsePastedTradeItem(c.rawItemText, c.price, id),
          whisper: c.whisper,
          listingUrl: c.listingUrl,
          seller: c.seller,
        };
      }
      return {
        id,
        name: c.name,
        baseType: c.baseType,
        rarity: c.rarity,
        itemLevel: c.itemLevel,
        corrupted: c.corrupted,
        rawItemText: c.rawItemText,
        implicitMods: c.implicitMods,
        explicitMods: c.explicitMods,
        enchantMods: c.enchantMods,
        fracturedMods: c.fracturedMods,
        whisper: c.whisper,
        listingUrl: c.listingUrl,
        seller: c.seller,
        price: c.price,
      };
    });

    const result = await evaluateTradeCandidates(
      engine,
      decoded.xml,
      decoded.model,
      baseCalc,
      normalizedCandidates,
      {
        slot,
        goal: goal as TradeRoiGoal,
        rates: rates as CurrencyRates,
        autoConfig: autoConfig ? 'apply' : false,
      }
    );

    const view = mode as ViewMode;
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              slot: result.slot,
              goal: result.goal,
              rates: result.rates,
              baselineDps: result.baselineDps,
              baselineEhp: result.baselineEhp,
              baselineLowestMaxHit: result.baselineLowestMaxHit,
              summary: result.summary[view],
              winner: result.winner
                ? {
                    rank: result.winner.rank,
                    name: result.winner.name,
                    price: result.winner.price,
                    dpsDelta: result.winner.dpsDelta,
                    dpsDeltaPct: result.winner.dpsDeltaPct,
                    dpsPerDivine: result.winner.dpsPerDivine,
                    ehpDelta: result.winner.ehpDelta,
                    ehpDeltaPct: result.winner.ehpDeltaPct,
                    ehpPerDivine: result.winner.ehpPerDivine,
                    lowestMaxHitDelta: result.winner.lowestMaxHitDelta,
                    breaksConstraints: result.winner.breaksConstraints,
                    constraintWarnings: result.winner.constraintWarnings.map((w) => w.message[view]),
                    roundTripVerified: result.winner.roundTripVerified,
                    explanation: result.winner.explanation[view],
                    whisper: result.winner.whisper,
                    listingUrl: result.winner.listingUrl,
                    upgradedCode: result.winner.upgradedCode,
                  }
                : null,
              candidates: result.candidates.map((c) => ({
                rank: c.rank,
                id: c.id,
                name: c.name,
                price: c.price,
                dpsDelta: c.dpsDelta,
                dpsDeltaPct: c.dpsDeltaPct,
                dpsPerDivine: c.dpsPerDivine,
                ehpDelta: c.ehpDelta,
                ehpDeltaPct: c.ehpDeltaPct,
                ehpPerDivine: c.ehpPerDivine,
                lowestMaxHitDelta: c.lowestMaxHitDelta,
                breaksConstraints: c.breaksConstraints,
                constraintWarnings: c.constraintWarnings.map((w) => w.message[view]),
                explanation: c.explanation[view],
                listingUrl: c.listingUrl,
                upgradedCode: c.upgradedCode,
              })),
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('POE2 Intelligence MCP server failed:', err);
  process.exit(1);
});
