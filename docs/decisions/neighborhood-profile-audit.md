<!--
FILE: docs/decisions/neighborhood-profile-audit.md
PURPOSE: Architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Neighborhood Profile & Accessibility Intelligence — Audit & Decisions (Slice 0)

**Date:** 2026-09-13  
**Status:** COMPLETED  
**Artifact:** Slice 0 Architecture Audit & Pre-flight Decisions

---

## 1. Existing Endpoints & Current Shape

Audit of `server.ts`:
- `POST /api/places/nearbySearch` (lines 1726–1861):
  - **Current status:** Implemented on `mapsLimiter`.
  - **Input payload:** `{ center: [lon, lat], radiusMeters, categories, maxResultCount }` or `locationRestriction`.
  - **Current behavior:** Checks `placeCache` collection in Firestore. If `GOOGLE_MAPS_PLATFORM_KEY` is present, calls `https://places.googleapis.com/v1/places:searchNearby` with field mask; otherwise falls back to Overpass OSM `fetchOsmAmenities`.
  - **Required adjustments for Slice 1:**
    - Strict radius allowlist: `{800, 1500, 3000}` (default 1500; reject all other values with HTTP 400).
    - Results per category capped at 20 (`maxResultCount <= 20`).
    - Standardized exported constant `NEARBY_FIELD_MASK` (no dynamic/extraneous fields).
    - Request budget limiter: max 1 request per enabled category per profile generation (<=9 total). Exceeding budget returns structured error.
    - Tenant isolation: cache key MUST incorporate `tenantId` (currently `places_nearby_new_${lon}_${lat}...` lacks `tenantId`).
    - Evidence classification: Google Places is `provider` evidence, NOT Tier 1.
    - Fixture mode: dev/emulator-gated recorded responses (`MOCK_PLACES_FIXTURE`).
- `GET /api/places/details/:placeId` (lines 1864–1931):
  - **Current status:** Implemented on `mapsLimiter`.
  - **Input:** `:placeId` path parameter.
  - **Current behavior:** Returns cached details or fetches `https://places.googleapis.com/v1/places/:placeId`. If `osm-` prefix, returns structured OSM acknowledgement.
  - **Required adjustments for Slice 1:**
    - Must carry authenticated `userId`, `tenantId`, `traceId`.
    - Fixture mode support.
- `POST /api/analysis/accessibility` (lines 1934–1959):
  - **Current status:** Implemented on `mapsLimiter`.
  - **Required adjustments for Slice 1/2:**
    - Per Decision 1: **No composite accessibility score in v1**. Replace weighted score logic with raw per-category indicators (`nearestSchool`, `nearestHealthcare`, `nearestTransit`, `nearestPark`, `nearestShopping`, `nearestEmergencyService`).
    - Straight-line distance only (Turf `distance`).
    - `routeDistanceMeters: null` with `routeReason: 'routes_api_unconfigured'`.

---

## 2. Existing Types to Reuse

- `src/types/spatial.ts`:
  - `LngLat`: canonical `[longitude, latitude]` EPSG:4326 tuple.
  - `BoundingBox`: `[minX, minY, maxX, maxY]`.
  - `ErfRecord`: full parcel domain model.
  - `SpatialBoundaryFailure`, `SpatialThresholdFailure`: standard spatial exceptions.
- `src/agent-core/types.ts`:
  - `AgentToolContext`: `{ userId, tenantId, sessionId, traceId, budgetRemainingCent }`.
  - `EvidenceItem`: `{ id, tier, source, sourceUrl, toolName, capturedAt, geometryType, confidence, assertions }`.
  - `ToolResult`: `{ content, evidence, costCent }`.
- `src/types/neighborhood.ts`:
  - Canonical domain file to be refined in Slice 1 with strict request/response, category indicator, error, and evidence contracts.

---

## 3. Existing Components to Reuse

- `src/components/map/RightDetailDrawer.tsx`:
  - Primary parcel drawer hosting the `amenities` tab.
- `src/components/map/PropertyStreetViewFrame.tsx`:
  - Embeds Google Street View Static frame with heading, pitch, and FOV controls for street-level context.
- `src/components/ui/Card.tsx`, `Button.tsx`, `Badge.tsx`:
  - Standardized UI primitives complying with `src/index.css` design tokens.
- `src/components/map/PlaceChip.tsx`:
  - Category chip sub-component for category filtering and POI count presentation.

---

## 4. Existing Cache Layer

- **Firestore Collection:** `placeCache` exists in `server.ts`.
- **Current TTL:** 30 days (`Date.now() + 30 * 24 * 60 * 60 * 1000`), complying with Google Maps Platform Terms.
- **Tenant Isolation Gap Identified:** The current Firestore cache document key does not include `tenantId`. In Slice 1, the cache key must be updated to `tenant_${tenantId}_parcel_${parcelId}_r${radius}_cat_${categorySetHash}` and store `place.id` durably, ensuring zero cross-tenant cache leakage.

---

## 5. Context7-Verified Places API (New) Contracts

Official Google Maps Platform Places API (New) specifications:

### Nearby Search (New)
```http
POST https://places.googleapis.com/v1/places:searchNearby
Content-Type: application/json
X-Goog-Api-Key: <API_KEY>
X-Goog-FieldMask: places.id,places.displayName,places.formattedAddress,places.location,places.types,places.primaryType
```
Request Body:
```json
{
  "includedTypes": ["school"],
  "maxResultCount": 20,
  "locationRestriction": {
    "circle": {
      "center": { "latitude": -33.9249, "longitude": 18.4241 },
      "radius": 1500.0
    }
  }
}
```
- **Constraints verified:**
  - `locationRestriction.circle.radius`: must be between 0.0 and 50000.0 (CapeWise enforces `{800, 1500, 3000}`).
  - `maxResultCount`: integer 1 to 20 (CapeWise enforces max 20).
  - `X-Goog-FieldMask` is strictly required; omitting it causes HTTP 400.
  - Field mask requires `places.` prefix for Nearby Search.

### Place Details (New)
```http
GET https://places.googleapis.com/v1/places/{placeId}
Content-Type: application/json
X-Goog-Api-Key: <API_KEY>
X-Goog-FieldMask: id,displayName,formattedAddress,location,primaryType,types,websiteUri,regularOpeningHours
```
- **Constraints verified:**
  - Field mask does NOT use `places.` prefix for single Place Details.

### Place Types (Table A — filterable in Nearby Search):
Verified that all types in `CATEGORY_PLACE_TYPES` exist in Table A:
- `education`: `['school', 'primary_school', 'secondary_school', 'university']`
- `healthcare`: `['hospital', 'doctor', 'pharmacy']`
- `public_transport`: `['transit_station', 'bus_station', 'train_station', 'light_rail_station']`
- `parks`: `['park']`
- `shopping`: `['shopping_mall', 'supermarket', 'grocery_store']`
- `food`: `['restaurant', 'cafe']`
- `government`: `['local_government_office', 'city_hall']`
- `recreation`: `['gym', 'stadium']`
- `emergency_services`: `['police', 'fire_station']`

### Caching Restrictions:
Google Maps Platform Terms permit caching Place IDs indefinitely; other Place attributes may be cached for up to 30 days solely to improve application latency and performance.

---

## 6. Routes API Status

- **Status:** Routes API is **NOT enabled / unconfigured** (`GOOGLE_MAPS_PLATFORM_KEY` is not present in local environment).
- **Decision:** Straight-line distance only (Turf `distance`).
- `routeDistanceMeters: null` throughout.
- `routeDurationMinutes: null` throughout.
- `routeUnavailableReason: 'routes_api_unconfigured'` explicitly returned.
- Never substitute an estimated walking/driving route as actual route distance.

---

## 7. Agent-Core Recommendation

- **Recommendation:** **Expose** `neighborhood_profile` in Slice 5 as a narrow deterministic tool.
- **Reasoning:**
  - The tool returns structured evidence items (`EvidenceItem[]`) and raw category counts/indicators only.
  - Emits Tier-0 evidence for calculated straight-line distances and `provider` evidence for Places POIs.
  - Zero composite scores and zero natural-language hallucinations.
  - Adheres to `MAX_STEPS = 8` and zero browser globals.

---

## 8. Slice-by-Slice Implementation Plan

| Slice | Focus | Key Files | Gate Criteria |
| :--- | :--- | :--- | :--- |
| **Slice 0** | Audit and Decisions | `docs/decisions/neighborhood-profile-audit.md`, `docs/archive/2026-09-13-neighborhood-profile-progress.md` | Audit complete, zero source files modified. |
| **Slice 1** | Backend Contracts & Places Proxy | `src/types/neighborhood.ts`, `src/services/neighborhood/categoryMap.ts`, `server.ts` | Auth + tenant context, radius `{800,1500,3000}` allowlist, budget limiter, fixture mode, `scripts/test-neighborhood-slice1.ts` green, tsc + eslint green. |
| **Slice 2** | Spatial & Accessibility Computation | `src/services/neighborhoodProfile.ts` | Geometry validation, Turf `pointOnFeature`, buffer, coordinate validation, straight-line distance, nearest indicators, routeDistance: null, `scripts/test-neighborhood-slice2.ts` green. |
| **Slice 3** | Panel UI (No Map) | `src/components/neighborhood/NeighborhoodProfile.tsx`, `AmenityCategory.tsx`, `AmenityList.tsx`, `AccessibilitySummary.tsx`, `RightDetailDrawer.tsx` | UI rendering, radius selector, category chips, nearest indicators, loading/empty/error states, dark mode, design tokens, zero console errors. |
| **Slice 4** | MapLibre Visualization Layer | `src/pages/app/MapPage.tsx` | `neighborhood-amenities-src`, category markers, radius circle, selection sync, auto-clear on deselect, zero console errors. |
| **Slice 5** | Agent-Core Tool (Conditional) | `src/agent-core/tools/neighborhoodProfile.ts`, `src/agent-core/tools/registry.ts` | Tool emits structured evidence records, 0-cent cost, passes agent-core demo harness. |
| **Slice 6** | Tenant Isolation QA & Documentation | `docs/decisions/ADR/0010-neighborhood-profile-accessibility.md`, `CHANGELOG.md`, `HANDOVER.md`, tenant isolation verification | Tenant isolation verified, docs complete, full build green. |
