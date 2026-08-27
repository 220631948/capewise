/**
 * ============================================================
 * FILE: src/sources/GoogleMapsSource.ts
 * PURPOSE:
 *   Source descriptors for the Google Maps Platform integration in the
 *   CapeWise catalog. Declares the platform source itself (live,
 *   renderable + queryable, no tile config - used for place/search
 *   services) and the live traffic overlay, which is a MapLibre raster
 *   source served from Google's mt0-mt3 map tile endpoints.
 *
 * RESPONSIBILITIES:
 *   - Declare GoogleMapsPlatformSource as a MapSourceContract marker
 *     for Google Maps Platform capabilities
 *   - Declare GoogleTrafficSource with four raster tile endpoints
 *     (mt0..mt3.google.com/vt?lyrs=traffic) and a semi-transparent
 *     raster layer
 *
 * ARCHITECTURE ROLE:
 *   Part of the map data-source catalog aggregated by
 *   src/sources/index.ts (ALL_SOURCES) and consumed by the sources UI
 *   and layer registry. The platform source is a capability flag; the
 *   traffic source feeds real MapLibre raster tiles.
 *
 * KEY ELEMENTS:
 *   - GoogleMapsPlatformSource: id 'google-maps-platform', category
 *     'open-contextual', status 'live', isRenderable/isQueryable true,
 *     no mapLibreSource
 *   - GoogleTrafficSource: id 'google-traffic', raster tiles on
 *     mt0-mt3.google.com, layer 'google-traffic-layer' with
 *     'raster-opacity' 0.85
 *
 * DEPENDENCIES:
 *   - ../contracts/MapSourceContract (MapSourceContract type)
 *   - External: Google Maps tile endpoints (Commercial license)
 *
 * DATA FLOW:
 *   Input:
 *     none (static catalog constants)
 *   Output:
 *     Raster tile source/layer for traffic and a platform capability
 *     descriptor, consumed by the map layer engine and sources UI
 *
 * CHANGE NOTES:
 *   - Traffic layer is intentionally semi-transparent (0.85) so it
 *     overlays the basemap without hiding it
 *   - Platform source has null mapLibreSource: place/search features
 *     are rendered by dedicated Google components, not tile layers
 *
 * AI AGENT NOTES:
 *   - Keep the four mt0-mt3 tile URLs together; Google tile hosts are
 *     load-balanced, so the set must not be reduced to one host
 *   - Coverage string for traffic is 'Global / City of Cape Town'
 * ============================================================
 */
import { MapSourceContract } from '../contracts/MapSourceContract';

export const GoogleMapsPlatformSource: MapSourceContract = {
  id: 'google-maps-platform',
  label: 'Google Maps Platform',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',
  
  mapLibreSource: null,
  mapLibreLayers: [],
  
  license: 'Commercial',
  attribution: 'Google',
  coverage: 'Global',
  
  isRenderable: true,
  isQueryable: true,
  
  userMessages: []
};

export const GoogleTrafficSource: MapSourceContract = {
  id: 'google-traffic',
  label: 'Google Maps Live Traffic',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',
  
  mapLibreSource: {
    type: 'raster',
    tiles: [
      'https://mt0.google.com/vt?lyrs=traffic&x={x}&y={y}&z={z}',
      'https://mt1.google.com/vt?lyrs=traffic&x={x}&y={y}&z={z}',
      'https://mt2.google.com/vt?lyrs=traffic&x={x}&y={y}&z={z}',
      'https://mt3.google.com/vt?lyrs=traffic&x={x}&y={y}&z={z}'
    ],
    tileSize: 256,
    attribution: '© Google Traffic'
  },
  mapLibreLayers: [
    {
      id: 'google-traffic-layer',
      type: 'raster',
      source: 'google-traffic',
      paint: {
        'raster-opacity': 0.85
      }
    }
  ],
  
  license: 'Commercial',
  attribution: '© Google Traffic',
  coverage: 'Global / City of Cape Town',
  
  isRenderable: true,
  isQueryable: false,
  
  userMessages: []
};

