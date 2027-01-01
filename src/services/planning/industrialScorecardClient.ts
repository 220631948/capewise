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
import type { IndustrialSitingScorecard } from '@/types/industrialScorecard';
import {
  extractParcelCenter,
  extractParcelSg26,
  extractPositiveNumber,
  extractTrimmedString,
  fetchBoundedJson,
  getDefaultFirebaseIdToken,
  mapParcelHttpOutcome,
  mapStandardFetchFailure,
} from '@/services/parcelClientAdapter';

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
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const sg26 = extractParcelSg26(feature, { includeFeatureId: false });
  const parcelId =
    sg26 ?? extractTrimmedString(feature.id) ?? extractTrimmedString(feature.erfNumber);
  const center = extractParcelCenter(feature);

  const zoningCode =
    extractTrimmedString(feature.zoning) ??
    extractTrimmedString(props.zoning) ??
    extractTrimmedString(props.ZONING) ??
    extractTrimmedString(props.INT_ZONE_CODE);

  const areaSqm =
    extractPositiveNumber(feature.areaSqm) ??
    extractPositiveNumber(props.extentM2) ??
    extractPositiveNumber(props.areaSqm) ??
    extractPositiveNumber(props['SHAPE.STArea()']);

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

  const getToken = deps.getToken ?? getDefaultFirebaseIdToken;
  const token = await getToken();
  if (!token || !token.trim()) {
    return { kind: 'unauthorized' };
  }

  const fetched = await fetchBoundedJson<{
    data?: IndustrialSitingScorecard;
    error?: string;
    message?: string;
  }>({
    url,
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    fetchImpl: deps.fetchImpl,
    timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    signal: deps.signal,
  });

  if (!fetched.ok) {
    return mapStandardFetchFailure(
      fetched,
      'Industrial scorecard request timed out. Please try again.',
    );
  }

  return mapParcelHttpOutcome<
    IndustrialScorecardFetchOutcome,
    { data?: IndustrialSitingScorecard; error?: string; message?: string }
  >(fetched.status, fetched.body, {
    onOk: (body) => (body?.data ? { kind: 'ok', result: body.data } : null),
    formatErrorMessage: (status, body) =>
      body?.error ??
      body?.message ??
      `Industrial scorecard request failed (HTTP ${status}).`,
  });
}
