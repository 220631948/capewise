/**
 * ============================================================
 * FILE: src/sources/RiskSources.ts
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
 * FILE: src/sources/RiskSources.ts
 * PURPOSE:
 *   Source descriptors for analytical risk overlays in the CapeWise
 *   catalog. Defines the composite flood hazard layer and the zoning &
 *   planning compliance overlay. Both are currently declared
 *   failed/offline with empty GeoJSON sources - real data would come
 *   from a WFS/FeatureServer - and ship informational user messages
 *   explaining they are indicative/precautionary.
 *
 * RESPONSIBILITIES:
 *   - Declare FloodRiskSource: empty GeoJSON source plus a fill layer
 *     (sky-blue #0ea5e9 at 0.3) and a dashed outline line layer
 *   - Declare ComplianceRiskSource: empty GeoJSON source plus a
 *     rose fill layer (#f43f5e at 0.2)
 *   - Declare status/health/capabilities and user messaging for the
 *     sources UI
 *
 * ARCHITECTURE ROLE:
 *   Part of the map data-source catalog aggregated by
 *   src/sources/index.ts (ALL_SOURCES). These analytical-imagery
 *   overlays are non-renderable/non-queryable today pending a real
 *   WFS/FeatureServer implementation.
 *
 * KEY ELEMENTS:
 *   - FloodRiskSource: id 'flood-risk', layers 'flood-risk-fill' and
 *     'flood-risk-line' (dasharray [2,2])
 *   - ComplianceRiskSource: id 'compliance-risk', layer
 *     'compliance-risk-fill'
 *
 * DEPENDENCIES:
 *   - ../contracts/MapSourceContract (MapSourceContract type)
 *   - Future: CoCT / WCG WFS or FeatureServer for real geometries
 *
 * DATA FLOW:
 *   Input:
 *     none (static catalog constants; empty GeoJSON feature sets)
 *   Output:
 *     GeoJSON source + style descriptors consumed by the layer engine
 *     once live geometry is injected
 *
 * CHANGE NOTES:
 *   - Both sources are deliberately status 'failed' / health 'offline';
 *     do not mark live until a real data feed exists
 *   - Flood hazard ships an info message: "Indicative mapping of flood
 *     hazard/precautionary zones."
 *
 * AI AGENT NOTES:
 *   - Keep the empty 'FeatureCollection' shape; code may assume
 *     sources are mutable
 *   - Attribution is 'City of Cape Town / WCG' (flood) and
 *     'City of Cape Town' (compliance), CC-BY-4.0
 * ============================================================
 */
import { MapSourceContract } from '../contracts/MapSourceContract';

export const FloodRiskSource: MapSourceContract = {
  id: 'flood-risk',
  label: 'Composite Flood Hazard Areas',
  category: 'analytical-imagery',
  status: 'failed',
  health: 'offline',
  isRenderable: false,
  isQueryable: false,
  license: 'CC-BY-4.0',
  attribution: 'City of Cape Town / WCG',
  coverage: 'Western Cape',
  userMessages: [
    { type: 'info', text: 'Indicative mapping of flood hazard/precautionary zones.' }
  ],
  mapLibreSource: {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] } // Real implementation would connect to WFS/FeatureServer
  },
  mapLibreLayers: [
    {
      id: 'flood-risk-fill',
      type: 'fill',
      source: 'flood-risk',
      paint: {
        'fill-color': '#0ea5e9',
        'fill-opacity': 0.3
      }
    },
    {
      id: 'flood-risk-line',
      type: 'line',
      source: 'flood-risk',
      paint: {
        'line-color': '#0369a1',
        'line-width': 1,
        'line-dasharray': [2, 2]
      }
    }
  ]
};

export const ComplianceRiskSource: MapSourceContract = {
  id: 'compliance-risk',
  label: 'Zoning & Planning Overlays',
  category: 'analytical-imagery',
  status: 'failed',
  health: 'offline',
  isRenderable: false,
  isQueryable: false,
  license: 'CC-BY-4.0',
  attribution: 'City of Cape Town',
  coverage: 'Western Cape',
  userMessages: [
    { type: 'info', text: 'Precautionary and non-compliance risk indicators.' }
  ],
  mapLibreSource: {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] }
  },
  mapLibreLayers: [
    {
      id: 'compliance-risk-fill',
      type: 'fill',
      source: 'compliance-risk',
      paint: {
        'fill-color': '#f43f5e',
        'fill-opacity': 0.2
      }
    }
  ]
};
