<!--
FILE: docs/plans/2026-10-27-architecture-and-defect-register.md
PURPOSE: Architecture map of the inspected slice plus a dated defect register with verified/open/hypothesis status.
LAST-VERIFIED: 2026-10-27
AUTHORITY: Medium (dated register; CURRENT_STATE_AUDIT owns the standing P0 list)
CHANGE NOTES:
  - 2026-10-27: Authored with the repository-assessment pass; D-01..D-03 record fixes, D-04..D-10 record untouched debt.
  - 2026-10-27 (second batch): D-04 fixed across eight TS sites, D-05 reproduced with PROJ and fixed, D-10 fixed; D-11 added.
-->

# Architecture & Defect Register — 2026-10-27

> **Register ID:** `DEFECTS-2026-10-27`
> **Base revision:** `5deb8e2`
> **Status vocabulary:** `FIXED` (changed in this pass, validated) · `OPEN` (verified, untouched) ·
> `HYPOTHESIS` (reported, not reproduced here) · `DEFERRED` (open, explicitly out of this pass)

---

## A. Architecture of the inspected slice

```
MapLibre draw event (MapPage.onDrawCreate)
        │
        ▼
SpatialComputationService.validateGeometry(geometry)   ← range + ring gate (new), Turf kinks, bbox
        │
        ├── MapPage lasso/box selection  (any isValid:false now blocks the flow)
        └── useSpatialValidation hook    (surfaces isValid + errorReason to drawing UI)

RightDetailDrawer / EnvironmentTab / EnvironmentalSummaryCard
        │
        ▼
SolarPotentialPanel ──POST /api/maps/solar──► Google Solar proxy ──► solar.googleapis.com
        │
        └── renders kW / MWh only when solarPotential exists (new); otherwise a no-coverage card

TariffEstimator (exported, unmounted)
        │
        └── SpatialComputationService.computeValuationMatrix(…, '2025')  ← canonical bands
            plus local water/sanitation/refuse/electricity tariff constants
```

### A.1 Invariants to preserve

1. **EPSG:4326 `[longitude, latitude]`** at every GeoJSON/JSON boundary (`AGENTS.md` §3).
2. **Null-Island rejection** for analysis centres and stored geometry; no plausible-coordinate
   substitution (`AGENTS.md` §3, §19.8).
3. **Canonical statutory rates** only through `coctFY2025()` / `computeValuationMatrix`
   (`AGENTS.md` §5).
4. **Provider evidence or nothing** — no numeric yield without a provider payload; no municipal
   authority label on a CapeWise heuristic (D9, `AGENTS.md` §13).
5. **No tenant-scoped data in shared caches**; authorization is server-side (`AGENTS.md` §6, §9).

### A.2 Patterns worth keeping

- Static service methods returning a typed result object (`SpatialValidationResult`) rather than
  throwing for user-supplied geometry; throwing only in the low-level ring helpers.
- Early returns per failure mode, each with a distinct `errorReason`.
- Regression suite that imports the real service and exits non-zero (`package.json:15`).
- Component-level loading / unavailable / error branches before the success render.

## B. Defect register

| ID | Severity | Finding | Evidence (as found at `5deb8e2`) | Status |
|---|---|---|---|---|
| **D-01** | P0 | `validateGeometry` accepted out-of-range positions, empty points, unclosed rings and short rings; empty `Point` counted as 1 coordinate | `SpatialComputationService.ts:404-505`; audit `CURRENT_STATE_AUDIT.md:38`; local probes reproduced | **FIXED** |
| **D-02** | P0 (trust) | `SolarPotentialPanel` invented `5.6 kW` / `8.4 MWh` (14 panels, 28 m²) with no provider data and badged it `Tier-0 · CoCT Solar Model` | `SolarPotentialPanel.tsx:131-138,148`; mounted at `EnvironmentTab.tsx:191`, `RightDetailDrawer.tsx:1817`, `EnvironmentalSummaryCard.tsx:61` | **FIXED** |
| **D-03** | P0 (`AGENTS.md` §5) | `TariffEstimator` hardcoded `0.006843` / `0.013686` / R450,000 while its header claimed `coctFY2025()` delegation | `TariffEstimator.tsx:40-53,84-97`; canonical `SpatialComputationService.ts:314,578` | **FIXED** (component unmounted) |
| **D-04** | P0 | Hardcoded rate factors in live valuation/appeal/cadastre/planning code and generated formula text | Seven paths listed at `CURRENT_STATE_AUDIT.md:39`, plus `FeasibilityDossierService.ts:199`, `cadastreExportService.ts:389,646`, `ExportChoiceDialog.tsx:372` | **FIXED (TS)** — eight computation sites delegate to `computeValuationMatrix`; formula text derives from `COCT_FY2025_STANDARD_FACTORS`. Residual: Postgres `calculate_property_rates` mirror |
| **D-05** | P0 | Lo19 inverse mirrored the longitude and substituted `[18.4241, -33.9249]` for invalid input | `cctOpenDataClient.ts:143-183`, call site `:798` | **FIXED** — PROJ fixture `45803.28, 3742119.36 → 18.5053429, -33.8047966` matches within `1e-4`; invalid/Null-Island input returns `null` (check 40) |
| **D-06** | P0 | Imported raster/vector tile endpoint resolves by layer ID without an observed tenant check | `server.ts:4741-4793`; audit `:33` | **DEFERRED** — `server.ts` is dirty in the primary checkout |
| **D-07** | P0 | Dossier authenticity hashes selected JSON in a process-local map, not PDF bytes | `server.ts:6431-6677`; audit `:40` | **DEFERRED** — architectural, needs ADR |
| **D-08** | P1 | Egress dual-write contract breached for `solar.googleapis.com` and `places.googleapis.com` | `envSolar.ts:64`, `neighborhoodProfile.ts:156` vs `server.ts:702-720`; audit `:46` | **DEFERRED** — contract wording needs a decision |
| **D-09** | P2 | Five pre-existing `docs:links` failures (missing `PROJECT_MAP.md`, missing pbi-029 plan, untracked research note) | `verify-doc-links.mjs` output, quoted in the validation plan | **OPEN** — pre-existing |
| **D-10** | P2 | `validateGeometry` only consulted `hasSelfIntersection` in the MapPage lasso path; other `isValid:false` reasons did not block selection | `MapPage.tsx:2946-2950` | **FIXED** — any invalid geometry blocks and shows `errorReason` (check 42) |
| **D-11** | P2 | `TimeSeriesSliderHUD` labels band factors as `'0.0063%'` / `'0.0065%'`, which is 100× too small (the factor is 0.63%) | `TimeSeriesSliderHUD.tsx:105-109` | **OPEN** — historical rows have no matching band year; needs a display decision |
| **D-12** | P0 (trust) | Fallback/synthetic erf records can retain live/verified labels and reach search suggestions | Audit finding #7 (`CURRENT_STATE_AUDIT.md`): `cctOpenDataClient.ts:759-775`, `capeTownMunicipalSearch.ts:287-304`, `useErfSearch.ts:393-398` | **OPEN** — audit-reported, not re-verified here; remediation choice (remove vs label synthetic) is a product decision |
| **D-13** | P0 (trust) | `PlanningScreeningService` defaults missing zoning/area and can emit clear/compliant language | Audit finding #8: `PlanningScreeningService.ts:128-163,241-277` | **OPEN** — audit-reported; needs an explicit insufficient-data branch, not a default fill |

### B.1 Why the remaining items are still open

- **D-04 residual** is the Postgres `calculate_property_rates` function. PL/pgSQL cannot import the
  TypeScript band table; replacing the literals means changing a seeded schema object, which is a
  migration decision rather than a source edit.
- **D-06/D-07** live in `server.ts`, which carries uncommitted PBI-028 changes; editing it here
  would mix workstreams and make the user's diff unreviewable.
- **D-08** is a contract disagreement: hosts are reached by direct server-side fetch, so the
  allowlist is not the enforcement boundary the docstring claims. The fix is either declarations
  or wording, and that choice belongs to the owner.
- **D-09** is pre-existing link drift; repairing it by inventing or committing unrelated files
  would be worse than recording it.
- **D-11** is a display-only defect in historical timeline rows; the correct percentage needs a
  fiscal-year decision, not a mechanical string swap.
- **D-12/D-13** are standing P0 trust findings from the audit that were not re-verified in this
  pass. Both need a product/behaviour decision (remove fabricated fallbacks vs label them; block
  screening vs default-fill), so they are registered rather than patched.

## C. Compatibility notes

- **D-01 fix:** geometry previously accepted with out-of-range coordinates or unclosed rings now
  returns `isValid:false`. Closed rings of ≥4 positions are unaffected; the existing valid-polygon
  regression assertion still passes. Callers that only inspect `hasSelfIntersection` (D-10) keep
  their current behaviour.
- **D-02 fix:** properties without Google Solar coverage show a no-coverage card instead of
  numbers. This is a visible content removal, not an API change.
- **D-03 fix:** rates now follow the canonical FY2025 bands (R300,000 exclusion, `0.0063`/`0.0126`).
  The component is unmounted, so no current screen changes. The local utility constants remain
  FY2024/25 tariff-book values and are not part of the canonical band table.
- **D-04 fix:** every affected screen now includes the canonical band rebate, which the old local
  maths omitted. A standard-band R1,000,000 residential property moves from R368 to R312/month;
  commercial moves from R1,050 to R893. This is the documented canonical behaviour, not a new
  policy. Export/PDF formula text now prints the derived factors. Where a zoning code exists,
  classification also follows the canonical detector: mixed-use/industrial scenarios use the
  commercial factor, and the suitability drawer stops applying the commercial factor to residential
  parcels.
- **D-05 fix:** `reprojectLoToWgs84` returns `[lng, lat] | null`. Callers that previously depended
  on the Cape Town substitution now receive `null` and must treat the coordinate as unusable.
  `getLiveErfRecord` returns `null` in that case; no other call site exists.
- **D-10 fix:** invalid lasso/box geometry now blocks selection instead of silently proceeding.
  Closed rings of ≥4 in-range positions are unaffected.
- No database, route, authentication or persistence contract changed in this pass.
