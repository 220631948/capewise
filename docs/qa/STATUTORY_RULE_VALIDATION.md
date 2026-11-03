<!--
FILE: docs/qa/STATUTORY_RULE_VALIDATION.md
PURPOSE: Audit the statutory-rate and planning-rule implementations for internal consistency, source/date provenance, known fallback behavior, and existing regression-test coverage without making current-law claims.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Initial source-only statutory validation audit. No external law/source checks or code/test changes were made.
-->

# Statutory rule validation — 2026-11-02

## Scope and legal-currency boundary

This review compares current repository code, test definitions, and recorded QA results for CoCT rates, DMS planning/zoning rights, heritage, and environmental constraints. No current municipal tariff schedule, Gazette, court order, By-Law amendment, valuation roll, HWC dataset, or environmental data feed was fetched or independently verified.

**Legal/current-source status: NOT RUN.** Values named “statutory,” “promulgated,” “interim,” “current,” “official,” or a fiscal year below describe repository code and output labels only; they are not confirmation that those values or rules are legally operative on 2026-11-02.

## 1. Municipal valuation and rates

### Current implementation facts

- `COCT_TEMPORAL_VALUATION_BANDS` contains FY2024 factors 0.0061/0.0122, FY2025 factors 0.0063/0.0126, and FY2026 factors 0.0065/0.0130 (`src/services/SpatialComputationService.ts:129-309`). `COCT_VALUATION_BANDS` aliases the FY2025 array (`:306-310`).
- `SpatialComputationService.coctFY2025()` explicitly selects FY2025 (`:327-347`). `computeValuationMatrix()` applies a fixed R300,000 residential exemption, then a band rebate percentage, then monthly factor / 12; it rounds monthly property rates and totals (`:598-687`). This describes current source logic only.
- `computeValuationMatrix()` defaults to FY2025 without a date. When it receives a `Date`, it maps July–December to that calendar year and January–June to the previous year (`:623-649`). The method emits `freshnessTimestamp: new Date().toISOString()` (`:674-685`); this is calculation time, not evidence that the roll or tariff source was refreshed then.

### Internal divergences and risk

1. **Separate calculation path used by Compare.** `calculateValuation()` selects its band using a different assessment-date mapping: January–June → current year, July–December → year+1 (`src/services/SpatialComputationService.ts:353-370`), opposite to `computeValuationMatrix()` for the same `Date`. It subtracts `valuation * band.rebatePercent` and does not apply the fixed R300,000 deduction (`:380-388`). `LiveCompareColumn` calls this path directly (`src/components/compare/LiveCompareColumn.tsx:142-147`). Compare output can therefore diverge from `coctFY2025()`/`computeValuationMatrix()` for both date and rebate handling. This is a **SOURCE FACT**, not an externally validated rate defect.
2. **Interim tariff models are hardcoded outside the temporal band table.** `FeasibilityDossierService` presents a second “post-judgment interim uniform” model with factors `0.00654` and `0.01308`, plus a hardcoded notice naming *SAPOA v City of Cape Town, 30 April 2026* (`src/services/permitwise/FeasibilityDossierService.ts:202-235`). `valuationAppealService` has a separate interim model using 0.00654 residential and 0.0126 commercial (`src/services/valuationAppealService.ts:100-103,347-359`). The year/category values differ between these paths and the canonical FY2025 band factors. The cited judgment, its operative order, rate categories, effective date, rebate treatment, and current appeal status are **NOT RUN**; the notices must not be presented as current legal advice until checked against primary sources.
3. **Roll/year labels are not bound to source evidence.** `FeasibilityDossierService` reads `feature.lastValuation` or `properties.currentValuationZar` and displays the value as a valuation without an input roll/year citation (`src/services/permitwise/FeasibilityDossierService.ts:184-189`). A separate server PDF labels a client-supplied `valuationZar` as “GV2025” (`server.ts:7132-7140`). No current roll record, base date, parcel identifier linkage, or source snapshot is verified in this audit.
4. **Unvalued data is handled in one dossier path, but fallback/model behavior remains.** The dossier distinguishes `VALUED` from `UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED` (`FeasibilityDossierService.ts:207-255`), which is a useful fail-closed status. Its Tier-2 score defaults to 75 and sub-scores to 80/70/85 when options are missing (`:328-367`); those values are synthesized defaults, not parcel measurements. They must be disclosed as model defaults or omitted, not presented as verified property facts.

### Statutory validation status

The feature docs explicitly warn that `coctFY2025()` is a legacy implementation entry point, not confirmation of today’s tariff, and require the applicable roll, base date, notice/form, and objection period to be checked (`docs/features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md:29,35`). This source-only audit agrees with that limitation.

## 2. DMS zoning, rights, and development envelopes

### Source inventory

The repository has multiple separate zoning/rule representations:

- `src/services/permitwise/dms2015RulesMatrix.ts:122-123` provides detailed use classifications and envelope values by code.
- `src/services/ZoningEnvelopeMassingService.ts:182-213,214-237,386-408` provides its own zone database for 3D envelope and setback generation.
- `src/services/planning/PlanningScreeningService.ts:62-117` has a third, smaller `STATUTORY_ZONING_LIMITS` table used by planning screening.
- `src/services/permitwise/statutoryVersions.ts:24-61` has a local DMS version registry with v1.0, v2.0 and v2.4 effective dates. The code marks v2.4 as current (`:49-64`); that is repository state, not a current municipal legal validation.

### Internal disagreements and default-to-zone behavior

- The SR2 envelope values differ across tables: PermitWise DMS matrix has FAR 1.0, coverage 80%, height 8.0 m (`dms2015RulesMatrix.ts:252-293`); the massing database has FAR 1.0, coverage 75%, height 8.0 m (`ZoningEnvelopeMassingService.ts:214-237`); Planning Screening has FAR 1.2, coverage 60%, height 11.0 m (`PlanningScreeningService.ts:72-79`).
- GB1 coverage differs too: DMS matrix lists 100% (`dms2015RulesMatrix.ts:414-457`); the planning screening table lists 75% (`PlanningScreeningService.ts:81-88`). No current test cross-compares all consumers to one authoritative version.
- `PlanningScreeningService.evaluateProposal()` maps absent or unrecognized zoning to SR1 and absent parcel area to 500 m² (`PlanningScreeningService.ts:123-134`). `ZoningEnvelopeMassingService` also falls through to SR1 for unrecognized zoning (`:699-740`) and uses SR1 if parcel zoning is missing (`:932-933`). This risks turning missing source data into a plausible residential entitlement. The dossier path has a newer explicit unknown-zone status (`FeasibilityDossierService.ts:258-314`), but that behavior is not shared everywhere.
- `DevelopmentRightsService.normalizeZoningCode()` returns SR1 when zoning is absent and uses keyword mappings for otherwise unmatched text (`src/services/planning/DevelopmentRightsService.ts:293-367`). `StatutoryCurrencyService` also defaults a missing zoning code to SR1, and `computeNormativeRuleHash()` has the same default (`src/services/permitwise/StatutoryCurrencyService.ts:59-64`; `statutoryVersions.ts:82-85`). Route or dossier callers must supply and validate the actual zoning code before treating these results as parcel rights.

### Scheme currency registry/hash limits

The local version registry says DMS-2015-v2.4 is effective from 2024-06-01 with no end date (`src/services/permitwise/statutoryVersions.ts:49-64`). A separate public report verifier uses a hardcoded statutory amendment threshold of 2026-03-01 (`src/services/reports/ReportVerificationService.ts:33-37`), while the dossier’s judicial notice names a 2026-04-30 court decision (`FeasibilityDossierService.ts:202-203`). These dates are internal claim sources and are not externally reconciled here.

`computeNormativeRuleHash()` constructs a nested `parkingRules` object, then calls `JSON.stringify(canonicalNormativeState, Object.keys(canonicalNormativeState).sort())` (`statutoryVersions.ts:87-109`). The replacer list is derived only from root keys, so nested `standardRatio`, `pt1Ratio`, and `pt2Ratio` are not included in that key allowlist. The same hash also includes `schemeVersionId` (`:104-109`), so changing the version identifier changes the hash for every zone even if that zone’s own rule values are unchanged. Current `pbi035.scheme_amendment_detection.test.ts` checks determinism and historical-vs-current version detection, but not nested parking rule sensitivity or unrelated-zone invalidation (`scripts/pbi035.scheme_amendment_detection.test.ts:93-124`). This is a static hash-coverage concern; no test was run here.

**Legal currency and parameter values: NOT RUN.** No DMS/MPBL schedule or amendment Gazette was compared with these static tables. Do not state that the local v2.4 entry or a zone envelope is the current official rule based on the code alone.

## 3. Heritage and environmental screening

- The heritage service declares a static dataset version date `2025-06-30` (`src/services/planning/HeritageService.ts:120-123`) and evaluates user-entered construction year or age against a 60-year threshold (`:127-182`). Its result timestamp is evaluation time, not a dataset refresh time (`:192-197`). Current NHRA/MPBL/HWC legal wording and the overlay polygons were not checked against official sources.
- The checked-in heritage GeoJSON describes five core precincts, not an exhaustive inventory (`src/data/coctHeritageBoundaries.ts:10-18,60-75`). Exact spatial coverage, Gazette citations, grading, and buffer placement are **NOT RUN** against HWC/City publications.
- The environmental service returns `UNKNOWN` for invalid/Null-Island inputs, distinguishes intersects/proximity/no-mapped-intersection, and uses a caution that unmapped means not “flood clear” (`src/services/spatial/EnvironmentalHazardService.ts:119-141,199-249`). The checked-in repository is an in-memory static seed (`EnvironmentalHazardRepository.ts:24-49`) with dated citations in feature properties (`src/data/coctEnvironmentalHazards.ts:36-55,71-85,112-147,174-240`). Completeness and current municipal flood/coastal restrictions are **NOT RUN**.
- `FeasibilityDossierService` labels floodline exposure `DATA_NOT_RELEASED` and calls for a site-specific hydrological assessment (`src/services/permitwise/FeasibilityDossierService.ts:369-376`). This scoped unavailable state should not be collapsed into a clean/no-risk claim; separate environmental screens use limited static polygons and do not prove complete coverage.

The source strings reference NHRA, NWA, NEM:ICMA, Coastal Management By-Law, gazettes, and HPOZ statuses. This document reports only that those strings and code branches exist. Current legal interpretation and source validity are **NOT RUN**.

## 4. Existing test evidence

| Evidence | What is recorded | What it does not prove |
| --- | --- | --- |
| `npm run test:quality` | Latest QA report records **316 tests passed** (`docs/qa/route-navigation-accessibility-20261102.md:27`). `package.json:16` wires PBI-026/027/029/030/032/033/035 and the planning regression suite. | Not a legal-source verification, external data validation, deployed service test, or proof that all parallel rule representations agree. Not rerun in this audit. |
| `scripts/test_gis_valuation_invariants.ts` | Historical QA matrix records **12/12** for projection, Null Island, and rate assertions (`docs/qa/gods-eye-view-integration-qa.md:13-19`, dated 2026-09-09). | Standalone script; not wired into current npm test scripts. The historical pass does not confirm current source or current tariffs. |
| `scripts/test_spatial_validation.ts` | Source has range, tuple, Null-Island, and zoning helper assertions (`:68-190`). | No output is recorded here; not wired into `package.json` test scripts. |
| `scripts/pbi035.scheme_amendment_detection.test.ts` | Source tests local version-list/hash/detection paths, including v2.4 and old v1.0 (`:85-124`). | The local version registry is its own fixture; tests do not validate current DMS or Gazette law. No independent current-law review. |
| `npm run test:spatial` | `package.json:15` wires environmental-hazard and UI-card tests. | **NOT RUN** during this audit; no pass is claimed. |

## 5. Validation verdict

- **PASS (source design):** coordinate tuple order is consistently documented as WGS84 `[longitude, latitude]`; Null-Island guards, ring closure, range checks, and self-intersection checks exist at several spatial boundaries.
- **PARTIAL:** those guards are split across helpers; range validation alone accepts `[0,0]`, and projection functions do not consistently reject non-finite values.
- **FAIL / internal mismatch:** competing municipal rate formulas/date mapping, multiple DMS envelope tables, and SR1 fallbacks mean the repository does not currently demonstrate one unified statutory rule path for all consumers.
- **NOT RUN:** today’s CoCT tariffs/rolls, active judicial order, DMS amendments, HWC heritage boundaries, municipal flood/coastal geometries, data licenses, spatial DB SRIDs/indexes, and any official parcel-level validation.

The next release gate should reconcile these code paths to dated primary-source artifacts, mark derived/unverified inputs explicitly, fail closed on unknown zoning/valuation, and add behavioural parity tests between services. It should not convert dated figures into current-law claims without external verification.
