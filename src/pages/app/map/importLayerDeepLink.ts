/**
 * ============================================================
 * FILE: src/pages/app/map/importLayerDeepLink.ts
 * PURPOSE:
 *   Pure URL-handoff, active-layer preservation, and EPSG:4326 bounds
 *   computation helpers for the `/app/import` -> `/app/map?importLayer=...`
 *   bulk CSV parcel workflow.
 *
 * RESPONSIBILITIES:
 *   - Build URL-encoded `/app/map?importLayer=<id>` links from `resultLayerId`
 *   - Parse and normalize the `importLayer` query parameter
 *   - Preserve `imported_geojson` in `activeLayers` when `importLayer` is set
 *     while leaving cold-start defaults untouched when absent
 *   - Compute validated `[[minLng, minLat], [maxLng, maxLat]]` bounds via
 *     `@turf/bbox`, rejecting non-finite coordinates and Null Island `[0, 0]`
 *
 * ARCHITECTURE ROLE:
 *   Zero-DOM, zero-React pure module shared by `ImportPage.tsx` and
 *   `MapPage.tsx`, directly unit-testable under `tsx --test`.
 *
 * KEY ELEMENTS:
 *   - IMPORT_LAYER_QUERY_PARAM, IMPORTED_GEOJSON_LAYER_ID
 *   - buildImportLayerMapHref()
 *   - parseImportLayerParam()
 *   - mergeImportLayerIntoActiveLayers()
 *   - computeImportedLayerFitBounds()
 *
 * DEPENDENCIES:
 *   - @turf/bbox
 *   - @/types/domain (isNullIsland, isValidLngLat)
 *
 * DATA FLOW:
 *   Input: resultLayerId, URLSearchParams, activeLayers[], imported layer GeoJSON
 *   Output: encoded map href, parsed layer ID, merged activeLayers[], MapLibre fitBounds tuple
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial implementation for bulk CSV import View on Map handoff.
 *
 * AI AGENT NOTES:
 *   - Coordinates are EPSG:4326 [longitude, latitude].
 *   - Never import `@turf/turf` barrel; use modular `@turf/bbox` only.
 *   - Reject non-finite coordinates and Null Island `[0, 0]` before fitBounds.
 * ============================================================
 */

import turfBbox from '@turf/bbox';
import { isNullIsland, isValidLngLat } from '@/types/domain';

export const IMPORT_LAYER_QUERY_PARAM = 'importLayer';
export const IMPORTED_GEOJSON_LAYER_ID = 'imported_geojson';

export interface ImportedLayerBoundsInput {
  id?: string;
  geojson?: any;
  features?: any[];
}

export type MapLngLatBoundsTuple = [[number, number], [number, number]];

/**
 * Builds the `/app/map` deep-link href for a persisted imported layer ID.
 */
export function buildImportLayerMapHref(resultLayerId: string): string {
  return `/app/map?${IMPORT_LAYER_QUERY_PARAM}=${encodeURIComponent(resultLayerId)}`;
}

/**
 * Extracts a non-empty `importLayer` query parameter from URLSearchParams.
 */
export function parseImportLayerParam(searchParams: URLSearchParams): string | null {
  const raw = searchParams.get(IMPORT_LAYER_QUERY_PARAM);
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Ensures `imported_geojson` is included in `layers` when `hasImportLayer` is true.
 * Leaves `layers` unchanged on cold-start loads without `?importLayer`.
 */
export function mergeImportLayerIntoActiveLayers(
  layers: string[],
  hasImportLayer: boolean,
): string[] {
  if (!hasImportLayer) return layers;
  if (layers.includes(IMPORTED_GEOJSON_LAYER_ID)) return layers;
  return [...layers, IMPORTED_GEOJSON_LAYER_ID];
}

function validateCoordinateTree(coords: unknown): { valid: boolean; count: number } {
  if (!Array.isArray(coords) || coords.length === 0) {
    return { valid: false, count: 0 };
  }

  // Base case: a GeoJSON position [lng, lat, ...]
  if (typeof coords[0] === 'number' || typeof coords[1] === 'number') {
    if (coords.length < 2) return { valid: false, count: 0 };
    const lng = coords[0];
    const lat = coords[1];
    if (typeof lng !== 'number' || typeof lat !== 'number') {
      return { valid: false, count: 0 };
    }
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return { valid: false, count: 0 };
    }
    if (!isValidLngLat([lng, lat])) {
      return { valid: false, count: 0 };
    }
    return { valid: true, count: 1 };
  }

  // Recursive case: nested arrays of positions/rings/polygons
  let totalCount = 0;
  for (const child of coords) {
    const res = validateCoordinateTree(child);
    if (!res.valid) return { valid: false, count: 0 };
    totalCount += res.count;
  }
  return { valid: totalCount > 0, count: totalCount };
}

function hasValidGeometry(geometry: any): boolean {
  if (!geometry || typeof geometry !== 'object') return false;
  if (geometry.type === 'GeometryCollection') {
    return (
      Array.isArray(geometry.geometries) &&
      geometry.geometries.length > 0 &&
      geometry.geometries.every((g: any) => hasValidGeometry(g))
    );
  }
  const { valid, count } = validateCoordinateTree(geometry.coordinates);
  return valid && count > 0;
}

function extractRawFeatures(layer: ImportedLayerBoundsInput | null | undefined): any[] {
  if (!layer) return [];
  const data = layer.geojson;
  if (data && typeof data === 'object') {
    if (data.type === 'FeatureCollection' && Array.isArray(data.features)) {
      return data.features;
    }
    if (data.type === 'Feature') {
      return [data];
    }
    if (typeof data.type === 'string' && ('coordinates' in data || 'geometries' in data)) {
      return [{ type: 'Feature', geometry: data, properties: {} }];
    }
  }
  if (Array.isArray(layer.features)) {
    return layer.features;
  }
  return [];
}

/**
 * Computes validated EPSG:4326 bounds `[[minLng, minLat], [maxLng, maxLat]]`
 * for an imported layer using `@turf/bbox`. Returns `null` if the layer has
 * zero valid geometries, non-finite coordinates, or Null Island `[0, 0]` bounds.
 */
export function computeImportedLayerFitBounds(
  layer: ImportedLayerBoundsInput | null | undefined,
): MapLngLatBoundsTuple | null {
  const rawFeatures = extractRawFeatures(layer);
  if (rawFeatures.length === 0) return null;

  const validFeatures = rawFeatures.filter((feature) => {
    if (!feature || typeof feature !== 'object') return false;
    return hasValidGeometry(feature.geometry);
  });

  if (validFeatures.length === 0) return null;

  try {
    const computed = turfBbox({
      type: 'FeatureCollection',
      features: validFeatures,
    } as any);

    if (!Array.isArray(computed) || computed.length < 4) return null;
    const [minLng, minLat, maxLng, maxLat] = computed;

    if (
      !Number.isFinite(minLng) ||
      !Number.isFinite(minLat) ||
      !Number.isFinite(maxLng) ||
      !Number.isFinite(maxLat)
    ) {
      return null;
    }

    if (
      minLng < -180 ||
      maxLng > 180 ||
      minLat < -90 ||
      maxLat > 90 ||
      minLng > maxLng ||
      minLat > maxLat
    ) {
      return null;
    }

    if (isNullIsland([minLng, minLat]) && isNullIsland([maxLng, maxLat])) {
      return null;
    }

    return [
      [minLng, minLat],
      [maxLng, maxLat],
    ];
  } catch {
    return null;
  }
}
