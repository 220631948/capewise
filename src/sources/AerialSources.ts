/**
 * ============================================================
 * FILE: src/sources/AerialSources.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's sources layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/sources/AerialSources.ts
 * PURPOSE:
 *   Catalog of aerial / satellite imagery basemap source descriptors
 *   for the CapeWise map engine. Declares OpenAerialMap (community
 *   mosaic index, failed/offline and non-renderable) and NASA GIBS
 *   (BlueMarble shaded relief with bathymetry, live/healthy). Each
 *   descriptor carries the MapLibre raster source config, layer
 *   styling, and license/attribution/coverage metadata.
 *
 * RESPONSIBILITIES:
 *   - Declare OpenAerialMapSource and NasaGibsSource as typed
 *     AerialImageryContract constants
 *   - Provide ready-to-mount MapLibre raster sources + raster layers
 *   - Declare capabilities (isRenderable / isQueryable), health, and
 *     user messaging for the sources UI
 *
 * ARCHITECTURE ROLE:
 *   Source-catalog layer of the map data-source registry. Descriptors
 *   are consumed by the sources UI (SourcesPage, SourceDetailPage,
 *   AddBookmarkDialog, DataStatusBanner) and map layer builders. Note:
 *   src/sources/index.ts does NOT currently import this module, so
 *   these imagery sources are not yet in the ALL_SOURCES aggregation.
 *
 * KEY ELEMENTS:
 *   - OpenAerialMapSource: id 'openaerialmap', layer
 *     'openaerialmap-layer', tiles tiles.openaerialmap.org, status
 *     'failed' / health 'offline', isRenderable false
 *   - NasaGibsSource: id 'nasa-gibs', layer 'nasa-gibs-layer', tiles
 *     gibs.earthdata.nasa.gov WMTS (2022-04-01, GoogleMapsCompatible
 *     Level8), status 'live', health 'healthy', isRenderable true
 *
 * DEPENDENCIES:
 *   - ../contracts/SourceExtensions (AerialImageryContract)
 *
 * DATA FLOW:
 *   Input:
 *     none (static catalog constants)
 *   Output:
 *     MapLibre raster sources/layers + source metadata consumed by the
 *     layer registry, sources pages, and map viewer
 *
 * CHANGE NOTES:
 *   - OpenAerialMap is intentionally non-renderable/offline with a
 *     generic {z}/{x}/{y}.png tile URL; re-enable only with a live mosaic
 *   - NASA GIBS tile path is pinned to date 2022-04-01
 *
 * AI AGENT NOTES:
 *   - Keep descriptors serializable and typed against
 *     AerialImageryContract; do not inline raw tile URLs elsewhere
 *   - To surface imagery in the UI, add these to index.ts ALL_SOURCES
 * ============================================================
 */
import { AerialImageryContract } from '../contracts/SourceExtensions';

export const OpenAerialMapSource: AerialImageryContract = {
  id: 'openaerialmap',
  label: 'OpenAerialMap Community Index',
  category: 'open-contextual',
  status: 'failed',
  health: 'offline',
  
  mapLibreSource: {
    type: 'raster',
    tiles: [
      'https://tiles.openaerialmap.org/mosaic/{z}/{x}/{y}.png'
    ],
    tileSize: 256,
    attribution: '© OpenAerialMap contributors'
  },
  mapLibreLayers: [
    {
      id: 'openaerialmap-layer',
      type: 'raster',
      source: 'openaerialmap',
      paint: {
        'raster-opacity': 1
      }
    }
  ],
  
  license: 'CC-BY 4.0',
  attribution: '© OpenAerialMap contributors',
  coverage: 'Global (Patchy)',
  
  isRenderable: false,
  isQueryable: false,
  
  userMessages: []
};

export const NasaGibsSource: AerialImageryContract = {
  id: 'nasa-gibs',
  label: 'NASA GIBS Satellite Imagery',
  category: 'analytical-imagery',
  status: 'live',
  health: 'healthy',
  
  mapLibreSource: {
    type: 'raster',
    tiles: [
      'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/2022-04-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg'
    ],
    tileSize: 256,
    attribution: '© NASA Global Imagery Browse Services (GIBS)'
  },
  mapLibreLayers: [
    {
      id: 'nasa-gibs-layer',
      type: 'raster',
      source: 'nasa-gibs',
      paint: {
        'raster-opacity': 1
      }
    }
  ],
  
  license: 'Public Domain',
  attribution: 'NASA GIBS',
  coverage: 'Global',
  
  isRenderable: true,
  isQueryable: false,
  
  userMessages: []
};
