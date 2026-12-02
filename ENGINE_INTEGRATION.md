# Engine Integration Specification

## Pinned Runtime Release
- **Source**: `Demonad112/disco-pob-calc` release `v0.23.1-1`
- **Pinned PoB2 Commit**: `7d6f530cbdab20389ff8bc6ba97a37ac27f74e41` (PoB2 v0.23.1, passive trees `0_1` through `0_5`)
- **Tarball SHA-256**: `82507c9d9d1b3e19c0b5d39fe959390cd695f21c94abde6567b90126e696a031`
- **Vendored Location**: `apps/web/public/pob-calc/`

## Runtime Payload & Cloudflare Compatibility
- `engine.wasm`: 425 KB raw (179 KB gzip)
- `engine.mjs`: 77 KB raw (22 KB gzip)
- `packs/core.4bd20a144d.pack.gz`: 3.44 MB (999 Lua/Data files)
- `packs/tree-0_5.475a941361.pack.gz`: 332 KB (lazy-loaded by build tree version)
- All files are well under Cloudflare Pages' 25 MiB single-file limit.

## Execution Modes
1. **Browser WASM (`BrowserWasmEngine`)**: Loads `/pob-calc/pob-calc.js` in a dedicated Module Web Worker. Serializes requests, caches packs in Cache Storage, and auto-recovers on fatal OOM/crash.
2. **Node WASM (`NodeWasmEngine`)**: Boots `engine.mjs` + `engine.wasm` with MEMFS in Node.js for Vitest integration tests, CLI tools, and future MCP servers — guaranteeing 100% calculation parity with the browser.
3. **Future Native LuaJIT Worker (`RemoteNativeEngine`)**: Pluggable `CalcEngineAdapter` for heavy batch sweeps without changing analyzer or UI code.

## Verified PoB2 Config Keys
- `enemyIsBoss`: `'None'` (Mapping/Normal) | `'Boss'` (Standard Boss) | `'Pinnacle'` (Guardian/Pinnacle Boss — PoB2 v0.23.1 default) | `'Uber'` (Uber Pinnacle Boss, 70% less damage taken, +8% pen).
- `enemyLevel`: number (`1`–`85`, Pinnacle/Uber default & floor `82`).
