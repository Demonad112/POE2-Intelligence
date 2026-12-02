# Known Issues & Boundaries

1. **Licensing Clarification Needed Upstream**: `disco-pob-calc` and `POB2-workbench` do not currently declare an explicit `LICENSE` file in their repositories, and `PathOfBuilding-PoE2` uses upstream PoB licensing. Verify redistribution terms before public commercial launch.
2. **WASM Memory Footprint on Low-RAM Android Devices**: `disco-pob-calc` uses ~256–369 MB WASM memory (~531 MB when computing `{ groups: true }`). Full-group recalculation (`groups: true`) is therefore opt-in on demand rather than automatic on import.
3. **Passive Tree XML Edits**: `disco-pob-calc/web/build-edit.mjs` supports `setMod`, `addMod`, `removeMod`, `setItem`, `addGem`, `removeGem`, `setGem`, `setGroup`, and `setConfig`, but does not yet mutate passive tree node lists (`<Tree><Spec nodes="..."/>`). Passive tree optimization in Stage 1 inspects allocated nodes and recommends targets; XML passive mutation is slated for Stage 2.
4. **Live Trade Pricing**: Not included in Stage 1 to avoid unverified or stale league prices; planned for Stage 2 via a Cloudflare Worker proxy.
