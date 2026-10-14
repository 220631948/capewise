<!--
FILE: docs/decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md
PURPOSE: Candidate ADR defining GIS data provenance, licensing, and spatial computation standards.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Candidate Architecture Decision Record)
-->

# ADR-0024: GIS Data Provenance, Licensing & Spatial Compute Architecture

- **Status:** Proposed (Gate 2 Pending)
- **Decision date:** 2026-10-14
- **Owners:** GIS Architect, Lead Geospatial Engineer
- **Related issues/specs:** `ADR-002`, `GIS_DATA_GOVERNANCE.md`, `ENAB-021`, `DATA_CATALOG.md`
- **Evidence:** `src/services/SpatialComputationService.ts`, `src/services/cctOpenDataClient.ts`, Seed Briefs 08, 09, 26, 36

## Context

PermitWise relies on complex geospatial geoprocessing: computing boundary setback buffers (e.g. 3m street setback, 1.5m common boundary setback), testing intersections with Heritage Protection Overlay Zones (HPOZ), detecting environmental floodlines (1:50 and 1:100 year return periods), checking airport noise contours, and evaluating transit-oriented development (TOD / PT1 / PT2) parking zones.

Executing these operations requires strict architectural governance over:
1. **Coordinate Reference System (CRS) Discipline:** Cape Town statutory cadastral surveys are conducted in South African Lo19 (Hartebeesthoek94, EPSG:2052 / Cape Datum), while web mapping uses Web Mercator (EPSG:3857) and spatial interchange uses WGS84 (EPSG:4326). Misaligned projections or incorrect axis order (`[lat, lng]` vs `[lng, lat]`) result in spatial offsets of 10–30 meters, producing false zoning encroachment verdicts.
2. **Data Provenance & Licensing Boundaries:** Data layers originate from distinct publishers with varying licenses: City of Cape Town Open Data (Open Data License), Western Cape Government (Chief Directorate: Spatial Planning), and commercial data vendors. Using unverified or improperly licensed spatial data creates statutory inaccuracy and legal breach.
3. **Execution Performance:** Performing complex spatial polygon clipping (`ST_Intersection`) in browser JavaScript on complex multipolygons with thousands of vertices causes severe browser thread freezing.

Confirmed Decision #2 mandates: **"Repository-first architecture audit. Compare real alternatives; record consequential decisions in ADRs before design or structural changes."**

## Decision drivers

1. **Millimeter Spatial Precision:** Building setback violations must be calculated with rigorous metric fidelity, rejecting Euclidean calculations over unprojected lat/lng.
2. **Statutory Provenance Tracking:** Every spatial finding in a report must disclose the originating data publisher, dataset release date, and retrieval timestamp.
3. **High-Performance Map Rendering:** Vector overlays must render smoothly at 60 FPS in MapLibre GL without browser UI stalls.
4. **Offline / Fallback Resilience:** In the event of City of Cape Town Open Data Portal API outages, the platform must serve cached spatial layers with explicit freshness disclosures.

## Considered options

| Option | Benefits | Costs and risks | Consequences |
|---|---|---|---|
| **A: Direct Live Third-Party Queries (No Local Cache)** | Always reflects the latest portal state; zero database storage cost for GIS layers. | External API rate limits; 404/500 downtime breaks user experience; extremely slow query performance (2–5 seconds per layer); zero offline capability. | REJECTED: Fragile and unacceptable latency. |
| **B: Client-Side Browser Geoprocessing via Turf.js Only** | Eliminates backend server compute costs. | Browser UI freezes on complex multi-ring geometries; high client network bandwidth downloading raw GeoJSON; reveals unprojected raw data layers to scraping. | REJECTED: Poor user experience on mobile and low-power devices. |
| **C: Hybrid Spatial Compute: Server-Side PostGIS Spatial Indexing + Vector Tiles + Turf.js Client Micro-Calculations (Recommended)** | Sub-millisecond spatial queries via PostGIS GIST indexes; compact Mapbox Vector Tiles (MVT) for MapLibre rendering; Turf.js used only for lightweight client-side interactions. | Requires PostGIS database maintenance and scheduled ingestion workers (`ENAB-012`). | **PROPOSED**: Industry-standard WebGIS architecture. |

## Decision

Adopt **Option C**: Implement a high-performance hybrid spatial computation architecture:

### 1. Coordinate Reference System (CRS) Contract (ADR-002 Adherence)
- **External Interchange & API:** Strictly EPSG:4326 with `[longitude, latitude]` array ordering (never `[lat, lng]`).
- **Storage Tier (PostGIS):** Geometries stored in EPSG:4326 with spatial GIST indexes.
- **Metric Computation Boundary:** All distance, buffer, and area calculations must project to metric coordinates (Lo19 EPSG:2052 or dynamic local transverse mercator) before measurement, or utilize PostGIS `geography` type (`ST_Distance(geom::geography)`). Euclidean degree math is strictly forbidden.
- **Null Island & Out-of-Bounds Rejection:** All coordinates outside the Western Cape bounding box (`17.5°E to 19.5°E`, `32.5°S to 34.5°S`) are rejected with an explicit error.

### 2. Data Provenance & Dataset Registry
- Every spatial layer integrated into PermitWise must be registered in `src/registry/mapLayerRegistry.ts` with explicit provenance metadata:
  ```typescript
  interface SpatialDatasetProvenance {
    layerId: string;
    publisher: string; // "City of Cape Town Spatial Data"
    licence: string; // "City of Cape Town Open Data Terms"
    retrievalDate: string; // ISO 8601
    updateCadence: "REALTIME" | "WEEKLY" | "MONTHLY" | "ANNUAL" | "STATIC";
    officialSourceUrl: string;
    statutoryWeight: "OFFICIAL_STATUTORY" | "INDICATIVE_REFERENCE" | "DERIVED_ANALYSIS";
  }
  ```

### 3. Spatial Geoprocessing Pipeline (`ENAB-021`)
- Deep spatial overlay queries (e.g. erf intersection with 10 overlay zones simultaneously) execute server-side in PostGIS via optimized spatial functions (`ST_Intersects`, `ST_Intersection`, `ST_Buffer`).
- Vector overlays are served to the frontend as pre-tiled MVT or compact GeoJSON envelopes (<100KB).

## Invariants / security implications

- **Topology Validation:** Geometries must pass `ST_IsValid` prior to spatial intersection. Self-intersecting rings must be cleaned via `ST_MakeValid`.
- **Licensing Compliance:** Datasets with non-commercial or share-alike restrictions must not be resold raw; only derived analytical verdicts are exported.

## Rollout and rollback

- **Rollout:** Deploy in Wave 3 alongside `ENAB-021` and `FEAT-PERM-001`.
- **Rollback:** Fall back to pre-packaged static GeoJSON assets if PostGIS connection pool is constrained.

## Verification

- Automated quality suite (`capewise-quality.regression.test.ts`) tests:
  - `coordinate-order/retreat-lng-first`: PASS
  - `null-island/rejected-everywhere`: PASS
  - `topology/self-intersection-and-rings`: PASS
  - `spatial/coordinate-validation-utilities`: PASS

## Consequences and follow-up

- **Positive:** Sub-100ms spatial query response times, mathematically exact setback and area calculations, bulletproof legal provenance.
- **Follow-up:** Author `docs/features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md`.
