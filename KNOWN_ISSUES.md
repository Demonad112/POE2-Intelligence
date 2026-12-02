# Known Issues & Boundaries

1. **Licensing Clarification Needed Upstream**: `disco-pob-calc` and `POB2-workbench` do not currently declare an explicit `LICENSE` file; verify upstream PoB2 redistribution terms before public commercial launch.
2. **WASM Memory on Low-RAM Android Devices**: `disco-pob-calc` uses ~256–369 MB WASM memory (~531 MB for `{ groups: true }`). Optional Render hybrid routing (`services/calc-worker`) is available to offload heavy jobs.
3. **Official PoE2 Trade API Auth / Rate Limits**: Live `/api/trade/search` queries to `www.pathofexile.com/api/trade2/` may require an optional user-supplied `POESESSID` header (kept in memory only) or hit GGG IP rate limits. The **Paste Trade Item Text** offline fallback tester in the **Trade & Upgrade ROI** tab provides full PoB2 WASM DPS-per-Divine evaluation even when the live Trade API is rate-limited or auth-gated.
