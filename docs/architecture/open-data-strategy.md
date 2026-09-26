<!--
 * ============================================================
 * FILE: docs/architecture/open-data-strategy.md
 * PURPOSE:
 *   Defines the open geospatial data harvesting, caching, and serving
 *   strategy for CapeWise, adhering to OGC standards, STAC catalogs,
 *   PMTiles serverless delivery, and OpenStreetMap integration.
 *
 * RESPONSIBILITIES:
 *   - Detail harvesting of City of Cape Town Open Data Portal feeds
 *   - Document OpenStreetMap Overpass QL and Nominatim workflows
 *   - Specify PMTiles static cadastre archive pipeline for Azure Blob Storage
 *   - Detail OGC API standards and GeoParquet lakehouse architecture
 *
 * ARCHITECTURE ROLE:
 *   Open geospatial standards and data ingestion blueprint.
 *
 * KEY ELEMENTS:
 *   - Curated catalog of 16 CoCT statutory datasets
 *   - Static PMTiles for ~700k parcels (Decision D18)
 *   - Overpass API query engine with retry mirrors
 *
 * DEPENDENCIES:
 *   - src/services/openDataCatalogService.ts, src/agent-core/tools/osmQuery.ts
 *
 * DATA FLOW:
 *   Input: Public REST, GeoJSON, and WFS feeds
 *   Output: Cached GeoJSON, PMTiles vector archives, Overpass elements
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Integrated PMTiles hybrid tiling strategy (D18).
 *
 * AI AGENT NOTES:
 *   - Always preserve upstream attribution (e.g. ODbL for OSM).
 * ============================================================
 -->

# CapeWise Open Geospatial Data Strategy

## 1. Core Open Data Principles
- **Standards-First**: Prioritize open spatial standards (GeoJSON, PMTiles, STAC, OGC APIs) over proprietary binary formats.
- **Upstream Liveness**: Query official municipal feeds directly via secure proxies, caching static layers to minimize bandwidth.
- **Strict Attribution**: Ensure all rendered layers display appropriate copyright and license notices (e.g. "© City of Cape Town Open Data", "© OpenStreetMap contributors (ODbL)").

## 2. Municipal Cadastral Ingestion
- **City of Cape Town ODP (ArcGIS REST)**: Land Parcels (~680k), Statutory Zoning (~45k), Municipal Valuation Roll (~680k), C3 Service Requests (~320k), Suburb Water Billing (~750 suburbs).
- **Western Cape Government GIS**: Provincial agricultural cadastre (~1.2m features) and conservation corridors.

## 3. Hybrid Vector Tiling Strategy (Decision D18)
- **Static Master Cadastre**: Pre-compiled into immutable `.pmtiles` archives and hosted on Azure Blob Storage (`capewisefddev/app-uploads/tiles/`). MapLibre GL streams vector tiles via HTTP Range Requests with zero server CPU/RAM consumption.
- **Dynamic Session Layers**: Agent-generated buffer polygons, MCDA heatmaps, and spatial intersections are sliced on-the-fly via Express `geojson-vt` at `/api/tiles/*`.

## 4. OpenStreetMap Integration (Overpass & Nominatim)
- **`osm_query`**: Pure TypeScript Overpass QL client targeting `overpass-api.de` with automatic fallback to `overpass.kumi.systems`.
- **`osm_geocoder`**: Forward and reverse geocoding via Nominatim with strict identifying User-Agent headers.
