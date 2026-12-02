# AGENTS.md — Coding Agent Operating Rules for POE2 Intelligence

## Repository Boundaries
- **ONLY** modify files inside `Demonad112/POE2-Intelligence`. Never commit to or modify `POB2-workbench`, `POE2-MCP-V2`, `poe2-mcp2`, `disco-pob-calc`, or `PathOfBuilding-PoE2`.
- Never commit secrets, GitHub tokens, or private user build fixtures into this public repository.

## Calculation Authority Rules
1. **PoB2 is the sole numerical authority**: Never invent custom DPS, EHP, or Max Hit approximation formulas and present them as live calculations. All numeric outcomes must come from `@poe2-intel/engine` (pinned `disco-pob-calc` v0.23.1-1 WASM or an equivalent pinned native PoB2 runtime).
2. **Preserve PoB2 Stat Semantics**:
   - Keep `TotalDPS` (sustained), `CombinedDPS` (with DoT/culling), `AverageDamage` (`showAverage` per-use), and `FullDPS` (theoretical sum of ticked groups) distinct.
   - Distinguish `MaximumHitTaken` per damage type from `TotalEHP`.
   - Always label data provenance: `exported` | `live` | `auto-configured` | `scenario` | `recommended` | `unsupported`.
3. **Support Gem Rules**:
   - Never recommend Combo/Rage-consuming finisher supports (e.g. Culmination, Rageforged) on spammed main skills.
   - Exclude Lineage supports by default unless explicitly opted in.
4. **Lossless XML Round-Trip**:
   - All recommended PoB2 share codes must be produced via lossless XML splicing (`editBuild`) + zlib/base64url encoding (`encodePobCode`) and verified by recalculating the generated XML through the real PoB2 engine.

## Verification Commands
```bash
npm run build:packages
npm run typecheck
npm test
npm run build
```
Never claim tests, parity, or builds pass without running them and recording outputs in `VALIDATION_REPORT.md`.
