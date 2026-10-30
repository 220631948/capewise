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
 *   - Returns null while the async map ref is attached but not yet ready.
 *
 * AI AGENT NOTES:
 *   - Ordering is [minLng, minLat, maxLng, maxLat].
 * ============================================================
 */
import type { MapRef } from 'react-map-gl/maplibre';

export function getViewportBBox(map: MapRef | null): [number, number, number, number] | null {
  if (!map) return null;
  try {
    const maplibreMap = map.getMap();
    if (!maplibreMap) return null;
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
