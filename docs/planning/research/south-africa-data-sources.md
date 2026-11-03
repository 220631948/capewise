<!--
FILE: docs/planning/research/south-africa-data-sources.md
PURPOSE: Authoritative inventory of South African national, provincial, and City of Cape Town
         geospatial data sources, licensing terms, update frequencies, and integration endpoints.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created comprehensive South African spatial data source directory.
-->

# South African Geospatial & Municipal Data Sources Directory

This directory registers all authoritative public and municipal geospatial datasets for Cape Town and the Western Cape, detailing publisher endpoints, coordinate systems, refresh cadences, and permissible commercial usage.

---

## 1. City of Cape Town (CoCT) Open Data Hub & ArcGIS REST Services

The City of Cape Town publishes official spatial vector and raster data via the CoCT Open Data Portal and ArcGIS Enterprise REST servers.

| Dataset Name | Service Layer Type | Native CRS | Refresh Cadence | License Terms | CapeWise Feature Mapping |
|---|---|---|---|---|---|
| **Cadastral Land Parcels (Erven)** | ArcGIS MapServer / FeatureServer | Hartebeesthoek94 Lo19 (EPSG:2052) / WGS84 | Monthly | Open Data Portal Terms (Permitted Commercial) | Core Property Intelligence (`FEAT-PROP-001`, `PBI-001`) |
| **Development Management Scheme (DMS 2015) Zoning** | ArcGIS FeatureServer | Hartebeesthoek94 Lo19 / WGS84 | Quarterly | CoCT Open Data License | Statutory Permitting & Rights (`FEAT-PLAN-001`, `PBI-026`) |
| **Heritage Protection Overlay Zones (HPOZ)** | ArcGIS FeatureServer | Hartebeesthoek94 Lo19 / WGS84 | Bi-annual | CoCT Open Data License | Heritage Screener & Blocker (`FEAT-PLAN-002`, `PBI-013`) |
| **Coastal Management Line & 1:100yr Floodlines** | ArcGIS FeatureServer | Hartebeesthoek94 Lo19 / WGS84 | Annual | CoCT Open Data License | Environmental Flood Screener (`FEAT-SPAT-002`, `PBI-016`) |
| **Electricity Distributor Boundaries (CoCT vs Eskom)** | ArcGIS FeatureServer | Hartebeesthoek94 Lo19 / WGS84 | Annual | CoCT Open Data License | Solar Tariff & Distributor Resolution (`FEAT-SOL-001`, `PBI-048`) |
| **Electricity Sub-Transmission & Feeder Lines** | ArcGIS FeatureServer | Hartebeesthoek94 Lo19 / WGS84 | Annual | CoCT Open Data License | Grid Capacity & Infrastructure Intelligence (`FEAT-INTEL-001`) |
| **Water & Sewerage Reticulation Networks** | ArcGIS FeatureServer | Hartebeesthoek94 Lo19 / WGS84 | Bi-annual | Restricted Open License | Infrastructure Due Diligence |
| **Urban Aerial Orthophotography (2023/2024)** | WMS / WMTS / XYZ | Hartebeesthoek94 Lo19 | Annual / Bi-annual | CoCT Copyright (View-only tile cache) | High-Resolution Base Imagery |

---

## 2. Western Cape Provincial & National Statutory Sources

### 2.1 Chief Surveyor-General (CSG) Cadastre
- **Publisher:** Department of Agriculture, Land Reform and Rural Development (DALRRD) / CSG.
- **Data Products:** National Cadastral Fabric, SG Diagram Scans, Sectional Title Scheme Plans.
- **Key Identifier:** 26-character alphanumeric SG Code (`SG26` e.g., `C01600000000012300000`).
- **Update Frequency:** Monthly cadastral update dumps.
- **License & Rights:** Government Public Data (reusable under DALRRD Open Data policy).

### 2.2 SANBI BGIS (South African National Biodiversity Institute)
- **Publisher:** SANBI Biodiversity Geographic Information System.
- **Key Datasets:**
  - Critical Biodiversity Areas (CBA 1: Irreplaceable, CBA 2: Optimal).
  - Ecological Support Areas (ESA 1 & ESA 2).
  - National Freshwater Ecosystem Priority Areas (NFEPA) wetlands and river corridors.
- **Integration Endpoint:** SANBI WFS / Shapefile repository (`http://bgis.sanbi.org`).
- **License:** Open Access with attribution.

### 2.3 SANSA (South African National Space Agency)
- **Publisher:** SANSA Earth Observation Directorate.
- **Key Datasets:** SPOT 6/7 1.5m National Mosaic, South African National Land Cover (SANLC) 20m raster.
- **Integration Protocol:** OGC WMS / CSW Catalog.
- **Usage:** Rural and peri-urban boundary changes across the Western Cape winelands.

### 2.4 Heritage Western Cape (HWC) & SAHRA
- **Publisher:** Heritage Western Cape / South African Heritage Resources Agency (SAHRIS).
- **Key Datasets:** Grade I (National), Grade II (Provincial), and Grade III (Local) Heritage Registers; declared National Monuments.
- **Statutory Authority:** National Heritage Resources Act 25 of 1999 (NHRA).

---

## 3. Projection & Coordinate Reference System (CRS) Transformation Rules

South African national surveys traditionally utilize Hartebeesthoek94 / Gauss-Conform projections (Transverse Mercator with central meridians 19°E `Lo19`, 17°E `Lo17`, etc.).

```
[Upstream CoCT / CSG Shapefiles] (Hartebeesthoek94 Lo19 - EPSG:2052)
                     │
                     │ Proj4 / GDAL / PostGIS: ST_Transform(geom, 4326)
                     ▼
[CapeWise Canonical Interchange Standard] (WGS84 EPSG:4326 - [longitude, latitude])
                     │
                     ├── Stored in PostGIS & Emitted via GeoJSON Endpoints
                     │
                     ▼
[MapLibre GL / CesiumJS Client] (Web Mercator EPSG:3857 / WGS84 3D Globe)
```

### Non-Negotiable Spatial Invariants (`AGENTS.md` §3)
1. **Primary Boundary:** All coordinates stored in CapeWise PostGIS, emitted in JSON APIs, or calculated with Turf.js **MUST** be WGS84 `[longitude, latitude]` in EPSG:4326.
2. **Null-Island Guard:** Explicitly reject any geometry whose centroid resolves to `[0, 0]` with a structured HTTP 422 error.
3. **Axis-Order Verification:** Always enforce `[lng, lat]` (X, Y) order in GeoJSON; never invert to `[lat, lng]`.
