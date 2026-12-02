# Known Issues & Boundaries

1. **Licensing Clarification Needed Upstream**: `disco-pob-calc` and `POB2-workbench` do not currently declare an explicit `LICENSE` file; verify upstream PoB2 redistribution terms before public commercial launch.
2. **WASM Memory on Low-RAM Android Devices**: `disco-pob-calc` uses ~256–369 MB WASM memory (~531 MB for `{ groups: true }`). Optional Render hybrid routing (`services/calc-worker`) is available to offload heavy jobs.
3. **Live Trade Pricing**: Deferred to Stage 3 (Cloudflare Worker + KV) to avoid unverified or stale league prices.
