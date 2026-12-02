# Implementation Plan

## Stage 1 (Current Build — Production-Ready Browser/Local Foundation)
1. **Milestone 1 — Discovery & Engine Verification** (Done): Audit all 4 repos, diagnose `POE2-MCP-V2` CI failure, verify `disco-pob-calc` v0.23.1-1 SHA-256 and Node WASM execution.
2. **Milestone 2 — Architecture & Persistent Docs** (Done): Establish monorepo, vendor pinned runtime, write all architectural & migration docs.
3. **Milestone 3 — Shared Packages & Real PoB2 Engine Parity** (In Progress):
   - Build `@poe2-intel/core`, `@poe2-intel/engine`, `@poe2-intel/analyzer`.
   - Regression gate: Automated Vitest suite proving import -> real PoB2 calc -> controlled config/gem/mod change -> recalc -> recommended PoB2 code generation -> round-trip verification on `monk-unconfigured`, `monk-configured`, and `bloodmage-comet`.
4. **Milestone 4 — Production Web App & Cloudflare Packaging**:
   - Build responsive dark graphite-and-brass web app (`apps/web`) with Beginner/Pro toggle, Import Hub (paste + `.txt`/`.xml` upload + samples), Overview, Auditor + Boss Matrix, Inspector, Scenario Lab, Recommended PoB2 Code Generator, and Build Library/Diff.
   - Add `wrangler.toml`, `apps/web/public/_headers`, and `.github/workflows/ci.yml`.
   - Run full typecheck, tests, and production Vite build; record results in `VALIDATION_REPORT.md` and write `HANDOFF.md`.

## Stage 2 (Post-Handoff Extensions)
- Optional `@poe2-intel/mcp` server consuming the same `@poe2-intel/core` + `@poe2-intel/engine` packages.
- Optional native LuaJIT HTTP worker (`RemoteNativeEngine` adapter) for heavy full-tree passive heatmaps and batch support-gem sweeps.
- Patch-verified trade search & DPS-per-Divine upgrade ROI.
