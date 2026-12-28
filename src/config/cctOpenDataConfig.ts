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
 *   - COCT_GIS_PRIMARY_HOST, COCT_GIS_FALLBACK_HOST, COCT_GIS_PRIMARY_ORIGIN, COCT_GIS_AGSEXT_BASE
 *   - CCT_OPEN_DATA_CONFIG (object with parcelsEndpoint, zoningEndpoint, openDataPortalQueryUrl, suburbWardsEndpoint)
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
 *   - 2026-12-28: Centralized CoCT primary host (citymaps.capetown.gov.za) and
 *     failover host (esapqa.capetown.gov.za) constants; switched suburbWardsEndpoint
 *     from esapqa to citymaps.
 *
 * AI AGENT NOTES:
 *   - Must remain zero-dependency. Do not import turf, maplibre, or react here.
 * ============================================================
 */

export const COCT_GIS_PRIMARY_HOST = 'citymaps.capetown.gov.za' as const;
export const COCT_GIS_FALLBACK_HOST = 'esapqa.capetown.gov.za' as const;
export const COCT_GIS_PRIMARY_ORIGIN = `https://${COCT_GIS_PRIMARY_HOST}` as const;
export const COCT_GIS_AGSEXT_BASE = `${COCT_GIS_PRIMARY_ORIGIN}/agsext/rest/services` as const;

export const CCT_OPEN_DATA_CONFIG = {
  parcelsEndpoint: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
  zoningEndpoint: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0',
  openDataPortalQueryUrl: 'https://opendata.arcgis.com/api/v3/datasets',
  // ODP_SPLIT_5/layer 6: Cape Town wards / suburb boundaries (118 wards), esriGeometryPolygon
  suburbWardsEndpoint: `${COCT_GIS_AGSEXT_BASE}/Theme_Based/ODP_SPLIT_5/FeatureServer/6`,
} as const;
