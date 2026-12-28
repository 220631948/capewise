/**
 * ============================================================
 * FILE: src/services/urban/RoutedIsochroneProviderAdapter.ts
 * PURPOSE:
 *   Live network-routed isochrone and route-metrics provider adapter
 *   supporting configurable Valhalla, OpenRouteService (ORS), and OSRM
 *   routing backends via environment variables.
 *
 * RESPONSIBILITIES:
 *   - Implement AccessibilityNetworkProvider (5, 10, 15 min walk/drive/transit contours)
 *   - Implement RouteMetricsProvider (routed point-to-point distance and duration)
 *   - Cache responses by rounded origin, travel mode, and minute bands
 *   - Enforce EPSG:4326 [lng, lat] validation, Null-Island rejection, and Polygon GeoJSON validation
 *   - Enforce bounded request timeouts and preserve explicit 'unavailable' / 'timeout' states
 *
 * ARCHITECTURE ROLE:
 *   Injected into AccessibilityScorecardService and POST /api/spatial/isochrone in server.ts.
 *
 * KEY ELEMENTS:
 *   - RoutedIsochroneProviderAdapter
 *   - createRoutedIsochroneProviderAdapterFromEnv
 *   - RoutingBackendKind
 *
 * DEPENDENCIES:
 *   - ../../types/accessibilityScorecard
 *   - ../../types/spatial
 *   - ../spatial-validation.service
 *   - ./AccessibilityScorecardService (validateOrigin)
 *
 * DATA FLOW:
 *   Input: EPSG:4326 origin, travel mode, minute bands, timeout budget
 *   Output: Validated NetworkContourResult or explicit unavailable/timeout status
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial live routing adapter replacing null/unconfigured provider wiring.
 *
 * AI AGENT NOTES:
 *   - Never synthesize radial polygons or Tier-0 estimates when a backend is unconfigured,
 *     returns non-200, or exceeds timeoutMs.
 *   - Always enforce [longitude, latitude] EPSG:4326 ordering.
 * ============================================================
 */

import { validateAndSanitizeFeature } from '../spatial-validation.service';
import type { Wgs84Coord } from '../../types/spatial';
import type {
  AccessibilityMinutes,
  AccessibilityNetworkProvider,
  AccessibilityNetworkRequest,
  AccessibilityTravelMode,
  NetworkContourResult,
  NetworkContourSet,
  RoutedDistanceResult,
  RouteMetricsProvider,
} from '../../types/accessibilityScorecard';
import { validateOrigin } from './AccessibilityScorecardService';

export type RoutingBackendKind = 'valhalla' | 'openrouteservice' | 'osrm';

export interface RoutedIsochroneAdapterConfig {
  provider?: RoutingBackendKind | null;
  valhallaBaseUrl?: string;
  orsBaseUrl?: string;
  orsApiKey?: string;
  osrmBaseUrl?: string;
  defaultTimeoutMs?: number;
  cacheTtlMs?: number;
  maxCacheEntries?: number;
  fetchImpl?: typeof fetch;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const DEFAULT_TIMEOUT_MS = 4000;
const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;
const DEFAULT_MAX_CACHE_ENTRIES = 500;
const REQUIRED_MINUTES: readonly AccessibilityMinutes[] = [5, 10, 15];

function roundCoord(value: number): string {
  return value.toFixed(4);
}

function normalizeBaseUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return trimmed.replace(/\/+$/, '');
  } catch {
    return undefined;
  }
}

function normalizePolygonFeature(
  feature: GeoJSON.Feature,
  minutes: AccessibilityMinutes,
  mode: AccessibilityTravelMode
): GeoJSON.Feature<GeoJSON.Polygon> | null {
  if (!feature || feature.type !== 'Feature' || !feature.geometry) return null;

  let polygonGeometry: GeoJSON.Polygon | null = null;
  if (feature.geometry.type === 'Polygon') {
    polygonGeometry = feature.geometry;
  } else if (feature.geometry.type === 'MultiPolygon' && feature.geometry.coordinates.length > 0) {
    // Select the polygon ring with the most vertices (primary catchment hull)
    let best = feature.geometry.coordinates[0];
    for (const poly of feature.geometry.coordinates) {
      if ((poly[0]?.length ?? 0) > (best[0]?.length ?? 0)) {
        best = poly;
      }
    }
    polygonGeometry = { type: 'Polygon', coordinates: best };
  }

  if (!polygonGeometry) return null;

  const normalized: GeoJSON.Feature<GeoJSON.Polygon> = {
    type: 'Feature',
    properties: {
      ...(feature.properties ?? {}),
      minutes,
      mode,
      geometryKind: 'network-routed',
    },
    geometry: polygonGeometry,
  };

  try {
    validateAndSanitizeFeature(normalized as unknown as Parameters<typeof validateAndSanitizeFeature>[0]);
    return normalized;
  } catch {
    return null;
  }
}

function extractContourMinutes(feature: GeoJSON.Feature): number | null {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  if (typeof props.contour === 'number' && Number.isFinite(props.contour)) {
    return Math.round(props.contour);
  }
  if (typeof props.value === 'number' && Number.isFinite(props.value)) {
    // OpenRouteService returns range values in seconds (300, 600, 900)
    return props.value >= 60 ? Math.round(props.value / 60) : Math.round(props.value);
  }
  if (typeof props.minutes === 'number' && Number.isFinite(props.minutes)) {
    return Math.round(props.minutes);
  }
  if (typeof props.time === 'number' && Number.isFinite(props.time)) {
    return Math.round(props.time);
  }
  return null;
}

function buildContourSetFromCollection(
  collection: GeoJSON.FeatureCollection,
  mode: AccessibilityTravelMode,
  networkVersion: string
): NetworkContourSet | null {
  if (!collection || collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) {
    return null;
  }

  const byMinute = new Map<AccessibilityMinutes, GeoJSON.Feature<GeoJSON.Polygon>>();
  for (const feature of collection.features) {
    const mins = extractContourMinutes(feature);
    if (mins === 5 || mins === 10 || mins === 15) {
      const normalized = normalizePolygonFeature(feature, mins, mode);
      if (normalized) {
        byMinute.set(mins, normalized);
      }
    }
  }

  const minutes5 = byMinute.get(5);
  const minutes10 = byMinute.get(10);
  const minutes15 = byMinute.get(15);
  if (!minutes5 || !minutes10 || !minutes15) {
    return null;
  }

  return {
    minutes5,
    minutes10,
    minutes15,
    networkVersion,
  };
}

export class RoutedIsochroneProviderAdapter
  implements AccessibilityNetworkProvider, RouteMetricsProvider
{
  private readonly provider: RoutingBackendKind | null;
  private readonly valhallaBaseUrl?: string;
  private readonly orsBaseUrl?: string;
  private readonly orsApiKey?: string;
  private readonly osrmBaseUrl?: string;
  private readonly defaultTimeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly contourCache = new Map<string, CacheEntry<NetworkContourResult>>();
  private readonly routeCache = new Map<string, CacheEntry<RoutedDistanceResult | null>>();

  public constructor(config: RoutedIsochroneAdapterConfig = {}) {
    this.valhallaBaseUrl = normalizeBaseUrl(config.valhallaBaseUrl);
    this.orsBaseUrl = normalizeBaseUrl(config.orsBaseUrl);
    this.orsApiKey = config.orsApiKey?.trim() || undefined;
    this.osrmBaseUrl = normalizeBaseUrl(config.osrmBaseUrl);
    this.defaultTimeoutMs = Math.max(50, config.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS);
    this.cacheTtlMs = Math.max(1000, config.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);
    this.maxCacheEntries = Math.max(10, config.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES);
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.provider = this.resolveProvider(config.provider ?? null);
  }

  public getConfiguredProvider(): RoutingBackendKind | null {
    return this.provider;
  }

  public getNetworkVersion(): string {
    if (!this.provider) return 'routing-unconfigured';
    return `${this.provider}-osm-live`;
  }

  private resolveProvider(explicit: RoutingBackendKind | null): RoutingBackendKind | null {
    if (explicit === 'valhalla' && this.valhallaBaseUrl) return 'valhalla';
    if (explicit === 'openrouteservice' && this.orsBaseUrl && this.orsApiKey) return 'openrouteservice';
    if (explicit === 'osrm' && this.osrmBaseUrl) return 'osrm';
    if (explicit) return null;

    if (this.valhallaBaseUrl) return 'valhalla';
    if (this.orsBaseUrl && this.orsApiKey) return 'openrouteservice';
    if (this.osrmBaseUrl) return 'osrm';
    return null;
  }

  private getContourCacheKey(
    origin: Wgs84Coord,
    mode: AccessibilityTravelMode,
    minutes: readonly AccessibilityMinutes[]
  ): string {
    const sorted = [...minutes].sort((a, b) => a - b).join(',');
    return `${this.provider ?? 'none'}:${roundCoord(origin[0])},${roundCoord(origin[1])}:${mode}:${sorted}`;
  }

  private getCached<T>(cache: Map<string, CacheEntry<T>>, key: string): T | undefined {
    const entry = cache.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      cache.delete(key);
      return undefined;
    }
    return entry.value;
  }

  private setCached<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T): void {
    if (cache.size >= this.maxCacheEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(key, { value, expiresAt: Date.now() + this.cacheTtlMs });
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number
  ): Promise<{ ok: true; response: Response } | { ok: false; timedOut: boolean; message: string }> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await this.fetchImpl(url, { ...init, signal: controller.signal });
      return { ok: true, response };
    } catch (err) {
      const isAbort =
        timedOut ||
        (err instanceof Error && (err.name === 'AbortError' || /abort|timeout/i.test(err.message)));
      return {
        ok: false,
        timedOut: isAbort,
        message: isAbort
          ? `Routing provider exceeded ${timeoutMs}ms timeout.`
          : err instanceof Error
          ? err.message
          : 'Routing provider network failure.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async getContours(request: AccessibilityNetworkRequest): Promise<NetworkContourResult> {
    validateOrigin(request.origin);

    const networkVersion = this.getNetworkVersion();
    if (!this.provider) {
      return {
        status: 'unavailable',
        reason: 'No routing backend is configured (set VALHALLA_BASE_URL, ORS_BASE_URL + ORS_API_KEY, or OSRM_BASE_URL).',
        networkVersion,
      };
    }

    const minutes = request.minutes.length > 0 ? request.minutes : REQUIRED_MINUTES;
    const cacheKey = this.getContourCacheKey(request.origin, request.mode, minutes);
    const cached = this.getCached(this.contourCache, cacheKey);
    if (cached) return cached;

    const timeoutMs = Math.min(Math.max(50, request.timeoutMs || this.defaultTimeoutMs), 10000);

    let result: NetworkContourResult;
    if (this.provider === 'valhalla') {
      result = await this.fetchValhallaContours(request.origin, request.mode, minutes, timeoutMs);
    } else if (this.provider === 'openrouteservice') {
      result = await this.fetchOrsContours(request.origin, request.mode, minutes, timeoutMs);
    } else {
      result = await this.fetchOsrmContours(request.origin, request.mode, minutes, timeoutMs);
    }

    if (result.status === 'available') {
      this.setCached(this.contourCache, cacheKey, result);
    }
    return result;
  }

  private async fetchValhallaContours(
    origin: Wgs84Coord,
    mode: AccessibilityTravelMode,
    minutes: readonly AccessibilityMinutes[],
    timeoutMs: number
  ): Promise<NetworkContourResult> {
    const networkVersion = this.getNetworkVersion();
    const costingMap: Record<AccessibilityTravelMode, string> = {
      walking: 'pedestrian',
      driving: 'auto',
      transit: 'multimodal',
    };
    const payload = {
      locations: [{ lon: origin[0], lat: origin[1] }],
      costing: costingMap[mode],
      contours: minutes.map((time) => ({ time })),
      polygons: true,
    };

    const res = await this.fetchWithTimeout(
      `${this.valhallaBaseUrl}/isochrone`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      timeoutMs
    );

    if (res.ok === false) {
      return {
        status: res.timedOut ? 'timeout' : 'unavailable',
        reason: res.message,
        networkVersion,
      };
    }

    if (!res.response.ok) {
      return {
        status: 'unavailable',
        reason: `Valhalla routing returned HTTP ${res.response.status}.`,
        networkVersion,
      };
    }

    const data = (await res.response.json()) as GeoJSON.FeatureCollection;
    const contours = buildContourSetFromCollection(data, mode, networkVersion);
    if (!contours) {
      return {
        status: 'unavailable',
        reason: 'Valhalla response did not contain valid 5, 10, and 15 minute GeoJSON Polygon contours.',
        networkVersion,
      };
    }

    return { status: 'available', contours };
  }

  private async fetchOrsContours(
    origin: Wgs84Coord,
    mode: AccessibilityTravelMode,
    minutes: readonly AccessibilityMinutes[],
    timeoutMs: number
  ): Promise<NetworkContourResult> {
    const networkVersion = this.getNetworkVersion();
    if (mode === 'transit') {
      return {
        status: 'unavailable',
        reason: 'OpenRouteService does not support public transit isochrones; configure Valhalla for transit mode.',
        networkVersion,
      };
    }

    const profile = mode === 'driving' ? 'driving-car' : 'foot-walking';
    const payload = {
      locations: [[origin[0], origin[1]]],
      range: minutes.map((m) => m * 60),
      range_type: 'time',
    };

    const res = await this.fetchWithTimeout(
      `${this.orsBaseUrl}/v2/isochrones/${profile}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: this.orsApiKey ?? '',
        },
        body: JSON.stringify(payload),
      },
      timeoutMs
    );

    if (res.ok === false) {
      return {
        status: res.timedOut ? 'timeout' : 'unavailable',
        reason: res.message,
        networkVersion,
      };
    }

    if (!res.response.ok) {
      return {
        status: 'unavailable',
        reason: `OpenRouteService returned HTTP ${res.response.status}.`,
        networkVersion,
      };
    }

    const data = (await res.response.json()) as GeoJSON.FeatureCollection;
    const contours = buildContourSetFromCollection(data, mode, networkVersion);
    if (!contours) {
      return {
        status: 'unavailable',
        reason: 'OpenRouteService response did not contain valid 5, 10, and 15 minute GeoJSON Polygon contours.',
        networkVersion,
      };
    }

    return { status: 'available', contours };
  }

  private async fetchOsrmContours(
    origin: Wgs84Coord,
    mode: AccessibilityTravelMode,
    minutes: readonly AccessibilityMinutes[],
    timeoutMs: number
  ): Promise<NetworkContourResult> {
    const networkVersion = this.getNetworkVersion();
    if (mode === 'transit') {
      return {
        status: 'unavailable',
        reason: 'OSRM does not support public transit isochrones; configure Valhalla for transit mode.',
        networkVersion,
      };
    }

    const profile = mode === 'driving' ? 'driving' : 'foot';
    const minuteList = [...minutes].sort((a, b) => a - b).join(',');
    const url = `${this.osrmBaseUrl}/isochrone/v1/${profile}/${origin[0]},${origin[1]}?contours_minutes=${encodeURIComponent(minuteList)}&polygons=true`;

    const res = await this.fetchWithTimeout(url, { method: 'GET' }, timeoutMs);
    if (res.ok === false) {
      return {
        status: res.timedOut ? 'timeout' : 'unavailable',
        reason: res.message,
        networkVersion,
      };
    }

    if (!res.response.ok) {
      return {
        status: 'unavailable',
        reason: `OSRM isochrone service returned HTTP ${res.response.status}.`,
        networkVersion,
      };
    }

    const data = (await res.response.json()) as GeoJSON.FeatureCollection;
    const contours = buildContourSetFromCollection(data, mode, networkVersion);
    if (!contours) {
      return {
        status: 'unavailable',
        reason: 'OSRM response did not contain valid 5, 10, and 15 minute GeoJSON Polygon contours.',
        networkVersion,
      };
    }

    return { status: 'available', contours };
  }

  public async getRouteMetrics(
    origin: Wgs84Coord,
    destination: Wgs84Coord,
    mode: AccessibilityTravelMode = 'walking',
    timeoutMs = this.defaultTimeoutMs
  ): Promise<RoutedDistanceResult | null> {
    validateOrigin(origin);
    validateOrigin(destination);

    if (!this.provider) return null;

    const cacheKey = `${this.provider}:${roundCoord(origin[0])},${roundCoord(origin[1])}->${roundCoord(destination[0])},${roundCoord(destination[1])}:${mode}`;
    const cached = this.getCached(this.routeCache, cacheKey);
    if (cached !== undefined) return cached;

    const boundedTimeout = Math.min(Math.max(50, timeoutMs), 10000);
    let result: RoutedDistanceResult | null = null;

    if (this.provider === 'valhalla') {
      result = await this.fetchValhallaRoute(origin, destination, mode, boundedTimeout);
    } else if (this.provider === 'openrouteservice') {
      result = await this.fetchOrsRoute(origin, destination, mode, boundedTimeout);
    } else if (this.provider === 'osrm') {
      result = await this.fetchOsrmRoute(origin, destination, mode, boundedTimeout);
    }

    if (result) {
      this.setCached(this.routeCache, cacheKey, result);
    }
    return result;
  }

  private async fetchValhallaRoute(
    origin: Wgs84Coord,
    destination: Wgs84Coord,
    mode: AccessibilityTravelMode,
    timeoutMs: number
  ): Promise<RoutedDistanceResult | null> {
    const costingMap: Record<AccessibilityTravelMode, string> = {
      walking: 'pedestrian',
      driving: 'auto',
      transit: 'multimodal',
    };
    const res = await this.fetchWithTimeout(
      `${this.valhallaBaseUrl}/route`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          locations: [
            { lon: origin[0], lat: origin[1] },
            { lon: destination[0], lat: destination[1] },
          ],
          costing: costingMap[mode],
          units: 'kilometers',
        }),
      },
      timeoutMs
    );
    if (!res.ok || !res.response.ok) return null;
    const data = (await res.response.json()) as {
      trip?: { summary?: { length?: number; time?: number } };
    };
    const lengthKm = data?.trip?.summary?.length;
    const timeSec = data?.trip?.summary?.time;
    if (typeof lengthKm !== 'number' || !Number.isFinite(lengthKm) || typeof timeSec !== 'number' || !Number.isFinite(timeSec)) {
      return null;
    }
    return {
      routeDistanceMeters: Math.round(lengthKm * 1000),
      routeDurationMinutes: Math.max(1, Math.round(timeSec / 60)),
      provider: 'valhalla',
    };
  }

  private async fetchOrsRoute(
    origin: Wgs84Coord,
    destination: Wgs84Coord,
    mode: AccessibilityTravelMode,
    timeoutMs: number
  ): Promise<RoutedDistanceResult | null> {
    if (mode === 'transit') return null;
    const profile = mode === 'driving' ? 'driving-car' : 'foot-walking';
    const res = await this.fetchWithTimeout(
      `${this.orsBaseUrl}/v2/directions/${profile}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: this.orsApiKey ?? '',
        },
        body: JSON.stringify({
          coordinates: [
            [origin[0], origin[1]],
            [destination[0], destination[1]],
          ],
        }),
      },
      timeoutMs
    );
    if (!res.ok || !res.response.ok) return null;
    const data = (await res.response.json()) as {
      routes?: Array<{ summary?: { distance?: number; duration?: number } }>;
    };
    const summary = data?.routes?.[0]?.summary;
    if (
      typeof summary?.distance !== 'number' ||
      !Number.isFinite(summary.distance) ||
      typeof summary?.duration !== 'number' ||
      !Number.isFinite(summary.duration)
    ) {
      return null;
    }
    return {
      routeDistanceMeters: Math.round(summary.distance),
      routeDurationMinutes: Math.max(1, Math.round(summary.duration / 60)),
      provider: 'openrouteservice',
    };
  }

  private async fetchOsrmRoute(
    origin: Wgs84Coord,
    destination: Wgs84Coord,
    mode: AccessibilityTravelMode,
    timeoutMs: number
  ): Promise<RoutedDistanceResult | null> {
    if (mode === 'transit') return null;
    const profile = mode === 'driving' ? 'driving' : 'foot';
    const url = `${this.osrmBaseUrl}/route/v1/${profile}/${origin[0]},${origin[1]};${destination[0]},${destination[1]}?overview=false`;
    const res = await this.fetchWithTimeout(url, { method: 'GET' }, timeoutMs);
    if (!res.ok || !res.response.ok) return null;
    const data = (await res.response.json()) as {
      routes?: Array<{ distance?: number; duration?: number }>;
    };
    const route = data?.routes?.[0];
    if (
      typeof route?.distance !== 'number' ||
      !Number.isFinite(route.distance) ||
      typeof route?.duration !== 'number' ||
      !Number.isFinite(route.duration)
    ) {
      return null;
    }
    return {
      routeDistanceMeters: Math.round(route.distance),
      routeDurationMinutes: Math.max(1, Math.round(route.duration / 60)),
      provider: 'osrm',
    };
  }
}

export function createRoutedIsochroneProviderAdapterFromEnv(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {}
): RoutedIsochroneProviderAdapter {
  const rawProvider = env.ISOCHRONE_ROUTING_PROVIDER?.trim().toLowerCase();
  const provider: RoutingBackendKind | null =
    rawProvider === 'valhalla' || rawProvider === 'openrouteservice' || rawProvider === 'osrm'
      ? rawProvider
      : null;

  const parsedTimeout = Number(env.ROUTING_TIMEOUT_MS);
  const defaultTimeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 50 ? parsedTimeout : DEFAULT_TIMEOUT_MS;

  return new RoutedIsochroneProviderAdapter({
    provider,
    valhallaBaseUrl: env.VALHALLA_BASE_URL,
    orsBaseUrl: env.ORS_BASE_URL || (env.ORS_API_KEY ? 'https://api.openrouteservice.org' : undefined),
    orsApiKey: env.ORS_API_KEY,
    osrmBaseUrl: env.OSRM_BASE_URL,
    defaultTimeoutMs,
  });
}
