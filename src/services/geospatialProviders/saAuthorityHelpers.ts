/**
 * ============================================================
 * FILE: src/services/geospatialProviders/saAuthorityHelpers.ts
 * PURPOSE:
 *   Shared read-only CRS validation, Null-Island [0, 0] rejection,
 *   bounded-timeout HTTP probing, and GeoJSON feature sanitization
 *   utilities for South African national geospatial authority
 *   connectors (SANBI, CSG, NGI, SANSA).
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [minLng, minLat, maxLng, maxLat] bounding boxes
 *     and reject Null-Island [0, 0] or inverted/out-of-bounds coordinates
 *   - Validate South African national extent bounds ([16, -35.5, 33.5, -21.5])
 *   - Enforce bounded upstream timeouts (AbortSignal.timeout) on all
 *     read-only probes and feature requests so slow government servers
 *     never stall Express 5 workers
 *   - Sanitize GeoJSON FeatureCollections to strip Null-Island or malformed
 *     geometries before returning them to callers
 *   - Produce typed ProviderHealthStatus objects for ready, unconfigured,
 *     degraded, and offline states
 *
 * ARCHITECTURE ROLE:
 *   Internal helper shared by SanbiProvider, CsgProvider, NgiProvider,
 *   and SansaProvider under src/services/geospatialProviders/.
 *
 * KEY ELEMENTS:
 *   - SA_AUTHORITY_DEFAULT_TIMEOUT_MS (8000)
 *   - SOUTH_AFRICA_BOUNDS_EPSG4326
 *   - validateSouthAfricaBbox()
 *   - sanitizeEpsg4326FeatureCollection()
 *   - probeReadOnlyAuthorityHealth()
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (ProviderHealthStatus)
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - geojson (Feature, FeatureCollection)
 *
 * DATA FLOW:
 *   Input: Endpoint URLs, EPSG:4326 bounding boxes, raw GeoJSON responses
 *   Output: Validated bboxes, sanitized FeatureCollections, typed health status
 *
 * CHANGE NOTES:
 *   - Created as shared contract for Tier-1 South African authority connectors.
 *
 * AI AGENT NOTES:
 *   - All connectors are strictly read-only (GET/HEAD only).
 *   - Never fabricate features or return 'ready' when an endpoint is unreachable.
 * ============================================================
 */

import type { Feature, FeatureCollection } from 'geojson';
import type { ProviderHealthStatus } from '@/types/geospatialProvider';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '@/utils/coordinateGuards';

export const SA_AUTHORITY_DEFAULT_TIMEOUT_MS = 8_000;

/**
 * South African mainland + coastal shelf bounding box in EPSG:4326
 * [minLng, minLat, maxLng, maxLat].
 */
export const SOUTH_AFRICA_BOUNDS_EPSG4326: readonly [number, number, number, number] = [
  16.0, -35.5, 33.5, -21.5,
];

export interface AuthorityConnectorOptions {
  endpointUrl?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export interface BboxValidationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Validates an EPSG:4326 [minLng, minLat, maxLng, maxLat] bounding box.
 * Rejects Null-Island [0, 0] corners/center, non-finite values, inverted
 * coordinates, and boxes entirely outside South Africa.
 */
export function validateSouthAfricaBbox(
  bbox: readonly [number, number, number, number],
): BboxValidationResult {
  if (!Array.isArray(bbox) || bbox.length !== 4) {
    return { valid: false, reason: 'Bounding box must be a 4-element EPSG:4326 tuple [minLng, minLat, maxLng, maxLat].' };
  }

  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (
    !isValidLngLat(minLng, minLat, NULL_ISLAND_EPSILON_1E4) ||
    !isValidLngLat(maxLng, maxLat, NULL_ISLAND_EPSILON_1E4)
  ) {
    return {
      valid: false,
      reason: 'Bounding box contains Null-Island [0, 0] or out-of-bounds EPSG:4326 coordinates.',
    };
  }

  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (!isValidLngLat(centerLng, centerLat, NULL_ISLAND_EPSILON_1E4)) {
    return {
      valid: false,
      reason: 'Bounding box center resolves to Null-Island [0, 0].',
    };
  }

  if (minLng >= maxLng || minLat >= maxLat) {
    return {
      valid: false,
      reason: 'Bounding box must satisfy minLng < maxLng and minLat < maxLat in EPSG:4326 [lng, lat] order.',
    };
  }

  const [saMinLng, saMinLat, saMaxLng, saMaxLat] = SOUTH_AFRICA_BOUNDS_EPSG4326;
  const intersectsSouthAfrica =
    minLng <= saMaxLng && maxLng >= saMinLng && minLat <= saMaxLat && maxLat >= saMinLat;

  if (!intersectsSouthAfrica) {
    return {
      valid: false,
      reason: 'Bounding box falls outside South African EPSG:4326 coverage bounds.',
    };
  }

  return { valid: true };
}

function extractSampleCoordinate(coords: unknown): [number, number] | null {
  if (!Array.isArray(coords) || coords.length === 0) return null;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    return [coords[0], coords[1]];
  }
  return extractSampleCoordinate(coords[0]);
}

/**
 * Filters a raw GeoJSON FeatureCollection to retain only features with valid
 * EPSG:4326 coordinates outside Null-Island [0, 0].
 */
export function sanitizeEpsg4326FeatureCollection(raw: unknown): FeatureCollection {
  if (
    !raw ||
    typeof raw !== 'object' ||
    (raw as { type?: unknown }).type !== 'FeatureCollection' ||
    !Array.isArray((raw as { features?: unknown }).features)
  ) {
    return { type: 'FeatureCollection', features: [] };
  }

  const validFeatures: Feature[] = [];
  for (const item of (raw as { features: unknown[] }).features) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as {
      type?: unknown;
      geometry?: { type?: string; coordinates?: unknown } | null;
      properties?: Record<string, unknown> | null;
      id?: string | number;
    };
    if (candidate.type !== 'Feature' || !candidate.geometry) continue;
    const sample = extractSampleCoordinate(candidate.geometry.coordinates);
    if (!sample || !isValidLngLat(sample[0], sample[1], NULL_ISLAND_EPSILON_1E4)) {
      continue;
    }
    validFeatures.push({
      type: 'Feature',
      id: candidate.id,
      geometry: candidate.geometry as Feature['geometry'],
      properties: candidate.properties ?? {},
    });
  }

  return {
    type: 'FeatureCollection',
    features: validFeatures,
  };
}

/**
 * Performs a bounded-timeout, read-only health check against a configured
 * South African authority endpoint. Surfaces explicit 'unconfigured',
 * 'degraded', 'offline', or 'ready' states.
 */
export async function probeReadOnlyAuthorityHealth(params: {
  authorityName: string;
  endpointUrl: string | undefined;
  probePath: string;
  unconfiguredHint: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}): Promise<ProviderHealthStatus> {
  const {
    authorityName,
    endpointUrl,
    probePath,
    unconfiguredHint,
    timeoutMs = SA_AUTHORITY_DEFAULT_TIMEOUT_MS,
    fetchFn = globalThis.fetch,
  } = params;

  if (!endpointUrl || !endpointUrl.trim()) {
    return {
      status: 'unconfigured',
      message: `${authorityName} connector is unconfigured. ${unconfiguredHint}`,
      lastChecked: new Date().toISOString(),
      details: { readOnly: true, crs: 'EPSG:4326', configured: false },
    };
  }

  const startTime = Date.now();
  const base = endpointUrl.replace(/\/+$/, '');
  const probeUrl = probePath.startsWith('?') ? `${base}${probePath}` : `${base}/${probePath.replace(/^\/+/, '')}`;

  try {
    const res = await fetchFn(probeUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json, application/xml, text/xml, */*' },
    });
    const latencyMs = Date.now() - startTime;

    if (!res.ok) {
      return {
        status: res.status >= 500 ? 'offline' : 'degraded',
        message: `${authorityName} returned HTTP ${res.status}`,
        lastChecked: new Date().toISOString(),
        latencyMs,
        details: { readOnly: true, crs: 'EPSG:4326', httpStatus: res.status },
      };
    }

    return {
      status: 'ready',
      message: `${authorityName} read-only service responsive`,
      lastChecked: new Date().toISOString(),
      latencyMs,
      details: { readOnly: true, crs: 'EPSG:4326', endpoint: base },
    };
  } catch (err: unknown) {
    return {
      status: 'offline',
      message:
        err instanceof Error
          ? `${authorityName} unreachable: ${err.message}`
          : `${authorityName} service unreachable`,
      lastChecked: new Date().toISOString(),
      latencyMs: Date.now() - startTime,
      details: { readOnly: true, crs: 'EPSG:4326', endpoint: base },
    };
  }
}

/**
 * Reads an optional server-side environment variable safely across both
 * Node.js and browser bundles without referencing process when undefined.
 */
export function readOptionalEnv(name: string): string | undefined {
  if (typeof process === 'undefined' || !process.env) {
    return undefined;
  }
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}
