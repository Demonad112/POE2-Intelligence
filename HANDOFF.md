# Handoff Guide — POE2 Intelligence (v0.3.1 — live calc server)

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
