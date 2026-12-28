/**
 * ============================================================
 * FILE: src/sources/OdpAmenitySources.ts
 * PURPOSE:
 *   Source descriptors for live City of Cape Town amenity layers served
 *   from the public esapqa ArcGIS host. Declares eight queryable (but
 *   not tile-renderable) sources - public parking zones, railway lines,
 *   road centerlines, split zoning fragments, libraries, health care
 *   facilities, MyCiTi stops, and parks - all flagged live/healthy with
 *   CoCT as authoritative attribution.
 *
 * RESPONSIBILITIES:
 *   - Declare OdpParkingSource, OdpRailwaySource,
 *     OdpRoadCenterlineSource, OdpSplitZoningSource, OdpLibrariesSource,
 *     OdpHealthSource, OdpMyCitiStopsSource, and OdpParksSource as
 *     MapSourceContract constants
 *   - Mark all three sources isQueryable true / isRenderable false with
 *     null MapLibre source config (queries go through fetchArcGISLayer
 *     via /api/proxy with outSR=4326, not tile layers)
 *   - Export the verified FeatureServer layer-root URL constants so the
 *     query client and registry can stay in sync
 *
 * ARCHITECTURE ROLE:
 *   Part of the map data-source catalog aggregated by
 *   src/sources/index.ts (ALL_SOURCES) and surfaced in the sources UI
 *   and layer registry. Describes capability, not transport.
 *
 * KEY ELEMENTS:
 *   - OdpParkingSource: id 'odp_parking_pt1', category
 *     'open-contextual', queryable-only parking-zone descriptor
 *   - OdpRailwaySource: id 'odp_railway', category 'open-contextual',
 *     queryable-only railway descriptor
 *   - OdpRoadCenterlineSource: id 'odp_road_centerline', category
 *     'open-contextual', queryable-only road-centerline descriptor
 *   - OdpSplitZoningSource: id 'odp_split_zoning' (ODP_SPLIT_4/1,
 *     polygon 21k, paged bbox queries)
 *   - OdpLibrariesSource: id 'odp_libraries' (ODP_SPLIT_1/15, point 102)
 *   - OdpHealthSource: id 'odp_health' (ODP_SPLIT_2/13, point 159)
 *   - OdpMyCitiStopsSource: id 'odp_myciti_stops' (ODP_SPLIT_6/10, point)
 *   - OdpParksSource: id 'odp_parks' (ODP_SPLIT_2/3, polygon 5.8k,
 *     bbox + paged queries)
 *   - ODP_PARKING_FEATURE_URL, ODP_RAILWAY_FEATURE_URL,
 *     ODP_ROAD_CENTERLINE_FEATURE_URL, ODP_SPLIT_ZONING_FEATURE_URL,
 *     ODP_LIBRARIES_FEATURE_URL, ODP_HEALTH_FEATURE_URL,
 *     ODP_MYCITI_STOPS_FEATURE_URL, ODP_PARKS_FEATURE_URL endpoint constants
 *
 * DEPENDENCIES:
 *   - ../contracts/MapSourceContract (MapSourceContract type)
 *   - External: esapqa.capetown.gov.za (public ODP FeatureServers,
 *     no token required; proxied via /api/proxy allowlist)
 *
 * DATA FLOW:
 *   Input:
 *     none (static catalog constants)
 *   Output:
 *     MapSourceContract descriptors consumed by the sources registry,
 *     SourcesPage / SourceDetailPage, and data-status UI
 *
 * CHANGE NOTES:
 *   - 2026-09-04 ODP live-swap: new file; each candidate endpoint was
 *     verified with curl (HTTP 200 + features for
 *     resultRecordCount=1, outSR=4326) before wiring
 *   - 2026-09-04 phase-2 amenity overlays: added Split Zoning
 *     (ODP_SPLIT_4/1), Libraries (ODP_SPLIT_1/15), Health Care
 *     (ODP_SPLIT_2/13), MyCiTi Stops (ODP_SPLIT_6/10), and Parks
 *     (ODP_SPLIT_2/3); each verified live with curl
 *     resultRecordCount=1 + outSR=4326 ([lng,lat], CoCT extent, no
 *     Null-Island hit) before wiring; TCT Road Centerline (110k)
 *     excluded - needs vector tiles, too big for proxied GeoJSON
 *   - Urban Dev Zones (ODP_SPLIT_6/4) and Overlay Zones
 *     (ODP_SPLIT_12/3) also verified live but intentionally NOT wired:
 *     capped at 3 amenities per source-injection scope
 *   - All three sources ship mapLibreSource null and mapLibreLayers []
 *     because ODP data is fetched on demand via the ArcGIS query path
 *
 * AI AGENT NOTES:
 *   - Coordinates must strictly adhere to EPSG:4326 [lng, lat] format;
 *     request outSR=4326 on every query
 *   - Register new sources in src/sources/index.ts ALL_SOURCES or they
 *     will not surface in the sources UI or layer registry
 *   - Do not add token hacks; these public endpoints require no token
 * ============================================================
 */
import { MapSourceContract } from '../contracts/MapSourceContract';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../config/complianceFlags';

/**
 * Returns true only when CoCT commercial redistribution clearance has been
 * explicitly approved either at compile time or via server environment flag.
 */
export function isCoctCommercialClearanceApproved(): boolean {
  if (COCT_COMMERCIAL_CLEARANCE_APPROVED) return true;
  if (typeof process !== 'undefined' && process.env?.COCT_COMMERCIAL_CLEARANCE_APPROVED === 'true') {
    return true;
  }
  return false;
}

/**
 * Returns cleared CoCT ODP amenity FeatureServer URLs when commercial clearance
 * is approved, or an empty object when COCT_COMMERCIAL_CLEARANCE_APPROVED=false.
 */
export function getClearedOdpAmenityUrls(): Partial<{
  libraries: string;
  health: string;
  mycitiStops: string;
  parks: string;
  railway: string;
}> {
  if (!isCoctCommercialClearanceApproved()) {
    return {};
  }
  return {
    libraries: ODP_LIBRARIES_FEATURE_URL,
    health: ODP_HEALTH_FEATURE_URL,
    mycitiStops: ODP_MYCITI_STOPS_FEATURE_URL,
    parks: ODP_PARKS_FEATURE_URL,
    railway: ODP_RAILWAY_FEATURE_URL,
  };
}

// Verified-live public ODP FeatureServer layer roots (EPSG:4326).
export const ODP_PARKING_FEATURE_URL =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/6';
export const ODP_RAILWAY_FEATURE_URL =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_12/FeatureServer/5';
export const ODP_ROAD_CENTERLINE_FEATURE_URL =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/8';
// Phase-2 amenity overlays (all verified live 2026-09-04 with curl:
// query?where=1=1&resultRecordCount=1&outSR=4326 returns HTTP 200 + 1
// feature in EPSG:4326 [lng,lat] CoCT extent; TCT Road Centerline
// ODP_SPLIT_6/8 excluded - 110k features need vector tiles, not proxy).
export const ODP_SPLIT_ZONING_FEATURE_URL =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_4/FeatureServer/1';
export const ODP_LIBRARIES_FEATURE_URL =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer/15';
export const ODP_HEALTH_FEATURE_URL =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/13';
export const ODP_MYCITI_STOPS_FEATURE_URL =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/10';
export const ODP_PARKS_FEATURE_URL =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/3';

export const OdpParkingSource: MapSourceContract = {
  id: 'odp_parking_pt1',
  label: 'Public Parking Zones (PT1)',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',

  mapLibreSource: null,
  mapLibreLayers: [],

  license: 'Authoritative',
  attribution: 'City of Cape Town — Open Data Portal (live)',
  coverage: 'Cape Town Metro',

  isRenderable: false,
  isQueryable: true,

  userMessages: []
};

export const OdpRailwaySource: MapSourceContract = {
  id: 'odp_railway',
  label: 'Railway Network',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',

  mapLibreSource: null,
  mapLibreLayers: [],

  license: 'Authoritative',
  attribution: 'City of Cape Town — Open Data Portal (live)',
  coverage: 'Cape Town Metro',

  isRenderable: false,
  isQueryable: true,

  userMessages: []
};

export const OdpRoadCenterlineSource: MapSourceContract = {
  id: 'odp_road_centerline',
  label: 'Road Centerlines',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',

  mapLibreSource: null,
  mapLibreLayers: [],

  license: 'Authoritative',
  attribution: 'City of Cape Town — Open Data Portal (live)',
  coverage: 'Cape Town Metro',

  isRenderable: false,
  isQueryable: true,

  userMessages: []
};

export const OdpSplitZoningSource: MapSourceContract = {
  id: 'odp_split_zoning',
  label: 'Split Zoning Fragments (ODP)',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',

  mapLibreSource: null,
  mapLibreLayers: [],

  license: 'Authoritative',
  attribution: 'City of Cape Town — Open Data Portal (live)',
  coverage: 'Cape Town Metro',

  isRenderable: false,
  isQueryable: true,

  userMessages: []
};

export const OdpLibrariesSource: MapSourceContract = {
  id: 'odp_libraries',
  label: 'Libraries (ODP)',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',

  mapLibreSource: null,
  mapLibreLayers: [],

  license: 'Authoritative',
  attribution: 'City of Cape Town — Open Data Portal (live)',
  coverage: 'Cape Town Metro',

  isRenderable: false,
  isQueryable: true,

  userMessages: []
};

export const OdpHealthSource: MapSourceContract = {
  id: 'odp_health',
  label: 'Health Care Facilities (ODP)',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',

  mapLibreSource: null,
  mapLibreLayers: [],

  license: 'Authoritative',
  attribution: 'City of Cape Town — Open Data Portal (live)',
  coverage: 'Cape Town Metro',

  isRenderable: false,
  isQueryable: true,

  userMessages: []
};

export const OdpMyCitiStopsSource: MapSourceContract = {
  id: 'odp_myciti_stops',
  label: 'MyCiTi Bus Stops (ODP)',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',

  mapLibreSource: null,
  mapLibreLayers: [],

  license: 'Authoritative',
  attribution: 'City of Cape Town — Open Data Portal (live)',
  coverage: 'Cape Town Metro',

  isRenderable: false,
  isQueryable: true,

  userMessages: []
};

export const OdpParksSource: MapSourceContract = {
  id: 'odp_parks',
  label: 'Parks (ODP)',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',

  mapLibreSource: null,
  mapLibreLayers: [],

  license: 'Authoritative',
  attribution: 'City of Cape Town — Open Data Portal (live)',
  coverage: 'Cape Town Metro',

  isRenderable: false,
  isQueryable: true,

  userMessages: []
};
