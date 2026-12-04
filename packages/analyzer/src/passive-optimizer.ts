import {
  editTreeNodesXml,
  encodePobXml,
  type CalcResult,
  type DualText,
  type PobBuildModel,
} from '@poe2-intel/core';
import type { CalcEngineAdapter } from '@poe2-intel/engine';
import { formatCompact, formatSignedPct, num } from './format.js';

export interface PassiveTreeGraphData {
  kinds?: string[];
  edges: number[];
  nodes: Record<
    string,
    {
      n: string;
      k?: number;
      s?: string[];
      a?: string;
    }
  >;
}

export interface ReachablePassiveCandidate {
  nodeId: number;
  name: string;
  kind: string;
  stats: string[];
  pointCost: number;
  path: number[];
}

export interface RankedPassiveUpgrade extends ReachablePassiveCandidate {
  dpsFrom: number;
  dpsTo: number;
  dpsDeltaPct: number;
  dpsPctPerPoint: number;
  ehpFrom: number;
  ehpTo: number;
  ehpDeltaPct: number;
  ehpPctPerPoint: number;
  upgradedCode: string;
  reason: DualText;
}

export interface PassiveOptimizationResult {
  evaluatedCount: number;
  metric: 'dps' | 'ehp' | 'balanced';
  candidates: RankedPassiveUpgrade[];
}

export function findReachablePassives(
  allocatedNodes: number[],
  treeData: PassiveTreeGraphData,
  options: { maxSteps?: number; ascendancy?: string; maxCandidates?: number } = {}
): ReachablePassiveCandidate[] {
  const maxSteps = options.maxSteps ?? 2;
  const maxCandidates = options.maxCandidates ?? 24;
  const allocated = new Set(allocatedNodes);
  const kinds = treeData.kinds ?? ['small', 'notable', 'keystone', 'socket', 'classStart'];

  const adj = new Map<number, number[]>();
  const edges = treeData.edges ?? [];
  for (let i = 0; i + 1 < edges.length; i += 2) {
    const u = edges[i];
    const v = edges[i + 1];
    let lu = adj.get(u);
    if (!lu) {
      lu = [];
      adj.set(u, lu);
    }
    lu.push(v);
    let lv = adj.get(v);
    if (!lv) {
      lv = [];
      adj.set(v, lv);
    }
    lv.push(u);
  }

  // Multi-source BFS from all allocated nodes
  const dist = new Map<number, number>();
  const parent = new Map<number, number>();
  const queue: number[] = [];

  for (const id of allocated) {
    dist.set(id, 0);
    queue.push(id);
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const d = dist.get(cur) ?? 0;
    if (d >= maxSteps) continue;
    for (const next of adj.get(cur) ?? []) {
      if (dist.has(next)) continue;
      const meta = treeData.nodes[String(next)];
      if (!meta) continue;
      // Skip other ascendancies & class start nodes
      if (meta.a && options.ascendancy && meta.a.toLowerCase() !== options.ascendancy.toLowerCase()) continue;
      const kind = kinds[meta.k ?? 0] ?? 'small';
      if (kind === 'classStart' || kind === 'socket') continue;
      dist.set(next, d + 1);
      parent.set(next, cur);
      queue.push(next);
    }
  }

  const out: ReachablePassiveCandidate[] = [];
  for (const [nodeId, steps] of dist.entries()) {
    if (steps === 0 || allocated.has(nodeId)) continue;
    const meta = treeData.nodes[String(nodeId)];
    if (!meta || !meta.s || meta.s.length === 0) continue;
    const kind = kinds[meta.k ?? 0] ?? 'small';
    // Reconstruct path of unallocated nodes to allocate
    const path: number[] = [];
    let cur: number | undefined = nodeId;
    while (cur !== undefined && !allocated.has(cur)) {
      path.push(cur);
      cur = parent.get(cur);
    }
    path.reverse();
    out.push({
      nodeId,
      name: meta.n || `Node ${nodeId}`,
      kind,
      stats: meta.s,
      pointCost: path.length,
      path,
    });
  }

  // Prioritize notables & keystones, then 1-point small nodes
  const kindRank = (k: string) => (k === 'notable' ? 0 : k === 'keystone' ? 1 : 2);
  out.sort((a, b) => kindRank(a.kind) - kindRank(b.kind) || a.pointCost - b.pointCost);
  return out.slice(0, maxCandidates);
}

export async function rankNextPassiveNodes(
  engine: CalcEngineAdapter,
  baseXml: string,
  model: PobBuildModel,
  baseCalc: CalcResult,
  treeData: PassiveTreeGraphData,
  options: {
    metric?: 'dps' | 'ehp' | 'balanced';
    maxSteps?: number;
    maxTrials?: number;
    autoConfig?: boolean | 'apply';
  } = {}
): Promise<PassiveOptimizationResult> {
  const metric = options.metric ?? 'balanced';
  const maxTrials = options.maxTrials ?? 8;
  const candidates = findReachablePassives(model.tree.nodes, treeData, {
    maxSteps: options.maxSteps ?? 2,
    ascendancy: model.character.ascendName !== 'None' ? model.character.ascendName : undefined,
    maxCandidates: maxTrials,
  });

  const dpsFrom = num(baseCalc.snapshot.stats, 'TotalDPS', 0);
  const ehpFrom = num(baseCalc.snapshot.stats, 'TotalEHP', 0);
  const ranked: RankedPassiveUpgrade[] = [];

  for (const cand of candidates) {
    try {
      const mutatedXml = editTreeNodesXml(baseXml, { allocate: cand.path });
      const trial = await engine.calc(mutatedXml, {
        autoConfig: options.autoConfig ?? (baseCalc.autoConfig ? 'apply' : false),
        export: false,
        heavy: true,
      });
      const dpsTo = num(trial.snapshot.stats, 'TotalDPS', 0);
      const ehpTo = num(trial.snapshot.stats, 'TotalEHP', 0);
      const dpsDeltaPct = dpsFrom > 0 ? ((dpsTo - dpsFrom) / dpsFrom) * 100 : 0;
      const ehpDeltaPct = ehpFrom > 0 ? ((ehpTo - ehpFrom) / ehpFrom) * 100 : 0;
      const dpsPctPerPoint = dpsDeltaPct / cand.pointCost;
      const ehpPctPerPoint = ehpDeltaPct / cand.pointCost;

      if (dpsDeltaPct <= 0.05 && ehpDeltaPct <= 0.05) continue;

      const upgradedCode = await encodePobXml(mutatedXml);
      ranked.push({
        ...cand,
        dpsFrom,
        dpsTo,
        dpsDeltaPct: Number(dpsDeltaPct.toFixed(2)),
        dpsPctPerPoint: Number(dpsPctPerPoint.toFixed(2)),
        ehpFrom,
        ehpTo,
        ehpDeltaPct: Number(ehpDeltaPct.toFixed(2)),
        ehpPctPerPoint: Number(ehpPctPerPoint.toFixed(2)),
        upgradedCode,
        reason: {
          beginner: `${cand.name} takes ${cand.pointCost} passive point(s) and gives ${formatSignedPct(dpsDeltaPct)} DPS and ${formatSignedPct(ehpDeltaPct)} survivability (${cand.stats.slice(0, 2).join('; ')}).`,
          pro: `[${cand.kind.toUpperCase()} #${cand.nodeId}, ${cand.pointCost}pt] TotalDPS ${formatCompact(dpsFrom)} -> ${formatCompact(dpsTo)} (${formatSignedPct(dpsPctPerPoint)}/pt) | TotalEHP ${formatCompact(ehpFrom)} -> ${formatCompact(ehpTo)} (${formatSignedPct(ehpPctPerPoint)}/pt).`,
        },
      });
    } catch {
      // Skip nodes rejected by PoB2
    }
  }

  const score = (r: RankedPassiveUpgrade) =>
    metric === 'dps'
      ? r.dpsPctPerPoint
      : metric === 'ehp'
        ? r.ehpPctPerPoint
        : r.dpsPctPerPoint + r.ehpPctPerPoint;

  ranked.sort((a, b) => score(b) - score(a));

  return {
    evaluatedCount: candidates.length,
    metric,
    candidates: ranked,
  };
}
