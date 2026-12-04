import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodePobBuild,
  decodePobCode,
  DecodeError,
  editBuildXml,
  encodePobXml,
  MAX_INFLATED_BYTES,
} from '../src/index.js';

const FIXTURES = resolve(import.meta.dirname, '../../../fixtures/public');
const DATA = resolve(import.meta.dirname, '../../../apps/web/public/pob-calc/data');

describe('@poe2-intel/core codec & lossless XML editing', () => {
  it('decodes monk-unconfigured, monk-configured, and bloodmage-comet fixtures', async () => {
    const affixTable = JSON.parse(readFileSync(resolve(DATA, 'affixes.json'), 'utf8'));
    const gemTable = JSON.parse(readFileSync(resolve(DATA, 'gems.json'), 'utf8'));

    for (const name of ['monk-unconfigured', 'monk-configured', 'bloodmage-comet']) {
      const code = readFileSync(resolve(FIXTURES, `${name}.code.txt`), 'utf8');
      const decoded = await decodePobBuild(code, { affixTable, gemTable });
      expect(decoded.xml).toContain('<PathOfBuilding2');
      expect(decoded.model.character.level).toBeGreaterThan(50);
      expect(decoded.model.skills.groups.length).toBeGreaterThan(0);
      expect(decoded.model.items.equipped.length).toBeGreaterThan(0);
      expect(decoded.treeVersions.length).toBeGreaterThan(0);
    }
  });

  it('round-trips XML -> PoB2 code -> XML losslessly', async () => {
    const code = readFileSync(resolve(FIXTURES, 'monk-configured.code.txt'), 'utf8');
    const { xml } = await decodePobCode(code);
    const reencoded = await encodePobXml(xml);
    const { xml: xml2 } = await decodePobCode(reencoded);
    expect(xml2).toBe(xml);
  });

  it('extracts PoB2 code from annotated .txt files and rejects malformed input', async () => {
    const code = readFileSync(resolve(FIXTURES, 'monk-unconfigured.code.txt'), 'utf8').trim();
    const wrapped = `# Exported from PoB2\n// Monk build\n${code}\n`;
    const { xml } = await decodePobCode(wrapped);
    expect(xml).toContain('<PathOfBuilding2');

    await expect(decodePobCode('')).rejects.toBeInstanceOf(DecodeError);
    await expect(decodePobCode('not-a-valid-pob-code!!!')).rejects.toBeInstanceOf(DecodeError);
  });

  it('applies lossless setConfig XML edits without corrupting the build', async () => {
    const code = readFileSync(resolve(FIXTURES, 'monk-unconfigured.code.txt'), 'utf8');
    const { xml } = await decodePobCode(code);
    const edited = editBuildXml(xml, [{ op: 'setConfig', name: 'enemyIsBoss', value: 'Uber' }]);
    expect(edited).toContain('enemyIsBoss');
    expect(edited).toContain('Uber');
    expect(edited).toContain('<PathOfBuilding2');
  });

  it('refuses share codes that inflate past the size cap (zip bomb)', async () => {
    const { deflateSync } = await import('node:zlib');
    const bomb = deflateSync(Buffer.alloc(MAX_INFLATED_BYTES + 1024 * 1024, 0x41));
    const code = bomb.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(code.length).toBeLessThan(2 * 1024 * 1024);
    await expect(decodePobCode(code)).rejects.toThrow(/exceeds/);
  });

  it('rejects truncated share codes', async () => {
    const code = readFileSync(resolve(FIXTURES, 'monk-configured.code.txt'), 'utf8').trim();
    const truncated = code.slice(0, Math.floor(code.length / 2));
    await expect(decodePobCode(truncated)).rejects.toBeInstanceOf(DecodeError);
  });
});
