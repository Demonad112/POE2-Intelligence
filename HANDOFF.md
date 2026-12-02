# Handoff Guide — POE2 Intelligence (Stage 1, Stage 2 & Stage 3 Complete — v0.3.0)

## Deployed & Verified Status
- **Live Site**: `https://poe2-intelligence.pages.dev/` (Cloudflare Pages, auto-redeploys on push to `main`).
- **Tests**: 16/16 Vitest tests passing across `core`, `engine`, `analyzer`, `calc-worker`, and `mcp`; 0 TypeScript errors across all 6 workspaces and Cloudflare Pages Functions.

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

## Optional Render Worker Deployment (1-Click Blueprint)
1. In Render Dashboard → **New** → **Blueprint** → connect `Demonad112/POE2-Intelligence` (uses root `render.yaml` + `services/calc-worker/Dockerfile`).
2. Render auto-generates `WORKER_API_TOKEN` and sets `ALLOWED_ORIGINS=https://poe2-intelligence.pages.dev,http://localhost:5173`.
3. Copy your Render URL and `WORKER_API_TOKEN` into the **Engine Settings** button in the top bar of `poe2-intelligence.pages.dev`, click **Test Render Connection**, and pick **Hybrid Auto** or **Render First**.

## Using the Unified MCP Server Locally (8 Tools)
```bash
npm run build --workspace @poe2-intel/mcp
node apps/mcp/dist/index.js
```
Point Claude Desktop / Cursor / Gemini CLI MCP config at `node /path/to/POE2-Intelligence/apps/mcp/dist/index.js`. Includes `poe2_evaluate_trade_candidates` alongside decode, calc, audit, scenario, recommender, and passive tree tools.

## Future Stage 4 Ideas
- Optional Cloudflare D1 cross-device build library sync (Android ↔ Windows).
- Playwright headless Chromium browser E2E suite in GitHub Actions.
- Multi-slot budget allocation solver (splitting a Divine budget across 2–3 bottleneck slots simultaneously).
