/**
 * ============================================================
 * FILE: src/components/map/workspace/saveViewPayload.ts
 * PURPOSE:
 *   Ownership-safe save-view payload helpers for the MapPage save-dialog
 *   wiring. Enriches the loosely-typed SaveMapDialog viewport with the
 *   live baseMap, mapTheme and per-layer opacities, serializes and restores
 *   zero-PII active parcel filters, and labels legacy camera-only saves
 *   whose visibleLayers round-trip would be empty.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 viewport coordinates with Null-Island guards
 *   - Build enriched viewport + activeFilters payloads for createSavedMap
 *   - Serialize and extract zero-PII parcel filter state (municipalities,
 *     zoning, parcel types, site area bounds, optional valuation bounds)
 *   - Extract baseMap/mapTheme/opacities back out when restoring a view
 *   - Detect legacy camera-only saves (empty layers, no style extras)
 *
 * ARCHITECTURE ROLE:
 *   Pure helper module consumed by MapPage save/restore wiring. Persists
 *   through the existing useSavedMaps.createSavedMap path (saved_views
 *   collection); no new collections.
 *
 * KEY ELEMENTS:
 *   - SaveViewExtras, SavedParcelFilters interfaces
 *   - buildSaveViewViewport / buildSaveViewActiveFilters
 *   - extractSaveViewExtras / extractSaveViewFilters
 *   - isLegacyCameraOnlySave / legacySaveReason / LEGACY_SAVE_LABEL
 *   - resolveSavedMapParcel (doc-ID-first parcel lookup with erfNumber and demo fallbacks)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; coordinates validated inline)
 *
 * DATA FLOW:
 *   Input:
 *     viewState { latitude/longitude/zoom/pitch/bearing }, activeLayers,
 *     baseMap, mapTheme, layerOpacities, parcelFilters; stored SavedMap records
 *   Output:
 *     Enriched viewport object + activeFilters bucket for Firestore;
 *     extracted extras, restored parcelFilters, and legacy verdicts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added resolveSavedMapParcel helper to resolve saved map
 *     selectedParcelId by Firestore document ID first, falling back to legacy
 *     erfNumber queries and local demo parcels while respecting cancellation.
 *   - 2026-12-24: Added zero-PII parcelFilters serialization/extraction in
 *     buildSaveViewActiveFilters and extractSaveViewFilters while keeping
 *     full backward compatibility with legacy saved views that have empty
 *     or style-only activeFilters.
 *   - Null-Island [0,0] and out-of-range coordinates throw structured
 *     errors instead of persisting a corrupt camera position.
 *   - Legacy saves are never deleted; they restore camera only and keep
 *     the analyst's current layer stack untouched.
 *
 * AI AGENT NOTES:
 *   - All coordinates are EPSG:4326 [longitude, latitude]; MapLibre
 *     reprojects to EPSG:3857 at render time.
 *   - Keep the SavedMap read path tolerant: viewport extras and
 *     activeFilters are both optional on old documents.
 *   - Zero-PII: never persist ownerName, owner, idNumber, email, or phone.
 * ============================================================
 */

export interface SavedParcelFilters {
  locations: string[];
  zoning: string[];
  propertyTypes: string[];
  areaMin: number | null;
  areaMax: number | null;
  priceMin: number | null;
  priceMax: number | null;
  bedrooms?: string | null;
  features?: string[];
  listingStatus?: string;
}

export interface SaveViewExtras {
  baseMap?: string;
  mapTheme?: string;
  layerOpacities?: Record<string, number>;
  parcelFilters?: SavedParcelFilters;
}

export interface SaveViewViewportInput {
  latitude: number;
  longitude: number;
  zoom: number;
  pitch?: number;
  bearing?: number;
}

export const LEGACY_SAVE_LABEL = 'Legacy camera-only save';

function sanitizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function sanitizeNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function sanitizeParcelFilters(raw: unknown): SavedParcelFilters | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const locations = sanitizeStringList(obj.locations);
  const zoning = sanitizeStringList(obj.zoning);
  const propertyTypes = sanitizeStringList(obj.propertyTypes);
  const areaMin = sanitizeNullableNumber(obj.areaMin);
  const areaMax = sanitizeNullableNumber(obj.areaMax);
  const priceMin = sanitizeNullableNumber(obj.priceMin);
  const priceMax = sanitizeNullableNumber(obj.priceMax);
  const bedrooms =
    typeof obj.bedrooms === 'string' && obj.bedrooms.trim() ? obj.bedrooms.trim() : null;
  const features = sanitizeStringList(obj.features);
  const listingStatus =
    typeof obj.listingStatus === 'string' && obj.listingStatus.trim()
      ? obj.listingStatus.trim()
      : 'All';

  const hasAny =
    locations.length > 0 ||
    zoning.length > 0 ||
    propertyTypes.length > 0 ||
    areaMin !== null ||
    areaMax !== null ||
    priceMin !== null ||
    priceMax !== null ||
    bedrooms !== null ||
    features.length > 0 ||
    listingStatus !== 'All';

  if (!hasAny) return null;

  return {
    locations,
    zoning,
    propertyTypes,
    areaMin,
    areaMax,
    priceMin,
    priceMax,
    ...(bedrooms ? { bedrooms } : {}),
    ...(features.length > 0 ? { features } : {}),
    ...(listingStatus !== 'All' ? { listingStatus } : {}),
  };
}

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
 * Builds the SavedMap.activeFilters payload carrying both style extras and
 * sanitized zero-PII parcel filter selections.
 */
export function buildSaveViewActiveFilters(extras: SaveViewExtras): Record<string, unknown> {
  const sanitizedFilters = sanitizeParcelFilters(extras.parcelFilters);
  return {
    ...(extras.baseMap ? { baseMap: extras.baseMap } : {}),
    ...(extras.mapTheme ? { mapTheme: extras.mapTheme } : {}),
    ...(extras.layerOpacities ? { layerOpacities: { ...extras.layerOpacities } } : {}),
    ...(sanitizedFilters ? { parcelFilters: sanitizedFilters } : {}),
  };
}

/**
 * Extracts persisted parcel filter selections from a stored saved-view record.
 * Tolerates legacy views with missing, empty, or style-only activeFilters by
 * returning null.
 */
export function extractSaveViewFilters(savedView: {
  activeFilters?: Record<string, unknown> | null;
}): SavedParcelFilters | null {
  const filters = savedView.activeFilters;
  if (!filters || typeof filters !== 'object') return null;
  if (filters.parcelFilters && typeof filters.parcelFilters === 'object') {
    return sanitizeParcelFilters(filters.parcelFilters);
  }
  // Forward/backward tolerance if filter fields were stored directly on activeFilters
  return sanitizeParcelFilters(filters);
}

/**
 * Reads style extras and parcel filters back from a stored saved-view record,
 * checking the viewport extras first and falling back to the activeFilters mirror.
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
  const parcelFilters = extractSaveViewFilters(savedView);
  return {
    ...(typeof baseMap === 'string' && baseMap ? { baseMap } : {}),
    ...(typeof mapTheme === 'string' && mapTheme ? { mapTheme } : {}),
    ...(layerOpacities && typeof layerOpacities === 'object'
      ? { layerOpacities: { ...(layerOpacities as Record<string, number>) } }
      : {}),
    ...(parcelFilters ? { parcelFilters } : {}),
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

export interface ResolveSavedMapParcelOptions<T> {
  parcelId: string;
  isCancelled?: () => boolean;
  lookupByDocId: (id: string) => Promise<T | null>;
  lookupByErfNumber: (erfNumber: string) => Promise<T | null>;
  lookupFallback: (id: string) => T | null;
}

/**
 * Resolves a saved map's selectedParcelId in priority order:
 * 1. Live Firestore document ID (`doc(db, 'erfs', id)`), matching `selectedErf.id`.
 * 2. Legacy `erfNumber` equality query (`where('erfNumber', '==', id)`).
 * 3. Local/demo parcel store fallback (by `erfNumber` or `id`), including when
 *    remote lookups fail or return empty.
 * Aborts without returning a record if `isCancelled()` becomes true.
 */
export async function resolveSavedMapParcel<T>({
  parcelId,
  isCancelled,
  lookupByDocId,
  lookupByErfNumber,
  lookupFallback,
}: ResolveSavedMapParcelOptions<T>): Promise<T | null> {
  const normalizedId = parcelId.trim();
  if (!normalizedId || isCancelled?.()) return null;

  try {
    const byDocId = await lookupByDocId(normalizedId);
    if (isCancelled?.()) return null;
    if (byDocId) return byDocId;
  } catch {
    // Fall through to legacy erfNumber lookup and local fallback.
  }

  if (isCancelled?.()) return null;

  try {
    const byErfNumber = await lookupByErfNumber(normalizedId);
    if (isCancelled?.()) return null;
    if (byErfNumber) return byErfNumber;
  } catch {
    // Fall through to local fallback.
  }

  if (isCancelled?.()) return null;
  return lookupFallback(normalizedId);
}
