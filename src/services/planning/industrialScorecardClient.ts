/**
 * ============================================================
 * FILE: src/services/planning/industrialScorecardClient.ts
 * PURPOSE:
 *   Browser fetch adapter for `GET /api/planning/parcel/:id/industrial-scorecard`.
 *   Extracts validated parcel identity, zoning, area, and coordinates from an
 *   ErfRecord, attaches the Firebase Bearer token, and maps HTTP responses
 *   onto explicit outcome variants.
 *
 * RESPONSIBILITIES:
 *   - Extract parcelId, sg26, [lng, lat], zoningCode, and areaSqm from ErfRecord
 *   - Validate coordinates via extractValidLngLat before issuing any request
 *   - Forward AbortSignal and enforce bounded request timeout
 *   - Return explicit ok / unauthorized / forbidden / offline / error outcomes
 *
 * ARCHITECTURE ROLE:
 *   Thin client adapter consumed by IndustrialScorecardSection.
 *
 * KEY ELEMENTS:
 *   - extractIndustrialParcelIdentity()
 *   - buildIndustrialScorecardUrl()
 *   - fetchIndustrialScorecard()
 *
 * DEPENDENCIES:
 *   - @/types/spatial, @/types/industrialScorecard, @/utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: IndustrialParcelIdentity, AbortSignal
 *   Output: IndustrialScorecardFetchOutcome
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for Industrial and Data-Centre Parcel Scorecard.
 *   - 2026-12-31: Short-circuited missing/empty Bearer tokens to `{ kind: 'unauthorized' }`
 *     before calling fetchImpl so guest ParcelPlanningTab views trigger zero HTTP 401s.
 * ============================================================
 */

import type { ErfRecord } from '@/types/spatial';
import type {
  IndustrialScorecardTeaser,
  IndustrialSitingScorecard,
} from '@/types/industrialScorecard';
import {
  extractValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '@/utils/coordinateGuards';

export interface IndustrialParcelIdentity {
  parcelId: string | null;
  sg26: string | null;
  center: [number, number] | null;
  zoningCode: string | null;
  areaSqm: number | null;
}

export type IndustrialScorecardFetchOutcome =
  | { kind: 'ok'; result: IndustrialSitingScorecard }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export interface IndustrialScorecardClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const DEFAULT_TIMEOUT_MS = 15_000;

export function extractIndustrialParcelIdentity(
  feature: ErfRecord
): IndustrialParcelIdentity {
  const anyFeat = feature as unknown as Record<string, unknown>;
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const str = (v: unknown): string | null =>
    typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
  const num = (v: unknown): number | null => {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
    if (typeof v === 'string' && v.trim() !== '') {
      const parsed = Number(v.trim());
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return null;
  };

  const sg26 =
    str(anyFeat.sg26Code) ??
    str(anyFeat.SG26_CODE) ??
    str(props.sg26Code) ??
    str(props.SG26_CODE);

  const parcelId = sg26 ?? str(feature.id) ?? str(feature.erfNumber);

  const centerCandidate =
    anyFeat.center ??
    (anyFeat.centroidLng !== undefined && anyFeat.centroidLat !== undefined
      ? [anyFeat.centroidLng, anyFeat.centroidLat]
      : null);
  const center = extractValidLngLat(centerCandidate, NULL_ISLAND_EPSILON_1E4);

  const zoningCode =
    str(feature.zoning) ??
    str(props.zoning) ??
    str(props.ZONING) ??
    str(props.INT_ZONE_CODE);

  const areaSqm =
    num(feature.areaSqm) ??
    num(props.extentM2) ??
    num(props.areaSqm) ??
    num(props['SHAPE.STArea()']);

  return { parcelId, sg26, center, zoningCode, areaSqm };
}

export function buildIndustrialScorecardUrl(
  identity: IndustrialParcelIdentity
): string | null {
  if (!identity.parcelId || !identity.center) return null;
  const params = new URLSearchParams({
    lng: String(identity.center[0]),
    lat: String(identity.center[1]),
  });
  if (identity.sg26) params.set('sg26', identity.sg26);
  if (identity.zoningCode) params.set('zoning', identity.zoningCode);
  if (identity.areaSqm !== null) params.set('areaSqm', String(identity.areaSqm));
  return `/api/planning/parcel/${encodeURIComponent(identity.parcelId)}/industrial-scorecard?${params.toString()}`;
}

async function defaultGetToken(): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
}

export async function fetchIndustrialScorecard(
  identity: IndustrialParcelIdentity,
  deps: IndustrialScorecardClientDeps = {}
): Promise<IndustrialScorecardFetchOutcome> {
  const url = buildIndustrialScorecardUrl(identity);
  if (!url) {
    return {
      kind: 'error',
      status: null,
      message: 'Parcel identifier or valid coordinates are unavailable.',
    };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token || !token.trim()) {
    return { kind: 'unauthorized' };
  }
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  deps.signal?.addEventListener('abort', onExternalAbort, { once: true });

  let response: Response;
  try {
    response = await fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
  } catch {
    if (controller.signal.aborted && !deps.signal?.aborted) {
      return {
        kind: 'error',
        status: 504,
        message: 'Industrial scorecard request timed out. Please try again.',
      };
    }
    return { kind: 'offline' };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onExternalAbort);
  }

  let body: { data?: IndustrialSitingScorecard; error?: string; message?: string } | null = null;
  try {
    body = (await response.json()) as {
      data?: IndustrialSitingScorecard;
      error?: string;
      message?: string;
    };
  } catch {
    body = null;
  }

  if (response.status === 200 && body?.data) {
    return { kind: 'ok', result: body.data };
  }
  if (response.status === 401) return { kind: 'unauthorized' };
  if (response.status === 403) return { kind: 'forbidden' };
  return {
    kind: 'error',
    status: response.status,
    message:
      body?.error ??
      body?.message ??
      `Industrial scorecard request failed (HTTP ${response.status}).`,
  };
}

export type IndustrialScorecardTeaserFetchOutcome =
  | { kind: 'ok'; result: IndustrialScorecardTeaser }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

/**
 * Fetches a rate-limited guest teaser from
 * GET /api/planning/parcel/:id/industrial-scorecard?mode=teaser without
 * requiring a Firebase Bearer token.
 */
export async function fetchIndustrialScorecardTeaser(
  identity: IndustrialParcelIdentity,
  deps: Omit<IndustrialScorecardClientDeps, 'getToken'> = {},
): Promise<IndustrialScorecardTeaserFetchOutcome> {
  const baseUrl = buildIndustrialScorecardUrl(identity);
  if (!baseUrl) {
    return {
      kind: 'error',
      status: null,
      message: 'Parcel identifier or valid coordinates outside [0, 0] are required.',
    };
  }
  const url = `${baseUrl}&mode=teaser`;
  const fetchImpl = deps.fetchImpl ?? fetch;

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
        message: 'Industrial teaser request timed out. Please try again.',
      };
    }
    return { kind: 'offline' };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onExternalAbort);
  }

  let body: { data?: IndustrialScorecardTeaser; error?: string; message?: string } | null = null;
  try {
    body = (await response.json()) as {
      data?: IndustrialScorecardTeaser;
      error?: string;
      message?: string;
    };
  } catch {
    body = null;
  }

  if (response.status === 200 && body?.data) {
    return { kind: 'ok', result: body.data };
  }
  return {
    kind: 'error',
    status: response.status,
    message:
      body?.error ??
      body?.message ??
      `Industrial siting preview failed (HTTP ${response.status}).`,
  };
}
