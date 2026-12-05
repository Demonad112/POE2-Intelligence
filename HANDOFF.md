# Handoff Guide — POE2 Intelligence (v0.3.1 — live calc server)


## In progress — branch `claude/vigilant-ritchie-f9a35f` (worker OOM fix, backoff, browser-first Hybrid)

Not merged and not deployed. Nothing below is verified on Render yet.

**Worker OOM root cause (measured in Docker, `--memory=512m --cpus=0.15`, Render env):** optimizer trials with
`autoConfig:'apply'` (the UI default) grow PoB2 WASM linear memory to 443–531 MB inside a single job (plain trials:
307–369 MB). Lua's GC leaves slack that the Emscripten heap keeps, so the container is OOM-killed (exit 137) on
trial 2 of a replay. The recycle threshold, terminate/spawn overlap and queued bodies are not the cause: growth happens
within one job, terminate drops RSS to 138 MB before spawn, and at most 6 bodies of about 100–200 KB are queued.

**Fix (code done):**
- `engine-thread.ts` caps `WebAssembly.Memory.prototype.grow` at `WASM_MAX_BYTES` (default 320 MB). When a grow is refused,
  malloc returns NULL and Lua runs an emergency full GC and retries. Results are bit-identical with caps from 200 to 400 MB,
  including `groups:true` FullDPS.
- A real out-of-memory error returns `errorKind:'oom'` and the host respawns.
- `engine-host.ts` adds a pre-job recycle on `RssAnon` (`MEM_RECYCLE_BYTES`, default 460 MB). Process RSS counts file
  pages and overstates usage by about 50 MB.
- `MEM_LOG=1` prints `[mem]` lines per job and around each respawn. `/health` reports `memory` and `lastRestartReason`.
- New scripts: `services/calc-worker/scripts/replay-trials.mjs` (replays 120 public-fixture trials) and `mem-profile.mjs`.

**Task 3 (code done, 3 tests):** `EngineRouter.warmRemote` backs off after failures (30 s doubling to 5 min). It resets on
success or `configure({remote})`. `warmRemote(t, {force:true})` bypasses the backoff, and Save in engine settings uses it.

**Task 4 (router done, 4 tests; App wiring NOT done):** `autoPolicy: 'latency' | 'browser-first'`. With browser-first
the remote stays dormant (no probes) until a local calc fails fatally (OOM, WASM abort). The router then sets
`localStruggling`, force-warms, and retries that calc on the worker. Router tests: 21/21.

**Remaining, in order:**
1. Finish the Docker validation. Earlier runs were interrupted: fixA had 6×200 and 1×504 after 7 trials; fixB was
   dominated by 429s because concurrency 2 hit `PER_IP_IN_FLIGHT`. Re-run 120 trials at concurrency 1 with a 45 s timeout and
   check `OOMKilled=false`. Then run `npm test -w services/calc-worker`; the new WASM-cap test was fixed with
   `memRecycleBytes:0` and has not been re-run.
2. Update `render.yaml`: `WASM_MAX_BYTES=335544320`, `MEM_RECYCLE_BYTES=482344960`, `MEM_LOG=true`. Retire
   `HEAP_RECYCLE_BYTES`. Consider `ALLOW_GROUPS=true`, since groups fits under the cap.
3. Wire `apps/web/src/App.tsx`:
   - No `WebAssembly` → mode `remote`.
   - `navigator.deviceMemory < 4` → `autoPolicy:'latency'`.
   - Otherwise → `'browser-first'`.
   - Update the pill text when the remote is dormant, and the copy in `EngineSettingsModal`.
4. Run `npm run build:packages && npm run typecheck && npm test && npm run build` and record the results in
   VALIDATION_REPORT.md. Then update KNOWN_ISSUES (#9 resolved; revise #2/#6) and CHANGELOG.
5. Merge to deploy, then prove no OOM over 100+ trials on Render using `replay-trials.mjs --url <live>` plus Render
   metrics/events (srv-dc9n5bmk1f9s73ff66pg).
6. Run the production Playwright smoke in three sessions: Hybrid, Server-first, and Server-first with onrender.com blocked.
7. Roadmap 5–10 (browser worker pool, IndexedDB cache, progress UX, share link, divine plan, CI smoke).

Measured on this branch so far: `npm run build:packages` and `npm run typecheck` exit 0; engine router tests 21/21.

## Deployed & Verified Status
- **Live Site**: `https://poe2-intelligence.pages.dev/` (Cloudflare Pages, auto-redeploys on push to `main`).
- **Live Calc Worker**: `https://poe2-intelligence-calc-worker-5y7p.onrender.com` (Render Free, Oregon; service `srv-dc9n5bmk1f9s73ff66pg`, Blueprint `exs-dc9n573rjlhs73fj58vg`, auto-syncs from `main`). Same pinned PoB2 WASM as the browser; exact parity on all fixtures.
- **Tests**: 39/39 Vitest tests passing across `core`, `engine`, `analyzer`, `calc-worker`, and `mcp`; 0 TypeScript errors across all 6 workspaces. See `VALIDATION_REPORT.md`.

## Cloudflare KV Setup for Live Trade Caching (`TRADE_CACHE`)
`/api/trade/leagues` and `/api/trade/search` work immediately without KV (graceful fallback), and automatically enable KV caching + shared rate-limit cooldown protection once `TRADE_CACHE` is bound:

1. Create the KV namespace via Wrangler CLI (or Cloudflare Dashboard → **Workers & Pages** → **KV**):
   ```bash
   npx wrangler kv namespace create TRADE_CACHE
   ```
2. Bind it in **Cloudflare Pages Dashboard**:
   - Open your `poe2-intelligence` Pages project → **Settings** → **Functions** → **KV namespace bindings**.
   - Click **Add binding** for Production (and Preview if desired):
     - **Variable name**: `TRADE_CACHE`
     - **KV namespace**: select `TRADE_CACHE`
   - (Optional) If deploying via CLI, uncomment `[[kv_namespaces]]` in `wrangler.toml` and paste your namespace `id`.
3. Trigger a redeploy (or push to `main`). `/api/trade/leagues` will cache live league & Divine/Exalted/Chaos rates for 600s, and `/api/trade/search` will cache public listing searches for 180s while enforcing official `X-Rate-Limit-*` / `Retry-After` cooldowns.
4. **Session Security**: Optional `POESESSID` pass-through is accepted strictly via the `X-PoE-Session-Id` request header, kept in browser memory only, and is never logged, stored in KV, or included in cache keys. If the official Trade API rate-limits or requires auth, users can immediately use the **Paste Trade Item Text** offline fallback tester in the **Trade & Upgrade ROI** tab.

## Render Calc Worker (deployed)
- **Deploys**: the Blueprint (`render.yaml`) auto-syncs on pushes to `main` that touch `services/calc-worker/**`, `packages/{core,engine}/**`, `apps/web/public/pob-calc/**`, `package-lock.json` or `render.yaml`.
- **URL**: Render added a `-5y7p` suffix to the service name, so the URL is `https://poe2-intelligence-calc-worker-5y7p.onrender.com`. The web default is `CALC_API_URL` in `apps/web/src/config.ts` (override with `VITE_CALC_API_URL` at build time). Saved browser settings that still point at the old guessed URL are migrated automatically.
- **Public, no token**: `WORKER_API_TOKEN` is unset because a public site cannot keep a token secret. Abuse control is admission control: per-IP in-flight (429), per-IP rate (429), global queue (503), `groups` gated (422), 45 s timeout (504). Set `WORKER_API_TOKEN` in the dashboard only for a private deployment.
- **Performance reality**: Free is 0.15 vCPU, about 9× slower than one desktop core (Monk calc 17.6 s vs 1.95 s). Hybrid mode's latency gate keeps heavy batch work in the browser unless the server is faster; Server-first mode always offloads (for low-RAM phones). For the server to beat a desktop browser, move to a plan with at least 1 full CPU.
- **Health checks**: `GET /health` reports `backend`, `pinCommit`, `engineReady`, `queueDepth`, `restarts`. A rising `restarts` count means calcs are hitting the timeout or the heap recycle limit.
- **Idle sleep**: Free services spin down after ~15 min idle; first request pays a cold start plus ~30 s engine boot.

## Using the Unified MCP Server Locally (8 Tools)
```bash
npm run build --workspace @poe2-intel/mcp
node apps/mcp/dist/index.js
```
Point Claude Desktop / Cursor / Gemini CLI MCP config at `node /path/to/POE2-Intelligence/apps/mcp/dist/index.js`. Includes `poe2_evaluate_trade_candidates` alongside decode, calc, audit, scenario, recommender, and passive tree tools.

## Future Stage 4 Ideas
- Optional Cloudflare D1 cross-device build library sync (Android ↔ Windows).
- Promote the Playwright smoke (hybrid gate, server-first routing, blocked-host fallback) into a GitHub Actions E2E suite.
- Multi-slot budget allocation solver (splitting a Divine budget across 2–3 bottleneck slots simultaneously).
