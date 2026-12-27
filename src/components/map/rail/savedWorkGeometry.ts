/**
 * ============================================================
 * FILE: src/components/map/rail/savedWorkGeometry.ts
 * PURPOSE:
 *   Pure geographic anchor extraction helpers for focusing bookmarks,
 *   drawings, and annotations from the LeftDiscoveryRail panels.
 *   Enforces EPSG:4326 [longitude, latitude] ordering and rejects
 *   Null Island [0, 0] or out-of-range coordinates.
 *
 * RESPONSIBILITIES:
 *   - Parse GeoJSON geometry objects or JSON strings safely
 *   - Compute an on-geometry EPSG:4326 [lng, lat] anchor for Point,
 *     LineString, Polygon, MultiPoint, MultiLineString, and MultiPolygon
 *   - Extract target coordinates and optional zoom from Bookmark records
 *
 * ARCHITECTURE ROLE:
 *   Shared pure spatial helper consumed by MapPage rail handlers and
 *   unit-tested in isolation without DOM or Firebase dependencies.
 *
 * KEY ELEMENTS:
 *   - extractGeometryAnchor(geometry)
 *   - extractBookmarkTarget(bookmark)
 *   - BookmarkFlyTarget interface
 *
 * DEPENDENCIES:
 *   - @turf/point-on-feature, @turf/centroid
 *   - @/types/domain (assertValidLngLat, isNullIsland)
 *   - @/hooks/useBookmarks (Bookmark type)
 *
 * DATA FLOW:
 *   Input: GeoJSON geometry or Bookmark record
 *   Output: Validated EPSG:4326 [lng, lat] target or null
 *
 * CHANGE NOTES:
 *   - Uses individual @turf/* packages to comply with turfImportDiscipline
 *
 * AI AGENT NOTES:
 *   - Always reject [0, 0] (Null Island) and non-finite coordinates
 *   - Never import the umbrella @turf/turf package
 * ============================================================
 */

import centroid from '@turf/centroid';
import pointOnFeature from '@turf/point-on-feature';
import { assertValidLngLat, isNullIsland } from '@/types/domain';
import type { Bookmark } from '@/hooks/useBookmarks';

export interface BookmarkFlyTarget {
  center: [number, number];
  zoom?: number;
  activeLayers?: string[];
}

function extractBookmarkActiveLayers(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const layers: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    layers.push(trimmed);
  }
  if (raw.length > 0 && layers.length === 0) return undefined;
  return layers;
}

function validateCoordinatePair(lng: unknown, lat: unknown): [number, number] | null {
  if (typeof lng !== 'number' || typeof lat !== 'number') return null;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  const tuple: [number, number] = [lng, lat];
  if (isNullIsland(tuple)) return null;
  try {
    assertValidLngLat(tuple);
    return tuple;
  } catch {
    return null;
  }
}

/**
 * Extracts a validated EPSG:4326 [lng, lat] anchor point from any GeoJSON
 * geometry object or serialized GeoJSON string. Returns null if the geometry
 * is malformed, empty, or resolves to Null Island [0, 0].
 */
export function extractGeometryAnchor(geometry: unknown): [number, number] | null {
  if (!geometry) return null;

  let parsed: unknown = geometry;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object') return null;
  const geom = parsed as { type?: string; coordinates?: unknown; geometry?: unknown };

  // Unwrap Feature wrapper if present
  if (geom.type === 'Feature' && geom.geometry) {
    return extractGeometryAnchor(geom.geometry);
  }

  if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    return validateCoordinatePair(geom.coordinates[0], geom.coordinates[1]);
  }

  if (
    geom.type === 'LineString' ||
    geom.type === 'Polygon' ||
    geom.type === 'MultiPoint' ||
    geom.type === 'MultiLineString' ||
    geom.type === 'MultiPolygon'
  ) {
    const feature = { type: 'Feature' as const, properties: {}, geometry: geom };
    try {
      const onFeature = pointOnFeature(feature as Parameters<typeof pointOnFeature>[0]);
      const coords = onFeature?.geometry?.coordinates;
      const valid = Array.isArray(coords) && coords.length >= 2
        ? validateCoordinatePair(coords[0], coords[1])
        : null;
      if (valid) return valid;
    } catch {
      // Fall through to centroid
    }

    try {
      const centerFeature = centroid(feature as Parameters<typeof centroid>[0]);
      const coords = centerFeature?.geometry?.coordinates;
      return Array.isArray(coords) && coords.length >= 2
        ? validateCoordinatePair(coords[0], coords[1])
        : null;
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Extracts a validated map camera target from a Bookmark record, checking
 * `mapState`, `featureRef.center`, and `featureRef.geometry` in order.
 */
export function extractBookmarkTarget(
  bookmark: Pick<Bookmark, 'mapState' | 'featureRef'>,
): BookmarkFlyTarget | null {
  const mapState = bookmark.mapState as
    | {
        lng?: unknown;
        lat?: unknown;
        longitude?: unknown;
        latitude?: unknown;
        zoom?: unknown;
        activeLayers?: unknown;
      }
    | undefined;
  const activeLayers = extractBookmarkActiveLayers(mapState?.activeLayers);

  if (mapState && typeof mapState === 'object') {
    const lng = mapState.lng ?? mapState.longitude;
    const lat = mapState.lat ?? mapState.latitude;
    const valid = validateCoordinatePair(lng, lat);
    if (valid) {
      const zoom = typeof mapState.zoom === 'number' && Number.isFinite(mapState.zoom)
        ? mapState.zoom
        : undefined;
      return {
        center: valid,
        zoom,
        ...(activeLayers !== undefined ? { activeLayers } : {}),
      };
    }
  }

  const featureRef = bookmark.featureRef as
    | {
        center?: { lng?: unknown; lat?: unknown } | [unknown, unknown];
        geometry?: unknown;
      }
    | undefined;

  if (featureRef && typeof featureRef === 'object') {
    if (Array.isArray(featureRef.center) && featureRef.center.length >= 2) {
      const valid = validateCoordinatePair(featureRef.center[0], featureRef.center[1]);
      if (valid) {
        return {
          center: valid,
          zoom: 17,
          ...(activeLayers !== undefined ? { activeLayers } : {}),
        };
      }
    } else if (featureRef.center && typeof featureRef.center === 'object') {
      const c = featureRef.center as { lng?: unknown; lat?: unknown };
      const valid = validateCoordinatePair(c.lng, c.lat);
      if (valid) {
        return {
          center: valid,
          zoom: 17,
          ...(activeLayers !== undefined ? { activeLayers } : {}),
        };
      }
    }

    if (featureRef.geometry) {
      const anchor = extractGeometryAnchor(featureRef.geometry);
      if (anchor) {
        return {
          center: anchor,
          zoom: 17,
          ...(activeLayers !== undefined ? { activeLayers } : {}),
        };
      }
    }
  }

  return null;
}
