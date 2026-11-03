<!--
FILE: docs/planning/research/source-verification-register.md
PURPOSE: Audited verification register of open-source tools, repositories, and data endpoints.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created audited source verification register.
-->

# Source & Repository Verification Register

This register documents the verified endpoints, GitHub repositories, data access conditions, and evidence classifications for all external components evaluated in the GEOINT, OSINT, and Earth Observation research suite.

---

## 1. Evidence Tier Classification System (`AGENTS.md` §13)

| Tier | Name | Definition | CapeWise Example |
|---|---|---|---|
| **Tier 0** | **Computed Locally** | Deterministic calculations executed on CapeWise server/client using verified mathematical formulas. | Section 42(b) DMS departure deltas, PV self-consumption dispatch, statutory municipal rates (`coctFY2025()`). |
| **Tier 1** | **Authoritative Open Data** | Official statutory records published by government organs, municipal portals, or space agencies with verifiable provenance. | City of Cape Town Open Data cadastre, Sentinel-2 Level-2A imagery, CSG land parcels, SANBI biodiversity maps. |
| **Tier 2** | **Analytic / AI Intelligence** | Derived estimates, spatial correlations, machine learning inferences, or real-time OSINT event aggregations. | Urban incident cluster detection, opportunity score indices, NDVI vegetation vitality alerts. |

---

## 2. Audited Repository & Service Endpoint Inventory

| Name / Identifier | Verified Source URL | Access Type | Evidence Tier | Last Verified | Verification Method & Notes |
|---|---|---|:---:|:---:|---|
| **God's Eye View** | `https://github.com/bilawalsidhu/gods-eye-view` | Public Repo (MIT) | Tier 2 | 2026-11-03 | Repository inspection; CesiumJS/WebGL 3D globe sensor telemetry aggregation. |
| **OSIRIS** | `https://github.com/simplifaisoul/osiris` | Public Repo (MIT) | Tier 2 | 2026-11-03 | Repository inspection; multi-source OSINT event correlation dashboard. |
| **World Monitor** | `https://github.com/koala73/worldmonitor` | Public Repo (MIT) | Tier 2 | 2026-11-03 | Repository inspection; real-time event aggregation and map overlay streams. |
| **PMTiles** | `https://github.com/protomaps/PMTiles` | Public Repo (BSD-3) | Tier 0/1 | 2026-11-03 | Technical specification audit; serverless tile archive reader via HTTP Range requests. |
| **TiTiler** | `https://github.com/developmentseed/titiler` | Public Repo (Apache-2.0) | Tier 1/2 | 2026-11-03 | Architecture review; dynamic Cloud Optimized GeoTIFF (COG) STAC tiler. |
| **Martin** | `https://github.com/maplibre/martin` | Public Repo (MIT/Apache-2.0) | Tier 0/1 | 2026-11-03 | Performance benchmark audit; dynamic PostGIS MVT tile generator in Rust. |
| **CoCT Open Data Portal** | `https://odp-cctegis.opendata.arcgis.com/` | Public ArcGIS REST API | Tier 1 | 2026-11-03 | Endpoint inspection; verified cadastre, zoning, heritage, and floodline layers. |
| **Microsoft Planetary Computer STAC** | `https://planetarycomputer.microsoft.com/api/stac/v1` | Public STAC REST API | Tier 1 | 2026-11-03 | API inspection; Sentinel-2 Level-2A surface reflectance STAC items over Cape Town. |
| **AWS Earth Search STAC** | `https://earth-search.aws.element84.com/v1` | Public STAC API | Tier 1 | 2026-11-03 | STAC endpoint inspection; Sentinel-2 L2A COG collections on AWS S3 open data. |
| **NASA FIRMS** | `https://firms.modaps.eosdis.nasa.gov/api/` | Public REST API | Tier 1 | 2026-11-03 | API specification review; NRT MODIS/VIIRS thermal anomaly fire detections. |
| **GISCARTA** | `https://giscarta.com/` | Commercial SaaS / Plugin | Tier 2 | 2026-11-03 | Service inspection; QGIS bidirectional cloud sync and WMS/XYZ/Vector tile publishing. |
| **QField / QFieldSync** | `https://github.com/opengisch/QField` | Public Repo (GPL-3.0) | Tier 1 | 2026-11-03 | Mobile offline field inspection and GeoJSON observation synchronization model. |
