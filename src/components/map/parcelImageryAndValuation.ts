/**
 * ============================================================
 * FILE: src/components/map/parcelImageryAndValuation.ts
 * PURPOSE:
 *   Shared client-side helpers for FeaturePopup and GoogleStreetView:
 *   - Verified municipal valuation extraction and cancellation-guarded live CoCT
 *     cadastre enrichment with bounded timeout and short session cache.
 *   - Strict EPSG:4326 & Null-Island [0,0] coordinate validation.
 *   - Street View availability probing (/api/property/streetview-availability)
 *     and coordinate-matched cadastral static thumbnail URL construction
 *     (/api/map/static-thumbnail).
 *
 * RESPONSIBILITIES:
 *   - Extract only finite, positive municipal valuation numbers from tile or live CoCT records
 *   - Never fabricate valuation figures when live lookup fails, times out, or returns demo data
 *   - Enforce AbortSignal cancellation and bounded timeouts (default 3000ms)
 *   - Cache session lookups to prevent redundant CoCT ArcGIS and Street View probe traffic
 *   - Reject Null-Island [0,0] and out-of-range EPSG:4326 coordinates before any network request
 *
 * ARCHITECTURE ROLE:
 *   Domain utility consumed by FeaturePopup.tsx and GoogleStreetView.tsx.
 *
 * KEY ELEMENTS:
 *   - extractVerifiedValuation, extractParcelLookupId, buildValuationCacheKey
 *   - lookupLivePopupValuation, clearPopupValuationCache
 *   - hasValidParcelCoordinates, buildCadastralThumbnailUrl
 *   - probeStreetViewAvailability, clearStreetViewAvailabilityCache
 *
 * DEPENDENCIES:
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/source_connectors/cctOpenDataClient (getLiveErfRecordById)
 *
 * DATA FLOW:
 *   Input:
 *     Feature properties, parcel identifiers, and EPSG:4326 [lng, lat] coordinates.
 *   Output:
 *     Verified valuation resolution state, Street View availability verdict,
 *     or validated /api/map/static-thumbnail URL.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to support live CoCT valuation enrichment and honest
 *     Street View -> Cadastral Aerial Context -> Imagery Unavailable fallback chain.
 *
 * AI AGENT NOTES:
 *   - Never return synthetic/demo valuations as official municipal roll figures.
 *   - Always validate coordinates with NULL_ISLAND_EPSILON_1E4 before issuing fetches.
 * ============================================================
 */

import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '@/utils/coordinateGuards';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';

export const DEFAULT_POPUP_LOOKUP_TIMEOUT_MS = 3000;
const SESSION_CACHE_TTL_MS = 5 * 60 * 1000;
const SESSION_CACHE_MAX_ENTRIES = 100;

export type ValuationResolutionState =
  | { status: 'loading'; value: null; source: 'none' }
  | { status: 'official'; value: number; source: 'tile' | 'live-coct' }
  | { status: 'unknown'; value: null; source: 'none' };

export type LiveValuationLookupResult =
  | { status: 'official'; value: number; source: 'live-coct' }
  | { status: 'unknown'; value: null; source: 'none' }
  | { status: 'aborted'; value: null; source: 'none' };

export type StreetViewProbeResult =
  | { status: 'available' }
  | { status: 'unavailable' }
  | { status: 'invalid-coords' }
  | { status: 'aborted' };

export interface OpenStreetImageryItem {
  id: string;
  url: string;
  compassAngle: number | null;
  capturedAt: string | null;
}

export type OpenStreetImageryResult =
  | {
      status: 'available';
      provider: 'mapillary' | 'kartaview';
      attribution: string;
      images: OpenStreetImageryItem[];
    }
  | { status: 'unavailable' }
  | { status: 'invalid-coords' }
  | { status: 'aborted' };

interface CachedValuationEntry {
  value: number | null;
  cachedAt: number;
}

interface CachedAvailabilityEntry {
  available: boolean;
  cachedAt: number;
}

interface CachedOpenStreetImageryEntry {
  result: Extract<OpenStreetImageryResult, { status: 'available' | 'unavailable' }>;
  cachedAt: number;
}

const popupValuationCache = new Map<string, CachedValuationEntry>();
const streetViewAvailabilityCache = new Map<string, CachedAvailabilityEntry>();
const openStreetImageryCache = new Map<string, CachedOpenStreetImageryEntry>();

function pruneCacheIfNeeded<T>(cache: Map<string, T>): void {
  if (cache.size >= SESSION_CACHE_MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
}

export function clearPopupValuationCache(): void {
  popupValuationCache.clear();
}

export function clearStreetViewAvailabilityCache(): void {
  streetViewAvailabilityCache.clear();
}

export function clearOpenStreetImageryCache(): void {
  openStreetImageryCache.clear();
}

/**
 * Parses a raw valuation field value into a finite positive number, or null.
 * Rejects NaN, Infinity, non-positive values, empty strings, and non-numeric input.
 */
export function parseFinitePositiveValuation(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'boolean') return null;
  const parsed = typeof raw === 'number' ? raw : Number(String(raw).replace(/[R,\s]/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Extracts a verified municipal valuation from a feature properties bag or live record.
 * Never fabricates or defaults missing values.
 */
export function extractVerifiedValuation(
  props: Record<string, unknown> | null | undefined,
): number | null {
  if (!props || typeof props !== 'object') return null;
  const candidates = [
    props.OFFICIAL_VALUE,
    props.official_value,
    props.valuation,
    props.OFC_VAL,
    props.MARKET_VALUATION,
    props.VALUATION,
    props.marketValuation,
  ];
  for (const candidate of candidates) {
    const parsed = parseFinitePositiveValuation(candidate);
    if (parsed !== null) return parsed;
  }
  return null;
}

function normalizeParcelIdentifier(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).trim().replace(/^(cct-|wcgp-)/i, '');
  if (!cleaned || cleaned.toUpperCase() === 'N/A') return null;
  return cleaned;
}

/**
 * Extracts the best live CoCT cadastre lookup ID from a map feature's properties.
 */
export function extractParcelLookupId(
  props: Record<string, unknown> | null | undefined,
  featureId?: string | number | null,
): string | null {
  const candidates = [
    props?.OBJECTID,
    props?.PARCEL_ID,
    props?.SL_LAND_PRCL_KEY,
    featureId,
    props?.ERF_NO,
    props?.erf_no,
    props?.erfNumber,
  ];
  for (const candidate of candidates) {
    const normalized = normalizeParcelIdentifier(candidate);
    if (normalized) return normalized;
  }
  return null;
}

/**
 * Builds a deterministic session cache key keyed by parcel ID or erf + suburb.
 */
export function buildValuationCacheKey(params: {
  parcelId?: string | null;
  erfNo?: string | null;
  suburb?: string | null;
}): string | null {
  const cleanId = normalizeParcelIdentifier(params.parcelId);
  if (cleanId) return `id:${cleanId.toLowerCase()}`;

  const cleanErf = normalizeParcelIdentifier(params.erfNo);
  if (!cleanErf) return null;
  const cleanSuburb = String(params.suburb || '').trim().toLowerCase();
  return `erf:${cleanErf.toLowerCase()}::${cleanSuburb}`;
}

function createBoundedAbortController(
  externalSignal: AbortSignal | undefined,
  timeoutMs: number,
): { controller: AbortController; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error('Aborted'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason ?? new Error('Aborted'));
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Timeout after ${timeoutMs}ms`));
  }, timeoutMs);

  const cleanup = () => {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };

  return {
    controller,
    cleanup,
    didTimeout: () => timedOut,
  };
}

function isDemoRecord(record: Record<string, unknown>): boolean {
  if (record.status === 'demo') return true;
  const provenance = record.provenance as Record<string, unknown> | undefined;
  if (provenance?.verificationStatus === 'demo-unverified') return true;
  if (provenance?.sourceId === 'synthetic-fixture-fallback') return true;
  return false;
}

export interface LookupLivePopupValuationParams {
  parcelId?: string | null;
  erfNo?: string | null;
  suburb?: string | null;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchLiveRecord?: typeof getLiveErfRecordById;
}

/**
 * Queries live City of Cape Town cadastre records for a parcel's official valuation.
 * Uses a short session cache, enforces AbortSignal cancellation, and fails closed
 * to `unknown` within `timeoutMs` (default 3000ms) — never inventing fallback values.
 */
export async function lookupLivePopupValuation({
  parcelId,
  erfNo,
  suburb,
  signal,
  timeoutMs = DEFAULT_POPUP_LOOKUP_TIMEOUT_MS,
  fetchLiveRecord = getLiveErfRecordById,
}: LookupLivePopupValuationParams): Promise<LiveValuationLookupResult> {
  if (signal?.aborted) {
    return { status: 'aborted', value: null, source: 'none' };
  }

  const lookupId = normalizeParcelIdentifier(parcelId) ?? normalizeParcelIdentifier(erfNo);
  const cacheKey = buildValuationCacheKey({ parcelId: lookupId, erfNo, suburb });
  if (!lookupId || !cacheKey) {
    return { status: 'unknown', value: null, source: 'none' };
  }

  const cached = popupValuationCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < SESSION_CACHE_TTL_MS) {
    return cached.value !== null
      ? { status: 'official', value: cached.value, source: 'live-coct' }
      : { status: 'unknown', value: null, source: 'none' };
  }
  if (cached) {
    popupValuationCache.delete(cacheKey);
  }

  const { controller, cleanup, didTimeout } = createBoundedAbortController(signal, timeoutMs);

  try {
    const lookupPromise = Promise.resolve(
      fetchLiveRecord(lookupId, {
        allowFallback: false,
        signal: controller.signal,
      }),
    );

    const abortPromise = new Promise<never>((_, reject) => {
      if (controller.signal.aborted) {
        reject(controller.signal.reason ?? new Error('Aborted'));
        return;
      }
      controller.signal.addEventListener(
        'abort',
        () => reject(controller.signal.reason ?? new Error('Aborted')),
        { once: true },
      );
    });

    const record = await Promise.race([lookupPromise, abortPromise]);

    if (signal?.aborted) {
      return { status: 'aborted', value: null, source: 'none' };
    }

    if (!record || typeof record !== 'object' || isDemoRecord(record as Record<string, unknown>)) {
      pruneCacheIfNeeded(popupValuationCache);
      popupValuationCache.set(cacheKey, { value: null, cachedAt: Date.now() });
      return { status: 'unknown', value: null, source: 'none' };
    }

    const recordObj = record as Record<string, unknown>;
    const verifiedValue =
      extractVerifiedValuation(recordObj.properties as Record<string, unknown> | undefined) ??
      extractVerifiedValuation(recordObj);

    pruneCacheIfNeeded(popupValuationCache);
    popupValuationCache.set(cacheKey, { value: verifiedValue, cachedAt: Date.now() });

    if (verifiedValue !== null) {
      return { status: 'official', value: verifiedValue, source: 'live-coct' };
    }
    return { status: 'unknown', value: null, source: 'none' };
  } catch {
    if (signal?.aborted && !didTimeout()) {
      return { status: 'aborted', value: null, source: 'none' };
    }
    // Fail closed on timeout or upstream error without caching transient failures.
    return { status: 'unknown', value: null, source: 'none' };
  } finally {
    cleanup();
  }
}

/**
 * Validates EPSG:4326 [lng, lat] bounds and rejects Null-Island [0, 0].
 */
export function hasValidParcelCoordinates(lng: unknown, lat: unknown): boolean {
  return isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4);
}

/**
 * Builds a coordinate-matched `/api/map/static-thumbnail` URL with a validated
 * EPSG:4326 bounding box (matching `src/utils/pdfGenerator.ts`), or null if
 * coordinates are invalid or on Null Island.
 */
export function buildCadastralThumbnailUrl(
  lng: number,
  lat: number,
  options?: { width?: number; height?: number; label?: string },
): string | null {
  if (!hasValidParcelCoordinates(lng, lat)) return null;

  const dLng = 0.005;
  const dLat = 0.0035;
  const minLng = Math.max(-180, lng - dLng);
  const maxLng = Math.min(180, lng + dLng);
  const minLat = Math.max(-90, lat - dLat);
  const maxLat = Math.min(90, lat + dLat);
  const bbox = `${minLng},${minLat},${maxLng},${maxLat}`;

  const width = options?.width ?? 600;
  const height = options?.height ?? 400;

  const params = new URLSearchParams({
    bbox,
    width: String(width),
    height: String(height),
  });
  if (options?.label) {
    params.set('label', options.label);
  }
  return `/api/map/static-thumbnail?${params.toString()}`;
}

export interface ProbeStreetViewAvailabilityOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
}

/**
 * Validates coordinates (EPSG:4326 & Null-Island guard) and probes
 * `/api/property/streetview-availability` with abort & timeout guards.
 */
export async function probeStreetViewAvailability(
  lng: number,
  lat: number,
  options: ProbeStreetViewAvailabilityOptions = {},
): Promise<StreetViewProbeResult> {
  if (!hasValidParcelCoordinates(lng, lat)) {
    return { status: 'invalid-coords' };
  }

  const { signal, timeoutMs = DEFAULT_POPUP_LOOKUP_TIMEOUT_MS, fetchFn = fetchWithAuthRetry } = options;

  if (signal?.aborted) {
    return { status: 'aborted' };
  }

  const coordKey = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  const cached = streetViewAvailabilityCache.get(coordKey);
  if (cached && Date.now() - cached.cachedAt < SESSION_CACHE_TTL_MS) {
    return cached.available ? { status: 'available' } : { status: 'unavailable' };
  }
  if (cached) {
    streetViewAvailabilityCache.delete(coordKey);
  }

  const { controller, cleanup, didTimeout } = createBoundedAbortController(signal, timeoutMs);

  try {
    const res = await fetchFn(
      `/api/property/streetview-availability?lat=${lat}&lng=${lng}`,
      { signal: controller.signal },
    );

    if (signal?.aborted) {
      return { status: 'aborted' };
    }

    if (!res.ok) {
      return { status: 'unavailable' };
    }

    const data = (await res.json()) as { available?: boolean } | null;
    const isAvailable = Boolean(data?.available);

    pruneCacheIfNeeded(streetViewAvailabilityCache);
    streetViewAvailabilityCache.set(coordKey, {
      available: isAvailable,
      cachedAt: Date.now(),
    });

    return isAvailable ? { status: 'available' } : { status: 'unavailable' };
  } catch {
    if (signal?.aborted && !didTimeout()) {
      return { status: 'aborted' };
    }
    return { status: 'unavailable' };
  } finally {
    cleanup();
  }
}

/**
 * Validates coordinates (EPSG:4326 & Null-Island guard) and probes
 * `/api/imagery/open-streetview` (Mapillary / KartaView CC BY-SA open imagery)
 * with abort & timeout guards. Never fabricates imagery when coverage is sparse.
 */
export async function probeOpenStreetImagery(
  lng: number,
  lat: number,
  options: ProbeStreetViewAvailabilityOptions = {},
): Promise<OpenStreetImageryResult> {
  if (!hasValidParcelCoordinates(lng, lat)) {
    return { status: 'invalid-coords' };
  }

  const { signal, timeoutMs = DEFAULT_POPUP_LOOKUP_TIMEOUT_MS, fetchFn = fetchWithAuthRetry } = options;

  if (signal?.aborted) {
    return { status: 'aborted' };
  }

  const coordKey = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  const cached = openStreetImageryCache.get(coordKey);
  if (cached && Date.now() - cached.cachedAt < SESSION_CACHE_TTL_MS) {
    return cached.result;
  }
  if (cached) {
    openStreetImageryCache.delete(coordKey);
  }

  const { controller, cleanup, didTimeout } = createBoundedAbortController(signal, timeoutMs);

  try {
    const res = await fetchFn(
      `/api/imagery/open-streetview?lat=${lat}&lng=${lng}`,
      { signal: controller.signal },
    );

    if (signal?.aborted) {
      return { status: 'aborted' };
    }

    if (!res.ok) {
      return { status: 'unavailable' };
    }

    const data = (await res.json()) as {
      available?: boolean;
      provider?: 'mapillary' | 'kartaview' | null;
      attribution?: string | null;
      images?: OpenStreetImageryItem[];
    } | null;

    const validImages = Array.isArray(data?.images)
      ? data.images.filter((img) => typeof img?.url === 'string' && img.url.startsWith('https://'))
      : [];

    const result: Extract<OpenStreetImageryResult, { status: 'available' | 'unavailable' }> =
      data?.available && validImages.length > 0 && (data.provider === 'mapillary' || data.provider === 'kartaview')
        ? {
            status: 'available',
            provider: data.provider,
            attribution:
              data.attribution ||
              (data.provider === 'mapillary'
                ? '© Mapillary contributors (CC BY-SA 4.0)'
                : '© KartaView contributors (CC BY-SA 4.0)'),
            images: validImages,
          }
        : { status: 'unavailable' };

    pruneCacheIfNeeded(openStreetImageryCache);
    openStreetImageryCache.set(coordKey, {
      result,
      cachedAt: Date.now(),
    });

    return result;
  } catch {
    if (signal?.aborted && !didTimeout()) {
      return { status: 'aborted' };
    }
    return { status: 'unavailable' };
  } finally {
    cleanup();
  }
}
