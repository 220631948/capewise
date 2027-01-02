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
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';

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
  const anyFeat = feature as unknown as Record<string, unknown>;
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const str = (v: unknown): string | null =>
    typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

  const sg26 =
    str(anyFeat.sg26Code) ??
    str(anyFeat.SG26_CODE) ??
    str(props.sg26Code) ??
    str(props.SG26_CODE) ??
    str(feature.id);

  const centerCandidate =
    anyFeat.center ??
    (anyFeat.centroidLng !== undefined && anyFeat.centroidLat !== undefined
      ? [anyFeat.centroidLng, anyFeat.centroidLat]
      : null);
  const center = extractValidLngLat(centerCandidate, NULL_ISLAND_EPSILON_1E4);

  return { sg26, center };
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

async function defaultGetToken(): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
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

  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  const trimmedToken = token?.trim() ?? '';
  const isGuest = !trimmedToken;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  deps.signal?.addEventListener('abort', onExternalAbort, { once: true });

  if (isGuest) {
    try {
      const response = await fetchImpl(summaryUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (response.status !== 200) {
        return { kind: 'unauthorized' };
      }
      const body = (await response.json().catch(() => null)) as {
        data?: GridCapacityTeaserSummary;
      } | null;
      if (!body?.data || body.data.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
        return { kind: 'unauthorized' };
      }
      return { kind: 'preview', summary: body.data };
    } catch {
      return { kind: 'unauthorized' };
    } finally {
      clearTimeout(timer);
      deps.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${trimmedToken}`,
  };

  let response: Response;
  try {
    response = await fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
  } catch {
    if (controller.signal.aborted && !deps.signal?.aborted) {
      return { kind: 'error', status: 504, message: 'Grid capacity request timed out. Please try again.' };
    }
    return { kind: 'offline' };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onExternalAbort);
  }

  let body: { data?: GridCapacityResult; message?: string } | null = null;
  try {
    body = (await response.json()) as { data?: GridCapacityResult; message?: string };
  } catch {
    body = null;
  }

  if (response.status === 200 && body?.data) {
    return { kind: 'ok', result: body.data };
  }
  if (
    (response.status === 502 || response.status === 504) &&
    body?.data?.evidenceTier === 'UPSTREAM_UNAVAILABLE'
  ) {
    return { kind: 'unavailable', result: body.data };
  }
  if (response.status === 401) return { kind: 'unauthorized' };
  if (response.status === 403) return { kind: 'forbidden' };
  return {
    kind: 'error',
    status: response.status,
    message: body?.message ?? `Grid capacity request failed (HTTP ${response.status}).`,
  };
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

  const fetchImpl = deps.fetchImpl ?? fetch;
  const headers: Record<string, string> = { Accept: 'application/json' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  deps.signal?.addEventListener('abort', onExternalAbort, { once: true });

  let response: Response;
  try {
    response = await fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
  } catch {
    if (controller.signal.aborted && !deps.signal?.aborted) {
      return { kind: 'error', status: 504, message: 'Grid capacity request timed out. Please try again.' };
    }
    return { kind: 'offline' };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onExternalAbort);
  }

  let body: { data?: PublicGridCapacityPreview; message?: string } | null = null;
  try {
    body = (await response.json()) as { data?: PublicGridCapacityPreview; message?: string };
  } catch {
    body = null;
  }

  if (response.status === 200 && body?.data) {
    return { kind: 'ok', preview: body.data };
  }
  if (
    (response.status === 502 || response.status === 504) &&
    body?.data?.energizabilityTier === 'UPSTREAM_UNAVAILABLE'
  ) {
    return { kind: 'unavailable', preview: body.data };
  }
  return {
    kind: 'error',
    status: response.status,
    message: body?.message ?? `Grid capacity preview request failed (HTTP ${response.status}).`,
  };
}
