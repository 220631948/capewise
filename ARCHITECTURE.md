# Cape Town Urban Property Intelligence
## Architecture & Google Maps Platform Integration Plan

This document outlines the production-grade architecture for integrating the Google Maps Platform (GMP) and Google Places into the existing Cape Town Urban Property Intelligence GIS application. The architecture relies on an Express API (or Firebase Functions) to protect the API key, handle rate limiting, and cache responses using Firestore.

### 1. System Architecture Overview

- **Frontend:** React 19, MapLibre GL for basemaps and webgl-accelerated spatial rendering, with UI composed of Tailwind v4, Radix UI, and Framer Motion.
- **Backend:** Express API (`server.ts`) acting as a proxy and enrichment layer to prevent exposing the `GOOGLE_MAPS_PLATFORM_KEY`. Backed by Firebase Auth and Cloud SQL PostgreSQL.
- **GIS Engine:** Turf.js for client-side geoprocessing, supercluster for rapid point aggregation, and geojson-vt for local vector tiling of heavy properties geometry.
- **Google Maps Integration:** Strictly routed through the backend or carefully configured client SDKs. Client-side Places Autocomplete uses a session token to minimize billing. Place Details and enrichments use selective field masks.

```mermaid
graph TD
    Client[React SPA Frontend] -->|Proxy Requests /api/proxy| Server[Express Backend API /server.ts]
    Client -->|Store Preferences / Local Cache| Firestore[Firebase Firestore]
    Client -->|User Accounts & Auth| FirebaseAuth[Firebase Authentication]
    Client -->|Local Caching & Offline Fallback| SW[Service Worker sw.js]
    
    Server -->|Direct GIS Integrations| CoCT[City of Cape Town EGIS APIs]
    Server -->|Places & 3D Terrain| GoogleMaps[Google Maps Platform APIs]
    Server -->|Cognitive GIS Parsing / Reports| Gemini[Google Gemini API]
    Server -->|SQL Transactions & CRM Metadata| CloudSQL[Cloud SQL PostgreSQL]
    
    subgraph Frontend Cache & Interceptors
        SW
        MDF[__mapsDiagnosticsFetch Interceptor]
    end
```

#### Key Architecture Components:
1. **Startup Validation Hook:** The app executes a pre-rendering environment check inside `src/main.tsx` to assert configuration parameters such as `VITE_GOOGLE_MAPS_PLATFORM_KEY` are present. If missing, a helpful error banner triggers immediately.
2. **Centralized Fetch Interceptor:** High-latitude requests fail gracefully via a global `__mapsDiagnosticsFetch` and `robustFetch` overlay, which intercepts non-OK network activities and uploads latency/status reports to the Firestore `diagnostics` logging path.
3. **Double-Tier Cache:** High-performance tiles are cached via a native Service Worker (`sw.js`), while analytical API payloads persist inside a custom `proxy-search-cache-v1` IndexedDB cache supporting exponential retry backoff.
4. **Iframe-Aware Persistence:** On bootstrapping, Firestore dynamically detects if the workspace is rendered in an iframe. Tab management is assigned to `persistentLocalCache(persistentMultipleTabManager())` for native, standard browsing and downgraded dynamically to `memoryLocalCache()` inside sub-frames.

### 2. Folder Structure Recommendations

```text
/src
  /components
    /map
      /layers                  # Mapbox/MapLibre layer components
        PropertyMapLayer.tsx
        PlacesLayer.tsx
        ClusterLayer.tsx
        EnvironmentalLayer.tsx
      /controls                # Draw tools, overlays
        DrawingToolbar.tsx
        SpatialQueryOverlay.tsx
      /analysis                # Tools for GIS analysis
        BufferAnalysisTool.tsx
    /places                    # Search & Places UI
      GlobalSearchBar.tsx
      PlacesAutocompleteInput.tsx
      NearbyPlacesPanel.tsx
      PlaceDetailsDrawer.tsx
    /property                  # Intelligence & Enrichments
      NeighborhoodProfileCard.tsx
      AmenitiesSummary.tsx
      AccessibilityScoreCard.tsx
  /services
    googlePlaces.ts            # Frontend service communicating w/ our proxy
    spatialAnalysisBus.ts      # Existing GIS analysis service
    routing.ts                 # Map routing helpers
/server
  /routes
    maps.ts                    # Google Maps proxy endpoints
    places.ts                  # Places API proxy extensions
    environmental.ts           # Solar, Air Quality APIs
```

### 3. API Endpoints (Express Middleware / Firebase Functions)

All Google API requests will be proxied through the Express backend `server.ts` with strict rate-limiting (`express-rate-limit`) and caching.

#### Address & Places
- `GET /api/places/autocomplete`
  - **Purpose:** Proxy for Places Autocomplete (New). Pass session token.
  - **Inputs:** `input`, `sessionToken`.
  - **Outputs:** `{ predictions: [] }`. 
  - **Security:** Requires valid JWT / session.
- `GET /api/places/details/:placeId`
  - **Purpose:** Fetch specific place details using Field Masks (e.g., `places.displayName,places.formattedAddress,places.location`).
  - **Cache:** High priority. Check Firestore `/placeCache` first.
- `POST /api/places/nearbySearch`
  - **Purpose:** Search for amenities (schools, transit, parks) near a parcel.
  - **Usage:** Used by the "Neighborhood Profile" tool.

#### Property Intelligence & Environmental
- `POST /api/analysis/accessibility`
  - **Purpose:** Compute a walkability/drivability score using the Paths/Distance Matrix API.
  - **Inputs:** `origin` (lat/lng), `destinations` (array of critical POIs).
- `GET /api/environmental/solar`
  - **Purpose:** Fetch Solar API potential for a given geometry.
- `GET /api/environmental/airQuality`
  - **Purpose:** Fetch current Air Quality API data.

### 4. Firestore Schema & Cloud SQL Mapping

- **Relational Data (PostgreSQL/Cloud SQL via Drizzle ORM):**
  - Managed in `src/db/schema.ts`
  - Targets tenant-constrained CRM, users, notes, drawing annotations.
- **Persistent Cache (Firestore):**
  - `/parcels`: Geometry data (EPSG:4326).
  - `/placeCache`: GMP API field-masked details (TTL 30 days).
  - `/areaProfiles`: Amenity snapshots.
  - `/analystInsights`: AI-generated GIS research summaries.

### 5. GIS Rendering Pipeline

1. **Base:** MapLibre GL instance initialized.
2. **Parcels:** Loaded via large GeoJSON payload. We use `geojson-vt` to slice the polygons into local vector tiles on the client, or pull pre-computed VT PBFs.
3. **Places:** Displayed via `ClusterLayer` using `supercluster`. When highly zoomed out, places are aggregated.
4. **Analysis Overlay:** `Turf.js` computes buffers (e.g., 500m walking radius). The buffer polygon is added to MapLibre as a transient layer, and we spatially filter the `/parcels` inside that buffer.

### 6. Places Integration Strategy

- **Autocomplete (New):** Use the frontend Places API SDK configured securely, OR route all autocomplete keystrokes to our `/api/places/autocomplete` endpoint using a debounced input (e.g., 300ms) and Session Tokens.
- **Field Masks:** Always restrict the response to fields actually needed (`id`, `displayName`, `location`, `primaryType`) to prevent over-billing.
- **Amenity Search Strategy:** Don't fire Nearby Search on every pan. Only trigger it when a user selects a specific property or manually activates the "Neighborhood Profile" tool.

### 7. Caching Strategy
- **Client:** `react-query` or manual Map storage for fast UI updates.
- **Backend Memory:** Use an LRU cache or Redis (in future) for heavy hit endpoints like autocomplete.
- **Firestore:** Use as a persistent Tier-2 cache for Place Details to respect the maximum 30 day cache allowed by Google Maps TOS.

### 8. Security & Quota Protection

- **API Keys:** The `GOOGLE_MAPS_PLATFORM_KEY` stays completely server-side in `process.env`.
- **Throttling:** Use `express-rate-limit` to restrict endpoints to e.g., 20 requests per minute per user. (Configuring `trust proxy` to true where relevant).
- **Authentication:** Protect proxy endpoints with Firebase Auth verification middleware. Unauthenticated users cannot run up the bill.
- **Budget Alerts:** Ensure GCP billing alerts are hard-capped.

### 9. Implementation Phases

- **Phase 1 (MVP):** Basic proxying of Place Autocomplete, Place Details. Displaying selected properties on the MapLibre map. Spatial filtering of existing `parcels` with a simple buffer tool. [COMPLETED]
- **Phase 2 (Intelligence):** Completed direct integration of Turf.js and advanced spatial compute loops. Handles real-time topology checks, geometric self-intersection boundaries, and automated 1KM spatial buffers. Implemented multi-factor weighting algorithms for rating comparable properties (0-100% comparability scores). Added CoCT municipal sliding-scale rates, taxes, and service estimations calculated against statutory property valuation bands. [COMPLETED]
- **Phase 3 (Environmental & AI):** Integrations with Solar API and Air Quality API. Use Gemini to read the amenities and generate an "Area Summary" dynamically. [COMPLETED]
- **Phase 4 (Urban Intelligence Expansion & Statutory Hardening — 2026-10-01):** [COMPLETED]
  - **Planning Copilot in Agent-Core:** 4 new stateless planning tools (`planning_prescreen`, `parcel_potential`, `accessibility_isochrones`, `climate_resilience`) integrated into the dual-mode DAG execution planner and evidence engine.
  - **Topological Walkshed Engine:** Replaced synthetic buffer models in `FifteenMinuteCityService` with a 32-radial ray topological walkshed evaluating Tobler's Hiking Function slope decay against 7 Cape Peninsula elevation massifs and clipping coastal / freeway barriers.
  - **Statutory Departure Copilot:** End-to-end Section 42 / Section 99(2) motivation dossier generator (`StatutoryDepartureService.ts`, `StatutoryDepartureCard.tsx`, `/api/planning/departure/draft`) with deterministic fallback and markdown export.
  - **Infill Housing Suitability Screener:** Viewport and catchment-grounded 8-criteria MCDA screener (`InfillSuitabilityScreenerPanel.tsx`) dynamically streaming candidate choropleth polygons to `agentScratchpadStore` for zero-overhead MapLibre canvas rendering.
  - **Security & A11y Hardening:** Patched `firestore.rules` tenant isolation write vulnerability (`isRequestTenantMatch`), enforced Bearer token authentication across all `/api/gemini` callers, removed UI duplicates in `RightDetailDrawer.tsx`, and fixed Enter-key keyboard activation in `OmniSearchPalette.tsx`.

### 10. Spatial Data Interchange & Projection Conventions [MANDATED]

- **Interchange & Computation Boundary (EPSG:4326):** All APIs, backend schemas, database stores, and client-side processing structures (such as Turf.js buffers and centroids) express coordinates exclusively as `[longitude, latitude]` (WGS84 format).
- **Client Render Engine Map Viewport (EPSG:3857):** Visual reprojection, tile caching, and bounding canvas calculations are automatically handled by MapLibre GL to project the EPSG:4326 shapes onto the Spherical Mercator viewport.
- **Topology Integrity Verification:** A dedicated validation hook (`useSpatialValidation`) intercepts parcel click actions to prevent malformed geometries, null-islands `[0,0]`, or crossing polygons from corrupting rendering or analysis flows.
