/**
 * ============================================================
 * FILE: src/pages/app/map/mapInteractionGuards.ts
 * PURPOSE:
 *   Pure equality and threshold guards for high-frequency map pointer hover
 *   and camera movement callbacks in MapPage.tsx.
 *
 * RESPONSIBILITIES:
 *   - Extract stable feature identity across MapLibre and CoCT parcel payloads
 *   - Suppress redundant setHoveredFeature calls when the hovered feature ID is unchanged
 *   - Suppress redundant setHoveredParcel null updates and sub-pixel (<= 1px) coordinate churn
 *   - Detect meaningful camera viewState movement above drift thresholds
 *
 * ARCHITECTURE ROLE:
 *   Pure helper module consumed by src/pages/app/MapPage.tsx and unit-tested in
 *   src/pages/app/map/__tests__/mapPanelMemoization.unit.test.ts.
 *
 * KEY ELEMENTS:
 *   - getHoveredFeatureId()
 *   - shouldUpdateHoveredFeature()
 *   - shouldUpdateHoveredParcel()
 *   - hasViewStateDrifted()
 *
 * DEPENDENCIES:
 *   - None (framework-free pure TypeScript utilities)
 *
 * DATA FLOW:
 *   Input: previous and next feature/pointer/camera snapshots from MapLibre events.
 *   Output: boolean guards controlling whether MapPage commits React state updates.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to support hover equality guards and stale-closure-free
 *     camera drift suppression in MapPage.tsx.
 * ============================================================
 */

export interface CameraViewState {
  latitude: number;
  longitude: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface HoveredParcelPoint {
  x: number;
  y: number;
}

export interface HoveredParcelSnapshot {
  lngLat: HoveredParcelPoint;
  featureId: string | null;
}

interface FeatureLike {
  id?: string | number | null;
  layer?: { id?: string | null } | null;
  properties?: Record<string, unknown> | null;
}

const HOVER_PIXEL_THRESHOLD = 1;

export const VIEW_STATE_DRIFT_THRESHOLDS = {
  latitude: 0.0001,
  longitude: 0.0001,
  zoom: 0.001,
  pitch: 0.1,
  bearing: 0.1,
} as const;

/**
 * Resolves a stable identifier for a hovered MapLibre/GeoJSON feature.
 * Returns null when the feature carries neither a top-level id nor a known
 * parcel property identifier.
 */
export function getHoveredFeatureId(feature: unknown): string | null {
  if (!feature || typeof feature !== 'object') return null;
  const f = feature as FeatureLike;
  const props = f.properties && typeof f.properties === 'object' ? f.properties : undefined;

  const rawId =
    f.id ??
    props?.OBJECTID ??
    props?.SL_LAND_PRCL_KEY ??
    props?.ERF_NMBR ??
    props?.PRTY_NMBR ??
    props?.ERF_NO ??
    props?.erfNumber ??
    props?.id ??
    null;

  if (rawId === null || rawId === undefined || rawId === '') {
    return null;
  }

  const layerPrefix = f.layer?.id ? `${String(f.layer.id)}:` : '';
  return `${layerPrefix}${String(rawId)}`;
}

/**
 * Returns true only when hoveredFeature state needs to update.
 * Skips updates when both features resolve to the same non-null feature ID
 * or are the exact same object reference.
 */
export function shouldUpdateHoveredFeature(prevFeature: unknown, nextFeature: unknown): boolean {
  if (prevFeature === nextFeature) return false;
  if (!prevFeature || !nextFeature) return Boolean(prevFeature) !== Boolean(nextFeature);

  const prevId = getHoveredFeatureId(prevFeature);
  const nextId = getHoveredFeatureId(nextFeature);
  if (prevId !== null && nextId !== null) {
    return prevId !== nextId;
  }

  return true;
}

/**
 * Returns true when hoveredParcel state should update for a pointer move over a feature.
 * Suppresses coordinate churn when staying on the same parcel within 1px in both axes.
 */
export function shouldUpdateHoveredParcel(
  prev: HoveredParcelSnapshot | null,
  nextPoint: HoveredParcelPoint,
  nextFeature: unknown
): boolean {
  if (!prev) return true;

  const nextFeatureId = getHoveredFeatureId(nextFeature);
  if (prev.featureId === null || nextFeatureId === null || prev.featureId !== nextFeatureId) {
    return true;
  }

  const dx = Math.abs(nextPoint.x - prev.lngLat.x);
  const dy = Math.abs(nextPoint.y - prev.lngLat.y);
  return dx > HOVER_PIXEL_THRESHOLD || dy > HOVER_PIXEL_THRESHOLD;
}

/**
 * Returns true when the next camera viewState exceeds the sub-pixel drift thresholds
 * compared against the latest committed viewState.
 */
export function hasViewStateDrifted(
  current: CameraViewState,
  next: CameraViewState
): boolean {
  return (
    Math.abs(next.latitude - current.latitude) > VIEW_STATE_DRIFT_THRESHOLDS.latitude ||
    Math.abs(next.longitude - current.longitude) > VIEW_STATE_DRIFT_THRESHOLDS.longitude ||
    Math.abs(next.zoom - current.zoom) > VIEW_STATE_DRIFT_THRESHOLDS.zoom ||
    Math.abs(next.pitch - current.pitch) > VIEW_STATE_DRIFT_THRESHOLDS.pitch ||
    Math.abs(next.bearing - current.bearing) > VIEW_STATE_DRIFT_THRESHOLDS.bearing
  );
}
