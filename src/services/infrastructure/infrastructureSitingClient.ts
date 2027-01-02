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
  InfrastructureSitingTeaser,
} from '@/types/infrastructureSiting';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';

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
    str(props.SG26_CODE) ??
    str(feature.id);

  const centerCandidate =
    anyFeat.center ??
    (anyFeat.centroidLng !== undefined && anyFeat.centroidLat !== undefined
      ? [anyFeat.centroidLng, anyFeat.centroidLat]
      : Array.isArray(anyFeat.lngLat)
        ? anyFeat.lngLat
        : null);
  const center = extractValidLngLat(centerCandidate, NULL_ISLAND_EPSILON_1E4);

  const zoningCode =
    str(feature.zoning) ??
    str(props.zoning) ??
    str(props.zoningCode) ??
    str(props.ZONING);

  const erfAreaSqm =
    num(feature.areaSqm) ??
    num(props.extentM2) ??
    num(props['SHAPE.STArea()']);

  return { sg26, center, zoningCode, erfAreaSqm };
}

async function defaultGetToken(): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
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

  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token || !token.trim()) {
    return { kind: 'unauthorized' };
  }
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const onExternalAbort = () => controller.abort();
  deps.signal?.addEventListener('abort', onExternalAbort, { once: true });

  let response: Response;
  try {
    response = await fetchImpl('/api/infrastructure/siting-screen', {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        coordinates: identity.center,
        profile,
        zoningCode: identity.zoningCode,
        parcelSg26: identity.sg26,
        erfAreaSqm: identity.erfAreaSqm,
      }),
    });
  } catch {
    if (controller.signal.aborted && !deps.signal?.aborted) {
      return {
        kind: 'error',
        status: 504,
        message: 'Infrastructure siting request timed out. Please try again.',
      };
    }
    return { kind: 'offline' };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onExternalAbort);
  }

  let body: { data?: InfrastructureSitingResult; message?: string } | null = null;
  try {
    body = (await response.json()) as {
      data?: InfrastructureSitingResult;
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
      body?.message ??
      `Infrastructure siting request failed (HTTP ${response.status}).`,
  };
}

export type InfrastructureSitingTeaserFetchOutcome =
  | { kind: 'ok'; result: InfrastructureSitingTeaser }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

/**
 * Fetches a rate-limited guest teaser from POST /api/infrastructure/siting-screen
 * with mode='teaser' without requiring a Firebase Bearer token.
 */
export async function fetchInfrastructureSitingTeaser(
  identity: ParcelSitingIdentity,
  profile: InfrastructureAssetProfile,
  deps: Omit<InfrastructureSitingClientDeps, 'getToken'> = {},
): Promise<InfrastructureSitingTeaserFetchOutcome> {
  if (!identity.center) {
    return {
      kind: 'error',
      status: null,
      message: 'Valid parcel coordinates outside [0, 0] are required to run infrastructure siting.',
    };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const onExternalAbort = () => controller.abort();
  deps.signal?.addEventListener('abort', onExternalAbort, { once: true });

  let response: Response;
  try {
    response = await fetchImpl('/api/infrastructure/siting-screen', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
      body: JSON.stringify({
        coordinates: identity.center,
        profile,
        zoningCode: identity.zoningCode,
        parcelSg26: identity.sg26,
        erfAreaSqm: identity.erfAreaSqm,
        mode: 'teaser',
      }),
    });
  } catch {
    if (controller.signal.aborted && !deps.signal?.aborted) {
      return {
        kind: 'error',
        status: 504,
        message: 'Infrastructure siting teaser timed out. Please try again.',
      };
    }
    return { kind: 'offline' };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onExternalAbort);
  }

  let body: { data?: InfrastructureSitingTeaser; message?: string; error?: string } | null = null;
  try {
    body = (await response.json()) as {
      data?: InfrastructureSitingTeaser;
      message?: string;
      error?: string;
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
      body?.message ??
      body?.error ??
      `Infrastructure siting preview failed (HTTP ${response.status}).`,
  };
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
