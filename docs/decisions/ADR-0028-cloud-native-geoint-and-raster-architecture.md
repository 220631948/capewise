<!--
FILE: docs/decisions/ADR-0028-cloud-native-geoint-and-raster-architecture.md
PURPOSE: Records architectural decisions for cloud-native vector tiling (PMTiles),
         STAC raster processing (TiTiler), and 3D digital twin visualization (CesiumJS).
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created as Proposed ADR in top-level docs/decisions sequence.
-->

# ADR-0028 — Cloud-Native Vector Tiling, STAC Raster Processing & 3D Twin Architecture

**Status:** Accepted (2026-11-04) — dated owner acceptance recorded for PBI-051 intake. Binding for the PBI-051 implementation.  
**Supersedes:** none.  
**Related:** `ADR-002` (spatial coordinate contract, Approved), `ADR-0024` (GIS provenance, Proposed), `ADR-0027` (solar architecture, Proposed).

> Citing this ADR does not approve it. `docs/DOCUMENTATION_MAP.md` §4 requires full-path citation.

---

## 1. Context

As CapeWise scales property intelligence coverage across Cape Town's 850,000+ parcels, traditional spatial architectures face major scalability and infrastructure cost bottlenecks:
1. **Database Query Overhead:** Querying PostGIS dynamically for every pan/zoom operation exhausts PostgreSQL connection pools and CPU cycles.
2. **Earth Observation Storage Costs:** Storing terabytes of historical Sentinel-2 and Landsat imagery locally is cost-prohibitive.
3. **3D Topographic Analysis:** MapLibre 2.5D building extrusions cannot project true solar azimuth shadows across Table Mountain's complex mountainous topography for statutory planning departure assessments.

---

## 2. Decision

### D1 — Serverless Static Vector Tiles via PMTiles
- Pre-render static base cadastral parcels, zoning envelopes, and heritage overlays into `.pmtiles` archives stored on Azure Blob Storage.
- MapLibre GL decodes tiles directly from Azure Blob via HTTP Range requests (`206 Partial Content`), bypassing Express and PostgreSQL for 80%+ of map tile traffic.

### D2 — Dynamic Vector Tiles via Martin (Rust)
- Dynamic, parameterized spatial queries (e.g., live opportunity search filtering parcels by zoning, height, and valuation) are served via `Martin` running alongside PostgreSQL.

### D3 — Dynamic Satellite Band Math via TiTiler & STAC
- Sentinel-2 and Landsat imagery are accessed on-the-fly via public Cloud-Optimized GeoTIFF (COG) endpoints on AWS Open Data / Microsoft Planetary Computer STAC.
- A stateless `TiTiler` worker executes raster band algebra (NDVI, NDWI, NDBI) on-the-fly without persistent local raster storage.

### D4 — CesiumJS 3D Digital Twin Viewport
- Implement an opt-in "3D Digital Twin" mode in React 19 using CesiumJS, OGC 3D Tiles, and Copernicus DEM terrain for high-precision building massing shadow simulations.

---

## 3. Consequences

### Positive
- Massive reduction in PostgreSQL query load and Azure compute costs.
- Sub-15ms vector tile loading times for end users.
- Zero local storage costs for petabytes of satellite imagery.
- High-fidelity shadow projection for statutory Section 42(b) planning departure disputes.

### Negative
- Requires maintaining automated `.pmtiles` regeneration pipelines when monthly CoCT cadastral updates are published.
- Introduces CesiumJS WebGL bundle dependency for 3D viewports (managed via route-level lazy loading).

---

## 4. Acceptance Conditions
This ADR becomes binding upon owner approval and verification of:
1. Automated PMTiles generation script for City of Cape Town cadastre.
2. Verified STAC proxy endpoint delivering Sentinel-2 NDVI tiles with `< 200ms` latency.
3. Quality and security gate passing without bundle size regression on core 2D routes.
