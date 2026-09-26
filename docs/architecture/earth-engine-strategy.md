<!--
 * ============================================================
 * FILE: docs/architecture/earth-engine-strategy.md
 * PURPOSE:
 *   Defines the Earth Observation (EO) strategy for CapeWise, detailing
 *   the STAC-first implementation for immediate 10m Sentinel-2 NDVI
 *   analysis and the swappable Google Earth Engine (GEE) backend.
 *
 * RESPONSIBILITIES:
 *   - Document the STAC-first architecture using public cloud catalogs
 *   - Detail Sentinel-2 band math (NDVI = (B08 - B04) / (B08 + B04))
 *   - Specify the swappable GEE service account connector
 *   - Enforce the Zero-Mock Policy for remote sensing data
 *
 * ARCHITECTURE ROLE:
 *   Remote sensing and satellite intelligence blueprint.
 *
 * KEY ELEMENTS:
 *   - Element84 Earth Search & Microsoft Planetary Computer STAC APIs
 *   - Cloud-Optimized GeoTIFF (COG) HTTP range-request sampling
 *   - GEE status endpoints (/api/earth-engine/status, /catalog)
 *
 * DEPENDENCIES:
 *   - server.ts, src/services/geospatialProviders/EarthEngineProvider.ts
 *
 * DATA FLOW:
 *   Input: Bounding box coordinates and target date ranges
 *   Output: Real 10m NDVI values, false-color vegetation tiles, change metrics
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Formally locked STAC-first approach under Decision D11.
 *
 * AI AGENT NOTES:
 *   - Never mock or synthesize fake satellite values.
 * ============================================================
 -->

# CapeWise Earth Observation Strategy (STAC-First + Swappable GEE)

## 1. Zero-Mock Satellite Policy
CapeWise enforces a strict **Zero-Mock Policy**:
- Because Google Earth Engine enterprise credentials are unconfigured in `.env`, `/api/earth-engine/status` honestly returns `{ configured: false }`.
- The platform **never synthesizes or hallucinates fake NDVI, moisture, or elevation values**.

## 2. STAC-First Architecture (Decision D11)
To deliver immediate, high-resolution satellite intelligence for Cape Town without waiting for enterprise GEE billing approval:
- **Catalogs**: Microsoft Planetary Computer STAC and Element84 Earth Search (AWS Open Data).
- **Sensor**: Sentinel-2 Level-2A surface reflectance (10m spatial resolution, 5-day revisit cycle).
- **Access Method**: HTTP Range Requests directly to Cloud-Optimized GeoTIFFs (COGs).
- **Index Math**:
  $$\text{NDVI} = \frac{\text{B08 (NIR)} - \text{B04 (Red)}}{\text{B08 (NIR)} + \text{B04 (Red)}}$$
- **Urban Intelligence Use Cases**:
  - Green canopy density per erf / suburb.
  - Vegetation decline / drought monitoring.
  - Informal settlement growth tracking.
  - Post-wildfire burn scar perimeter mapping on Table Mountain.

## 3. Swappable GEE Enterprise Backend
When GCP service account credentials (`GEE_PRIVATE_KEY`, `GEE_CLIENT_EMAIL`) are supplied, the `/api/earth-engine/*` connector activates automatically, enabling multi-decade historical change detection and large-scale raster zonal statistics.
