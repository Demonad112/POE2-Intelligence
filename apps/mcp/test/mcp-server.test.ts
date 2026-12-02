import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const MCP_ENTRY = resolve(import.meta.dirname, '../dist/index.js');
const FIXTURES = resolve(import.meta.dirname, '../../../fixtures/public');

describe('@poe2-intel/mcp stdio server integration', () => {
  it('lists all 8 tools and executes poe2_audit_build over real stdio transport', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [MCP_ENTRY],
    });
    const client = new Client({ name: 'poe2-intel-test', version: '0.1.0' });
    await client.connect(transport);

    try {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name);
      expect(names).toContain('poe2_decode_build');
      expect(names).toContain('poe2_calculate_build');
      expect(names).toContain('poe2_audit_build');
      expect(names).toContain('poe2_run_scenario');
      expect(names).toContain('poe2_generate_recommended_code');
      expect(names).toContain('poe2_rank_next_passives');
      expect(names).toContain('poe2_export_with_tree');
      expect(names).toContain('poe2_evaluate_trade_candidates');

      const code = readFileSync(resolve(FIXTURES, 'monk-configured.code.txt'), 'utf8');
      const res: any = await client.callTool({
        name: 'poe2_audit_build',
        arguments: { codeOrXml: code, mode: 'pro', autoConfig: false },
      });
      const text = res.content?.[0]?.text ?? '';
      expect(text).toContain('POE2 Intelligence Report');
      expect(text).toContain('420.1k');
    } finally {
      await client.close();
    }
  }, 60_000);
});
