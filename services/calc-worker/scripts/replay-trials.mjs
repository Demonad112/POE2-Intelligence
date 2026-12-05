#!/usr/bin/env node
/**
 * Replays Passive-Optimizer-style heavy trials against a calc worker, the way the browser sends them:
 * one raw mutated XML per POST /v1/calc with { export:false, autoConfig, heavy:true }.
 *
 *   node services/calc-worker/scripts/replay-trials.mjs --url http://127.0.0.1:8787 --trials 120 \
 *     [--concurrency 1] [--client-timeout 60000] [--auto-config mixed|false|apply] [--docker <container>]
 *
 * Trials come from the public fixtures only (fixtures/public), mutated with findReachablePassives, so the
 * script never needs private builds. With --docker it samples `docker stats` memory per trial; the
 * server's own per-job numbers come from its `[mem]` log lines (MEM_LOG=1).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodePobBuild, editTreeNodesXml } from '@poe2-intel/core';
import { findReachablePassives } from '@poe2-intel/analyzer';

const ROOT = resolve(import.meta.dirname, '../../..');
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']);
    return acc;
  }, [])
);
const url = args.url ?? 'http://127.0.0.1:8787';
const total = Number(args.trials ?? 120);
const concurrency = Number(args.concurrency ?? 1);
const clientTimeout = Number(args['client-timeout'] ?? 60_000);
const autoMode = args['auto-config'] ?? 'mixed';
const container = args.docker;

const treeData = JSON.parse(readFileSync(resolve(ROOT, 'apps/web/public/pob-calc/data/passive-tree.json'), 'utf8'));
const trials = [];
for (const name of ['monk-unconfigured', 'monk-configured', 'bloodmage-comet']) {
  const { xml, model } = await decodePobBuild(readFileSync(resolve(ROOT, `fixtures/public/${name}.code.txt`), 'utf8'));
  const cands = findReachablePassives(model.tree.nodes, treeData, { maxSteps: 2, maxCandidates: 40 });
  for (const c of cands) trials.push({ name, node: c.nodeId, xml: editTreeNodesXml(xml, { allocate: c.path }) });
}
console.error(`generated ${trials.length} distinct trials; replaying ${total} with concurrency ${concurrency}`);

function dockerMem() {
  if (!container) return null;
  try {
    return execFileSync('docker', ['stats', '--no-stream', '--format', '{{.MemUsage}}', container], { encoding: 'utf8' }).trim();
  } catch {
    return 'gone';
  }
}

const counts = {};
let next = 0;
let peakNote = '';
async function one(i) {
  const t = trials[i % trials.length];
  const autoConfig = autoMode === 'mixed' ? (i % 2 ? 'apply' : false) : autoMode === 'apply' ? 'apply' : false;
  const t0 = performance.now();
  let status;
  let code = '';
  try {
    const res = await fetch(`${url}/v1/calc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ codeOrXml: t.xml, opts: { export: false, autoConfig, heavy: true } }),
      signal: AbortSignal.timeout(clientTimeout),
    });
    status = res.status;
    const body = await res.json().catch(() => ({}));
    code = body.code ?? (status === 200 ? `dps=${Math.round(body.snapshot?.stats?.TotalDPS ?? 0)}` : '');
  } catch (e) {
    status = e?.name === 'TimeoutError' ? 'client-timeout' : 'net-error';
    code = e?.cause?.code ?? e?.message ?? '';
  }
  counts[status] = (counts[status] ?? 0) + 1;
  const mem = dockerMem();
  if (mem) peakNote = mem;
  console.log(
    JSON.stringify({ i, build: t.name, node: t.node, autoConfig, status, code, s: +((performance.now() - t0) / 1000).toFixed(1), mem })
  );
}

async function lane() {
  while (next < total) await one(next++);
}
await Promise.all(Array.from({ length: concurrency }, lane));
console.error(`done: ${JSON.stringify(counts)}; last docker mem ${peakNote}`);
