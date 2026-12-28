/**
 * ============================================================
 * FILE: src/services/permitwise/cadastralAssemblyClient.ts
 * PURPOSE:
 *   Authenticated browser client adapter for the PermitWise multi-parcel
 *   Rook-contiguity evaluation endpoint (POST /api/permitwise/assembly/evaluate).
 *
 * RESPONSIBILITIES:
 *   - Extract and validate 18-26 character SG26 identifiers from AssembledParcel
 *   - Map AssembledParcel[] to CadastralParcelInput[] respecting the 20-parcel cap
 *   - Attach Firebase Bearer token and handle AbortSignal + timeout cleanly
 *   - Map HTTP 200 / 400 / 401 / 429 / 5xx / offline / network errors into a
 *     structured outcome so SiteAssemblyStudio can fall back to local estimates
 *
 * ARCHITECTURE ROLE:
 *   Client-side adapter consumed by SiteAssemblyStudio. Keeps
 *   CadastralAssemblyService.ts completely free of browser/Firestore imports.
 *
 * KEY ELEMENTS:
 *   - extractParcelSg26()
 *   - mapAssembledParcelsToCadastralInputs()
 *   - evaluateSiteAssemblyRemote()
 *   - AssemblyEvaluationFetchOutcome
 *
 * DEPENDENCIES:
 *   - @/types/siteAssembly (AssembledParcel, CadastralParcelInput, AssemblyEvaluationResult)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - ./sg26 (isValidSg26, normalizeSg26)
 *
 * DATA FLOW:
 *   Input:  AssembledParcel[], optional snapToleranceMm / allowSplitZoning
 *   Output: AssemblyEvaluationFetchOutcome
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for SiteAssemblyStudio Rook-contiguity integration.
 *
 * AI AGENT NOTES:
 *   - Never throw unhandled errors on missing/malformed SG26 or network outages;
 *     always return a structured outcome so the UI degrades to local estimates.
 * ============================================================
 */

import type {
  AssembledParcel,
  AssemblyEvaluationRequest,
  AssemblyEvaluationResult,
  CadastralParcelInput,
} from '@/types/siteAssembly';
import { resolveApiUrl } from '@/utils/apiConfig';
import { isValidSg26, normalizeSg26 } from './sg26';

/** Mirrors MAX_ASSEMBLY_PARCELS in CadastralAssemblyService.ts without importing Turf server code. */
export const MAX_REMOTE_ASSEMBLY_PARCELS = 20;

const DEFAULT_TIMEOUT_MS = 15000;

export type ParcelMappingResult =
  | {
      ok: true;
      inputs: CadastralParcelInput[];
    }
  | {
      ok: false;
      reason: 'insufficient_parcels' | 'exceeds_max_parcels' | 'missing_or_invalid_sg26' | 'invalid_geometry';
      invalidParcelIds: string[];
      message: string;
    };

export type AssemblyEvaluationFetchOutcome =
  | { kind: 'ok'; result: AssemblyEvaluationResult }
  | {
      kind: 'invalid_input';
      reason: 'insufficient_parcels' | 'exceeds_max_parcels' | 'missing_or_invalid_sg26' | 'invalid_geometry';
      invalidParcelIds: string[];
      message: string;
    }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'rate_limited'; message: string }
  | { kind: 'offline'; message: string }
  | { kind: 'aborted' }
  | { kind: 'error'; status: number | null; message: string };

export interface CadastralAssemblyClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  isOnline?: () => boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Extracts and validates a canonical 18-26 alphanumeric SG26 cadastral key
 * from an AssembledParcel (checking explicit sg26 field, GeoJSON properties, and id).
 */
export function extractParcelSg26(parcel: AssembledParcel): string | null {
  const props = (parcel.geometry?.properties ?? {}) as Record<string, unknown>;
  const candidates: unknown[] = [
    parcel.sg26,
    props.sg26Code,
    props.SG26_CODE,
    props.sg26,
    props.SG26,
    parcel.id,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const normalized = normalizeSg26(candidate);
      if (isValidSg26(normalized)) {
        return normalized;
      }
    }
  }
  return null;
}

/**
 * Maps browser AssembledParcel[] into validated CadastralParcelInput[] for
 * POST /api/permitwise/assembly/evaluate. Fails softly with structured notices
 * on missing/malformed SG26 codes, invalid geometries, or >20 parcels.
 */
export function mapAssembledParcelsToCadastralInputs(
  parcels: AssembledParcel[],
): ParcelMappingResult {
  if (!Array.isArray(parcels) || parcels.length < 2) {
    return {
      ok: false,
      reason: 'insufficient_parcels',
      invalidParcelIds: [],
      message: 'Select at least two parcels to run Rook-contiguity evaluation.',
    };
  }

  if (parcels.length > MAX_REMOTE_ASSEMBLY_PARCELS) {
    return {
      ok: false,
      reason: 'exceeds_max_parcels',
      invalidParcelIds: [],
      message: `Rook-contiguity evaluation supports up to ${MAX_REMOTE_ASSEMBLY_PARCELS} parcels per request. Using local blended estimate.`,
    };
  }

  const invalidSg26Ids: string[] = [];
  const invalidGeomIds: string[] = [];
  const inputs: CadastralParcelInput[] = [];

  for (const parcel of parcels) {
    const sg26 = extractParcelSg26(parcel);
    if (!sg26) {
      invalidSg26Ids.push(parcel.id || parcel.erfNumber);
      continue;
    }

    const geomType = parcel.geometry?.geometry?.type;
    if (
      parcel.geometry?.type !== 'Feature' ||
      (geomType !== 'Polygon' && geomType !== 'MultiPolygon')
    ) {
      invalidGeomIds.push(parcel.id || parcel.erfNumber);
      continue;
    }

    inputs.push({
      sg26,
      erfNumber: parcel.erfNumber,
      allotmentArea: parcel.suburb || 'Cape Town',
      zoningCode: parcel.currentZoning || 'SR1',
      areaSqm: parcel.areaSqm,
      geometry: parcel.geometry,
    });
  }

  if (invalidSg26Ids.length > 0) {
    return {
      ok: false,
      reason: 'missing_or_invalid_sg26',
      invalidParcelIds: invalidSg26Ids,
      message: `One or more assembled parcels lack a valid 18–26 character SG26 cadastral key (${invalidSg26Ids.length} affected). Showing local blended estimate.`,
    };
  }

  if (invalidGeomIds.length > 0) {
    return {
      ok: false,
      reason: 'invalid_geometry',
      invalidParcelIds: invalidGeomIds,
      message: 'One or more assembled parcels have missing or non-polygonal geometry. Showing local blended estimate.',
    };
  }

  return { ok: true, inputs };
}

async function defaultGetToken(): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
}

function defaultIsOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

/**
 * Invokes POST /api/permitwise/assembly/evaluate for an authenticated user.
 */
export async function evaluateSiteAssemblyRemote(
  parcels: AssembledParcel[],
  options?: AssemblyEvaluationRequest['options'],
  deps: CadastralAssemblyClientDeps = {},
): Promise<AssemblyEvaluationFetchOutcome> {
  const mapped = mapAssembledParcelsToCadastralInputs(parcels);
  if (mapped.ok === false) {
    return {
      kind: 'invalid_input',
      reason: mapped.reason,
      invalidParcelIds: mapped.invalidParcelIds,
      message: mapped.message,
    };
  }

  const isOnline = deps.isOnline ?? defaultIsOnline;
  if (!isOnline()) {
    return {
      kind: 'offline',
      message: 'Offline mode detected. Showing local blended contiguity estimate.',
    };
  }

  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token || !token.trim()) {
    return {
      kind: 'unauthorized',
      message: 'Sign in to run authoritative Rook-contiguity evaluation. Showing local client estimate.',
    };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = resolveApiUrl('/api/permitwise/assembly/evaluate');

  const controller = new AbortController();
  const externalSignal = deps.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      return { kind: 'aborted' };
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    const payload: AssemblyEvaluationRequest = {
      parcels: mapped.inputs,
      ...(options ? { options } : {}),
    };
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    if (externalSignal?.aborted) {
      return { kind: 'aborted' };
    }
    if (!isOnline()) {
      return {
        kind: 'offline',
        message: 'Network unavailable. Showing local blended contiguity estimate.',
      };
    }
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return {
      kind: 'error',
      status: null,
      message: isAbort
        ? 'Contiguity evaluation timed out. Showing local client estimate.'
        : 'Unable to reach contiguity evaluation service. Showing local client estimate.',
    };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  let body: { success?: boolean; data?: AssemblyEvaluationResult; error?: string } | null = null;
  try {
    body = (await response.json()) as {
      success?: boolean;
      data?: AssemblyEvaluationResult;
      error?: string;
    };
  } catch {
    body = null;
  }

  if (response.status === 401 || response.status === 403) {
    return {
      kind: 'unauthorized',
      message: body?.error || 'Authentication required for Rook-contiguity evaluation. Showing local client estimate.',
    };
  }

  if (response.status === 429) {
    return {
      kind: 'rate_limited',
      message: body?.error || 'Evaluation rate limit reached. Showing local client estimate.',
    };
  }

  if (response.status === 200 && body?.success === true && body.data) {
    return { kind: 'ok', result: body.data };
  }

  return {
    kind: 'error',
    status: response.status,
    message: body?.error || `Contiguity evaluation failed (HTTP ${response.status}). Showing local client estimate.`,
  };
}
