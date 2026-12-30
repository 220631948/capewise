/**
 * ============================================================
 * FILE: src/services/earthObservation/spectralSampleClient.ts
 * PURPOSE:
 *   Browser-safe adapter for GET /api/raster/stac/sample.
 *   Fetches server-sampled Sentinel-2 L2A COG spectral metrics (NDVI, NDWI,
 *   NBR + SCL pixel quality) without bundling geotiff into client chunks.
 *
 * RESPONSIBILITIES:
 *   - Extract valid EPSG:4326 [lng, lat] parcel coordinates (rejecting [0, 0]).
 *   - Execute bounded GET request with AbortSignal propagation.
 *   - Use defensive response.status checks and JSON try/catch parsing.
 *   - Map responses into explicit outcome variants for 10-state UI rendering.
 *
 * ARCHITECTURE ROLE:
 *   Thin browser client consumed by SpectralVegetationSection.
 *
 * KEY ELEMENTS:
 *   - extractSpectralCenter()
 *   - buildSpectralSampleUrl()
 *   - fetchSpectralSample()
 *
 * DEPENDENCIES:
 *   - @/types/spatial, @/types/earthObservation, @/utils/coordinateGuards
 *   - Zero geotiff or server-only imports.
 *
 * DATA FLOW:
 *   Input: [lng, lat] coordinates + bufferMeters
 *   Output: SpectralSampleFetchOutcome
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import type { ErfRecord } from '@/types/spatial';
import type { SpectralSampleResult } from '@/types/earthObservation';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';

export type SpectralSampleFetchOutcome =
  | { kind: 'ok'; result: SpectralSampleResult }
  | { kind: 'unmeasured'; result: SpectralSampleResult }
  | { kind: 'unavailable'; result: SpectralSampleResult }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export interface SpectralSampleClientDeps {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  bufferMeters?: number;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_BUFFER_METERS = 40;

export function extractSpectralCenter(feature: ErfRecord): [number, number] | null {
  const anyFeat = feature as unknown as Record<string, unknown>;
  const centerCandidate =
    anyFeat.center ??
    (anyFeat.centroidLng !== undefined && anyFeat.centroidLat !== undefined
      ? [anyFeat.centroidLng, anyFeat.centroidLat]
      : null);
  return extractValidLngLat(centerCandidate, NULL_ISLAND_EPSILON_1E4);
}

export function buildSpectralSampleUrl(
  center: [number, number],
  bufferMeters: number = DEFAULT_BUFFER_METERS,
): string {
  const params = new URLSearchParams({
    lng: String(center[0]),
    lat: String(center[1]),
    bufferMeters: String(bufferMeters),
  });
  return `/api/raster/stac/sample?${params.toString()}`;
}

export async function fetchSpectralSample(
  center: [number, number],
  deps: SpectralSampleClientDeps = {},
): Promise<SpectralSampleFetchOutcome> {
  const validCenter = extractValidLngLat(center, NULL_ISLAND_EPSILON_1E4);
  if (!validCenter) {
    return {
      kind: 'error',
      status: null,
      message: 'Valid parcel coordinates are required for satellite spectral sampling.',
    };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const url = buildSpectralSampleUrl(validCenter, deps.bufferMeters ?? DEFAULT_BUFFER_METERS);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  deps.signal?.addEventListener('abort', onExternalAbort, { once: true });

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
  } catch {
    if (controller.signal.aborted && !deps.signal?.aborted) {
      return {
        kind: 'error',
        status: 504,
        message: 'Sentinel-2 spectral sampling timed out. Please try again.',
      };
    }
    return { kind: 'offline' };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onExternalAbort);
  }

  let body: { data?: SpectralSampleResult; message?: string } | null = null;
  try {
    body = (await response.json()) as { data?: SpectralSampleResult; message?: string };
  } catch {
    body = null;
  }

  if (response.status === 200 && body?.data) {
    if (body.data.indexComputed && body.data.status === 'measured') {
      return { kind: 'ok', result: body.data };
    }
    return { kind: 'unmeasured', result: body.data };
  }

  if (
    (response.status === 502 || response.status === 504) &&
    body?.data?.status === 'upstream_unavailable'
  ) {
    return { kind: 'unavailable', result: body.data };
  }

  if (response.status === 401) return { kind: 'unauthorized' };
  if (response.status === 403) return { kind: 'forbidden' };

  return {
    kind: 'error',
    status: response.status,
    message: body?.message ?? `Sentinel-2 spectral sampling failed (HTTP ${response.status}).`,
  };
}
