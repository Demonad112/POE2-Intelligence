# Architectural Decision Records (ADRs)

## ADR-001: Vite + React 19 + TypeScript SPA over Next.js Static Export
- **Decision**: Use Vite + React 19 + TypeScript + Tailwind CSS v4 for `apps/web` instead of Next.js 16 (`POE2-MCP-V2`).
- **Rationale**: The application is 100% local-first with a same-origin WebAssembly Web Worker targeting Cloudflare Pages/Workers. Vite eliminates SSR/RSC complexity, serves `public/pob-calc/` directly with zero routing workarounds, and builds in seconds.

## ADR-002: `disco-pob-calc` v0.23.1-1 as Single Authoritative Engine
- **Decision**: Vendor `disco-pob-calc` v0.23.1-1 (`7d6f530`) and retire all custom Python/JS DPS and EHP approximations.
- **Rationale**: Verified exact parity with PoB2 v0.23.1 LuaJIT, 3.78 MB first-visit payload, built-in `autoConfig` + `catalog` + fast `setConfig()` trials, and lossless `build-edit.mjs` XML splicing.

## ADR-003: Dual-Mode Beginner ↔ Pro Presentation Driven by Shared Analyzer Output
- **Decision**: Compute one canonical `BuildIntelligenceReport` containing both `beginner` and `pro` explanation fields on every finding, metric, and recommendation.
- **Rationale**: Switching modes is instantaneous (zero recalculation) and guarantees both views are backed by the exact same PoB2 numbers.

## ADR-004: Public Repo Hygiene
- **Decision**: Store only public fixtures from `disco-pob-calc`'s public corpus (`monk-unconfigured`, `monk-configured`, `bloodmage-comet`) in `fixtures/public/`. Never commit private builds, credentials, or tokens.
