/**
 * ============================================================
 * FILE: src/services/geocodingService.ts
 * PURPOSE:
 *   Client geocoding wrapper that delegates to the server-side
 *   /api/geocode/* Express routes. All geocoder API keys (OpenCage)
 *   live server-side only; the browser never sees them.
 *
 * RESPONSIBILITIES:
 *   - Forward geocode: address text -> up to 5 GeocodeResult candidates via POST /api/geocode/forward.
 *   - Surface structured server errors (validation 400, auth 401, quota 429, upstream 502).
 *   - Coordinates are returned as EPSG:4326 [lng, lat]; consumers must not reorder.
 *
 * ARCHITECTURE ROLE:
 *   Thin client boundary over the server geocoding proxy. Replaces the previous
 *   client-side OpenCage/Nominatim direct calls that read VITE_OPENCAGE_API_KEY
 *   in the browser (a key-exposure violation of AGENTS.md -> "Security, Roles & Tenancy").
 *
 * KEY ELEMENTS:
 *   - GeocodeResult: output shape (address, lat, lng, source, confidence).
 *   - geocodeAddress(address, options): POST /api/geocode/forward with optional AbortSignal.
 *
 * DEPENDENCIES:
 *   - ../lib/robustFetch (fetchJson)
 *   - The Express /api/geocode/* routes (server-side OPENCAGE_API_KEY).
 *
 * DATA FLOW:
 *   Input: Address string and optional `{ signal?: AbortSignal }`.
 *   Output: GeocodeResult[]; empty array when all providers fail or input is empty; rethrows AbortError on cancellation.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added optional `{ signal?: AbortSignal }` parameter to `geocodeAddress`
 *     and rethrew `AbortError` instead of warning and returning `[]`.
 *   - 2026-12-26: Removed dead reverseGeocode export.
 *   - 2026-11-06: Rewrote to call /api/geocode/* server routes; removed
 *     client-side OPENCAGE_API_KEY, circuit breaker, and direct Nominatim calls.
 *   - No client-side retry/circuit breaker; the server route handles upstream fallback.
 *
 * AI AGENT NOTES:
 *   - Do not reintroduce VITE_OPENCAGE_API_KEY reads here.
 *   - The fetch interceptor in src/utils/apiConfig.ts rewrites /api/* to the
 *     backend and attaches the Firebase ID token; no manual auth header needed.
 *   - Keep User-Agent concerns server-side (Nominatim policy handled in route).
 */

import { fetchJson } from '../lib/robustFetch';

export interface GeocodeResult {
  address: string;
  lat: number;
  lng: number;
  formattedAddress?: string;
  source: 'cct-cadastre' | 'opencage' | 'nominatim';
  confidence?: number;
}

/**
 * Geocode an address to coordinates via the server-side geocoding proxy.
 */
export async function geocodeAddress(
  address: string,
  options: { signal?: AbortSignal } = {},
): Promise<GeocodeResult[]> {
  if (!address || address.trim().length === 0) {
    return [];
  }

  try {
    const data = await fetchJson<{ results: GeocodeResult[]; source?: string; cached?: boolean }>(
      '/api/geocode/forward',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: address.trim() }),
        signal: options.signal,
      },
    );
    return data?.results ?? [];
  } catch (e) {
    if (
      options.signal?.aborted ||
      (e instanceof Error && e.name === 'AbortError') ||
      (typeof DOMException !== 'undefined' && e instanceof DOMException && e.name === 'AbortError')
    ) {
      throw e;
    }
    console.warn('Forward geocoding failed', e);
    return [];
  }
}
