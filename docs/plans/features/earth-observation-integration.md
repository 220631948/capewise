<!--
FILE: docs/plans/features/earth-observation-integration.md
PURPOSE: Feature specification and planning blueprint for Earth Observation
         STAC Integration and Dynamic Raster Engine (FEAT-EO-001 / PBI-054).
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created feature specification for dynamic satellite raster and STAC processing.
-->

# FEAT-EO-001 — Earth Observation STAC Integration & Dynamic Raster Engine

**Status:** Planned  
**Parent Epic:** Remote Sensing & Environmental Due Diligence  
**Target PBI:** `PBI-054`

---

## 1. Problem Statement & Capability Goal

Property due diligence reports require historical and current satellite imagery overlays (vegetation health, water proximity, land use transformation, and urban heat) without forcing the application to store, process, and manage terabytes of static imagery rasters.

---

## 2. Dynamic Raster Engine Pipeline

```mermaid
flowchart TD
    User["User Selects Layer: Sentinel-2 NDVI / NDWI / NDBI"]
    --> MapLibre["MapLibre GL Requests Tile /api/raster/stac/tiles/{z}/{x}/{y}.png"]

    MapLibre --> ExpressProxy["CapeWise Express API Layer"]
    ExpressProxy --> TiTiler["TiTiler Microservice Engine"]

    TiTiler --> STACQuery["Query Planetary Computer / AWS STAC API"]
    STACQuery --> ReturnAssets["Return Sentinel-2 L2A COG Asset URLs (B4, B8)"]

    ReturnAssets --> StreamBands["HTTP Range Read from Public S3 Bucket"]
    StreamBands --> BandMath["Compute NDVI = (B8 - B4) / (B8 + B4)"]

    BandMath --> ColorMap["Apply Viridis / RdYlGn Color Ramp"]
    ColorMap --> RenderPNG["Emit 256x256 PNG Byte Stream"]
    RenderPNG --> MapLibre
```

---

## 3. API Contract Specification

- **Tile Endpoint:** `GET /api/raster/stac/tiles/{z}/{x}/{y}.png`
- **Parameters:**
  - `expression`: Mathematical band formula (e.g., `(B08-B04)/(B08+B04)`)
  - `date`: ISO-8601 date string or range (`2026-10-01/2026-11-01`)
  - `maxCloudCover`: Default `15` (percent)
- **Response:** `image/png` tile stream with `Cache-Control: public, max-age=604800` (immutable satellite scenes).

---

## 4. Acceptance Criteria & Quality Gates
- **AC-1:** Dynamic Sentinel-2 NDVI tiles render in MapLibre GL with `< 250ms` latency for cached tiles and `< 800ms` for cold STAC fetches.
- **AC-2:** Client displays clear date timestamp, constellation name (Sentinel-2A/B), and `Tier 1 Open Data` provenance tag.
- **AC-3:** Graceful fallback to default optical basemap when cloud cover over Cape Town exceeds acceptable thresholds.
