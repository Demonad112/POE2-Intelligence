import { buildModelOf, summarize } from './disco/build-model.mjs';
import { annotateModel } from './disco/affix-tiers.mjs';
import { editBuild, EditError } from './disco/build-edit.mjs';
import { findGems, resolveGem } from './disco/gem-data.mjs';
import type {
  BuildEditOp,
  DecodedBuild,
  EquippedItem,
  GemEntry,
  ItemModLine,
  PobBuildModel,
  SkillGroup,
} from './types.js';

export { EditError, findGems, resolveGem };

export class DecodeError extends Error {
  readonly kind = 'decode' as const;
}

function base64ToBytes(b64: string): Uint8Array {
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(padded, 'base64'));
  }
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** Hard cap on inflated share-code size. Real PoB2 builds are well under 2 MB of XML. */
export const MAX_INFLATED_BYTES = 10 * 1024 * 1024;

async function inflateZlib(bytes: Uint8Array, maxBytes = MAX_INFLATED_BYTES): Promise<string> {
  if (typeof DecompressionStream === 'undefined') {
    throw new DecodeError('No zlib decompression implementation available in this runtime.');
  }
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new DecodeError(`Decompressed PoB2 code exceeds ${maxBytes} bytes; refusing to inflate.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(out);
}

async function deflateZlib(text: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  if (typeof CompressionStream !== 'undefined') {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  throw new DecodeError('No zlib compression implementation available in this runtime.');
}

/**
 * Extract a PoB2 code or XML payload from pasted text or uploaded .txt/.xml files.
 * Strips surrounding whitespace and common markdown/note wrappers.
 */
export function extractPobPayload(rawInput: string): string {
  if (typeof rawInput !== 'string' || !rawInput.trim()) {
    throw new DecodeError('Input is empty. Paste a PoB2 share code or upload a .txt/.xml export.');
  }
  const trimmed = rawInput.trim();
  const xmlIdx = trimmed.indexOf('<PathOfBuilding2');
  if (xmlIdx !== -1) {
    const xmlDeclIdx = trimmed.indexOf('<?xml');
    return xmlDeclIdx !== -1 && xmlDeclIdx < xmlIdx ? trimmed.slice(xmlDeclIdx) : trimmed.slice(xmlIdx);
  }
  // Handle files with comments/labels before the code: pick the longest base64url token (>= 40 chars)
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('//'));
  const joined = lines.join('');
  if (/^[A-Za-z0-9_\-+/=]+$/.test(joined)) {
    return joined;
  }
  const match = trimmed.match(/[A-Za-z0-9_\-+/]{64,}={0,2}/);
  if (match) return match[0];
  return trimmed;
}

export async function decodePobCode(input: string): Promise<{ xml: string; inputFormat: 'code' | 'xml' }> {
  const payload = extractPobPayload(input);
  if (payload.startsWith('<')) {
    if (!payload.includes('<PathOfBuilding2')) {
      throw new DecodeError('XML document is not a Path of Building 2 build (<PathOfBuilding2> root missing).');
    }
    return { xml: payload, inputFormat: 'xml' };
  }
  const compact = payload.replace(/^\?+|\?+$/g, '').replace(/[\r\n\t ]+/g, '');
  if (!/^[A-Za-z0-9_\-+/]+={0,2}$/.test(compact)) {
    throw new DecodeError('Input is not a valid base64url PoB2 share code.');
  }
  let xml: string;
  try {
    xml = await inflateZlib(base64ToBytes(compact.replace(/-/g, '+').replace(/_/g, '/')));
  } catch (err) {
    if (err instanceof DecodeError) throw err;
    throw new DecodeError('Could not decompress PoB2 code. It may be truncated, corrupted, or not a PoB2 export.');
  }
  if (!xml.includes('<PathOfBuilding2')) {
    throw new DecodeError('Decoded payload is not a Path of Building 2 build.');
  }
  return { xml, inputFormat: 'code' };
}

export async function encodePobXml(xml: string): Promise<string> {
  if (typeof xml !== 'string' || !xml.includes('<PathOfBuilding2')) {
    throw new DecodeError('Cannot encode: XML is not a valid PathOfBuilding2 document.');
  }
  const deflated = await deflateZlib(xml);
  return bytesToBase64(deflated).replace(/\+/g, '-').replace(/\//g, '_');
}

export function treeVersionsOf(xml: string): string[] {
  const out = new Set<string>();
  for (const m of xml.matchAll(/<Spec\b[^>]*\btreeVersion="([0-9_]+)"/g)) {
    out.add(m[1]);
  }
  return [...out];
}

function normalizeModLine(m: any): ItemModLine {
  if (typeof m === 'string') return { text: m };
  return {
    text: String(m.text ?? ''),
    implicit: Boolean(m.implicit),
    crafted: Boolean(m.crafted),
    enchant: Boolean(m.enchant),
    fractured: Boolean(m.fractured),
    tier: typeof m.tier === 'number' ? m.tier : (typeof m.tierNum === 'number' ? m.tierNum : null),
    tierLabel: m.tierLabel ?? (typeof m.tier === 'number' ? `T${m.tier}` : null),
    maxTier: typeof m.maxTier === 'number' ? m.maxTier : null,
    rollPct: typeof m.rollPct === 'number' ? m.rollPct : null,
    affixName: m.affixName ?? m.name ?? null,
    affixType: m.affixType ?? m.type ?? null,
  };
}

function normalizeModel(rawModel: Record<string, any>): PobBuildModel {
  const ch = rawModel.character ?? rawModel.build ?? {};
  const rawGroups: any[] = rawModel.skills?.groups ?? [];
  const groups: SkillGroup[] = rawGroups.map((g, idx) => {
    const combinedGems: any[] = Array.isArray(g.gems)
      ? g.gems
      : [...(g.active ?? []), ...(g.supports ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return {
      index: typeof g.index === 'number' ? g.index : idx,
      slot: g.slot ?? undefined,
      label: g.label ?? undefined,
      enabled: g.enabled !== false,
      includeInFullDPS: Boolean(g.includeInFullDPS),
      mainActiveSkill: typeof g.mainActiveSkill === 'number' ? g.mainActiveSkill : 1,
      gems: combinedGems.map(
        (gem: any): GemEntry => ({
          name: String(gem.name ?? gem.nameSpec ?? 'Unknown Gem'),
          level: Number(gem.level ?? 1),
          quality: Number(gem.quality ?? 0),
          enabled: gem.enabled !== false,
          gemId: gem.gemId ?? undefined,
          skillId: gem.skillId ?? undefined,
          variantId: gem.variantId ?? undefined,
          isSupport: Boolean(gem.support ?? gem.isSupport ?? String(gem.gemId ?? '').includes('Support')),
          count: typeof gem.count === 'number' ? gem.count : undefined,
        })
      ),
    };
  });

  const byIdObj: Record<string, any> = rawModel.items?.byId ?? {};
  const rawItemsById = new Map<number, any>();
  for (const [k, v] of Object.entries(byIdObj)) {
    if (v) rawItemsById.set(Number(v.id ?? k), v);
  }

  const mapItem = (it: any, slot: string): EquippedItem => {
    const mods = (it.mods ?? []).map(normalizeModLine);
    const implicits = mods.filter((m: ItemModLine) => m.implicit);
    const explicits = mods.filter((m: ItemModLine) => !m.implicit);
    const ilvl = it.itemLevel ?? (it.headers?.['Item Level'] ? Number(it.headers['Item Level']) : undefined);
    const qual = it.quality ?? (it.headers?.Quality ? Number(String(it.headers.Quality).replace(/[^0-9]/g, '')) : undefined);
    return {
      id: Number(it.id ?? 0),
      slot,
      name: String(it.name ?? it.base ?? 'Unnamed Item'),
      base: String(it.base ?? it.baseName ?? ''),
      rarity: String(it.rarity ?? 'NORMAL').toUpperCase(),
      itemLevel: typeof ilvl === 'number' && Number.isFinite(ilvl) ? ilvl : undefined,
      quality: typeof qual === 'number' && Number.isFinite(qual) ? qual : undefined,
      rawText: String(it.raw ?? it.text ?? ''),
      implicits,
      explicits,
      mods,
    };
  };

  const equipped: EquippedItem[] = [];
  const slotByItemId = new Map<number, string>();
  const rawSlots: Record<string, any> = rawModel.items?.slots ?? {};
  for (const [slot, entry] of Object.entries(rawSlots)) {
    if (!entry) continue;
    const itemId = Number(entry.itemId ?? entry.item?.id ?? 0);
    const item = entry.item ?? rawItemsById.get(itemId);
    if (item && entry.active !== false) {
      equipped.push(mapItem(item, slot));
      if (itemId > 0) slotByItemId.set(itemId, slot);
    }
  }

  const allItems: EquippedItem[] = [...rawItemsById.values()].map((it) =>
    mapItem(it, slotByItemId.get(Number(it.id ?? 0)) ?? 'Unequipped')
  );

  const nodeIds: number[] = Array.isArray(rawModel.tree?.nodeIds)
    ? rawModel.tree.nodeIds.map(Number).filter(Number.isFinite)
    : [];
  const treeVersion = String(rawModel.tree?.treeVersion ?? ch.treeVersion ?? '0_5');
  const specs = [{ title: 'Active Tree', treeVersion, nodes: nodeIds }];

  const exportedStats: Record<string, number> = {};
  const playerStats = rawModel.stats?.player ?? rawModel.build?.playerStats ?? {};
  for (const [k, v] of Object.entries(playerStats)) {
    const n = Number(v);
    if (Number.isFinite(n)) exportedStats[k] = n;
  }

  const configInputs: Record<string, boolean | number | string> = {};
  const rawInputs = rawModel.config?.inputs ?? rawModel.config?.values ?? {};
  for (const [k, v] of Object.entries(rawInputs)) {
    if (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') {
      configInputs[k] = v;
    }
  }

  return {
    character: {
      className: String(ch.class ?? ch.className ?? 'Unknown'),
      ascendName: String(ch.ascendancy ?? ch.ascendClassName ?? ch.ascendName ?? 'None'),
      level: Number(ch.level ?? 1),
      bandit: ch.bandit ?? undefined,
      mainSocketGroup: Number(ch.mainSocketGroup ?? 1),
      viewMode: ch.viewMode ?? undefined,
    },
    skills: {
      mainSocketGroup: Number(ch.mainSocketGroup ?? 1),
      groups,
    },
    items: {
      activeSetId: rawModel.items?.activeItemSet ?? undefined,
      equipped,
      all: allItems,
    },
    tree: {
      activeSpec: 1,
      treeVersion,
      nodeCount: Number(rawModel.tree?.pointsUsed ?? nodeIds.length),
      nodes: nodeIds,
      specs,
    },
    config: {
      activeSetId: rawModel.config?.configSet ?? undefined,
      inputs: configInputs,
    },
    exportedStats,
    notes: String(rawModel.notes ?? ''),
    raw: rawModel,
  };
}

export interface DecodeBuildOptions {
  affixTable?: Record<string, any> | null;
  gemTable?: Record<string, any> | null;
}

export async function decodePobBuild(input: string, options: DecodeBuildOptions = {}): Promise<DecodedBuild> {
  const { xml, inputFormat } = await decodePobCode(input);
  const code = inputFormat === 'code' ? extractPobPayload(input).replace(/[\r\n\t ]+/g, '') : await encodePobXml(xml);
  const table = options.affixTable ?? null;
  const gems = options.gemTable ?? null;
  const bases =
    table && table.bases
      ? Object.fromEntries(Object.entries(table.bases).map(([name, b]: [string, any]) => [name, b?.[2] ?? 0]))
      : undefined;
  const rawModel = annotateModel(buildModelOf(xml, { bases, gemTable: gems }), table);
  rawModel.summary = summarize(rawModel);
  const model = normalizeModel(rawModel);
  return {
    xml,
    code,
    inputFormat,
    treeVersions: treeVersionsOf(xml),
    model,
  };
}

export function editBuildXml(
  xml: string,
  edits: ReadonlyArray<BuildEditOp>,
  options?: { gemTable?: unknown }
): string {
  return editBuild(xml, edits, options);
}

export interface TreeEditRequest {
  allocate?: number[];
  deallocate?: number[];
}

/**
 * Lossless string-splice mutation of the active <Spec nodes="..."> attribute inside <Tree>.
 * Preserves all other XML attributes, sockets, masteries, and formatting byte-for-byte.
 */
export function editTreeNodesXml(xml: string, edit: TreeEditRequest): string {
  if (typeof xml !== 'string' || !xml.includes('<PathOfBuilding2')) {
    throw new EditError('Not a PathOfBuilding2 document.');
  }
  const treeMatch = xml.match(/<Tree\b[^>]*>[\s\S]*?<\/Tree>/);
  if (!treeMatch || treeMatch.index === undefined) {
    throw new EditError('Build XML does not contain a <Tree> block.');
  }
  const treeBlock = treeMatch[0];
  const activeSpecAttr = treeBlock.match(/<Tree\b[^>]*\bactiveSpec="(\d+)"/);
  const targetSpecIdx = Math.max(0, Number(activeSpecAttr?.[1] ?? 1) - 1);

  const specMatches = [...treeBlock.matchAll(/<Spec\b[^>]*\bnodes="([^"]*)"[^>]*>/g)];
  const chosen = specMatches[targetSpecIdx] ?? specMatches[0];
  if (!chosen || chosen.index === undefined) {
    throw new EditError('Active <Spec> with nodes="..." attribute not found.');
  }

  const currentNodes = chosen[1]
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  const nodeSet = new Set<number>(currentNodes);
  for (const id of edit.deallocate ?? []) nodeSet.delete(id);
  for (const id of edit.allocate ?? []) {
    if (Number.isFinite(id) && id > 0) nodeSet.add(id);
  }

  const nextNodesStr = [...nodeSet].join(',');
  const updatedSpecTag = chosen[0].replace(/\bnodes="[^"]*"/, `nodes="${nextNodesStr}"`);
  const absStart = treeMatch.index + chosen.index;
  const absEnd = absStart + chosen[0].length;
  return xml.slice(0, absStart) + updatedSpecTag + xml.slice(absEnd);
}

function escapeXmlText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
}

/**
 * Losslessly replace or equip a PoB2 item text in a target equipment slot (e.g. "Ring 1", "Weapon 1").
 * If the slot already references an existing <Item id="...">, delegates to editBuildXml's setItem
 * (dropping stale <ModRange> tags). If the slot is empty (itemId="0") or missing, allocates a new
 * <Item id="nextId"> and points the active <ItemSet>'s <Slot name="..."> at it.
 */
export function swapSlotItemXml(xml: string, slotName: string, itemText: string): string {
  if (typeof xml !== 'string' || !xml.includes('<PathOfBuilding2')) {
    throw new EditError('Not a PathOfBuilding2 document.');
  }
  const cleanText = itemText.replace(/\r/g, '').trim();
  if (!cleanText) {
    throw new EditError('Item text cannot be empty.');
  }

  const itemsMatch = xml.match(/<Items\b([^>]*)>([\s\S]*?)<\/Items>/);
  if (!itemsMatch || itemsMatch.index === undefined) {
    throw new EditError('Build XML does not contain an <Items> block.');
  }
  const itemsBlock = itemsMatch[0];
  const activeSetId = itemsMatch[1].match(/activeItemSet="([^"]+)"/)?.[1];

  const itemSetMatches = [...itemsBlock.matchAll(/<ItemSet\b([^>]*)>[\s\S]*?<\/ItemSet>/g)];
  const activeSetMatch =
    (activeSetId
      ? itemSetMatches.find((m) => m[1].match(/\bid="([^"]+)"/)?.[1] === activeSetId)
      : undefined) ?? itemSetMatches[0];

  const searchRegion = activeSetMatch ? activeSetMatch[0] : itemsBlock;
  const regionOffset = itemsMatch.index + (activeSetMatch?.index ?? 0);

  const slotRe = new RegExp(
    `<Slot\\b[^>]*\\bname="${escapeRegExp(slotName)}"[^>]*\\bitemId="(\\d+)"[^>]*\\/?>`
  );
  const slotMatch = searchRegion.match(slotRe);
  const existingItemId = slotMatch ? Number(slotMatch[1]) : 0;

  if (existingItemId > 0) {
    const itemExistsRe = new RegExp(`<Item\\b[^>]*\\bid="${existingItemId}"[^>]*>`);
    if (itemExistsRe.test(itemsBlock)) {
      return editBuildXml(xml, [{ op: 'setItem', itemId: existingItemId, text: cleanText, ranges: [] }]);
    }
  }

  let maxId = 0;
  for (const m of itemsBlock.matchAll(/<Item\b[^>]*\bid="(\d+)"/g)) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > maxId) maxId = n;
  }
  const nextId = maxId + 1;

  const newItemXml = `\t\t<Item id="${nextId}">\n${escapeXmlText(cleanText)}\n\t\t</Item>\n`;

  let nextXml = xml;
  if (slotMatch && slotMatch.index !== undefined) {
    const absSlotStart = regionOffset + slotMatch.index;
    const absSlotEnd = absSlotStart + slotMatch[0].length;
    const updatedSlot = slotMatch[0].replace(/\bitemId="\d+"/, `itemId="${nextId}"`);
    nextXml = nextXml.slice(0, absSlotStart) + updatedSlot + nextXml.slice(absSlotEnd);
  } else if (activeSetMatch && activeSetMatch.index !== undefined) {
    const closeSetIdx = regionOffset + activeSetMatch[0].lastIndexOf('</ItemSet>');
    const slotTag = `\t\t\t<Slot name="${escapeXmlText(slotName)}" itemPbURL="" itemId="${nextId}"/>\n`;
    nextXml = nextXml.slice(0, closeSetIdx) + slotTag + nextXml.slice(closeSetIdx);
  } else {
    const closeItemsIdx = itemsMatch.index + itemsBlock.lastIndexOf('</Items>');
    const slotTag = `\t\t\t<Slot name="${escapeXmlText(slotName)}" itemPbURL="" itemId="${nextId}"/>\n`;
    nextXml = nextXml.slice(0, closeItemsIdx) + slotTag + nextXml.slice(closeItemsIdx);
  }

  const firstItemSetIdx = nextXml.indexOf('<ItemSet', itemsMatch.index);
  const itemsCloseIdx = nextXml.indexOf('</Items>', itemsMatch.index);
  const insertAt = firstItemSetIdx !== -1 && firstItemSetIdx < itemsCloseIdx ? firstItemSetIdx : itemsCloseIdx;
  nextXml = nextXml.slice(0, insertAt) + newItemXml + nextXml.slice(insertAt);
  return nextXml;
}
