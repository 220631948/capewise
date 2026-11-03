<!--
FILE: docs/planning/research/earth-observation-research.md
PURPOSE: Comprehensive Earth Observation (EO) and environmental remote sensing research
         specifying Sentinel-2, NASA FIRMS, Landsat, and STAC access patterns for CapeWise.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created remote sensing specifications, indices formulas, and STAC integration models.
-->

# Earth Observation & Environmental Intelligence Research

This document outlines the technical architecture, public satellite data providers, remote-sensing indices, and SpatioTemporal Asset Catalog (STAC) integration pipelines for CapeWise's property and environmental due diligence workflows.

---

## 1. Primary Earth Observation Constellations

### 1.1 Copernicus Sentinel-2 (ESA)
- **Constellation:** Sentinel-2A and Sentinel-2B in sun-synchronous orbit.
- **Revisit Frequency:** 5 days at equator; ~3-4 days over Cape Town (33.9249° S, 18.4241° E).
- **Spatial Resolution:** 10m (VNIR: Bands 2, 3, 4, 8), 20m (RedEdge & SWIR: Bands 5, 6, 7, 8A, 11, 12), 60m (Atmospheric: Bands 1, 9, 10).
- **Public Cloud Access Points (Free Open Data):**
  - **AWS Open Data:** `s3://sentinel-cogs/sentinel-s2-l2a-cogs/` (Cloud-Optimized GeoTIFFs).
  - **Microsoft Planetary Computer STAC:** `https://planetarycomputer.microsoft.com/api/stac/v1` (`sentinel-2-l2a`).
  - **Element84 Earth Search STAC:** `https://earth-search.aws.element84.com/v1` (`sentinel-2-l2a`).

### 1.2 NASA FIRMS (Fire Information for Resource Management System)
- **Sensors:** MODIS (Aqua/Terra, 1km resolution) and VIIRS (S-NPP/NOAA-20/NOAA-21, 375m resolution).
- **Latency:** Real-time / Near Real-Time (NRT) — active fire pixels available within 1 to 3 hours of satellite overpass.
- **Access Protocol:**
  - REST / WFS Endpoint: `https://firms.modaps.eosdis.nasa.gov/api/area/`
  - Country/Region bounding box query for South Africa / Western Cape.
- **CapeWise Application:** Wildfire detection and exposure buffer scoring for properties bordering Table Mountain National Park, Cape Peninsula fynbos biomes, and the Stellenbosch/Somerset West urban-wildland interface (WUI).

### 1.3 Landsat 8/9 OLI/TIRS (USGS / NASA)
- **Spatial Resolution:** 30m multispectral, 100m thermal infrared (resampled to 30m).
- **Capabilities:** High-fidelity Land Surface Temperature (LST) and long-term historical time-series (1984–present).
- **CapeWise Application:** Multi-decade urban footprint expansion analysis and historical parcel baseline verification.

### 1.4 Digital Elevation Models (DEM)
- **Copernicus DEM (GLO-30):** 30m global digital surface model with high vertical accuracy (~2m).
- **SRTM 1 Arc-Second (30m) & CoCT LiDAR 1m / 2m DSM/DTM:** High-precision terrain elevation.
- **CapeWise Application:** Slope calculation, aspect (solar potential), mountain view-shed analysis, and coastal storm surge / sea-level rise inundation modeling.

---

## 2. Remote Sensing Indices & Mathematical Formulations

The table below defines the mathematical band math formulas used by CapeWise's raster compute engine:

| Index Name | Acronym | Band Formula (Sentinel-2) | Urban & Environmental Application | Value Range & Classification |
|---|---|---|---|---|
| **Normalized Difference Vegetation Index** | **NDVI** | `(B08 - B04) / (B08 + B04)` | Vegetation density, park health, post-wildfire fynbos recovery. | `-1.0` to `+1.0` (`>0.4`: dense vegetation, `<0.1`: bare soil/urban) |
| **Normalized Difference Water Index** | **NDWI** | `(B03 - B08) / (B03 + B08)` | Open water bodies, wetland delineation, dam storage monitoring (Theewaterskloof, Steenbras). | `-1.0` to `+1.0` (`>0.0`: surface water) |
| **Normalized Difference Built-up Index** | **NDBI** | `(B11 - B08) / (B11 + B08)` | Impervious urban surfaces, building density, informal settlement expansion. | `-1.0` to `+1.0` (`>0.1`: high built-up density) |
| **Normalized Burn Ratio** | **NBR** | `(B08 - B12) / (B08 + B12)` | Wildfire burn scar severity and fynbos burn damage assessment. | `-1.0` to `+1.0` (`ΔNBR > 0.27`: moderate-to-high burn severity) |
| **Land Surface Temperature** | **LST** | Radiative Transfer Equation from Landsat 8/9 Band 10 | Urban Heat Island (UHI) mapping and microclimate temperature anomalies. | Degrees Celsius (°C) |

---

## 3. STAC (SpatioTemporal Asset Catalog) Architecture Pattern

CapeWise utilizes a serverless STAC query and dynamic tiling architecture to access Earth Observation data without storing petabytes of satellite imagery locally:

```
[CapeWise Client (MapLibre GL)]
           │ (1) Tile Request (XYZ / STAC Layer ID)
           ▼
[CapeWise Express API / TiTiler Service]
           │
           │ (2) Query STAC Item Metadata (Bounding Box, Cloud Cover < 10%)
           ▼
[Microsoft Planetary Computer / AWS Earth Search STAC API]
           │
           │ (3) Return GeoTIFF Asset URLs (Bands 4, 8, 11)
           ▼
[TiTiler Dynamic Raster Worker]
           │
           │ (4) HTTP Range Request (Read only requested tile bytes from COG)
           ▼
[AWS S3 Sentinel-2 COG Archive]
           │
           │ (5) Compute Band Math (NDVI = (B8-B4)/(B8+B4)) & Colormap
           ▼
[CapeWise Client displays 256x256 PNG Tile with zero local storage overhead]
```

### Key Architectural Benefits
1. **Zero Storage Cost:** Satellite rasters remain on public open-data cloud buckets (AWS/Azure Open Data).
2. **Sub-100ms Dynamic Band Math:** TiTiler executes raster algebra on-the-fly for any user-selected time window.
3. **Temporal Diffing:** Allows property developers to view satellite comparisons between any two dates (e.g., pre-construction vs. post-construction).

---

## 4. Operational Invariants & Data Governance

1. **Advisory Invariant:** Remote-sensing indices (NDVI, NDBI, LST, FIRMS) are classified as **Tier 1 Open Data / Modelled Insights**. They must always carry the label `Satellite-Derived Indicator` and never be presented as statutory building compliance certifications.
2. **Atmospheric Correction Guard:** Always utilize Level-2A (Bottom-of-Atmosphere surface reflectance) products, filtering out scenes with `eo:cloud_cover > 20%`.
3. **CRS Boundary:** All STAC queries must project bounding boxes to EPSG:4326 `[minLng, minLat, maxLng, maxLat]` before querying public catalogs.
