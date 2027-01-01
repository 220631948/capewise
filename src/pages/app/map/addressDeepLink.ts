/**
 * ============================================================
 * FILE: src/pages/app/map/addressDeepLink.ts
 * PURPOSE:
 *   Resolves /app/map?address=<query> deep links into live City of Cape Town
 *   cadastral parcels using router navigation state or GET
 *   /api/commercial/lookup/address?q=... followed by getLiveErfRecord(lng, lat).
 *
 * RESPONSIBILITIES:
 *   - Guard against queries shorter than 3 characters (matching server 400 rule)
 *   - Reuse a matching router-state addressMatch when available to skip duplicate lookup
 *   - Fetch GET /api/commercial/lookup/address?q=... with AbortController support
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject [0, 0]
 *   - Load the live ParcelRecord via getLiveErfRecord(lng, lat) and invoke map callbacks
 *   - Fly to valid coordinates with an informative toast when getLiveErfRecord returns null
 *   - Surface clear error toasts for empty results and HTTP 503 cadastre unavailability
 *
 * ARCHITECTURE ROLE:
 *   Focused helper imported by MapPage.tsx inside its URL search-param sync effect
 *   so street deep-link resolution stays modular and unit-testable in isolation.
 *
 * KEY ELEMENTS:
 *   - MapAddressMatch (exported interface matching LiveCoctAddressMatch)
 *   - MapAddressNavigationState (exported router state shape)
 *   - resolveMapAddressDeepLink (exported async resolver)
 *
 * DEPENDENCIES:
 *   - @/types/domain (ParcelRecord)
 *   - @/utils/apiConfig (isAbortError, resolveApiUrl)
 *
 * DATA FLOW:
 *   Input:   URL ?address= query, optional router-state addressMatch, AbortSignal
 *   Output:  onParcelResolved / onCoordinatesOnly / onToast callbacks
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to resolve /app/map?address=... deep links from landing
 *     hero street searches into live Cape Town cadastral parcels.
 * ============================================================
 */

import type { ParcelRecord } from '@/types/domain';
import { isAbortError, resolveApiUrl } from '@/utils/apiConfig';

export const MIN_ADDRESS_QUERY_LENGTH = 3;

export interface MapAddressMatch {
  sg26Code: string;
  erfNumber: string;
  suburb: string;
  address: string;
  zoning?: string;
  extentM2?: number | null;
  coordinates?: [number, number] | null;
  source?: string;
}

export interface MapAddressNavigationState {
  addressMatch?: MapAddressMatch | null;
}

export interface MapAddressToastPayload {
  title: string;
  description: string;
  variant?: 'default' | 'destructive';
}

export interface ResolveMapAddressDeepLinkOptions {
  addressParam: string;
  routerStateMatch?: MapAddressMatch | null;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  resolveApiUrlImpl?: (path: string) => string;
  getLiveErfRecordImpl: (lng: number, lat: number) => Promise<ParcelRecord | null>;
  onParcelResolved: (record: ParcelRecord, coords: [number, number]) => void;
  onCoordinatesOnly: (coords: [number, number], match: MapAddressMatch) => void;
  onToast: (payload: MapAddressToastPayload) => void;
}

function isValidMapCoordinates(coords: unknown): coords is [number, number] {
  if (!Array.isArray(coords) || coords.length !== 2) return false;
  const [lng, lat] = coords;
  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng === 0 && lat === 0) return false;
  if (Math.abs(lng) > 180 || Math.abs(lat) > 90) return false;
  return true;
}

function matchesAddressQuery(match: MapAddressMatch | null | undefined, query: string): match is MapAddressMatch {
  if (!match || typeof match !== 'object') return false;
  if (!isValidMapCoordinates(match.coordinates)) return false;
  const normalizedQuery = query.trim().toLowerCase();
  const normalizedAddress = typeof match.address === 'string' ? match.address.trim().toLowerCase() : '';
  return normalizedAddress.length > 0 && normalizedAddress === normalizedQuery;
}

export async function resolveMapAddressDeepLink(
  options: ResolveMapAddressDeepLinkOptions,
): Promise<void> {
  const {
    addressParam,
    routerStateMatch,
    signal,
    fetchImpl = globalThis.fetch,
    resolveApiUrlImpl = resolveApiUrl,
    getLiveErfRecordImpl,
    onParcelResolved,
    onCoordinatesOnly,
    onToast,
  } = options;

  const trimmed = addressParam.trim();
  if (!trimmed) return;

  if (trimmed.length < MIN_ADDRESS_QUERY_LENGTH) {
    onToast({
      title: 'Address too short',
      description: 'Enter at least 3 characters to search for a Cape Town street address.',
      variant: 'destructive',
    });
    return;
  }

  let topMatch: MapAddressMatch | null = null;

  if (matchesAddressQuery(routerStateMatch, trimmed)) {
    topMatch = routerStateMatch;
  } else {
    try {
      const url = resolveApiUrlImpl(`/api/commercial/lookup/address?q=${encodeURIComponent(trimmed)}`);
      const response = await fetchImpl(url, { signal });
      if (signal.aborted) return;

      if (!response.ok) {
        let errorCode: string | undefined;
        try {
          const errBody = (await response.json()) as { code?: string };
          errorCode = errBody?.code;
        } catch {
          // Ignore non-JSON error body
        }
        if (signal.aborted) return;

        if (response.status === 503 || errorCode === 'COCT_CADASTRE_UNAVAILABLE') {
          onToast({
            title: 'Address lookup unavailable',
            description: 'City of Cape Town cadastre service is temporarily unavailable. Please try again shortly.',
            variant: 'destructive',
          });
        } else {
          onToast({
            title: 'Address lookup failed',
            description: `Unable to look up "${trimmed}". Please try again shortly.`,
            variant: 'destructive',
          });
        }
        return;
      }

      const payload = (await response.json()) as { results?: MapAddressMatch[] };
      if (signal.aborted) return;

      const results = Array.isArray(payload?.results) ? payload.results : [];
      if (results.length === 0) {
        onToast({
          title: 'Address not found',
          description: `No verified Cape Town address matched "${trimmed}".`,
          variant: 'destructive',
        });
        return;
      }

      topMatch = results[0];
    } catch (err: unknown) {
      if (signal.aborted || isAbortError(err)) return;
      onToast({
        title: 'Address lookup failed',
        description: `Unable to look up "${trimmed}". Please try again shortly.`,
        variant: 'destructive',
      });
      return;
    }
  }

  if (signal.aborted) return;

  if (!topMatch || !isValidMapCoordinates(topMatch.coordinates)) {
    onToast({
      title: 'Address not found',
      description: `No map coordinates were available for "${trimmed}".`,
      variant: 'destructive',
    });
    return;
  }

  const [lng, lat] = topMatch.coordinates;

  try {
    const record = await getLiveErfRecordImpl(lng, lat);
    if (signal.aborted) return;

    if (record) {
      onParcelResolved(record, [lng, lat]);
    } else {
      onCoordinatesOnly([lng, lat], topMatch);
      onToast({
        title: 'Address located',
        description: `Centered map on "${topMatch.address || trimmed}", but no detailed cadastral record was available.`,
        variant: 'default',
      });
    }
  } catch (err: unknown) {
    if (signal.aborted || isAbortError(err)) return;
    onCoordinatesOnly([lng, lat], topMatch);
    onToast({
      title: 'Address located',
      description: `Centered map on "${topMatch.address || trimmed}", but the cadastral parcel details could not be loaded.`,
      variant: 'destructive',
    });
  }
}
