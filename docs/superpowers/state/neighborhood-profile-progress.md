# Neighborhood Profile & Accessibility Intelligence — Progress Tracker

**Updated:** 2026-09-13T11:06:00+02:00  
**Active Branch:** `feat/neighborhood-accessibility-profile`

---

## 1. Slices Status

- [x] **Slice 0 — Audit and Decisions**: COMPLETED
  - Artifact created: `docs/decisions/neighborhood-profile-audit.md`
  - All 8 audit items answered with zero source files modified.
- [x] **Slice 1 — Backend Contracts and Places Proxy**: COMPLETED
  - Created `src/services/neighborhood/categoryMap.ts` (`CATEGORY_PLACE_TYPES`, `NEARBY_FIELD_MASK`, `DETAILS_FIELD_MASK`, `ALLOWED_RADII = [800, 1500, 3000]`).
  - Created `src/types/neighborhood.ts` (contracts for `PlaceRecord`, `CategorySummary`, `NearestCategoryIndicator`, `NeighborhoodProfileResult`, and structured errors).
  - Created `src/services/neighborhood/fixtures.ts` (Cape Town CBD verified POI fixtures across all 9 categories).
  - Refactored `server.ts`: mounted `POST /api/places/nearbySearch` and `GET /api/places/details/:placeId` with auth/tenant context, radius allowlist, budget limiter, tenant-scoped 30-day cache, and fixture mode. Purged legacy mock retreat places.
  - Created `scripts/test-neighborhood-slice1.ts` (42/42 passing assertions).
  - Verified `npx tsc --noEmit` (0 errors), `npx eslint --quiet` (0 errors).
- [ ] **Slice 2 — Spatial and Accessibility Computation**: READY TO START
- [ ] **Slice 3 — Panel UI (No Map Yet)**: PENDING
- [ ] **Slice 4 — Map Layer**: PENDING
- [ ] **Slice 5 — Agent-Core Integration**: PENDING
- [ ] **Slice 6 — Tenant QA and Documentation**: PENDING

---

## 2. Files Touched in Slices 0 & 1
- `docs/decisions/neighborhood-profile-audit.md` (created)
- `docs/superpowers/state/neighborhood-profile-progress.md` (updated)
- `src/services/neighborhood/categoryMap.ts` (created)
- `src/types/neighborhood.ts` (created)
- `src/services/neighborhood/fixtures.ts` (created)
- `server.ts` (modified: added `/api/places/nearbySearch`, `/api/places/details/:placeId`, purged mock retreat fallbacks)
- `scripts/test-neighborhood-slice1.ts` (created)

---

## 3. Decisions Made in Slice 1
1. Radius allowlist strictly enforced: `{800, 1500, 3000}` (default 1500; invalid values return 400 `invalid_radius`).
2. Category request budget strictly enforced: `<=9` categories per profile request (exceeding returns 400 `budget_exceeded`).
3. Results per category capped at 20 (`maxResultCount <= 20`).
4. Google Places API (New) field mask prefix enforced: `places.` for Nearby Search, no prefix for single Place Details.
5. Cache key in Firestore incorporates `tenantId` (`tenant_${tenantId}_parcel_${parcelId}_r${radius}_cat_${catHash}`) with 30-day TTL.
6. Google Places evidence classified as tier: `'provider'` (distinct from municipal/OSM Tier 1).
7. Fixture mode supported via `x-places-fixture: true` header or `PLACES_FIXTURE_MODE=true` env var.
8. Unconfigured Routes API strictly yields `routeDistanceMeters: null`, `routeDurationMinutes: null`, and `routeUnavailableReason: 'routes_api_unconfigured'`.

---

## 4. Commands Run & Results
- `npx tsc --noEmit`: 0 errors
- `npx eslint --quiet server.ts "src/services/neighborhood/" "src/types/neighborhood.ts" scripts/test-neighborhood-slice1.ts`: 0 errors
- `npx tsx scripts/test-neighborhood-slice1.ts`: 42 / 42 passing assertions

---

## 5. Next Concrete Action
Proceed to **Slice 2 — Spatial and Accessibility Computation**:
- Create `src/services/neighborhoodProfile.ts` implementing `calculateNeighborhoodProfile`:
  - Parcel geometry validation (GeoJSON Polygon/MultiPolygon or point centroid).
  - Turf `pointOnFeature` representative coordinate calculation.
  - Turf `circle` or `buffer` generation for map search envelope.
  - Turf `distance` straight-line calculation (meters).
  - Nearest place indicator per category (school, healthcare, transit, parks, shopping, food, emergency, government, recreation).
  - Zero composite score in v1; transparent per-category proximity indicators only.
  - `routeDistanceMeters: null` throughout with `routeUnavailableReason`.
  - GeoJSON FeatureCollection generation with category styling properties for MapLibre rendering.
  - Structured `EvidenceItem[]` generation for evidence engine.
- Create automated test suite `scripts/test-neighborhood-slice2.ts`.
- Run verification gate: `tsc`, `eslint`, and test suite execution.
