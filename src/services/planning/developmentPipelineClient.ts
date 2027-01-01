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
  extractParcelCenter,
  extractParcelSg26,
  extractPositiveInt,
  fetchParcelWithGuestPreview,
} from '@/services/parcelClientAdapter';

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

export function extractPipelineIdentity(feature: ErfRecord): ParcelPipelineIdentity {
  const anyFeat = feature as unknown as Record<string, unknown>;
  const props = (feature.properties ?? {}) as Record<string, unknown>;

  const parcelKey =
    extractPositiveInt(props.SL_LAND_PRCL_SG_KEY) ??
    extractPositiveInt(props.SL_LAND_PRCL_KEY) ??
    extractPositiveInt(props.PRCL_KEY) ??
    extractPositiveInt(props.sl_land_prcl_key) ??
    extractPositiveInt(anyFeat.parcelKey);

  return {
    sg26: extractParcelSg26(feature),
    center: extractParcelCenter(feature),
    parcelKey,
  };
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

  return fetchParcelWithGuestPreview<DevelopmentPipelineResult, DevelopmentPipelineTeaserSummary>({
    url,
    summaryUrl,
    deps,
    defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
    timeoutMessage: 'Development pipeline request timed out. Please try again.',
    failurePrefix: 'Development pipeline request failed',
  });
}
