/**
 * ============================================================
 * FILE: src/server/services/geocodingAdapter.ts
 * PURPOSE:
 *   Provider-agnostic server-side geocoding adapter for CapeWise.
 *   Routes forward and reverse geocoding requests through OpenCage
 *   and/or a configured private or commercial Nominatim-compatible
 *   endpoint (GEOCODER_NOMINATIM_BASE_URL), eliminating all default
 *   runtime traffic to public nominatim.openstreetmap.org.
 *
 * RESPONSIBILITIES:
 *   - Resolve and validate server-side geocoding provider configuration.
 *   - Reject nominatim.openstreetmap.org in production mode (NODE_ENV=production).
 *   - Fail closed with GeocoderConfigurationError (HTTP 503) when no valid
 *     geocoding provider is configured.
 *   - Enforce EPSG:4326 bounds and Null-Island [0, 0] rejection before every
 *     upstream reverse call and on every returned coordinate.
 *   - Normalize OpenCage and Nominatim-compatible responses into GeocodeResult
 *     and OSM-compatible metadata records without breaking existing schemas.
 *   - Expose dynamic egress host computation for agent-core tools.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TypeScript server geocoding boundary consumed by:
 *   - src/server/routes/geocodeRoutes.ts
 *   - src/server/services/csvEnrichmentService.ts
 *   - server.ts, src/server/routes/agentStreamRoutes.ts, and
 *     src/mcp/capewiseMcpServer.ts (via createAgentGeocoderAdapter injected
 *     into AgentEngineDeps.geocoder)
 *   Intentionally free of Express and Firebase imports.
 *
 * KEY ELEMENTS:
 *   - GeocoderConfigurationError (code, statusCode = 503)
 *   - resolveGeocoderConfig(env?)
 *   - getConfiguredGeocoderEgressHosts(env?)
 *   - getGeocoderUserAgent(env?)
 *   - forwardGeocode(options)
 *   - reverseGeocode(options)
 *   - createAgentGeocoderAdapter(options?)
 *
 * DEPENDENCIES:
 *   - ../../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *   - ./openCageConfig (getOpenCageKey)
 *
 * DATA FLOW:
 *   Input: Forward query string or validated EPSG:4326 [lng, lat] pair + options.
 *   Output: Normalized GeocodingResponse with GeocodeResult[] and OSM metadata.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to replace all public nominatim.openstreetmap.org
 *     fallback paths with OpenCage + configurable private/commercial Nominatim.
 *
 * AI AGENT NOTES:
 *   - Never default to https://nominatim.openstreetmap.org.
 *   - Never import this module from browser/client bundles.
 *   - Preserve OpenStreetMap ODbL attribution for Nominatim and OpenCage results.
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_EXACT,
  isValidLngLat as isValidLngLatGuard,
} from '../../utils/coordinateGuards';
import { getOpenCageKey } from './openCageConfig';
import {
  getNominatimUserAgent,
  reverseNominatim,
  searchNominatim,
  type NominatimPersistentCache,
} from '../../services/geocoding/nominatimGateway';
import { readBoundedJson } from '../../agent-core/tools/boundedFetch';
import {
  createToolEgressFetch,
  isCloudMetadataOrLinkLocalHost,
} from '../../agent-core/security/egressGuard';
import type { AgentGeocoderAdapter, HostResolver } from '../../agent-core/types';

export const PUBLIC_NOMINATIM_HOST = 'nominatim.openstreetmap.org';
export const DEFAULT_OPENCAGE_BASE_URL = 'https://api.opencagedata.com/geocode/v1/json';
const DEFAULT_TIMEOUT_MS = 8000;
const AGENT_GEOCODER_TIMEOUT_MS = 15000;
const DEFAULT_AGENT_GEOCODER_REFERER = 'https://capewise-fd-dev.web.app';
const DEFAULT_LIMIT = 5;

export type GeocoderProviderKind = 'opencage' | 'nominatim';

export type GeocoderConfigErrorCode =
  | 'GEOCODER_NOT_CONFIGURED'
  | 'PUBLIC_NOMINATIM_FORBIDDEN'
  | 'INVALID_GEOCODER_URL';

export class GeocoderConfigurationError extends Error {
  readonly code: GeocoderConfigErrorCode;
  readonly statusCode = 503;

  constructor(code: GeocoderConfigErrorCode, message: string) {
    super(message);
    this.name = 'GeocoderConfigurationError';
    this.code = code;
  }
}

export interface GeocodeResult {
  address: string;
  lat: number;
  lng: number;
  source: GeocoderProviderKind;
  confidence?: number;
}

export interface GeocoderOsmMetadata {
  placeId?: number;
  osmType: string;
  osmId: number;
  category: string;
  type: string;
  importance?: number;
}

export interface GeocoderRecord extends GeocodeResult {
  osm: GeocoderOsmMetadata;
}

export interface ResolvedNominatimEndpoint {
  baseUrl: string;
  hostname: string;
  apiKey: string | null;
}

export interface ResolvedOpenCageEndpoint {
  baseUrl: string;
  hostname: string;
  apiKey: string;
}

export interface ResolvedGeocoderConfig {
  isProduction: boolean;
  primaryProvider: GeocoderProviderKind;
  openCage: ResolvedOpenCageEndpoint | null;
  nominatim: ResolvedNominatimEndpoint | null;
  providerOrder: GeocoderProviderKind[];
}

export interface GeocodingExecutionOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  isOpenCageInCooldown?: () => boolean;
  onOpenCageFailure?: (err: unknown) => void;
  onProviderError?: (provider: GeocoderProviderKind, err: unknown) => void;
  readJson?: <T>(res: Response, label: string) => Promise<T>;
  maxResponseBytes?: number;
  persistentCache?: NominatimPersistentCache | null;
  referer?: string;
  userAgent?: string;
}

export interface ForwardGeocodeOptions extends GeocodingExecutionOptions {
  query: string;
  limit?: number;
  countryCode?: string;
}

export interface ReverseGeocodeOptions extends GeocodingExecutionOptions {
  lat: number;
  lng: number;
}

export interface GeocodingResponse {
  results: GeocoderRecord[];
  source: GeocoderProviderKind;
  providerBaseUrl: string;
}

interface OpenCageResultItem {
  geometry?: { lat?: number; lng?: number };
  formatted?: string;
  address?: string;
  confidence?: unknown;
  components?: { _category?: string; _type?: string };
  annotations?: { OSM?: { url?: string } };
}

interface NominatimResultItem {
  place_id?: unknown;
  osm_type?: unknown;
  osm_id?: unknown;
  lat?: unknown;
  lon?: unknown;
  display_name?: string;
  address?: { formatted?: string };
  category?: unknown;
  class?: unknown;
  type?: unknown;
  importance?: unknown;
  error?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isAbortError = (err: unknown): boolean =>
  (err instanceof Error && err.name === 'AbortError') ||
  (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError');

const clampConfidence = (value: unknown): number | undefined => {
  if (value == null || value === '') return undefined;
  const num = Number(value);
  if (!Number.isFinite(num)) return undefined;
  return Math.min(1, Math.max(0, num));
};

/**
 * Returns true if the supplied URL or hostname targets the public OSM
 * Foundation Nominatim server (`nominatim.openstreetmap.org`).
 */
export function isPublicNominatimHost(urlOrHost: string): boolean {
  const trimmed = urlOrHost.trim().toLowerCase();
  if (!trimmed) return false;
  let hostname: string;
  if (trimmed.includes('://')) {
    try {
      hostname = new URL(trimmed).hostname.toLowerCase();
    } catch {
      const afterScheme = trimmed.slice(trimmed.indexOf('://') + 3);
      const authority = afterScheme.split(/[/?#]/)[0];
      const hostPort = authority.includes('@')
        ? authority.slice(authority.lastIndexOf('@') + 1)
        : authority;
      hostname = hostPort.split(':')[0];
    }
  } else {
    hostname = trimmed.split(/[/?#]/)[0].split(':')[0];
  }
  const normalized = hostname.replace(/\.+$/, '');
  return normalized === PUBLIC_NOMINATIM_HOST;
}

/**
 * Builds an identifying User-Agent header for geocoding requests using
 * configurable server environment variables (never a placeholder email).
 */
export function getGeocoderUserAgent(env: NodeJS.ProcessEnv = process.env): string {
  return getNominatimUserAgent(env);
}

function readOpenCageKeyFromEnv(env: NodeJS.ProcessEnv): string | null {
  if (env === process.env) {
    return getOpenCageKey();
  }
  const key = env.OPENCAGE_API_KEY || env.GEOCODING_API_KEY;
  if (!key) return null;
  const trimmed = key.trim();
  const normalized = trimmed.toLowerCase();
  if (
    normalized.length <= 10 ||
    normalized.includes('your_') ||
    normalized.includes('placeholder') ||
    normalized.includes('dummy')
  ) {
    return null;
  }
  return trimmed;
}

/**
 * Parses a comma-separated host allowlist from environment configuration,
 * normalizing to lowercase without trailing dots and unconditionally
 * excluding cloud metadata and link-local addresses.
 */
export function parseGeocoderHostAllowlist(raw?: string): string[] {
  if (!raw) return [];
  const hosts: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const normalized = part.trim().toLowerCase().replace(/\.+$/, '');
    if (!normalized || seen.has(normalized)) continue;
    if (isCloudMetadataOrLinkLocalHost(normalized)) continue;
    seen.add(normalized);
    hosts.push(normalized);
  }
  return hosts;
}

/**
 * Returns explicitly allowlisted internal/private geocoder hostnames from
 * `GEOCODER_ALLOWED_PRIVATE_HOSTS`. Never includes cloud metadata or
 * link-local hosts.
 */
export function getAllowedGeocoderPrivateHosts(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  return parseGeocoderHostAllowlist(env.GEOCODER_ALLOWED_PRIVATE_HOSTS);
}

/**
 * Returns explicitly allowlisted cleartext `http:` geocoder hostnames from
 * `GEOCODER_ALLOWED_HTTP_HOSTS`. Never includes cloud metadata or
 * link-local hosts.
 */
export function getAllowedGeocoderHttpHosts(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  return parseGeocoderHostAllowlist(env.GEOCODER_ALLOWED_HTTP_HOSTS);
}

export function parseValidatedBaseUrl(
  raw: string,
  envVarName: string,
  env: NodeJS.ProcessEnv = process.env,
): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new GeocoderConfigurationError(
      'INVALID_GEOCODER_URL',
      `${envVarName} is not a valid absolute URL.`,
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new GeocoderConfigurationError(
      'INVALID_GEOCODER_URL',
      `${envVarName} must use http: or https: protocol.`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new GeocoderConfigurationError(
      'INVALID_GEOCODER_URL',
      `${envVarName} must not include embedded credentials.`,
    );
  }
  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (isCloudMetadataOrLinkLocalHost(hostname)) {
    throw new GeocoderConfigurationError(
      'INVALID_GEOCODER_URL',
      `${envVarName} must not target cloud metadata or link-local address "${hostname}".`,
    );
  }
  if (env.NODE_ENV === 'production' && parsed.protocol === 'http:') {
    const allowedHttpHosts = new Set(getAllowedGeocoderHttpHosts(env));
    if (!allowedHttpHosts.has(hostname)) {
      throw new GeocoderConfigurationError(
        'INVALID_GEOCODER_URL',
        `${envVarName} must use https: in production unless "${hostname}" is explicitly allowlisted via GEOCODER_ALLOWED_HTTP_HOSTS.`,
      );
    }
  }
  return parsed;
}

/**
 * Resolves the active server-side geocoding provider configuration.
 * Throws GeocoderConfigurationError (HTTP 503) if:
 * - `GEOCODER_NOMINATIM_BASE_URL` points to `nominatim.openstreetmap.org` in production
 * - `GEOCODER_NOMINATIM_BASE_URL` or `GEOCODER_OPENCAGE_BASE_URL` is malformed
 * - No valid commercial or private geocoding provider is configured
 */
export function resolveGeocoderConfig(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedGeocoderConfig {
  const isProduction = env.NODE_ENV === 'production';

  let openCage: ResolvedOpenCageEndpoint | null = null;
  const openCageKey = readOpenCageKeyFromEnv(env);
  if (openCageKey) {
    const rawOpenCageUrl = env.GEOCODER_OPENCAGE_BASE_URL?.trim() || DEFAULT_OPENCAGE_BASE_URL;
    const parsedOpenCage = parseValidatedBaseUrl(rawOpenCageUrl, 'GEOCODER_OPENCAGE_BASE_URL', env);
    openCage = {
      baseUrl: parsedOpenCage.toString().replace(/\/+$/, ''),
      hostname: parsedOpenCage.hostname.toLowerCase(),
      apiKey: openCageKey,
    };
  }

  let nominatim: ResolvedNominatimEndpoint | null = null;
  const rawNominatimEnvName = env.GEOCODER_NOMINATIM_BASE_URL?.trim()
    ? 'GEOCODER_NOMINATIM_BASE_URL'
    : 'NOMINATIM_BASE_URL';
  const rawNominatimUrl =
    env.GEOCODER_NOMINATIM_BASE_URL?.trim() || env.NOMINATIM_BASE_URL?.trim();
  if (rawNominatimUrl) {
    const parsedNominatim = parseValidatedBaseUrl(rawNominatimUrl, rawNominatimEnvName, env);
    if (isProduction && isPublicNominatimHost(parsedNominatim.hostname)) {
      throw new GeocoderConfigurationError(
        'PUBLIC_NOMINATIM_FORBIDDEN',
        'Public nominatim.openstreetmap.org is prohibited in production. Configure OPENCAGE_API_KEY or a private/commercial GEOCODER_NOMINATIM_BASE_URL.',
      );
    }
    const rawApiKey = env.GEOCODER_NOMINATIM_API_KEY?.trim() || null;
    nominatim = {
      baseUrl: parsedNominatim.toString().replace(/\/+$/, ''),
      hostname: parsedNominatim.hostname.toLowerCase(),
      apiKey: rawApiKey && rawApiKey.length > 0 ? rawApiKey : null,
    };
  }

  if (!openCage && !nominatim) {
    throw new GeocoderConfigurationError(
      'GEOCODER_NOT_CONFIGURED',
      'Geocoding service is not configured. Set OPENCAGE_API_KEY or a private GEOCODER_NOMINATIM_BASE_URL.',
    );
  }

  const requestedPrimary = env.GEOCODER_PRIMARY_PROVIDER?.trim().toLowerCase();
  const primaryProvider: GeocoderProviderKind =
    requestedPrimary === 'nominatim' && nominatim
      ? 'nominatim'
      : openCage
        ? 'opencage'
        : 'nominatim';

  const providerOrder: GeocoderProviderKind[] = [];
  if (primaryProvider === 'nominatim') {
    if (nominatim) providerOrder.push('nominatim');
    if (openCage) providerOrder.push('opencage');
  } else {
    if (openCage) providerOrder.push('opencage');
    if (nominatim) providerOrder.push('nominatim');
  }

  return {
    isProduction,
    primaryProvider,
    openCage,
    nominatim,
    providerOrder,
  };
}

/**
 * Returns the exact hostnames of currently configured, valid geocoding
 * providers for agent-core egress allowlisting. Never includes
 * `nominatim.openstreetmap.org` by default and returns `[]` when unconfigured.
 */
export function getConfiguredGeocoderEgressHosts(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  try {
    const config = resolveGeocoderConfig(env);
    const hosts: string[] = [];
    if (config.openCage) {
      hosts.push(config.openCage.hostname);
    }
    if (config.nominatim && !hosts.includes(config.nominatim.hostname)) {
      hosts.push(config.nominatim.hostname);
    }
    return hosts;
  } catch {
    return [];
  }
}

function parseOpenCageOsmRef(url?: string): { osmType: string; osmId: number } {
  if (typeof url === 'string') {
    const match = url.match(/\/(node|way|relation)\/(\d+)/i);
    if (match) {
      return {
        osmType: match[1].toLowerCase(),
        osmId: Number(match[2]),
      };
    }
  }
  return { osmType: 'node', osmId: 0 };
}

function normalizeOpenCageRecords(data: unknown, limit: number): GeocoderRecord[] {
  const results: GeocoderRecord[] = [];
  const components = isRecord(data) && Array.isArray(data.results) ? data.results : [];
  for (const item of components.slice(0, limit)) {
    const r = (isRecord(item) ? item : {}) as OpenCageResultItem;
    const lat = r.geometry?.lat;
    const lng = r.geometry?.lng;
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;
    if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) continue;
    const confidence =
      r.confidence != null ? clampConfidence(Number(r.confidence) / 10) : undefined;
    const osmRef = parseOpenCageOsmRef(r.annotations?.OSM?.url);
    results.push({
      address: r.formatted || r.address || '',
      lat,
      lng,
      source: 'opencage',
      confidence,
      osm: {
        osmType: osmRef.osmType,
        osmId: osmRef.osmId,
        category: r.components?._category || 'place',
        type: r.components?._type || 'address',
        ...(confidence !== undefined ? { importance: confidence } : {}),
      },
    });
  }
  return results;
}

function normalizeNominatimRecords(data: unknown, limit: number): GeocoderRecord[] {
  const results: GeocoderRecord[] = [];
  const items: unknown[] = Array.isArray(data)
    ? data
    : isRecord(data) && Array.isArray(data.results)
      ? data.results
      : isRecord(data) && !('error' in data) && (data.lat != null || data.lon != null)
        ? [data]
        : [];
  for (const item of items.slice(0, limit)) {
    const r = (isRecord(item) ? item : {}) as NominatimResultItem;
    const lat = Number(r.lat);
    const lng = Number(r.lon);
    if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT)) continue;
    const importance = clampConfidence(r.importance);
    const placeIdNum = Number(r.place_id);
    const osmIdNum = Number(r.osm_id);
    results.push({
      address: r.display_name || r.address?.formatted || '',
      lat,
      lng,
      source: 'nominatim',
      confidence: importance,
      osm: {
        ...(Number.isFinite(placeIdNum) ? { placeId: placeIdNum } : {}),
        osmType: typeof r.osm_type === 'string' && r.osm_type ? r.osm_type : 'node',
        osmId: Number.isFinite(osmIdNum) ? osmIdNum : 0,
        category:
          typeof r.category === 'string' && r.category
            ? r.category
            : typeof r.class === 'string' && r.class
              ? r.class
              : 'place',
        type: typeof r.type === 'string' && r.type ? r.type : 'address',
        ...(importance !== undefined ? { importance } : {}),
      },
    });
  }
  return results;
}

async function defaultReadJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  return JSON.parse(text) as T;
}

async function fetchProviderJson(
  url: string,
  headers: Record<string, string>,
  label: string,
  options: GeocodingExecutionOptions,
): Promise<unknown> {
  if (options.signal?.aborted) {
    const abortErr = new Error(`${label} aborted`);
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = options.signal
    ? AbortSignal.any([timeoutSignal, options.signal])
    : timeoutSignal;

  const response = await fetchImpl(url, {
    method: 'GET',
    headers,
    signal: combinedSignal,
  });

  if (!response.ok) {
    throw new Error(`Upstream status ${response.status}`);
  }

  if (options.readJson) {
    return options.readJson(response, label);
  }
  return defaultReadJson(response);
}

/**
 * Forward-geocodes a free-text address query through the configured
 * server-side provider chain (OpenCage and/or private/commercial Nominatim).
 */
export async function forwardGeocode(
  options: ForwardGeocodeOptions,
): Promise<GeocodingResponse> {
  const env = options.env ?? process.env;
  const config = resolveGeocoderConfig(env);
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIMIT, 1), 10);
  const userAgent = options.userAgent ?? getGeocoderUserAgent(env);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': userAgent,
    ...(options.referer ? { Referer: options.referer } : {}),
  };

  let lastError: unknown = null;
  let lastSource: GeocoderProviderKind = config.providerOrder[0];
  let lastBaseUrl =
    lastSource === 'opencage'
      ? config.openCage!.baseUrl
      : config.nominatim!.baseUrl;

  for (const provider of config.providerOrder) {
    if (provider === 'opencage') {
      if (!config.openCage || options.isOpenCageInCooldown?.()) {
        continue;
      }
      try {
        const url = new URL(config.openCage.baseUrl);
        url.searchParams.set('q', options.query);
        url.searchParams.set('key', config.openCage.apiKey);
        url.searchParams.set('limit', String(limit));
        if (options.countryCode) {
          url.searchParams.set('countrycode', options.countryCode);
        }
        const data = await fetchProviderJson(url.toString(), headers, 'OpenCage response', options);
        const results = normalizeOpenCageRecords(data, limit);
        lastSource = 'opencage';
        lastBaseUrl = config.openCage.baseUrl;
        if (results.length > 0) {
          return { results, source: 'opencage', providerBaseUrl: config.openCage.baseUrl };
        }
      } catch (err: unknown) {
        if (isAbortError(err)) throw err;
        lastError = err;
        options.onOpenCageFailure?.(err);
        options.onProviderError?.('opencage', err);
      }
    } else if (provider === 'nominatim') {
      if (!config.nominatim) {
        continue;
      }
      try {
        const gatewayResult = await searchNominatim({
          query: options.query,
          limit,
          countryCodes: options.countryCode,
          acceptLanguage: 'en',
          baseUrl: config.nominatim.baseUrl,
          apiKey: config.nominatim.apiKey,
          env,
          fetchImpl: options.fetchImpl,
          signal: options.signal,
          timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          maxResponseBytes: options.maxResponseBytes,
          readJson: options.readJson,
          persistentCache: options.persistentCache,
          userAgent: options.userAgent,
          referer: options.referer,
        });
        const results = normalizeNominatimRecords(gatewayResult.records, limit);
        lastSource = 'nominatim';
        lastBaseUrl = config.nominatim.baseUrl;
        if (results.length > 0) {
          return { results, source: 'nominatim', providerBaseUrl: config.nominatim.baseUrl };
        }
      } catch (err: unknown) {
        if (isAbortError(err)) throw err;
        lastError = err;
        options.onProviderError?.('nominatim', err);
      }
    }
  }

  if (lastError !== null) {
    throw lastError;
  }

  return { results: [], source: lastSource, providerBaseUrl: lastBaseUrl };
}

/**
 * Reverse-geocodes an EPSG:4326 coordinate pair (`lat`, `lng`) through the
 * configured server-side provider chain. Enforces Null-Island [0, 0] and
 * coordinate bounds validation before any upstream call.
 */
export async function reverseGeocode(
  options: ReverseGeocodeOptions,
): Promise<GeocodingResponse> {
  if (!isValidLngLatGuard(options.lng, options.lat, NULL_ISLAND_EPSILON_EXACT)) {
    throw new Error(
      'Invalid EPSG:4326 coordinate: Null Island [0,0] or out-of-range coordinate rejected',
    );
  }

  const env = options.env ?? process.env;
  const config = resolveGeocoderConfig(env);
  const userAgent = options.userAgent ?? getGeocoderUserAgent(env);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': userAgent,
    ...(options.referer ? { Referer: options.referer } : {}),
  };

  let lastError: unknown = null;
  let lastSource: GeocoderProviderKind = config.providerOrder[0];
  let lastBaseUrl =
    lastSource === 'opencage'
      ? config.openCage!.baseUrl
      : config.nominatim!.baseUrl;

  for (const provider of config.providerOrder) {
    if (provider === 'opencage') {
      if (!config.openCage || options.isOpenCageInCooldown?.()) {
        continue;
      }
      try {
        const url = new URL(config.openCage.baseUrl);
        url.searchParams.set('q', `${options.lat},${options.lng}`);
        url.searchParams.set('key', config.openCage.apiKey);
        url.searchParams.set('limit', '1');
        const data = await fetchProviderJson(url.toString(), headers, 'OpenCage response', options);
        const results = normalizeOpenCageRecords(data, 1);
        lastSource = 'opencage';
        lastBaseUrl = config.openCage.baseUrl;
        if (results.length > 0) {
          return { results, source: 'opencage', providerBaseUrl: config.openCage.baseUrl };
        }
      } catch (err: unknown) {
        if (isAbortError(err)) throw err;
        lastError = err;
        options.onOpenCageFailure?.(err);
        options.onProviderError?.('opencage', err);
      }
    } else if (provider === 'nominatim') {
      if (!config.nominatim) {
        continue;
      }
      try {
        const gatewayResult = await reverseNominatim({
          lat: options.lat,
          lng: options.lng,
          acceptLanguage: 'en',
          baseUrl: config.nominatim.baseUrl,
          apiKey: config.nominatim.apiKey,
          env,
          fetchImpl: options.fetchImpl,
          signal: options.signal,
          timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          maxResponseBytes: options.maxResponseBytes,
          readJson: options.readJson,
          persistentCache: options.persistentCache,
          userAgent: options.userAgent,
          referer: options.referer,
        });
        const results = normalizeNominatimRecords(gatewayResult.records, 1);
        lastSource = 'nominatim';
        lastBaseUrl = config.nominatim.baseUrl;
        if (results.length > 0) {
          return { results, source: 'nominatim', providerBaseUrl: config.nominatim.baseUrl };
        }
      } catch (err: unknown) {
        if (isAbortError(err)) throw err;
        lastError = err;
        options.onProviderError?.('nominatim', err);
      }
    }
  }

  if (lastError !== null) {
    throw lastError;
  }

  return { results: [], source: lastSource, providerBaseUrl: lastBaseUrl };
}

export interface AgentGeocoderAdapterOptions {
  fetchImpl?: typeof fetch;
  resolveHost?: HostResolver;
  allowedPrivateHosts?: readonly string[];
  allowedHttpHosts?: readonly string[];
  timeoutMs?: number;
  referer?: string;
  userAgent?: string;
  env?: NodeJS.ProcessEnv;
  persistentCache?: NominatimPersistentCache | null;
}

/**
 * Adapts server-side forwardGeocode / reverseGeocode to the pure-TypeScript
 * AgentEngineDeps.geocoder contract while publishing configured egressHosts,
 * enforcing createToolEgressFetch (HTTPS, host allowlist, DNS SSRF checks,
 * and redirect: 'manual') on direct adapter calls, and accepting a per-call
 * registry-guarded fetchImpl from osm_geocoder.
 */
export function createAgentGeocoderAdapter(
  options: AgentGeocoderAdapterOptions = {},
): AgentGeocoderAdapter {
  const env = options.env ?? process.env;
  const baseFetch = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const egressHosts = getConfiguredGeocoderEgressHosts(env);
  const allowedPrivateHosts =
    options.allowedPrivateHosts !== undefined
      ? parseGeocoderHostAllowlist(options.allowedPrivateHosts.join(','))
      : getAllowedGeocoderPrivateHosts(env);
  const allowedHttpHosts =
    options.allowedHttpHosts !== undefined
      ? parseGeocoderHostAllowlist(options.allowedHttpHosts.join(','))
      : getAllowedGeocoderHttpHosts(env);
  const directGuardedFetch = createToolEgressFetch({
    toolName: 'osm_geocoder',
    allowedHosts: egressHosts,
    baseFetch,
    resolveHost: options.resolveHost,
    allowedPrivateHosts,
    allowedHttpHosts,
  });
  const timeoutMs = options.timeoutMs ?? AGENT_GEOCODER_TIMEOUT_MS;
  const referer = options.referer ?? DEFAULT_AGENT_GEOCODER_REFERER;
  const readJson = <T>(res: Response, label: string) => readBoundedJson<T>(res, { label });

  return {
    egressHosts,
    allowedPrivateHosts,
    allowedHttpHosts,
    forward: (input, ctx, callOptions) =>
      forwardGeocode({
        query: input.query,
        limit: input.limit,
        fetchImpl: callOptions?.fetchImpl ?? directGuardedFetch,
        signal: ctx.signal,
        timeoutMs,
        referer,
        userAgent: options.userAgent,
        env: options.env,
        persistentCache: options.persistentCache,
        readJson,
      }),
    reverse: (input, ctx, callOptions) =>
      reverseGeocode({
        lat: input.lat,
        lng: input.lng,
        fetchImpl: callOptions?.fetchImpl ?? directGuardedFetch,
        signal: ctx.signal,
        timeoutMs,
        referer,
        userAgent: options.userAgent,
        env: options.env,
        persistentCache: options.persistentCache,
        readJson,
      }),
  };
}
