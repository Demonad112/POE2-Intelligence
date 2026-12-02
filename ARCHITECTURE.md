# System Architecture

## High-Level Pipeline

```text
[PoB2 Share Code / .txt / .xml / Sample Fixture]
                     │
                     ▼
        @poe2-intel/core (Decode, Validate, Typed Model, Lossless XML Edit, Encode)
                     │
                     ▼
        @poe2-intel/engine (CalcEngineAdapter -> BrowserWasmEngine | NodeWasmEngine | Future RemoteNative)
                     │   └─ Pinned disco-pob-calc v0.23.1-1 (PoB2 7d6f530, Lua 5.2 WASM)
                     ▼
        @poe2-intel/analyzer
          ├── Dual-Mode Report Builder (Beginner ↔ Pro explanations)
          ├── Build Auditor (Resists/OverCap, Max Hit, EHP, Sustain, Config, Affix Tiers)
          ├── Boss Readiness Matrix (T15 / Pinnacle / Uber thresholds + live enemyIsBoss)
          ├── Scenario Engine (Boss presets, Enemy level, Config overrides, Gem & Mod what-ifs)
          └── Recommended PoB2 Code Generator (Live trials -> editBuild -> encodePobCode -> round-trip verify)
                     │
                     ▼
        apps/web (Vite + React 19 + TypeScript + Tailwind CSS v4 -> Cloudflare Pages / Workers)
          └── Local-first IndexedDB/localStorage Library, Notes, Side-by-Side Diff, MD/JSON Export
```

## Package Contracts

### 1. `@poe2-intel/core`
- `decodePobInput(input)`: Accepts PoB2 share codes, raw `<PathOfBuilding2>` XML, or `.txt` file content; validates structure and returns `{ xml, code, format, model }`.
- `encodePobXml(xml)`: Deflates and base64url-encodes XML into a standard PoB2 import code.
- `editBuildXml(xml, edits, options)`: Lossless string-splice XML mutations (`setConfig`, `setMod`, `addMod`, `removeMod`, `setItem`, `addGem`, `removeGem`, `setGem`, `setGroup`).
- Provenance model: Every metric and recommendation carries `source: 'exported' | 'live' | 'auto-configured' | 'scenario' | 'recommended' | 'unsupported'`.

### 2. `@poe2-intel/engine`
- `CalcEngineAdapter` interface:
  - `init(opts)`
  - `calc(codeOrXml, opts)`
  - `setConfig(opts)`
  - `setFullDps(indexes, opts)`
  - `measure(specs)`
  - `getStatus()`
- `NodeWasmEngine`: Boots `apps/web/public/pob-calc/` in Node.js via MEMFS for Vitest parity/integration tests and future MCP server consumption.
- `BrowserWasmEngine`: Wraps same-origin `/pob-calc/pob-calc.js` Web Worker with download/unpack progress reporting and fatal-error auto-recovery.

### 3. `@poe2-intel/analyzer`
- `analyzeBuild(model, calcResult, options)`: Produces a complete `BuildIntelligenceReport` containing:
  - Normalized DPS summary (`TotalDPS`, `CombinedDPS`, `FullDPS`, `AverageDamage`, `showAverage`, `Speed`, `CritChance`, `CritMultiplier`, `HitChance`)
  - Normalized Defense summary (`Life`, `EnergyShield`, `Mana`, `Spirit`, `TotalEHP`, per-type `MaximumHitTaken`, resists & overcap, evade/block/armour)
  - Severity-ranked `AuditFinding[]` with **both** `beginner` (plain English + action) and `pro` (exact formula/threshold + stat telemetry) views
  - `BossReadinessMatrix` (T15 Map Boss, Pinnacle Boss, Uber Pinnacle Boss)
  - `SkillGroupReport[]`, `EquipmentAudit[]` (with affix tiers), and `ConfigAudit`
- `runScenario(engine, baseXml, scenarioRequest)`: Executes controlled config, boss preset, gem, or item-mod changes through the real PoB2 engine and returns exact `StatDelta` comparisons while keeping the baseline immutable.
- `generateRecommendedBuild(engine, baseXml, model, baseCalc, options)`:
  - Evaluates candidate improvements via real PoB2 calculations (e.g., validated auto-config normalization, targeted resistance/life/ES/damage item-mod upgrades, and valid non-Lineage support gem additions respecting Sustained vs Finisher rules).
  - Applies only measured positive-gain edits via `editBuildXml`.
  - Encodes the upgraded XML into a valid PoB2 share code (`encodePobXml`) and verifies round-trip recalculation.
  - Returns `{ recommendedCode, recommendedXml, baselineStats, recommendedStats, deltas, appliedChanges[] }` where each change includes both Beginner and Pro reasons.

### 4. `apps/web` (Cloudflare Pages / Workers Ready)
- Static SPA built with Vite + React 19 + TypeScript + Tailwind CSS v4.
- Same-origin runtime assets in `public/pob-calc/` with `public/_headers` setting `Cache-Control: public, max-age=31536000, immutable` on hashed `.pack.gz` files.
- Responsive dark graphite-and-brass UI designed for Android mobile and Windows desktop.
