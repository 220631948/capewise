/**
 * ============================================================
 * FILE: src/pages/app/map/cameraDriftGuard.ts
 * PURPOSE:
 *   Pure camera-drift comparison helpers used by MapPage's onMove and
 *   onMoveEnd handlers to suppress sub-pixel MapLibre camera drift
 *   without relying on stale viewState closures.
 *
 * RESPONSIBILITIES:
 *   - Define the canonical camera drift thresholds (latitude/longitude
 *     0.0001 deg, zoom 0.001, pitch 0.1 deg, bearing 0.1 deg)
 *   - Compare an incoming camera viewState against the latest committed
 *     viewState and determine whether an update should be committed
 *   - Provide a functional-updater reconciler that returns the previous
 *     reference unchanged when deltas stay within drift thresholds so
 *     React bails out with zero re-renders
 *
 * ARCHITECTURE ROLE:
 *   Consumed by src/pages/app/MapPage.tsx inside onMove and onMoveEnd,
 *   and exercised directly by unit tests in src/pages/app/map/__tests__/.
 *
 * KEY ELEMENTS:
 *   - CameraViewState interface
 *   - CAMERA_DRIFT_THRESHOLDS
 *   - exceedsCameraDriftThreshold(current, next)
 *   - reconcileCameraViewState(current, next)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript math)
 *
 * DATA FLOW:
 *   Input:
 *     current committed CameraViewState and incoming next CameraViewState.
 *   Output:
 *     Boolean drift decision or reconciled state reference.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Extracted from MapPage.tsx onMove/onMoveEnd while
 *     fixing the stale mount-time viewState closure bug.
 *
 * AI AGENT NOTES:
 *   - Thresholds match MapPage's original drift guard contract
 *     (0.0001 deg lat/lng, 0.001 zoom, 0.1 pitch/bearing).
 * ============================================================
 */

export interface CameraViewState {
  longitude: number;
  latitude: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

export const CAMERA_DRIFT_THRESHOLDS = {
  latitude: 0.0001,
  longitude: 0.0001,
  zoom: 0.001,
  pitch: 0.1,
  bearing: 0.1,
} as const;

export function exceedsCameraDriftThreshold(
  current: CameraViewState,
  next: CameraViewState
): boolean {
  return (
    Math.abs(next.latitude - current.latitude) > CAMERA_DRIFT_THRESHOLDS.latitude ||
    Math.abs(next.longitude - current.longitude) > CAMERA_DRIFT_THRESHOLDS.longitude ||
    Math.abs(next.zoom - current.zoom) > CAMERA_DRIFT_THRESHOLDS.zoom ||
    Math.abs(next.pitch - current.pitch) > CAMERA_DRIFT_THRESHOLDS.pitch ||
    Math.abs(next.bearing - current.bearing) > CAMERA_DRIFT_THRESHOLDS.bearing
  );
}

/**
 * Functional-updater helper for React's setViewState. Returns `current`
 * by reference when `next` is within camera drift thresholds so React
 * bails out without re-rendering MapPage.
 */
export function reconcileCameraViewState<T extends CameraViewState>(
  current: T,
  next: T
): T {
  return exceedsCameraDriftThreshold(current, next) ? next : current;
}
