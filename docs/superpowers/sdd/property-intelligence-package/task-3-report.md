# Task 3 Report: Comparable Sales Data Upgrade

**STATUS**: Complete

**COMMIT**: `1a31cee` (`feat(cma): upgrade comparable sales finder to real cadastre data with confidence tiers (Task 3)`)

## Test & Verification Summary
- `npx tsc --noEmit`: PASS (exit 0, 0 errors)
- `npx eslint --quiet src/components/property/ComparableSalesFinder.tsx`: PASS (exit 0, 0 errors)
- Synthetic artifact scan: 0 synthetic polar-coordinate perturbations or fake road names remain (`Somerset`, `Waterkant`, `polarAngle`, `polarDistance` completely removed).
- Cadastre sourcing: Queries `searchOfflineCadastre` with active parcel suburb/allotmentArea and map center; falls back gracefully to `CORE_CAPE_TOWN_SEED_FIXTURES`.
- Data confidence provenance: Valuation displayed with `DataConfidenceTier.COMPUTED` ("GV2025 Roll" / `coctFY2025()`), sales price marked `DataConfidenceTier.UNAVAILABLE` ("Deeds Office data not integrated").
- GIS accuracy: Turf geodesic distance calculated in EPSG:4326 (`[longitude, latitude]`); Null Island `[0, 0]` coordinates strictly rejected.

## Implementation Details

### 1. Eliminated Synthetic / Deterministic Candidate Generation
- Removed artificial polar angle and radius formulas (`polarAngle`, `polarDistance`, `Math.cos`, `Math.sin`).
- Removed hardcoded fake street names (`Somerset`, `Waterkant`, `Main`, `Kloof`, `Regent`, `Bree`, `Long`, `Napier`).
- Removed fabricated ERF increment logic (`parseInt(erf) + (idx + 1) * 31`).

### 2. Real Cadastre Candidate Discovery Engine
- Built asynchronous candidate discovery on parcel change or mount:
  1. Queries offline cadastre via `searchOfflineCadastre(suburbQuery, { mapCenter: { lat, lng }, limit: 50 })`.
  2. If fewer than 5 candidates are returned, performs a broader query across metropolitan Cape Town.
  3. If still fewer than 5 candidates, merges verified records from `CORE_CAPE_TOWN_SEED_FIXTURES`.
- Filters out the subject parcel itself by matching `erfNumber` or parcel `id`.
- Filters candidate parcels within the search buffer: default 1km, gracefully relaxing up to 2km if fewer than 5 candidates are within the 1km radius (capped at 2km).

### 3. Multi-Factor 100-Point Scoring Matrix
Implemented the standard 4-subscore evaluation model:
1. **Zoning Match (Max 30 pts)**:
   - Exact match (`cleanBase === cleanCand` or matching zoning codes): 30 pts (`Exact Match`).
   - Same family match (SR vs SR, GR vs GR, GB vs GB, MU vs MU, etc.): 18 pts (`Close Match`).
   - Different zone: 5 pts (`Different Zone`).
2. **Area Variance (Max 25 pts)**:
   - `<= 10%` delta: 25 pts.
   - `<= 25%` delta: 17 pts.
   - `<= 50%` delta: 10 pts.
   - `> 50%` delta: 2 pts.
3. **Valuation Consistency (Max 25 pts)**:
   - Computes City of Cape Town roll valuation using canonical `SpatialComputationService.coctFY2025()`.
   - `<= 15%` delta: 25 pts.
   - `<= 30%` delta: 18 pts.
   - `<= 50%` delta: 9 pts.
   - `> 50%` delta: 1 pt (or 12 pts fallback if missing).
4. **Proximity (Max 20 pts)**:
   - `<= 200m`: 20 pts.
   - `<= 500m`: 15 pts.
   - `<= 800m`: 8 pts.
   - `<= 1000m`: 4 pts.
   - `<= 2000m`: 2 pts.
- Ranks top 10 comparable records descending by score.

### 4. 4-Tier Data Confidence Badging
- Sourced `ConfidenceBadge` and `DataConfidenceTier` from `@/components/ui/ConfidenceBadge` and `@/types/confidence`.
- Decorated valuation column with `DataConfidenceTier.COMPUTED` and source `"GV2025 Roll"`.
- Decorated sales transaction data with `DataConfidenceTier.UNAVAILABLE` and source `"Deeds Office data not integrated"`.
- Set `lastSalePrice: null` on all `ComparableResult` objects to ensure no fabricated transaction figures are displayed.

### 5. Map Interactions & Accessibility
- Maintained `map:center-on-feature` custom event dispatching with target point geometry `[candidate.lng, candidate.lat]`.
- Maintained `onFlyTo` and `onSelectCandidate` callback prop triggers.
- Added descriptive `aria-label={`Focus map on ERF ${comp.erfNumber}`}` to fly-to buttons.
- Added `role="feed"` with `aria-label="Comparable properties"` to the scrollable list container.
- Added honest empty state and loading pulse indicator while querying offline cadastre records.

### 6. Truthful §10 Header Documentation
- Replaced outdated and duplicate file header comments with a complete, truthful 10-section header detailing PURPOSE, RESPONSIBILITIES, ARCHITECTURE ROLE, KEY ELEMENTS, DEPENDENCIES, DATA FLOW, CHANGE NOTES, and AI AGENT NOTES.

## Changed Files
- `src/components/property/ComparableSalesFinder.tsx` (MODIFIED)
- `.superpowers/sdd/property-intelligence-package/task-3-report.md` (CREATED)
