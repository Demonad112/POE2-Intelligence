# Handoff Guide — POE2 Intelligence (Stage 1 & Stage 2 Complete — v0.2.0)

## Deployed & Verified Status
- **Live Site**: `https://poe2-intelligence.pages.dev/` (Cloudflare Pages, auto-redeploys on push to `main`).
- **Tests**: 13/13 Vitest tests passing across `core`, `engine`, `analyzer`, `calc-worker`, and `mcp`; 0 TypeScript errors across all 6 workspaces.

## Optional Render Worker Deployment (1-Click Blueprint)
1. In Render Dashboard → **New** → **Blueprint** → connect `Demonad112/POE2-Intelligence` (uses root `render.yaml` + `services/calc-worker/Dockerfile`).
2. Render auto-generates `WORKER_API_TOKEN` and sets `ALLOWED_ORIGINS=https://poe2-intelligence.pages.dev,http://localhost:5173`.
3. Copy your Render URL and `WORKER_API_TOKEN` into the **Engine Settings** button in the top bar of `poe2-intelligence.pages.dev`, click **Test Render Connection**, and pick **Hybrid Auto** or **Render First**.

## Using the Unified MCP Server Locally
```bash
npm run build --workspace @poe2-intel/mcp
node apps/mcp/dist/index.js
```
Point Claude Desktop / Cursor / Gemini CLI MCP config at `node /path/to/POE2-Intelligence/apps/mcp/dist/index.js`.

## Future Stage 3 Ideas
- Patch-verified live Trade Search & DPS-per-Divine ROI (via Cloudflare Worker + KV cache).
- Optional Cloudflare D1 cross-device build library sync (Android ↔ Windows).
- Playwright headless Chromium browser E2E suite in GitHub Actions.
