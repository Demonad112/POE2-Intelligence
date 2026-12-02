# System Architecture

## High-Level Pipeline

```text
[PoB2 Share Code / .txt / .xml / Sample Fixture]
                     │
                     ▼
        @poe2-intel/core (Decode, Validate, Typed Model, Lossless XML Edit & Slot Swap, Encode)
                     │
                     ▼
        @poe2-intel/engine (CalcEngineAdapter -> BrowserWasmEngine | NodeWasmEngine | RemoteNativeEngine | EngineRouter)
                     │   └─ Pinned disco-pob-calc v0.23.1-1 (PoB2 7d6f530, Lua 5.2 WASM)
                     ▼
        @poe2-intel/analyzer
          ├── Dual-Mode Report Builder (Beginner ↔ Pro explanations)
          ├── Build Auditor (Resists/OverCap, Max Hit, EHP, Sustain, Config, Affix Tiers)
          ├── Boss Readiness Matrix (T15 / Pinnacle / Uber thresholds + live enemyIsBoss)
          ├── Passive Tree Optimizer (BFS over PassiveTree-0.5 + lossless editTreeNodesXml)
          ├── Scenario Engine (Boss presets, Enemy level, Config overrides, Gem & Mod what-ifs)
          ├── Recommended PoB2 Code Generator (Live trials -> editBuild -> encodePobCode -> round-trip verify)
          └── Trade & DPS-per-Divine Upgrade ROI Engine (Bottleneck queries -> swapSlotItemXml -> PoB2 WASM -> ROI rank + constraint checks)
                     │
                     ▼
        apps/web (Vite + React 19 + TypeScript + Tailwind CSS v4 -> Cloudflare Pages + Functions + KV)
          ├── Cloudflare Pages Functions: /api/ninja, /api/trade/leagues, /api/trade/search (TRADE_CACHE KV)
          └── Local-first IndexedDB/localStorage Library, Notes, Side-by-Side Diff, Trade ROI Tab, MD/JSON Export
        apps/mcp (@poe2-intel/mcp — 8-Tool Stdio MCP Server for AI Advisors)
        services/calc-worker (@poe2-intel/calc-worker — Optional Remote Render Calc Worker)
```

## Package Contracts

### 1. `@poe2-intel/core`
- `decodePobBuild(input)` / `decodePobCode(input)`: Accepts PoB2 share codes, raw `<PathOfBuilding2>` XML, or `.txt` file content; validates structure and returns `{ xml, code, inputFormat, treeVersions, model }`.
- `encodePobXml(xml)`: Deflates and base64url-encodes XML into a standard PoB2 import code.
- `editBuildXml(xml, edits, options)`: Lossless string-splice XML mutations (`setConfig`, `setMod`, `addMod`, `removeMod`, `setItem`, `addGem`, `removeGem`, `setGem`, `setGroup`).
- `swapSlotItemXml(xml, slotName, itemText)`: Losslessly replaces an equipped slot's item via `setItem` (clearing stale `<ModRange>` tags) or allocates a new `<Item>` + `<Slot>` entry for empty slots.
- `editTreeNodesXml(xml, edit)`: Lossless `<Spec nodes="...">` mutation for passive tree upgrades.
- Provenance model: Every metric and recommendation carries `source: 'exported' | 'live' | 'auto-configured' | 'scenario' | 'recommended' | 'unsupported'`.

### 2. `@poe2-intel/engine`
- `CalcEngineAdapter` interface: `init`, `calc`, `setConfig`, `setFullDps`, `measure`, `getStatus`.
- `NodeWasmEngine`: Boots `apps/web/public/pob-calc/` in Node.js via MEMFS for Vitest parity/integration tests, Render calc-worker, and MCP server consumption.
- `BrowserWasmEngine`: Wraps same-origin `/pob-calc/pob-calc.js` Web Worker with download/unpack progress reporting and fatal-error auto-recovery.
- `RemoteNativeEngine` & `EngineRouter`: Optional remote Render worker with automatic fallback to local Browser WASM.

### 3. `@poe2-intel/analyzer`
- `analyzeBuild(model, calcResult, options)`: Produces `BuildIntelligenceReport` with normalized DPS/Defense summaries, Beginner & Pro `AuditFinding[]`, `BossReadinessMatrix`, `SkillGroupReport[]`, `EquipmentAudit[]`, and `ConfigAudit`.
- `runScenario(engine, baseXml, baseCalc, scenarioRequest)`: Controlled config, boss preset, gem, or item-mod trials through PoB2 WASM.
- `rankNextPassiveNodes(...)`: BFS over `passive-tree.json` ranking reachable 1–2 point upgrades by measured `% DPS / pt` and `% EHP / pt`.
- `generateRecommendedBuild(...)`: Evaluates config normalization, defensive gear mods, and valid non-Lineage supports through PoB2 WASM and returns a round-trip verified share code.
- `trade-roi.ts` (`normalizePriceToDivines`, `tradeItemToPobText`, `parsePastedTradeItem`, `buildTradeSearchPlan`, `evaluateTradeCandidates`):
  - Generates targeted PoE2 trade queries from Build Auditor bottlenecks and user budget caps.
  - Splices each candidate listing into the target slot via `swapSlotItemXml` and runs real PoB2 WASM calculations.
  - Computes `dpsDelta`, `dpsDeltaPct`, `dpsPerDivine`, `ehpDelta`, `ehpDeltaPct`, `ehpPerDivine`, `lowestMaxHitDelta`, and flags broken resists, attributes, or Spirit.
  - Produces round-trip verified `upgradedCode` and Beginner/Pro ROI explanations.

### 4. `apps/web` (Cloudflare Pages + Functions + KV)
- Static SPA built with Vite + React 19 + TypeScript + Tailwind CSS v4 (dark graphite-and-brass UI, responsive on Android & Windows, global Beginner ↔ Pro toggle).
- Cloudflare Pages Functions under `apps/web/functions/api/`:
  - `ninja.ts`: `GET /api/ninja` poe.ninja fetch proxy.
  - `trade/leagues.ts`: `GET /api/trade/leagues` live PoE2 league list + Divine/Exalted/Chaos exchange rates (`poe2scout.com` / `poe.ninja`) with 600s `TRADE_CACHE` KV caching and `fetchedAt` timestamp (never fabricated).
  - `trade/search.ts`: `POST /api/trade/search` rate-limit-aware PoE2 Trade2 search + fetch proxy respecting `X-Rate-Limit-*` / `Retry-After` headers, 180s KV caching, strict input validation, and non-persisted `X-PoE-Session-Id` header pass-through.

### 5. `apps/mcp` (`@poe2-intel/mcp`)
- Local stdio MCP server exposing 8 tools: `poe2_decode_build`, `poe2_calculate_build`, `poe2_audit_build`, `poe2_run_scenario`, `poe2_generate_recommended_code`, `poe2_rank_next_passives`, `poe2_export_with_tree`, and `poe2_evaluate_trade_candidates`.
