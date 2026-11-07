<!--
FILE: docs/decisions/ADR/0010-neighborhood-profile-accessibility.md
PURPOSE: Architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# ADR-0010 — Neighborhood Profile & Accessibility Intelligence

Status: ACCEPTED (2026-09-13, branch `feat/neighborhood-accessibility-profile`)  
Deciders: Core Engineering, Senior GIS Agent

---

## 1. Context

CapeWise requires an end-to-end neighborhood intelligence workflow enabling an authenticated tenant analyst to select a property parcel in Cape Town / Western Cape and obtain:
1. Nearby amenities categorized across 9 canonical Table A groups with accurate counts.
2. Nearest place proximity indicators per category.
3. Map canvas visualization with color-coded markers and radius search boundaries.
4. Distance calculation from the selected property.
5. Evidence-backed neighborhood summary with strict provenance.
6. Graceful degradation when external providers are unavailable.
7. Tenant-safe caching without cross-tenant information disclosure.

Prior to this work:
- The `amenities` drawer tab contained static placeholder text and legacy mock cards.
- Legacy endpoint `/api/maps/placesNearby` returned hardcoded fake retreat places when unconfigured.
- Routes API was unconfigured, risking fabricated route estimates.

---

## 2. Key Decisions

1. **No Composite Score in v1:**
   - Raw per-category indicators (`nearestPlace`, `nearestStraightLineDistanceMeters`) only.
   - Prohibit arbitrary weighted sums, fake "Walk Scores", or simulated walkability indices until calibrated against empirical South African pedestrian networks.

2. **Strict Distance & Route Semantics:**
   - Geodesic straight-line distance computed using Turf.js (`distance`) on the WGS84 ellipsoid.
   - Because Google Routes API is unconfigured, every indicator strictly returns:
     `routeDistanceMeters: null`, `routeDurationMinutes: null`, and `routeUnavailableReason: 'routes_api_unconfigured'`.
   - Zero simulated or estimated route durations anywhere in the system.

3. **Allowlisted Radii Enforcement:**
   - Search radius is strictly allowlisted to `{800, 1500, 3000}` meters (default 1500m).
   - Any other radius is rejected with HTTP 400 `invalid_radius`.

4. **Explicit Trigger Model:**
   - Analysis only runs on an explicit user button click ("Generate Profile") on an already selected parcel.
   - Never auto-triggers on pan, zoom, hover, or parcel selection.

5. **Category & Field Mask Standards:**
   - 9 canonical categories mapped strictly to Google Places API (New) Table A place types:
     `education`, `healthcare`, `public_transport`, `parks`, `shopping`, `food`, `government`, `recreation`, `emergency_services`.
   - Nearby Search requests MUST prefix all field mask paths with `places.` (`places.id,places.displayName,...`).
   - Place Details requests MUST NOT use the `places.` prefix.
   - Capped at 1 search per category (maximum 9 requests per profile generation) and max 20 places per category.

6. **Tenant-Safe Firestore Caching:**
   - Cache keys strictly isolated by tenant ID:
     `tenant_${tenantId}_parcel_${parcelId}_r${radius}_cat_${catHash}` under `placeCache` collection.
   - 30-day TTL enforced per Google Maps Platform Terms of Service.

7. **Evidence Hierarchy (D14 Alignment):**
   - Locally computed Turf straight-line distances are classified as **Tier 0** (`source: 'computed-turf'`).
   - Google Places API POIs are classified as **`provider`** tier, distinct from statutory municipal/OSM Tier 1 data.

8. **Zero Mocks in Production / Fixture Mode in Dev:**
   - Purged legacy mock retreat places from `/api/maps/placesNearby`.
   - In dev/testing, fixture mode is gated by `x-places-fixture: true` or `PLACES_FIXTURE_MODE=true`, serving recorded real Cape Town CBD POIs from `src/services/neighborhood/fixtures.ts`.

9. **Transit Reality Disclosures:**
   - Prominently displays caveat that minibus taxi routes and ranks (the dominant transit mode across Cape Town) are under-represented by standard Google transit types.

10. **Map Canvas & MapLibre Integration:**
    - Subordinate overlay component `NeighborhoodMapLayers.tsx` listening to `map:set-amenities`.
    - Renders search buffer circle (`neighborhood-buffer-src`) and color-coded points (`neighborhood-amenities-src`).
    - Automatically clears amenity markers and buffer when parcel is deselected.

11. **Agent-Core Integration:**
    - Exposed as `neighborhood_profile` tool in `src/agent-core/tools/registry.ts`.
    - 0-cent cost, returning structured `EvidenceItem[]` and JSON indicators.

---

## 3. Consequences

- Full-stack neighborhood profile capability operational across UI, server proxy, and autonomous agent runtime.
- Zero fabricated walking times or simulated route miles.
- Complete compliance with Google Maps Platform Terms of Service (30-day cache TTL, proper attribution).
- Strict multi-tenant isolation guaranteed.
