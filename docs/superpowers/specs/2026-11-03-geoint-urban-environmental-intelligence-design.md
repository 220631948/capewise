<!--
FILE: docs/superpowers/specs/2026-11-03-geoint-urban-environmental-intelligence-design.md
PURPOSE: Comprehensive design specification for Wave 4 GEOINT, Urban Accessibility,
         and Environmental Intelligence (PBI-052, PBI-053, PBI-054).
LAST-VERIFIED: 2026-11-03
AUTHORITY: High (Approved Architecture Design)
-->

# GEOINT, Urban Accessibility & Environmental Intelligence Design Doc
**Target Features:** `PBI-052` (Wildfire Exposure & WUI Screener), `PBI-053` (15-Minute City & Transit Engine), `PBI-054` (Sentinel-2 STAC Dynamic NDVI)  
**Parent Epics:** `FEAT-ENV-001`, `FEAT-URB-001`, `FEAT-STAC-001`  
**Governing ADRs:** `ADR-0028` (Cloud-Native GEOINT & Raster), `ADR-0029` (Spatial Evidence Tiers)  
**Status:** PROPOSED FOR OWNER APPROVAL  

---

## 1. Intent & The Why

Cape Town properties face unique dual spatial dynamics:
1. **Severe Environmental Exposure:** Table Mountain, Cape Peninsula, and Helderberg slopes sit on the Urban-Wildland Interface (WUI) with extreme annual wildfire risk and flammable Fynbos dry fuel loads.
2. **Transit & Spatial Inequality:** Historic spatial planning means transit connectivity and walkability vary dramatically. Residential developers, town planners, and property buyers need verified, reproducible transit access metrics (isochrones for 5, 10, 15 minutes) and satellite vegetative vitality indices (NDVI) to justify density departures and ESG underwriting.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **PBI-052 (Wildfire Exposure & WUI Screener):**
  - Compute a 0–100 Wildfire Risk Score for any parcel in the City of Cape Town based on distance to the Fynbos WUI boundary, historical FIRMS fire frequency within 5km, and Sentinel-2 burn scar severity.
  - Provide a hybrid data provider: live NASA FIRMS API proxy (cached 24h) with graceful, fail-closed fallback to verified 5-year historical Cape Town fire fixtures (Table Mountain 2021, Simon's Town 2023, Somerset West 2022).
  - Enforce zero "fire-safe" badge claims (PRAR-X Pattern 2).
- **PBI-053 (15-Minute City & Transit Accessibility Engine):**
  - Generate multi-modal travel isochrones (walking 5, 10, 15 min; cycling; transit) from any parcel centroid.
  - Dual-engine architecture: PostGIS pgRouting (`pgr_drivingDistance`) when database topology is available; deterministic Turf.js metric network buffer approximation when in serverless/offline mode.
  - Count essential amenities reached (MyCiTi stops, Metrorail stations, schools, clinics, grocery retail, public parks) and output a standardized 0–100 Walk & Transit Scorecard.
- **PBI-054 (Sentinel-2 STAC Raster & Dynamic NDVI Engine):**
  - Connect to Microsoft Planetary Computer STAC catalog (`sentinel-2-l2a`) for recent cloud-free imagery over Cape Town.
  - Generate TiTiler dynamic raster tile URLs evaluating normalized difference vegetation index $((B08 - B04) / (B08 + B04))$.
  - Provide local seasonal Cloud-Optimized GeoTIFF (COG) fallback benchmarks for dry (February) and wet (August) seasons.

### Non-Goals
- Real-time active firefighter dispatch or emergency operational control.
- Machine learning predictive fire spread modelling during active incidents.
- Modifying statutory zoning rights based solely on satellite NDVI.

### Anti-Goals
- Fabricating historical fire dates or vegetation health when satellite scenes are unavailable or clouded.
- Emitting unverified "fire-safe" or "climate-risk-free" badges.
- Exposing third-party API keys (NASA FIRMS, planetary computer tokens) to client browsers.

---

## 3. Approaches Considered & Tradeoffs

### Approach 1: Monolithic Server-Side PostGIS & Microservice Architecture
- **Description:** Require all spatial queries, pgRouting graphs, raster band math, and FIRMS ETL to execute in backend microservices or cloud workers.
- **Pros:** Keeps all compute server-side.
- **Cons:** High infrastructure footprint; breaks CapeWise's serverless/offline-first client resilience; requires heavy ongoing container maintenance.

### Approach 2 (Recommended & Selected): Hybrid Edge-First Multi-Engine Architecture
- **Description:**
  - **PBI-052:** Server route `/api/spatial/wildfire` proxies NASA FIRMS with a 24-hour in-memory cache and falls back closed to local historical GeoJSON burn scar fixtures.
  - **PBI-053:** Express endpoint `/api/spatial/accessibility/isochrones` attempts PostGIS `pgr_drivingDistance()` and seamlessly falls back to Turf.js metric network buffer approximation with amenity density weighting.
  - **PBI-054:** Server route `/api/spatial/stac/ndvi` signs STAC requests and generates TiTiler dynamic tile URLs with local seasonal GeoTIFF fallback.
- **Pros:** Zero single point of failure; runs identically in local dev, offline CI test runner, and cloud production; 100% testable via TDD with deterministic fixtures.
- **Cons:** Requires dual test assertions (verifying both the primary and fallback paths).

### Approach 3: Pure Static Pre-Bake
- **Description:** Pre-compute all wildfire scores, isochrones, and NDVI tiles as static PMTiles for all 850k parcels.
- **Pros:** Fast client lookup.
- **Cons:** Enormous pre-bake data footprint (>100GB); loses real-time dynamic parameter adjustment (e.g., custom walking speeds or updated fire events).

---

## 4. Architecture & Interface Specifications

### 4.1 Data Contracts

```typescript
// PBI-052: Wildfire & Environmental Risk
export interface WildfireRiskProfile {
  parcelSg26: string;
  riskScore: number;                 // 0 to 100
  riskBand: 'LOW' | 'MODERATE' | 'HIGH' | 'VERY_HIGH' | 'EXTREME';
  wuiDistanceMeters: number;
  historicalDetections5km: number;
  vegetationFuelType: 'FYNBOS_DENSE' | 'FYNBOS_TRANSITIONAL' | 'URBAN_MODIFIED' | 'FOREST_PLANTATION';
  historicalBurnScars: Array<{
    fireName: string;
    year: number;
    distanceMeters: number;
  }>;
  provenance: {
    dataSource: 'NASA_FIRMS_VIIRS' | 'COCT_HISTORICAL_ARCHIVE';
    cachedAt: string;
    evidenceTier: 'Tier 1' | 'Tier 2';
  };
}

// PBI-053: 15-Minute City Accessibility
export interface TransitAccessibilityScorecard {
  parcelSg26: string;
  walkScore15Min: number;            // 0 to 100
  transitScore15Min: number;         // 0 to 100
  engineUsed: 'PGROUTING_NETWORK' | 'TURF_METRIC_APPROXIMATION';
  amenitiesWithin15Min: {
    schools: number;
    healthcare: number;
    groceryRetail: number;
    publicParks: number;
    mycitiBusStops: number;
    metrorailStations: number;
  };
  isochroneContours: {
    walk5Min: GeoJSON.Polygon;
    walk10Min: GeoJSON.Polygon;
    walk15Min: GeoJSON.Polygon;
  };
}

// PBI-054: Sentinel-2 Dynamic NDVI
export interface SentinelStacScene {
  sceneId: string;
  captureDate: string;
  cloudCoverPercent: number;
  tileUrl: string;                   // TiTiler dynamic XYZ template or local fallback
  meanNdvi: number;                  // -1.0 to +1.0
  vegetationVigor: 'SPARSE' | 'MODERATE' | 'HEALTHY_DENSE';
  isFallback: boolean;
}
```

### 4.2 REST Endpoints (Mounted in `server.ts`)
- `POST /api/spatial/wildfire/evaluate` (rate-limited, requires auth context)
- `POST /api/spatial/accessibility/isochrones` (rate-limited, requires auth context)
- `GET /api/spatial/stac/ndvi` (rate-limited, public-capable with guest tier)

### 4.3 UI/UX Components
- Dedicated drawer tabs in `/app/map`:
  - `WildfireExposureDrawerTab`
  - `TransitIsochroneDrawerTab`
  - `SatelliteVegetationDrawerTab`
- Summary badges and scorecards in `ParcelDetailPage.tsx`.
- Formal ESG & Urban Connectivity sections in Feasibility Dossier PDF export.

---

## 5. Test Strategy & Acceptance Gates

1. **PBI-052 TDD Suite (`scripts/pbi052.wildfire_screener.test.ts`):**
   - Direct WUI boundary distance computation and UTM Zone 34S projection.
   - Historical burn scar proximity matching (Table Mountain 2021).
   - NASA FIRMS API proxy response parsing and cache deduplication.
   - Fail-closed fallback to historical fixtures when external API is unreachable.
   - Null-Island `[0, 0]` and Cape Town boundary guard rejection.
   - Strict Pattern 2 enforcement: zero "fire-safe" badges.
2. **PBI-053 TDD Suite (`scripts/pbi053.transit_accessibility.test.ts`):**
   - 5, 10, 15-minute walking isochrone polygon generation.
   - Failover from pgRouting SQL to deterministic Turf metric buffer approximation.
   - Spatial intersection counts for MyCiTi, Metrorail, and civic amenities.
   - Coordinate validation and strict CRS EPSG:4326 output.
3. **PBI-054 TDD Suite (`scripts/pbi054.stac_ndvi.test.ts`):**
   - STAC scene metadata query and cloud cover filtering ($\le 20\%$).
   - Dynamic TiTiler band math URL generation with bounds clamping.
   - Seasonal COG fallback loading for Cape Town summer/winter baselines.
   - Zero API secret exposure in generated URLs.
4. **Repository Gates:**
   - `npm run test:quality` passes 100% with all suites wired.
   - `npm run test:all` passes 100%.
   - `npm run lint` (`eslint src/` && `tsc --noEmit`) passes with 0 errors.
   - `npm run build` succeeds cleanly.
   - `npm run security:gate` passes clean.
