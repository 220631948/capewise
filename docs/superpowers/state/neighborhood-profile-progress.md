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
- [x] **Slice 2 — Spatial and Accessibility Computation**: COMPLETED
  - Created `src/services/neighborhoodProfile.ts` with Turf `pointOnFeature`, `circle`, and `distance`.
  - Enforced exact straight-line distance, category grouping, nearest indicators, GeoJSON FeatureCollection generation, and Tier-0/provider evidence records.
  - Strictly enforced `routeDistanceMeters: null` with `routeUnavailableReason: 'routes_api_unconfigured'` and zero composite scores in v1.
  - Created `scripts/test-neighborhood-slice2.ts` (37/37 passing assertions).
  - Verified `npx tsc --noEmit` (0 errors), `npx eslint --quiet` (0 errors).
- [ ] **Slice 3 — Panel UI (No Map Yet)**: READY TO START
- [ ] **Slice 4 — Map Layer**: PENDING
- [ ] **Slice 5 — Agent-Core Integration**: PENDING
- [ ] **Slice 6 — Tenant QA and Documentation**: PENDING

---

## 2. Files Touched in Slices 0, 1 & 2
- `docs/decisions/neighborhood-profile-audit.md` (created)
- `docs/superpowers/state/neighborhood-profile-progress.md` (updated)
- `src/services/neighborhood/categoryMap.ts` (created)
- `src/types/neighborhood.ts` (created)
- `src/services/neighborhood/fixtures.ts` (created)
- `server.ts` (modified: added `/api/places/nearbySearch`, `/api/places/details/:placeId`, purged mock retreat fallbacks)
- `scripts/test-neighborhood-slice1.ts` (created)
- `src/services/neighborhoodProfile.ts` (created)
- `scripts/test-neighborhood-slice2.ts` (created)

---

## 3. Decisions Made in Slice 2
1. Representative parcel coordinate computed via Turf `pointOnFeature` ensuring it lies inside parcel boundaries.
2. Search buffer polygon generated using Turf `circle` with 64 steps in EPSG:4326.
3. Straight-line distance computed via Turf `distance` (geodesic kilometers converted to meters).
4. No composite score in v1: raw per-category indicators (`nearestPlace`, `nearestStraightLineDistanceMeters`) only.
5. Strict route distance semantics: `routeDistanceMeters: null`, `routeDurationMinutes: null`, and `routeUnavailableReason: 'routes_api_unconfigured'`.
6. GeoJSON Point FeatureCollection generated for MapLibre rendering with category attributes.
7. Dual-tier evidence records generated: Tier 0 for computed straight-line distances and 'provider' tier for Google Places amenities.

---

## 4. Commands Run & Results
- `npx tsc --noEmit`: 0 errors
- `npx eslint --quiet src/services/neighborhoodProfile.ts scripts/test-neighborhood-slice2.ts`: 0 errors
- `npx tsx scripts/test-neighborhood-slice2.ts`: 37 / 37 passing assertions

---

## 5. Next Concrete Action
Proceed to **Slice 3 — Panel UI (No Map Yet)**:
- Create `src/components/neighborhood/NeighborhoodProfile.tsx`:
  - Main container in `RightDetailDrawer` under `amenities` tab.
  - Radius selector `{800m, 1500m, 3000m}`.
  - Generate profile action button (explicit user trigger).
  - Category summaries list with counts and nearest place indicator.
  - Category filter chips and search input.
  - Explicit transit caveat banner (minibus taxi reality).
  - Graceful provider-unavailable state (missing key, quota exceeded, 503).
  - Dark mode and design tokens compliant with `src/index.css`.
- Update `src/components/map/RightDetailDrawer.tsx` to mount `NeighborhoodProfile`.
- Verify build with `npx tsc --noEmit` and `npx eslint --quiet`.
