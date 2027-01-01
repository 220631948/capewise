/**
 * ============================================================
 * FILE: src/services/planning/developmentPipelineClient.ts
 * PURPOSE:
 *   Browser adapter for GET /api/planning/parcels/:sg26/development-pipeline.
 *   Uses defensive response.status checks and JSON try/catch so stubbed test
 *   responses without .ok/.headers behave safely.
 *
 * RESPONSIBILITIES:
 *   - Extract sg26, [lng, lat] center, and optional SL_LAND_PRCL_KEY parcelKey
 *     from an ErfRecord.
 *   - Attach auth Bearer token and forward AbortSignal cleanly.
 *   - Map HTTP statuses onto explicit outcome variants.
 *
 * ARCHITECTURE ROLE:
 *   Thin client adapter consumed by DevelopmentPipelineSection.
 *
 * KEY ELEMENTS:
 *   - extractPipelineIdentity()
 *   - buildDevelopmentPipelineUrl()
 *   - fetchDevelopmentPipeline()
 *
 * DEPENDENCIES:
 *   - @/types/spatial, @/types/developmentPipeline, @/utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: ParcelPipelineIdentity, radiusMeters, AbortSignal
 *   Output: DevelopmentPipelineFetchOutcome
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import type { ErfRecord } from '@/types/spatial';
import type {
  DevelopmentPipelineResult,
  DevelopmentPipelineTeaserSummary,
} from '@/types/developmentPipeline';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';

export interface ParcelPipelineIdentity {
  sg26: string | null;
  center: [number, number] | null;
  parcelKey: number | null;
}

export type DevelopmentPipelineFetchOutcome =
  | { kind: 'ok'; result: DevelopmentPipelineResult }
  | { kind: 'preview'; summary: DevelopmentPipelineTeaserSummary }
  | { kind: 'unavailable'; result: DevelopmentPipelineResult }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export interface DevelopmentPipelineClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const DEFAULT_TIMEOUT_MS = 15_000;

function extractPositiveInt(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(String(val).trim());
  return Number.isFinite(n) && Number.isInteger(n) && n > 0 ? n : null;
}

export function extractPipelineIdentity(feature: ErfRecord): ParcelPipelineIdentity {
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

  const parcelKey =
    extractPositiveInt(props.SL_LAND_PRCL_SG_KEY) ??
    extractPositiveInt(props.SL_LAND_PRCL_KEY) ??
    extractPositiveInt(props.PRCL_KEY) ??
    extractPositiveInt(props.sl_land_prcl_key) ??
    extractPositiveInt(anyFeat.parcelKey);

  return { sg26, center, parcelKey };
}

export function buildDevelopmentPipelineUrl(
  identity: ParcelPipelineIdentity,
  radiusMeters: number,
): string | null {
  if (!identity.center) return null;
  const sg = identity.sg26 ?? 'unknown';
  const params = new URLSearchParams({
    lng: String(identity.center[0]),
    lat: String(identity.center[1]),
    radiusMeters: String(radiusMeters),
  });
  if (identity.parcelKey !== null) {
    params.set('parcelKey', String(identity.parcelKey));
  }
  return `/api/planning/parcels/${encodeURIComponent(sg)}/development-pipeline?${params.toString()}`;
}

export function buildDevelopmentPipelineSummaryUrl(
  identity: ParcelPipelineIdentity,
  radiusMeters: number,
): string | null {
  if (!identity.center) return null;
  const sg = identity.sg26 ?? 'unknown';
  const params = new URLSearchParams({
    lng: String(identity.center[0]),
    lat: String(identity.center[1]),
    radiusMeters: String(radiusMeters),
  });
  if (identity.parcelKey !== null) {
    params.set('parcelKey', String(identity.parcelKey));
  }
  return `/api/planning/parcels/${encodeURIComponent(sg)}/development-pipeline/summary?${params.toString()}`;
}

async function defaultGetToken(): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
}

export async function fetchDevelopmentPipeline(
  identity: ParcelPipelineIdentity,
  radiusMeters: number,
  deps: DevelopmentPipelineClientDeps = {},
): Promise<DevelopmentPipelineFetchOutcome> {
  const url = buildDevelopmentPipelineUrl(identity, radiusMeters);
  const summaryUrl = buildDevelopmentPipelineSummaryUrl(identity, radiusMeters);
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
        data?: DevelopmentPipelineTeaserSummary;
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
      return { kind: 'error', status: 504, message: 'Development pipeline request timed out. Please try again.' };
    }
    return { kind: 'offline' };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onExternalAbort);
  }

  let body: { data?: DevelopmentPipelineResult; message?: string } | null = null;
  try {
    body = (await response.json()) as { data?: DevelopmentPipelineResult; message?: string };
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
    message: body?.message ?? `Development pipeline request failed (HTTP ${response.status}).`,
  };
}
