/**
 * ============================================================
 * FILE: src/sources/CctSources.ts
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
 * FILE: src/sources/CctSources.ts
 * PURPOSE:
 *   Source descriptors for the City of Cape Town's own cadastral and
 *   zoning layers. Declares two queryable (but not tile-renderable)
 *   sources - ERF boundary parcels and the DMS-base zoning layer -
 *   both flagged live/healthy with the CoCT as authoritative
 *   attribution.
 *
 * RESPONSIBILITIES:
 *   - Declare CctErfBoundariesSource and CctZoningSource as
 *     MapSourceContract constants
 *   - Mark both sources isQueryable true / isRenderable false with
 *     null MapLibre source config (queries go through the CoCT
 *     ArcGIS client in src/source_connectors, not tile layers)
 *
 * ARCHITECTURE ROLE:
 *   Part of the map data-source catalog aggregated by
 *   src/sources/index.ts (ALL_SOURCES) and surfaced in the sources UI
 *   and layer registry. Describes capability, not transport: actual
 *   CoCT queries are handled by cctOpenDataClient.ts.
 *
 * KEY ELEMENTS:
 *   - CctErfBoundariesSource: id 'erf_boundaries', category
 *     'cadastre', queryable-only cadastre descriptor
 *   - CctZoningSource: id 'zoning_dms', category 'zoning',
 *     queryable-only zoning descriptor
 *
 * DEPENDENCIES:
 *   - ../contracts/MapSourceContract (MapSourceContract type)
 *
 * DATA FLOW:
 *   Input:
 *     none (static catalog constants)
 *   Output:
 *     MapSourceContract descriptors consumed by the sources registry,
 *     SourcesPage / SourceDetailPage, and data-status UI
 *
 * CHANGE NOTES:
 *   - Both sources deliberately ship mapLibreSource null and
 *     mapLibreLayers [] because CoCT data is fetched on demand
 *   - Coverage is 'Cape Town Metro'; attribution is 'City of Cape Town'
 *
 * AI AGENT NOTES:
 *   - Do not add tile URLs here; if CoCT rendering is needed, prefer
 *     the ArcGIS query client (cctOpenDataClient) or a real tile
 *     endpoint in a renderable source
 * ============================================================
 */
import { MapSourceContract } from '../contracts/MapSourceContract';

export const CctErfBoundariesSource: MapSourceContract = {
  id: 'erf_boundaries',
  label: 'Cadastral (ERF) Boundaries',
  category: 'cadastre',
  status: 'live',
  health: 'healthy',
  
  mapLibreSource: null,
  mapLibreLayers: [],
  
  license: 'Authoritative',
  attribution: 'City of Cape Town',
  coverage: 'Cape Town Metro',
  
  isRenderable: false,
  isQueryable: true,
  
  userMessages: []
};

export const CctZoningSource: MapSourceContract = {
  id: 'zoning_dms',
  label: 'Zoning (DMS base)',
  category: 'zoning',
  status: 'live',
  health: 'healthy',

  mapLibreSource: null,
  mapLibreLayers: [],
  
  license: 'Authoritative',
  attribution: 'City of Cape Town',
  coverage: 'Cape Town Metro',
  
  isRenderable: false,
  isQueryable: true,
  
  userMessages: []
};
