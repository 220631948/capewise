/**
 * ============================================================
 * FILE: src/config/cctOpenDataConfig.ts
 * PURPOSE:
 *   Endpoint URLs and configuration constants for City of Cape Town
 *   (CoCT) open data services (Property cadastre and Zoning layers).
 *   Decoupled from client code to eliminate turf/geo bundling in root contexts.
 *
 * RESPONSIBILITIES:
 *   - Export statutory service endpoints for CoCT FeatureServers
 *
 * ARCHITECTURE ROLE:
 *   Shared configuration imported by ConnectionHealthContext, cctOpenDataClient,
 *   and spatial service connectors.
 *
 * KEY ELEMENTS:
 *   - CCT_OPEN_DATA_CONFIG (object with parcelsEndpoint, zoningEndpoint, openDataPortalQueryUrl)
 *
 * DEPENDENCIES:
 *   - None (zero external dependencies)
 *
 * DATA FLOW:
 *   Input: None
 *   Output: Endpoint strings
 *
 * CHANGE NOTES:
 *   - 2026-09-16: Created to decouple ConnectionHealthContext from cctOpenDataClient.ts,
 *     preventing @turf/* from leaking into root App bundle and lowering landing TBT.
 *
 * AI AGENT NOTES:
 *   - Must remain zero-dependency. Do not import turf, maplibre, or react here.
 * ============================================================
 */

import { resolveCoctGisUrl } from './gisHostConfig';

export const CCT_OPEN_DATA_CONFIG = {
  parcelsEndpoint: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
  zoningEndpoint: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0',
  openDataPortalQueryUrl: 'https://opendata.arcgis.com/api/v3/datasets',
  // ODP_SPLIT_5/layer 6: Cape Town wards / suburb boundaries (118 wards), esriGeometryPolygon
  suburbWardsEndpoint: resolveCoctGisUrl('/agsext/rest/services/Theme_Based/ODP_SPLIT_5/FeatureServer/6'),
} as const;
