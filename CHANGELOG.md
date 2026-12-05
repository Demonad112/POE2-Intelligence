# Changelog

## [0.3.2] - 2026-12-05
### Fixed
- Hybrid latency gate: a failed or timed-out heavy probe now counts as slower than local until the sample TTL, instead of re-probing after every health recovery (post-merge smoke measured 205.6 s optimizer runs from repeated probes; fix covered by unit test, not yet re-smoked).
### Verified
- Post-merge production smoke recorded in VALIDATION_REPORT §6; worker OOM under optimizer load logged as KNOWN_ISSUES #9.

## [0.3.1] - 2026-12-05 (Live calc server)
### Added
- **Render calc worker is live** at `https://poe2-intelligence-calc-worker-5y7p.onrender.com` via the `render.yaml` Blueprint (Free plan). Verified exact PoB2 parity (420,111 / 113,587 / 336,761 TotalDPS), CORS for pages.dev, 422/429/503/504 admission control, and memory under 450 MB (peak 392 MB of 512).
- **Latency-gated hybrid routing** (`EngineRouter`, `latencyGate` default on): in Hybrid mode, `heavy` trials go to the server only while its measured heavy-calc time beats the browser's by 20%. The remote is probed once local heavy calcs take ≥ 1.5 s and re-probed every 10 min. `RouterStatus.latency` exposes both EWMAs; the header tooltip explains when work is kept local. Server-first mode is unchanged.
### Changed
- `CALC_API_URL` default points at the deployed `-5y7p` URL; saved settings that still hold the old guessed URL are migrated on load.
- `CALC_TIMEOUT_MS` raised from 20 s to 45 s (Free tier timed out about half of full Monk calcs, each costing a ~30 s engine respawn); web client remote timeout raised to 60 s to sit above it.
### Verified
- Render's edge overwrites `True-Client-IP` with the real client IP; forged values do not bypass per-IP limits. The `true-client-ip` default stays.

## [0.3.0] - 2026-12-02 (Stage 3)
### Added
- **Live Trade Pricing & DPS-per-Divine Upgrade ROI Engine (`packages/analyzer/src/trade-roi.ts`)**: Auto-generates targeted PoE2 trade search queries from Build Auditor bottlenecks, normalizes prices strictly from live Divine/Exalted/Chaos exchange rates, converts PoE2 clipboard & Trade API listings to PoB2 item text, splices candidates into target slots via lossless `swapSlotItemXml` (`@poe2-intel/core`), computes real PoB2 WASM `dpsPerDivine`, `ehpPerDivine`, and `lowestMaxHitDelta`, flags broken resists/attributes/Spirit, and generates round-trip verified PoB2 share codes with Beginner & Pro ROI summaries.
- **Cloudflare Pages Functions + KV Caching (`apps/web/functions/api/trade/`)**:
  - `GET /api/trade/leagues`: Live active PoE2 leagues + Divine/Exalted/Chaos exchange rates (`poe2scout.com` / `poe.ninja`) with 600s `TRADE_CACHE` KV caching and `fetchedAt` timestamp.
  - `POST /api/trade/search`: Rate-limit-aware PoE2 Trade2 search & fetch proxy respecting `X-Rate-Limit-*` / `Retry-After` headers, 180s KV caching, strict input validation, and non-persisted `X-PoE-Session-Id` header pass-through.
  - Updated `wrangler.toml` and `HANDOFF.md` with exact `TRADE_CACHE` KV setup instructions.
- **Web App UI (`apps/web/src/components/TradeRoiTab.tsx`)**: Added responsive **Trade & Upgrade ROI** tab (dark graphite-and-brass, Beginner ↔ Pro aware) with League/Slot/Budget/Goal controls, live rate banner, optional in-memory `POESESSID` pass-through, **Paste Trade Item Text** offline fallback tester, and ROI results table with Copy PoB2 Code, Inspect, Whisper, and Trade links.
- **MCP Tool Extension (`apps/mcp`)**: Added 8th tool `poe2_evaluate_trade_candidates` backed by the exact same `trade-roi.ts` contract.
- **Verification Suite (`packages/analyzer/test/trade-roi.test.ts`)**: Added Vitest unit + real PoB2 v0.23.1 WASM integration tests (16/16 total tests passing across all workspaces).

## [0.2.0] - 2026-12-02 (Stage 2)
### Added
- **Passive Tree XML Mutation & Next-Point Optimizer**: Vendored MIT `passive-tree.json` (0.5, 4,975 nodes / 5,887 edges), added lossless `editTreeNodesXml` in `@poe2-intel/core`, `findReachablePassives` & `rankNextPassiveNodes` in `@poe2-intel/analyzer`, and the interactive **Passive Optimizer** tab in `apps/web`.
- **Hybrid Engine Router & Render Calc Worker**: Added `RemoteNativeEngine` and `EngineRouter` (with automatic fallback to Browser WASM) in `@poe2-intel/engine`, **Engine Settings** modal in `apps/web`, and Render-ready `services/calc-worker/` (`Dockerfile`, `render.yaml`, serialized queue, CORS, Bearer auth).
- **Unified MCP Server (`apps/mcp`)**: 7-tool stdio MCP server (`poe2_decode_build`, `poe2_calculate_build`, `poe2_audit_build`, `poe2_run_scenario`, `poe2_generate_recommended_code`, `poe2_rank_next_passives`, `poe2_export_with_tree`) backed by the exact same shared packages.
- **Cloudflare Pages Function (`apps/web/functions/api/ninja.ts`)**: Strict `https://poe.ninja/` edge proxy.

## [0.1.0] - 2026-12-02 (Stage 1)
### Added
- Repository audit, persistent architecture docs, `@poe2-intel/{core,engine,analyzer}`, vendored `disco-pob-calc` v0.23.1-1 WASM runtime, Beginner/Pro web UI, Scenario Lab, Recommended PoB2 Code Generator, and Cloudflare Pages deployment.
