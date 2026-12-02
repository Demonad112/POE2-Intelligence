# Repository Audit (Verified 2026-12-02)

Independent source-code audit of all four source repositories and the target repository.

## Summary Matrix

| Repository | Head Commit | Visibility / License | Status | Role in POE2 Intelligence |
|---|---|---|---|---|
| `disco-pob-calc` | `fe81ee3` (`v0.23.1-1`) | Public / None declared | Working, verified live in Node WASM | **Primary calculation engine**, decode/encode, lossless XML editor (`build-edit.mjs`), auto-config catalog, affix/gem/tree data, oracle corpus |
| `POB2-workbench` | `30eda5c` | Public / None declared | Working (vanilla JS, 10,983 LOC) | **Feature & UX reference**: Boss Readiness Matrix, Sustained vs Finisher & Lineage rules, Dead-mod audit, Diff, Timeline, Progression Advisor |
| `POE2-MCP-V2` | `3bd58b0` | Private / MIT | Codebase clean; CI failed due to runner/billing (0 steps) | **Architectural reference**: Monorepo TypeScript core separation, provenance discipline, MCP tool contracts (28 tools), survivability headroom |
| `poe2-mcp2` | `bc641ac` | Public / NOASSERTION | Working Python MCP | **Selective reference only**: Patch 0.5 game datasets, mechanics research docs, `AUDIT_PYTHON_VS_POB.md` warnings; Python DPS/EHP formulas retired |
| `POE2-Intelligence` | `6bc8c57` | Public / None | Empty initial repo | **Unified target repository** |

## Investigation of Failed `POE2-MCP-V2` CI Workflows

- **Runs inspected**: CI Run #47 (`id=40957066134`) and Deploy Run #10 (`id=40957066056`) on commit `3bd58b06f6ac`.
- **Observed fact**: Both jobs (`test` and `build`) completed with `conclusion: failure` in 3 seconds with **`steps: 0`** and **`runner_name: ""`**.
- **Commit `3bd58b0` diff**: Only added `.claude/settings.json`, `.claude/hooks/cloud-setup.sh`, `.gitignore`, and 11 lines to `CLAUDE.md` — zero TypeScript or config changes.
- **Conclusion**: `POE2-MCP-V2` is the only **private** repo of the four. The failure was a GitHub Actions runner allocation / private-repo billing minutes rejection before any checkout step ran, **not** a code or test regression.

## Detailed Keep / Refactor / Retire Decisions

1. **Reuse directly**:
   - `disco-pob-calc` `v0.23.1-1` pre-compiled WASM runtime (`engine.wasm` 416 KB raw / 179 KB gz, `engine.mjs`, `engine-core.mjs`, `pob-worker.js`, `pob-calc.js`, `packs/*.pack.gz`, `data/{affixes,gems,tree-nodes}.json`).
   - `disco-pob-calc/web/decode.mjs`, `encode.mjs`, `build-model.mjs`, `build-edit.mjs`, `affix-tiers.mjs`, `gem-data.mjs`.
   - `disco-pob-calc` public oracle corpus (`monk-unconfigured`, `monk-configured`, `bloodmage-comet`).
2. **Refactor into TypeScript shared packages**:
   - `POB2-workbench` Boss Readiness Matrix (`pob2-boss-matrix.js`), Sustained/Finisher + Lineage support gem rules (`pob2-optimizer.js`), Build Diff (`pob2-diff.js`), and Progression Advisor concepts (`progression-advisor.js`).
   - `POE2-MCP-V2` clean layered core separation (`@poe2-intel/core` + `@poe2-intel/analyzer`) and evidence/provenance tagging.
3. **Replace / Retire**:
   - `POB2-workbench`'s older `pob2-5b1fd93` WASM bundle (superseded by `disco-pob-calc` v0.23.1-1 `7d6f530` which is smaller, faster, and parity-verified).
   - `poe2-mcp2`'s approximate Python DPS/EHP formulas (explicitly flagged in `AUDIT_PYTHON_VS_POB.md` as diverging from PoB2 on conversion chains and type-specific modifiers).
   - `POE2-MCP-V2`'s Next.js 16 static export wrapper (replaced with leaner Vite + React 19 + Tailwind CSS v4 SPA tailored for Cloudflare Pages/Workers and same-origin WASM).
4. **Build New**:
   - **Beginner ↔ Pro Dual-Mode Report Layer** translating every PoB2 stat, audit finding, and scenario delta into plain English or full mechanical detail.
   - **Unified `CalcEngineAdapter` + `EngineRouter`** supporting Browser WASM, Node WASM (CI/MCP), and future Native LuaJIT HTTP worker.
   - **Scenario & Recommendation Code Generator** that tests candidate config/gem/mod edits through real PoB2 WASM, builds a lossless upgraded XML, exports a verified PoB2 share code, and explains every suggested change with measured deltas.
