/**
 * ============================================================
 * FILE: src/services/spatial/environmentalHazardClient.ts
 * PURPOSE:
 *   Shared client for fetching metro-wide PostGIS environmental
 *   hazard verdicts from POST /api/spatial/parcels/:sg26/environmental-hazard.
 *
 * RESPONSIBILITIES:
 *   - Attach Firebase Bearer token when signed in
 *   - Forward AbortSignal for immediate parcel-switch cancellation
 *   - Reject Null Island [0, 0] and out-of-range coordinates before dispatch
 *   - Return explicit unavailable status when PostGIS/API is offline or unauthenticated
 *
 * ARCHITECTURE ROLE:
 *   Client service consumed by EnvironmentTab.tsx and ParcelPlanningTab.tsx
 *   via useParcelAsyncFetch. Replaces synchronous 7-box seed screening.
 *
 * KEY ELEMENTS:
 *   - EnvironmentalHazardFetchOutcome
 *   - extractParcelHazardInput
 *   - fetchParcelEnvironmentalHazard
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *   - @/types/environmentalHazard (EnvironmentalHazardResult)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 * ============================================================
 */

import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { auth } from '@/lib/firebase';
import type { EnvironmentalHazardResult } from '@/types/environmentalHazard';
import { resolveApiUrl } from '@/utils/apiConfig';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';

export interface EnvironmentalHazardFetchOutcome {
  status: 'ok' | 'unavailable' | 'unauthenticated';
  assessment: EnvironmentalHazardResult | null;
  unavailableMessage: string | null;
}

export interface ParcelHazardInput {
  sg26: string;
  coordinates: [number, number] | null;
  geometry: Feature<Polygon | MultiPolygon> | Polygon | MultiPolygon | null;
}

const SG26_CANDIDATE_PATTERN = /^[A-Z0-9]{21,26}$/;

/**
 * Extracts SG26 identifier, validated EPSG:4326 coordinates, and optional parcel geometry
 * from a drawer parcel feature.
 */
export function extractParcelHazardInput(feature: unknown): ParcelHazardInput | null {
  if (!feature || typeof feature !== 'object') return null;
  const feat = feature as Record<string, unknown>;
  const props = (feat.properties as Record<string, unknown> | undefined) ?? {};

  const rawSg26 = String(
    feat.sg26 ??
      props.sg26 ??
      props.sg26Code ??
      props.SG26_CODE ??
      props.prcl_key ??
      feat.id ??
      ''
  )
    .trim()
    .toUpperCase();

  const center = feat.center as
    | [number, number]
    | { lng?: number; lat?: number }
    | undefined;
  const centroidLng = feat.centroidLng as number | undefined;
  const centroidLat = feat.centroidLat as number | undefined;
  const lngLat = feat.lngLat as [number, number] | undefined;

  let rawCoords: [number, number] | { lng: number; lat: number } | null = null;
  if (center) {
    if (Array.isArray(center) && center.length >= 2) {
      rawCoords = [Number(center[0]), Number(center[1])];
    } else if (typeof center === 'object' && 'lng' in center && 'lat' in center) {
      if (typeof center.lng === 'number' && typeof center.lat === 'number') {
        rawCoords = [center.lng, center.lat];
      }
    }
  } else if (typeof centroidLng === 'number' && typeof centroidLat === 'number') {
    rawCoords = [centroidLng, centroidLat];
  } else if (Array.isArray(lngLat) && lngLat.length >= 2) {
    rawCoords = [Number(lngLat[0]), Number(lngLat[1])];
  }

  const coordinates = extractValidLngLat(rawCoords, NULL_ISLAND_EPSILON_1E4);

  const rawGeom = feat.geometry as { type?: string } | undefined;
  const geometry =
    rawGeom && (rawGeom.type === 'Polygon' || rawGeom.type === 'MultiPolygon')
      ? (rawGeom as Polygon | MultiPolygon)
      : null;

  if (!coordinates && !geometry) {
    return null;
  }

  // Fallback synthetic SG26 key only if parcel lacks a 21-26 char code;
  // server validates SG26 strictly and rejects malformed codes.
  const sg26 = SG26_CANDIDATE_PATTERN.test(rawSg26) ? rawSg26 : rawSg26;

  return {
    sg26,
    coordinates,
    geometry,
  };
}

/**
 * Queries POST /api/spatial/parcels/:sg26/environmental-hazard with AbortSignal support.
 * Never falls back to static 7-box seed polygons.
 */
export async function fetchParcelEnvironmentalHazard(
  input: ParcelHazardInput,
  signal: AbortSignal,
  deps?: {
    fetchImpl?: typeof fetch;
    getIdToken?: () => Promise<string | null>;
  }
): Promise<EnvironmentalHazardFetchOutcome> {
  if (!input.sg26) {
    return {
      status: 'unavailable',
      assessment: null,
      unavailableMessage:
        'Parcel identifier is missing; municipal environmental hazard screening cannot be queried.',
    };
  }

  const fetchImpl = deps?.fetchImpl ?? fetch;
  const getIdToken =
    deps?.getIdToken ??
    (async () => {
      try {
        return (await auth.currentUser?.getIdToken()) ?? null;
      } catch {
        return null;
      }
    });

  const token = await getIdToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const body: Record<string, unknown> = {};
  if (input.coordinates) {
    body.coordinates = input.coordinates;
  }
  if (input.geometry) {
    body.geometry = input.geometry;
  }

  const url = resolveApiUrl(
    `/api/spatial/parcels/${encodeURIComponent(input.sg26)}/environmental-hazard`
  );

  const response = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (response.status === 401 || response.status === 403) {
    return {
      status: 'unauthenticated',
      assessment: null,
      unavailableMessage:
        'Sign in to run metro-wide municipal environmental hazard screening for this parcel.',
    };
  }

  if (!response.ok) {
    let message =
      'Metro-wide environmental hazard screening is temporarily unavailable. Please retry shortly.';
    try {
      const payload = (await response.json()) as { message?: string };
      if (typeof payload?.message === 'string' && payload.message.trim().length > 0) {
        message = payload.message;
      }
    } catch {
      // keep default unavailable message
    }
    return {
      status: 'unavailable',
      assessment: null,
      unavailableMessage: message,
    };
  }

  const assessment = (await response.json()) as EnvironmentalHazardResult;
  return {
    status: 'ok',
    assessment,
    unavailableMessage: null,
  };
}
