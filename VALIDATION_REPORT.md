# Validation Report (v0.2.0 — 2026-12-02)

All checks below were executed directly against the `POE2-Intelligence` monorepo using real PoB2 v0.23.1 WebAssembly execution (`disco-pob-calc` v0.23.1-1, commit `7d6f530cbdab20389ff8bc6ba97a37ac27f74e41`).

## 1. Live Cloudflare Pages Deployment Check (`https://poe2-intelligence.pages.dev/`)
- Verified `HTTP/2 200` on `/`, `/pob-calc/engine.wasm` (`application/wasm`), `/pob-calc/packs/core.4bd20a144d.pack.gz` (`max-age=31536000, immutable`), `/pob-calc/pob-calc.js`, `/pob-calc/pob-worker.js`, `/pob-calc/manifest.json`, `/pob-calc/data/{affixes,gems}.json`, and `/samples/monk-unconfigured.code.txt`.

## 2. Typecheck & Production Build (All 6 Workspaces)
- `npm run build` — **PASS** (`@poe2-intel/core`, `@poe2-intel/engine`, `@poe2-intel/analyzer`, `@poe2-intel/calc-worker`, `@poe2-intel/mcp`, `@poe2-intel/web`). Vite 5.4.21 built `apps/web/dist` in `2.88 s` (`index.html` 0.76 kB, CSS 22.47 kB / 4.60 kB gz, JS 293.78 kB / 89.38 kB gz).
- `npm run typecheck` — **PASS** (0 TypeScript errors across all 6 workspaces).

## 3. Automated Test & Real PoB2 Parity Suite (`npm test` — 13 / 13 PASS)
| Workspace | Test File | Result | Verified Behaviors |
|---|---|---|---|
| `@poe2-intel/core` | `test/codec.test.ts` | **4 / 4 PASS** | Decodes Monk & Blood Mage fixtures; lossless XML↔code round-trip; `.txt` extraction & error rejection; lossless `setConfig` XML edit |
| `@poe2-intel/engine` | `test/engine-parity.test.ts` | **2 / 2 PASS** | Matches PoB2 v0.23.1 desktop oracle across all 3 fixtures (`< 1e-4` rel tol); proves `enemyIsBoss` (`Uber` / `None`) controlled overrides |
| `@poe2-intel/analyzer` | `test/analyzer-e2e.test.ts` | **3 / 3 PASS** | Beginner & Pro reports + Boss Matrix + Markdown export; Uber Pinnacle Scenario Lab; round-trip verified Recommended PoB2 Code Generator |
| `@poe2-intel/analyzer` | `test/passive-optimizer.test.ts` | **1 / 1 PASS** | Lossless `<Spec nodes="...">` XML mutation (`editTreeNodesXml`) + real PoB2 WASM ranking of reachable PassiveTree-0.5 nodes with copyable upgraded PoB2 codes |
| `@poe2-intel/calc-worker` | `test/worker.test.ts` | **2 / 2 PASS** | Boots real HTTP worker, enforces Bearer auth (`401`), returns exact `420,111` TotalDPS on `monk-configured`, and proves `EngineRouter` automatic fallback to local WASM when remote is unreachable |
| `@poe2-intel/mcp` | `test/mcp-server.test.ts` | **1 / 1 PASS** | Spawns compiled stdio MCP binary, verifies all 7 registered tools, and executes `poe2_audit_build` over real JSON-RPC returning `420.1k` TotalDPS |
