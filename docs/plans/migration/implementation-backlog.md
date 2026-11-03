<!--
FILE: docs/plans/migration/implementation-backlog.md
PURPOSE: Ordered Product Backlog Items (PBIs 051-060) for the geospatial intelligence
         and Earth Observation migration.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created implementation backlog for PBIs 051-060.
-->

# Geospatial Intelligence Implementation Backlog (PBIs 051–060)

This backlog defines the detailed implementation specifications, affected files, estimated complexity, and task breakdowns for PBIs 051 through 060.

---

## Backlog Item Registry

| PBI ID | Title | Domain | Parent Feature | Complexity | Status |
|---|---|---|---|:---:|:---:|
| **PBI-051** | Serverless Cadastral Vector Tiles (PMTiles) | Spatial Infrastructure | `FEAT-SPAT-003` | 5 SP (Medium) | READY |
| **PBI-052** | Wildfire Exposure & Fynbos WUI Screener | Environmental ESG | `FEAT-ENV-001` | 8 SP (Medium-High) | PLANNED |
| **PBI-053** | 15-Minute City & Transit Accessibility Engine | Spatial Analytics | `FEAT-URB-001` | 8 SP (Medium-High) | PLANNED |
| **PBI-054** | Sentinel-2 STAC Raster & Dynamic NDVI Engine | Earth Observation | `FEAT-EO-001` | 5 SP (Medium) | PLANNED |
| **PBI-055** | Real-Time Urban Incident & Alert Rail | Urban Intelligence | `FEAT-INTEL-001` | 8 SP (Medium-High) | PLANNED |
| **PBI-056** | CesiumJS 3D Digital Twin & Shadow Massing | 3D Visualization | `FEAT-3D-001` | 13 SP (High) | PLANNED |
| **PBI-057** | Martin Dynamic PostGIS Opportunity MVT Server | Spatial Infrastructure | `FEAT-SPAT-004` | 5 SP (Medium) | PLANNED |
| **PBI-058** | QField Mobile Field Inspection Ingestion API | Field GIS & Verification | `FEAT-FIELD-001` | 5 SP (Medium) | PLANNED |
| **PBI-059** | GISCARTA External Tile Provider Bridge | GIS Interoperability | `FEAT-GIS-001` | 3 SP (Low-Medium) | PLANNED |
| **PBI-060** | Geospatial Intelligence Hardening & Release | Platform Quality | `FEAT-PLAT-001` | 8 SP (Medium-High) | PLANNED |

---

## Detailed Task Breakdowns

### PBI-051: Serverless Cadastral Vector Tiles (PMTiles)
- **Task 1:** Write `scripts/tiles/build-coct-pmtiles.ts` converting CoCT Shapefiles/GeoJSON to `.pmtiles` archive using `tippecanoe` / `pmtiles` CLI.
- **Task 2:** Deploy `.pmtiles` archive to Azure Blob Storage container `app-uploads/tiles/`.
- **Task 3:** Wire PMTiles protocol in `src/pages/app/MapPage.tsx` using `pmtiles` npm package.
- **Task 4:** Add unit tests in `scripts/pbi051.pmtiles.test.ts` verifying range requests and tile parsing.

### PBI-052: Wildfire Exposure & Fynbos WUI Screener
- **Task 1:** Create `src/services/environmental/nasaFirmsClient.ts` querying VIIRS 375m active fire detections for South Africa.
- **Task 2:** Create `src/services/environmental/wildfireRiskEngine.ts` calculating geodesic buffer distances to Fynbos biomes and burn history.
- **Task 3:** Mount authenticated Express route `POST /api/environmental/wildfire-risk`.
- **Task 4:** Add unit tests in `scripts/pbi052.wildfireRisk.test.ts`.

### PBI-053: 15-Minute City & Transit Accessibility Engine
- **Task 1:** Enable `pgrouting` extension in PostgreSQL migration.
- **Task 2:** Create `src/services/spatial/isochroneRoutingService.ts` running `pgr_drivingDistance()`.
- **Task 3:** Mount Express route `POST /api/spatial/accessibility/isochrones`.
- **Task 4:** Add unit tests in `scripts/pbi053.isochrones.test.ts`.

### PBI-054: Sentinel-2 STAC Raster & Dynamic NDVI Engine
- **Task 1:** Create `src/services/raster/stacClient.ts` querying Microsoft Planetary Computer STAC collections.
- **Task 2:** Mount Express proxy route `GET /api/raster/stac/tiles/:z/:x/:y.png` routing to TiTiler worker.
- **Task 3:** Add MapLibre raster layer toggle in `src/components/map/LayerManager.tsx`.
- **Task 4:** Add contract tests in `scripts/pbi054.stacRaster.test.ts`.

### PBI-055: Real-Time Urban Incident & Alert Rail
- **Task 1:** Create `src/services/intelligence/incidentIngestionService.ts` parsing CoCT RSS and municipal alerts.
- **Task 2:** Mount Server-Sent Events (SSE) route `GET /api/intelligence/events/stream`.
- **Task 3:** Create React component `src/components/intelligence/UrbanIncidentRail.tsx`.
- **Task 4:** Add regression tests in `scripts/pbi055.incidentRail.test.ts`.
