/**
 * ============================================================
 * FILE: src/utils/getViewportBBox.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's utils layer, contributing to overall system architecture.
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
 * FILE: src/utils/getViewportBBox.ts
 * PURPOSE:
 *   Returns the current MapLibre viewport bounds as a
 *   [minLng, minLat, maxLng, maxLat] bounding box for spatial filtering.
 *
 * RESPONSIBILITIES:
 *   - Extract current bounds from a react-map-gl/maplibre MapRef
 *   - Return a W/S/E/N tuple, or null when the map is unavailable
 *
 * ARCHITECTURE ROLE:
 *   Small adapter bridging the map ref API to the bbox convention consumed by
 *   spatial filters and viewport-clipping utilities.
 *
 * KEY ELEMENTS:
 *   - getViewportBBox()
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (MapRef)
 *
 * DATA FLOW:
 *   Input:
 *     map: MapRef | null
 *   Output:
 *     [west, south, east, north] tuple or null
 *
 * CHANGE NOTES:
 *   - Wrapped in try/catch; returns null on any bounds failure.
 *
 * AI AGENT NOTES:
 *   - Ordering is [minLng, minLat, maxLng, maxLat].
 * ============================================================
 */
import { MapRef } from 'react-map-gl/maplibre';

export function getViewportBBox(map: MapRef | null): [number, number, number, number] | null {
  if (!map) return null;
  const maplibreMap = map.getMap();
  
  try {
    const bounds = maplibreMap.getBounds();
    return [
      bounds.getWest(),
      bounds.getSouth(),
      bounds.getEast(),
      bounds.getNorth()
    ];
  } catch (e) {
    return null;
  }
}
