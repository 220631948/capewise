<!--
FILE: docs/qa/GIS_DOMAIN_CORRECTNESS.md
PURPOSE: Audit current spatial coordinate, projection, geometry/topology, zoning-envelope, and environmental/heritage data paths against repository invariants and recorded tests.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Initial read-only GIS domain audit. No external data calls, database queries, tests, or source edits were performed.
-->

# GIS domain correctness audit — 2026-11-02

## Scope and evidence standard

This review inspects the current TypeScript spatial types/services, static environmental and heritage datasets, and existing test registration. It does **not** query PostGIS, municipality endpoints, external registries, official cadastral records, Gazette sources, or current legal rules. It does not run tests. Statements about current official CRS assignment, geometry, zoning rights, hazard coverage, or statutory status are **NOT RUN** unless the code itself is being described.

Labels:

- **SOURCE FACT** — observable in current code/configuration with file and line evidence.
- **RECORDED TEST** — a result reported by an existing QA document or plan; not rerun here.
- **STATIC RISK** — source path suggests a correctness gap; no live property/data result was reproduced.
- **NOT RUN** — requires external source, database, or runtime validation outside this audit.

## Spatial boundary and coordinate order

**SOURCE FACT:** repository spatial tuples are typed as `[longitude, latitude]`; `isValidLongitude`/`isValidLatitude` enforce finite WGS84 numeric ranges and `isValidWgs84Coord` applies them to the tuple (`src/types/spatial.ts:84-105`). The shared `nullIslandGuard` is a separate operation (`:95-101`). `types/spatial.ts` therefore separates universal coordinate-range validation from the application-specific rule against using `[0,0]` for calculations.

The test fixture makes this distinction explicit: it expects `[0,0]` to pass `isValidWgs84Coord` and `validateCoordinate`, but expects `nullIslandGuard([0,0])` to throw (`scripts/test_spatial_validation.ts:114-151`). The standalone test file contains assertions, but it is not listed in the `package.json` `test:spatial`, `test:quality`, `test:unit`, or `test:domain` script commands (`package.json:15-21`). The type guard must not be treated as the Null-Island calculation guard; each analysis boundary must call the latter or a stronger composite validator.

`SpatialComputationService.validateGeometry` accepts only Point, Polygon, and MultiPolygon, validates finite/ranged coordinate pairs, rejects Null Island positions, requires closed polygon rings with at least four points, then checks polygon self-intersections with Turf (`src/services/SpatialComputationService.ts:432-507,532-592`). This is useful input validation, but it is not proof that a supplied geometry is an authoritative cadastral boundary or is topologically valid against neighbouring parcels. Hole containment, polygon overlap/coverage, shared-boundary consistency, CRS metadata from the provider, and cadastral source identity need separate checks.

**Static edge risk:** `toEPSG3857(lng, lat)` checks numeric comparisons against the Web Mercator latitude limit but does not explicitly reject `NaN` or infinities before projecting (`src/services/SpatialComputationService.ts:407-419`). Because comparisons with `NaN` are false, invalid non-finite inputs can flow into the math and produce non-finite output. `toEPSG4326(x, y)` likewise performs the inverse formula without validating finite/projected-range inputs (`:421-430`). This audit did not run those methods.

The geometry test script covers a Cape Town 4326→3857 known coordinate and inverse round-trip, a Null Island buffer rejection, a valid polygon, and a bow-tie self-intersection (`scripts/test_gis_valuation_invariants.ts:95-145`). The current test file includes hand-authored assertions, but no current command result was produced in this audit.

## Projection, area/distance, and topology

- EPSG:3857 is used by `SpatialComputationService.toEPSG3857` as a spherical Web Mercator projection; it explicitly rejects latitude outside ±85.0511° (`src/services/SpatialComputationService.ts:407-419`). This is a rendering/projection operation, not a local engineering survey CRS.
- GeoJSON types document WGS84 `[longitude, latitude]`; MapLibre reprojects for display (`src/types/capewise.ts:141-153`; additional shared tuple contract in `src/types/spatial.ts:84-105`). The repository engineering convention names EPSG:2048/Lo19 for local metric analysis, but this source pass did not validate all distance/area consumers against that rule.
- `spatialAnalysisBus` validates `[lng,lat]`, Null Island, positive buffer radius, and an upper radius bound before Turf buffer work; geometry topology is checked via Turf (`src/services/spatialAnalysisBus.ts:126-152,273-278,345-358`). This is an in-memory JS analysis path, not a database topology/index audit.
- `EnvironmentalHazardService` uses Turf point/polygon intersection and meter-distance routines against its repository polygons (`src/services/spatial/EnvironmentalHazardService.ts:144-188,276-348`). Whether the hardcoded geometries and their metric proximity are accurate to official shoreline/flood survey data is **NOT RUN**.

**NOT RUN:** No query checked PostgreSQL geometry-column SRIDs, GiST/SP-GiST indexes, polygon validity, query plans, topology across adjacent parcels, or source-to-storage transform. Static GeoJSON types and unit fixtures are not database evidence.

## Statutory zoning and envelope inputs in GIS paths

The route/UI-facing 3D envelope service contains a static `DMS_ZONING_DATABASE` with per-code height, FAR, coverage, setback, and use parameters (`src/services/ZoningEnvelopeMassingService.ts:182-213`, additional zones at `:386-408`). It uses Turf area/buffer calculations and outputs GeoJSON for MapLibre. The rule disclaimer says formal development rights must be confirmed through a City zoning certificate (`:185-186`). Current statutory correctness of the numbers is **NOT RUN**.

There are multiple in-code zoning tables rather than one enforced shared dataset:

- `src/services/permitwise/dms2015RulesMatrix.ts:122-123,252-293` carries use rights and one set of SR2 envelope figures: FAR 1.0, coverage 80%, height 8.0 m.
- `src/services/ZoningEnvelopeMassingService.ts:214-237` carries another SR2 set: FAR 1.0, coverage 75%, height 8.0 m.
- `src/services/planning/PlanningScreeningService.ts:62-117` carries a third SR2 set: FAR 1.2, coverage 60%, height 11.0 m; its GB1 coverage is 75% (`:81-88`) while the DMS matrix reports 100% for GB1 (`dms2015RulesMatrix.ts:414-457`).

These are **confirmed internal source inconsistencies**, not a ruling on which set is legally correct. `scripts/pbi026.permit_rights_matrix.test.ts` exercises the PermitWise matrix, while the quality regression tests also assert selected `ZoningEnvelopeMassingService` results (`src/services/planning/capewise-quality.regression.test.ts:737-770`). Neither source code nor passing internal fixtures establish the current City schedule. A versioned single source and cross-consumer parity checks are needed before these values can be presented as statutory entitlements.

**Unknown zoning static risk:** `PlanningScreeningService.evaluateProposal` defaults missing/unrecognized zoning to SR1 and missing parcel area to 500 m² (`src/services/planning/PlanningScreeningService.ts:123-134`). `ZoningEnvelopeMassingService` also returns SR1 for unknown zoning (`:699-740`, parcel default at `:932-933`). This can turn missing source facts into plausible development rights. The newer `FeasibilityDossierService` explicitly marks unknown matrix categories unavailable (`src/services/permitwise/FeasibilityDossierService.ts:258-314`), but that fail-closed behavior is not shared across all paths.

## Heritage and environmental data provenance

**SOURCE FACT:** the heritage dataset is a static GeoJSON seed described as five core HPOZ precincts (`src/data/coctHeritageBoundaries.ts:10-18,60-75`); `HeritageService.DATASET_VERSION_DATE` is hardcoded to `2025-06-30` (`src/services/planning/HeritageService.ts:120-123`). Heritage result `retrievedAt` is generated at evaluation time; it does not mean the source dataset was refreshed then (`HeritageService.ts:192-197,239-245`). The 50 m proximity and Section 34 age checks are code behavior; the present-day legal trigger and spatial coverage were not checked against current HWC/City sources (`:127-182,249-356`).

The environmental dataset is likewise a static in-memory GeoJSON seed with selected flood/coastal reaches and source-authority/gazette/date strings in its feature properties (`src/data/coctEnvironmentalHazards.ts:36-55,71-85,112-147,174-240`). Its repository returns the bundled features and performs a simple first-ring bounding-box candidate filter (`src/services/spatial/EnvironmentalHazardRepository.ts:24-70`). `EnvironmentalHazardService` uses `evaluatedAt` timestamps and a conservative `NO_MAPPED_INTERSECTION` caveat (`:101-141,237-249`); no evidence establishes that the seven coded reaches are complete or current municipal hazard coverage.

The report generator separately sets flood exposure to `DATA_NOT_RELEASED` and instructs that site-specific hydrology is required (`src/services/permitwise/FeasibilityDossierService.ts:369-376`). This is not the same as proving that no hazard data exists: it is a scoped release/coverage statement about that dossier path. Reconcile the static hazard screen and dossier's release limitation before implying that either one is complete coverage.

**NOT RUN:** no external dataset fetch, authoritative-source license check, Gazette/HWC/City validation, geometry comparison, or data-freshness refresh occurred. Current legal applicability is not asserted.

## Existing verification evidence

| Existing evidence | Recorded scope/result | Limitation |
| --- | --- | --- |
| `docs/qa/gods-eye-view-integration-qa.md:13-19` | Historical 2026-09-09 matrix records `scripts/test_gis_valuation_invariants.ts` as 12/12 for projection, Null Island, and rates; records evidence preflight as 12/12. | Dated, not rerun; `test_gis_valuation_invariants.ts` is not a wired npm script. |
| `scripts/test_spatial_validation.ts:68-190` | Standalone assertions cover ranges, non-finite values, tuple structure, separate Null-Island guard, and zoning classification. | No current output recorded; not included in `package.json` test scripts. |
| `scripts/test_zoning_envelope_massing.ts` | Standalone zoning/envelope test file exists. | Not in `package.json` scripts; no current run result recorded here. |
| `npm run test:quality` | Existing route QA records **316 tests passed** (`docs/qa/route-navigation-accessibility-20261102.md:27`). Its package command includes PBI-026/030/032/033/035 and the planning quality regression tests (`package.json:16`). | Historical result from the recorded session; test pass establishes code expectations, not current statutory validity or external source accuracy. |
| `npm run test:spatial` | Package script wires environmental hazard and card tests (`package.json:15`). | **NOT RUN** in this audit; no fresh result recorded. |

## Correctness verdict and follow-up

- **PASS (source shape only):** the shared coordinate types document `[longitude, latitude]`, projection and geometry helpers exist, and analysis services have Null-Island/range checks at several boundaries.
- **PARTIAL:** geometry validation checks type, coordinate ranges, ring closure, and self-intersection for supported geometry types; it does not establish parcel-boundary topology against a canonical cadastre.
- **FAIL / high-risk source inconsistency:** multiple SR2/GB1 zoning parameter sets disagree; older/general screening and massing services may default missing/unknown zoning to SR1. Do not claim a single validated DMS rule source from these code paths.
- **NOT RUN:** current authoritative tariff, DMS amendment, heritage overlay, environmental hazard, cadastral geometry, CRS metadata, database SRID/index, license, and field spatial alignment checks.

Recommended next verification is an approved authoritative-source reconciliation with versioned data artifacts, plus runnable tests that fail closed for unknown zone/coordinates, compare rule-table parity across consumers, and validate captured CRS/topology/source version without substituting synthetic fixtures for official boundaries.

---

## Statutory Rate Calculation Verification (AGENTS.md §5)

**Canonical entry point — PASS:** `coctFY2025()` is the single canonical FY2025 entry point (`src/services/SpatialComputationService.ts:335-337`). All inspected call sites delegate to it: `SectionalTitleService.ts:131,184`, `PropertySpatialContextService.ts:158`, `TariffEstimator.tsx:114`, `RatesScorecard.tsx:128`, `CadastreDataTableModal.tsx:365`, `ParcelHoverTooltip.tsx:80`, `ValuationAppealsPage.tsx` (via service), `siteAssemblyService.ts:238`, `dossierSealMapping.ts:98`, `FeasibilityDossierService.ts:208`, `ArcGisSpatialGeoprocessingHUD.tsx:376`, `LiveMvpGisCard.tsx:205`, `DealDossierDrawer.tsx:163`, `DealMemoPDFReport.tsx:116`, `AddDealDialog.tsx:162`, `SceneOverlays.tsx:153`.

**No hardcoded promulgated rate factors in UI/export wrappers — PASS with caveat:** grep of `0.0063/0.0126/0.0130` across `src/` shows rate factors appear only inside `SpatialComputationService.ts` band definitions (FY2024/2025/2026) and in doc comments/type JSDoc examples. Callers do not hardcode them. `COCT_FY2025_STANDARD_FACTORS` is explicitly documented as "rebate-independent: never use these for calculations" (`SpatialComputationService.ts:319-325`).

**Monthly rates formula — PASS:** `computeValuationMatrix` computes `monthlyPropertyRates = (taxableValue * rateFactor) / 12` with rebate applied to the base (`src/services/SpatialComputationService.ts:660-664`). `calculateValuation` applies band rebate to valuation then `(taxableValuation * rateFactor) / 12` (`:384-388`). These two methods differ in rebate semantics (noted in file change header at `:69-71`), but both use the canonical `(taxable * factor) / 12` monthly formula.

**Residential R300,000 rebate — PASS:** `computeValuationMatrix` sets `exemptValue = isCommercial ? 0 : 300000` and `taxableValue = max(0, cleanValue - exemptValue)` (`src/services/SpatialComputationService.ts:656-657`). `calculateValuation` instead applies `selectedBand.rebatePercent` as a percentage of valuation (different semantics — see header note at `:69-71`). The R300k fixed exemption is canonical in `computeValuationMatrix`/`coctFY2025`.

**Hardcoded interim uniform rates (SAPOA litigation) — STATIC RISK, clearly demarcated:** `valuationAppealService.ts:101-103` hardcodes `uniformRateFactor = isCommercial ? 0.0126 : 0.00654` and `FeasibilityDossierService.ts:212` hardcodes `interimFactor = isCommercial ? 0.01308 : 0.00654`. Both are explicitly labeled as post-SAPOA interim uniform rates for litigation display, not the promulgated sliding scale, and are accompanied by `SAPOA_LITIGATION_DISCLAIMER` (`valuationAppealService.ts:69-70`). These are presentation-only, not sealed (`dossierSealMapping.ts:31`).

**Statutory rate source applicability — NOT RUN:** `AGENTS.md §5` itself discloses that repository fiscal-year tables are implementation evidence, not confirmation of current statutory tariffs, and that tariff applicability remains unverified. `valuationAppealService.ts:41` notes "source tariff applicability remains unverified." No external CoCT tariff confirmation was performed in this audit.

**VERDICT:** Promulgated rate math is single-sourced and correct in shape; interim uniform rates are hardcoded but explicitly demarcated as litigation-display only; statutory tariff currency is unverified against current CoCT sources.

