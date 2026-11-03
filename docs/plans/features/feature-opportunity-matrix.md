<!--
FILE: docs/plans/features/feature-opportunity-matrix.md
PURPOSE: Comprehensive Feature Opportunity Matrix prioritizing 10 candidate urban intelligence,
         Earth Observation, and spatial analytics capabilities for CapeWise.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created 10-feature opportunity ranking and feasibility matrix.
-->

# CapeWise Feature Opportunity Matrix

This matrix evaluates and ranks ten candidate capabilities combining open-source GEOINT, Earth Observation, municipal data, and spatial analytics to expand CapeWise's urban property intelligence platform.

---

## 1. Feature Opportunity Ranking & Prioritization Matrix

| Rank | Candidate Feature Name | Target User & Problem Solved | Core Data Sources & Tools | Delivery Complexity | Strategic Business Value | Delivery Phase |
|:---:|---|---|---|:---:|:---:|:---:|
| **1** | **Serverless Cadastral Vector Tiles (PMTiles)** | Instant property map navigation across Cape Town's 850k+ parcels with zero database connection bottleneck. | CoCT Cadastre, PMTiles, Azure Blob Storage | Low | **Critical (P0)** | Phase 1 |
| **2** | **Wildfire Exposure & Fynbos Interface Screener** | Quantify wildfire risk and historical burn scars for properties bordering Table Mountain & Peninsula nature reserves. | NASA FIRMS (VIIRS/MODIS), Sentinel-2 NBR, SANBI Fynbos Biome | Medium | **High (P1)** | Phase 2 |
| **3** | **15-Minute City & Transit Accessibility Isochrones** | Compute walk/transit travel times to MyCiTi stops, schools, and hospitals for property investors & analysts. | PostGIS 3.4, pgRouting, OpenStreetMap, CoCT Transport Network | Medium | **High (P1)** | Phase 2 |
| **4** | **Satellite Urban Heat Island & Greenery Index** | Assess neighborhood thermal comfort (LST) and tree canopy/vegetation vitality (NDVI) for ESG property due diligence. | Landsat 8/9 TIRS, Sentinel-2 L2A NDVI, TiTiler STAC | Medium | **High (P1)** | Phase 2 |
| **5** | **Real-Time Urban Incident & Alert Rail** | Monitor civil infrastructure alerts, load shedding feeder status, water pipe repairs, and municipal road closures. | CoCT Alerts RSS, Open Feeds, Spatial Clustering Engine | Medium | **High (P1)** | Phase 3 |
| **6** | **3D Digital Twin & Shadow Massing Simulator** | Simulate high-altitude mountain terrain and solar loss-of-light shadows for Section 42(b) DMS departure hearings. | CesiumJS, OGC 3D Tiles, Copernicus DEM, CoCT LiDAR | High | **High (P1)** | Phase 3 |
| **7** | **Dynamic Opportunity Search (Martin MVT)** | Live filtering of under-utilized land parcels matching custom zoning, bulk factor, and municipal rates criteria. | PostGIS MVT, Martin Rust Tile Server, Drizzle ORM | Low-Medium | **Medium-High (P2)** | Phase 3 |
| **8** | **QField Mobile Field Inspection Sync** | Enable field surveyors and valuers to submit geo-tagged property condition observations and photo proofs offline. | QField / QFieldSync, GeoJSON Sync API, Azure Blob | Medium | **Medium (P2)** | Phase 4 |
| **9** | **GISCARTA External QGIS Layer Gateway** | Let consulting urban planners import custom spatial development frameworks (SDF) and biodiversity overlays directly. | GISCARTA WMS/XYZ Bridge, MapLibre GL Layer Adapter | Low | **Medium (P2)** | Phase 4 |
| **10** | **Multi-Decade Urban Footprint Time-Lapse** | Interactive historical satellite slider (1984–2026) visualizing development progression and historical land use. | Landsat Archive, Sentinel-2 Historical STAC, TiTiler | High | **Medium (P2)** | Phase 5 |

---

## 2. Strategic Implementation Sequencing

```mermaid
gantt
    title CapeWise Urban Intelligence Capability Roadmap
    dateFormat  YYYY-MM-DD
    section Phase 1: Core Tiling
    PMTiles Serverless Cadastre (PBI-051)      :active, 2026-11-04, 5d
    section Phase 2: Environmental & Accessibility
    Wildfire Exposure Engine (PBI-052)         :2026-11-10, 7d
    pgRouting 15-Min Isochrones (PBI-053)      :2026-11-12, 7d
    Satellite NDVI & Urban Heat (PBI-054)      :2026-11-18, 6d
    section Phase 3: Live Incident & 3D Twin
    Urban Incident Intelligence (PBI-055)      :2026-11-25, 8d
    CesiumJS 3D Digital Twin (PBI-056)         :2026-12-04, 10d
    Dynamic Martin Opportunity MVT (PBI-057)   :2026-12-10, 5d
    section Phase 4: Field & External Bridges
    QField Field Inspection Sync (PBI-058)     :2026-12-15, 6d
    GISCARTA External Layer Bridge (PBI-059)   :2026-12-20, 4d
```
