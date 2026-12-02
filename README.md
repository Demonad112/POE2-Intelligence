# POE2 Intelligence

A unified, local-first Path of Exile 2 build intelligence platform powered by **real Path of Building 2 calculations in WebAssembly** (`disco-pob-calc` v0.23.1-1, pinned to PoB2 commit `7d6f530cbdab20389ff8bc6ba97a37ac27f74e41`).

Designed for **Cloudflare Pages / Workers** static hosting, responsive across Android and Windows, and completely independent of the Xbox Series X game client.

## Core Capabilities

- **PoB2 Import & Decoding**: Paste any PoB2 share code, drop/upload a `.txt` or `.xml` export, or load built-in reference fixtures.
- **Beginner ↔ Pro Toggle**: Switch the entire interface between plain-English guidance ("what this means and what to fix first") and full mechanical telemetry (`TotalDPS` vs `CombinedDPS` vs `FullDPS`, `showAverage`, OverCap resists, Max Hit vs EHP, Spirit/Mana sustain, Config provenance).
- **Authoritative Browser WASM Calculation Engine**: Runs unmodified PoB2 v0.23.1 Lua in a Web Worker (~3.78 MB first visit, cached in Cache Storage). Zero approximated DPS/EHP formulas.
- **Automated Build Auditor & Boss Readiness Matrix**: Audits resistances, overcap, chaos res, lowest fatal Max Hit, hit chance, spirit/mana sustain, unconfigured/inflated config flags, dead/low-tier gear affixes, and T15 / Pinnacle / Uber Boss readiness.
- **Interactive Scenario & What-If Engine**: Test boss tiers (`None`, `Boss`, `Pinnacle`, `Uber`), enemy level, auto-config vs exported config, custom config toggles, support gem additions/swaps, and gear mod upgrades against the real PoB2 engine.
- **Recommended PoB2 Code Generator**: Runs real PoB2 candidate trials, applies only verified positive-gain XML edits losslessly (`editBuild`), re-encodes a valid PoB2 share code (`encodePobCode`), verifies round-trip recalculation, and explains every change with measured DPS/EHP/Max Hit deltas.
- **Local-First Build Library & Diff**: Save snapshots and notes in browser storage, compare two revisions side-by-side, and export Markdown/JSON reports.

## Monorepo Structure

```text
packages/
  core/       # Shared TS types, PoB2 decode/encode, typed model, lossless XML editor, provenance tags
  engine/     # Unified CalcEngineAdapter, NodeWasmEngine, BrowserWasmEngine, EngineRouter
  analyzer/   # Beginner/Pro report builder, Build Auditor, Boss Matrix, Scenario & Recommended Code Generator
apps/
  web/        # Vite + React 19 + TypeScript + Tailwind CSS v4 SPA (Cloudflare Pages ready)
fixtures/
  public/     # Verified public PoB2 test fixtures & oracles (monk-unconfigured, monk-configured, bloodmage-comet)
```

## Quick Start

```bash
npm install
npm run build:packages
npm test
npm run dev
```

## Deploy to Cloudflare Pages

- **Build command**: `npm run build`
- **Build output directory**: `apps/web/dist`
- Same-origin WASM and `.pack.gz` runtime files are bundled in `apps/web/public/pob-calc/` with immutable caching headers in `apps/web/public/_headers`.

## Project Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System design, data flow, and Cloudflare deployment architecture
- [REPOSITORY_AUDIT.md](./REPOSITORY_AUDIT.md) — Independent audit of all four source repositories and CI findings
- [FEATURE_MIGRATION_MATRIX.md](./FEATURE_MIGRATION_MATRIX.md) — Source-to-target migration plan
- [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) — Phased roadmap and acceptance gates
- [ENGINE_INTEGRATION.md](./ENGINE_INTEGRATION.md) — Pinned PoB2 v0.23.1-1 WASM & Node runtime integration
- [DECISIONS.md](./DECISIONS.md) — Architectural Decision Records (ADRs)
- [VALIDATION_REPORT.md](./VALIDATION_REPORT.md) — Executed test, parity, and build verification results
- [KNOWN_ISSUES.md](./KNOWN_ISSUES.md) — Current limitations and tracked blockers
- [HANDOFF.md](./HANDOFF.md) — Continuation guide for next development stages
- [AGENTS.md](./AGENTS.md) — Guidelines for AI coding agents working in this repo
