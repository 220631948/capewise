<!--
FILE: docs/planning/research/open-source-tool-catalog.md
PURPOSE: Comprehensive technical catalog and evaluation of open-source GEOINT, OSINT,
         GIS infrastructure, Earth Observation, and spatial analytics tools for CapeWise.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created as part of the CapeWise Open-Source GEOINT and Urban Intelligence Research phase.
-->

# Open-Source Tool & Framework Catalog

This catalog documents and evaluates open-source tools, geospatial frameworks, visualization engines, and intelligence dashboards for potential integration or architectural adaptation into the CapeWise platform.

---

## 1. GEOINT & OSINT Visualization Dashboards

### 1.1 God's Eye View (`bilawalsidhu/gods-eye-view`)
- **Repository:** `https://github.com/bilawalsidhu/gods-eye-view`
- **License:** MIT
- **Primary Stack:** CesiumJS, React, TypeScript, WebGL / 3D Tiles, Express / Node.js
- **Capabilities:**
  - Photorealistic 3D globe visualization with Cesium Ion and Google Photorealistic 3D Tiles integration.
  - Multi-sensor real-time telemetry stream ingestion: ADS-B flight transponders (OpenSky Network / adsb.lol), AIS maritime vessel beacons (AisStream), USGS seismic activity, and open public live cameras.
  - Natural-language geospatial queries and spatial agent interfaces.
- **CapeWise Evaluation:**
  - *Architectural Fit:* High for 3D visualization; moderate for direct code reuse.
  - *Cape Town Application:* Reference implementation for a 3D Cape Town Digital Twin (Table Mountain topography, Port of Cape Town maritime traffic, City Bowl massing models).
  - *Recommendation:* **Study as Design & Architecture Reference**. Do not vendor as a monolith; adapt CesiumJS 3D building massing and sensor stream patterns into CapeWise's modular frontend.

### 1.2 OSIRIS (`simplifaisoul/osiris`) & World Monitor (`koala73/worldmonitor`)
- **Repositories:** `https://github.com/simplifaisoul/osiris`, `https://github.com/koala73/worldmonitor`
- **License:** MIT / Open Source
- **Primary Stack:** Next.js / React, Leaflet / MapLibre GL, WebSockets / RSS Ingestion, AI summary pipelines
- **Capabilities:**
  - Aggregation of 170+ open intelligence feeds, news streams, social channels, and public safety alerts.
  - Temporal event clustering, geopolitical signal correlation, and AI-generated situation summaries.
  - Real-time map overlays of active conflicts, airspace closures, and infrastructure disruptions.
- **CapeWise Evaluation:**
  - *Architectural Fit:* High. Directly compatible with CapeWise's React/MapLibre UI.
  - *Cape Town Application:* **Urban Incident & Infrastructure Intelligence** (load shedding feeder status, water pipe bursts, transport corridor blockages, municipal planning notices, and civil unrest monitoring across Cape Town metros).
  - *Recommendation:* **Adapt Ingestion & Clustering Patterns**. Implement a dedicated Cape Town Urban Incident layer in CapeWise using RSS/CoCT alert ingestion and temporal event clustering.

### 1.3 OpenOSINT & Bellingcat Geolocation Toolkit
- **Repositories:** `https://github.com/OpenOSINT/OpenOSINT`, Bellingcat OSINT Toolkit
- **License:** Open Access / MIT / CC-BY-4.0
- **Capabilities:**
  - SunCalc-based shadow and azimuth analysis for timestamp verification.
  - Satellite imagery cross-referencing and reverse image geolocating.
  - Land boundary historical change detection.
- **CapeWise Evaluation:**
  - *Cape Town Application:* Ground-truth verification for statutory planning departure applications (verifying structure ages under NHRA Section 34 60-year heritage rules).
  - *Recommendation:* **Integrate Mathematical Algorithms**. Implement SunCalc shadow projection in client-side massing models for solar potential and planning objection dossiers.

---

## 2. Cloud-Native GIS & Spatial Infrastructure

### 2.1 PMTiles (`protomaps/PMTiles`)
- **Repository:** `https://github.com/protomaps/PMTiles`
- **License:** BSD-3-Clause
- **Capabilities:**
  - Cloud-native, single-file archive format for tile pyramids (vector, raster, elevation).
  - Enables serverless tile serving direct from object storage (Azure Blob Storage, AWS S3, Cloudflare R2) via HTTP Range Requests (`206 Partial Content`).
- **CapeWise Evaluation:**
  - *Architectural Fit:* Exceptional (100% aligned with CapeWise's Azure Blob infrastructure and zero-serverless-scaling architecture).
  - *Cape Town Application:* Pre-render Cape Town cadastral parcels (850k+ features), zoning maps, and environmental layers into a single `.pmtiles` archive. Replaces expensive tile server infrastructure with low-cost static blob hosting.
  - *Recommendation:* **Adopt as Primary Static Vector Layer Tiling Standard**.

### 2.2 Martin & `pg_tileserv`
- **Repositories:** `https://github.com/maplibre/martin` (Rust), `https://github.com/CrunchyData/pg_tileserv` (Go)
- **License:** MIT / Apache-2.0
- **Capabilities:**
  - Ultra-high-performance tile servers generating Mapbox Vector Tiles (`MVT`) directly from PostGIS `ST_AsMVT()` on-the-fly.
  - Dynamic filtering, function-based layers, and sub-10ms query execution.
- **CapeWise Evaluation:**
  - *Cape Town Application:* Dynamic spatial query visualization (e.g., live opportunity search filtering parcels by zoning, height, and valuation).
  - *Recommendation:* **Adopt Martin for Dynamic PostGIS Spatial Queries**.

### 2.3 TiTiler & STAC Fastify / FastAPI
- **Repository:** `https://github.com/developmentseed/titiler`
- **License:** Apache-2.0
- **Capabilities:**
  - Dynamic tile server for Cloud Optimized GeoTIFFs (COGs).
  - On-the-fly band math, NDVI/NDWI calculation, color-mapping, and mosaic rendering over SpatioTemporal Asset Catalogs (STAC).
- **CapeWise Evaluation:**
  - *Cape Town Application:* Dynamic Earth Observation rendering (Sentinel-2 NDVI, Landsat Urban Heat Island) without pre-processing gigabytes of raster tiles.
  - *Recommendation:* **Adopt as Microservice Adapter for Satellite Imagery Processing**.

### 2.4 PostGIS 3.4 & pgRouting
- **Repository:** `https://github.com/postgis/postgis`, `https://github.com/pgRouting/pgrouting`
- **License:** GPL-2.0-or-later (Server-side database engine)
- **Capabilities:**
  - Comprehensive spatial database extension for PostgreSQL.
  - Shortest path routing, isochrone generation (15-minute city accessibility), traveling salesperson algorithms, and network topology analysis.
- **CapeWise Evaluation:**
  - *Cape Town Application:* Travel-time isochrones to public transit (MyCiTi bus stops, Metrorail stations), healthcare, schools, and urban amenities.
  - *Recommendation:* **Core Foundation for Advanced Spatial Network Analytics**.

---

## 3. Visualization & Rendering Engines

### 3.1 MapLibre GL JS & deck.gl
- **Repositories:** `https://github.com/maplibre/maplibre-gl-js`, `https://github.com/visgl/deck.gl`
- **License:** BSD-3-Clause / MIT
- **Capabilities:**
  - WebGL2 and WebGPU hardware-accelerated 2D and 2.5D map rendering.
  - High-performance overlay visualization for millions of points, 3D hexbins, arcs, heatmaps, and vector polygons.
- **CapeWise Evaluation:**
  - *Cape Town Application:* Current CapeWise core mapping framework (`src/pages/app/MapPage.tsx`).
  - *Recommendation:* **Maintain as Primary 2D/2.5D Rendering Stack**.

### 3.2 CesiumJS
- **Repository:** `https://github.com/CesiumGS/cesium`
- **License:** Apache-2.0
- **Capabilities:**
  - Industry-standard 3D geospatial engine for virtual globes and digital twins.
  - Native support for 3D Tiles (OGC Standard), terrain elevation meshes (Quantized Mesh), and glTF building models.
- **CapeWise Evaluation:**
  - *Cape Town Application:* High-fidelity 3D building massing and view-shed analysis over Cape Town's mountainous terrain.
  - *Recommendation:* **Integrate as Opt-In 3D Digital Twin View Mode**.

---

## 4. Field GIS & Observation Ingestion

### 4.1 QField & QFieldSync
- **Repository:** `https://github.com/opengisch/QField`
- **License:** GPL-3.0
- **Capabilities:**
  - Mobile field data collection app built on QGIS.
  - Offline spatial data capture, GPS track recording, geo-tagged photo collection, and schema-validated attribute forms.
- **CapeWise Evaluation:**
  - *Cape Town Application:* Ground-truth property due diligence inspections, site visit photos, and land-use verification.
  - *Recommendation:* **Design Field Observation Ingestion API** (GeoJSON observation sync) allowing field workers to submit QField packages into CapeWise workspace dossiers.

---

## 5. Tool Selection & Recommendation Summary

| Tool | Category | License | Decision | Role in CapeWise Architecture |
|---|---|---|---|---|
| **PMTiles** | Tiling / Storage | BSD-3-Clause | **Adopt** | Serverless static vector/raster tile archives on Azure Blob |
| **Martin** | Dynamic Vector Tiles | MIT / Apache-2.0 | **Adopt** | High-performance PostGIS dynamic MVT generator |
| **deck.gl + MapLibre** | 2D/2.5D Rendering | BSD-3-Clause / MIT | **Core Retained** | Primary interactive WebGIS map interface |
| **TiTiler** | Cloud-Native EO | Apache-2.0 | **Adopt** | Dynamic Sentinel-2 / Landsat COG tile and band math server |
| **CesiumJS** | 3D Geospatial Engine | Apache-2.0 | **Integrate** | 3D Cape Town Digital Twin & Massing Shadow View |
| **OSIRIS / World Monitor** | OSINT / Event Stream | MIT | **Adapt Pattern** | Urban Incident & Infrastructure Alert Engine |
| **God's Eye View** | 3D Sensor Visualizer | MIT | **Reference** | Telemetry ingestion and 3D globe sensor layout |
| **pgRouting** | Network Analytics | GPL-2.0+ (DB) | **Adopt** | 15-minute city isochrones & accessibility scoring |
| **GISCARTA** | Web GIS SaaS | Commercial | **External Bridge** | Optional external tile/layer publishing provider |
