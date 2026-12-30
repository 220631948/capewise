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

import { robustFetch } from '../lib/robustFetch';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isValidLngLat,
} from '../utils/coordinateGuards';

export interface GeocodeResult {
  address: string;
  lat: number;
  lng: number;
  formattedAddress?: string;
  source: 'opencage' | 'nominatim';
  confidence?: number;
}

export interface GeocodeAddressOptions {
  /** When true, uses the public rate-limited Nominatim endpoint instead of the authenticated OpenCage route. */
  isGuest?: boolean;
  signal?: AbortSignal;
}

export interface GeocodeLookupResult {
  results: GeocodeResult[];
  rateLimited: boolean;
  authRequired: boolean;
  notice: string | null;
}

export const GUEST_GEOCODE_RATE_LIMIT_NOTICE =
  'Guest address lookup rate limit reached. Please wait a moment and try again, or sign in for higher limits.';

export const AUTH_GEOCODE_REQUIRED_NOTICE =
  'Sign in to search addresses and places by name.';

/**
 * Geocode an address to coordinates via the server-side geocoding proxy,
 * returning structured status for HTTP 429 (rate limit) and HTTP 401 (auth).
 */
export async function geocodeAddressWithStatus(
  address: string,
  options: GeocodeAddressOptions = {},
): Promise<GeocodeLookupResult> {
  const trimmed = address ? address.trim() : '';
  if (trimmed.length === 0) {
    return { results: [], rateLimited: false, authRequired: false, notice: null };
  }

  const endpoint = options.isGuest ? '/api/geocode/public/forward' : '/api/geocode/forward';

  try {
    const response = await robustFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: trimmed }),
      signal: options.signal,
    });

    if (response.status === 429) {
      return {
        results: [],
        rateLimited: true,
        authRequired: false,
        notice: GUEST_GEOCODE_RATE_LIMIT_NOTICE,
      };
    }

    if (response.status === 401) {
      return {
        results: [],
        rateLimited: false,
        authRequired: true,
        notice: AUTH_GEOCODE_REQUIRED_NOTICE,
      };
    }

    if (!response.ok) {
      return { results: [], rateLimited: false, authRequired: false, notice: null };
    }

    const data = (await response.json()) as {
      results?: GeocodeResult[];
      source?: string;
      cached?: boolean;
    };
    const rawResults = Array.isArray(data?.results) ? data.results : [];
    const validResults = rawResults.filter(
      (r) => r && isValidLngLat(Number(r.lng), Number(r.lat), NULL_ISLAND_EPSILON_EXACT),
    );

    return {
      results: validResults,
      rateLimited: false,
      authRequired: false,
      notice: null,
    };
  } catch (e) {
    if (
      options.signal?.aborted ||
      (e instanceof Error && e.name === 'AbortError') ||
      (typeof DOMException !== 'undefined' && e instanceof DOMException && e.name === 'AbortError')
    ) {
      throw e;
    }
    console.warn('Forward geocoding failed', e);
    return { results: [], rateLimited: false, authRequired: false, notice: null };
  }
}

/**
 * Geocode an address to coordinates via the server-side geocoding proxy.
 */
export async function geocodeAddress(
  address: string,
  options: GeocodeAddressOptions = {},
): Promise<GeocodeResult[]> {
  const { results } = await geocodeAddressWithStatus(address, options);
  return results;
}
