import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { decodePobBuild, editTreeNodesXml } from '@poe2-intel/core';
import { NodeWasmEngine } from '@poe2-intel/engine/node';
import { findReachablePassives, rankNextPassiveNodes } from '../src/index.js';

const RUNTIME_DIR = resolve(import.meta.dirname, '../../../apps/web/public/pob-calc');
const DATA_DIR = resolve(RUNTIME_DIR, 'data');
const FIXTURES = resolve(import.meta.dirname, '../../../fixtures/public');

describe('@poe2-intel/analyzer passive tree mutation & next-point optimizer', () => {
  const engine = new NodeWasmEngine({ runtimeDir: RUNTIME_DIR });
  let treeData: any;

  beforeAll(async () => {
    await engine.init();
    treeData = JSON.parse(readFileSync(resolve(DATA_DIR, 'passive-tree.json'), 'utf8'));
  }, 60_000);

  it('mutates <Spec nodes="..."> losslessly and ranks reachable next-point upgrades in real PoB2 WASM', async () => {
    const code = readFileSync(resolve(FIXTURES, 'monk-configured.code.txt'), 'utf8');
    const decoded = await decodePobBuild(code);
    const baseCalc = await engine.calc(decoded.xml, { autoConfig: false, export: false });

    const reachable = findReachablePassives(decoded.model.tree.nodes, treeData, { maxSteps: 2, maxCandidates: 10 });
    expect(reachable.length).toBeGreaterThan(0);

    // Verify lossless XML splice adds the node id
    const mutated = editTreeNodesXml(decoded.xml, { allocate: [reachable[0].nodeId] });
    expect(mutated).toContain(String(reachable[0].nodeId));

    const opt = await rankNextPassiveNodes(engine, decoded.xml, decoded.model, baseCalc, treeData, {
      metric: 'balanced',
      maxSteps: 2,
      maxTrials: 5,
    });
    expect(opt.evaluatedCount).toBeGreaterThan(0);
    expect(opt.candidates.length).toBeGreaterThan(0);
    expect(opt.candidates[0].upgradedCode.length).toBeGreaterThan(100);
    expect(opt.candidates[0].reason.beginner.length).toBeGreaterThan(10);
  }, 90_000);
});
