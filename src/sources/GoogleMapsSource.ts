/**
 * ============================================================
 * FILE: src/sources/GoogleMapsSource.ts
 * PURPOSE:
 *   Source descriptor for the Google Maps Platform integration in the
 *   CapeWise catalog (Solar API capability descriptor). GoogleTrafficSource
 *   was retired to comply with Google Maps Platform Terms of Service
 *   prohibiting pairing Google Maps Content with non-Google MapLibre basemaps.
 *
 * RESPONSIBILITIES:
 *   - Declare GoogleMapsPlatformSource as a non-tile capability descriptor
 *
 * ARCHITECTURE ROLE:
 *   Part of the map data-source catalog aggregated by
 *   src/sources/index.ts (ALL_SOURCES) and consumed by the sources UI.
 *
 * KEY ELEMENTS:
 *   - GoogleMapsPlatformSource: id 'google-maps-platform', no mapLibreSource
 *
 * DEPENDENCIES:
 *   - ../contracts/MapSourceContract (MapSourceContract type)
 *
 * DATA FLOW:
 *   Input:
 *     none (static catalog constant)
 *   Output:
 *     Non-tile capability descriptor consumed by the sources catalog UI
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Retired and removed GoogleTrafficSource raster tile overlay
 *     (DATA-029) from MapLibre basemaps for Terms of Service compliance.
 *
 * AI AGENT NOTES:
 *   - Do not reintroduce Google raster/vector tile overlays on MapLibre basemaps.
 * ============================================================
 */
import { MapSourceContract } from '../contracts/MapSourceContract';

export const GoogleMapsPlatformSource: MapSourceContract = {
  id: 'google-maps-platform',
  label: 'Google Maps Platform (Solar)',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',

  mapLibreSource: null,
  mapLibreLayers: [],

  license: 'Commercial',
  attribution: 'Google',
  coverage: 'Global',

  isRenderable: false,
  isQueryable: true,

  userMessages: [],
};
