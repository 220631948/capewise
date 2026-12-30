/**
 * ============================================================
 * FILE: src/services/urban/ValhallaNetworkProvider.ts
 * PURPOSE:
 *   Internal AccessibilityNetworkProvider adapter that queries a private,
 *   self-hosted Valhalla pedestrian routing container scoped to a versioned
 *   Western Cape OpenStreetMap extract.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 and Null Island origin coordinates before any HTTP call
 *   - Query private Valhalla POST /isochrone for 5, 10, and 15 minute contours
 *   - Enforce strict request timeout bounds with AbortController cleanup
 *   - Tag every returned NetworkContourSet with the active Western Cape extract version
 *   - Expose checkHealth() against Valhalla GET /status
 *   - Return explicit 'unavailable' or 'timeout' results without synthetic fallback
 *
 * ARCHITECTURE ROLE:
 *   Concrete AccessibilityNetworkProvider wired into AccessibilityScorecardService
 *   on the backend Express host.
 *
 * KEY ELEMENTS:
 *   - ValhallaNetworkProvider
 *   - ValhallaNetworkProviderOptions
 *   - ValhallaHealthStatus
 *
 * DEPENDENCIES:
 *   - @/types/accessibilityScorecard (AccessibilityNetworkProvider, NetworkContourResult)
 *   - @/types/spatial (isValidWgs84Coord, nullIslandGuard)
 *   - @/services/spatial-validation.service (ValidationError)
 *
 * DATA FLOW:
 *   Input: AccessibilityNetworkRequest ({ origin, minutes, mode, timeoutMs }).
 *   Output: NetworkContourResult ('available' with 5/10/15 polygons or 'unavailable'/'timeout').
 *
 * CHANGE NOTES:
 *   - Created 2026-12-29 for self-hosted Cape Town pedestrian routing engine.
 *
 * AI AGENT NOTES:
 *   - Never synthesize radial fallback geometry when Valhalla is unreachable.
 *   - Validate origin coordinates before issuing any network request.
 * ============================================================
 */

import { ValidationError } from '../spatial-validation.service';
import { isValidWgs84Coord, nullIslandGuard, type Wgs84Coord } from '../../types/spatial';
import type {
  AccessibilityMinutes,
  AccessibilityNetworkProvider,
  AccessibilityNetworkRequest,
  NetworkContourResult,
  NetworkContourSet
} from '../../types/accessibilityScorecard';

export const DEFAULT_WESTERN_CAPE_NETWORK_VERSION = 'OSM_WESTERN_CAPE_2026_Q4';

export interface ValhallaNetworkProviderOptions {
  baseUrl: string;
  networkVersion?: string;
  fetchImpl?: typeof fetch;
}

export interface ValhallaHealthStatus {
  healthy: boolean;
  networkVersion: string;
  engineVersion: string | null;
  latencyMs: number;
  reason?: string;
}

function normalizeInternalBaseUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ValidationError(
      'VALHALLA_ROUTING_URL must be a valid http or https URL.',
      'invalid-routing-url'
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError(
      'VALHALLA_ROUTING_URL must use http or https protocol.',
      'invalid-routing-url'
    );
  }
  return parsed;
}

function assertValidOrigin(origin: Wgs84Coord): void {
  if (!Array.isArray(origin) || origin.length !== 2 || !isValidWgs84Coord(origin)) {
    throw new ValidationError(
      'origin must be a finite EPSG:4326 [longitude, latitude] coordinate.',
      'invalid-coordinate'
    );
  }
  try {
    nullIslandGuard(origin);
  } catch {
    throw new ValidationError('Null-Island coordinates [0,0] are not valid.', 'null-island');
  }
}

function extractPolygonFeature(
  feature: GeoJSON.Feature,
  minutes: AccessibilityMinutes,
  networkVersion: string
): GeoJSON.Feature<GeoJSON.Polygon> | null {
  if (!feature || feature.type !== 'Feature' || !feature.geometry) return null;

  if (feature.geometry.type === 'Polygon') {
    return {
      type: 'Feature',
      properties: {
        ...(feature.properties ?? {}),
        minutes,
        networkVersion,
        geometryKind: 'routed-network'
      },
      geometry: feature.geometry
    };
  }

  if (feature.geometry.type === 'MultiPolygon' && feature.geometry.coordinates.length > 0) {
    // Pick the primary pedestrian polygon ring with the most vertices
    let primary = feature.geometry.coordinates[0];
    for (const poly of feature.geometry.coordinates) {
      if ((poly[0]?.length ?? 0) > (primary[0]?.length ?? 0)) {
        primary = poly;
      }
    }
    return {
      type: 'Feature',
      properties: {
        ...(feature.properties ?? {}),
        minutes,
        networkVersion,
        geometryKind: 'routed-network'
      },
      geometry: {
        type: 'Polygon',
        coordinates: primary
      }
    };
  }

  return null;
}

function parseValhallaIsochrones(
  payload: unknown,
  networkVersion: string
): NetworkContourSet | null {
  if (!payload || typeof payload !== 'object') return null;
  const fc = payload as { type?: unknown; features?: unknown };
  if (fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) {
    return null;
  }

  const byMinutes = new Map<AccessibilityMinutes, GeoJSON.Feature<GeoJSON.Polygon>>();
  for (const rawFeature of fc.features) {
    if (!rawFeature || typeof rawFeature !== 'object') continue;
    const feature = rawFeature as GeoJSON.Feature;
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const contourMinutes = Number(props.contour ?? props.minutes);
    if (contourMinutes !== 5 && contourMinutes !== 10 && contourMinutes !== 15) {
      continue;
    }
    const polygon = extractPolygonFeature(feature, contourMinutes, networkVersion);
    if (polygon) {
      byMinutes.set(contourMinutes, polygon);
    }
  }

  const minutes5 = byMinutes.get(5);
  const minutes10 = byMinutes.get(10);
  const minutes15 = byMinutes.get(15);
  if (!minutes5 || !minutes10 || !minutes15) {
    return null;
  }

  return {
    minutes5,
    minutes10,
    minutes15,
    networkVersion
  };
}

export class ValhallaNetworkProvider implements AccessibilityNetworkProvider {
  private readonly baseUrl: URL;
  private readonly networkVersion: string;
  private readonly fetchImpl: typeof fetch;

  public constructor(options: ValhallaNetworkProviderOptions) {
    this.baseUrl = normalizeInternalBaseUrl(options.baseUrl);
    this.networkVersion =
      options.networkVersion?.trim() || DEFAULT_WESTERN_CAPE_NETWORK_VERSION;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  public getNetworkVersion(): string {
    return this.networkVersion;
  }

  public async checkHealth(timeoutMs = 1500): Promise<ValhallaHealthStatus> {
    const startMs = Date.now();
    const statusUrl = new URL('/status', this.baseUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await this.fetchImpl(statusUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      const latencyMs = Date.now() - startMs;
      if (!response.ok) {
        return {
          healthy: false,
          networkVersion: this.networkVersion,
          engineVersion: null,
          latencyMs,
          reason: `Routing container health probe returned HTTP ${response.status}.`
        };
      }
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const engineVersion = typeof data.version === 'string' ? data.version : null;
      return {
        healthy: true,
        networkVersion: this.networkVersion,
        engineVersion,
        latencyMs
      };
    } catch (error) {
      return {
        healthy: false,
        networkVersion: this.networkVersion,
        engineVersion: null,
        latencyMs: Date.now() - startMs,
        reason: error instanceof Error ? error.message : 'Routing container unreachable.'
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async getContours(
    request: AccessibilityNetworkRequest
  ): Promise<NetworkContourResult> {
    // Enforce EPSG:4326 and Null Island validation BEFORE contacting the routing container.
    assertValidOrigin(request.origin);

    const [lon, lat] = request.origin;
    const isochroneUrl = new URL('/isochrone', this.baseUrl);
    const controller = new AbortController();
    let timedOut = false;
    const timeoutMs = Math.max(1, request.timeoutMs);
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await this.fetchImpl(isochroneUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          locations: [{ lat, lon }],
          costing: 'pedestrian',
          contours: request.minutes.map((time) => ({ time })),
          polygons: true,
          denoise: 0.5,
          generalize: 25
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        return {
          status: 'unavailable',
          reason: `Internal routing engine returned HTTP ${response.status}.`,
          networkVersion: this.networkVersion
        };
      }

      const headerVersion = response.headers.get('x-network-version')?.trim();
      const activeVersion = headerVersion || this.networkVersion;
      const payload = await response.json();
      const contours = parseValhallaIsochrones(payload, activeVersion);

      if (!contours) {
        return {
          status: 'unavailable',
          reason: 'Internal routing engine returned incomplete 5/10/15 minute pedestrian contours.',
          networkVersion: activeVersion
        };
      }

      return {
        status: 'available',
        contours
      };
    } catch (error) {
      const isAbort =
        timedOut ||
        (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'));
      if (isAbort) {
        console.warn('[ACCESSIBILITY_ROUTING] Valhalla isochrone request timed out.', {
          provider: 'valhalla',
          timeoutMs,
          networkVersion: this.networkVersion
        });
        return {
          status: 'timeout',
          reason: `Network routing exceeded the ${timeoutMs}ms bound.`,
          networkVersion: this.networkVersion
        };
      }
      return {
        status: 'unavailable',
        reason: 'Internal routing engine is unreachable; no network contour was generated.',
        networkVersion: this.networkVersion
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
