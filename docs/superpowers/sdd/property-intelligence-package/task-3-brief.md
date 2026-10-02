# Task 3 Brief — Comparable Sales Data Upgrade

## TASK
Replace the synthetic/deterministic ComparableSalesFinder with a real cadastre-sourced
comparable parcels engine using the offline 700k+ parcel index.

## PURPOSE
The current ComparableSalesFinder generates fake properties via mathematical formulas.
CapeWise has a 700k+ offline cadastre index with real parcel data. This task connects
the CMA to real data, producing genuine comparable parcels scored by actual zoning,
area, and proximity matching.

## USER VALUE
Property analysts see real nearby parcels with actual erf numbers, addresses, areas,
and computed municipal valuations — not fabricated data. Sales transaction data is
honestly marked UNAVAILABLE.

## SCOPE
1. Modify `src/components/property/ComparableSalesFinder.tsx`:
   - Remove the deterministic/synthesized candidate generation
   - Import `searchOfflineCadastre` from `@/services/offlineCadastreService`
   - On mount (when active parcel changes), query the offline cadastre for parcels
     within a configurable radius (default 1km) of the active parcel centroid
   - Score each real parcel using `SpatialComputationService.filterComparableSales`
     or a local scoring function: zoning match (40%), area similarity (30%),
     proximity (30%)
   - Compute `coctFY2025()` valuation for each comparable parcel
   - Mark `lastSalePrice` as `null` with a badge "UNAVAILABLE — Deeds Office data
     not integrated"
   - Limit to top 10 scored results
   - Keep the fly-to-parcel functionality via `map:center-on-feature` event
2. Update the file header to reflect real data sourcing
3. Add a `DataConfidenceTier.COMPUTED` badge on the valuation column and
   `DataConfidenceTier.UNAVAILABLE` on the sales price column

## OUT OF SCOPE
- Deeds Office transaction data integration
- Server-side CMA API endpoint
- Modifying the CMA Studio in the comparables tab (separate component)
- Changes to SpatialComputationService

## FILES / MODULES
- MODIFY: `src/components/property/ComparableSalesFinder.tsx`

## INTERFACES
- Consumes: `searchOfflineCadastre(query)` → `ParcelRecord[]`
- Consumes: `SpatialComputationService.computeValuationMatrix()`
- Consumes: `ConfidenceBadge`, `DataConfidenceTier` from Task 1
- Produces: `ComparableResult[]` with real parcel data

## DEPENDENCIES
- `@/services/offlineCadastreService` (existing)
- `@/services/SpatialComputationService` (existing)
- `@turf/turf` (existing: distance, point, buffer)
- Task 1 types (DataConfidenceTier)

## ACCEPTANCE CRITERIA
1. No synthesized/deterministic candidate data remains
2. Comparables are sourced from the offline cadastre index
3. Scoring uses real zoning, area, and proximity
4. Valuation computed via `coctFY2025()` or equivalent SpatialComputationService method
5. Sales transaction column shows UNAVAILABLE badge
6. Top 10 results by score
7. Fly-to-parcel map interaction works
8. `npx tsc --noEmit` passes
9. `npx eslint --quiet "src/"` passes

## TEST REQUIREMENTS
- TypeScript compilation
- Manual verification that real erf numbers appear in results

## SECURITY REQUIREMENTS
- No PII exposure beyond existing cadastre data

## GIS REQUIREMENTS
- Distance calculation in EPSG:4326 via Turf geodesic
- Coordinates must be [lng, lat] format
- Reject Null Island [0,0]

## ACCESSIBILITY REQUIREMENTS
- Result list is keyboard-navigable
- Fly-to button has descriptive aria-label
- Score badges have alt text

## PERFORMANCE REQUIREMENTS
- Offline cadastre search is synchronous/cached — no network request
- Limit query radius to prevent scanning entire index (max 2km)
- Debounce re-computation on parcel change

## EVIDENCE REQUIREMENTS
- `npx tsc --noEmit` exit 0
- `npx eslint --quiet "src/"` exit 0

## STOP CONDITIONS
- Do not integrate Deeds Office data
- Do not modify SpatialComputationService
- Do not touch the CMA Studio component
- Do not create server endpoints
