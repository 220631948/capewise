/**
 * ============================================================
 * FILE: src/hooks/useParcelEnvironmentalHazard.ts
 * PURPOSE:
 *   Shared parcel-scoped hook combining synchronous promulgated floodline /
 *   coastal setback screening (with explicit coverage-scope metadata) and
 *   abortable live metro-wide City of Cape Town wetlands screening via
 *   POST /api/spatial/parcels/:sg26/environmental-hazard.
 *
 * RESPONSIBILITIES:
 *   - Evaluate parcel geometry or EPSG:4326 [lng, lat] immediately against
 *     promulgated municipal corridors with coverageScope and coverageNotice.
 *   - Fetch live metro-wide CoCT wetland intersection / 100m buffer proximity
 *     results via useParcelAsyncFetch so stale results clear immediately on
 *     parcel switch and in-flight requests abort.
 *   - Enforce Null Island [0, 0] and EPSG:4326 bounds guards before network calls.
 *   - Degrade cleanly to a structured unavailable wetland notice when upstream
 *     requests fail or time out.
 *
 * ARCHITECTURE ROLE:
 *   Shared hook consumed by both EnvironmentTab and ParcelPlanningTab.
 *
 * KEY ELEMENTS:
 *   - useParcelEnvironmentalHazard
 *   - UseParcelEnvironmentalHazardResult
 *
 * DEPENDENCIES:
 *   - react (useMemo)
 *   - @/hooks/useParcelAsyncFetch
 *   - @/services/spatial/EnvironmentalHazardService
 *   - @/services/spatial/coctWetlandsLiveAdapter
 *   - @/types/environmentalHazard
 *   - @/utils/coordinateGuards
 *   - @/lib/firebase (auth)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to unify coverage-aware floodline screening and
 *     metro-wide CoCT wetland screening across EnvironmentTab and ParcelPlanningTab.
 * ============================================================
 */

import { useMemo } from 'react';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import {
  EnvironmentalHazardService,
  isValidSg26,
} from '@/services/spatial/EnvironmentalHazardService';
import {
  COCT_WETLANDS_SOURCE_LABEL,
  ODP_SPLIT_3_WETLANDS_URL,
} from '@/services/spatial/coctWetlandsLiveAdapter';
import type {
  EnvironmentalHazardResult,
  WetlandScreeningResult,
} from '@/types/environmentalHazard';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';
import { auth } from '@/lib/firebase';

export interface ParcelHazardFeatureLike {
  id?: string | number | null;
  sg26?: string | null;
  sg21?: string | null;
  properties?: Record<string, unknown> | null;
  geometry?: { type?: string; coordinates?: unknown } | null;
  center?:
    | [number, number]
    | { lng?: number; lat?: number }
    | null;
  centroidLng?: number;
  centroidLat?: number;
  lngLat?: [number, number];
}

export interface UseParcelEnvironmentalHazardResult {
  assessment: EnvironmentalHazardResult;
  isWetlandsLoading: boolean;
}

function buildClientDegradedWetland(reason: string): WetlandScreeningResult {
  return {
    verdict: 'UNAVAILABLE',
    wetlandIntersects: false,
    within100mBuffer: false,
    nearestDistanceMeters: null,
    matches: [],
    source: COCT_WETLANDS_SOURCE_LABEL,
    sourceUrl: ODP_SPLIT_3_WETLANDS_URL,
    coverageScope: 'METRO_WIDE',
    degraded: true,
    degradedReason: reason,
    evaluatedAt: new Date().toISOString(),
  };
}

export function useParcelEnvironmentalHazard(
  feature?: ParcelHazardFeatureLike | null
): UseParcelEnvironmentalHazardResult {
  const validCoords = useMemo<[number, number] | null>(() => {
    if (!feature) return null;
    const raw: [number, number] | { lng: number; lat: number } | null = feature.center
      ? Array.isArray(feature.center)
        ? [feature.center[0], feature.center[1]]
        : typeof feature.center.lng === 'number' && typeof feature.center.lat === 'number'
          ? [feature.center.lng, feature.center.lat]
          : null
      : typeof feature.centroidLng === 'number' && typeof feature.centroidLat === 'number'
        ? [feature.centroidLng, feature.centroidLat]
        : Array.isArray(feature.lngLat) && feature.lngLat.length >= 2
          ? [feature.lngLat[0], feature.lngLat[1]]
          : null;

    return extractValidLngLat(raw, NULL_ISLAND_EPSILON_1E4);
  }, [feature]);

  const baseAssessment = useMemo<EnvironmentalHazardResult>(() => {
    if (
      feature?.geometry &&
      (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')
    ) {
      try {
        return EnvironmentalHazardService.evaluateParcelGeometry(feature as any);
      } catch {
        // Fall through to coordinate evaluation
      }
    }
    return EnvironmentalHazardService.evaluateCoordinate(validCoords);
  }, [feature, validCoords]);

  const sg26Code = useMemo(() => {
    const candidate =
      feature?.sg26 ??
      (feature?.properties as Record<string, unknown> | null | undefined)?.sg26 ??
      (feature?.properties as Record<string, unknown> | null | undefined)?.SG26_CODE ??
      feature?.id;
    return candidate !== null && candidate !== undefined ? String(candidate) : '';
  }, [feature]);

  const coordLng = validCoords?.[0];
  const coordLat = validCoords?.[1];
  const canQueryWetlands = Boolean(validCoords && isValidSg26(sg26Code));

  const { data: liveWetlandScreening, isLoading: isWetlandsLoading } =
    useParcelAsyncFetch<WetlandScreeningResult>({
      parcelKey: String(feature?.id ?? sg26Code ?? ''),
      enabled: canQueryWetlands,
      deps: [sg26Code, coordLng, coordLat],
      fetcher: async (signal) => {
        if (!validCoords || !isValidSg26(sg26Code)) {
          return null;
        }

        let combinedSignal: AbortSignal = signal;
        try {
          if (
            typeof AbortSignal !== 'undefined' &&
            typeof (AbortSignal as { any?: unknown }).any === 'function' &&
            typeof AbortSignal.timeout === 'function'
          ) {
            combinedSignal = AbortSignal.any([signal, AbortSignal.timeout(7000)]);
          }
        } catch {
          combinedSignal = signal;
        }

        try {
          const idToken = await auth.currentUser?.getIdToken().catch(() => null);
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (idToken) {
            headers['Authorization'] = `Bearer ${idToken}`;
          }

          const res = await fetch(
            `/api/spatial/parcels/${encodeURIComponent(sg26Code)}/environmental-hazard`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({ coordinates: validCoords }),
              signal: combinedSignal,
            }
          );

          if (!res.ok) {
            return buildClientDegradedWetland(
              res.status === 401
                ? 'Sign in to query live City of Cape Town metro-wide wetlands proximity.'
                : `City of Cape Town wetlands screening returned HTTP ${res.status}.`
            );
          }

          const payload = (await res.json()) as EnvironmentalHazardResult | null;
          if (payload && payload.wetlandScreening) {
            return payload.wetlandScreening;
          }
          return null;
        } catch (err: unknown) {
          if (signal.aborted) {
            return null;
          }
          const isTimeout = err instanceof Error && err.name === 'TimeoutError';
          return buildClientDegradedWetland(
            isTimeout
              ? 'City of Cape Town wetlands service timed out; floodline corridor screening remains displayed.'
              : 'City of Cape Town wetlands screening is temporarily unavailable.'
          );
        }
      },
    });

  const assessment = useMemo<EnvironmentalHazardResult>(
    () => ({
      ...baseAssessment,
      wetlandScreening: liveWetlandScreening ?? baseAssessment.wetlandScreening ?? null,
    }),
    [baseAssessment, liveWetlandScreening]
  );

  return {
    assessment,
    isWetlandsLoading,
  };
}
