# Feature Migration Matrix

| Capability | Source Repo | Source Files | Migration Approach | Priority | Acceptance Criteria |
|---|---|---|---|---|---|
| Real PoB2 WASM Calc Engine | `disco-pob-calc` | `v0.23.1-1` release tarball | Vendor verified runtime in `apps/web/public/pob-calc/`, wrap in `@poe2-intel/engine` | P0 | Boots in browser & Node; matches Monk oracle to `< 1e-6` |
| PoB2 Decode / Encode / Model | `disco-pob-calc` | `web/decode.mjs`, `encode.mjs`, `build-model.mjs`, `xml-lite.mjs` | Wrap with strict TypeScript types in `@poe2-intel/core` | P0 | Lossless round-trip on Monk & Blood Mage fixtures |
| Lossless XML Build Editing | `disco-pob-calc` | `web/build-edit.mjs`, `gem-data.mjs`, `data/gems.json` | Integrate into `@poe2-intel/core` & Recommended Code Generator | P0 | Applies config/mod/gem edits, re-encodes, recalcs cleanly |
| Auto-Config & Config Catalog | `disco-pob-calc` | `lua/autoconfig.lua` (in pack) | Expose via `calc({ autoConfig: 'suggest' })` & Scenario Lab | P0 | Detects unconfigured Monk (`113k -> 348k`) with leave-one-out deltas |
| Beginner ↔ Pro Dual Report | New (inspired by user brief) | — | Build in `@poe2-intel/analyzer` + global UI toggle | P0 | Every section/finding adapts cleanly between Beginner and Pro |
| Boss Readiness Matrix | `POB2-workbench` | `js/pob2-boss-matrix.js` | Port thresholds & bottleneck logic to `@poe2-intel/analyzer`, back with real `enemyIsBoss` WASM trials | P0 | Benchmarks T15 / Pinnacle / Uber with real Max Hit & DPS |
| Build Auditor & Support Rules | `POB2-workbench` + `POE2-MCP-V2` | `js/pob2-optimizer.js`, `packages/core/src/defense`, `gear` | Port Sustained vs Finisher, Lineage-off default, Res/OverCap, Sustain, Affix Tier audit | P0 | Flags all critical gaps with evidence tags |
| Scenario & Recommended Code Gen | New + `disco-pob-calc` + `POB2-workbench` | `build-edit.mjs`, `progression-advisor.js` | Build live PoB2 trial runner + lossless upgraded PoB2 code exporter | P0 | Generates valid importable PoB2 code with verified stat gains & reasons |
| Local Library, Notes & Side-by-Side Diff | `POB2-workbench` | `js/pob2-diff.js`, `pob2-timeline.js` | Build localStorage/IndexedDB persistence + side-by-side comparison UI | P1 | Snapshots survive reload; accurate deltas between any 2 builds |
| MCP Server & Trade ROI | `POE2-MCP-V2` + `poe2-mcp2` | `apps/mcp/src/*`, `src/api/trade_api.py` | Deferred to Stage 2 (reusing `@poe2-intel/core` + `@poe2-intel/engine`) | P2 | Documented in `HANDOFF.md` for next stage |
