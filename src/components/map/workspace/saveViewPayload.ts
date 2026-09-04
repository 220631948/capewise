/**
 * ============================================================
 * FILE: src/components/map/workspace/saveViewPayload.ts
 * PURPOSE:
 *   Ownership-safe save-view payload helpers for the MapPage save-dialog
 *   wiring. Enriches the loosely-typed SaveMapDialog viewport with the
 *   live baseMap, mapTheme and per-layer opacities, and labels legacy
 *   camera-only saves whose visibleLayers round-trip would be empty.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 viewport coordinates with Null-Island guards
 *   - Build enriched viewport + activeFilters payloads for createSavedMap
 *   - Extract baseMap/mapTheme/opacities back out when restoring a view
 *   - Detect legacy camera-only saves (empty layers, no style extras)
 *
 * ARCHITECTURE ROLE:
 *   Pure helper module consumed by MapPage save/restore wiring. Persists
 *   through the existing useSavedMaps.createSavedMap path (saved_views
 *   collection); no new collections, no edits to SaveMapDialog itself.
 *
 * KEY ELEMENTS:
 *   - SaveViewExtras interface
 *   - buildSaveViewViewport / buildSaveViewActiveFilters
 *   - extractSaveViewExtras / isLegacyCameraOnlySave / legacySaveReason
 *   - LEGACY_SAVE_LABEL constant
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; coordinates validated inline per AGENTS.md S2)
 *
 * DATA FLOW:
 *   Input:
 *     viewState { latitude/longitude/zoom/pitch/bearing }, activeLayers,
 *     baseMap, mapTheme, layerOpacities; stored SavedMap records
 *   Output:
 *     Enriched viewport object + activeFilters bucket for Firestore;
 *     extracted extras + legacy verdicts for restore-time labeling
 *
 * CHANGE NOTES:
 *   - Viewport extras ride inside the persisted viewport object because
 *     SavedMap has no dedicated baseMap/mapTheme/opacity columns; the
 *     activeFilters bucket mirrors them for forward compatibility.
 *   - Null-Island [0,0] and out-of-range coordinates throw structured
 *     errors instead of persisting a corrupt camera position.
 *   - Legacy saves are never deleted; they restore camera only and keep
 *     the analyst's current layer stack untouched.
 *
 * AI AGENT NOTES:
 *   - All coordinates are EPSG:4326 [longitude, latitude]; MapLibre
 *     reprojects to EPSG:3857 at render time (AGENTS.md S2).
 *   - Keep the SavedMap read path tolerant: viewport extras and
 *     activeFilters are both optional on old documents.
 *   - Do not add secrets or tenant routing here; tenancy is enforced
 *     by useSavedMaps via the authenticated user's tenantId.
 * ============================================================
 */

export interface SaveViewExtras {
  baseMap?: string;
  mapTheme?: string;
  layerOpacities?: Record<string, number>;
}

export interface SaveViewViewportInput {
  latitude: number;
  longitude: number;
  zoom: number;
  pitch?: number;
  bearing?: number;
}

export const LEGACY_SAVE_LABEL = 'Legacy camera-only save';

/**
 * EPSG:4326 guard shared by save/restore. Rejects Null Island [0, 0]
 * and out-of-range coordinates with a structured geographic error.
 */
export function assertSaveViewLngLat(lng: number, lat: number): void {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new Error(
      `Geographic threshold failure: non-finite EPSG:4326 coordinates [${String(lng)}, ${String(lat)}].`
    );
  }
  if (lng === 0 && lat === 0) {
    throw new Error(
      'Geographic threshold failure: Null Island [0, 0] is not a valid saved-view center.'
    );
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new Error(
      `Geographic threshold failure: EPSG:4326 out of range [${lng}, ${lat}]; expected lng [-180, 180], lat [-90, 90].`
    );
  }
}

/**
 * Builds the viewport object handed to SaveMapDialog / createSavedMap.
 * Carries the camera plus style extras so saved_views round-trips the
 * full workspace state even though SavedMap has no dedicated columns.
 */
export function buildSaveViewViewport(
  viewState: SaveViewViewportInput,
  extras: SaveViewExtras
): Record<string, unknown> {
  assertSaveViewLngLat(viewState.longitude, viewState.latitude);
  return {
    longitude: viewState.longitude,
    latitude: viewState.latitude,
    zoom: viewState.zoom,
    pitch: viewState.pitch ?? 0,
    bearing: viewState.bearing ?? 0,
    ...(extras.baseMap ? { baseMap: extras.baseMap } : {}),
    ...(extras.mapTheme ? { mapTheme: extras.mapTheme } : {}),
    ...(extras.layerOpacities ? { layerOpacities: { ...extras.layerOpacities } } : {}),
  };
}

/**
 * Mirrors style extras into the SavedMap.activeFilters bucket (typed any)
 * so future readers can restore them without parsing viewport extras.
 */
export function buildSaveViewActiveFilters(extras: SaveViewExtras): Record<string, unknown> {
  return {
    ...(extras.baseMap ? { baseMap: extras.baseMap } : {}),
    ...(extras.mapTheme ? { mapTheme: extras.mapTheme } : {}),
    ...(extras.layerOpacities ? { layerOpacities: { ...extras.layerOpacities } } : {}),
  };
}

/**
 * Reads style extras back from a stored saved-view record, checking the
 * viewport extras first and falling back to the activeFilters mirror.
 */
export function extractSaveViewExtras(savedView: {
  viewport?: Record<string, unknown> | null;
  activeFilters?: Record<string, unknown> | null;
}): SaveViewExtras {
  const viewport = (savedView.viewport ?? {}) as Record<string, unknown>;
  const filters = (savedView.activeFilters ?? {}) as Record<string, unknown>;
  const pick = (key: string): unknown => viewport[key] ?? filters[key];
  const baseMap = pick('baseMap');
  const mapTheme = pick('mapTheme');
  const layerOpacities = pick('layerOpacities');
  return {
    ...(typeof baseMap === 'string' && baseMap ? { baseMap } : {}),
    ...(typeof mapTheme === 'string' && mapTheme ? { mapTheme } : {}),
    ...(layerOpacities && typeof layerOpacities === 'object'
      ? { layerOpacities: { ...(layerOpacities as Record<string, number>) } }
      : {}),
  };
}

/**
 * Legacy verdict: a save is camera-only when it carries no visible layers
 * or when it predates style extras entirely. Labeled, never deleted.
 */
export function isLegacyCameraOnlySave(savedView: {
  visibleLayers?: unknown;
  viewport?: Record<string, unknown> | null;
  activeFilters?: Record<string, unknown> | null;
}): boolean {
  const layers = savedView.visibleLayers;
  if (!Array.isArray(layers) || layers.length === 0) return true;
  const extras = extractSaveViewExtras(savedView);
  return !extras.baseMap && !extras.mapTheme && !extras.layerOpacities;
}

/**
 * Human-readable reason used for restore-time labeling (toast/console).
 */
export function legacySaveReason(savedView: { visibleLayers?: unknown }): string {
  const layers = savedView.visibleLayers;
  if (!Array.isArray(layers) || layers.length === 0) {
    return `${LEGACY_SAVE_LABEL}: visibleLayers is empty, restoring camera only and keeping current layers.`;
  }
  return `${LEGACY_SAVE_LABEL}: predates baseMap/mapTheme/opacity capture, restoring camera and layers only.`;
}
