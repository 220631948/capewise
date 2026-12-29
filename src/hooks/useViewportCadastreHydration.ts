/**
 * ============================================================
 * FILE: src/hooks/useViewportCadastreHydration.ts
 * PURPOSE:
 *   Debounced map viewport hydration hook that queries the allowlisted
 *   `/api/cct-cadastre` proxy at zoom >= 14 and validates/hydrates visible
 *   Cape Town parcels into IndexedDB off the main thread via
 *   `cadastreHydrationWorker.ts`.
 *
 * RESPONSIBILITIES:
 *   - Gate viewport hydration strictly to zoom >= 14 and valid EPSG:4326
 *     bounding boxes inside CAPE_TOWN_BBOX (rejecting Null Island [0, 0]).
 *   - Debounce viewport movement and abort stale in-flight requests via
 *     AbortController.
 *   - Deduplicate recently synced quantized viewport cells within the
 *     15-minute CoCT ODP session cache TTL.
 *   - Convert GeoJSON responses into CadastreSeedInput records and hydrate
 *     them via hydrateLiveCadastreRecords (live_synced_cache provenance).
 *
 * ARCHITECTURE ROLE:
 *   Background cache-warming hook consumed by MapPage so suburbs and parcels
 *   inspected by the user become available for offline search and comparables.
 *
 * KEY ELEMENTS:
 *   - MIN_VIEWPORT_HYDRATION_ZOOM (14)
 *   - buildViewportCadastreProxyUrl()
 *   - hydrateViewportCadastreBBox()
 *   - useViewportCadastreHydration()
 *
 * DEPENDENCIES:
 *   - @/services/offlineCadastreService (CAPE_TOWN_BBOX, DEFAULT_OFFLINE_CACHE_TTL_MS,
 *     geoJsonFeaturesToCadastreSeeds, hydrateLiveCadastreRecords, validateCapeTownLngLat)
 *   - @/utils/apiConfig (getApiBaseUrl)
 *
 * DATA FLOW:
 *   Input:  Viewport bbox [minLng, minLat, maxLng, maxLat] (EPSG:4326) & zoom
 *   Output: Validated live_synced_cache records hydrated into IndexedDB
 *
 * AI AGENT NOTES:
 *   - Respects COCT_COMMERCIAL_CLEARANCE_APPROVED=false: only caches parcels
 *     actively inspected in the user's map viewport (never bulk redistribution).
 *   - Strictly EPSG:4326 [longitude, latitude] order with Null-Island rejection.
 * ============================================================
 */

import { useEffect, useRef } from 'react';
import {
  CAPE_TOWN_BBOX,
  DEFAULT_OFFLINE_CACHE_TTL_MS,
  geoJsonFeaturesToCadastreSeeds,
  hydrateLiveCadastreRecords,
  validateCapeTownLngLat,
} from '@/services/offlineCadastreService';
import { getApiBaseUrl } from '@/utils/apiConfig';
import {
  COCT_PROPERTY_FIELD,
  buildCoctPropertyOutFields,
  type CoctPropertyField,
} from '@/config/coctPropertySchema';
import { assertNoArcGisError } from '@/utils/arcgisErrorGuard';

export const MIN_VIEWPORT_HYDRATION_ZOOM = 14;
export const DEFAULT_VIEWPORT_HYDRATION_DEBOUNCE_MS = 1000;
export const VIEWPORT_HYDRATION_MAX_RECORDS = 100;

export const VIEWPORT_PARCEL_OUT_FIELD_LIST: readonly CoctPropertyField[] = [
  COCT_PROPERTY_FIELD.OBJECTID,
  COCT_PROPERTY_FIELD.SL_LAND_PRCL_KEY,
  COCT_PROPERTY_FIELD.SG26_CODE,
  COCT_PROPERTY_FIELD.PRTY_NMBR,
  COCT_PROPERTY_FIELD.ZONING,
  COCT_PROPERTY_FIELD.STR_NAME,
  COCT_PROPERTY_FIELD.ADR_NO,
  COCT_PROPERTY_FIELD.ADR_NO_SFX,
  COCT_PROPERTY_FIELD.LU_STR_NAME_TYPE,
  COCT_PROPERTY_FIELD.OFC_SBRB_NAME,
  COCT_PROPERTY_FIELD.LU_LGL_STS_DSCR,
  COCT_PROPERTY_FIELD.Shape__Area,
] as const;

export const VIEWPORT_PARCEL_OUT_FIELDS = buildCoctPropertyOutFields(VIEWPORT_PARCEL_OUT_FIELD_LIST);

export type ViewportBBoxTuple = [number, number, number, number];

export interface UseViewportCadastreHydrationParams {
  bbox: ViewportBBoxTuple | null;
  zoom: number;
  enabled?: boolean;
  debounceMs?: number;
  fetcher?: typeof fetch;
}

export function isValidViewportBBox(bbox: ViewportBBoxTuple | null | undefined): bbox is ViewportBBoxTuple {
  if (!Array.isArray(bbox) || bbox.length !== 4) return false;
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (![minLng, minLat, maxLng, maxLat].every((v) => typeof v === 'number' && Number.isFinite(v))) {
    return false;
  }
  if (minLng >= maxLng || minLat >= maxLat) return false;
  // Clamp overlap check against Cape Town BBox and reject Null Island center
  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (!validateCapeTownLngLat(centerLng, centerLat).valid) return false;

  const overlapsCapeTown =
    maxLng >= CAPE_TOWN_BBOX.minLng &&
    minLng <= CAPE_TOWN_BBOX.maxLng &&
    maxLat >= CAPE_TOWN_BBOX.minLat &&
    minLat <= CAPE_TOWN_BBOX.maxLat;
  return overlapsCapeTown;
}

export function quantizeViewportBBoxKey(bbox: ViewportBBoxTuple): string {
  // Quantize to ~300m grid cells (0.003 deg) so tiny pans do not re-fetch identical parcels
  const q = (n: number) => (Math.round(n / 0.003) * 0.003).toFixed(3);
  return `${q(bbox[0])},${q(bbox[1])},${q(bbox[2])},${q(bbox[3])}`;
}

export function buildViewportCadastreProxyUrl(
  bbox: ViewportBBoxTuple,
  options: { maxRecords?: number; apiBaseUrl?: string } = {}
): string {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  const maxRecords = options.maxRecords ?? VIEWPORT_HYDRATION_MAX_RECORDS;
  const baseUrl = (options.apiBaseUrl ?? getApiBaseUrl() ?? '').replace(/\/+$/, '');
  const params = new URLSearchParams({
    upstream: 'parcels',
    f: 'geojson',
    geometryType: 'esriGeometryEnvelope',
    geometry: `${minLng.toFixed(6)},${minLat.toFixed(6)},${maxLng.toFixed(6)},${maxLat.toFixed(6)}`,
    inSR: '4326',
    outSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: VIEWPORT_PARCEL_OUT_FIELDS,
    returnGeometry: 'true',
    resultRecordCount: String(maxRecords),
  });
  return `${baseUrl}/api/cct-cadastre/query?${params.toString()}`;
}

/**
 * Fetches visible parcels for a validated Cape Town viewport bbox via `/api/cct-cadastre`
 * and hydrates them into IndexedDB off the main thread.
 */
export async function hydrateViewportCadastreBBox(
  bbox: ViewportBBoxTuple,
  zoom: number,
  options: {
    fetcher?: typeof fetch;
    signal?: AbortSignal;
    useWorker?: boolean;
    apiBaseUrl?: string;
  } = {}
): Promise<number> {
  if (zoom < MIN_VIEWPORT_HYDRATION_ZOOM) return 0;
  if (!isValidViewportBBox(bbox)) return 0;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;

  const fetcherFn = options.fetcher ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetcherFn) return 0;

  const url = buildViewportCadastreProxyUrl(bbox, { apiBaseUrl: options.apiBaseUrl });
  const response = await fetcherFn(url, {
    method: 'GET',
    headers: { Accept: 'application/json, application/geo+json' },
    signal: options.signal,
  });
  if (!response.ok) return 0;

  const payload = (await response.json()) as { features?: unknown[]; fallback?: boolean; error?: unknown } | null;
  assertNoArcGisError(payload);
  if (!payload || payload.fallback || !Array.isArray(payload.features) || payload.features.length === 0) {
    return 0;
  }

  const syncedAt = Date.now();
  const seeds = geoJsonFeaturesToCadastreSeeds(payload.features, { syncedAt });
  if (seeds.length === 0) return 0;

  return hydrateLiveCadastreRecords(seeds, {
    shardKey: `viewport:${quantizeViewportBBoxKey(bbox)}`,
    useWorker: options.useWorker,
    syncedAt,
  });
}

/**
 * React hook that debounces map viewport changes at zoom >= 14 and hydrates
 * visible parcels into IndexedDB via the `/api/cct-cadastre` proxy.
 */
export function useViewportCadastreHydration({
  bbox,
  zoom,
  enabled = true,
  debounceMs = DEFAULT_VIEWPORT_HYDRATION_DEBOUNCE_MS,
  fetcher,
}: UseViewportCadastreHydrationParams): void {
  const syncedCellsRef = useRef<Map<string, number>>(new Map());
  const west = bbox?.[0];
  const south = bbox?.[1];
  const east = bbox?.[2];
  const north = bbox?.[3];

  useEffect(() => {
    if (!enabled) return;
    if (zoom < MIN_VIEWPORT_HYDRATION_ZOOM) return;
    if (
      west === undefined ||
      south === undefined ||
      east === undefined ||
      north === undefined
    ) {
      return;
    }
    const currentBBox: ViewportBBoxTuple = [west, south, east, north];
    if (!isValidViewportBBox(currentBBox)) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const cellKey = quantizeViewportBBoxKey(currentBBox);
    const lastSyncedAt = syncedCellsRef.current.get(cellKey);
    if (lastSyncedAt !== undefined && Date.now() - lastSyncedAt < DEFAULT_OFFLINE_CACHE_TTL_MS) {
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      void hydrateViewportCadastreBBox(currentBBox, zoom, {
        fetcher,
        signal: controller.signal,
      })
        .then((count) => {
          if (count > 0 && !controller.signal.aborted) {
            syncedCellsRef.current.set(cellKey, Date.now());
            // Keep cell tracking map bounded
            if (syncedCellsRef.current.size > 200) {
              const oldest = syncedCellsRef.current.keys().next().value;
              if (oldest !== undefined) syncedCellsRef.current.delete(oldest);
            }
          }
        })
        .catch(() => {
          // Non-blocking background hydration: ignore aborted or transient network errors
        });
    }, debounceMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [west, south, east, north, zoom, enabled, debounceMs, fetcher]);
}
