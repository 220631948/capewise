/**
 * ============================================================
 * FILE: src/server/services/selfHostedGeocoder.ts
 * PURPOSE:
 *   Unified client for CapeWise's self-hosted South African geocoder
 *   (Nominatim or Pelias). Routes all forward, reverse, and batch CSV
 *   geocoding exclusively to the internal endpoint with zero outbound
 *   requests to public OSM Nominatim or third-party geocoders.
 *
 * RESPONSIBILITIES:
 *   - Resolve SELF_HOSTED_GEOCODER_URL and SELF_HOSTED_GEOCODER_PROVIDER
 *     from process environment (or explicit test config).
 *   - Fail closed if configured URL points to public OSM Nominatim
 *     (nominatim.openstreetmap.org) or any disallowed public host.
 *   - Support both self-hosted Nominatim (/search, /reverse) and
 *     self-hosted Pelias (/v1/search, /v1/reverse) response formats.
 *   - Enforce South Africa scoping (countrycodes=za / boundary.country=ZAF)
 *     and validate all returned coordinates with EPSG:4326 + Null Island guards.
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side geocoding boundary consumed by geocodeRoutes.ts
 *   and csvEnrichmentService.ts.
 *
 * KEY ELEMENTS:
 *   - SelfHostedGeocoderConfig, SelfHostedGeocodeResult
 *   - isDisallowedPublicGeocoderHost(hostname)
 *   - resolveSelfHostedGeocoderConfig(overrides?)
 *   - forwardGeocodeSelfHosted(query, options?)
 *   - reverseGeocodeSelfHosted(lat, lng, options?)
 *
 * DEPENDENCIES:
 *   - ../../utils/coordinateGuards.ts (EPSG:4326 & Null Island rejection)
 *
 * DATA FLOW:
 *   Input: free-text South African address or validated [lat, lng] pair
 *   Output: normalized SelfHostedGeocodeResult[] with EPSG:4326 [lng, lat]
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace public nominatim.openstreetmap.org and
 *     third-party OpenCage calls with internal self-hosted geocoding.
 *
 * AI AGENT NOTES:
 *   - Never add a fallback to nominatim.openstreetmap.org or any external
 *     third-party geocoder; POPIA data-residency requires internal-only routing.
 *   - Always validate returned coordinates before returning them.
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_EXACT,
  isValidLngLat as isValidLngLatGuard,
} from '../../utils/coordinateGuards.ts';

export type SelfHostedGeocoderProvider = 'nominatim' | 'pelias';

export interface SelfHostedGeocoderConfig {
  baseUrl: string;
  provider: SelfHostedGeocoderProvider;
  token: string | null;
  userAgent: string;
  timeoutMs: number;
}

export interface SelfHostedGeocodeResult {
  address: string;
  lat: number;
  lng: number;
  source: 'self-hosted-geocoder';
  confidence?: number;
}

export interface SelfHostedGeocodeOptions {
  limit?: number;
  timeoutMs?: number;
  config?: Partial<SelfHostedGeocoderConfig>;
  fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_USER_AGENT = 'CapeWise-Internal-Geocoder-Client/1.0';
const DISALLOWED_PUBLIC_GEOCODER_HOSTS = new Set([
  'nominatim.openstreetmap.org',
  'api.opencagedata.com',
  'maps.googleapis.com',
]);

/**
 * Returns true if the hostname is a disallowed external public geocoding host.
 * Prevents accidental misconfiguration from leaking South African addresses
 * to public OSM Nominatim or third-party geocoding APIs.
 */
export function isDisallowedPublicGeocoderHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!normalized) return true;
  if (DISALLOWED_PUBLIC_GEOCODER_HOSTS.has(normalized)) return true;
  if (normalized.endsWith('.nominatim.openstreetmap.org')) return true;
  if (normalized.endsWith('.openstreetmap.org')) return true;
  return false;
}

/**
 * Resolves and validates the self-hosted geocoder configuration.
 * Throws a structured Error if unconfigured or pointing to a disallowed public host.
 */
export function resolveSelfHostedGeocoderConfig(
  overrides?: Partial<SelfHostedGeocoderConfig>,
): SelfHostedGeocoderConfig {
  const rawBaseUrl = (overrides?.baseUrl ?? process.env.SELF_HOSTED_GEOCODER_URL ?? '').trim();
  if (!rawBaseUrl) {
    throw new Error(
      'SELF_HOSTED_GEOCODER_URL is not configured. Configure the internal South African geocoder endpoint.',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl);
  } catch {
    throw new Error(`Invalid SELF_HOSTED_GEOCODER_URL: "${rawBaseUrl}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported geocoder protocol: ${parsed.protocol}`);
  }

  if (isDisallowedPublicGeocoderHost(parsed.hostname)) {
    throw new Error(
      `Disallowed external geocoder host "${parsed.hostname}". Public OSM Nominatim and third-party geocoders are disabled.`,
    );
  }

  const rawProvider = (overrides?.provider ?? process.env.SELF_HOSTED_GEOCODER_PROVIDER ?? 'nominatim')
    .trim()
    .toLowerCase();
  const provider: SelfHostedGeocoderProvider = rawProvider === 'pelias' ? 'pelias' : 'nominatim';

  const rawToken = overrides?.token !== undefined
    ? overrides.token
    : (process.env.SELF_HOSTED_GEOCODER_TOKEN ?? null);
  const token = rawToken && rawToken.trim().length > 0 ? rawToken.trim() : null;

  const userAgent =
    (overrides?.userAgent ?? process.env.SELF_HOSTED_GEOCODER_USER_AGENT ?? DEFAULT_USER_AGENT).trim() ||
    DEFAULT_USER_AGENT;

  const envTimeout = Number(process.env.SELF_HOSTED_GEOCODER_TIMEOUT_MS);
  const timeoutMs =
    overrides?.timeoutMs ??
    (Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : DEFAULT_TIMEOUT_MS);

  return {
    baseUrl: parsed.toString().replace(/\/+$/, ''),
    provider,
    token,
    userAgent,
    timeoutMs,
  };
}

function buildHeaders(config: SelfHostedGeocoderConfig): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': config.userAgent,
  };
  if (config.token) {
    headers.Authorization = `Bearer ${config.token}`;
  }
  return headers;
}

async function fetchJson(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const response = await fetchImpl(url, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Self-hosted geocoder HTTP ${response.status}`);
  }
  return JSON.parse(text);
}

function clampConfidence(value: unknown): number | undefined {
  if (value == null || value === '') return undefined;
  const num = Number(value);
  if (!Number.isFinite(num)) return undefined;
  return Math.min(1, Math.max(0, num));
}

function normalizeNominatimResults(data: unknown, maxResults: number): SelfHostedGeocodeResult[] {
  const results: SelfHostedGeocodeResult[] = [];
  const items = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && !('error' in data)
      ? [data]
      : [];

  for (const raw of items.slice(0, maxResults)) {
    const item = raw as {
      lat?: string | number;
      lon?: string | number;
      display_name?: string;
      importance?: unknown;
    };
    const lat = Number(item?.lat);
    const lng = Number(item?.lon);
    if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) continue;
    const confidence = clampConfidence(item.importance);
    results.push({
      address: typeof item.display_name === 'string' ? item.display_name : '',
      lat,
      lng,
      source: 'self-hosted-geocoder',
      ...(confidence !== undefined ? { confidence } : {}),
    });
  }
  return results;
}

function normalizePeliasResults(data: unknown, maxResults: number): SelfHostedGeocodeResult[] {
  const results: SelfHostedGeocodeResult[] = [];
  const features = (data as { features?: unknown[] } | null)?.features;
  if (!Array.isArray(features)) return results;

  for (const raw of features.slice(0, maxResults)) {
    const feat = raw as {
      geometry?: { coordinates?: [number, number] };
      properties?: { label?: string; name?: string; confidence?: unknown };
    };
    const coords = feat?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) continue;
    const address = feat.properties?.label || feat.properties?.name || '';
    const confidence = clampConfidence(feat.properties?.confidence);
    results.push({
      address,
      lat,
      lng,
      source: 'self-hosted-geocoder',
      ...(confidence !== undefined ? { confidence } : {}),
    });
  }
  return results;
}

/**
 * Forward-geocodes a South African address exclusively against the self-hosted geocoder.
 */
export async function forwardGeocodeSelfHosted(
  query: string,
  options?: SelfHostedGeocodeOptions,
): Promise<SelfHostedGeocodeResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const config = resolveSelfHostedGeocoderConfig(options?.config);
  const limit = Math.min(Math.max(options?.limit ?? 5, 1), 10);
  const timeoutMs = options?.timeoutMs ?? config.timeoutMs;
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;

  if (config.provider === 'pelias') {
    const url = new URL(`${config.baseUrl}/v1/search`);
    url.searchParams.set('text', trimmed);
    url.searchParams.set('size', String(limit));
    url.searchParams.set('boundary.country', 'ZAF');
    const data = await fetchJson(url.toString(), buildHeaders(config), timeoutMs, fetchImpl);
    return normalizePeliasResults(data, limit);
  }

  const url = new URL(`${config.baseUrl}/search`);
  url.searchParams.set('q', trimmed);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('countrycodes', 'za');
  url.searchParams.set('accept-language', 'en');
  const data = await fetchJson(url.toString(), buildHeaders(config), timeoutMs, fetchImpl);
  return normalizeNominatimResults(data, limit);
}

/**
 * Reverse-geocodes a validated EPSG:4326 (lat, lng) coordinate exclusively against
 * the self-hosted geocoder.
 */
export async function reverseGeocodeSelfHosted(
  lat: number,
  lng: number,
  options?: SelfHostedGeocodeOptions,
): Promise<SelfHostedGeocodeResult | null> {
  if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
    return null;
  }

  const config = resolveSelfHostedGeocoderConfig(options?.config);
  const timeoutMs = options?.timeoutMs ?? config.timeoutMs;
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;

  if (config.provider === 'pelias') {
    const url = new URL(`${config.baseUrl}/v1/reverse`);
    url.searchParams.set('point.lat', String(lat));
    url.searchParams.set('point.lon', String(lng));
    url.searchParams.set('size', '1');
    url.searchParams.set('boundary.country', 'ZAF');
    const data = await fetchJson(url.toString(), buildHeaders(config), timeoutMs, fetchImpl);
    const results = normalizePeliasResults(data, 1);
    return results[0] ?? null;
  }

  const url = new URL(`${config.baseUrl}/reverse`);
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lon', String(lng));
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('accept-language', 'en');
  const data = await fetchJson(url.toString(), buildHeaders(config), timeoutMs, fetchImpl);
  const results = normalizeNominatimResults(data, 1);
  return results[0] ?? null;
}
