/**
 * ============================================================
 * FILE: src/services/urban/HostedRoutingNetworkProvider.ts
 * PURPOSE:
 *   HTTP-backed AccessibilityNetworkProvider that fetches 5, 10, and 15 minute
 *   street-network walking isochrones from a hosted routing API
 *   (OpenRouteService or Valhalla) with quantized EPSG:4326 origin caching.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [longitude, latitude] origin and reject Null Island
 *   - Enforce walking-only routing profile and request timeout budget
 *   - Query OpenRouteService or Valhalla isochrone endpoints over HTTP
 *   - Normalize and validate returned 5, 10, and 15 minute Polygon GeoJSON
 *   - Cache available contour responses by quantized origin and travel mode
 *   - Coalesce concurrent in-flight requests for the same cache key
 *   - Return explicit unavailable or timeout status without fabricating contours
 *
 * ARCHITECTURE ROLE:
 *   Concrete AccessibilityNetworkProvider injected into
 *   AccessibilityScorecardService by server.ts using server-only credentials.
 *
 * KEY ELEMENTS:
 *   - HostedRoutingNetworkProvider
 *   - HostedRoutingProviderConfig
 *   - quantizeOriginForCache
 *   - createConfiguredNetworkProviderFromEnv
 *
 * DEPENDENCIES:
 *   - @turf/area (MultiPolygon largest-ring normalization)
 *   - ../spatial-validation.service (validateAndSanitizeFeature, ValidationError)
 *   - ../../types/spatial (isValidWgs84Coord, nullIslandGuard, Wgs84Coord)
 *   - ../../types/accessibilityScorecard (AccessibilityNetworkProvider contracts)
 *
 * DATA FLOW:
 *   Input: AccessibilityNetworkRequest (origin, minutes [5,10,15], mode 'walking', timeoutMs)
 *   Output: NetworkContourResult ('available' with validated Polygon contours, or 'unavailable'/'timeout')
 *
 * CHANGE NOTES:
 *   - Created to wire hosted street-network isochrone routing into CapeWise.
 *   - Server-only credentials (never VITE_-prefixed).
 *
 * AI AGENT NOTES:
 *   - Never downgrade provider errors or timeouts to synthetic radial polygons.
 *   - Never cache unavailable or timeout responses.
 *   - Keep coordinates in EPSG:4326 [longitude, latitude] order everywhere.
 * ============================================================
 */

import turfArea from '@turf/area';
import { validateAndSanitizeFeature, ValidationError } from '../spatial-validation.service';
import {
  isValidWgs84Coord,
  nullIslandGuard,
  type Wgs84Coord
} from '../../types/spatial';
import type {
  AccessibilityMinutes,
  AccessibilityNetworkProvider,
  AccessibilityNetworkRequest,
  NetworkContourResult,
  NetworkContourSet
} from '../../types/accessibilityScorecard';

export type HostedRoutingBackend = 'openrouteservice' | 'valhalla';

export interface HostedRoutingProviderConfig {
  backend: HostedRoutingBackend;
  baseUrl?: string;
  apiKey?: string;
  networkVersion?: string;
  cacheTtlMs?: number;
  maxCacheEntries?: number;
  cachePrecisionDegrees?: number;
  fetchImpl?: typeof fetch;
}

interface CacheEntry {
  result: NetworkContourResult;
  expiresAt: number;
}

const DEFAULT_ORS_BASE_URL = 'https://api.openrouteservice.org';
const DEFAULT_VALHALLA_BASE_URL = 'https://valhalla1.openstreetmap.de';
const DEFAULT_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const DEFAULT_MAX_CACHE_ENTRIES = 500;
const DEFAULT_CACHE_PRECISION_DEGREES = 0.0005; // ~55m at Cape Town latitude
const REQUIRED_MINUTES: readonly AccessibilityMinutes[] = [5, 10, 15];

function normalizeZero(value: number): number {
  return Object.is(value, -0) || value === 0 ? 0 : value;
}

/**
 * Quantizes an EPSG:4326 [longitude, latitude] coordinate to a deterministic
 * grid key so nearby parcel lookups share cached street-network contours.
 */
export function quantizeOriginForCache(
  origin: Wgs84Coord,
  precisionDegrees: number = DEFAULT_CACHE_PRECISION_DEGREES
): string {
  const safePrecision =
    Number.isFinite(precisionDegrees) && precisionDegrees > 0
      ? precisionDegrees
      : DEFAULT_CACHE_PRECISION_DEGREES;
  const factor = 1 / safePrecision;
  const qLon = normalizeZero(Math.round(origin[0] * factor) / factor);
  const qLat = normalizeZero(Math.round(origin[1] * factor) / factor);
  const decimals = Math.max(0, Math.min(6, Math.ceil(-Math.log10(safePrecision))));
  return `${qLon.toFixed(decimals)},${qLat.toFixed(decimals)}`;
}

function assertValidWalkingOrigin(origin: Wgs84Coord): void {
  if (!Array.isArray(origin) || origin.length !== 2 || !isValidWgs84Coord(origin)) {
    throw new ValidationError(
      'origin must be a finite EPSG:4326 [longitude, latitude] coordinate.',
      'invalid-coordinate'
    );
  }
  try {
    nullIslandGuard(origin);
  } catch {
    throw new ValidationError('Null Island coordinates [0,0] are not valid.', 'null-island');
  }
}

function normalizeToPolygonFeature(
  feature: unknown,
  minutes: AccessibilityMinutes
): GeoJSON.Feature<GeoJSON.Polygon> | null {
  if (!feature || typeof feature !== 'object') return null;
  const candidate = feature as {
    type?: unknown;
    geometry?: { type?: unknown; coordinates?: unknown } | null;
    properties?: Record<string, unknown> | null;
  };
  if (candidate.type !== 'Feature' || !candidate.geometry) return null;

  let polygonCoordinates: GeoJSON.Position[][] | null = null;
  if (candidate.geometry.type === 'Polygon' && Array.isArray(candidate.geometry.coordinates)) {
    polygonCoordinates = candidate.geometry.coordinates as GeoJSON.Position[][];
  } else if (
    candidate.geometry.type === 'MultiPolygon' &&
    Array.isArray(candidate.geometry.coordinates)
  ) {
    // Select the largest polygon ring if the router returned disconnected islands
    const polys = candidate.geometry.coordinates as GeoJSON.Position[][][];
    let bestArea = -1;
    for (const rings of polys) {
      if (!Array.isArray(rings) || rings.length === 0) continue;
      const poly: GeoJSON.Feature<GeoJSON.Polygon> = {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: rings }
      };
      const a = turfArea(poly);
      if (a > bestArea) {
        bestArea = a;
        polygonCoordinates = rings;
      }
    }
  }

  if (!polygonCoordinates || polygonCoordinates.length === 0) return null;

  const normalized: GeoJSON.Feature<GeoJSON.Polygon> = {
    type: 'Feature',
    properties: {
      ...(candidate.properties ?? {}),
      minutes,
      geometryKind: 'routed-network'
    },
    geometry: {
      type: 'Polygon',
      coordinates: polygonCoordinates
    }
  };

  try {
    validateAndSanitizeFeature(
      normalized as unknown as Parameters<typeof validateAndSanitizeFeature>[0]
    );
    return normalized;
  } catch {
    return null;
  }
}

function extractContourMinutes(
  feature: GeoJSON.Feature,
  backend: HostedRoutingBackend
): AccessibilityMinutes | null {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  if (backend === 'openrouteservice') {
    const rawSeconds = Number(props.value);
    if (!Number.isFinite(rawSeconds)) return null;
    const mins = Math.round(rawSeconds / 60);
    if (mins === 5 || mins === 10 || mins === 15) return mins;
    return null;
  }

  // Valhalla returns properties.contour in minutes (5, 10, 15)
  const rawMinutes = Number(props.contour ?? props.time ?? props.minutes);
  if (!Number.isFinite(rawMinutes)) return null;
  const mins = Math.round(rawMinutes);
  if (mins === 5 || mins === 10 || mins === 15) return mins;
  return null;
}

export class HostedRoutingNetworkProvider implements AccessibilityNetworkProvider {
  private readonly backend: HostedRoutingBackend;
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly networkVersion: string;
  private readonly cacheTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly cachePrecisionDegrees: number;
  private readonly fetchImpl: typeof fetch;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<NetworkContourResult>>();

  public constructor(config: HostedRoutingProviderConfig) {
    this.backend = config.backend;
    const defaultBase =
      config.backend === 'valhalla' ? DEFAULT_VALHALLA_BASE_URL : DEFAULT_ORS_BASE_URL;
    this.baseUrl = (config.baseUrl || defaultBase).replace(/\/+$/, '');
    this.apiKey = config.apiKey;
    this.networkVersion =
      config.networkVersion ||
      (config.backend === 'valhalla'
        ? 'OSM_VALHALLA_WALKING_LIVE'
        : 'OSM_ORS_FOOT_WALKING_LIVE');
    this.cacheTtlMs = config.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.maxCacheEntries = config.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES;
    this.cachePrecisionDegrees =
      config.cachePrecisionDegrees ?? DEFAULT_CACHE_PRECISION_DEGREES;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  public clearCache(): void {
    this.cache.clear();
  }

  public getCacheSize(): number {
    return this.cache.size;
  }

  public async getContours(request: AccessibilityNetworkRequest): Promise<NetworkContourResult> {
    assertValidWalkingOrigin(request.origin);

    if (request.mode !== 'walking') {
      return {
        status: 'unavailable',
        reason: 'Only walking accessibility profiles are supported.',
        networkVersion: this.networkVersion
      };
    }

    if (this.backend === 'openrouteservice' && !this.apiKey) {
      return {
        status: 'unavailable',
        reason: 'OpenRouteService API key is not configured on the server.',
        networkVersion: this.networkVersion
      };
    }

    const sortedMinutes = [...request.minutes].sort((a, b) => a - b);
    const cacheKey = `${this.backend}:${request.mode}:${quantizeOriginForCache(
      request.origin,
      this.cachePrecisionDegrees
    )}:${sortedMinutes.join(',')}`;

    const cached = this.getCached(cacheKey);
    if (cached) {
      return cached;
    }

    const existingFlight = this.inFlight.get(cacheKey);
    if (existingFlight) {
      return existingFlight;
    }

    const flight = this.fetchContoursFromUpstream(request, cacheKey).finally(() => {
      this.inFlight.delete(cacheKey);
    });
    this.inFlight.set(cacheKey, flight);
    return flight;
  }

  private getCached(key: string): NetworkContourResult | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    // LRU promotion
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.result;
  }

  private setCached(key: string, result: NetworkContourResult): void {
    if (result.status !== 'available') return;
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, {
      result,
      expiresAt: Date.now() + this.cacheTtlMs
    });
  }

  private async fetchContoursFromUpstream(
    request: AccessibilityNetworkRequest,
    cacheKey: string
  ): Promise<NetworkContourResult> {
    const controller = new AbortController();
    const timeoutMs = Number.isFinite(request.timeoutMs) && request.timeoutMs > 0
      ? request.timeoutMs
      : 5000;

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const { url, init } = this.buildUpstreamRequest(request, controller.signal);
      const response = await this.fetchImpl(url, init);

      if (!response.ok) {
        return {
          status: 'unavailable',
          reason: `Hosted routing provider returned HTTP ${response.status}.`,
          networkVersion: this.networkVersion
        };
      }

      const payload = (await response.json()) as {
        type?: unknown;
        features?: unknown;
      };

      if (payload?.type !== 'FeatureCollection' || !Array.isArray(payload.features)) {
        return {
          status: 'unavailable',
          reason: 'Hosted routing provider returned a malformed GeoJSON FeatureCollection.',
          networkVersion: this.networkVersion
        };
      }

      const contourMap = new Map<AccessibilityMinutes, GeoJSON.Feature<GeoJSON.Polygon>>();
      for (const rawFeature of payload.features) {
        if (!rawFeature || typeof rawFeature !== 'object') continue;
        const mins = extractContourMinutes(rawFeature as GeoJSON.Feature, this.backend);
        if (!mins) continue;
        const normalized = normalizeToPolygonFeature(rawFeature, mins);
        if (normalized) {
          contourMap.set(mins, normalized);
        }
      }

      for (const required of REQUIRED_MINUTES) {
        if (!contourMap.has(required)) {
          return {
            status: 'unavailable',
            reason: `Hosted routing provider response did not include a valid ${required}-minute walking contour.`,
            networkVersion: this.networkVersion
          };
        }
      }

      const contours: NetworkContourSet = {
        minutes5: contourMap.get(5)!,
        minutes10: contourMap.get(10)!,
        minutes15: contourMap.get(15)!,
        networkVersion: this.networkVersion
      };

      const result: NetworkContourResult = {
        status: 'available',
        contours
      };
      this.setCached(cacheKey, result);
      return result;
    } catch (error) {
      if (timedOut || (error instanceof Error && error.name === 'AbortError')) {
        return {
          status: 'timeout',
          reason: `Hosted routing provider exceeded the ${timeoutMs}ms timeout budget.`,
          networkVersion: this.networkVersion
        };
      }
      const detail = error instanceof Error ? error.message : String(error);
      return {
        status: 'unavailable',
        reason: `Hosted routing provider request failed: ${detail}`,
        networkVersion: this.networkVersion
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private buildUpstreamRequest(
    request: AccessibilityNetworkRequest,
    signal: AbortSignal
  ): { url: string; init: RequestInit } {
    const [lon, lat] = request.origin;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, application/geo+json'
    };

    if (this.backend === 'valhalla') {
      if (this.apiKey) {
        headers.Authorization = `Bearer ${this.apiKey}`;
      }
      return {
        url: `${this.baseUrl}/isochrone`,
        init: {
          method: 'POST',
          headers,
          body: JSON.stringify({
            locations: [{ lon, lat }],
            costing: 'pedestrian',
            contours: REQUIRED_MINUTES.map((time) => ({ time })),
            polygons: true
          }),
          signal
        }
      };
    }

    // OpenRouteService v2 walking isochrones (EPSG:4326 [lon, lat], range in seconds)
    if (this.apiKey) {
      headers.Authorization = this.apiKey;
    }
    return {
      url: `${this.baseUrl}/v2/isochrones/foot-walking`,
      init: {
        method: 'POST',
        headers,
        body: JSON.stringify({
          locations: [[lon, lat]],
          range: REQUIRED_MINUTES.map((m) => m * 60),
          range_type: 'time'
        }),
        signal
      }
    };
  }
}

/**
 * Instantiates a hosted routing provider from server-only environment variables.
 * Returns undefined (fail-closed) when no provider credentials or endpoint are configured.
 */
export function createConfiguredNetworkProviderFromEnv(
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch
): AccessibilityNetworkProvider | undefined {
  const configuredBackend = (env.ROUTING_PROVIDER || '').trim().toLowerCase();
  const apiKey = (env.OPENROUTESERVICE_API_KEY || env.ROUTING_API_KEY || '').trim();
  const valhallaUrl = (env.VALHALLA_BASE_URL || env.ROUTING_API_URL || '').trim();
  const orsUrl = (env.OPENROUTESERVICE_BASE_URL || env.ROUTING_API_URL || '').trim();

  const rawTtl = Number(env.ACCESSIBILITY_CONTOUR_CACHE_TTL_MS);
  const cacheTtlMs =
    Number.isFinite(rawTtl) && rawTtl >= 1000 ? rawTtl : DEFAULT_CACHE_TTL_MS;

  if (configuredBackend === 'valhalla' || (!configuredBackend && !apiKey && valhallaUrl)) {
    if (!valhallaUrl) return undefined;
    const config: HostedRoutingProviderConfig = {
      backend: 'valhalla',
      baseUrl: valhallaUrl,
      cacheTtlMs
    };
    if (apiKey) config.apiKey = apiKey;
    if (fetchImpl) config.fetchImpl = fetchImpl;
    return new HostedRoutingNetworkProvider(config);
  }

  if (configuredBackend === 'openrouteservice' || (!configuredBackend && apiKey)) {
    if (!apiKey) return undefined;
    const config: HostedRoutingProviderConfig = {
      backend: 'openrouteservice',
      apiKey,
      cacheTtlMs
    };
    if (orsUrl) config.baseUrl = orsUrl;
    if (fetchImpl) config.fetchImpl = fetchImpl;
    return new HostedRoutingNetworkProvider(config);
  }

  return undefined;
}
