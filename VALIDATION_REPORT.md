# Validation Report (v0.3.0 — 2026-12-02)

All checks below were executed directly against the `POE2-Intelligence` monorepo using real PoB2 v0.23.1 WebAssembly execution (`disco-pob-calc` v0.23.1-1, commit `7d6f530cbdab20389ff8bc6ba97a37ac27f74e41`).

## 1. Typecheck & Production Build (All 6 Workspaces + Cloudflare Pages Functions)
- `npx tsc --noEmit --strict --skipLibCheck --target ES2022 --module ESNext --lib ES2022,DOM apps/web/functions/api/trade/leagues.ts apps/web/functions/api/trade/search.ts` — **PASS** (0 TypeScript errors).
- `npm run build` — **PASS** (`@poe2-intel/core`, `@poe2-intel/engine`, `@poe2-intel/analyzer`, `@poe2-intel/calc-worker`, `@poe2-intel/mcp`, `@poe2-intel/web`). Vite 5.4.21 built `apps/web/dist` in `3.20 s` (`index.html` 0.76 kB, CSS 23.62 kB / 4.85 kB gz, JS 330.44 kB / 99.91 kB gz).
- `npm run typecheck` — **PASS** (0 TypeScript errors across all 6 workspaces).

## 2. Automated Test & Real PoB2 Parity Suite (`npm test` — 16 / 16 PASS)
| Workspace | Test File | Result | Verified Behaviors |
|---|---|---|---|
| `@poe2-intel/core` | `test/codec.test.ts` | **4 / 4 PASS** | Decodes Monk & Blood Mage fixtures; lossless XML↔code round-trip; `.txt` extraction & error rejection; lossless `setConfig` XML edit |
| `@poe2-intel/engine` | `test/engine-parity.test.ts` | **2 / 2 PASS** | Matches PoB2 v0.23.1 desktop oracle across all 3 fixtures (`< 1e-4` rel tol); proves `enemyIsBoss` (`Uber` / `None`) controlled overrides |
| `@poe2-intel/analyzer` | `test/analyzer-e2e.test.ts` | **3 / 3 PASS** | Beginner & Pro reports + Boss Matrix + Markdown export; Uber Pinnacle Scenario Lab; round-trip verified Recommended PoB2 Code Generator |
| `@poe2-intel/analyzer` | `test/passive-optimizer.test.ts` | **1 / 1 PASS** | Lossless `<Spec nodes="...">` XML mutation (`editTreeNodesXml`) + real PoB2 WASM ranking of reachable PassiveTree-0.5 nodes with copyable upgraded PoB2 codes |
| `@poe2-intel/analyzer` | `test/trade-roi.test.ts` | **3 / 3 PASS** | Strict live-rate currency normalization (Divine/Exalted/Chaos); PoE2 clipboard & Trade API item text conversion; real PoB2 WASM slot-swap evaluation (`swapSlotItemXml`), DPS-per-Divine ranking, resist-break constraint warnings, and round-trip verified winner PoB2 share code |
| `@poe2-intel/calc-worker` | `test/worker.test.ts` | **2 / 2 PASS** | Boots real HTTP worker, enforces Bearer auth (`401`), returns exact `420,111` TotalDPS on `monk-configured`, and proves `EngineRouter` automatic fallback to local WASM when remote is unreachable |
| `@poe2-intel/mcp` | `test/mcp-server.test.ts` | **1 / 1 PASS** | Spawns compiled stdio MCP binary, verifies all 8 registered tools (including `poe2_evaluate_trade_candidates`), and executes `poe2_audit_build` over real JSON-RPC returning `420.1k` TotalDPS |
