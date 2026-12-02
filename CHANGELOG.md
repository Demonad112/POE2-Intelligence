# Changelog

## [0.2.0] - 2026-12-02 (Stage 2)
### Added
- **Passive Tree XML Mutation & Next-Point Optimizer**: Vendored MIT `passive-tree.json` (0.5, 4,975 nodes / 5,887 edges), added lossless `editTreeNodesXml` in `@poe2-intel/core`, `findReachablePassives` & `rankNextPassiveNodes` in `@poe2-intel/analyzer`, and the interactive **Passive Optimizer** tab in `apps/web`.
- **Hybrid Engine Router & Render Calc Worker**: Added `RemoteNativeEngine` and `EngineRouter` (with automatic fallback to Browser WASM) in `@poe2-intel/engine`, **Engine Settings** modal in `apps/web`, and Render-ready `services/calc-worker/` (`Dockerfile`, `render.yaml`, serialized queue, CORS, Bearer auth).
- **Unified MCP Server (`apps/mcp`)**: 7-tool stdio MCP server (`poe2_decode_build`, `poe2_calculate_build`, `poe2_audit_build`, `poe2_run_scenario`, `poe2_generate_recommended_code`, `poe2_rank_next_passives`, `poe2_export_with_tree`) backed by the exact same shared packages.
- **Cloudflare Pages Function (`apps/web/functions/api/ninja.ts`)**: Strict `https://poe.ninja/` edge proxy.

## [0.1.0] - 2026-12-02 (Stage 1)
### Added
- Repository audit, persistent architecture docs, `@poe2-intel/{core,engine,analyzer}`, vendored `disco-pob-calc` v0.23.1-1 WASM runtime, Beginner/Pro web UI, Scenario Lab, Recommended PoB2 Code Generator, and Cloudflare Pages deployment.
