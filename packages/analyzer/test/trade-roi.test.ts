import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { decodePobBuild, decodePobCode } from '@poe2-intel/core';
import { NodeWasmEngine } from '@poe2-intel/engine/node';
import {
  buildTradeSearchPlan,
  evaluateTradeCandidates,
  normalizePastedItemTextToPob,
  normalizePriceToDivines,
  parsePastedTradeItem,
  tradeItemToPobText,
  type CurrencyRates,
  type TradeCandidateInput,
} from '../src/trade-roi.js';

const RUNTIME_DIR = resolve(import.meta.dirname, '../../../apps/web/public/pob-calc');
const FIXTURES_DIR = resolve(import.meta.dirname, '../../../fixtures/public');

const MOCK_LIVE_RATES: CurrencyRates = {
  league: 'Dawn of the Hunt',
  fetchedAt: '2026-12-02T17:00:00.000Z',
  source: 'poe2scout.com (captured test fixture)',
  divineInExalts: 120,
  divineInChaos: 60,
  exaltedInChaos: 0.5,
};

let engine: NodeWasmEngine;

beforeAll(async () => {
  engine = new NodeWasmEngine({ runtimeDir: RUNTIME_DIR, quiet: true });
  await engine.init();
}, 60_000);


describe('Trade ROI Unit & PoB2 WASM Integration Suite', () => {
  it('normalizes Divine, Exalted, and Chaos prices strictly from live CurrencyRates', () => {
    const divPrice = normalizePriceToDivines({ amount: 2.5, currency: 'divine' }, MOCK_LIVE_RATES);
    expect(divPrice.divines).toBe(2.5);
    expect(divPrice.originalLabel).toBe('2.5 div');

    const exPrice = normalizePriceToDivines({ amount: 60, currency: 'exalted' }, MOCK_LIVE_RATES);
    expect(exPrice.divines).toBe(0.5);
    expect(exPrice.originalLabel).toBe('60 ex');
    expect(exPrice.normalizedLabel).toBe('0.500 div');

    const chaosPrice = normalizePriceToDivines({ amount: 30, currency: 'chaos' }, MOCK_LIVE_RATES);
    expect(chaosPrice.divines).toBe(0.5);

    expect(() =>
      normalizePriceToDivines({ amount: 10, currency: 'alch' }, MOCK_LIVE_RATES)
    ).toThrow(/Unsupported currency/i);
  });

  it('converts in-game Ctrl+C item text and structured Trade API payloads into PoB2 item text', () => {
    const pasted = `Item Class: Rings
Rarity: Rare
Vortex Coil
Amethyst Ring
--------
Requirements:
Level: 60
--------
Item Level: 83
--------
+11% to Chaos Resistance (implicit)
--------
Adds 24 to 38 Physical Damage to Attacks (fractured)
Adds 18 to 32 Cold Damage to Attacks
+35% to Fire Resistance
+28 to Intelligence`;

    const pobText = normalizePastedItemTextToPob(pasted);
    expect(pobText).toContain('Rarity: RARE');
    expect(pobText).toContain('Vortex Coil');
    expect(pobText).toContain('Amethyst Ring');
    expect(pobText).toContain('Implicits: 1');
    expect(pobText).toContain('+11% to Chaos Resistance');
    expect(pobText).toContain('{fractured}Adds 24 to 38 Physical Damage to Attacks');

    const parsed = parsePastedTradeItem(pasted, { amount: 60, currency: 'exalted' }, 'pasted-1');
    expect(parsed.name).toBe('Vortex Coil');
    expect(parsed.baseType).toBe('Amethyst Ring');

    const fromApi = tradeItemToPobText({
      id: 'api-1',
      name: 'Storm Loop',
      baseType: 'Breach Ring',
      rarity: 'RARE',
      itemLevel: 82,
      price: { amount: 2, currency: 'divine' },
      implicitMods: ['+10% to Chaos Resistance'],
      explicitMods: ['Adds 20 to 35 Lightning Damage to Attacks', '+30% to Cold Resistance'],
    });
    expect(fromApi).toContain('Rarity: RARE');
    expect(fromApi).toContain('Implicits: 1');
    expect(fromApi).toContain('Adds 20 to 35 Lightning Damage to Attacks');
  });

  it('evaluates real PoB2 WASM slot swaps, ranks by DPS/Divine, flags broken resists, and round-trip verifies winner code', async () => {
    const code = readFileSync(resolve(FIXTURES_DIR, 'monk-configured.code.txt'), 'utf8');
    const decoded = await decodePobBuild(code);
    const baseCalc = await engine.calc(decoded.xml, { autoConfig: false, export: false });

    // Verify auto-generated bottleneck search plan
    const plan = buildTradeSearchPlan(decoded.model, baseCalc, {
      slot: 'Ring 1',
      goal: 'dps-per-divine',
      maxBudgetAmount: 5,
      maxBudgetCurrency: 'divine',
      rates: MOCK_LIVE_RATES,
    });
    expect(plan.tradeCategory).toBe('accessory.ring');
    expect(plan.query.query.filters.trade_filters.filters.price.max).toBe(5);

    const candidates: TradeCandidateInput[] = [
      // Candidate A: Strong budget upgrade (60 Exalts = 0.5 Divine) keeping resists & Int intact
      {
        id: 'cand-budget-roi-winner',
        name: 'Vortex Coil',
        baseType: 'Amethyst Ring',
        rarity: 'RARE',
        itemLevel: 83,
        price: { amount: 60, currency: 'exalted' },
        whisper: '@SellerA Hi, I would like to buy your Vortex Coil listed for 60 exalted',
        listingUrl: 'https://www.pathofexile.com/trade2/search/poe2/Dawn%20of%20the%20Hunt/mockA',
        implicitMods: ['+12% to Chaos Resistance'],
        explicitMods: [
          'Adds 28 to 44 Physical Damage to Attacks',
          'Adds 24 to 42 Cold damage to Attacks',
          'Adds 10 to 62 Lightning Damage to Attacks',
          '38% increased Lightning Damage',
          '+26 to Intelligence',
          '+18% to all Elemental Resistances',
        ],
      },
      // Candidate B: Slightly stronger raw DPS, but 8 Divines (16x cost -> lower DPS/Divine)
      {
        id: 'cand-expensive-luxury',
        name: 'Mirrorband Apex',
        baseType: 'Amethyst Ring',
        rarity: 'RARE',
        itemLevel: 84,
        price: { amount: 8, currency: 'divine' },
        listingUrl: 'https://www.pathofexile.com/trade2/search/poe2/Dawn%20of%20the%20Hunt/mockB',
        implicitMods: ['+13% to Chaos Resistance'],
        explicitMods: [
          'Adds 32 to 48 Physical Damage to Attacks',
          'Adds 28 to 46 Cold damage to Attacks',
          'Adds 12 to 68 Lightning Damage to Attacks',
          '42% increased Lightning Damage',
          '+30 to Intelligence',
          '+18% to all Elemental Resistances',
        ],
      },
      // Candidate C: Cheap glass-cannon ring that drops ALL elemental resistances -> breaks resist cap
      {
        id: 'cand-resist-breaker',
        name: 'Reckless Band',
        baseType: 'Iron Ring',
        rarity: 'RARE',
        itemLevel: 80,
        price: { amount: 48, currency: 'exalted' },
        implicitMods: ['Adds 1 to 4 Physical Damage to Attacks'],
        explicitMods: [
          'Adds 35 to 55 Physical Damage to Attacks',
          'Adds 30 to 50 Lightning Damage to Attacks',
          '-30% to Fire Resistance',
          '-30% to Cold Resistance',
          '-30% to Lightning Resistance',
        ],
      },
    ];

    const res = await evaluateTradeCandidates(engine, decoded.xml, decoded.model, baseCalc, candidates, {
      slot: 'Ring 1',
      goal: 'dps-per-divine',
      rates: MOCK_LIVE_RATES,
      autoConfig: false,
      verifyWinnerRoundTrip: true,
    });

    expect(res.evaluatedCount).toBe(3);
    expect(res.winner).not.toBeNull();
    // Budget ROI winner beats 8-div luxury on DPS/Divine and beats resist-breaker on constraints
    expect(res.winner!.id).toBe('cand-budget-roi-winner');
    expect(res.winner!.dpsDelta).toBeGreaterThan(0);
    expect(res.winner!.dpsPerDivine).toBeGreaterThan(0);
    expect(res.winner!.breaksConstraints).toBe(false);
    expect(res.winner!.roundTripVerified).toBe(true);
    expect(res.winner!.explanation.beginner).toContain('Vortex Coil');
    expect(res.winner!.explanation.pro).toContain('DPS/div');

    // Expensive luxury ring ranks #2 (higher raw DPS than winner, lower DPS/Divine)
    const luxury = res.candidates.find((c) => c.id === 'cand-expensive-luxury')!;
    expect(luxury.rank).toBe(2);
    expect(luxury.dpsDelta).toBeGreaterThan(res.winner!.dpsDelta);
    expect(luxury.dpsPerDivine).toBeLessThan(res.winner!.dpsPerDivine);

    // Resist-breaking ring is flagged and ranked last
    const breaker = res.candidates.find((c) => c.id === 'cand-resist-breaker')!;
    expect(breaker.breaksConstraints).toBe(true);
    expect(breaker.constraintWarnings.some((w) => w.kind === 'resist')).toBe(true);
    expect(breaker.rank).toBe(3);

    // Independent round-trip decode check on the winner's upgraded PoB2 share code
    const roundTripDecoded = await decodePobCode(res.winner!.upgradedCode);
    expect(roundTripDecoded.xml).toContain('Vortex Coil');
    expect(roundTripDecoded.xml).toContain('<PathOfBuilding2');
  }, 60_000);
});
