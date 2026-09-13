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
- [x] **Slice 4 — Map Layer**: COMPLETED
  - Created `src/components/neighborhood/NeighborhoodMapLayers.tsx`: MapLibre overlay component listening to `map:set-amenities`.
  - Added `neighborhood-buffer-src` GeoJSON polygon layer with dashed stroke and light blue tint for search radius boundary.
  - Added `neighborhood-amenities-src` GeoJSON point layer with category-specific colors (matching Table A definitions), subtle glow halo, and high-zoom (`minzoom={15}`) text labels.
  - Gated automatic layer clearing when `selectedParcelId` is null/deselected.
  - Mounted `NeighborhoodMapLayers` inside `MapPage.tsx` beneath planning overlays, adhering to MapLibre canvas hierarchy.
  - Verified `npx tsc --noEmit` (0 errors) and `npx eslint --quiet` (0 errors).
- [x] **Slice 5 — Agent-Core Integration**: COMPLETED
  - Created `src/agent-core/tools/neighborhoodProfile.ts` with `createNeighborhoodProfileTool`.
  - Enforced EPSG:4326 validation, Null-Island rejection, and allowlisted radius checking.
  - Registered `neighborhood_profile` tool in `src/agent-core/tools/registry.ts` with zero-cent cost.
  - Returned structured EvidenceItem records (Tier 0 for computed straight-line distances and Tier 1 for provider POIs).
  - Created `scripts/test-neighborhood-slice5.ts` (57/57 assertions passing).
  - Verified `npx tsc --noEmit` (0 errors) and `npx eslint --quiet` (0 errors).
- [ ] **Slice 6 — Tenant QA and Documentation**: READY TO START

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
- `src/components/neighborhood/NeighborhoodMapLayers.tsx` (created)
- `src/pages/app/MapPage.tsx` (modified)
- `src/agent-core/tools/neighborhoodProfile.ts` (created)
- `src/agent-core/tools/registry.ts` (modified)
- `scripts/test-neighborhood-slice5.ts` (created)

---

## 3. Decisions Made in Slice 5
1. Tool encapsulation: Followed injected dependency pattern (`AgentEngineDeps`) allowing isolated runtime execution and headless test verification without Express or Firestore globals.
2. Coordinate and radius guards: Strictly rejected [0,0] Null-Island and out-of-range inputs; clamped or validated radius to {800, 1500, 3000}.
3. Dual-tier evidence mapping: Computed Turf straight-line distances classified as Tier 0; provider POIs classified as Tier 1.
4. Unconfigured route disclosure: Emitted summary text and JSON indicators highlighting that walking network distance is unconfigured.

---

## 4. Commands Run & Results
- `npx tsc --noEmit`: 0 errors
- `npx eslint --quiet "src/agent-core/tools/neighborhoodProfile.ts" "src/agent-core/tools/registry.ts"`: 0 errors
- `npx tsx scripts/test-neighborhood-slice5.ts`: 57 / 57 passing assertions

---

## 5. Next Concrete Action
Proceed to **Slice 6 — Tenant QA and Documentation**:
- Multi-tenant isolation test: verify cache key namespace prevents cross-tenant pollution (`tenant_${tenantId}_parcel_${parcelId}_r${radius}_cat_${catHash}`).
- Create Architecture Decision Record: `docs/decisions/ADR/0010-neighborhood-profile-accessibility.md`.
- Update `CHANGELOG.md`, `HANDOVER.md`, and `docs/product/implementation-roadmap.md`.
- Run full test suite across all slices (`slice1`, `slice2`, `slice5`), typecheck, and lint.
