# Handoff Guide — POE2 Intelligence (Stage 1 Complete)

## Current State (Production-Ready Stage 1)
Everything in Stage 1 is built, typechecked, parity-tested against real PoB2 v0.23.1 WASM, and pushed to `Demonad112/POE2-Intelligence` (`main`).

### What Is Ready Right Now
1. **Monorepo Packages**:
   - `@poe2-intel/core`: PoB2 code/`.txt`/XML decoder, zlib/base64url encoder, typed build model, affix-tier & gem lookup, lossless XML editor (`editBuildXml`).
   - `@poe2-intel/engine`: Unified `CalcEngineAdapter`, `BrowserWasmEngine` (Web Worker), `NodeWasmEngine` (CI/Node parity), pinned to `disco-pob-calc` v0.23.1-1 (`7d6f530`).
   - `@poe2-intel/analyzer`: Dual-mode **Beginner ↔ Pro** report generator, Build Auditor, Boss Readiness Matrix (T15/Pinnacle/Uber), Interactive Scenario Lab, Round-Trip Verified **Recommended PoB2 Code Generator**, Side-by-Side Diff, and Markdown export.
2. **Production Web App (`apps/web`)**:
   - Refined dark graphite-and-brass UI (Vite + React 18 + TypeScript + Tailwind CSS), responsive on Android & Windows.
   - Global **Beginner ↔ Pro** toggle switch, PoB2 code paster & `.txt`/`.xml` upload, 3 built-in reference builds, Overview, Auditor & Boss Matrix, Inspector, Scenario Lab, Recommended PoB2 Code Generator, and Local Library & Diff.
3. **Cloudflare Pages Ready**:
   - `wrangler.toml` (`pages_build_output_dir = "apps/web/dist"`) and `apps/web/public/_headers` (immutable caching on `/pob-calc/packs/*`, `application/wasm` MIME).
   - GitHub Actions CI workflow (`.github/workflows/ci.yml`).

## Immediate Next Step: Deploy to Cloudflare Pages
1. In Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → select `Demonad112/POE2-Intelligence`.
2. Build settings:
   - **Build command**: `npm run build`
   - **Build output directory**: `apps/web/dist`
   - **Environment variable**: `NODE_VERSION = 22`
3. Deploy and verify on both Windows desktop and Android mobile browsers (test pasting a PoB2 code, toggling Beginner ↔ Pro, running Uber Boss in Scenario Lab, and clicking Generate Recommended PoB2 Code).

## Suggested Stage 2 Scope (For Next Chat)
Paste this into a new chat to continue seamlessly:
1. **MCP Server (`apps/mcp`)**: Wrap `@poe2-intel/core`, `@poe2-intel/engine/node`, and `@poe2-intel/analyzer` as an MCP server (porting the cleanest tool contracts from `POE2-MCP-V2`).
2. **Passive Tree XML Mutation & Next-Point Heatmap**: Extend `editBuildXml` to mutate `<Tree><Spec nodes="..."/>` and add reachable passive-node ranking (inspired by `POB2-workbench/js/progression-advisor.js`).
3. **Optional Native LuaJIT Backend Adapter (`RemoteNativeEngine`)**: Connect an isolated LuaJIT container for heavy batch support-gem/passive sweeps.
4. **Cloudflare Worker Proxy & Trade ROI**: Add a Cloudflare Worker route for poe.ninja imports and patch-verified trade pricing / DPS-per-Divine upgrade scoring.
5. **Playwright E2E Suite**: Add headless Chromium E2E tests verifying the Browser WASM worker, `.txt` upload, and Beginner/Pro toggle in CI.
