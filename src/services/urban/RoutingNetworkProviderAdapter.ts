/**
 * ============================================================
 * FILE: src/services/urban/RoutingNetworkProviderAdapter.ts
 * PURPOSE:
 *   HTTP network-routing adapter implementing AccessibilityNetworkProvider
 *   for Valhalla, OSRM, and OpenRouteService isochrone engines.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] origins and reject Null-Island [0, 0]
 *   - Request 5, 10, and 15 minute walking isochrones from the configured engine
 *   - Enforce strict request timeouts via AbortController
 *   - Validate all returned GeoJSON Polygon features against EPSG:4326 bounds
 *   - Return explicit 'unavailable' or 'timeout' statuses without ever
 *     synthesizing radial circles or fallback polygons
 *
 * ARCHITECTURE ROLE:
 *   Framework-free urban routing adapter injected into AccessibilityScorecardService
 *   (server.ts POST /api/accessibility/scorecard) and AgentEngineDeps
 *   (src/agent-core/tools/routedIsochrone.ts).
 *
 * KEY ELEMENTS:
 *   - RoutingEngineKind ('valhalla' | 'osrm' | 'openrouteservice')
 *   - RoutingNetworkProviderConfig
 *   - HttpRoutingNetworkProvider
 *   - createRoutingNetworkProvider / createRoutingNetworkProviderFromEnv
 *
 * DEPENDENCIES:
 *   - @turf/area (largest polygon selection when upstream returns MultiPolygon)
 *   - ../spatial-validation.service (validateAndSanitizeFeature)
 *   - ../../types/spatial (isValidWgs84Coord, nullIslandGuard)
 *   - ../../types/accessibilityScorecard (AccessibilityNetworkProvider, etc.)
 *
 * DATA FLOW:
 *   Input:  AccessibilityNetworkRequest { origin, minutes, mode, timeoutMs }
 *   Output: NetworkContourResult ('available' with validated 5/10/15-min polygons,
 *           or 'unavailable' / 'timeout' with reason and networkVersion)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation supporting Valhalla, OSRM, and
 *     OpenRouteService isochrone APIs with strict timeout and polygon validation.
 *
 * AI AGENT NOTES:
 *   - Coordinates are always EPSG:4326 [longitude, latitude].
 *   - Never fall back to radial buffers or synthetic polygons when upstream
 *     routing is unconfigured, unreachable, invalid, or times out.
 * ============================================================
 */

import area from '@turf/area';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { validateAndSanitizeFeature } from '../spatial-validation.service';
import { isValidWgs84Coord, nullIslandGuard } from '../../types/spatial';
import type {
  AccessibilityMinutes,
  AccessibilityNetworkProvider,
  AccessibilityNetworkRequest,
  NetworkContourResult,
  NetworkContourSet,
} from '../../types/accessibilityScorecard';

export type RoutingEngineKind = 'valhalla' | 'osrm' | 'openrouteservice';

export interface RoutingNetworkProviderConfig {
  provider: RoutingEngineKind;
  baseUrl: string;
  apiKey?: string;
  networkVersion?: string;
  fetchImpl?: typeof fetch;
}

export interface RoutedNetworkProviderHandle extends AccessibilityNetworkProvider {
  readonly providerName: RoutingEngineKind;
  readonly baseUrl: string;
  readonly host: string;
  readonly networkVersion: string;
}

const REQUIRED_MINUTES: readonly AccessibilityMinutes[] = [5, 10, 15];

function normalizeBaseUrl(rawUrl: string): { baseUrl: string; host: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid routing engine URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Routing engine URL must use http or https: ${rawUrl}`);
  }
  return {
    baseUrl: parsed.toString().replace(/\/+$/, ''),
    host: parsed.hostname.toLowerCase(),
  };
}

function validateOriginCoord(origin: [number, number]): string | null {
  if (!Array.isArray(origin) || origin.length !== 2 || !isValidWgs84Coord(origin)) {
    return 'origin must be a finite EPSG:4326 [longitude, latitude] coordinate.';
  }
  try {
    nullIslandGuard(origin);
  } catch {
    return 'Null-Island coordinates [0,0] are rejected by spatial guardrail.';
  }
  return null;
}

function extractLargestPolygon(geometry: Polygon | MultiPolygon): Polygon | null {
  if (geometry.type === 'Polygon') {
    return geometry;
  }
  if (geometry.type === 'MultiPolygon') {
    let best: Polygon | null = null;
    let maxArea = -1;
    for (const coords of geometry.coordinates) {
      if (!Array.isArray(coords) || coords.length === 0 || !Array.isArray(coords[0]) || coords[0].length < 4) {
        continue;
      }
      const candidate: Polygon = { type: 'Polygon', coordinates: coords };
      const candidateArea = area(candidate);
      if (candidateArea > maxArea) {
        maxArea = candidateArea;
        best = candidate;
      }
    }
    return best;
  }
  return null;
}

function extractMinutesFromProperties(
  props: Record<string, unknown> | null | undefined,
  provider: RoutingEngineKind
): number | null {
  if (!props || typeof props !== 'object') return null;

  const rawContour = props.contour ?? props.minutes ?? props.time;
  if (typeof rawContour === 'number' && Number.isFinite(rawContour)) {
    return Math.round(rawContour);
  }

  const rawValue = props.value;
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    // OpenRouteService returns time ranges in seconds (300, 600, 900)
    if (provider === 'openrouteservice' || rawValue >= 60) {
      return Math.round(rawValue / 60);
    }
    return Math.round(rawValue);
  }

  return null;
}

function validatePolygonCoordinates(polygon: Polygon): void {
  if (!Array.isArray(polygon.coordinates) || polygon.coordinates.length === 0) {
    throw new Error('Polygon has no coordinate rings.');
  }
  for (const ring of polygon.coordinates) {
    if (!Array.isArray(ring) || ring.length < 4) {
      throw new Error('Polygon ring must contain at least 4 positions.');
    }
    for (const pos of ring) {
      if (
        !Array.isArray(pos) ||
        pos.length < 2 ||
        !isValidWgs84Coord([pos[0], pos[1]])
      ) {
        throw new Error('Contour polygon contains invalid EPSG:4326 coordinates.');
      }
      nullIslandGuard([pos[0], pos[1]]);
    }
  }
}

function parseContoursFromFeatureCollection(
  payload: unknown,
  provider: RoutingEngineKind,
  fallbackNetworkVersion: string
): NetworkContourSet {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Routing engine returned a non-object payload.');
  }
  const fc = payload as Partial<FeatureCollection> & {
    metadata?: { engine?: { version?: string; build_date?: string } };
    networkVersion?: string;
  };
  if (fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) {
    throw new Error('Routing engine response is not a GeoJSON FeatureCollection.');
  }

  const byMinutes = new Map<number, Feature<Polygon>>();

  for (const rawFeature of fc.features) {
    if (!rawFeature || rawFeature.type !== 'Feature' || !rawFeature.geometry) {
      continue;
    }
    if (rawFeature.geometry.type !== 'Polygon' && rawFeature.geometry.type !== 'MultiPolygon') {
      continue;
    }
    const minutes = extractMinutesFromProperties(
      rawFeature.properties as Record<string, unknown> | null | undefined,
      provider
    );
    if (minutes === null || !REQUIRED_MINUTES.includes(minutes as AccessibilityMinutes)) {
      continue;
    }
    const polygon = extractLargestPolygon(rawFeature.geometry);
    if (!polygon) continue;

    validatePolygonCoordinates(polygon);

    const normalizedFeature: Feature<Polygon> = {
      type: 'Feature',
      geometry: polygon,
      properties: {
        ...(rawFeature.properties ?? {}),
        minutes,
        mode: 'walking',
        routingProvider: provider,
      },
    };
    validateAndSanitizeFeature(
      normalizedFeature as unknown as Parameters<typeof validateAndSanitizeFeature>[0]
    );
    byMinutes.set(minutes, normalizedFeature);
  }

  const minutes5 = byMinutes.get(5);
  const minutes10 = byMinutes.get(10);
  const minutes15 = byMinutes.get(15);

  if (!minutes5 || !minutes10 || !minutes15) {
    const missing = REQUIRED_MINUTES.filter((m) => !byMinutes.has(m));
    throw new Error(
      `Routing engine response missing required walking contour(s): ${missing.join(', ')} min.`
    );
  }

  const engineVersion = fc.metadata?.engine?.version;
  const networkVersion =
    (typeof fc.networkVersion === 'string' && fc.networkVersion.trim()) ||
    (typeof engineVersion === 'string' && engineVersion.trim()
      ? `${provider}:${engineVersion.trim()}`
      : fallbackNetworkVersion);

  return {
    minutes5,
    minutes10,
    minutes15,
    networkVersion,
  };
}

export class HttpRoutingNetworkProvider implements RoutedNetworkProviderHandle {
  public readonly providerName: RoutingEngineKind;
  public readonly baseUrl: string;
  public readonly host: string;
  public readonly networkVersion: string;
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;

  public constructor(config: RoutingNetworkProviderConfig) {
    const { baseUrl, host } = normalizeBaseUrl(config.baseUrl);
    this.providerName = config.provider;
    this.baseUrl = baseUrl;
    this.host = host;
    this.apiKey = config.apiKey?.trim() || undefined;
    this.networkVersion = config.networkVersion?.trim() || `${config.provider}:${host}`;
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  public async getContours(request: AccessibilityNetworkRequest): Promise<NetworkContourResult> {
    const coordError = validateOriginCoord(request.origin);
    if (coordError) {
      throw new Error(coordError);
    }

    const timeoutMs = Number.isFinite(request.timeoutMs) && request.timeoutMs > 0
      ? request.timeoutMs
      : 5_000;

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await this.dispatchRequest(request, controller.signal);
      if (!response.ok) {
        return {
          status: 'unavailable',
          reason: `Routing engine (${this.providerName}) returned HTTP ${response.status}.`,
          networkVersion: this.networkVersion,
        };
      }

      const payload = await response.json();
      const contours = parseContoursFromFeatureCollection(
        payload,
        this.providerName,
        this.networkVersion
      );
      return {
        status: 'available',
        contours,
      };
    } catch (error) {
      if (timedOut || controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        return {
          status: 'timeout',
          reason: `Routing engine (${this.providerName}) exceeded the ${timeoutMs}ms timeout bound.`,
          networkVersion: this.networkVersion,
        };
      }
      const message = error instanceof Error ? error.message : String(error);
      return {
        status: 'unavailable',
        reason: `Routing engine (${this.providerName}) unavailable: ${message}`,
        networkVersion: this.networkVersion,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async dispatchRequest(
    request: AccessibilityNetworkRequest,
    signal: AbortSignal
  ): Promise<Response> {
    const [lng, lat] = request.origin;
    const minutes = request.minutes.length > 0 ? [...request.minutes] : [...REQUIRED_MINUTES];

    if (this.providerName === 'valhalla') {
      return this.fetchImpl(`${this.baseUrl}/isochrone`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          locations: [{ lat, lon: lng }],
          costing: 'pedestrian',
          contours: minutes.map((time) => ({ time })),
          polygons: true,
        }),
        signal,
      });
    }

    if (this.providerName === 'openrouteservice') {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json, application/geo+json',
      };
      if (this.apiKey) {
        headers.Authorization = this.apiKey;
      }
      return this.fetchImpl(`${this.baseUrl}/v2/isochrones/foot-walking`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          locations: [[lng, lat]],
          range: minutes.map((m) => m * 60),
          range_type: 'time',
        }),
        signal,
      });
    }

    // OSRM-compatible isochrone endpoint
    const url = new URL(`${this.baseUrl}/isochrone/v1/foot/${lng},${lat}`);
    url.searchParams.set('contours_minutes', minutes.join(','));
    url.searchParams.set('polygons', 'true');
    return this.fetchImpl(url.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json, application/geo+json',
      },
      signal,
    });
  }
}

export function createRoutingNetworkProvider(
  config: RoutingNetworkProviderConfig
): RoutedNetworkProviderHandle {
  return new HttpRoutingNetworkProvider(config);
}

function parseProviderKind(raw?: string): RoutingEngineKind | null {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === 'valhalla' || normalized === 'osrm' || normalized === 'openrouteservice') {
    return normalized;
  }
  return null;
}

/**
 * Resolves a configured routing network provider from environment variables.
 * Returns undefined when no routing engine URL is configured so callers preserve
 * explicit `status: 'unavailable'` without fabricating radial contours.
 */
export function createRoutingNetworkProviderFromEnv(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
  fetchImpl?: typeof fetch
): RoutedNetworkProviderHandle | undefined {
  const genericUrl = env.ROUTING_ENGINE_URL?.trim();
  const explicitProvider = parseProviderKind(env.ROUTING_ENGINE_PROVIDER);
  const genericApiKey = env.ROUTING_ENGINE_API_KEY?.trim();
  const networkVersion = env.ROUTING_NETWORK_VERSION?.trim();

  if (genericUrl) {
    const provider: RoutingEngineKind =
      explicitProvider ??
      (genericUrl.toLowerCase().includes('openrouteservice')
        ? 'openrouteservice'
        : genericUrl.toLowerCase().includes('osrm')
          ? 'osrm'
          : 'valhalla');
    return createRoutingNetworkProvider({
      provider,
      baseUrl: genericUrl,
      apiKey: genericApiKey || env.OPENROUTESERVICE_API_KEY?.trim(),
      networkVersion,
      fetchImpl,
    });
  }

  if (env.VALHALLA_URL?.trim()) {
    return createRoutingNetworkProvider({
      provider: 'valhalla',
      baseUrl: env.VALHALLA_URL.trim(),
      networkVersion,
      fetchImpl,
    });
  }

  if (env.OSRM_URL?.trim()) {
    return createRoutingNetworkProvider({
      provider: 'osrm',
      baseUrl: env.OSRM_URL.trim(),
      networkVersion,
      fetchImpl,
    });
  }

  if (env.OPENROUTESERVICE_URL?.trim()) {
    return createRoutingNetworkProvider({
      provider: 'openrouteservice',
      baseUrl: env.OPENROUTESERVICE_URL.trim(),
      apiKey: env.OPENROUTESERVICE_API_KEY?.trim() || genericApiKey,
      networkVersion,
      fetchImpl,
    });
  }

  return undefined;
}
