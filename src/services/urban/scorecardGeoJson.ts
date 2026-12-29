/**
 * ============================================================
 * FILE: src/services/urban/scorecardGeoJson.ts
 * PURPOSE:
 *   Zero-dependency helper that converts a network-backed AccessibilityScorecard
 *   into a MapLibre-ready GeoJSON FeatureCollection for 5, 10, and 15 minute
 *   pedestrian isochrone overlays.
 *
 * RESPONSIBILITIES:
 *   - Project available NetworkContourSet polygons into styled GeoJSON features
 *   - Return null whenever scorecard status is not 'available' (no radial fallback)
 *   - Preserve provenance.networkVersion and geometryKind: 'routed-network'
 *
 * ARCHITECTURE ROLE:
 *   Lightweight browser-safe adapter imported by usePlanningOverlays.ts without
 *   pulling Turf or server dependencies into the initial MapPage chunk.
 *
 * KEY ELEMENTS:
 *   - scorecardToIsochronesGeoJSON
 *
 * DEPENDENCIES:
 *   - @/types/accessibilityScorecard (type-only)
 *
 * DATA FLOW:
 *   Input: AccessibilityScorecard from POST /api/accessibility/scorecard.
 *   Output: GeoJSON.FeatureCollection or null.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-29 for self-hosted Cape Town pedestrian routing engine.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly type-only in imports so PERF-005 lazy chunk
 *     boundaries stay intact.
 * ============================================================
 */

import type { AccessibilityScorecard } from '../../types/accessibilityScorecard';

const BAND_STYLES = [
  { key: 'minutes15', minutes: 15, color: '#6366f1', label: '15 Min Walk (Routed)' },
  { key: 'minutes10', minutes: 10, color: '#0e98d9', label: '10 Min Walk (Routed)' },
  { key: 'minutes5', minutes: 5, color: '#10b981', label: '5 Min Walk (Routed)' }
] as const;

export function scorecardToIsochronesGeoJSON(
  scorecard: AccessibilityScorecard | null | undefined
): GeoJSON.FeatureCollection | null {
  if (!scorecard || scorecard.status !== 'available' || !scorecard.isochroneContours) {
    return null;
  }

  const { isochroneContours, provenance } = scorecard;
  const networkVersion = isochroneContours.networkVersion || provenance.networkVersion;

  const features: GeoJSON.Feature<GeoJSON.Polygon>[] = BAND_STYLES.map((band) => {
    const contour = isochroneContours[band.key];
    return {
      type: 'Feature',
      properties: {
        ...(contour.properties ?? {}),
        minutes: band.minutes,
        color: band.color,
        label: band.label,
        type: 'routed_network_isochrone_band',
        geometryKind: 'routed-network',
        networkVersion
      },
      geometry: contour.geometry
    };
  });

  return {
    type: 'FeatureCollection',
    features
  };
}
