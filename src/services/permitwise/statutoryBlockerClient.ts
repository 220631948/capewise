/**
 * ============================================================
 * FILE: src/services/permitwise/statutoryBlockerClient.ts
 * PURPOSE:
 *   Authenticated browser client adapter for the PermitWise Statutory Hard
 *   Blocker Gate endpoint (POST /api/permitwise/parcels/:sg26/blockers).
 *
 * RESPONSIBILITIES:
 *   - Extract and validate the 18-26 character SG26 cadastral key from ErfRecord
 *   - Build attested spatial context from parcel properties without fabricating
 *     unverified clearances or SERVER_VERIFIED_SPATIAL provenance
 *   - Attach Firebase ID token (Authorization: Bearer <token>)
 *   - Map HTTP 200 / 401 / 403 / 400 / 5xx / offline outcomes cleanly
 *   - Enforce fail-closed guardrails (never accept or emit a "CLEAR" verdict)
 *
 * ARCHITECTURE ROLE:
 *   Thin client adapter consumed by StatutoryBlockerSection in ParcelPlanningTab.
 *
 * KEY ELEMENTS:
 *   - extractBlockerSg26()
 *   - buildBlockerSpatialContext()
 *   - fetchStatutoryBlockers()
 *   - StatutoryBlockerFetchOutcome (type)
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - ./StatutoryHardBlockerService (isValidSg26, types)
 *
 * CHANGE NOTES:
 *   - 2026-12-11: Created for PermitWise statutory blocker drawer integration.
 *
 * AI AGENT NOTES:
 *   - Never synthesize a fallback assessment or "CLEAR" verdict on failure.
 *   - Never attach SERVER_VERIFIED_SPATIAL provenance on the client.
 * ============================================================
 */

import type { ErfRecord } from '@/types/spatial';
import { resolveApiUrl } from '@/utils/apiConfig';
import {
  extractParcelSg26,
  fetchBoundedJson,
  getDefaultFirebaseIdToken,
  mapParcelHttpOutcome,
} from '@/services/parcelClientAdapter';
import {
  isValidSg26,
  type ProposalContext,
  type SpatialBlockerContext,
  type StatutoryBlockerAssessment,
} from './StatutoryHardBlockerService';

export type StatutoryBlockerFetchOutcome =
  | { kind: 'missing_sg26' }
  | { kind: 'ok'; assessment: StatutoryBlockerAssessment }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'forbidden'; message: string }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export interface StatutoryBlockerClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  isOnline?: () => boolean;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15000;

/**
 * Extracts and validates the parcel SG26 cadastral key from an ErfRecord.
 * Returns null if no valid 18-26 alphanumeric SG26 key is present.
 */
export function extractBlockerSg26(feature: ErfRecord): string | null {
  return extractParcelSg26(feature, {
    includeShortKeys: true,
    includePropertyId: true,
    uppercase: true,
    validate: isValidSg26,
  });
}

/**
 * Builds an honest, non-fabricated SpatialBlockerContext from explicit parcel
 * attributes and optional NHRA section 34 construction year. Leaves unattested
 * layers undefined so the server preserves fail-closed INSUFFICIENT_EVIDENCE.
 */
export function buildBlockerSpatialContext(
  feature: ErfRecord,
  constructionYear?: number | null
): SpatialBlockerContext {
  const featAny = feature as unknown as Record<string, unknown>;
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const ctx: SpatialBlockerContext = {};

  const pickBool = (key: string): boolean | undefined => {
    if (typeof featAny[key] === 'boolean') return featAny[key] as boolean;
    if (typeof props[key] === 'boolean') return props[key] as boolean;
    return undefined;
  };

  const isHeritageGrade1Or2 = pickBool('isHeritageGrade1Or2');
  if (isHeritageGrade1Or2 !== undefined) ctx.isHeritageGrade1Or2 = isHeritageGrade1Or2;

  const isHeritageProtected = pickBool('isHeritageProtected');
  if (isHeritageProtected !== undefined) ctx.isHeritageProtected = isHeritageProtected;

  const heritageGrade = featAny.heritageGrade ?? props.heritageGrade;
  if (typeof heritageGrade === 'string' && heritageGrade.trim()) {
    ctx.heritageGrade = heritageGrade.trim();
  }

  const isCoastalHazardZone = pickBool('isCoastalHazardZone');
  if (isCoastalHazardZone !== undefined) ctx.isCoastalHazardZone = isCoastalHazardZone;

  const isCoastalSetbackZone = pickBool('isCoastalSetbackZone');
  if (isCoastalSetbackZone !== undefined) ctx.isCoastalSetbackZone = isCoastalSetbackZone;

  const isFloodLineHazard = pickBool('isFloodLineHazard');
  if (isFloodLineHazard !== undefined) ctx.isFloodLineHazard = isFloodLineHazard;

  const hasRoadReservation = pickBool('hasRoadReservation');
  if (hasRoadReservation !== undefined) ctx.hasRoadReservation = hasRoadReservation;

  const hasMoratorium = pickBool('hasCriticalInfrastructureMoratorium');
  if (hasMoratorium !== undefined) ctx.hasCriticalInfrastructureMoratorium = hasMoratorium;

  const isProtectedNatureReserve = pickBool('isProtectedNatureReserve');
  if (isProtectedNatureReserve !== undefined) {
    ctx.isProtectedNatureReserve = isProtectedNatureReserve;
  }

  const slopeRaw = featAny.slopePercentage ?? props.slopePercentage;
  if (typeof slopeRaw === 'number' && Number.isFinite(slopeRaw)) {
    ctx.slopePercentage = slopeRaw;
  }

  if (typeof constructionYear === 'number' && Number.isFinite(constructionYear) && constructionYear > 0) {
    const ageYears = Math.max(0, new Date().getFullYear() - Math.round(constructionYear));
    ctx.structureAgeYears = ageYears;
    ctx.isStructureAge60Plus = ageYears >= 60;
  }

  return ctx;
}

function defaultIsOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

export async function fetchStatutoryBlockers(
  sg26: string | null,
  options: {
    spatialContext?: SpatialBlockerContext;
    proposal?: ProposalContext;
  } = {},
  deps: StatutoryBlockerClientDeps = {}
): Promise<StatutoryBlockerFetchOutcome> {
  if (!sg26 || !isValidSg26(sg26)) {
    return { kind: 'missing_sg26' };
  }

  const cleanSg26 = sg26.trim().toUpperCase();
  const isOnline = deps.isOnline ?? defaultIsOnline;
  if (!isOnline()) {
    return { kind: 'offline' };
  }

  const getToken = deps.getToken ?? getDefaultFirebaseIdToken;
  const token = await getToken();
  if (!token || !token.trim()) {
    return {
      kind: 'unauthorized',
      message: 'Sign in to run authenticated statutory blocker screening for this parcel.',
    };
  }

  const url = resolveApiUrl(`/api/permitwise/parcels/${encodeURIComponent(cleanSg26)}/blockers`);
  const fetched = await fetchBoundedJson<{
    success?: boolean;
    assessment?: StatutoryBlockerAssessment;
    error?: string;
  }>({
    url,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      spatialContext: options.spatialContext ?? {},
      proposal: options.proposal ?? {},
    }),
    fetchImpl: deps.fetchImpl,
    timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });

  if (!fetched.ok) {
    if (!isOnline()) {
      return { kind: 'offline' };
    }
    const isAbort =
      fetched.timedOut ||
      (fetched.error instanceof Error &&
        (fetched.error.name === 'AbortError' || fetched.error.name === 'TimeoutError'));
    return {
      kind: 'error',
      status: null,
      message: isAbort
        ? 'Statutory blocker screening timed out. Please retry.'
        : 'Unable to reach statutory blocker screening service. Please retry.',
    };
  }

  return mapParcelHttpOutcome<
    StatutoryBlockerFetchOutcome,
    { success?: boolean; assessment?: StatutoryBlockerAssessment; error?: string }
  >(fetched.status, fetched.body, {
    onOk: (body) => {
      if (body?.success !== true || !body?.assessment) return null;
      const assessment = body.assessment;
      // Fail-closed guard: never permit a raw "CLEAR" verdict from any upstream payload
      const rawVerdict = String(assessment.verdict || '').toUpperCase();
      const safeAssessment: StatutoryBlockerAssessment =
        rawVerdict === 'CLEAR' || !rawVerdict
          ? { ...assessment, verdict: 'INSUFFICIENT_EVIDENCE' }
          : assessment;
      return { kind: 'ok', assessment: safeAssessment };
    },
    onUnauthorized: (body) => ({
      kind: 'unauthorized',
      message: body?.error || 'Sign in to run authenticated statutory blocker screening for this parcel.',
    }),
    onForbidden: (body) => ({
      kind: 'forbidden',
      message: body?.error || 'Your account does not have permission to screen statutory blockers for this parcel.',
    }),
    formatErrorMessage: (status, body) =>
      body?.error || `Statutory blocker screening failed (HTTP ${status}).`,
  });
}
