<!--
FILE: docs/ai/spatial-compliance-matrix.md
PURPOSE: Spatial compliance status matrix — release-blocking findings SP-01..SP-07, coordinate
  and CRS boundary rules per feature area, and the seven proposed acceptance gates.
  Companion to capewise-full-feature-implementation-plan.md §Canonical overlay design / §Acceptance.
LAST-VERIFIED: 2026-10-06 08:25 +0200
CHANGE NOTES:
  - 2026-10-06: initial publication, distilled from the read-only spatial audit
    (.ai-memory/evidence/2026-10-06-full-feature-recovery/full-feature-audit-spatial.md, LAST-VERIFIED 2026-10-06T07:56:06+0200).
    Findings are diligence evidence, NOT statutory certification; SP-01..SP-06 are release-blocking.
-->

# Spatial compliance matrix — CapeWise full-feature recovery

Scope: EPSG:4326 interchange boundary with Null-Island rejection, EPSG:3857 render-only rule,
EPSG:2048 Lo19 transformation boundary, geometry validation before writes, and provenance
confidence classification. Source code is the final arbiter; this matrix records audit state
on branch `fix/qa-p2-sheet-default-closed` (2026-10-06).

## 1. Findings status table

| ID | Severity | Finding (FACT, cite) | Verified probe | Required remediation (PROPOSED) | Blocks |
| --- | --- | --- | --- | --- | --- |
| SP-01 | P0 | Synthetic search record fabricates coordinates/area/valuation/SG26 then labels `statutory_verified`, `2023 GV Roll`, `CoCT Cadastral Verified` with live timestamps — `src/utils/capeTownMunicipalSearch.ts:232,241-255,267-269,290-307`; wired into real erf search `src/hooks/useErfSearch.ts:393-398` | Source read (no municipal lookup in that function) | Remove synthetic records from ordinary diligence; failed/ambiguous lookup → UNKNOWN/UNAVAILABLE/AMBIGUOUS preserving requested identifier; demo fixtures only if visibly tagged and export-ineligible | Tasks 2, 6, browser states 04/13 |
| SP-02 | P0 | SG26 synthesized as 4+4+8+5+5 and collisions for distinct inputs — `src/types/domain.ts:300-320`, `capeTownMunicipalSearch.ts:269`, `PropertyOverviewCard.tsx:128-135`, `useErfSearch.ts:362,440,520`, `OmniSearchPalette.tsx:299,551,830`, `PlacesAutocompleteInput.tsx:175`; tests codify invented output `capewise-quality.regression.test.ts:873-898` | VERIFIED: `formatSyntheticSg26` returned identical keys for distinct areas and distinct erf numbers (audit output) | SG26 opaque exact source-issued id; preserve leading zeros; absent → null; no derivation from erf; do NOT swap in another guessed layout (no primary component spec obtained); quarantine old synthetic keys | Tasks 2, gate 2 |
| SP-03 | P0 | Hand-rolled EPSG:2048 Lo conversion mirrors longitude (`centralMeridian - lngRad` at `cctOpenDataClient.ts:183`, `D=-y/N1` :174), guesses CRS by magnitude :146, maps invalid → Cape Town CBD :185, `getLiveErfRecord` :798-801 converts every invalid input as Lo19 | VERIFIED: `projinfo EPSG:2048` = Hartebeesthoek94/Lo19 westing(Y)/southing(X); `cs2cs` reference fix + function extracted in Node VM reproduced mirror: source point → 19.4947°E (expected 18.5053°E); NaN → CBD; [0,0] → [19,0] | Explicit source CRS + datum + axis-order contract; authoritative transformation lib (e.g. proj4 — currently ABSENT, plan Tier-2 question) or server-side projection; finite/domain/area guards; structured invalid-coordinate failure preserving originals; control-point tests both sides of meridian, swapped axes, [0,0], NaN/Inf, wrong zone, round trips | Tasks 2, 3, gate 3 |
| SP-04 | P0/P1 by write reach | `SpatialComputationService.validateGeometry` (`:406-505`) lacks finite/range checks, ring closure, holes-in-shells, arity; bbox failure only warned `:484-485`; consumers `spatialAnalysisBus.ts:275,360`, `MapPage.tsx:2889` | VERIFIED: probe returned `isValid:true` for Point [200,95], empty Point (bbox `[null,null,null,null]`), unclosed 3-vertex Polygon | Strict structural + coordinate validation then robust topology check before any write/analysis; automatic repair separate, delta recorded, legal-boundary edits never auto-repaired; wire `validateAndSanitizeFeature` (currently no production consumer) at mutation boundary | Tasks 3, gate 4 |
| SP-05 | P0 | Planning engine converts absent evidence to clear/compliant: unknown zoning→SR1, unknown area→500m², substring zone match (`PlanningScreeningService.ts:128-132`), "Compliant with primary rights" `:158-163`, absent heritage flags → no restrictions `:227-250`, invented dataset versions `:275-277`; no R1/R2 (renamed effective 2025-10-01) alias contract | Source read; disclaimer `:272` conflicts with affirmative result text | Missing/unknown/stale/overlay/title/heritage/identity evidence → review-required or insufficient-evidence; advisory only, never approvals; SPLUMA five principles as evidence dimensions, not a numeric compliance score | Task 8, gate 5 |
| SP-06 | P0 | Live lookup invents valuation/zoning: defaults SR1 + R2,100,000 then `status:'live'` + `verificationStatus:'verified-source-record'` (`cctOpenDataClient.ts:762-777`); provenance names WC SG Cadastre vs CoCT FeatureServer `:849-856`; ID failure → synthetic CBD `:784-790`; coordinate path correctly keeps valuation null `:842-844`; demo fallback truthfully labeled `:670,:707-715` but still quarantined | Source read | Unify connector parsing/field provenance; absent stays absent; fetch timestamp ≠ field verification; verify layer+record identity before enrichment; quarantine dynamic fallback from diligence | Tasks 2, 6, gates 1, 6 |
| SP-07 | P1 | Authority-looking constants: heritage rectangles w/ Gazette strings, no source URL/scale/version (`coctHeritageBoundaries.ts:60-134`, Bo-Kaap `:79-83`); `HeritageService.ts:144,177` asserts mandatory NHRA/MPBL + 50m "statutory buffer" (exact boundaries/buffer rule NOT verified — UNVERIFIED, not confirmed fabricated); comparable conversion invents ERF/coords `SpatialComputationService.ts:827-837`, neutral score for missing valuation `:679-682`; `server.ts:6523` default "certified GV2025" narrative, `:6530` random `COCT-OB-2025-...` objection ids; FY2025 band table `:185-240` hardcodes rates w/o source metadata — legal correctness UNVERIFIED | Source read; tariff schedules NOT reconciled | Quarantine/review all authority-looking constants; record missingness; municipal receipt ids only from municipal acknowledgement; canonical `coctFY2025()` prevents duplicate math but ≠ correctness in law | Tasks 5, 6, 8, gate 6 |

## 2. Coordinate & CRS rules by feature area (FACT audit `:114-118` unless noted)

| Area / feature | Input (interchange) | Render | Transformation boundary | Rule / trap |
| --- | --- | --- | --- | --- |
| MapLibre GeoJSON (all map features) | WGS84 `[lng, lat]` degrees | EPSG:3857 inside renderer only | None — do NOT preproject on the way in | AGENTS.md §3 "reproject GeoJSON on the way in" is contradictory governance debt (INFERENCE: renderer handles projection — MapLibre LngLat + RFC 7946) |
| `toEPSG3857` (`SpatialComputationService.ts:381`) | — | — | Has NO external callers | Do not make it a new ingestion boundary; Web Mercator metres ≠ ground survey metres |
| CoCT connector Lo19 (`cctOpenDataClient.ts`) | source-native EPSG:2048 westing/southing | via WGS84 | only via explicit, tested transform (SP-03 fix) | Never guess CRS from magnitude; never fall back to CBD/[0,0] |
| Buffer/analysis/Null-Island guard | `[lng, lat]` lon ∈ [-180,180], lat ∈ [-90,90]; reject `[0,0]` | — | turf.js in 4326 | `toEPSG3857` clamps lat ±85.0511 — do not widen (AGENTS.md §3) |
| Tile cache (`tileCacheService`), vector tiles | tile z/x/y + WGS84 sources | 3857 tiles | none | IndexedDB keys URL-only → tenant-sensitive exclusion needed (feature matrix row) |
| Massing / 3D (`ZoningEnvelopeMassingService`) | WGS84 plan geometry; heights are model units | renderer 3857 | none required | advisory model — no cadastral claim |
| PDF / dossier / exports | WGS84 coordinates as text; no projection claims | n/a | none | field lineage survives search→map→drawer→comparison→export (gate 1) |
| Future local-grid consumers | declare source CRS/datum/axis explicitly | — | proj4 (ABSENT) or server projection — plan open question | Cape Datum ≠ WGS84 equivalence; NGI transformation guidance required |

**Provenance/confidence taxonomy (audit `:118-120`):** custodian, dataset/layer, record id +
SG26 + join key, effective/update/retrieval dates, geometry CRS/axis/datum/units,
transformation method, resolution/scale/accuracy (UNKNOWN permitted), coverage, lineage,
completeness, license, access class, evidence status, content hash. Current
`ParcelRecordProvenance` (`src/types/domain.ts:202-211`) lacks most fields; hash proves bytes,
not truth. Statuses: VERIFIED_SOURCE_FETCH / SOURCE_ASSERTED / DERIVED / DEMO|SYNTHETIC (never
verified) / UNKNOWN|UNAVAILABLE|AMBIGUOUS — none imply SANS conformance or survey grade.

## 3. Proposed acceptance gates (audit `:159-167`, adopted by plan §Acceptance)

| # | Gate |
| --- | --- |
| 1 | No invented official id/geometry/valuation/zoning on missing/timeout/empty/ambiguous lookup; field lineage survives search→map→drawer→compare→export |
| 2 | Source SG26 exact or null; no collisions across allotments; old synthetic keys quarantined |
| 3 | EPSG:2048 regression vs independent PROJ/NGI fixtures both sides of meridian; no guessed CRS/location fallback; datum+accuracy limitations reported |
| 4 | GeoJSON validation rejects malformed/nonfinite/out-of-range/topologically invalid before write/analysis; legal boundary edits out of auto-repair |
| 5 | Unknown/missing legal evidence never yields clear/compliant; R1/R2 effective-date aliases, overlays, title, heritage, zoning extracts are explicit reviewed inputs |
| 6 | Dossier/export labels draft/internal ids and evidence status; no fabricated municipal receipt, certified valuation, or lodged-objection claim |
| 7 | Metadata contract reviewed vs accessible authorities; SANS1878 conformance UNVERIFIED until licensed standard + documented assessment exist; no invented precision/confidence percentages |

**NOT RUN by the spatial audit (and NOT run by this planning pass):** full eslint/tsc/
test:quality/build/security gates (baseline logs from 07:53-07:58 today stand separately),
database topology probes, live parcel/control-survey validation, legal conformance
certification, real tariff reconciliation, professional credential checks. Pure-function probes
establish the listed defects, not complete system coverage.
