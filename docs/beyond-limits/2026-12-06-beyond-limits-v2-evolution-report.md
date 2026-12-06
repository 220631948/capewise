<!--
FILE: docs/beyond-limits/2026-12-06-beyond-limits-v2-evolution-report.md
PURPOSE: Consolidated evidence-backed output of the 2026-12-06 "Beyond Limits" Cycle 2
         autonomous product-evolution, research, and engineering execution.
LAST-VERIFIED: 2026-12-06 (code, live municipal queries, REA bundle audit, and test gates verified)
CHANGE NOTES:
  - 2026-12-06: Initial Cycle 2 report on branch feat/beyond-limits-geoai-ground-truth.
-->

# CapeWise — Beyond Limits v2: GeoAI, Ground-Truth & Governance Report (2026-12-06)

Worktree: `.claude/worktrees/beyond-limits-v2` · Branch: `feat/beyond-limits-geoai-ground-truth` (branched cleanly from `origin/master` `ec7f2449`; dirty `fix/firestore-rules-tenant-isolation` root checkout preserved untouched).

---

## A. Current-State Assessment (VERIFIED against code)

| Area | Verified State | Evidence |
|---|---|---|
| Core Stack | React 19 + Vite `^8.3.5`, Tailwind CSS v4, MapLibre GL `^6.20`, Express 5, Drizzle/PostGIS, Firebase Auth, Azure Blob | `package.json`, `AGENTS.md` |
| Production Build | `npm run build` passes in `5.76s`; emits `dist/assets/*` and `dist/server.cjs` | Local `npm run build` |
| Release Exposure Audit | `rea audit-release-exposure` on `dist/index.html` and `dist/server.cjs`: `exposed: 0`, `no_exposure_observed_in_assessed_checks: true` (note: `dist/server.cjs.map` is generated alongside `server.cjs` — do not deploy `.map` files publicly) | `rea@7.0.0` |
| `agent-core` Tooling | Expanded from **17** to **19** tools (`createDefaultRegistry`), synced 1:1 with `LLM_PLANNER_SYSTEM_PROMPT` and `ALLOWED_TOOL_NAMES` | `src/agent-core/tools/registry.ts`, `src/agent-core/planner/llmPlanner.ts` |
| Heritage HPOZ (`DATA-022`) | Upgraded from 5-polygon static seed to live CoCT `ODP_SPLIT_3/FeatureServer/3` (42 official polygons with `GZT_NMBR`, `GZT_DATE`, `GRD`, `ML`, `PLAN_NMBR`, `FILE_NMBR`), 15-min TTL cache, and fail-soft static fallback | `src/services/planning/hpozLiveAdapter.ts`, `src/services/planning/HeritageService.ts` |
| Licence Gate Parity | `docs/planning/08-licence-registry.json` now covers `DATA-013..030`; `scripts/quality/licence-gate.mjs` now cross-checks all 25 source-backed `mapLayerRegistry.ts` layers | `scripts/quality/licence-gate.mjs` |

---

## B. Competitor & Open-Source Intelligence (Clean-Room)

Researched clean-room via public docs/product pages and `rea`/`craft-anything-cli` capabilities:

1. **Felt AI + MapLibre Architecture:** Natural-language spatial prompts compile into multi-step geospatial pipelines and stream GeoJSON scratchpad features onto a live MapLibre canvas with transparent lineage. *Applied to CapeWise:* `parcel_due_diligence` composite DAG + `UnifiedIntelligenceRail` presets + Tier-0/Tier-1 `EvidenceItem` source trails.
2. **Regrid + Zoneomics + TestFit Pipeline:** Standardised parcel boundaries + machine-readable zoning rules + instant feasibility scoring collapse weeks of planning due diligence into minutes. *Applied to CapeWise:* Joining live CoCT zoning (`cct_zoning`), parcel metadata (`cct_valuations`), live HPOZ (`heritage_lookup` / `DATA-022`), coastal/flood screening (`flood_risk`), and building-plan approval precedent (`development_precedent` / `DATA-021`) in one deterministic `<= 6`-step DAG.
3. **Western Cape CapeFarmMapper & DEA&DP Viewer:** Highlight provincial natural-resource, conservation (CBA/SANBI), and floodline layers outside Cape Town metro. *Opportunity:* Extend `DATA-028` (`wcg-provincial-cadastre`) and provincial conservation overlays in Wave 3+ after licence review.
4. **DuckDB-Spatial + GeoParquet + PMTiles:** Enables zero-server analytical filtering and HTTP-range vector tiles alongside `MapLibre`. *Opportunity:* Candidate acceleration path for `PBI-051` and suburb-level spatial aggregations without adding paid infrastructure.

---

## C. Innovation Roadmap (Prioritised)

| Priority | Opportunity | Value | Effort | Cost | Status |
|---|---|---|---|---|---|
| **P1** | `licence-gate.mjs` ↔ `mapLayerRegistry.ts` parity enforcement & case-normalised checks | High (legal/governance) | Low | Free | **DONE (Cycle 2)** |
| **P1** | `POST /api/agent/stream` cross-tenant `runId` replay binding (`tenantId` + `userId`) | High (security) | Low | Free | **DONE (Cycle 2)** |
| **P2** | Live `ODP_SPLIT_3` (`DATA-022`) HPOZ adapter with official gazette metadata + fallback | High (Town Planners) | Med | Free | **DONE (Cycle 2)** |
| **P2** | GeoAI `development_precedent`, `heritage_lookup`, `parcel_due_diligence` DAG & 19-tool LLM prompt sync | High (Developers/Architects) | Med | Free | **DONE (Cycle 2)** |
| **P3** | True COG/STAC pixel sampling (NDVI/NDWI/slope) via local GDAL/TiTiler (`PBI-054`) | High (Env/Solar) | High | Low/OSS | **PROPOSED (Next)** |
| **P3** | Live PayFast / verified guest R199/R450 checkout closure (`PBI-039`/`PBI-040`) | High (Revenue) | Med | PSP fees | **BLOCKED (Approval/PSP)** |
| **P4** | DuckDB-spatial / GeoParquet analytics + 3D envelope clash detection in `Map3DPage` | Med-High | High | Free OSS | **PROPOSED** |

---

## D. Architecture Recommendations

- Keep **pure domain adapters** (`hpozLiveAdapter.ts`, `developmentPrecedentService.ts`) free of Express/Firebase imports so both Express routes and `src/agent-core/` tools share one canonical implementation without duplicating spatial or statutory logic.
- Keep **fail-soft provenance tagging** (`cct-odp-split3-live` vs `cct-hpoz-static-seed`, `TIER_1_OFFICIAL_REGISTER` vs `NO_RECORD_ON_REGISTER`) so upstream outages never disguise themselves as clearances or empty histories.
- Keep `.map` sourcemaps (`dist/server.cjs.map`) excluded from public deployment artifacts.

---

## E. Implemented Cycle 2 Backlog

1. **`src/services/planning/hpozLiveAdapter.ts` + `HeritageService.ts`:** Pure Polygon/MultiPolygon HPOZ evaluator + live `ODP_SPLIT_3/FeatureServer/3` adapter (`DATA-022`) with `12s` timeout, `geometryPrecision=6`, `15 min` TTL cache, and fail-soft static seed fallback.
2. **`src/agent-core/tools/developmentPrecedent.ts` & `heritageLookup.ts`:** Two new framework-free tools registered in `registry.ts` (bringing `REGISTERED_TOOL_NAMES` to **19**).
3. **`src/agent-core/planner/deterministicPlanner.ts` & `llmPlanner.ts`:** Five new deterministic intents (`development_precedent`, `heritage_status`, `flood_risk_check`, `comparable_sales`, `parcel_due_diligence`), `extractErfAndSuburb()` / `extractYearBuilt()`, and 19-tool `LLM_PLANNER_SYSTEM_PROMPT` parity (fixing stale `osm_query`/`osm_geocoder`/`evidence_compile` schema docs).
4. **`server.ts` & `UnifiedIntelligenceRail.tsx`:** Cross-tenant `runId` replay ownership guard on `POST /api/agent/stream`, `suburb` forwarding on `/api/agent/*`, and updated Town Planner / Developer presets.
5. **`scripts/quality/licence-gate.mjs` + `08-licence-registry.json` + `mapLayerRegistry.ts`:** Case-normalised checks, `DATA-024..030` added, `licenceDatasetId` wired on all 25 source-backed layers, and machine-enforced cross-check against `mapLayerRegistry.ts`.

---

## F. Working Implementations & Validation Evidence

- `scripts/pbi-beyond-limits.cycle2.test.ts` (wired into `package.json` `test:quality`): tests live HPOZ parsing/caching/fallback, 19-tool prompt parity, composite `parcel_due_diligence` execution, Null-Island rejection, and `licence-gate.mjs` parity + positive control.
- **Live Municipal Smoke Verification (`task-308`, `BypassSandbox: true`):**
  - Query: `"Run full planning due diligence for erf 20488-RE in Hunters Creek built in 1945"` at `[18.4079, -33.9108]`
  - Result: `converged: true`, all 6 steps `ok: true` (`cct_zoning` -> `TR2`; `heritage_lookup` -> `INSIDE_MAPPED_HPOZ`, `Green Point HPOZ`, `Gazette 4899 · 1994-09-12 · Declared` via `cct-odp-split3-live`; `flood_risk` -> `HAZARD_INTERSECTS`; `development_precedent` -> `2 official approval(s)`, `R1 278 862`; `evidence_compile` -> 5 evidence items across Tier 1 + Tier 0).

---

## G. Decision & Research Log

- **Decision:** Cache full 42-polygon `ODP_SPLIT_3` GeoJSON (`~84 KB` at `geometryPrecision=6`) for 15 minutes with a `12s` cold timeout rather than per-point queries. *Why:* Cold queries to `esapqa.capetown.gov.za` measured `4.6s–9.3s`; caching all 42 polygons once keeps every subsequent parcel query `< 1ms` and avoids repeated upstream roundtrips.
- **Decision:** Add `licenceDatasetId` separate from `rights` (`layerDataRights`) in `mapLayerRegistry.ts`. *Why:* `rights` governs symbology re-styling (`symbologyExpressions.test.ts`), whereas `licenceDatasetId` binds every external layer source to `08-licence-registry.json`.
- **No paid services or production deploys executed** (gated per project safety rules).
