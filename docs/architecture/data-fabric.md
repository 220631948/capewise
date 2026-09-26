<!--
 * ============================================================
 * FILE: docs/architecture/data-fabric.md
 * PURPOSE:
 *   Specifies the logical spatial data fabric architecture for CapeWise.
 *   Covers discovery, ingestion, normalization, spatial storage,
 *   and multi-tenant persistence layers.
 *
 * RESPONSIBILITIES:
 *   - Detail the 11 logical data layers from source to user
 *   - Document data stores: PostGIS, BigQuery, Firestore, Azure Blob Storage
 *   - Specify PMTiles static cadastre pipeline vs dynamic geojson-vt
 *   - Enforce EPSG:4326 interchange and Null-Island rejection
 *
 * ARCHITECTURE ROLE:
 *   Data engineering blueprint for geospatial ingestion and cataloging.
 *
 * KEY ELEMENTS:
 *   - 11-stage data flow (Source -> User)
 *   - PostGIS operational store + BigQuery analytical warehouse
 *   - Azure Blob Storage PMTiles hosting
 *   - Firestore tenancy and Analysis Object collection
 *
 * DEPENDENCIES:
 *   - src/db/schema.ts, src/db/postgres-planning-schema.sql, server.ts
 *
 * DATA FLOW:
 *   Input: Municipal shapefiles, ArcGIS REST, OSM Overpass, STAC COGs
 *   Output: Normalized GeoJSON, vector tiles (PBF/PMTiles), analysis tables
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Added PMTiles static archive specification under D18.
 *
 * AI AGENT NOTES:
 *   - Never perform raw Firestore writes outside safeFirestore.ts.
 * ============================================================
 -->

# CapeWise Spatial Data Fabric Architecture

## 1. The 11 Logical Layers
1. **Source Layer**: CoCT Open Data Portal, Western Cape Government GIS, OpenStreetMap, STAC Catalogs, BigQuery.
2. **Discovery Layer**: `GeospatialProviderRegistry`, `openDataCatalogService`, STAC Search API.
3. **Ingestion Layer**: `cctOpenDataClient`, `osmQuery`, `StacSentinelProvider`.
4. **Normalization Layer**: Transform geometries to EPSG:4326 `[lng, lat]`, strip PII, reject Null-Island `[0,0]`.
5. **Catalog Layer**: Curated layer catalog in `overlayRegistryStore` and Firestore `layer_catalog`.
6. **Spatial Storage**:
   - Master Cadastre (~700k parcels): Static PMTiles on Azure Blob Storage (`capewisefddev`).
   - Operational Topology: PostGIS tables (`gis_parcels`, `gis_zoning`).
   - Tenancy & Metadata: Cloud Firestore collections (`users`, `tenants`, `projects`, `analysis_objects`).
   - Macro Analytics: Google BigQuery datasets.
7. **Spatial Analytics**: Local Turf.js, PostGIS spatial SQL, CARTO Cloud workflows.
8. **Agent Tools**: Standardized `CapeWiseTool` implementations in `src/agent-core/tools/`.
9. **Evidence & Provenance**: EvidenceItem synthesis, bi-temporal timestamping, SHA-256 cryptographic sealing.
10. **WebGIS Layer**: MapLibre GL JS vector/raster canvas with Deck.gl analytical overlays.
11. **User Surface**: Responsive dashboard, ThemeToggle, Unified Intelligence Rail.
