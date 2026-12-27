/**
 * ============================================================
 * FILE: src/utils/mapPreferences.ts
 * PURPOSE:
 *   Shared pure constants and helpers for user map preference validation,
 *   startup layer capping, and friendly layer display naming across
 *   ProfilePage and MapPage.
 *
 * RESPONSIBILITIES:
 *   - Export CRITICAL_LAYER_COUNT (5) and zoom bounds (1–20)
 *   - Validate and resolve default map zoom levels without < 13 clamping
 *   - Resolve deduplicated startup layer lists with defaultViews precedence
 *   - Map layer source IDs to friendly display names from VERIFIED_SOURCES
 *
 * ARCHITECTURE ROLE:
 *   Lightweight, zero-dependency shared utility imported by both ProfilePage
 *   and MapPage without violating lazy-chunk boundaries.
 *
 * KEY ELEMENTS:
 *   - CRITICAL_LAYER_COUNT, MIN_DEFAULT_ZOOM, MAX_DEFAULT_ZOOM, FALLBACK_DEFAULT_ZOOM
 *   - resolveDefaultMapZoom(), parseDefaultZoomInput()
 *   - resolvePreferredLayers(), getStartupLayers(), formatLayerDisplayName()
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input:
 *     User profile zoom values, layer ID lists, and source catalog entries
 *   Output:
 *     Validated zoom numbers, deduplicated/capped layer ID arrays, display labels
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted shared CRITICAL_LAYER_COUNT = 5 and zoom/layer
 *     resolution helpers for ProfilePage and MapPage parity.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of React, Firebase, or MapLibre imports so it
 *     stays tree-shakeable and never pulls MapPage into ProfilePage's chunk.
 * ============================================================
 */

export const CRITICAL_LAYER_COUNT = 5;
export const MIN_DEFAULT_ZOOM = 1;
export const MAX_DEFAULT_ZOOM = 20;
export const FALLBACK_DEFAULT_ZOOM = 14;

/**
 * Resolves a persisted default zoom value for map initialization.
 * Accepts any finite integer within [MIN_DEFAULT_ZOOM, MAX_DEFAULT_ZOOM] (1–20),
 * falling back to `fallback` (default 14) when missing or out of bounds.
 */
export function resolveDefaultMapZoom(
  zoom: unknown,
  fallback: number = FALLBACK_DEFAULT_ZOOM,
): number {
  if (
    typeof zoom === 'number' &&
    Number.isFinite(zoom) &&
    Number.isInteger(zoom) &&
    zoom >= MIN_DEFAULT_ZOOM &&
    zoom <= MAX_DEFAULT_ZOOM
  ) {
    return zoom;
  }
  return fallback;
}

/**
 * Parses and validates a form input string for default zoom.
 * Returns an integer in [1, 20] or null when invalid.
 */
export function parseDefaultZoomInput(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < MIN_DEFAULT_ZOOM || parsed > MAX_DEFAULT_ZOOM) {
    return null;
  }
  return parsed;
}

/**
 * Resolves the effective deduplicated list of preferred startup layers,
 * prioritizing `layerPrefs.defaultViews` when non-empty and falling back
 * to legacy `profile.preferredLayers`.
 */
export function resolvePreferredLayers(
  defaultViews?: readonly string[] | null,
  preferredLayers?: readonly string[] | null,
): string[] {
  const source =
    defaultViews && defaultViews.length > 0
      ? defaultViews
      : (preferredLayers ?? []);
  return Array.from(new Set(source));
}

/**
 * Returns the startup layers capped to CRITICAL_LAYER_COUNT (5) to protect
 * initial map load performance.
 */
export function getStartupLayers(
  defaultViews?: readonly string[] | null,
  preferredLayers?: readonly string[] | null,
): string[] {
  return resolvePreferredLayers(defaultViews, preferredLayers).slice(0, CRITICAL_LAYER_COUNT);
}

/**
 * Resolves a human-friendly display name for a layer source ID from a
 * source catalog list, falling back to the raw ID if unknown.
 */
export function formatLayerDisplayName(
  layerId: string,
  sources: ReadonlyArray<{ sourceId: string; name: string }>,
): string {
  const match = sources.find((source) => source.sourceId === layerId);
  return match ? match.name : layerId;
}
