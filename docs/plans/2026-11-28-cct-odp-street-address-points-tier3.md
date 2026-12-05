<!--
FILE: docs/plans/2026-11-28-cct-odp-street-address-points-tier3.md
PURPOSE: Level A TDD implementation plan for extending cctOpenDataClient.ts Tier 3 to query City of Cape Town Street Address Numbers from ODP_SPLIT_6/layer 1 (verified live FeatureServer). Reuses existing 3-tier cadastre architecture (LRU cache + demo fixture + live FeatureServer).
LAST-VERIFIED: 2026-11-28
CHANGE NOTES:
  - 2026-11-28: Created. Based on verified evidence RES-ODP-001 (Street Address Numbers live at ODP_SPLIT_6/layer 1 with 12 address fields and 5 confirmed sample records).
  - 2026-11-29: Status PLAN_DRAFT -> IMPLEMENTED. T1–T5 verified in the working tree; test registered in `test:quality`. T6 deliberately not done — the Land Parcels layer already supplies the address fields, so wiring would add a round trip per cache miss with no new field.
-->

# Implementation Plan — CCT ODP Street Address Points Tier 3

## 1. Status & Authorization

| Field | Value |
|---|---|
| **Status** | `IMPLEMENTED` (2026-11-29) — T1–T5 and verification T7–T8 landed in the working tree, and the new suite is registered in `test:quality`. T6 (consumer wiring) is deliberately not done: the Land Parcels layer already carries `ADR_NO`/`STR_NAME`/`OFC_SBRB_NAME`, so `getLiveErfRecord` does not need an extra upstream call. No deployment, workflow change, or queue promotion. |
| **Evidence basis** | `RES-ODP-001` (`docs/research/2026-11-28-cct-odp-dataset-verification.md`) — Street Address Numbers verified live at `esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1` |
| **Governning ADR** | [`ADR-0024`](../decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md) — GIS data provenance & spatial compute; [`ADR-0019`](../decisions/ADR-0019-property-identity-and-cadastral-lineage.md) — property identity model |
| **Related spec** | `docs/features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md` (FR-PERM-001.1 erf resolution) |
| **Source file** | `src/source_connectors/cctOpenDataClient.ts` |
| **Implemented in** | `src/source_connectors/cctOpenDataClient.ts` (`CctAddressRecord`, `queryCctStreetAddressNumbers`) + `scripts/cct-odp-address-points.test.ts` (registered in `test:quality`) |

---

## 2. Purpose & Business Problem

`cctOpenDataClient.ts` Tier 3 currently queries live CoCT ODP FeatureServers for parcels (`Property/FeatureServer`) and zoning (`Zoning/FeatureServer`), but **Street Address Numbers** (verified address points on `ODP_SPLIT_6/layer 1`) are not wired to the live service. Address lookup falls back to Tier 2 `CADASTRE_PARCELS_STORE` (`DEMO_FIXTURE_CADASTRE` provenance), which means address-based property search cannot return verified municipal addresses.

Verified evidence: Street Address Numbers layer returns point geometry with fields `ADR_NO`, `STR_NAME`, `FULL_ADR`, `OFC_SBRB_NAME`, `LU_ADR_STS_KEY`, `LU_ADR_TYPE_KEY`. Sample query returned 5 live records (e.g., "2 SURF Way KOMMETJIE", "1 DIEMAR Road KOMMETJIE").

**Intended outcome:** `cctOpenDataClient.ts` exposes a live Tier 3 query for Street Address Numbers, with provenance tracking (`ODP_SPLIT_6` source, retrieval timestamp), Null-Island rejection, and EPSG:4326 `[longitude, latitude]` coordinate contract per ADR-002/ADR-0024.

---

## 3. Document Control & Traceability

| Field | Value |
|---|---|
| **Plan ID** | `2026-11-28-cct-odp-street-address-points-tier3` |
| **Plan type** | Level A TDD implementation plan |
| **Source file** | `src/source_connectors/cctOpenDataClient.ts` |
| **Test file** | `scripts/cct-odp-address-points.test.ts` (new) |
| **Governing ADR** | `ADR-0024`, `ADR-0019` |
| **Related evidence** | `RES-ODP-001`, `RES-ODP-003` |
| **Existing tests** | `cctOpenDataClient` has no dedicated test file currently |
| **Quality gates** | `tsc --noEmit`, `eslint src/`, `npm run test:quality`, `docs:links`, `governance:gate` |

---

## 4. Requirements & Acceptance Criteria

### AC-1: Address Record Interface
Add a TypeScript interface `CctAddressRecord` with fields matching verified ODP_SPLIT_6/layer 1 attributes:
- `objectId: number`
- `adrNo: number` | `adrNoPrf: string` | `adrNoSfx: string` (address number components)
- `strName: string` (street name)
- `fullAdr: string` (full address)
- `ofcSbrbName: string` (official suburb name)
- `luAdrStsKey: number` (address status)
- `luAdrTypeKey: number` (address type)
- `center: { lng: number; lat: number }` (EPSG:4326 `[longitude, latitude]`)
- `source: 'cct-odp-street-address-numbers'`
- `retrievedAt: string` (ISO 8601)
- `provenance: 'cct-odp-street-address-numbers'`

### AC-2: Tier 3 Query Function
Add `queryCctStreetAddressNumbers(lng: number, lat: number, radiusM?: number): Promise<CctAddressRecord[]>` that:
- Queries `ODP_SPLIT_6/layer 1` FeatureServer `/query` endpoint via `/api/proxy`
- Uses EPSG:4326 `[longitude, latitude]` input (ADR-002/ADR-0024 contract)
- Rejects Null Island `[0,0]` and coordinates outside Western Cape bounds
- Returns address records with provenance and retrieval timestamp
- Falls back gracefully (empty array + provenance note) when service unavailable
- Does not present demo fixture as live address data

### AC-3: Provenance Tracking
Every returned address record must carry:
- `source: 'cct-odp-street-address-numbers'`
- `retrievedAt`: ISO 8601 timestamp of the live query
- `provenance: 'cct-odp-street-address-numbers'` (never `DEMO_FIXTURE_CADASTRE` for live results)

### AC-4: Tests
New test file `scripts/cct-odp-address-points.test.ts` with:
- Unit test: `CctAddressRecord` interface shape validation
- Unit test: Null Island rejection (`[0,0]` returns empty/null)
- Unit test: coordinate bounds validation (Western Cape bbox)
- Integration test: live query to `ODP_SPLIT_6/layer 1` returns address records with correct fields
- Integration test: service unavailable returns graceful fallback

### AC-5: No Regression
Existing `cctOpenDataClient.ts` functions (`queryCCTParcelsByCoords`, `queryCCTZoningByCoords`, `getLiveErfRecord`) continue to pass all existing tests.

---

## 5. Implementation Tasks (TDD Order)

| Task | Description | Test First? |
|---|---|---|
| T1 | Add `CctAddressRecord` interface to `cctOpenDataClient.ts` | Yes — interface shape test |
| T2 | Add `queryCctStreetAddressNumbers` function with `/api/proxy` call to `ODP_SPLIT_6/layer 1` | Yes — live query integration test |
| T3 | Add Null Island and Western Cape bounds validation | Yes — rejection tests |
| T4 | Add provenance tracking (`source`, `retrievedAt`, `provenance`) | Yes — provenance field tests |
| T5 | Add graceful fallback when service unavailable | Yes — fallback test |
| T6 | Wire function into existing `getLiveErfRecord` / address lookup path (optional, depends on caller needs) | No — caller integration |
| T7 | Run `tsc --noEmit`, `eslint src/`, `npm run test:quality` | Verification |
| T8 | Run `docs:links` and `governance:gate` | Verification |

---

## 6. Files Touched

| File | Action | Reason |
|---|---|---|
| `src/source_connectors/cctOpenDataClient.ts` | Edit | Add `CctAddressRecord` interface + `queryCctStreetAddressNumbers` function |
| `scripts/cct-odp-address-points.test.ts` | Create | TDD tests for AC-1 through AC-5 |
| `docs/research/2026-11-28-cct-odp-dataset-verification.md` | No change | Already documents the verified evidence |
| `docs/research/2026-11-28-cct-odp-spec-reconciliation.md` | No change | Already documents the spec mapping |

**Not touched:** `server.ts` (has unrelated uncommitted lead capture changes), `src/pages/*`, `src/components/*` (UI integration out of scope — address lookup UI integration is a separate task)

---

## 7. Dependencies & Prerequisites

| Dependency | Status | Evidence |
|---|---|---|
| `cctOpenDataClient.ts` Tier 3 (`/api/proxy` to `services6.arcgis.com`) | Implemented | Existing source |
| ODP_SPLIT_6 service health | Verified | RES-ODP-003 — HTTP 200 OK |
| Street Address Numbers layer (layer 1) | Verified | RES-ODP-001 — 12 fields, 5 sample records |
| `fetchJson` from `../lib/robustFetch` | Implemented | Existing dependency in `cctOpenDataClient.ts` |
| `getApiBaseUrl` from `../utils/apiConfig` | Implemented | Existing dependency in `cctOpenDataClient.ts` |

---

## 8. Risks & Limitations

| Risk | Mitigation |
|---|---|
| ODP_SPLIT_6 service downtime | Graceful fallback — return empty array with provenance note, never present demo fixture as live |
| CoCT Terms of Use commercial-use permissions not fully confirmed | Review full Terms before product launch (RES-ODP-004) |
| Address points may not match parcel polygons 1:1 | Do not conflate address points with parcel centroids (ADR-0019 — distinct identity layers) |
| Service may change field names without notice | Interface uses verified field names; add defensive field mapping with fallbacks |

---

## 9. Out of Scope

- UI integration (address search in `RightDetailDrawer`, `ParcelDetailPage`, etc.) — separate task
- Parcel-address linkage (spatial join between address points and parcel polygons) — separate task
- Address autocomplete/search UI — separate task
- Deployment, CI changes, queue promotion — not authorized by this plan

---

## 10. Definition of Done

- [x] `CctAddressRecord` interface added with all AC-1 fields
- [x] `queryCctStreetAddressNumbers` function added with live `/api/proxy` call
- [x] Null Island and bounds validation implemented
- [x] Provenance tracking (`source`, `retrievedAt`, `provenance`) on all records
- [x] Graceful fallback: upstream failure returns `[]`, never demo data as live
- [x] `scripts/cct-odp-address-points.test.ts` created with AC-4 tests
- [x] `tsc --noEmit` passes (0 errors)
- [x] `eslint src/` passes (0 errors)
- [x] `npm run test:quality` passes (all tests, including new suite — registered 2026-11-29)
- [x] `docs:links` passes
- [x] `governance:gate` passes

T6 (wire into `getLiveErfRecord`) is **not** done and is not required: the verified Land
Parcels layer already returns `ADR_NO`, `STR_NAME`, `LU_STR_NAME_TYPE` and `OFC_SBRB_NAME`,
so `getLiveErfRecord` already builds a live address from the parcel record. Calling the
address-point layer as well would add an upstream round trip per cache miss for no new
field. The address-point query remains a standalone connector capability for a future
reverse-geocode or point-to-address surface.

---

## 11. Evidence Register

| Evidence ID | Source | Access Date | Confidence |
|---|---|---|---|
| RES-ODP-001 | `esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1` | 2026-11-28 | Verified — 12 fields, 5 sample records returned |
| RES-ODP-003 | ODP_SPLIT service health check | 2026-11-28 | Verified — ODP_SPLIT_6 HTTP 200 OK |
