/**
 * ============================================================
 * FILE: src/hooks/useAccessibilityScorecard.ts
 * PURPOSE:
 *   Client React hook that hydrates AccessibilityScorecardCard from
 *   POST /api/accessibility/scorecard for the active parcel centroid,
 *   SG26 identifier, and selected travel mode (walking, driving, transit).
 *
 * RESPONSIBILITIES:
 *   - Extract and validate EPSG:4326 [lng, lat] parcel centroid (reject [0, 0])
 *   - Abort in-flight requests and reset stale data on parcel or mode switch
 *   - Attach Firebase Bearer token when signed in
 *   - Preserve explicit unavailable/timeout responses without fabricating scores
 *
 * ARCHITECTURE ROLE:
 *   Parcel-scoped data hook consumed by PropertyTab inside RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - useAccessibilityScorecard
 *   - extractParcelAccessibilityInput
 *
 * DEPENDENCIES:
 *   - react (useMemo)
 *   - ./useParcelAsyncFetch
 *   - @/lib/firebase (auth)
 *   - @/types/accessibilityScorecard
 *   - @/types/spatial
 *
 * DATA FLOW:
 *   Input: parcel feature object, travel mode ('walking' | 'driving' | 'transit')
 *   Output: { scorecard, isLoading, error, refetch }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace hardcoded scorecard={null} in PropertyTab.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude].
 *   - Never return synthetic fallback scores when the API fails or returns unavailable.
 * ============================================================
 */

import { useMemo } from 'react';
import { auth } from '@/lib/firebase';
import { useParcelAsyncFetch } from './useParcelAsyncFetch';
import { isValidWgs84Coord, type Wgs84Coord } from '@/types/spatial';
import type {
  AccessibilityScorecard,
  AccessibilityTravelMode,
} from '@/types/accessibilityScorecard';

interface ParcelLike {
  id?: string | number;
  sg26Code?: string;
  sg26?: string;
  center?: [number, number] | { lng: number; lat: number };
  centroidLng?: number;
  centroidLat?: number;
  properties?: Record<string, unknown>;
}

export interface ParcelAccessibilityInput {
  parcelSg26: string;
  origin: Wgs84Coord;
}

function emptyCounts() {
  return {
    schools: 0,
    healthcare: 0,
    groceryRetail: 0,
    publicParks: 0,
    mycitiBusStops: 0,
    railStations: 0,
  };
}

export function extractParcelAccessibilityInput(
  feature: ParcelLike | null | undefined
): ParcelAccessibilityInput | null {
  if (!feature) return null;

  const props = feature.properties ?? {};
  const rawSg26 =
    feature.sg26Code ??
    feature.sg26 ??
    (typeof props.SG26_CODE === 'string' ? props.SG26_CODE : undefined) ??
    (typeof props.SG_NO === 'string' ? props.SG_NO : undefined) ??
    (feature.id !== undefined && feature.id !== null ? String(feature.id) : undefined);

  if (!rawSg26 || !String(rawSg26).trim()) return null;

  let rawCoord: [number, number] | null = null;
  if (Array.isArray(feature.center) && feature.center.length === 2) {
    rawCoord = [feature.center[0], feature.center[1]];
  } else if (
    feature.center &&
    !Array.isArray(feature.center) &&
    typeof feature.center === 'object' &&
    typeof feature.center.lng === 'number' &&
    typeof feature.center.lat === 'number'
  ) {
    rawCoord = [feature.center.lng, feature.center.lat];
  } else if (
    typeof feature.centroidLng === 'number' &&
    typeof feature.centroidLat === 'number'
  ) {
    rawCoord = [feature.centroidLng, feature.centroidLat];
  }

  if (!rawCoord || !isValidWgs84Coord(rawCoord)) return null;
  if (Math.abs(rawCoord[0]) < 0.0001 && Math.abs(rawCoord[1]) < 0.0001) return null;

  return {
    parcelSg26: String(rawSg26),
    origin: rawCoord,
  };
}

export function useAccessibilityScorecard(
  feature: ParcelLike | null | undefined,
  mode: AccessibilityTravelMode = 'walking'
) {
  const input = useMemo(() => extractParcelAccessibilityInput(feature), [feature]);
  const parcelSg26 = input?.parcelSg26 ?? '';
  const originLng = input?.origin[0];
  const originLat = input?.origin[1];

  const { data, isLoading, error, refetch } = useParcelAsyncFetch<AccessibilityScorecard>({
    parcelKey: parcelSg26 || null,
    enabled: Boolean(input),
    deps: [parcelSg26, originLng, originLat, mode],
    fetcher: async (signal) => {
      if (!input) return null;

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      try {
        const token = await auth?.currentUser?.getIdToken?.();
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      } catch {
        // Proceed without Bearer header if auth is unavailable in local/test runtime
      }

      try {
        const response = await fetch('/api/accessibility/scorecard', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            parcelSg26: input.parcelSg26,
            origin: input.origin,
            mode,
          }),
          signal,
        });

        if (!response.ok) {
          return {
            parcelSg26: input.parcelSg26,
            mode,
            status: 'unavailable',
            walkScore15Min: null,
            transitScore15Min: null,
            amenitiesWithin15MinWalk: emptyCounts(),
            isochroneContours: null,
            provenance: {
              networkVersion: 'routing-unavailable',
              evidenceTier: 'unavailable',
            },
            unavailableReason:
              response.status === 401
                ? 'Sign in to load live routed accessibility analysis.'
                : `Accessibility service returned HTTP ${response.status}.`,
          };
        }

        const payload = (await response.json()) as AccessibilityScorecard | null;
        return payload && typeof payload === 'object' ? payload : null;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          throw err;
        }
        return {
          parcelSg26: input.parcelSg26,
          mode,
          status: 'unavailable',
          walkScore15Min: null,
          transitScore15Min: null,
          amenitiesWithin15MinWalk: emptyCounts(),
          isochroneContours: null,
          provenance: {
            networkVersion: 'routing-unavailable',
            evidenceTier: 'unavailable',
          },
          unavailableReason:
            err instanceof Error
              ? err.message
              : 'Network error while requesting accessibility scorecard.',
        };
      }
    },
  });

  return {
    scorecard: data,
    isLoading,
    error,
    refetch,
  };
}
