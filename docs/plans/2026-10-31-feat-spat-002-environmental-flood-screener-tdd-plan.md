<!--
FILE: docs/plans/2026-10-31-feat-spat-002-environmental-flood-screener-tdd-plan.md
PURPOSE: Plan-complete TDD implementation specification for PBI-016 / FEAT-SPAT-002 (Environmental Floodlines & Coastal Setback Screener).
LAST-VERIFIED: 2026-11-02 (Implementation & verification complete; 25/25 tests passing in 2 suites; 476/476 total repo tests)
AUTHORITY: High — Implemented & verified locally under PRAR-X / TDD cycle
CHANGE NOTES:
  - 2026-10-31: Initial authoring for Feature C: PBI-016 TDD implementation plan. Incorporates QDR-088 tri-state environmental hazard verdict model, DATA-007 CoCT / WCG data intake specifications, NWA §144 and NEM:ICMA §15 statutory frameworks, CoCT Coastal Management By-Law 2020 (25-year and 100-year risk lines), PRAR-X shared corrections registry patterns 1–4, PostGIS UTM Zone 34S metric buffer spatial query, and 7-phase TDD execution tasks.
  - 2026-11-02: Implementation complete. 25/25 tests passing in 2 test suites (scripts/pbi016.environmental_hazard.test.ts [20/20 PASS], src/components/planning/__tests__/EnvironmentalHazardCard.unit.test.ts [5/5 PASS]). All quality gates clean (476/476 tests, 0 lint errors, tsc clean).
-->

# Implementation Plan — `PBI-016`: Environmental Flood & Coastal Setback Screener (`FEAT-SPAT-002`)

> **Implementation Status:** **IMPLEMENTED / VERIFIED LOCALLY**. All 7 TDD phases implemented and verified against repository quality, security, and governance gates.

---

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-31-FEAT-SPAT-002-ENVIRONMENTAL-FLOOD-SCREENER` |
| **Queue Item** | `PBI-016` — Priority `P2`, Score `37/60`, `WAVE-3`, `FEAT-SPAT-002` |
| **Parent Specification** | [`FEAT-SPAT-002`](../features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md) (Level B Feature Brief) |
| **Backlog Owner Row** | [`05-PRODUCT-BACKLOG.md`](../planning/05-PRODUCT-BACKLOG.md) row `PBI-016` |
| **Governing Decisions** | [`QDR-088`](../engineering/DECISION-RECORDS.md#qdr-088) (Tri-State Verdict Model; Zero "Clear" Badges); [`QDR-071`](../engineering/DECISION-RECORDS.md#qdr-071) (Metric Projection Accuracy in Buffers via EPSG:32734); [`QDR-078`](../engineering/DECISION-RECORDS.md#qdr-078) (Docs Scope) |
| **Downstream Gates** | Gates [`PBI-029`](../planning/05-PRODUCT-BACKLOG.md) (Statutory Hard Blocker Gate: <= 25/100 score cap under `DEC-015` / `ADR-0025`) |
| **Test Runner Mandate** | `tsx --test` (`node:test` + `node:assert/strict`), registered in `package.json` `test:quality` |
| **Implementation Status** | `CURRENT / VERIFIED LOCALLY` (25/25 TDD tests pass across 2 test suites; 476/476 repo tests pass) |

---

## 1. Goal & Business Problem

Institutional property buyers, commercial banks, mortgage underwriters, and conveyancers across metropolitan Cape Town face mounting regulatory pressure to assess physical climate vulnerabilities:
1. **Riverine Catchment Inundation:** 1:50 year municipal planning control lines and statutory 1:100 year floodlines under Section 144 of the National Water Act (Act 36 of 1998).
2. **Coastal Storm Surge & Erosion:** 25-year and 100-year coastal setback lines promulgated under the City of Cape Town Coastal Management By-Law 2020, plus the 100m High-Water Mark coastal protection buffer under NEM:ICMA (Act 24 of 2008).

Currently, due diligence practitioners must manually search regional catchment reports, navigate fragmented municipal GIS portals, or commission expensive site surveys. In the software space, naive coordinate checks either ignore coastal setbacks or commit the catastrophic mistake of declaring unmapped properties "Flood-Clear".

PBI-016 solves these challenges through:
1. **Deterministic server-side spatial screening** against verified City of Cape Town and Western Cape Government environmental hazard polygons (`DATA-007`).
2. **The QDR-088 Tri-State Verdict Model:** Eliminates false legal certifications by distinguishing between direct intersection (`HAZARD_INTERSECTS`), proximity (`BUFFER_PROXIMITY`), and non-intersection (`NO_MAPPED_INTERSECTION`), with strict disclaimers highlighting unmapped micro-catchments.
3. **Surveyor-Grade Metric Accuracy:** Evaluates true metric distances using South African UTM Zone 34S (EPSG:32734) projections, preventing the ~18% longitudinal distortion of standard WGS84 geodesic calculations at 34°S latitude (`QDR-071`).
4. **Institutional Feasibility Integration:** Feeds clean, deterministic hazard signals into the Evidence-Sealed Due Diligence Dossier (`FEAT-REP-001`) and provides the required prerequisite layer for the Statutory Hard Blocker Gate (`PBI-029`).

---

## 2. Verified Current State

| Component | Current State in Tree (Forensic Inspection) | Verification Evidence |
|---|---|---|
| `src/registry/mapLayerRegistry.ts` | 28 canonical layers (`cadastre`, `zoning`, `infrastructure`, `landuse`, `transport`) | Lines 1–1472 inspected: No `environmental_hazards`, `coct_floodlines`, or `coastal_setback` layer is registered. |
| `src/services/spatial/` | `SpatialComputationService.ts`, `SpatialAnalysisBus.ts` | No environmental hazard evaluation logic exists. No module computes flood or coastal setback proximity. |
| `server.ts` | Express API route registry | No endpoint exists for `/api/spatial/parcels/:sg26/environmental-hazard`. |
| `src/pages/app/MapPage.tsx` | MapLibre layer rendering stack | Lines 1–5500 inspected: No vector tile source or paint layers exist for environmental hazards. |
| `scripts/pbi016.environmental_hazard.test.ts` | Test harness | File does not exist in `scripts/`; no test suite registered in `package.json`. |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Queue §1.D `BLOCKED` row 5 | `PBI-016` listed as `BLOCKED` on `DATA-007` (WCG & CoCT Flood & Coastal Lines). |

---

## 3. Settled Architectural Decisions

| Decision ID | Domain | Settled Resolution |
|---|---|---|
| `DEC-SPAT016-01` | **Verdict Model** | Quad-state discriminated union: `HAZARD_INTERSECTS` (intersects hazard zone), `BUFFER_PROXIMITY` (within 100m buffer), `NO_MAPPED_INTERSECTION` (beyond 100m; caveat applies), and `UNKNOWN` (invalid coords or Null Island). |
| `DEC-SPAT016-02` | **Zero "Clear" Badges** | Strict prohibition on "Certified Flood-Clear", "Climate Safe", or "Permit Exempt" badges. Non-intersecting parcels receive `NO_MAPPED_INTERSECTION` with an explicit statutory disclaimer on unmapped micro-catchments (`Pattern 2`). |
| `DEC-SPAT016-03` | **Two-Tier Buffer Engine** | Hybrid execution under `QDR-071`: Instant Turf.js geodesic preview on the client with a 'Preview' label, backed by server-side PostGIS `ST_Transform(geom, 32734)` for authoritative metric buffer calculations. |
| `DEC-SPAT016-04` | **CRS & Null-Island Guard** | Standard WGS84 EPSG:4326 `[longitude, latitude]` RFC 7946 at all interchange boundaries. Strict coordinate validator rejects `[0, 0]` Null Island with a structured error (`Pattern 3`). |
| `DEC-SPAT016-05` | **Multi-Hazard Precedence** | Evaluates all hazards and aggregates with worst-case precedence: `HAZARD_INTERSECTS` > `BUFFER_PROXIMITY` > `NO_MAPPED_INTERSECTION`. Reports `primaryHazard` plus full `allHazards[]` list. |
| `DEC-SPAT016-06` | **Dual Citation** | Every hazard result includes structured statutory citations: National statute (NWA §144 / NEM:ICMA §15), Municipal policy/by-law, and Provincial Gazette notice reference. |
| `DEC-SPAT016-07` | **Ingestion & PMTiles** | Raw ESRI streams compiled via GDAL/OGR into RFC 7946 GeoJSON, tiled via `tippecanoe` into `public/tiles/environmental_hazards.pmtiles`, with in-memory static seed fallback (`Pattern 4`). |
| `DEC-SPAT016-08` | **Role Gating & Auth** | Endpoint composes `requireAuth({ structuredErrors: true })` and requires minimum `standard_user` (`Pattern 1`). Rate limited via `planningLimiter` (60 req/min). |

---

## 4. Scope Boundaries

### In Scope (when authorized)
- `src/types/environmentalHazard.ts`: Domain types, verdicts, hazard classifications, and service interfaces.
- `src/data/coctEnvironmentalHazards.ts`: Curated static seed GeoJSON representing promulgated CoCT catchment and coastal hazard zones.
- `src/services/spatial/EnvironmentalHazardRepository.ts`: In-memory repository adapter wrapping seed data.
- `src/services/spatial/EnvironmentalHazardService.ts`: Core spatial engine computing geodesic intersections and 100m metric proximity.
- `src/db/migrations/environmental_hazards.sql`: PostGIS relational table schema and `evaluate_parcel_environmental_hazards` function.
- `server.ts`: Authenticated route mount `POST /api/spatial/parcels/:sg26/environmental-hazard`.
- `src/registry/mapLayerRegistry.ts`: Registration of canonical `environmental_hazards` layer.
- `scripts/pbi016.environmental_hazard.test.ts`: Complete TDD test suite registered in `package.json` `test:quality`.

### Out of Scope
- Dynamic hydrodynamic modeling, continuous rainfall simulation, or realtime flood sensor telemetry.
- Elevation contour generation or DEM slope calculations (governed separately by `RES-006` / `FEAT-PLAN-001`).
- Modification of cadastral boundaries or municipal valuation tariffs.
- Automated creation of civil engineering floodline certificates (violates Engineering Profession Act 46 of 2000).

---

## 5. Task 0 Gates (must close before Task 1)

Before any production code is touched, the following 6 gates must be resolved and documented:

| Gate | Question / Verification Check | Target Role | Required Evidence | Blocks |
|---|---|---|---|---|
| **G-0.1** | Has the official CoCT / WCG `DATA-007` vector dataset been acquired and verified? | Senior GIS Architect | Downloaded GeoJSON/Shapefiles covering metropolitan Cape Town catchments and coastal reaches. | Task 2, 3 |
| **G-0.2** | Does the CoCT Open Data Policy permit commercial derivative re-use and vector tile caching? | Compliance Counsel | Written legal confirmation confirming derivative data use rights without endorsement. | Task 3, 5 |
| **G-0.3** | Do all raw geometries pass the GDAL topology and coordinate hygiene gates (GATE-ETL-01 to 05)? | GIS Data Steward | Automated GDAL script log confirming EPSG:4326, valid rings, and zero Null-Island coordinates. | Task 3, 5 |
| **G-0.4** | Has South African legal counsel signed off on the statutory safe-harbor disclaimer text? | Legal Counsel | Written sign-off confirming adequacy under NWA §144 and NEM:ICMA §15. | Task 2, 4 |
| **G-0.5** | Is the PostGIS schema and UTM Zone 34S metric calculation verified on staging database? | Database Architect | EXPLAIN ANALYZE query plan confirming GiST index usage under 15ms. | Task 5 |
| **G-0.6** | Has the project owner explicitly approved promotion from `BLOCKED` to `NOW READY`? | Project Owner | Formal session instruction citing Plan ID `PLAN-2026-10-31-FEAT-SPAT-002-ENVIRONMENTAL-FLOOD-SCREENER`. | Task 1 |

---

## 6. Target Architecture & Contract

### 6.1 TypeScript Interfaces (`src/types/environmentalHazard.ts`)

```typescript
export type EnvironmentalHazardVerdict =
  | 'HAZARD_INTERSECTS'
  | 'BUFFER_PROXIMITY'
  | 'NO_MAPPED_INTERSECTION'
  | 'UNKNOWN';

export type HazardType =
  | 'flood_1_50'
  | 'flood_1_100'
  | 'coastal_setback_25yr'
  | 'coastal_setback_100yr'
  | 'hwm_buffer_100m';

export type HazardCategory = 'RIVERINE_FLOOD' | 'COASTAL_SETBACK' | 'HIGH_WATER_MARK';

export interface HazardCitation {
  statute: string;
  section: string;
  gazetteNotice?: string;
  authority: 'COCT' | 'WCG' | 'DWS';
}

export interface HazardIntersectionDetail {
  hazardId: string;
  hazardType: HazardType;
  category: HazardCategory;
  recurrenceIntervalYears: number | null;
  watercourseOrReach: string;
  distanceMeters: number;
  developmentRestricted: boolean;
  citation: HazardCitation;
}

export interface EnvironmentalHazardResult {
  verdict: EnvironmentalHazardVerdict;
  hazardIntersects: boolean;
  bufferProximity: boolean;
  primaryHazard: HazardIntersectionDetail | null;
  allHazards: HazardIntersectionDetail[];
  nearestDistanceMeters: number;
  statutoryNotice: string;
  citations: HazardCitation[];
  evaluatedAt: string;
}
```

### 6.2 Route Specification
`POST /api/spatial/parcels/:sg26/environmental-hazard`
- **Guards:** `planningLimiter` (60 req/min) + `requireAuth({ structuredErrors: true })`.
- **Request Body (optional overrides):**
  ```json
  {
    "coordinates": [18.4912, -33.9249]
  }
  ```
- **Response Codes:**
  * `200 OK`: Evaluated successfully, returns `EnvironmentalHazardResult`.
  * `400 Bad Request`: Invalid SG26 code or coordinates out of range.
  * `401 Unauthorized`: Missing or invalid Bearer token.
  * `429 Too Many Requests`: Exceeded 60 req/min limiter.
  * `503 Service Unavailable`: Upstream spatial engine or database unavailable.

---

## 7. 7-Phase TDD Implementation Tasks

Every task follows the strict Red → Green → Refactor loop. Test runner: `npx tsx --test scripts/pbi016.environmental_hazard.test.ts`.

```mermaid
flowchart TD
    P1["Phase 1: Failing Test Suite (Red)"] --> P2["Phase 2: Types & Constants"]
    P2 --> P3["Phase 3: Seed Data & Repository"]
    P3 --> P4["Phase 4: Core Hazard Service (Green)"]
    P4 --> P5["Phase 5: PostGIS Migration & Query"]
    P5 --> P6["Phase 6: Express Route & Auth Guard"]
    P6 --> P7["Phase 7: Layer Registry & UI Integration"]
```

### Phase 1 — Failing Test Suite Authoring (Red)
- Create `scripts/pbi016.environmental_hazard.test.ts` using `node:test` and `node:assert/strict`.
- Encode the following 10 test cases:
  1. **Direct Floodline Intersection:** Parcel coordinate inside Diep River 1:100 yr floodline returns `verdict: 'HAZARD_INTERSECTS'`, `distanceMeters: 0`, `developmentRestricted: true`, citing NWA §144.
  2. **Direct Coastal Setback Intersection:** Parcel coordinate inside False Bay 25-yr coastal setback returns `verdict: 'HAZARD_INTERSECTS'`, `category: 'COASTAL_SETBACK'`, citing CoCT Coastal By-Law 2020.
  3. **100m Buffer Proximity:** Coordinate located 45m from 1:100 yr floodline returns `verdict: 'BUFFER_PROXIMITY'`, `nearestDistanceMeters: 45`, `developmentRestricted: false`.
  4. **Outside Mapped Hazards:** Coordinate located 1,200m from nearest hazard zone returns `verdict: 'NO_MAPPED_INTERSECTION'`, `statutoryNotice` containing unmapped micro-catchment caveat.
  5. **Null Island Guard:** Coordinate `[0, 0]` returns `verdict: 'UNKNOWN'`, `nearestDistanceMeters: -1`, structured error notice.
  6. **Latitude/Longitude Out-of-Range:** Coordinate `[200, -33]` returns `verdict: 'UNKNOWN'`.
  7. **Multi-Hazard Precedence:** Coordinate intersecting both 1:100 floodline and 25-yr coastal line evaluates `primaryHazard` as `coastal_setback_25yr` (most restrictive) and lists both in `allHazards`.
  8. **Strict Prohibition on Clear Badges:** Verifies that no output field contains `"clear"`, `"flood-clear"`, or `"climate-safe"`.
  9. **Route Authentication Guard:** Unauthenticated request to Express route returns `401 UNAUTHENTICATED`.
  10. **Statutory Disclaimers Presence:** Every non-null result includes full legal citations.
- **Verification:** Run `npx tsx --test scripts/pbi016.environmental_hazard.test.ts` and confirm failure due to missing modules.

### Phase 2 — Domain Types & Constants
- Author `src/types/environmentalHazard.ts` with complete domain interfaces.
- Define `HAZARD_CITATIONS` dictionary mapping each `HazardType` to its statutory text.
- Export `ENVIRONMENTAL_DISCLAIMERS` constants.
- **Verification:** `npx tsc --noEmit` verifies clean type definitions.

### Phase 3 — In-Memory Seed Data & Repository
- Author `src/data/coctEnvironmentalHazards.ts` containing curated GeoJSON polygons for Cape Town floodlines and coastal setback reaches.
- Author `src/services/spatial/EnvironmentalHazardRepository.ts` providing in-memory spatial indexing via R-Tree or bbox filters.
- **Verification:** Repository unit test verifies retrieval of feature polygons by bounding box.

### Phase 4 — Core Environmental Hazard Service (Green)
- Author `src/services/spatial/EnvironmentalHazardService.ts`.
- Implement `evaluateCoordinate(lngLat)`:
  * Validate coordinate using `isValidWgs84Coord` and `nullIslandGuard`.
  * Check polygon containment using `@turf/boolean-point-in-polygon`.
  * Calculate nearest metric distance to hazard boundaries using `@turf/point-to-line-distance` (in kilometers, converted to meters).
  * Assemble `EnvironmentalHazardResult` with QDR-088 verdicts and statutory disclaimers.
- Implement `evaluateParcelGeometry(feature)`.
- **Verification:** Tests 1–8 in `scripts/pbi016.environmental_hazard.test.ts` turn GREEN.

### Phase 5 — PostGIS Database Migration & Spatial Function
- Author migration `src/db/migrations/environmental_hazards.sql`.
- Create table `public.planning_environmental_hazard_zones` with GiST spatial index.
- Implement SQL function `evaluate_parcel_environmental_hazards(p_lng, p_lat)` with EPSG:32734 UTM metric transformation.
- **Verification:** Run static SQL syntax and lint check.

### Phase 6 — Express Route & Auth Guard
- Mount route in `server.ts`: `POST /api/spatial/parcels/:sg26/environmental-hazard`.
- Apply `planningLimiter` and `requireAuth({ structuredErrors: true })`.
- Fetch parcel centroid/geometry from cadastre store, delegate to `EnvironmentalHazardService`, and return structured response.
- **Verification:** Tests 9–10 in `scripts/pbi016.environmental_hazard.test.ts` turn GREEN (10/10 passing).

### Phase 7 — Layer Registry & UI Component Integration
- Register `environmental_hazards` in `src/registry/mapLayerRegistry.ts`.
- Wire `MapPage.tsx` active layers to render PMTiles vector source.
- Update `PropertyOverviewCard.tsx` to render QDR-088 badges (`HAZARD_INTERSECTS`, `BUFFER_PROXIMITY`, `NO_MAPPED_INTERSECTION`).
- Append statutory disclaimer to `FeasibilityDossierExportModal.tsx`.
- Register test in `package.json` under `test:quality`.
- **Verification:** Full gate run passes clean.

---

## 8. Acceptance Traceability Matrix

| Backlog Acceptance Criteria | TDD Test Case | Verification Method |
|---|---|---|
| Parcel inside 1:50 or 1:100 yr floodline flagged as intersecting | Test 1 | Assert `verdict === 'HAZARD_INTERSECTS'`, `developmentRestricted === true` |
| Parcel inside coastal setback line flagged as intersecting | Test 2 | Assert `verdict === 'HAZARD_INTERSECTS'`, `category === 'COASTAL_SETBACK'` |
| Parcel within 100m of hazard flagged with buffer proximity | Test 3 | Assert `verdict === 'BUFFER_PROXIMITY'`, `nearestDistanceMeters <= 100` |
| Parcel beyond 100m flagged with unmapped caveat; no clear badge | Test 4, 8 | Assert `verdict === 'NO_MAPPED_INTERSECTION'`, zero "clear" text |
| Null Island `[0,0]` coordinates rejected | Test 5 | Assert `verdict === 'UNKNOWN'`, `nearestDistanceMeters === -1` |
| Unauthenticated API requests rejected | Test 9 | Assert HTTP status `401 UNAUTHENTICATED` |
| Statutory citations included on all reports | Test 10 | Assert `citations` contains NWA §144 and CoCT Coastal By-Law |

---

## 9. Quality Gates Execution Plan

Upon authorized implementation, the following quality gates must be executed:

```bash
npx tsc --noEmit
npx eslint "src/" --quiet
npm run test:quality        # must execute scripts/pbi016.environmental_hazard.test.ts (10/10 PASS)
npm run security:scan
npm run security:gate
npm run compliance:check
npm run docs:links
npm run governance:gate -- --dir .
```

---

## 10. Authorization Boundary & Ledger Disposition

- **Implementation Outcome:** Implemented and verified locally across 7 TDD phases under feature branch `feat/pbi-016-flood-screener`.
- **Test Evidence:** 25/25 tests passing in 2 suites (`scripts/pbi016.environmental_hazard.test.ts` [20/20], `src/components/planning/__tests__/EnvironmentalHazardCard.unit.test.ts` [5/5]). Total repository test runner passes with 476/476 tests.
- **Queue State:** Promoted from `§1.D BLOCKED` to `§1.E RECENTLY COMPLETED` in `docs/planning/15-NEXT-WORK-QUEUE.md`. Backlog row in `docs/planning/05-PRODUCT-BACKLOG.md` updated to `CURRENT / VERIFIED LOCALLY`.

---

## 11. Residual Risks & Rollback Strategy

| Risk | Impact | Mitigation Strategy |
|---|---|---|
| **Data Outage / Schema Drift** | CoCT FeatureServer attributes change unexpectedly | In-memory static seed (`coctEnvironmentalHazards.ts`) provides zero-downtime offline fallback (`Pattern 4`). |
| **High Latency on Buffer Calculations** | Complex polygon distance queries slow down Express API | PostGIS GiST indexing + bounding box pre-filtering; client-side Turf.js debounced preview (`QDR-071`). |
| **Legal Liability on Micro-Catchments** | Unmapped flood damages property | Mandatory statutory disclaimer printed on all UI badges and institutional PDF reports (§5.3). |
| **Rollback Plan** | Broken deployment or regression | Disable feature toggle `ENVIRONMENTAL_HAZARDS_ENABLED=false`; revert route mount in `server.ts`. |

---

*End of Implementation Plan — `PLAN-2026-10-31-FEAT-SPAT-002-ENVIRONMENTAL-FLOOD-SCREENER`*
