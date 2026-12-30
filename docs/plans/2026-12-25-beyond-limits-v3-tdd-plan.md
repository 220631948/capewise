<!--
FILE: docs/plans/2026-12-25-beyond-limits-v3-tdd-plan.md
PURPOSE: PRAR-X Level A TDD implementation plan for Beyond Limits Cycle 3 — Live CoCT
         Development Pipeline (ODP_SPLIT_11/1,2), Electrical Grid Capacity (ODP_SPLIT_12/36,37),
         and Real Zero-Cost Sentinel-2 COG Spectral Engine (NDVI/NDWI/NBR + SCL cloud masking).
LAST-VERIFIED: 2026-12-26 (IMPLEMENTED & VERIFIED LOCALLY on feat/beyond-limits-v3-grid-pipeline-cog @ 5012dae5)
AUTHORITY: High (Implementation Plan — IMPLEMENTED & VERIFIED LOCALLY).
CHANGE NOTES:
  - 2026-12-25: Authored following /plan + /grill-me interview (decisions QDR-138..QDR-146).
  - 2026-12-26: Resolved EGM Goldfish audit (6 Blockers + 8 Majors), implemented Phases 1-4, verified live CoCT/Element84 probes, dist-bundle isolation, CJS smoke, and quality/security/doc gates.
-->

# Beyond Limits Cycle 3 — Live Development Pipeline, Grid Capacity & Sentinel-2 COG Engine: PRAR-X TDD Implementation Plan

> **Status:** `IMPLEMENTED & VERIFIED LOCALLY` — see [Cycle 3 Evolution Report](../beyond-limits/2026-12-25-beyond-limits-v3-evolution-report.md)
> **Governing Handbook:** [AGENTS.md](../../AGENTS.md) (`AGENTS.md → "Quality gates"`, `AGENTS.md → "GIS & Projection Mandates"`, `AGENTS.md → "Design System & Token Contract"`)
> **Prior Cycles:** [Cycle 1 Evolution Report](../beyond-limits/2026-11-30-beyond-limits-evolution-report.md) · [Cycle 2 Evolution Report](../beyond-limits/2026-12-06-beyond-limits-v2-evolution-report.md)
> **Supporting Research:** [CW-NF-002 Competitor Benchmark](../research/2026-12-06-cw-nf-002-competitor-benchmark.md) · [CW-NF-003 CoCT ODP Rights Audit](../research/2026-12-06-cw-nf-003-opendata-rights-audit.md) · [Beyond Limits Task Backlog](../planning/BEYOND-LIMITS-TASKS.md)
> **Implemented Branch:** `feat/beyond-limits-v3-grid-pipeline-cog` in `.worktrees/beyond-limits-v3` off `origin/master` (`c5777571`)

> **EGM Goldfish Audit Resolutions Applied During Execution:**
> - Used valid `RegistryLayerCategory` values (`'zoning'` for BDM/LUM pipeline, `'infrastructure'` for electricity Tx/Dx) instead of invalid `'planning'`.
> - Kept `geotiff` strictly server-only (no `Pool` worker, removed unsupported `blockSize` from `RemoteSourceOptions`), verified `0` matches in `dist/assets/*.js` and clean CJS `dist/server.cjs` boot.
> - Replaced clamping reflectance encoding in `createCogReflectanceSampler` with exact `0.25 * (1 ± ndvi)` encoding and wired `customReflectanceSampler` + `failClosedOnUnavailable: true` into `server.ts`.
> - Preserved `DATA-030` at `REVIEW` / `reviewRequired: true`, kept `onToggleLayer` rendered in unmeasured `NdviVegetationCard`, relaxed `cycle2.test.ts` tool-count check (`=== 19` → `>= 19`), and wired all 3 new test files into `package.json` `test:quality`.

---

## 1. Executive Summary & Mission Scope

Beyond Limits Cycle 3 extends CapeWise beyond Cycles 1–2 with **two end-to-end, zero-paid-infra capability verticals** grounded in live City of Cape Town open data and live Copernicus Sentinel-2 Cloud Optimized GeoTIFFs (COGs), plus a consolidated Cycle 3 evolution report and release-exposure audit:

1. **Vertical 1 — Live Municipal Development Pipeline & Electrical Grid Capacity (`DATA-031`, `DATA-032`):** Joins live CoCT **Submitted BDM Cases** (`ODP_SPLIT_11/FeatureServer/1`), **Submitted Land Use Cases** (`ODP_SPLIT_11/FeatureServer/2`), **Electricity Transmission Capacity** (`ODP_SPLIT_12/FeatureServer/36`), and **Electricity Distribution Capacity** (`ODP_SPLIT_12/FeatureServer/37`) across pure TS services, authenticated Express routes, `agent-core` tools, Parcel Drawer cards in `ParcelPlanningTab` (with interactive `100m` / `250m` default / `500m` nearby-radius selector), and four default-off `rights: 'approved'` layers in `mapLayerRegistry.ts`.
2. **Vertical 2 — Real Zero-Cost Sentinel-2 COG Spectral Engine (NDVI, NDWI, NBR + SCL Cloud Mask):** Uses pure-Node HTTP Range reads via `geotiff` (MIT, server-only) and pure-TS WGS84 (`EPSG:4326`) → UTM (`EPSG:32734`) projection to compute real measured **NDVI**, **NDWI**, and **NBR** with `SCL` cloud/shadow exclusion and dynamic `raster:bands` radiometric calibration (`scale: 0.0001`, `offset: -0.1`). Eliminates both the fake hardcoded defaults in `NdviVegetationCard.tsx` and the legacy `s2:vegetation_percentage` reflectance heuristic on `/api/context/earth-observation`.
3. **Deliverables A–H, Decision Records & Release Audit:** Produces the Cycle 3 Evolution Report, reconciles `BEYOND-LIMITS-TASKS.md`, records `QDR-138`–`QDR-146` in `DECISION-RECORDS.md`, syncs tool/route inventories, and audits `dist/index.html` and `dist/server.cjs` with `rea audit-release-exposure` and `craft-anything-cli`.

No South African competitor benchmarked in [CW-NF-002](../research/2026-12-06-cw-nf-002-competitor-benchmark.md) unifies DMS 2015 zoning rights, live municipal BDM/LUM application pipelines, substation MVA grid capacity, and measured Sentinel-2 spectral indices on one parcel.

---

## 2. Verified Baseline (`origin/master` @ `c5777571`) & Live 2026-12-25 Probe Evidence

### 2.1 Verified Codebase State

| Surface | Verified Fact | Evidence |
|---|---|---|
| Cycle 1 (`DATA-021`) | Building Plan Approvals precedent vertical shipped (service, route, drawer card, client adapter) | [2026-11-30 Evolution Report](../beyond-limits/2026-11-30-beyond-limits-evolution-report.md) |
| Cycle 2 (`DATA-022`) | Live HPOZ adapter (`ODP_SPLIT_3/3`, 42 polygons), 19-tool `agent-core` registry, `parcel_due_diligence` DAG, `licence-gate.mjs` parity | [2026-12-06 Evolution Report](../beyond-limits/2026-12-06-beyond-limits-v2-evolution-report.md), [registry.ts](../../src/agent-core/tools/registry.ts) |
| Map Layer Rights | 65 layers total: `4` approved (`erf_boundaries`, `split_zoning`, `sectional_units`, address points), `1` restricted (`zoning_dms`), `60` unverified (fail-closed) | [mapLayerRegistry.ts](../../src/registry/mapLayerRegistry.ts), [licence-gate.mjs](../../scripts/quality/licence-gate.mjs) |
| Spectral Tool | `stacSentinelNdviTool` still hardcodes `indexComputed: false` (no pixel sampling) | [stacSentinelNdvi.ts](../../src/agent-core/tools/stacSentinelNdvi.ts) |
| Spectral UI Defect | `NdviVegetationCard.tsx` defaults to fake `+0.42`, `2026-10-28`, `2.4%`, `0.38` and footer includes internal marker `(PBI-054)`; `EnvironmentTab.tsx` mounts bare `<NdviVegetationCard />` | [NdviVegetationCard.tsx](../../src/components/environmental/NdviVegetationCard.tsx), [EnvironmentTab.tsx](../../src/components/map/drawer/EnvironmentTab.tsx) |
| Legacy EO Heuristic | `StacSentinelProvider.getParcelObservation()` estimates reflectance from whole-scene `s2:vegetation_percentage` when no `customReflectanceSampler` is passed | [StacSentinelProvider.ts](../../src/services/geospatialProviders/StacSentinelProvider.ts) |
| Build & Exposure | `dist/index.html` and `dist/server.cjs` exist locally; `rea` 7.1.0 and `craft-anything-cli` 0.4.0 available; `.map` sourcemaps must not be deployed publicly | Baseline `rea audit-release-exposure` run 2026-12-25 |
| Dirty Root Checkout | `main` has uncommitted `playwright` diff in `package.json` / `package-lock.json` — preserved untouched | `git status -sb` |

### 2.2 Live Upstream Probes (2026-12-25)

| Upstream Endpoint | Observed Response | Verified Schema / Metadata | Operational Consequence |
|---|---|---|---|
| `esapqa.capetown.gov.za` `ODP_SPLIT_11/1,2`, `12/36,37` | `HTTP 503 Service Unavailable` | Unavailable during probe window | Never rely on `esapqa` as sole primary host |
| `citymaps.capetown.gov.za` `ODP_SPLIT_11/1` | `HTTP 200 OK` (`esriGeometryPoint`, `maxRec: 2000`) | `OBJECTID`, `SL_PSRM_CASE_KEY`, `CASE_CAT`, `CASE_TYPE`, `CASE_STS`, `UPD_DATE`, `SL_LAND_PRCL_SG_KEY` | Raw `f=json` returned `wkid: 102100` (`EPSG:3857`) — MUST force `inSR=4326&outSR=4326&f=geojson` |
| `citymaps.capetown.gov.za` `ODP_SPLIT_11/2` | `HTTP 200 OK` (`esriGeometryPoint`, `maxRec: 2000`) | Same 7 fields (`CASE_CAT: "LUM"`) | Verified `outSR=4326&f=geojson` returns `[lng, lat]` WGS84 points |
| `citymaps.capetown.gov.za` `ODP_SPLIT_12/36` | `HTTP 200 OK` (`esriGeometryPolygon`, `maxRec: 2000`) | `OBJECTID`, `Status`, `GlobalID`, `Voltage_kV`, `Instld_MVA`, `NumSpreBkr`, `Year`, `Substation`, `Shape__Area`, `Shape__Length` | 132kV/66kV switching station availability polygons; note occasional TLS handshake timeouts under parallel bursts |
| `citymaps.capetown.gov.za` `ODP_SPLIT_12/37` | `HTTP 200 OK` (`esriGeometryPolygon`, `maxRec: 2000`) | `OBJECTID`, `MAINSUBSTATION`, `VOLTAGE`, `Instld_MVA`, `Firm_MVA`, `Firm`, `Spare`, `Trfr`, `NumSpreBkr`, `TX_DX`, `I3ph_kA1`, `I1ph_kA1`, `I3ph_kA2`, `I1ph_kA2`, `BS1`–`BS3`, `SpreBkrBBA/B/C`, `Year` | Main substation footprints; use `returnGeometry=false` + TTL cache + sequential fallback (`citymaps` → `esapqa`) |
| Element84 STAC `S2B_34HBH_20261225_0_L2A` | `HTTP 200 OK` (`cloud: 0.0155%`, `proj:epsg: 32734`) | `red`/`nir`/`green` (`B04`/`B08`/`B03`, 10m, `uint16`, `scale: 0.0001`, `offset: -0.1`, `nodata: 0`); `swir22` (`B12`, 20m, same scale/offset); `scl` (`SCL`, 20m, `uint8`, `nodata: 0`) | Omitting `offset: -0.1` biases NDVI downward — read `scale`, `offset`, `nodata` dynamically from `raster:bands[0]` |

---

## 3. Locked Design Decisions (`QDR-138`–`QDR-146`)

These decisions will be appended to [DECISION-RECORDS.md](../engineering/DECISION-RECORDS.md) during Phase 6 (not modified during `PLAN_DRAFT`):

| ID | Topic | Selected Decision |
|---|---|---|
| `QDR-138` | Mission Thrust | Full Cycle 3: targeted research + updated evolution blueprint + 2 end-to-end verticals on a feature branch |
| `QDR-139` | Flagship Verticals | Vertical 1 (Live CoCT BDM/LUM Pipeline + Electrical Grid Capacity) + Vertical 2 (Real Zero-Cost Sentinel-2 COG Spectral Engine) |
| `QDR-140` | COG Backend | Pure-Node HTTP Range COG sampler via `geotiff` (MIT) + pure-TS WGS84 → UTM 34S math; server-only (never in client bundles); `TITILER_URL` route preserved |
| `QDR-141` | Integration & Data-Rights | Full vertical stack: domain services, Express routes, `agent-core` (19 → 21 tools, `parcel_due_diligence` ≤ 8 steps within `MAX_STEPS = 8`, `LLM_PLANNER_SYSTEM_PROMPT` 1:1 sync), Drawer cards, `08-licence-registry.json` (`DATA-031`/`DATA-032`), `mapLayerRegistry.ts` (`rights: 'approved'`) |
| `QDR-142` | Research & REA Scope | Targeted clean-room research + live CoCT/STAC probing + `rea audit-release-exposure` & `craft-anything-cli` bundle inspection on `dist/` |
| `QDR-143` | Workspace & Sync | Isolated git worktree `.worktrees/beyond-limits-v3` on `feat/beyond-limits-v3-grid-pipeline-cog` off `origin/master`; `main` untouched; in-repo tracking only |
| `QDR-144` | Execution Gate | Write Implementation Plan artifact + this repo TDD plan file first, then pause for approval before app code edits |
| `QDR-145` | Spectral Auth & Legacy Heuristic | Public rate-limited `GET /api/raster/stac/sample` (`mapsLimiter`) + server-only `customReflectanceSampler` injected into `/api/context/earth-observation` in `server.ts` |
| `QDR-146` | Drawer UX & Pipeline Radius | Mount both `DevelopmentPipelineSection` (interactive `100m` / `250m` default / `500m` selector) and `GridCapacitySection` in `ParcelPlanningTab` beneath `DevelopmentPrecedentSection` |

---

## 4. Architecture & Data Flow

```mermaid
flowchart LR
    subgraph External["External Open Data (Zero Paid Infra)"]
        ODP11["CoCT ODP_SPLIT_11/1,2 (BDM and LUM; citymaps primary, esapqa fallback)"]
        ODP12["CoCT ODP_SPLIT_12/36,37 (132kV Tx and Main Sub Dx; citymaps primary, esapqa fallback)"]
        STAC["Element84 Earth Search STAC (sentinel-2-l2a)"]
        COG["Sentinel-2 L2A COGs (B04, B08, B03, B12, SCL via HTTP 206 Range Reads)"]
    end

    subgraph Domain["Pure TS Domain Layer (No Express or Firebase)"]
        PipeSvc["developmentPipelineService.ts (Key + Proximity Split + 10m TTL Cache)"]
        GridSvc["gridCapacityService.ts (Point-in-Polygon + Eskom Caveat + 15m TTL Cache)"]
        CogSvc["sentinelCogSampler.ts + utmProjection.ts (geotiff fromUrl + UTM 34S + SCL Mask)"]
    end

    subgraph Surfaces["CapeWise Runtime Surfaces"]
        Routes["Express 5 Routes (server.ts): development-pipeline, grid-capacity, stac/sample, context/earth-observation"]
        Agent["agent-core (21 Tools, MAX_STEPS=8): development_pipeline, grid_capacity, stac_sentinel_ndvi"]
        Drawer["RightDetailDrawer: ParcelPlanningTab (Pipeline + Grid) and EnvironmentTab (Real Spectra)"]
        Registry["mapLayerRegistry.ts + 08-licence-registry.json (DATA-031, DATA-032)"]
    end

    ODP11 --> PipeSvc
    ODP12 --> GridSvc
    STAC --> CogSvc
    COG --> CogSvc

    PipeSvc --> Routes
    PipeSvc --> Agent
    GridSvc --> Routes
    GridSvc --> Agent
    CogSvc --> Routes
    CogSvc --> Agent

    Routes --> Drawer
    ODP11 -.-> Registry
    ODP12 -.-> Registry
```

---

## 5. TDD Execution Phases (Red → Green → Refactor)

### Phase 0 — Isolated Worktree & Dependency Setup
- Run `git fetch --all --prune && git worktree add -b feat/beyond-limits-v3-grid-pipeline-cog .worktrees/beyond-limits-v3 origin/master`.
- Inside `.worktrees/beyond-limits-v3`: run `npm install geotiff` and check `npm run learn:status`.
- **Exit criterion:** Clean worktree off `origin/master`, `geotiff` listed in worktree `package.json`, root `main` untouched.

### Phase 1 — Data-Rights Registry & Map Layer Registry (`DATA-031`, `DATA-032`)
- **Red:** Write licence-gate assertions in `scripts/pbi-beyond-limits.cycle3.test.ts` expecting `DATA-031` and `DATA-032` in `08-licence-registry.json` and 4 new default-off layers in `mapLayerRegistry.ts`.
- **Green:**
  - Edit `docs/planning/08-licence-registry.json`: add `DATA-031` (`ODP_SPLIT_11/1,2`), `DATA-032` (`ODP_SPLIT_12/36,37`), both `city-owned` / `permitted-with-attribution` / `reviewRequired: false`; update `DATA-030` notes with direct COG sampling terms; bump `lastUpdated` to `2026-12-25`.
  - Edit `src/registry/mapLayerRegistry.ts`: add `bdm_submitted_cases`, `lum_submitted_cases`, `electricity_transmission_capacity`, `electricity_distribution_capacity` (`defaultVisible: false`, `visible: false`, `rights: 'approved'`, matching `licenceDatasetId`).
- **Verify:** `node scripts/quality/licence-gate.mjs` exits `0`; existing `symbologyExpressions.test.ts` stays green.

### Phase 2 — Vertical 1: Live Development Pipeline & Electrical Grid Capacity
- **Red:** Add contract tests in `scripts/pbi-beyond-limits.cycle3.test.ts`, `src/components/planning/__tests__/DevelopmentPipelineCard.unit.test.ts`, and `src/components/infrastructure/__tests__/GridCapacityCard.unit.test.ts`:
  - Null-Island `[0, 0]` rejection and WGS84 bounds enforcement.
  - Exact `SL_LAND_PRCL_SG_KEY` parcel match vs `NEARBY_CONTEXT` separation (no neighbor leakage into `parcelCases`).
  - Sequential failover (`citymaps` 503/timeout → `esapqa` 200), partial upstream failure (`partialWarning`), `NO_ACTIVE_CASES_RECORDED` vs `UPSTREAM_UNAVAILABLE`, and TTL cache hit.
  - `ODP_SPLIT_12/36` & `/37` attribute mapping (`Substation`, `Voltage_kV`, `Instld_MVA`, `Firm_MVA`, `Firm`, `Spare`, `Trfr`, `NumSpreBkr`, `TX_DX`, `I3ph_kA1/2`, `Year`), `NO_MAPPED_CAPACITY_ZONE` Eskom supply-area caveat.
  - Express routes `401` (unauthenticated), `400` (bad input), `502`/`504` (upstream unavailable), `200` (success).
  - SSR card assertions across all evidence states with negation-aware zero-clearance-badge guards.
- **Green:**
  - Create `src/types/developmentPipeline.ts`, `src/services/planning/developmentPipelineService.ts`, `src/server/routes/developmentPipelineRoutes.ts`, `src/services/planning/developmentPipelineClient.ts`.
  - Create `src/types/gridCapacity.ts`, `src/services/infrastructure/gridCapacityService.ts`, `src/server/routes/gridCapacityRoutes.ts`, `src/services/infrastructure/gridCapacityClient.ts`.
  - Create `src/components/planning/DevelopmentPipelineCard.tsx` + `DevelopmentPipelineSection.tsx` (with `100m` / `250m` default / `500m` selector) and `src/components/infrastructure/GridCapacityCard.tsx` + `GridCapacitySection.tsx` (10 UI states, `surface-50..900` / `primary-*` / `state-*` / `focus-ring`, min-44px targets, zero governance markers).
  - Modify `src/components/planning/ParcelPlanningTab.tsx`: mount both sections directly beneath `DevelopmentPrecedentSection`.

### Phase 3 — Vertical 2: Real Zero-Cost Sentinel-2 COG Spectral Engine
- **Red:** Add tests in `scripts/pbi-beyond-limits.cycle3.test.ts` and update `src/components/environmental/__tests__/NdviVegetationCard.unit.test.ts`:
  - `wgs84ToUtm` accuracy at Cape Town reference `[18.4241, -33.9249]` (`EPSG:32734`), out-of-range / Null-Island / non-UTM rejection.
  - `utmBboxToPixelWindow` hard `<= 64×64` pixel cap.
  - Dynamic `raster:bands` calibration (`dn === nodata ? null : dn * scale + offset`, verifying `offset: -0.1` shifts reflectance accurately vs baseline 03.xx `offset: 0`).
  - `SCL` masking (valid `{2,4,5,6,7}`, excluded `{0,1,3,8,9,10,11}`) with 20m → 10m upsampling and 2×2 `B08` averaging onto 20m `B12`.
  - Exact `NDVI`, `NDWI`, `NBR` statistics (`mean`, `min`, `max`, `p25`, `p75`, `validPixels`).
  - SSRF rejection of non-allowlisted COG URLs via `validateNdviAssetUrl()`.
  - Fail-closed `indexComputed: false` when 100% cloud-masked or COG read fails.
  - `NdviVegetationCard` renders measured NDVI/NDWI/NBR AND bare `<NdviVegetationCard />` renders unmeasured state (zero `+0.42`, `2026-10-28`, `2.4%`, `0.38` defaults, zero `(PBI-054)` marker).
- **Green:**
  - Create `src/services/earthObservation/utmProjection.ts` and server-only `src/services/earthObservation/sentinelCogSampler.ts` (`geotiff` `fromUrl` with `{ allowFullFile: false, blockSize: 65536 }`, `tiff.close()` in `finally`, 15-min TTL + single-flight cache, injectable `readBandWindow`, `createCogReflectanceSampler()`).
  - Modify `src/types/earthObservation.ts`, `src/services/earthObservation/ndviService.ts`, `src/server/routes/ndviRoutes.ts` (add `GET /api/raster/stac/sample` public under `mapsLimiter`, `Cache-Control: public, max-age=3600` on `indexComputed: true`, `no-store` on unavailable/error; keep `/ndvi` and `/tiles` intact for `scripts/pbi054.ndvi.test.ts`).
  - Create `src/services/earthObservation/spectralSampleClient.ts` and `src/components/environmental/SpectralVegetationSection.tsx` (10 UI states, `AbortController` cleanup).
  - Modify `src/components/environmental/NdviVegetationCard.tsx` and `src/components/map/drawer/EnvironmentTab.tsx` (replace bare `<NdviVegetationCard />`).

### Phase 4 — GeoAI `agent-core` Expansion (19 → 21 Tools) & `server.ts` Mounts
- **Red:** Add 21-tool parity and DAG tests in `scripts/pbi-beyond-limits.cycle3.test.ts` (`REGISTERED_TOOL_NAMES.size === 21`, 100% `LLM_PLANNER_SYSTEM_PROMPT` coverage, `validateDagPlan` pass on `development_pipeline`, `grid_capacity`, `spectral_vegetation`, and 8-step `parcel_due_diligence`); update `scripts/pbi-beyond-limits.cycle2.test.ts` line 208 (`size >= 19`).
- **Green:**
  - Create `src/agent-core/tools/developmentPipeline.ts` and `src/agent-core/tools/gridCapacity.ts` (return valid Tier-1 `UPSTREAM_UNAVAILABLE` `ToolResult` on upstream errors so composite DAGs never abort).
  - Modify `src/agent-core/tools/stacSentinelNdvi.ts` (real COG sampling with fail-closed `indexComputed: false` fallback; direct server-side egress declaration).
  - Modify `src/agent-core/types.ts`, `src/agent-core/tools/registry.ts`, `src/agent-core/planner/deterministicPlanner.ts`, `src/agent-core/planner/llmPlanner.ts`.
  - Modify `src/components/agent/UnifiedIntelligenceRail.tsx` (quick-prompt presets).
  - Modify `server.ts`: mount `createDevelopmentPipelineRouter(requireAuth())` and `createGridCapacityRouter(requireAuth())` under `mapsLimiter`, and inject `createCogReflectanceSampler()` into `/api/context/earth-observation` (`contextRouteDeps.stacProvider`) so `s2:vegetation_percentage` heuristic is retired server-side without importing `geotiff` in client code.

### Phase 5 — Verification, Live Smoke Probes & REA Exposure Audit
- Run all automated gates listed in Section 7 (checking non-zero test counts and zero `EPERM` per `.agents/skills/quality-gates/SKILL.md`).
- Run live read-only Sentinel-2 COG probe (Green Point `[18.408, -33.910]` vs Kirstenbosch `[18.432, -33.988]`) and live `citymaps.capetown.gov.za` smoke probes.
- Run `rea audit-release-exposure dist/index.html --json`, `rea audit-release-exposure dist/server.cjs --json`, and `craft-anything-cli` bundle inspection.
- Run read-only GIS-invariants and token-compliance checks on the final diff.

### Phase 6 — Deliverables A–H, Decision Records & Completion Protocol
- Create `docs/beyond-limits/2026-12-25-beyond-limits-v3-evolution-report.md` (Deliverables A–H).
- Update [BEYOND-LIMITS-TASKS.md](../planning/BEYOND-LIMITS-TASKS.md), [DECISION-RECORDS.md](../engineering/DECISION-RECORDS.md) (`QDR-138`–`QDR-146`), `docs/agent/mcp-tool-inventory.md`, `docs/engineering/domains/agent-core.md`, `docs/security/route-auth-inventory.md`, and `docs/specifications/evidence/endpoints.tsv`.
- Dispatch `docs-writer` sync and record gitignored `.ai-memory/<timestamp>-antigravity-beyond-limits-v3.md`.

---

## 6. Exact File Inventory

| Action | Path | Layer |
|---|---|---|
| `[MODIFY]` | `docs/planning/08-licence-registry.json` | Data Governance (`DATA-030`–`032`) |
| `[MODIFY]` | `src/registry/mapLayerRegistry.ts` | Map Layer Registry (+4 approved default-off layers) |
| `[NEW]` | `src/types/developmentPipeline.ts` | Vertical 1 Types |
| `[NEW]` | `src/services/planning/developmentPipelineService.ts` | Vertical 1 Pure Domain Service |
| `[NEW]` | `src/server/routes/developmentPipelineRoutes.ts` | Vertical 1 Express Router |
| `[NEW]` | `src/services/planning/developmentPipelineClient.ts` | Vertical 1 Browser Adapter |
| `[NEW]` | `src/components/planning/DevelopmentPipelineCard.tsx` | Vertical 1 Presenter UI |
| `[NEW]` | `src/components/planning/DevelopmentPipelineSection.tsx` | Vertical 1 10-State Container (`100m`/`250m`/`500m`) |
| `[NEW]` | `src/types/gridCapacity.ts` | Vertical 1 Types |
| `[NEW]` | `src/services/infrastructure/gridCapacityService.ts` | Vertical 1 Pure Domain Service |
| `[NEW]` | `src/server/routes/gridCapacityRoutes.ts` | Vertical 1 Express Router |
| `[NEW]` | `src/services/infrastructure/gridCapacityClient.ts` | Vertical 1 Browser Adapter |
| `[NEW]` | `src/components/infrastructure/GridCapacityCard.tsx` | Vertical 1 Presenter UI |
| `[NEW]` | `src/components/infrastructure/GridCapacitySection.tsx` | Vertical 1 10-State Container |
| `[MODIFY]` | `src/components/planning/ParcelPlanningTab.tsx` | Drawer Integration (Vertical 1) |
| `[NEW]` | `src/services/earthObservation/utmProjection.ts` | Vertical 2 Pure-TS Projection |
| `[NEW]` | `src/services/earthObservation/sentinelCogSampler.ts` | Vertical 2 Server-Only COG Sampler (`geotiff`) |
| `[MODIFY]` | `src/types/earthObservation.ts` | Vertical 2 Contracts |
| `[MODIFY]` | `src/services/earthObservation/ndviService.ts` | Vertical 2 Sample Validation + Search |
| `[MODIFY]` | `src/server/routes/ndviRoutes.ts` | Vertical 2 `GET /api/raster/stac/sample` |
| `[NEW]` | `src/services/earthObservation/spectralSampleClient.ts` | Vertical 2 Browser Adapter |
| `[NEW]` | `src/components/environmental/SpectralVegetationSection.tsx` | Vertical 2 10-State Container |
| `[MODIFY]` | `src/components/environmental/NdviVegetationCard.tsx` | Vertical 2 Real Metrics & Copy Fix |
| `[MODIFY]` | `src/components/map/drawer/EnvironmentTab.tsx` | Drawer Integration (Vertical 2) |
| `[NEW]` | `src/agent-core/tools/developmentPipeline.ts` | Agent Tool #20 |
| `[NEW]` | `src/agent-core/tools/gridCapacity.ts` | Agent Tool #21 |
| `[MODIFY]` | `src/agent-core/tools/stacSentinelNdvi.ts` | Agent Tool #9 Upgraded to Real COG |
| `[MODIFY]` | `src/agent-core/types.ts` | `AgentIntent` (+3 intents) |
| `[MODIFY]` | `src/agent-core/tools/registry.ts` | 21-Tool Registry |
| `[MODIFY]` | `src/agent-core/planner/deterministicPlanner.ts` | +3 Intents + 8-Step `parcel_due_diligence` |
| `[MODIFY]` | `src/agent-core/planner/llmPlanner.ts` | 21-Tool Prompt Parity |
| `[MODIFY]` | `src/components/agent/UnifiedIntelligenceRail.tsx` | Quick-Prompt Presets |
| `[MODIFY]` | `server.ts` | Mount Routers + Inject `customReflectanceSampler` |
| `[MODIFY]` | `package.json` & `package-lock.json` (worktree only) | Add `geotiff` + wire `cycle3.test.ts` into `test:quality` |
| `[NEW]` | `scripts/pbi-beyond-limits.cycle3.test.ts` | Cycle 3 Contract & Regression Suite |
| `[NEW]` | `src/components/planning/__tests__/DevelopmentPipelineCard.unit.test.ts` | Pipeline Card Unit Tests |
| `[NEW]` | `src/components/infrastructure/__tests__/GridCapacityCard.unit.test.ts` | Grid Card Unit Tests |
| `[MODIFY]` | `src/components/environmental/__tests__/NdviVegetationCard.unit.test.ts` | Zero-Placeholder & Spectral Tests |
| `[MODIFY]` | `scripts/pbi-beyond-limits.cycle2.test.ts` | Relax `=== 19` to `>= 19` |
| `[NEW]` | `docs/beyond-limits/2026-12-25-beyond-limits-v3-evolution-report.md` | Deliverables A–H |
| `[MODIFY]` | `docs/planning/BEYOND-LIMITS-TASKS.md`, `docs/engineering/DECISION-RECORDS.md`, `docs/agent/mcp-tool-inventory.md`, `docs/engineering/domains/agent-core.md`, `docs/security/route-auth-inventory.md`, `docs/specifications/evidence/endpoints.tsv` | Documentation & Registry Sync |

---

## 7. Acceptance Criteria → Verification Matrix

| AC | Criterion | Verification Command / Evidence |
|---|---|---|
| AC-1 | `DATA-031`/`DATA-032` registered and all 4 new `mapLayerRegistry` entries pass licence parity | `node scripts/quality/licence-gate.mjs` (exit `0`) |
| AC-2 | Development Pipeline separates `PARCEL_EXACT` vs `NEARBY_CONTEXT`, supports `100m`/`250m`/`500m`, fails over `citymaps` → `esapqa`, returns `401`/`400`/`502`/`200` accurately | `node --import tsx --test scripts/pbi-beyond-limits.cycle3.test.ts` + live `citymaps` probe |
| AC-3 | Grid Capacity returns 132kV/66kV Tx and Main Sub Dx MVA/breakers, carries Eskom caveat on `NO_MAPPED_CAPACITY_ZONE` | Same suite + `GridCapacityCard.unit.test.ts` + live `citymaps` probe |
| AC-4 | Real Sentinel-2 COG sampler applies dynamic `scale`/`offset`/`nodata`, masks `SCL` clouds, caps windows `<= 64×64`, gates SSRF, computes NDVI/NDWI/NBR, fails closed when occluded | Same suite + live Green Point vs Kirstenbosch contrast probe |
| AC-5 | Zero fake defaults in `NdviVegetationCard`; `(PBI-054)` removed from UI copy; `/api/context/earth-observation` uses server-injected COG sampler | `NdviVegetationCard.unit.test.ts`, `contextRoutes.test.ts`, `npm run governance:gate -- --dir .` |
| AC-6 | `agent-core` registers 21 tools with 100% prompt parity; `parcel_due_diligence` ≤ `MAX_STEPS = 8`; `geotiff` excluded from client bundle | `agentRegistryAllowlist.test.ts`, `pbi-beyond-limits.cycle2.test.ts`, `npx tsx scripts/poc6-demo.ts`, `npm run build && npm run qa:lazy-chunks` |
| AC-7 | Full quality, security, token, doc, and release-exposure gates green | `npx tsc --noEmit`, `npx eslint --max-warnings=1879 src/ server.ts bin/ scripts/learning/ scripts/qa/ scripts/data/ functions/src/ firestore.rules`, `npm run test:quality`, `npm run test:authz`, `npm run qa:test-scripts`, `npm run ui:tokens`, `npm run security:scan`, `npm run security:gate`, `npm run security:env-names`, `npm run compliance:check`, `npm run jargon:gate`, `npm run docs:links`, `npm run docs:specs`, `npm run docs:mermaid`, `rea audit-release-exposure` |

---

## 8. Non-Negotiable Invariants, Pitfalls & Re-plan Triggers

- **GIS Invariants:** `EPSG:4326` `[lng, lat]` at all interchange boundaries; reject `[0, 0]` (Null Island); force `inSR=4326&outSR=4326&f=geojson` on ArcGIS queries; never store `EPSG:3857`.
- **Bundle Isolation:** `geotiff` is server-only (`sentinelCogSampler.ts`). Importing it in any client file or `StacSentinelProvider.ts` directly violates the bundle contract.
- **No Governance Markers in User Output:** Strip `(PBI-054)` from `NdviVegetationCard.tsx`; never emit `AGENTS.md` / `QDR-*` / `DATA-*` markers in JSX or API error messages (`npm run governance:gate`).
- **Design Tokens:** Use `surface-50..900`, `primary-*`, `state-*`, `focus-ring` only; never raw hex or `white`/`black`/`slate-*`/`zinc-*` for surfaces/borders; never `surface-950` in app surfaces.
- **Existing Test Pitfalls:**
  - `scripts/pbi-beyond-limits.cycle2.test.ts` asserts `REGISTERED_TOOL_NAMES.size === 19` → relax to `>= 19`.
  - Cycle 2's `mockFetch` returns `404` for unmocked URLs → `development_pipeline` and `grid_capacity` tools must return soft `UPSTREAM_UNAVAILABLE` results rather than throwing.
  - `ParcelPlanningTab.blocker.unit.test.ts` stubs `fetch` globally → ensure new sections handle non-matching stub responses cleanly and cancel on unmount.
- **EPERM False-Green Hazard:** Never trust `tsx --test` exit `0` without non-zero pass counts in stdout; prefer `node --import tsx --test`.
- **Re-plan If:**
  1. `geotiff` fails to decode Element84 Sentinel-2 L2A COGs in Node 24 or fails `esbuild` bundling.
  2. Both `citymaps.capetown.gov.za` and `esapqa.capetown.gov.za` become unreachable or diverge from verified schemas.
  3. Adding `development_pipeline` + `grid_capacity` to `parcel_due_diligence` breaks existing `test:quality` or `test:authz` fixtures.
  4. `geotiff` leaks into any client Vite chunk or trips `npm run qa:lazy-chunks`.
  5. `security:gate`, `governance:gate`, or `ui:tokens` reports a conflict outside this plan's file boundaries.
