# Validation Report (v0.3.1 — 2026-12-05)

All numbers come from real PoB2 v0.23.1 WebAssembly execution (`disco-pob-calc` v0.23.1-1, pin `7d6f530cbdab20389ff8bc6ba97a37ac27f74e41`). Provenance of each block is stated.

## 1. Verification commands (this branch, run 2026-12-05, Node 22.23.5)
| Command | Result |
|---|---|
| `npm run build:packages` | **PASS** (exit 0) |
| `npm run typecheck` | **PASS** (exit 0, 0 TypeScript errors, all 6 workspaces) |
| `npm test` | **PASS** (exit 0, **40 / 40** tests) |
| `npm run build` | **PASS** (exit 0; Vite 5.4.21, JS 337.67 kB / 102.76 kB gz, built in 1.93 s) |

The same four commands also passed on unmodified `main` (`a227774`) before any change on this branch (34 / 34 tests).

## 2. Test suite (`npm test` — 40 / 40 PASS)
| Workspace | Test file | Result | What it proves |
|---|---|---|---|
| `@poe2-intel/core` | `test/codec.test.ts` | **6 / 6** | Fixture decode; lossless XML↔code round-trip; `.txt` extraction; lossless `setConfig`; 10 MB inflate cap (zip bomb); truncated codes rejected |
| `@poe2-intel/engine` | `test/router.test.ts` | **14 / 14** | Hybrid routing, cold-start non-blocking, pin-mismatch refusal, backpressure vs offline fallback, stateful-op local replay, browser-only mode; **latency gate**: fast browser never probes, slow remote probed once then avoided (Render Free case), fast remote gets heavy work, re-probe after TTL, failed heavy probe counts as slow until the sample TTL, explicit `remote` mode ungated; runtime manifest pin |
| `@poe2-intel/engine` | `test/engine-parity.test.ts` | **2 / 2** | PoB2 desktop oracle parity on all 3 fixtures (`< 1e-4` rel tol); `enemyIsBoss` overrides |
| `@poe2-intel/analyzer` | `analyzer-e2e`, `passive-optimizer`, `trade-roi` | **7 / 7** | Reports, Boss Matrix, Scenario Lab, round-trip verified recommended codes, passive ranking, trade ROI |
| `@poe2-intel/calc-worker` | `test/worker.test.ts` | **10 / 10** | Honest `/health`; Bearer auth; local/remote parity on all fixtures; interleaved-client isolation; 422 groups / bad input / oversize / 404; router fallback; per-IP 429; rate 429 + `Retry-After`; queue 503; timeout → 504 + engine respawn |
| `@poe2-intel/mcp` | `test/mcp-server.test.ts` | **1 / 1** | Stdio MCP server, 8 tools, `poe2_audit_build` returns 420.1k TotalDPS |

## 3. Docker, 512 MB limit (measured in the PR #1 session; not re-run here)
| Check | Result |
|---|---|
| Parity | monk-configured **420,111**, monk-unconfigured **113,587**, bloodmage-comet **336,761** TotalDPS |
| Memory | ~**386 MiB** steady with the engine thread's young generation capped at 4 MB |
| Timeout | calc over `CALC_TIMEOUT_MS` → **504**, engine thread respawns, no OOM kill |
| Latency | **1.0–1.8 s** per calc (host CPU unthrottled) |

## 4. Render deployment (live, measured 2026-12-05)
Service `poe2-intelligence-calc-worker-5y7p` (`srv-dc9n5bmk1f9s73ff66pg`), Free plan, Oregon, from Blueprint `exs-dc9n573rjlhs73fj58vg` on `main@a227774`. URL: `https://poe2-intelligence-calc-worker-5y7p.onrender.com`.

| Check | Result |
|---|---|
| Build + deploy | Build succeeded in 26 s, deploy `succeeded`; no `server_failed` events, no OOM, app log clean |
| `GET /health` | `ok:true`, `backend:"node-wasm"`, `pinCommit:"7d6f530c…"`, `pobVersion:"0.23.1"`, `allowGroups:false`, `authRequired:false`; engine boot **30.3–31.0 s** |
| Parity (`POST /v1/calc`) | monk-configured **420,111.45**, monk-unconfigured **113,586.93**, bloodmage-comet **336,761.25** TotalDPS: exact match to oracle |
| Latency | full calc **10.9–19.7 s** (Monk ~17.6 s, Blood Mage ~10.9 s); heavy trial (`export:false, autoConfig:false`) **8.3–8.9 s**. Same Monk calc on one local core: **1.93–1.99 s** (~9× faster) |
| Cause | Render Free `cpu_limit` = **0.15 vCPU**; engine pins it (0.12–0.15 during calcs) |
| Timeout at 20 s | Monk calcs hit the 20 s `CALC_TIMEOUT_MS` about half the time → **504 `calc_timeout`**, engine respawned (`restarts` 0→3), no OOM. Raised to 45 s on this branch |
| CORS | Preflight from `https://poe2-intelligence.pages.dev` → **204** with matching `Access-Control-Allow-Origin`, `Vary: Origin`; foreign origin → 204 with **no** ACAO |
| `groups:true` | **422** `groups_disabled` |
| Per-IP in-flight | 4 parallel calcs over one HTTP/2 connection → **2×200 + 2×429** `too_many_in_flight` |
| Queue cap | 8 parallel calcs from rotating source IPs → **6×200 + 2×503** `busy` |
| Client-IP header | Forged `True-Client-IP` and forged `X-Forwarded-For` values from one source IP were ignored (still 2×200 + 2×429): **Render's edge overwrites `True-Client-IP` with the real client IP**. The `true-client-ip` default is correct and not spoofable |
| Memory (`get_metrics`) | **313–392 MB** of 512 MB across boot, parity runs, bursts; peak 392 MB, under the 450 MB budget |

## 5. Browser smoke (Playwright, Chromium, headless)
Run 2026-12-05 against production `https://poe2-intelligence.pages.dev/`, which still served **pre-merge `main@a227774`** (old default worker URL, 30 s client timeout; worker still at `CALC_TIMEOUT_MS` 20 s). Sample: Monk — Storm Wave (Unconfigured), then Passive Optimizer → Find Best Next Passives.

| Session | Result |
|---|---|
| 1. Hybrid (default settings) | Old default URL (no `-5y7p`) unreachable → pill `Hybrid · server offline → browser`; import 15.4 s, full optimizer completed in browser in **38.6 s**. Confirms why the URL/stale-endpoint fix in this PR is needed |
| 2. Server first, endpoint = `-5y7p` | Heavy calcs **did go to `onrender.com/v1/calc`**: first returned **504** `calc_timeout` (20 s server limit), the rest aborted by the old 30 s client timeout; every one fell back to browser WASM with an explicit reason in the pill tooltip. Fixed on this branch (server 45 s, client 60 s); re-check after deploy |
| 3. Server first, `onrender.com` blocked | Requests `ERR_BLOCKED_BY_CLIENT` → `server offline → browser`; optimizer completed locally in **34.5 s** |

Note: `vite preview` cannot run this smoke (see KNOWN_ISSUES #8); the PR's Pages preview origin is not in the worker's CORS allowlist, so remote routing can only be exercised from the production origin.

## 6. Post-merge smoke (production, `main@6688091`, 2026-12-05 03:13–03:25 UTC)
Same script against the deployed merge (new default URL, 60 s client timeout, worker `CALC_TIMEOUT_MS` 45 s).

| Session | Result |
|---|---|
| 1. Hybrid (default) | Import 15.0 s, pill `Hybrid · server ready` with the `-5y7p` URL (URL fix confirmed). Headless Chromium's heavy trials were slow enough to trigger probes; each probe hit a 504 or the 60 s client timeout, and the gate re-probed after every recovery, so the optimizer took **205.6 s** (vs 38.6 s browser-only). **Fixed in this follow-up**: a failed heavy probe now counts as slow until the 10 min sample TTL |
| 2. Server first | Heavy calcs went to `onrender.com/v1/calc` but none returned 200 within 240 s: 504s, 60 s client timeouts, and connection failures while the instance restarted. All fell back to browser WASM with reasons shown |
| 3. Server first, host blocked | Fallback to browser; optimizer completed locally in **39.1 s** |

**Worker OOM under real optimizer load**: Render `server_failed` with `oomKilled` (512Mi) at 03:16:58 and 03:18:15; memory sample peaked at **466 MB**; instance restarted and rebooted the engine (~30 s) each time. The parity/burst tests in section 4 (peak 392 MB) did not reproduce this; the browser optimizer's trial stream does. Root cause not yet isolated (see KNOWN_ISSUES #9).
