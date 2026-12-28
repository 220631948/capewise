/**
 * ============================================================
 * FILE: src/sources/WcgpSources.ts
 * PURPOSE:
 *   Source descriptors for Western Cape Government (WCG) spatial data
 *   in the CapeWise catalog. Declares three live sources: the Western
 *   Cape cadastre served as vector PBF tiles (source-layer 'Western
 *   Cape Cadastre'), provincial zoning raster exports from the DEADP
 *   Spatial Development Frameworks MapServer, and administrative
 *   boundary raster exports from the AfriGIS admin boundaries service.
 *
 * RESPONSIBILITIES:
 *   - Declare WcgpCadastreSource: MapLibre 'vector' source (minzoom
 *     12, maxzoom 20) with transparent fill + rose outline line
 *   - Declare WcgProvincialCadastreSource: Western Cape Provincial Cadastre & Farms vector source
 *   - Declare WcgpZoningSource: MapLibre 'raster' source via WCG
 *     MapServer export (EPSG:3857 bbox) with 0.6 opacity layer
 *   - Declare WcgpAdminBoundariesSource: raster admin-boundary tiles
 *     with full-opacity layer
 *   - Declare WCG license/attribution/coverage metadata and info
 *     messages for the sources UI
 *
 * ARCHITECTURE ROLE:
 *   Core rendering source set in src/sources/index.ts (ALL_SOURCES).
 *   These are the main live vector/raster tile layers the map engine
 *   mounts for cadastral, zoning, and administrative context overlays.
 *
 * KEY ELEMENTS:
 *   - WcgpCadastreSource: id 'wcgp-cadastre-vector', source-layer 'properties'
 *   - WcgProvincialCadastreSource: id 'wcg-provincial-cadastre', source-layer 'wcg-provincial-cadastre'
 *   - WcgpZoningSource: id 'wcgp-zoning-raster', layer
 *     'wcgp-zoning-raster-layer' (opacity 0.6)
 *   - WcgpAdminBoundariesSource: id 'wcgp-admin-boundaries', layer
 *     'wcgp-admin-boundaries-raster' (opacity 1.0)
 *
 * DEPENDENCIES:
 *   - ../contracts/MapSourceContract (MapSourceContract type)
 *   - External: maptiles.westerncape.gov.za (PBF cadastre),
 *     gis.westerncape.gov.za MapServer export (zoning + admin)
 *
 * DATA FLOW:
 *   Input:
 *     none (static catalog constants)
 *   Output:
 *     MapLibre vector/raster sources and layers consumed by the map
 *     engine and layer registry; tiles fetched from WCG servers
 *
 * CHANGE NOTES:
 *   - Defunct DEADP and AfriGIS raster endpoints on gis.westerncape.gov.za/server/
 *     were redirected to live ArcGIS Enterprise 11.2 instance at /server2/rest/services.
 *   - 2026-09-09: Restored WcgpAdminBoundariesSource to live using verified WCG AfriGIS_MainAdminBoundaries MapServer on /server2/ (layers 13 local munics + 17 district councils).
 *   - Canonical zoning data is served via City of Cape Town ArcGIS vector FeatureServer.
 *   - Cadastre fill is transparent with a visible outline so the
 *     basemap stays readable
 *
 * AI AGENT NOTES:
 *   - Keep the cadastre fill layer before its line layer for correct
 *     MapLibre stacking
 *   - Attribution strings name the Western Cape Departments; license
 *     is 'Western Cape Open Data License'
 * ============================================================
 */
import { MapSourceContract } from '../contracts/MapSourceContract';
import { resolveApiUrl } from '../utils/apiConfig';

export const WcgpCadastreSource: MapSourceContract = {
  id: 'wcgp-cadastre-vector',
  label: 'Western Cape Cadastre',
  category: 'cadastre',
  status: 'live',
  health: 'healthy',
  
  mapLibreSource: {
    type: 'vector',
    tiles: [
      resolveApiUrl('/api/tiles/properties/{z}/{x}/{y}.pbf')
    ],
    minzoom: 10,
    maxzoom: 20
  },
  
  mapLibreLayers: [
    {
      id: 'wcgp-cadastre-fill',
      type: 'fill',
      source: 'wcgp-cadastre-vector',
      'source-layer': 'properties',
      paint: {
        'fill-color': 'rgba(14, 152, 217, 0.05)',
        'fill-outline-color': 'rgba(14, 152, 217, 0.4)'
      }
    },
    {
      id: 'wcgp-cadastre-line',
      type: 'line',
      source: 'wcgp-cadastre-vector',
      'source-layer': 'properties',
      paint: {
        'line-color': '#0e98d9', // primary-500 ocean blue
        'line-width': 1.5
      }
    }
  ],
  
  license: 'Western Cape Open Data License',
  attribution: 'Western Cape Department of Agriculture',
  coverage: 'Western Cape Province',
  
  isRenderable: true,
  isQueryable: true,
  
  userMessages: [
    {
      type: 'info',
      text: 'Province-wide cadastral boundaries.'
    }
  ]
};

export const WcgProvincialCadastreSource: MapSourceContract = {
  id: 'wcg-provincial-cadastre',
  label: 'Western Cape Provincial Cadastre & Farms',
  category: 'cadastre',
  status: 'live',
  health: 'healthy',
  
  mapLibreSource: {
    type: 'vector',
    tiles: [
      resolveApiUrl('/api/tiles/wcg-provincial-cadastre/{z}/{x}/{y}.pbf')
    ],
    minzoom: 10,
    maxzoom: 22
  },
  
  mapLibreLayers: [
    {
      id: 'wcg-provincial-cadastre-fill',
      type: 'fill',
      source: 'wcg-provincial-cadastre',
      'source-layer': 'wcg-provincial-cadastre',
      paint: {
        'fill-color': 'rgba(217, 119, 6, 0.08)',
        'fill-outline-color': 'rgba(217, 119, 6, 0.5)'
      }
    },
    {
      id: 'wcg-provincial-cadastre-line',
      type: 'line',
      source: 'wcg-provincial-cadastre',
      'source-layer': 'wcg-provincial-cadastre',
      paint: {
        'line-color': '#d97706',
        'line-width': 1.5
      }
    }
  ],
  
  license: 'Western Cape Open Data License',
  attribution: 'Western Cape Government — Department of Agriculture',
  coverage: 'Western Cape Province',
  
  isRenderable: true,
  isQueryable: true,
  
  userMessages: [
    {
      type: 'info',
      text: 'Western Cape provincial farm portions, agricultural holdings, and rural cadastre (1.2M features).'
    }
  ]
};

export const WcgpZoningSource: MapSourceContract = {
  id: 'wcgp-zoning-raster',
  label: 'Western Cape Zoning (Raster - Offline DEADP)',
  category: 'zoning',
  status: 'offline',
  health: 'offline',
  
  mapLibreSource: {
    type: 'raster',
    tiles: [
      'https://gis.westerncape.gov.za/server2/rest/services/DEADP/WC_Provincial_Spatial_Development_Frameworks/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&layers=show:0&size=256,256&format=png32&transparent=true&f=image'
    ],
    tileSize: 256
  },
  
  mapLibreLayers: [
    {
      id: 'wcgp-zoning-raster-layer',
      type: 'raster',
      source: 'wcgp-zoning-raster',
      paint: {
        'raster-opacity': 0.6
      }
    }
  ],
  
  license: 'Western Cape Open Data License',
  attribution: 'Western Cape Department of Environmental Affairs and Development Planning',
  coverage: 'Western Cape Province',
  
  isRenderable: false,
  isQueryable: false,
  
  userMessages: [
    {
      type: 'warning',
      text: 'Province-wide raster zoning endpoint is currently offline. Active vector zoning is provided via City of Cape Town.'
    }
  ]
};



export const WcgpAdminBoundariesSource: MapSourceContract = {
  id: 'wcgp-admin-boundaries',
  label: 'Western Cape Administrative Boundaries (Live WCG)',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',
  mapLibreSource: {
    type: 'raster',
    tiles: [
      'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/AfriGIS_MainAdminBoundaries/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&layers=show:13,17&size=256,256&format=png32&transparent=true&f=image'
    ],
    tileSize: 256,
    attribution: 'Western Cape Government'
  },
  mapLibreLayers: [
    {
      id: 'wcgp-admin-boundaries-raster',
      type: 'raster',
      source: 'wcgp-admin-boundaries',
      layout: {
        visibility: 'visible'
      },
      paint: {
        'raster-opacity': 0.85
      }
    }
  ],
  license: 'Proprietary (AfriGIS via Western Cape Government) - commercial use unverified',
  attribution: 'Western Cape Government — AfriGIS',
  coverage: 'Western Cape Province',
  isRenderable: true,
  isQueryable: true,
  userMessages: [
    {
      type: 'info',
      text: 'Verified Western Cape provincial district councils and local municipalities.'
    }
  ]
};


