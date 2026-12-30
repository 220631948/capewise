<!--
FILE: docs/beyond-limits/2026-12-25-beyond-limits-v3-evolution-report.md
PURPOSE: Consolidated evidence-backed Deliverables A-H for Beyond Limits Cycle 3 —
         Live CoCT Development Pipeline (DATA-031), Electrical Grid Capacity (DATA-032),
         Zero-Cost Sentinel-2 COG Spectral Engine, and 21-tool GeoAI agent-core.
LAST-VERIFIED: 2026-12-26 (verified against feat/beyond-limits-v3-grid-pipeline-cog @ 5012dae5,
               live CoCT citymaps/Element84 STAC probes, REA release-exposure audit, and repo gates)
CHANGE NOTES:
  - 2026-12-26: Initial Cycle 3 report (Deliverables A-H).
-->

# CapeWise — Beyond Limits v3: Development Pipeline, Grid Capacity & Sentinel-2 COG Engine (2026-12-26)

Worktree: `.worktrees/beyond-limits-v3` · Branch: `feat/beyond-limits-v3-grid-pipeline-cog` (branched cleanly from `origin/master` `c5777571`; dirty root checkout on `main` preserved untouched).
TDD Plan: [2026-12-25-beyond-limits-v3-tdd-plan.md](../plans/2026-12-25-beyond-limits-v3-tdd-plan.md) · Prior Cycles: [v1 (2026-11-30)](2026-11-30-beyond-limits-evolution-report.md) · [v2 (2026-12-06)](2026-12-06-beyond-limits-v2-evolution-report.md).

---

## A. Current-State Assessment (Verified Against Code)

| Area | Verified State | Evidence |
|---|---|---|
| Core Stack | React 19 + Vite `^8.4.4`, Tailwind CSS v4, MapLibre GL `^6.23.0`, Express 5, Drizzle/PostGIS, Firebase Auth, Azure Blob, `geotiff@^3.0.5` (MIT, server-only) | `package.json` |
| Production Build | `npm run build` succeeds (`vite build` 1.81s, `esbuild dist/server.cjs` 751ms); `dist/assets/*.js` contains **0** references to `geotiff`, `sentinelCogSampler`, or `fromCustomClient`; `dist/server.cjs` boots cleanly in CJS mode and returns `HTTP 200` on `/api/health` | Local build & CJS smoke |
| Release Exposure Audit | `rea audit-release-exposure` executed on `dist/index.html` and `dist/server.cjs` (`rea` 7.1.0, `craft-anything-cli` 0.4.0 present). `text.credential_markers`: `not_observed` on `dist/index.html`. Note: `dist/server.cjs.map` (45.1 MB) is emitted beside `dist/server.cjs` (24.7 MB) and exceeded the REA single-map byte cap — never deploy `.map` files publicly | `rea audit-release-exposure --json` |
| Data Rights & Layers | `DATA-031` (Submitted BDM/LUM Cases) and `DATA-032` (Electricity Tx/Dx Capacity) added to `08-licence-registry.json` (`city-owned`, `reviewRequired: false`, `permitted-with-attribution`); `DATA-030` kept `REVIEW` / `reviewRequired: true`. `mapLayerRegistry.ts` expanded from 65 → **69** layers (8 `approved`, 1 `restricted`, 60 `unverified`) | `docs/planning/08-licence-registry.json`, `src/registry/mapLayerRegistry.ts` |
| Vertical 1 — Pipeline & Grid | Pure-TS `developmentPipelineService.ts` + `gridCapacityService.ts` (citymaps primary → esapqa fallback, HTTP-200 Esri `{ error }` detection, 10/15-min TTL + single-flight cache), authenticated routes (`mapsLimiter`), 10-state sections in `ParcelPlanningTab.tsx` (interactive `100m`/`250m`/`500m` radius selector) | `src/services/planning/developmentPipelineService.ts`, `src/services/infrastructure/gridCapacityService.ts` |
| Vertical 2 — Sentinel-2 COG | Pure-Node HTTP Range reader (`sentinelCogSampler.ts`, server-only, no `geotiff Pool`) + pure-TS WGS84→UTM forward projection (`utmProjection.ts`, verified `< 0.05m` against `gdaltransform -s_srs EPSG:4326 -t_srs EPSG:32734`), computing real **NDVI**, **NDWI**, and **NBR** with dynamic `raster:bands` calibration (`scale`, `offset`, `nodata`) and `SCL` cloud/shadow masking. Removes fake hardcoded defaults (`+0.42`, `2026-10-28`, `2.4%`, `0.38`) and negative sign bug (`+-0.15` → `-0.15`) from `NdviVegetationCard.tsx` | `src/services/earthObservation/sentinelCogSampler.ts`, `src/components/environmental/NdviVegetationCard.tsx` |
| GeoAI `agent-core` | Expanded from **19** → **21** tools (`development_pipeline`, `grid_capacity`, upgraded COG `stac_sentinel_ndvi`), synced 1:1 with `LLM_PLANNER_SYSTEM_PROMPT`; `parcel_due_diligence` DAG runs 7 steps (without erf+suburb) or 8 steps (with erf+suburb), within `MAX_STEPS = 8` | `src/agent-core/tools/registry.ts`, `src/agent-core/planner/deterministicPlanner.ts` |
| Honest Known Follow-Ups | (1) `PropertySpatialContextCard` (`/api/context/property-dossier` via `PropertySpatialContextService`) was intentionally left unchanged in Cycle 3; wire COG sampling there in a follow-up slice so both drawer EO surfaces share live pixels. (2) Two pre-existing baseline `jargon:gate` warnings on `origin/master` remain outside Cycle 3 scope (`src/server/routes/tenantOverlayRoutes.ts:107`, `src/types/tenantOverlay.ts:183`). | `server.ts`, `jargon:gate` |

---

## B. Competitor & Open-Source Intelligence (Clean-Room)

| Reference Platform / OSS | Observed Capability | User Problem Solved | Clean-Room Technical Approach | CapeWise Application & Differentiation |
|---|---|---|---|---|
| **Element84 Earth Search STAC + Copernicus Sentinel-2 L2A COGs** | Public HTTP Range (`206 Partial Content`) access to `B04`, `B08`, `B03`, `B12`, and `SCL` GeoTIFFs with per-band `raster:bands` metadata | Eliminates standing TiTiler/GDAL container costs and avoids fake/interpolated satellite scores | Pure-Node `geotiff` `fromCustomClient` (`BaseClient`/`BaseResponse`), UTM 34S pixel-window snapping (even-aligned 10m → 20m `B12`/`SCL`), zero `Pool` workers | Unifies measured canopy/moisture/burn indices directly inside parcel due diligence at \$0 hosting cost |
| **City of Cape Town Open Data Portal (`ODP_SPLIT_11`, `ODP_SPLIT_12`)** | Live ArcGIS FeatureServers for Submitted BDM/LUM applications and Electricity Transmission/Distribution capacity polygons | Developers lack unified visibility into neighboring pending applications and substation firm MVA headroom | Sequential `citymaps` → `esapqa` failover, `inSR=4326&outSR=4326&f=geojson`, HTTP-200 Esri `{ error }` trap, `returnGeometry=false` for point-in-polygon capacity checks | No South African competitor benchmarked in [CW-NF-002](../research/2026-12-06-cw-nf-002-competitor-benchmark.md) combines DMS zoning, pending BDM/LUM cases, substation MVA capacity, and real Sentinel-2 spectra on one parcel |
| **Felt / Regrid / Zoneomics** (prior Cycle 2 benchmark) | Multi-step spatial tool orchestration with transparent source provenance | Eliminates black-box AI summaries | Framework-free `agent-core` DAG planner with `MAX_STEPS = 8`, `Tier-0/1` evidence citations, soft `UPSTREAM_UNAVAILABLE` resilience | Extends `parcel_due_diligence` to include active pipeline & grid capacity alongside zoning, heritage, flood, and historical precedent |

---

## C. Innovation Roadmap & Classification

| Priority | Capability | Business Value | User Value | Feasibility | Effort | Cost | Risk | Status |
|---|---|---|---|---|---|---|---|---|
| **P2** | Live CoCT BDM & LUM Development Pipeline (`DATA-031`) | High (Developer/Planner differentiation) | High | Verified live | Med | Free | Upstream TLS flakiness (mitigated via failover + cache) | **DONE (Cycle 3)** |
| **P2** | Live CoCT Electrical Grid Capacity (`DATA-032`) | High (Solar/Commercial/Dev) | High | Verified live | Med | Free | Eskom direct-supply gaps (explicitly caveated) | **DONE (Cycle 3)** |
| **P2** | Zero-Cost Sentinel-2 COG Spectral Engine (`NDVI`/`NDWI`/`NBR` + `SCL`) | High (Environmental/Wildfire/Truth) | High | Verified live | Med | Free | Cloud occlusion (fails closed honestly) | **DONE (Cycle 3)** |
| **P3** | Wire `createCogReflectanceSampler()` into `PropertySpatialContextService` (`/api/context/property-dossier`) | Med (consistency across drawer cards) | Med | High | Low | Free | Low | **PROPOSED (Next)** |
| **P3** | Fix 2 pre-existing `jargon:gate` `tenantId` messages on `tenantOverlayRoutes.ts` / `tenantOverlay.ts` | Low-Med (gate hygiene) | Low | High | Low | Free | Low | **PROPOSED (Next)** |
| **P3** | Historical NDVI/NBR multi-date time-series sparkline (quarterly dry/wet Cape Town delta) | High (Fire fuel / drought monitoring) | High | High | Med | Free | STAC rate limits (cache) | **PROPOSED** |
| **P1** | PayFast live production fulfillment & malware scanning on uploads (`P1-01`, `P1-02`) | Critical (Revenue/Security) | Critical | High | Med-High | PSP fees / OSS ClamAV | Commercial/security blocker | **TODO** |

---

## D. Technical Architecture Recommendations

- **Strict Server-Only Heavy Raster Boundary:** Keep `geotiff` isolated strictly in `src/services/earthObservation/sentinelCogSampler.ts`, forbid `geotiff Pool` workers (monolithic CJS `dist/server.cjs` safety), and keep the client-bundle isolation assertion in `scripts/pbi-beyond-limits.cycle3.test.ts` so `dist/assets/*.js` never pulls in raster decoders.
- **Real Measured Reflectance in Legacy Provider Bridges:** `sampleSentinelCogParcel()` returns actual clear-sky calibrated `measuredReflectance: { red, nir }` pixel means; `createCogReflectanceSampler()` passes those directly into `StacSentinelProvider` with separate `stac_sentinel_eo_cog_` vs `stac_sentinel_eo_meta_` cache prefixes so legacy heuristic entries can never collide with measured COG entries.
- **Deploy Hygiene:** Exclude `dist/server.cjs.map` from public hosting/app-service static exposure.
- **Upstream Resilience Pattern:** Reuse sequential primary→fallback host failover + HTTP-200 Esri `{ error }` detection + bounded single-flight TTL Maps across future municipal connectors.

---

## E. Implemented Cycle 3 Backlog

1. **Phase 1 (`7fab846b`):** `DATA-031` / `DATA-032` registered in `docs/planning/08-licence-registry.json` (`DATA-030` kept `REVIEW`), 4 default-off approved layers added in `src/registry/mapLayerRegistry.ts` (`bdm_submitted_cases`, `lum_submitted_cases`, `electricity_transmission_capacity`, `electricity_distribution_capacity`).
2. **Phase 2 (`075da62c`):** Pure-TS services, authenticated Express routes, defensive browser clients, presentational cards, 10-state containers (`DevelopmentPipelineSection` with `100m`/`250m`/`500m` selector, `GridCapacitySection`), mounted in `ParcelPlanningTab.tsx`.
3. **Phase 3 (`407b60b2`):** Installed `geotiff@^3.0.5`, created `utmProjection.ts`, `sentinelCogSampler.ts`, `spectralSampleClient.ts`, `SpectralVegetationSection.tsx`; extended `earthObservation.ts`, `ndviService.ts`, `StacSentinelProvider.ts`, `ndviRoutes.ts` (`GET /api/raster/stac/sample`); removed fake defaults & fixed sign bug in `NdviVegetationCard.tsx`; wired `EnvironmentTab.tsx`.
4. **Phase 4 (`5012dae5`):** Added `developmentPipeline.ts` and `gridCapacity.ts` agent tools, upgraded `stacSentinelNdvi.ts` to real COG pixel sampling with `createStacSentinelNdviTool(deps)` + optional `center`/`bufferMeters`, expanded `registry.ts` (19 → 21 tools), `types.ts`, `index.ts`, `deterministicPlanner.ts` (7/8-step `parcel_due_diligence`), `llmPlanner.ts`, `UnifiedIntelligenceRail.tsx`, `server.ts` mounts + COG injection on `/api/context/earth-observation`, `package.json` `test:quality`, and `scripts/route-reachability.test.ts`.
5. **Phase 5 & 6:** Dist-bundle isolation guard, live probes, `rea` audit, full gate sweep, whole-branch review, Evolution Report, `QDR-138`–`QDR-146`, and inventory sync.

---

## F. Validation Evidence (Real Executed Output Only)

### Automated Gates
- `npx tsc --noEmit`: exit `0` (0 errors)
- `npx eslint --max-warnings=1879 ...`: exit `0` (0 errors, 1,829 warnings)
- `npm run test:quality`: exit `0` (`947/947` pass, `0` fail)
- `npm run test:unit`: exit `0` (`359/359` pass, `0` fail)
- `npm run test:authz`: exit `0` (`209/209` pass, `0` fail — includes live `route-reachability.test.ts` probing `/api/raster/stac/sample` public and `/api/planning/parcels/.../development-pipeline` + `/api/infrastructure/grid-capacity` fail-closed `401`)
- `npm run qa:test-scripts`: PASS (7 scripts, 207 test file references)
- `npm run qa:reachability`: PASS (440 non-UI, 409 UI, 842 total reachable, 0 stale)
- `npm run qa:lazy-chunks`: PASS (all lazy boundaries verified)
- `npm run ui:tokens`: PASS (25/25 contrast pairs, 0 fail classes, 1,032 files scanned)
- `npm run security:scan` (gitleaks): no leaks found
- `npm run security:gate`: PASS (staged clean)
- `npm run security:env-names`: PASS (0 secret-shaped `VITE_` names across 1,056 files)
- `npm run compliance:check`: PASS (mechanical preconditions: 0 fail, 1 skipped, 6 manual required)
- `npm run governance:gate -- --dir .`: PASS (0 leaks across 862 source files)
- `npm run jargon:gate`: **0 Cycle 3 findings**; 2 pre-existing `origin/master` baseline findings (`src/server/routes/tenantOverlayRoutes.ts:107`, `src/types/tenantOverlay.ts:183`)
- `npm run docs:links`: PASS (1,209 files, 2,902 relative links, 0 active broken, 0 absolute local)
- `npm run docs:specs`: OK (345 defined, 345 referenced)
- `npm run docs:mermaid`: OK (797 files, 109 blocks, 0 failures)
- Client-bundle scan (`dist/assets/*.js`): **0** matches for `sentinelCogSampler`, `fromCustomClient`, or `geotiff`
- `dist/server.cjs` CJS boot smoke: `HTTP 200` on `/api/health` (port `33571`)

### Live Upstream Probes (2026-12-26)
- **Sentinel-2 COG — Green Point `[18.408, -33.910]` (60m buffer):** `S2C_34HBH_20261210_0_L2A` (`cloud: 0.048%`, `EPSG:32734`, `offset: -0.1`), `indexComputed: true`, `196/196` valid SCL pixels (`0` cloud, `0` shadow): **NDVI `0.4521`** (`min -0.0994`, `max 1.0`), **NDWI `-0.6271`**, **NBR `0.0687`** (`49` 20m pixels).
- **Sentinel-2 COG — Kirstenbosch `[18.432, -33.988]` (60m buffer):** `S2B_34HBH_20261225_0_L2A` (`cloud: 0.0155%`, `EPSG:32734`, `offset: -0.1`), `indexComputed: true`, `196/196` valid SCL pixels (`0` cloud, `0` shadow): **NDVI `0.9799`** (`min 0.6799`, `max 1.0`), **NDWI `-0.9831`**, **NBR `0.8141`** (`49` 20m pixels). Dense forest canopy (`0.9799`) clearly exceeds urban park/built Green Point (`0.4521`).
- **CoCT `ODP_SPLIT_11` Pipeline (`[18.408, -33.910]`, 250m):** `TIER_1_OFFICIAL_REGISTER` — `0` parcel-exact, `8` nearby BDM, `1` nearby LUM, `8` in circulation (`latestUpdateDate: 2023-02-06`).
- **CoCT `ODP_SPLIT_12` Grid Capacity (`[18.48, -33.92]`):** `TIER_1_OFFICIAL_GRID_CAPACITY` — `1` Tx zone (`Maitland`, `132 kV`, `CO`, `2` spare breakers, `2024`), `1` Dx zone (`MAITLAND`, `11.66 kV`, `100 MVA` installed, `50 MVA` firm, `1` spare breaker, `I3ph 12.31 / 12.34 kA`, `2024`).
- **PROJ Cross-Check:** `gdaltransform -s_srs EPSG:4326 -t_srs EPSG:32734` for `[18.4241, -33.9249]` returned `261881.5985, 6243182.3545`; pure-TS `wgs84ToUtm` returned `261881.5985, 6243182.3545` (`< 0.05m` tolerance pinned in test).

---

## G. Decision & Research Log

Decisions `QDR-138` through `QDR-146` are recorded in [DECISION-RECORDS.md](../engineering/DECISION-RECORDS.md).

- **Why `geotiff` `fromCustomClient` instead of `fromUrl` or TiTiler:** Lets every HTTP Range request pass through injected `deps.fetch` (mockable offline in unit tests) and our `validateNdviAssetUrl()` SSRF allowlist without running any paid Docker/Python container.
- **Why `measuredReflectance` replaced algebraic `{ nir, red }` bridging:** Returning real clear-sky B04/B08 pixel means from `sampleSentinelCogParcel()` ensures `/api/context/earth-observation` emits true surface reflectances rather than synthetic values centered at `0.25`.
- **Whole-Branch Code Review (`reviewer` subagent):** `0 Critical`, `9 Important` (all fixed in Phase 5 commit: fail-closed SCL mask & 2:1 alignment checks, `redirect: 'manual'` on COG range fetches, `stac_sentinel_eo_cog_` cache-key prefix isolation, real `measuredReflectance` means, strict non-empty `lng`/`lat` query parsing, 60d→120d `cloud_masked` fallback continuation, primitive `useEffect` deps, timeout-vs-offline client mapping, and `Retry` button on `UPSTREAM_UNAVAILABLE` states), plus quick minor fixes (`10`-digit Unix seconds, `SL_LAND_PRCL_SG_KEY` precedence, `tabular-nums`, `Number.isFinite` guard, sanitized COG error message). Remaining minor backlog items are recorded in the review log.
- **Why `blockSize` was dropped from `fromCustomClient` options:** `geotiff@3.0.5` `RemoteSourceOptions` accepts `{ headers, maxRanges, allowFullFile, forceXHR }` only (`blockSize` lives on `BlockedSourceOptions`).

---

## H. Remaining Risks & Limitations

- CoCT `citymaps.capetown.gov.za` exhibits occasional TLS handshake timeouts during burst concurrency; mitigated with 10s timeouts, sequential fallback to `esapqa`, and 10–15 min TTL caching.
- `ODP_SPLIT_12` polygons represent City of Cape Town switching stations and main substations; Eskom direct-supply zones inside metro boundaries return `NO_MAPPED_CAPACITY_ZONE` with an explicit Eskom caveat.
- `PropertySpatialContextCard` (`/api/context/property-dossier`) does not yet consume `createCogReflectanceSampler()`; tracked as follow-up.
- No production deploy, push, merge, or paid cloud provisioning was performed.
