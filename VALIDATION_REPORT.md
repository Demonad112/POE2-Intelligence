# Validation Report (2026-12-02)

All checks below were executed directly against the `POE2-Intelligence` monorepo using real PoB2 v0.23.1 WebAssembly execution (`disco-pob-calc` v0.23.1-1, commit `7d6f530cbdab20389ff8bc6ba97a37ac27f74e41`).

## 1. Runtime Integrity Verification
- **Artifact**: `pob-calc-7d6f530cbdab20389ff8bc6ba97a37ac27f74e41.tar.gz`
- **Verified SHA-256**: `82507c9d9d1b3e19c0b5d39fe959390cd695f21c94abde6567b90126e696a031` (exact match)
- **Node WASM Cold Boot**: `2,594 ms` (`pobVersion: 0.23.1`, `pinCommit: 7d6f530cbd`)

## 2. Typecheck & Production Build
- `npm run build:packages` — **PASS** (`@poe2-intel/core`, `@poe2-intel/engine`, `@poe2-intel/analyzer`)
- `npm run typecheck` — **PASS** (0 TypeScript errors across all 4 workspaces including `@poe2-intel/web`)
- `npm run build` — **PASS** (Vite 5.4.21 built `apps/web/dist` in `3.12 s`: `index.html` 0.76 kB, CSS 21.55 kB / 4.47 kB gzip, JS 275.12 kB / 84.66 kB gzip; `_headers`, `pob-calc/`, and `samples/` present)

## 3. Automated Test & Real PoB2 Parity Suite (`npm test`)
| Workspace | Test File | Result | Verified Behaviors |
|---|---|---|---|
| `@poe2-intel/core` | `test/codec.test.ts` | **4 / 4 PASS** (`222 ms`) | Decodes Monk Unconfigured, Monk Configured, Blood Mage Comet; lossless XML↔code round-trip; `.txt` comment extraction & malformed input rejection; lossless `setConfig` XML edit |
| `@poe2-intel/engine` | `test/engine-parity.test.ts` | **2 / 2 PASS** (`22.5 s`) | Matches PoB2 v0.23.1 desktop oracle (`TotalDPS`, `CombinedDPS`, `Life`, `EnergyShield`, `TotalEHP` within `1e-4` rel tolerance) across all 3 real fixtures; verifies `enemyIsBoss: 'Uber'` (~-70% DPS) and `'None'` (+12.9% DPS) controlled overrides |
| `@poe2-intel/analyzer` | `test/analyzer-e2e.test.ts` | **3 / 3 PASS** (`31.6 s`) | Beginner & Pro reports + Boss Readiness Matrix + Markdown export; Uber Pinnacle Scenario Lab with exact deltas & re-encoded PoB2 code; **round-trip verified Recommended PoB2 Code Generator** producing positive DPS & EHP gains with Beginner/Pro rationales |

## 4. Measured Reference Fixture Highlights (Live PoB2 v0.23.1 WASM)
- **`monk-unconfigured`**: Baseline `113,587` TotalDPS → Auto-Configured `348,385` TotalDPS (`8` verified applied toggles, `6` suggested, `534` catalog entries), `19,999` TotalEHP (`1,494` Life, `2,827` ES).
- **`monk-configured`**: `420,111` TotalDPS, `420,815` CombinedDPS, `20,452` TotalEHP.
- **Uber Pinnacle Override (`enemyIsBoss: 'Uber'`)**: `348,385` → `104,594` TotalDPS (`-69.98%`), Fire Max Hit `18,482` → `15,682` (`-15.15%`).

## 5. Not Yet Executed (Deferred to Deployment / Stage 2)
- Live browser E2E test on physical Android / Windows Chrome against deployed Cloudflare Pages URL (Cloudflare Pages setup is next).
- Native LuaJIT remote worker & MCP server (`@poe2-intel/mcp`).
