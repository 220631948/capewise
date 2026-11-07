<!--
FILE: docs/superpowers/plans/2026-09-09-capewise-gev-integration.md
PURPOSE: Superpowers campaign spec, plan, or state document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Implementation Plan — CapeWise Spatial Intelligence & GEV Federation

**Date:** 2026-09-09  
**Branch:** `feat/gev-spatial-intelligence-platform`  
**Target:** High-Value Spatial Intelligence Integration (Open Data + Weather + Hazard + Transport + Data Governor + Provenance)  
**Status:** In Progress  

---

## 1. Goal

Synthesize the proven architectural patterns of God's Eye View (server-side proxy brokering, centralized data governance, licensing provenance discipline, multi-mirror transport queries) into CapeWise's enterprise MapLibre GIS stack without turning CapeWise into an entertainment globe or copying non-commercial/heavy datasets.

---

## 2. Core Architectural Subsystems

```
                                  [ User / Analyst ]
                                          │
                     ┌────────────────────┴────────────────────┐
                     ▼                                         ▼
            [ Map Canvas / MapLibre ]               [ Unified Intelligence Rail ]
                     │                                         │
                     └────────────────────┬────────────────────┘
                                          ▼
                         [ PropertySpatialContextService ]
                                          │
                     ┌────────────────────┴────────────────────┐
                     ▼                                         ▼
             [ DataGovernor ]                        [ Provenance Engine ]
       (Coalesce, Throttle, Cache)               (Licenses, Credits, Timestamps)
                     │
    ┌────────────────┼────────────────┬────────────────┐
    ▼                ▼                ▼                ▼
[Open-Meteo]    [NASA FIRMS]       [USGS]        [Overpass OSM]
  Weather        Active Fires      Seismic          Transport
 (CC BY 4.0)       (CC0)         (Public Dom)      (ODbL 1.0)
    │                │                │                │
    └────────────────┴────────┬───────┴────────────────┘
                              ▼
                   [ Express Server Proxy ]
                     (/api/context/*)
               (SSRF Guard, Cache, Backoff)
```

---

## 3. Implementation Steps

### Step 1: Implement Centralized DataGovernor (`src/services/DataGovernor.ts`)
- Implements request coalescing, cache-with-TTL, in-flight deduplication, and failure state machine (`LIVE`, `RECENT`, `CACHED`, `STALE`, `STATIC`, `SIMULATED`, `UNAVAILABLE`).
- Guarantees zero viewport request storms when user rapidly pans or zooms.

### Step 2: Implement External Spatial Context Providers
- `src/services/geospatialProviders/OpenMeteoWeatherProvider.ts`: Real-time weather, temperature, precipitation rate, and wind vectors around any Cape Town ERF coordinate.
- `src/services/geospatialProviders/FirmsFireProvider.ts`: Active fire hotspots in Western Cape / Fynbos WUI zone.
- `src/services/geospatialProviders/UsgsSeismicProvider.ts`: Seismic history and event proximity for Milnerton fault / Western Cape seismic belt.
- `src/services/geospatialProviders/OsmTransportProvider.ts`: Road geometry, pedestrian routes, and public transit stops around selected properties using rotated Overpass mirrors.

### Step 3: Implement PropertySpatialContextService (`src/services/PropertySpatialContextService.ts`)
- Assembles comprehensive property dossier:
  `PROPERTY + PARCEL + ZONING + PLANNING + LAND USE + TRANSPORT + INFRASTRUCTURE + TERRAIN + WEATHER + ENVIRONMENT + OPEN DATA + LIVE CONTEXT + PROVENANCE`.
- Computes risk indicators: flood susceptibility (rainfall + terrain), fire hazard index (hotspot proximity + wind), seismic distance, transit walkability.

### Step 4: Backend Integration & Server-Side Secret Brokering (`server.ts`)
- Expose `/api/context/property-dossier`, `/api/context/weather`, `/api/context/fires`, `/api/context/seismic`.
- Secure with SSRF domain allowlists, LRU response caching (5m TTL for weather, 30m for fires), and response byte capping.

### Step 5: Data Attribution & Provenance Component (`src/components/gis/DataAttributionModal.tsx`)
- Provides explicit legal attribution, data source links, license tags, and statutory CoCT disclaimer popover.

### Step 6: Testing & Invariant Verification
- Create automated test suite: `scripts/test_spatial_context_providers.ts`.
- Verify EPSG:4326 invariants, Null-Island guardrail, cache hit/miss behavior, fail-soft fallback.
- Run `npx tsc --noEmit` and `npx eslint --quiet "src/"`.
- Verify production build `npm run build`.

### Step 7: Campaign State & Checkpoint
- Update `.omg/state/capewise-gev-campaign.json`.
- Commit changes cleanly to feature branch.
