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
3. **Remote calc worker (`RemoteNativeEngine`) — live**: `services/calc-worker` runs the same pinned `engine.mjs` + `engine.wasm` (Node WASM in a worker thread) on Render at `https://poe2-intelligence-calc-worker-5y7p.onrender.com` (Free plan, Blueprint `render.yaml`). `/health` reports `backend: "node-wasm"` and the pin; results carry `engineBackend: "remote-wasm"` client-side, so provenance stays honest. Parity with the browser is exact on all three fixtures (see `VALIDATION_REPORT.md` §4).

## Hybrid Routing (`EngineRouter`)
- `browser-wasm`: never uses the server.
- `auto` (Hybrid, default): normal calcs stay local. `heavy` batch trials (recommender, passive optimizer, trade ROI) go to the server **only while it is measurably faster** (latency gate: EWMA of heavy-calc wall time; remote must beat local by 20%; the remote is probed only once local heavy calcs take ≥ 1.5 s; a slow remote is re-probed every 10 min). On Render Free (0.15 vCPU, ~8–9 s per heavy trial) desktops stay local; slow devices still offload.
- `remote` (Server first): every calc tries the server first, then falls back locally. Not latency-gated: use it on low-RAM devices where local WASM struggles.
- Always: a server reporting a different PoB2 pin is never used; 422/429/503 fall back locally without marking the server offline; network errors and timeouts mark it offline until a fresh health probe; stateful ops (`setConfig`, `setFullDps`, `measure`) replay the last build locally before falling back.

## Remote Worker Limits (Render Free, 512 MB / 0.15 vCPU)
| Env var | Value | Effect |
|---|---|---|
| `ALLOW_GROUPS` | `false` | `groups:true` (~531 MB WASM) → 422 |
| `QUEUE_MAX` | `6` | queued + running jobs before 503 |
| `PER_IP_IN_FLIGHT` | `2` | concurrent jobs per client IP before 429 |
| `RATE_PER_MIN` | `60` | per-IP rate before 429 + `Retry-After` |
| `CALC_TIMEOUT_MS` | `45000` | per-job abort → 504 + engine respawn |
| `HEAP_RECYCLE_BYTES` | `419430400` | respawn the engine thread past this heap size |
| `CLIENT_IP_HEADER` | unset (`true-client-ip`) | verified: Render's edge overwrites it with the real client IP |

## Verified PoB2 Config Keys
- `enemyIsBoss`: `'None'` (Mapping/Normal) | `'Boss'` (Standard Boss) | `'Pinnacle'` (Guardian/Pinnacle Boss — PoB2 v0.23.1 default) | `'Uber'` (Uber Pinnacle Boss, 70% less damage taken, +8% pen).
- `enemyLevel`: number (`1`–`85`, Pinnacle/Uber default & floor `82`).
