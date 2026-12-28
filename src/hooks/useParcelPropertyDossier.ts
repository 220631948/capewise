/**
 * ============================================================
 * FILE: src/hooks/useParcelPropertyDossier.ts
 * PURPOSE:
 *   Shared parcel-scoped async hook for fetching POST /api/context/property-dossier
 *   (including Sentinel-2 Earth Observation NDVI, acquisition date, and cloud cover)
 *   with immediate reset on parcel switch, AbortController cancellation, and
 *   Null-Island [0, 0] rejection.
 *
 * RESPONSIBILITIES:
 *   - Extract and validate EPSG:4326 [longitude, latitude] coordinates from a parcel.
 *   - Reject Null-Island [0, 0] and out-of-range coordinates before network calls.
 *   - Delegate async lifecycle to useParcelAsyncFetch so stale parcel NDVI and
 *     dossier state clears immediately on parcel switch and in-flight requests abort.
 *   - Fall back fail-soft to PropertySpatialContextService when the API is unreachable.
 *
 * ARCHITECTURE ROLE:
 *   Shared data hook consumed by EnvironmentTab (passing dossier state to both
 *   PropertySpatialContextCard and NdviVegetationCard without duplicate requests).
 *
 * KEY ELEMENTS:
 *   - useParcelPropertyDossier
 *   - UseParcelPropertyDossierResult
 *
 * DEPENDENCIES:
 *   - react (useMemo)
 *   - @/hooks/useParcelAsyncFetch
 *   - @/services/PropertySpatialContextService
 *   - @/lib/firebase (auth)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from PropertySpatialContextCard so EnvironmentTab
 *     shares one abortable dossier fetch across PropertySpatialContextCard and
 *     NdviVegetationCard.
 * ============================================================
 */

import { useMemo } from 'react';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import {
  type PropertySpatialDossier,
  propertySpatialContextService,
} from '@/services/PropertySpatialContextService';
import { auth } from '@/lib/firebase';

export interface ParcelDossierFeatureLike {
  id?: string | number | null;
  erfNumber?: string | null;
  address?: string | null;
  suburb?: string | null;
  zoning?: string | null;
  lastValuation?: number | null;
  center?:
    | [number, number]
    | { lng?: number; lon?: number; longitude?: number; lat?: number; latitude?: number }
    | null;
  properties?: Record<string, unknown> | null;
  geometry?: { type?: string; coordinates?: unknown } | null;
  centroidLng?: number;
  centroidLat?: number;
  longitude?: number;
  latitude?: number;
  lng?: number;
  lat?: number;
}

export interface UseParcelPropertyDossierResult {
  dossier: PropertySpatialDossier | null;
  isLoading: boolean;
  error: string | null;
  reload: () => void;
  centerLon: number | undefined;
  centerLat: number | undefined;
}

export function extractParcelLonLat(
  feature?: ParcelDossierFeatureLike | null
): { centerLon?: number; centerLat?: number } {
  if (!feature) return {};

  const centerLon: number | undefined = feature.center
    ? Array.isArray(feature.center)
      ? feature.center[0]
      : (feature.center.lng ?? feature.center.lon ?? feature.center.longitude)
    : (feature.centroidLng as number | undefined) ??
      (feature.longitude as number | undefined) ??
      (feature.lng as number | undefined);

  const centerLat: number | undefined = feature.center
    ? Array.isArray(feature.center)
      ? feature.center[1]
      : (feature.center.lat ?? feature.center.latitude)
    : (feature.centroidLat as number | undefined) ??
      (feature.latitude as number | undefined) ??
      (feature.lat as number | undefined);

  return { centerLon, centerLat };
}

export function useParcelPropertyDossier(
  feature?: ParcelDossierFeatureLike | null,
  enabled = true
): UseParcelPropertyDossierResult {
  const { centerLon, centerLat } = useMemo(() => extractParcelLonLat(feature), [feature]);

  const hasFiniteCoords =
    typeof centerLon === 'number' &&
    typeof centerLat === 'number' &&
    Number.isFinite(centerLon) &&
    Number.isFinite(centerLat);

  const isOutOfBounds =
    hasFiniteCoords &&
    (centerLon < -180 || centerLon > 180 || centerLat < -90 || centerLat > 90);

  const isNullIsland =
    hasFiniteCoords &&
    Math.abs(centerLon) < 0.001 &&
    Math.abs(centerLat) < 0.001;

  const canFetch = enabled && hasFiniteCoords && !isOutOfBounds && !isNullIsland;

  const parcelKey = useMemo(() => {
    if (!feature) return null;
    if (feature.id !== undefined && feature.id !== null && String(feature.id).trim() !== '') {
      return String(feature.id);
    }
    if (feature.erfNumber && String(feature.erfNumber).trim() !== '') {
      return String(feature.erfNumber);
    }
    if (hasFiniteCoords) {
      return `${centerLon},${centerLat}`;
    }
    return null;
  }, [feature, hasFiniteCoords, centerLon, centerLat]);

  const erfNumber = String(feature?.erfNumber || feature?.id || 'UNKNOWN');
  const address = String(feature?.address || `Erf ${erfNumber}`);
  const suburb = String(feature?.suburb || 'City of Cape Town');
  const zoningCode = String(feature?.zoning || 'SR1');
  const marketValuationZar =
    typeof feature?.lastValuation === 'number' && Number.isFinite(feature.lastValuation)
      ? feature.lastValuation
      : 2500000;

  const { data: dossier, isLoading, error: fetchError, refetch } =
    useParcelAsyncFetch<PropertySpatialDossier>({
      parcelKey,
      enabled: canFetch,
      deps: [centerLon, centerLat, erfNumber, address, suburb, zoningCode, marketValuationZar],
      fetcher: async (signal) => {
        if (!canFetch || centerLon === undefined || centerLat === undefined) {
          return null;
        }

        let combinedSignal: AbortSignal = signal;
        try {
          if (
            typeof AbortSignal !== 'undefined' &&
            typeof (AbortSignal as { any?: unknown }).any === 'function' &&
            typeof AbortSignal.timeout === 'function'
          ) {
            combinedSignal = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
          }
        } catch {
          combinedSignal = signal;
        }

        const idToken = await auth.currentUser?.getIdToken().catch(() => null);
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (idToken) {
          headers['Authorization'] = `Bearer ${idToken}`;
        }

        try {
          const response = await fetch('/api/context/property-dossier', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              erfNumber,
              coordinates: [centerLon, centerLat],
              address,
              suburb,
              zoningCode,
              marketValuationZar,
            }),
            signal: combinedSignal,
          });

          if (response.ok) {
            const data = (await response.json()) as PropertySpatialDossier | null;
            return data && typeof data === 'object' ? data : null;
          }
          throw new Error(`Server returned ${response.status}`);
        } catch {
          if (signal.aborted) {
            return null;
          }

          // Fail-soft fallback: direct client-side assembly via service
          const directDossier = await propertySpatialContextService.assemblePropertyDossier({
            erfNumber,
            coordinates: [centerLon, centerLat],
            address,
            suburb,
            zoningCode,
            marketValuationZar,
          });
          if (signal.aborted) {
            return null;
          }
          return directDossier;
        }
      },
    });

  const error = isNullIsland
    ? 'Coordinates locate to Null-Island [0,0]. Spatial context calculation rejected.'
    : isOutOfBounds
      ? 'Coordinates fall outside valid EPSG:4326 bounds.'
      : fetchError
        ? fetchError.message
        : null;

  return {
    dossier,
    isLoading,
    error,
    reload: refetch,
    centerLon,
    centerLat,
  };
}
