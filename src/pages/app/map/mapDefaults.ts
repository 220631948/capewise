/**
 * ============================================================
 * FILE: src/pages/app/map/mapDefaults.ts
 * PURPOSE:
 *   Pure helpers and shared constants for map initialization defaults
 *   (camera center/zoom and cold-start layer cap) shared between
 *   ProfilePage and MapPage.
 *
 * RESPONSIBILITIES:
 *   - Export `MAX_STARTUP_LAYERS` (= 5) as the single source of truth
 *   - Resolve initial map camera from `layerPrefs.viewState` or profile defaults
 *     honoring saved `defaultZoom` values across 1–20 without `< 13` clamping
 *   - Resolve deduplicated startup layers capped at `MAX_STARTUP_LAYERS`
 *
 * ARCHITECTURE ROLE:
 *   Shared domain helper between ProfilePage (settings persistence & UI cap)
 *   and MapPage (cold-start initialization).
 *
 * KEY ELEMENTS:
 *   - MAX_STARTUP_LAYERS, MIN_MAP_ZOOM, MAX_MAP_ZOOM, FALLBACK_MAP_ZOOM
 *   - clampMapZoom, resolveProfileDefaultZoom
 *   - resolveInitialMapCamera, resolveStartupLayers
 *
 * DEPENDENCIES:
 *   - none (pure TypeScript utilities)
 *
 * DATA FLOW:
 *   Input:
 *     LayerPreferences and UserProfile camera/layer defaults
 *   Output:
 *     Normalized initial camera state and capped startup layer IDs
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to remove `< 13` to `14` zoom clamping in MapPage
 *     and share the 5-layer cold-start limit between MapPage and ProfilePage.
 * ============================================================
 */

export const MAX_STARTUP_LAYERS = 5;
export const MIN_MAP_ZOOM = 1;
export const MAX_MAP_ZOOM = 20;
export const FALLBACK_MAP_ZOOM = 14;

export interface SavedMapViewState {
  latitude: number;
  longitude: number;
  zoom: number;
  pitch?: number;
  bearing?: number;
}

export interface ProfileMapDefaults {
  defaultMapCenter?: { lat: number; lng: number };
  defaultZoom?: number;
  preferredLayers?: string[];
}

export interface LayerPreferenceDefaults {
  viewState?: SavedMapViewState | null;
  defaultViews?: string[];
}

/**
 * Clamps a numeric zoom level to the valid [1, 20] range, returning
 * `fallback` when the input is missing or non-finite.
 */
export function clampMapZoom(zoom: unknown, fallback = FALLBACK_MAP_ZOOM): number {
  if (typeof zoom !== 'number' || !Number.isFinite(zoom)) {
    return fallback;
  }
  return Math.min(MAX_MAP_ZOOM, Math.max(MIN_MAP_ZOOM, zoom));
}

/**
 * Resolves a profile's saved `defaultZoom` (1–20) directly without clamping
 * zooms below 13 up to 14.
 */
export function resolveProfileDefaultZoom(defaultZoom: unknown): number {
  return clampMapZoom(defaultZoom, FALLBACK_MAP_ZOOM);
}

/**
 * Computes the initial camera patch for MapPage initialization.
 * Honors `layerPrefs.viewState` when present and non-null; otherwise applies
 * `profile.defaultMapCenter` and `profile.defaultZoom` (1–20).
 */
export function resolveInitialMapCamera(
  layerPrefs: LayerPreferenceDefaults | null | undefined,
  profile: ProfileMapDefaults | null | undefined,
): SavedMapViewState | null {
  if (layerPrefs?.viewState) {
    return { ...layerPrefs.viewState };
  }
  if (!profile?.defaultMapCenter) {
    return null;
  }
  return {
    latitude: profile.defaultMapCenter.lat,
    longitude: profile.defaultMapCenter.lng,
    zoom: resolveProfileDefaultZoom(profile.defaultZoom),
  };
}

/**
 * Returns deduplicated startup layer IDs capped to `maxLayers` (default 5).
 */
export function resolveStartupLayers(
  layerPrefs: LayerPreferenceDefaults | null | undefined,
  profile: ProfileMapDefaults | null | undefined,
  maxLayers = MAX_STARTUP_LAYERS,
): string[] {
  const source = layerPrefs?.defaultViews?.length
    ? layerPrefs.defaultViews
    : (profile?.preferredLayers ?? []);
  const deduped = Array.from(new Set(source));
  return deduped.slice(0, maxLayers);
}
