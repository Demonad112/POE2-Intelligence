#!/usr/bin/env node
/** Prints WASM linear memory and process RSS after each calc variant on a fresh engine (no memory cap). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NodeWasmEngine } from '@poe2-intel/engine/node';

const ROOT = resolve(import.meta.dirname, '../../..');
const seq = (process.argv[2] ?? 'monk-unconfigured:false,monk-unconfigured:apply').split(',');
const engine = new NodeWasmEngine({ runtimeDir: resolve(ROOT, 'apps/web/public/pob-calc') });
const mb = (n) => Math.round(n / 1048576);
const line = (label) =>
  console.log(JSON.stringify({ label, wasm: mb(engine.heapBytes()), rss: mb(process.memoryUsage().rss), heap: mb(process.memoryUsage().heapUsed) }));
await engine.init();
line('boot');
for (const step of seq) {
  const [name, ac] = step.split(':');
  const code = readFileSync(resolve(ROOT, `fixtures/public/${name}.code.txt`), 'utf8');
  const autoConfig = ac === 'apply' ? 'apply' : false;
  const t0 = performance.now();
  const r = await engine.calc(code, { autoConfig, export: false });
  line(`${step} ${Math.round(performance.now() - t0)}ms dps=${Math.round(r.snapshot.stats.TotalDPS)}`);
}
