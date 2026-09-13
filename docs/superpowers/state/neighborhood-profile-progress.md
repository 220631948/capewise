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
- [x] **Slice 3 — Panel UI (No Map Yet)**: COMPLETED
  - Created `src/components/neighborhood/AccessibilitySummary.tsx`: raw proximity indicators per category, explicit route unconfigured notice, and transit coverage caveat banner.
  - Created `src/components/neighborhood/AmenityCategory.tsx`: collapsible category cards with place items, ratings, distance tags, and map focus triggers.
  - Created `src/components/neighborhood/NeighborhoodProfile.tsx`: main container with `{800m, 1500m, 3000m}` selector, fixture mode toggle, explicit trigger button, category filters, text search, and graceful error handling.
  - Updated `src/components/map/RightDetailDrawer.tsx` to mount `NeighborhoodProfile` in the `amenities` tab.
  - Verified `npx tsc --noEmit` (0 errors) and `npx eslint --quiet` (0 errors).
- [ ] **Slice 4 — Map Layer**: READY TO START
- [ ] **Slice 5 — Agent-Core Integration**: PENDING
- [ ] **Slice 6 — Tenant QA and Documentation**: PENDING

---

## 2. Files Touched Across Slices
- `docs/decisions/neighborhood-profile-audit.md` (created)
- `docs/superpowers/state/neighborhood-profile-progress.md` (updated)
- `src/services/neighborhood/categoryMap.ts` (created)
- `src/types/neighborhood.ts` (created)
- `src/services/neighborhood/fixtures.ts` (created)
- `server.ts` (modified: added `/api/places/nearbySearch`, `/api/places/details/:placeId`, purged mock retreat fallbacks)
- `scripts/test-neighborhood-slice1.ts` (created)
- `src/services/neighborhoodProfile.ts` (created)
- `scripts/test-neighborhood-slice2.ts` (created)
- `src/components/neighborhood/AccessibilitySummary.tsx` (created)
- `src/components/neighborhood/AmenityCategory.tsx` (created)
- `src/components/neighborhood/NeighborhoodProfile.tsx` (created)
- `src/components/map/RightDetailDrawer.tsx` (modified)

---

## 3. Decisions Made in Slice 3
1. Explicit trigger model: Analysis only initiates when the user clicks the "Generate Profile" button; never triggers on pan, zoom, or parcel selection.
2. Radius selection strictly bound to `{800, 1500, 3000}` meters.
3. Clean error states for missing Google Places API key, quota exceeded, or network errors with developer hints.
4. Transit coverage caveat displayed prominently per CoCT realities (minibus taxi routes not captured by standard GTFS / Places).
5. Accessibility indicators display straight-line geodesic distance with clear disclosure that walking route network distance is unconfigured.
6. Design tokens strictly conform to `surface-*` and `primary-*` variables in `src/index.css`.

---

## 4. Commands Run & Results
- `npx tsc --noEmit`: 0 errors
- `npx eslint --quiet "src/components/neighborhood/" "src/components/map/RightDetailDrawer.tsx"`: 0 errors

---

## 5. Next Concrete Action
Proceed to **Slice 4 — Map Layer**:
- In `src/pages/app/MapPage.tsx`:
  - Listen for the `map:set-amenities` window event.
  - Maintain GeoJSON sources: `neighborhood-amenities-src` (Point features) and `neighborhood-buffer-src` (Polygon circle).
  - Add vector circle layers color-coded by amenity category.
  - Add search buffer boundary layer with dashed stroke.
  - Handle click interaction on amenity points to highlight/inspect details.
  - Clear amenity layers when parcel is deselected.
- Verify with `tsc` and `eslint`.
