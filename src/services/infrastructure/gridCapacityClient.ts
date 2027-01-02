/**
 * ============================================================
 * FILE: src/services/infrastructure/gridCapacityClient.ts
 * PURPOSE:
 *   Browser adapter for GET /api/infrastructure/grid-capacity.
 *   Uses defensive response.status checks and JSON try/catch so stubbed test
 *   responses without .ok/.headers behave safely.
 *
 * RESPONSIBILITIES:
 *   - Extract sg26 and [lng, lat] center from an ErfRecord.
 *   - Attach auth Bearer token and forward AbortSignal cleanly.
 *   - Map HTTP statuses onto explicit outcome variants.
 *
 * ARCHITECTURE ROLE:
 *   Thin client adapter consumed by GridCapacitySection.
 *
 * KEY ELEMENTS:
 *   - extractGridIdentity()
 *   - buildGridCapacityUrl()
 *   - fetchGridCapacity()
 *
 * DEPENDENCIES:
 *   - @/types/spatial, @/types/gridCapacity, @/utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: ParcelGridIdentity, AbortSignal
 *   Output: GridCapacityFetchOutcome
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added buildPublicGridCapacityUrl() and fetchPublicGridCapacity()
 *     for the unauthenticated bounded preview endpoint (/api/public/infrastructure/grid-capacity).
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import type { ErfRecord } from '@/types/spatial';
import type {
  GridCapacityResult,
  GridCapacityTeaserSummary,
  PublicGridCapacityPreview,
} from '@/types/gridCapacity';
import {
  extractParcelCenter,
  extractParcelSg26,
  fetchBoundedJson,
  fetchParcelWithGuestPreview,
  mapStandardFetchFailure,
} from '@/services/parcelClientAdapter';

export interface ParcelGridIdentity {
  sg26: string | null;
  center: [number, number] | null;
}

export type GridCapacityFetchOutcome =
  | { kind: 'ok'; result: GridCapacityResult }
  | { kind: 'preview'; summary: GridCapacityTeaserSummary }
  | { kind: 'unavailable'; result: GridCapacityResult }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export type PublicGridCapacityFetchOutcome =
  | { kind: 'ok'; preview: PublicGridCapacityPreview }
  | { kind: 'unavailable'; preview: PublicGridCapacityPreview }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export interface GridCapacityClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type PublicGridCapacityClientDeps = Omit<GridCapacityClientDeps, 'getToken'>;

const DEFAULT_TIMEOUT_MS = 15_000;

export function extractGridIdentity(feature: ErfRecord): ParcelGridIdentity {
  return {
    sg26: extractParcelSg26(feature),
    center: extractParcelCenter(feature),
  };
}

export function buildGridCapacityUrl(identity: ParcelGridIdentity): string | null {
  if (!identity.center) return null;
  const params = new URLSearchParams({
    lng: String(identity.center[0]),
    lat: String(identity.center[1]),
  });
  if (identity.sg26) params.set('sg26', identity.sg26);
  return `/api/infrastructure/grid-capacity?${params.toString()}`;
}

export function buildGridCapacitySummaryUrl(identity: ParcelGridIdentity): string | null {
  if (!identity.center) return null;
  const params = new URLSearchParams({
    lng: String(identity.center[0]),
    lat: String(identity.center[1]),
  });
  if (identity.sg26) params.set('sg26', identity.sg26);
  return `/api/infrastructure/grid-capacity/summary?${params.toString()}`;
}

export async function fetchGridCapacity(
  identity: ParcelGridIdentity,
  deps: GridCapacityClientDeps = {},
): Promise<GridCapacityFetchOutcome> {
  const url = buildGridCapacityUrl(identity);
  const summaryUrl = buildGridCapacitySummaryUrl(identity);
  if (!url || !summaryUrl) {
    return { kind: 'error', status: null, message: 'Parcel coordinates are unavailable.' };
  }

  return fetchParcelWithGuestPreview<GridCapacityResult, GridCapacityTeaserSummary>({
    url,
    summaryUrl,
    deps,
    defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
    timeoutMessage: 'Grid capacity request timed out. Please try again.',
    failurePrefix: 'Grid capacity request failed',
  });
}

export function buildPublicGridCapacityUrl(identity: ParcelGridIdentity): string | null {
  if (!identity.center) return null;
  const params = new URLSearchParams({
    lng: String(identity.center[0]),
    lat: String(identity.center[1]),
  });
  if (identity.sg26) params.set('sg26', identity.sg26);
  return `/api/public/infrastructure/grid-capacity?${params.toString()}`;
}

export async function fetchPublicGridCapacity(
  identity: ParcelGridIdentity,
  deps: PublicGridCapacityClientDeps = {},
): Promise<PublicGridCapacityFetchOutcome> {
  const url = buildPublicGridCapacityUrl(identity);
  if (!url) {
    return { kind: 'error', status: null, message: 'Parcel coordinates are unavailable.' };
  }

  const fetched = await fetchBoundedJson<{ data?: PublicGridCapacityPreview; message?: string }>({
    url,
    method: 'GET',
    headers: { Accept: 'application/json' },
    fetchImpl: deps.fetchImpl,
    timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    signal: deps.signal,
  });

  if (!fetched.ok) {
    return mapStandardFetchFailure(fetched, 'Grid capacity request timed out. Please try again.');
  }

  if (fetched.status === 200 && fetched.body?.data) {
    return { kind: 'ok', preview: fetched.body.data };
  }
  if (
    (fetched.status === 502 || fetched.status === 504) &&
    fetched.body?.data?.energizabilityTier === 'UPSTREAM_UNAVAILABLE'
  ) {
    return { kind: 'unavailable', preview: fetched.body.data };
  }
  return {
    kind: 'error',
    status: fetched.status,
    message:
      fetched.body?.message ??
      `Grid capacity preview request failed (HTTP ${fetched.status}).`,
  };
}
