/**
 * ============================================================
 * FILE: src/services/infrastructure/infrastructureSitingClient.ts
 * PURPOSE:
 *   Browser adapter for POST /api/infrastructure/siting-screen and optional
 *   PII-scrubbed AI siting brief generation.
 *
 * RESPONSIBILITIES:
 *   - Extract sg26, zoningCode, erfAreaSqm, and [lng, lat] center from ErfRecord.
 *   - Attach Firebase Bearer token and forward AbortSignal cleanly.
 *   - Map HTTP statuses onto explicit 10-state outcome variants.
 *   - Run geminiService.scrubParcelData() BEFORE assembling any LLM siting
 *     brief prompt.
 *
 * ARCHITECTURE ROLE:
 *   Thin client adapter consumed by InfrastructureSitingPanel.
 *
 * KEY ELEMENTS:
 *   - extractSitingParcelIdentity()
 *   - fetchInfrastructureSiting()
 *   - generateInfrastructureSitingBrief()
 *
 * DEPENDENCIES:
 *   - @/types/spatial, @/types/infrastructureSiting, @/utils/coordinateGuards
 *   - Dynamic import of @/services/geminiService for optional AI brief
 *
 * DATA FLOW:
 *   Input: ErfRecord + InfrastructureAssetProfile
 *   Output: InfrastructureSitingFetchOutcome / AI siting brief text
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for parcel-level telecom, EV, and BESS siting screener.
 * ============================================================
 */

import type { ErfRecord } from '@/types/spatial';
import type {
  InfrastructureAssetProfile,
  InfrastructureSitingResult,
} from '@/types/infrastructureSiting';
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

export interface ParcelSitingIdentity {
  sg26: string | null;
  center: [number, number] | null;
  zoningCode: string | null;
  erfAreaSqm: number | null;
}

export type InfrastructureSitingFetchOutcome =
  | { kind: 'ok'; result: InfrastructureSitingResult }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export interface InfrastructureSitingClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const DEFAULT_TIMEOUT_MS = 18_000;

export function extractSitingParcelIdentity(feature: ErfRecord): ParcelSitingIdentity {
  const props = (feature.properties ?? {}) as Record<string, unknown>;

  const zoningCode =
    extractTrimmedString(feature.zoning) ??
    extractTrimmedString(props.zoning) ??
    extractTrimmedString(props.zoningCode) ??
    extractTrimmedString(props.ZONING);

  const erfAreaSqm =
    extractPositiveNumber(feature.areaSqm) ??
    extractPositiveNumber(props.extentM2) ??
    extractPositiveNumber(props['SHAPE.STArea()']);

  return {
    sg26: extractParcelSg26(feature),
    center: extractParcelCenter(feature, { includeLngLatArray: true }),
    zoningCode,
    erfAreaSqm,
  };
}

export async function fetchInfrastructureSiting(
  identity: ParcelSitingIdentity,
  profile: InfrastructureAssetProfile,
  deps: InfrastructureSitingClientDeps = {},
): Promise<InfrastructureSitingFetchOutcome> {
  if (!identity.center) {
    return {
      kind: 'error',
      status: null,
      message: 'Valid parcel coordinates are required to run infrastructure siting.',
    };
  }

  const getToken = deps.getToken ?? getDefaultFirebaseIdToken;
  const token = await getToken();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const fetched = await fetchBoundedJson<{
    data?: InfrastructureSitingResult;
    message?: string;
  }>({
    url: '/api/infrastructure/siting-screen',
    method: 'POST',
    headers,
    body: JSON.stringify({
      coordinates: identity.center,
      profile,
      zoningCode: identity.zoningCode,
      parcelSg26: identity.sg26,
      erfAreaSqm: identity.erfAreaSqm,
    }),
    fetchImpl: deps.fetchImpl,
    timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    signal: deps.signal,
  });

  if (!fetched.ok) {
    return mapStandardFetchFailure(
      fetched,
      'Infrastructure siting request timed out. Please try again.',
    );
  }

  return mapParcelHttpOutcome<
    InfrastructureSitingFetchOutcome,
    { data?: InfrastructureSitingResult; message?: string }
  >(fetched.status, fetched.body, {
    onOk: (body) => (body?.data ? { kind: 'ok', result: body.data } : null),
    formatErrorMessage: (status, body) =>
      body?.message ??
      `Infrastructure siting request failed (HTTP ${status}).`,
  });
}

export interface SitingBriefGeneratorDeps {
  scrubParcelData?: <T extends Record<string, unknown>>(parcel: T) => T;
  generateText?: (
    prompt: string,
    systemInstruction?: string,
    signal?: AbortSignal,
  ) => Promise<string | null>;
  signal?: AbortSignal;
}

/**
 * Generates an optional AI siting brief for a screened parcel.
 * Always invokes `geminiService.scrubParcelData()` on the parcel payload
 * BEFORE prompt assembly so protected owner/PII fields never reach an LLM.
 */
export async function generateInfrastructureSitingBrief(
  feature: ErfRecord,
  result: InfrastructureSitingResult,
  deps: SitingBriefGeneratorDeps = {},
): Promise<string | null> {
  let scrub = deps.scrubParcelData;
  let generate = deps.generateText;

  if (!scrub || !generate) {
    const mod = await import('@/services/geminiService');
    scrub = scrub ?? ((p) => mod.geminiService.scrubParcelData(p));
    generate =
      generate ??
      ((prompt, sys, sig) => mod.geminiService.generateText(prompt, sys, sig));
  }

  const rawParcel = {
    ...(feature as unknown as Record<string, unknown>),
  };
  if (rawParcel.properties && typeof rawParcel.properties === 'object' && !Array.isArray(rawParcel.properties)) {
    rawParcel.properties = scrub(rawParcel.properties as Record<string, unknown>);
  }
  const scrubbedParcel = scrub(rawParcel);

  const promptPayload = {
    parcel: scrubbedParcel,
    profile: result.profileLabel,
    verdict: result.scorecard.verdict,
    compositeScore: result.scorecard.compositeScore,
    subScores: result.scorecard.subScores,
    substationSummary: result.substationSummary,
    statutory: {
      zoneCode: result.statutory.zoneCode,
      statutoryUseName: result.statutory.statutoryUseName,
      regulatoryStatus: result.statutory.regulatoryStatus,
      policyReference: result.statutory.policyReference,
      dmsItem130Flags: result.statutory.dmsItem130.flags,
    },
    buffers: result.buffers.map((b) => ({
      layer: b.label,
      radiusMeters: b.radiusMeters,
      status: b.status,
      featureCount: b.featureCount,
      nearestDistanceM: b.nearestDistanceM,
    })),
    notices: result.notices,
  };

  const systemInstruction =
    'You are a Cape Town infrastructure siting advisor. Produce a concise 3-bullet commercial feasibility brief grounded strictly in the provided scrubbed parcel and deterministic siting scorecard. Never invent missing MVA, breaker counts, or distances, and always preserve Eskom direct-supply and statutory pre-screening caveats.';

  const prompt = `Summarize the ${result.profileLabel} siting screen for this Cape Town parcel:\n${JSON.stringify(promptPayload)}`;

  return generate(prompt, systemInstruction, deps.signal);
}
