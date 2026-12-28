/**
 * ============================================================
 * FILE: src/services/permitwise/assemblyClient.ts
 * PURPOSE:
 *   Authenticated browser client adapter for the PermitWise Multi-Parcel
 *   Site Assembly & Consolidation Yield endpoints:
 *   - POST /api/permitwise/assembly/evaluate
 *   - POST /api/permitwise/assembly/consolidation-yield
 *
 * RESPONSIBILITIES:
 *   - Extract and validate 18-26 character SG26 cadastral keys from parcels
 *   - Validate EPSG:4326 [lng, lat] polygon coordinates and reject [0, 0]
 *   - Enforce the 20-parcel server cap before making network requests
 *   - Attach Firebase ID token (Authorization: Bearer <token>) and AbortSignal.timeout
 *   - Map HTTP 200 / 400 / 401 / 403 / 422 / 429 / 5xx / timeout / offline into
 *     typed discriminated outcomes
 *
 * ARCHITECTURE ROLE:
 *   Thin client adapter consumed by SiteAssemblyStudio and MapPage.
 *   Contains zero @turf/* imports so initial map bundles stay lightweight.
 *
 * KEY ELEMENTS:
 *   - MAX_ASSEMBLY_PARCELS_CLIENT (20)
 *   - extractAssemblySg26()
 *   - validateAssemblyGeometryCoordinates()
 *   - toCadastralParcelInputs()
 *   - evaluateSiteAssembly()
 *   - fetchConsolidationYield()
 *   - evaluateAssemblyAndYield()
 *
 * DEPENDENCIES:
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *   - ./StatutoryHardBlockerService (isValidSg26)
 *   - @/types/siteAssembly, @/types/consolidationYield
 *
 * DATA FLOW:
 *   Input:  AssembledParcel[] + optional ConsolidationYieldOptions
 *   Output: Discriminated AssemblyEvaluateOutcome / ConsolidationYieldOutcome
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to wire SiteAssemblyStudio and MapPage to PermitWise
 *     assembly evaluation and consolidation yield APIs.
 *
 * AI AGENT NOTES:
 *   - Preserve EPSG:4326 [lng, lat] coordinate order and reject [0, 0].
 *   - Pass assemblyEvaluation from /evaluate into /consolidation-yield to avoid
 *     server recomputation.
 * ============================================================
 */

import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { resolveApiUrl } from '@/utils/apiConfig';
import { isValidLngLat, NULL_ISLAND_EPSILON_EXACT } from '@/utils/coordinateGuards';
import { isValidSg26 } from './StatutoryHardBlockerService';
import type {
  AssembledParcel,
  AssemblyEvaluationRequest,
  AssemblyEvaluationResult,
  CadastralParcelInput,
} from '@/types/siteAssembly';
import type {
  ConsolidationYieldOptions,
  ConsolidationYieldRequest,
  ConsolidationYieldResult,
} from '@/types/consolidationYield';

export const MAX_ASSEMBLY_PARCELS_CLIENT = 20;

export type AssemblyEvaluateOutcome =
  | { kind: 'ok'; result: AssemblyEvaluationResult }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'offline' }
  | { kind: 'invalid_sg26'; message: string; invalidParcelIds: string[] }
  | { kind: 'rate_limited'; message: string }
  | { kind: 'error'; status: number | null; code?: string; message: string };

export type ConsolidationYieldOutcome =
  | { kind: 'ok'; result: ConsolidationYieldResult }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'offline' }
  | { kind: 'invalid_sg26'; message: string; invalidParcelIds: string[] }
  | { kind: 'rate_limited'; message: string }
  | { kind: 'error'; status: number | null; code?: string; message: string };

export type CombinedAssemblyOutcome =
  | {
      kind: 'ok';
      evaluation: AssemblyEvaluationResult;
      yieldResult: ConsolidationYieldResult;
    }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'offline' }
  | { kind: 'invalid_sg26'; message: string; invalidParcelIds: string[] }
  | { kind: 'rate_limited'; message: string }
  | {
      kind: 'error';
      status: number | null;
      code?: string;
      message: string;
      evaluation?: AssemblyEvaluationResult;
    };

export interface AssemblyClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  isOnline?: () => boolean;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15000;

/**
 * Extracts and normalizes a valid 18-26 character SG26 cadastral key from
 * a parcel, feature, or raw properties bag. Returns null when none is valid.
 */
export function extractAssemblySg26(source: unknown): string | null {
  if (!source || typeof source !== 'object') return null;
  const obj = source as Record<string, unknown>;
  const props = (obj.properties && typeof obj.properties === 'object'
    ? obj.properties
    : {}) as Record<string, unknown>;
  const geomProps =
    obj.geometry &&
    typeof obj.geometry === 'object' &&
    'properties' in obj.geometry &&
    (obj.geometry as { properties?: unknown }).properties &&
    typeof (obj.geometry as { properties?: unknown }).properties === 'object'
      ? ((obj.geometry as { properties: Record<string, unknown> }).properties)
      : {};

  const candidates: unknown[] = [
    obj.sg26,
    obj.sg26Code,
    obj.SG26_CODE,
    obj.SG26,
    obj.SG_NO,
    props.sg26,
    props.sg26Code,
    props.SG26_CODE,
    props.SG26,
    props.SG_NO,
    geomProps.sg26,
    geomProps.sg26Code,
    geomProps.SG26_CODE,
    geomProps.SG26,
    obj.propertyId,
    obj.id,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const normalized = candidate.trim().toUpperCase();
      if (isValidSg26(normalized)) {
        return normalized;
      }
    }
  }

  return null;
}

function areRingPositionsValid(ring: Position[]): boolean {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  for (const pos of ring) {
    if (!Array.isArray(pos) || pos.length < 2) return false;
    if (!isValidLngLat(pos[0], pos[1], NULL_ISLAND_EPSILON_EXACT)) {
      return false;
    }
  }
  return true;
}

/**
 * Validates that a Polygon or MultiPolygon Feature carries closed rings with
 * valid EPSG:4326 [lng, lat] coordinates and rejects degenerate [0, 0] positions.
 */
export function validateAssemblyGeometryCoordinates(
  feature: Feature<Polygon | MultiPolygon> | null | undefined,
): boolean {
  if (!feature || feature.type !== 'Feature' || !feature.geometry) return false;
  if (feature.geometry.type === 'Polygon') {
    const rings = feature.geometry.coordinates;
    return Array.isArray(rings) && rings.length > 0 && rings.every(areRingPositionsValid);
  }
  if (feature.geometry.type === 'MultiPolygon') {
    const polys = feature.geometry.coordinates;
    return (
      Array.isArray(polys) &&
      polys.length > 0 &&
      polys.every((poly) => Array.isArray(poly) && poly.length > 0 && poly.every(areRingPositionsValid))
    );
  }
  return false;
}

export type ParcelConversionResult =
  | { ok: true; inputs: CadastralParcelInput[] }
  | { ok: false; kind: 'invalid_sg26'; message: string; invalidParcelIds: string[] }
  | { ok: false; kind: 'error'; code: string; message: string };

/**
 * Converts UI AssembledParcel records to server CadastralParcelInput contracts,
 * enforcing the 20-parcel cap, SG26 validity, and EPSG:4326 coordinate guards.
 */
export function toCadastralParcelInputs(parcels: AssembledParcel[]): ParcelConversionResult {
  if (!Array.isArray(parcels) || parcels.length === 0) {
    return {
      ok: false,
      kind: 'error',
      code: 'INVALID_PARCEL_PAYLOAD',
      message: 'At least one parcel is required for assembly evaluation.',
    };
  }

  if (parcels.length > MAX_ASSEMBLY_PARCELS_CLIENT) {
    return {
      ok: false,
      kind: 'error',
      code: 'EXCEEDS_ASSEMBLY_CAP',
      message: `A maximum of ${MAX_ASSEMBLY_PARCELS_CLIENT} parcels can be evaluated per assembly request. Remove ${parcels.length - MAX_ASSEMBLY_PARCELS_CLIENT} parcel(s) to continue.`,
    };
  }

  const invalidSg26Ids: string[] = [];
  const inputs: CadastralParcelInput[] = [];

  for (const parcel of parcels) {
    const sg26 = extractAssemblySg26(parcel);
    if (!sg26) {
      invalidSg26Ids.push(parcel.erfNumber || parcel.id);
      continue;
    }

    if (!validateAssemblyGeometryCoordinates(parcel.geometry)) {
      return {
        ok: false,
        kind: 'error',
        code: 'INVALID_COORDINATES',
        message: `Erf ${parcel.erfNumber} contains invalid or degenerate [0, 0] polygon coordinates and cannot be evaluated.`,
      };
    }

    inputs.push({
      sg26,
      erfNumber: parcel.erfNumber || parcel.id,
      allotmentArea: parcel.suburb || 'Cape Town',
      zoningCode: (parcel.currentZoning || 'SR1').trim().toUpperCase(),
      areaSqm: parcel.areaSqm,
      geometry: parcel.geometry,
    });
  }

  if (invalidSg26Ids.length > 0) {
    return {
      ok: false,
      kind: 'invalid_sg26',
      invalidParcelIds: invalidSg26Ids,
      message: `Verified cadastral SG26 keys are missing for Erf ${invalidSg26Ids.join(', ')}. Showing local blended preview instead.`,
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

async function postAssemblyEndpoint<TResult>(
  path: string,
  payload: unknown,
  unauthMessage: string,
  timeoutMessage: string,
  networkMessage: string,
  deps: AssemblyClientDeps = {},
): Promise<
  | { kind: 'ok'; result: TResult }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'offline' }
  | { kind: 'rate_limited'; message: string }
  | { kind: 'error'; status: number | null; code?: string; message: string }
> {
  const isOnline = deps.isOnline ?? defaultIsOnline;
  if (!isOnline()) {
    return { kind: 'offline' };
  }

  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token || !token.trim()) {
    return {
      kind: 'unauthorized',
      message: unauthMessage,
    };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = resolveApiUrl(path);

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (!isOnline()) {
      return { kind: 'offline' };
    }
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return {
      kind: 'error',
      status: null,
      message: isAbort ? timeoutMessage : networkMessage,
    };
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    body = null;
  }

  const errorMessage =
    typeof body?.error === 'string' && body.error.trim().length > 0 ? body.error : null;
  const errorCode = typeof body?.code === 'string' ? body.code : undefined;

  if (response.status === 401 || response.status === 403) {
    return {
      kind: 'unauthorized',
      message: errorMessage || unauthMessage,
    };
  }

  if (response.status === 429) {
    return {
      kind: 'rate_limited',
      message:
        errorMessage ||
        'Assembly analysis rate limit reached. Please wait a moment and retry.',
    };
  }

  if (response.status === 200 && body?.success === true && body.data) {
    return { kind: 'ok', result: body.data as TResult };
  }

  return {
    kind: 'error',
    status: response.status,
    ...(errorCode ? { code: errorCode } : {}),
    message: errorMessage || `Assembly service request failed (HTTP ${response.status}).`,
  };
}

export async function evaluateSiteAssembly(
  parcels: AssembledParcel[],
  options: AssemblyEvaluationRequest['options'] = {},
  deps: AssemblyClientDeps = {},
): Promise<AssemblyEvaluateOutcome> {
  const conversion = toCadastralParcelInputs(parcels);
  if (conversion.ok === false) {
    if (conversion.kind === 'invalid_sg26') {
      return {
        kind: 'invalid_sg26',
        message: conversion.message,
        invalidParcelIds: conversion.invalidParcelIds,
      };
    }
    return {
      kind: 'error',
      status: null,
      code: conversion.code,
      message: conversion.message,
    };
  }

  const requestBody: AssemblyEvaluationRequest = {
    parcels: conversion.inputs,
    ...(options && Object.keys(options).length > 0 ? { options } : {}),
  };

  return postAssemblyEndpoint<AssemblyEvaluationResult>(
    '/api/permitwise/assembly/evaluate',
    requestBody,
    'Sign in to run verified PermitWise contiguity and consolidation analysis.',
    'Cadastral contiguity evaluation timed out. Please retry.',
    'Unable to reach the PermitWise assembly evaluation service. Please retry.',
    deps,
  );
}

export async function fetchConsolidationYield(
  parcels: AssembledParcel[],
  options: {
    assemblyEvaluation?: AssemblyEvaluationResult;
    yieldOptions?: ConsolidationYieldOptions;
  } = {},
  deps: AssemblyClientDeps = {},
): Promise<ConsolidationYieldOutcome> {
  const conversion = toCadastralParcelInputs(parcels);
  if (conversion.ok === false) {
    if (conversion.kind === 'invalid_sg26') {
      return {
        kind: 'invalid_sg26',
        message: conversion.message,
        invalidParcelIds: conversion.invalidParcelIds,
      };
    }
    return {
      kind: 'error',
      status: null,
      code: conversion.code,
      message: conversion.message,
    };
  }

  const requestBody: ConsolidationYieldRequest = {
    parcels: conversion.inputs,
    ...(options.assemblyEvaluation ? { assemblyEvaluation: options.assemblyEvaluation } : {}),
    ...(options.yieldOptions && Object.keys(options.yieldOptions).length > 0
      ? { options: options.yieldOptions }
      : {}),
  };

  return postAssemblyEndpoint<ConsolidationYieldResult>(
    '/api/permitwise/assembly/consolidation-yield',
    requestBody,
    'Sign in to calculate verified DMS consolidation yield and rezoning opportunities.',
    'Consolidation yield calculation timed out. Please retry.',
    'Unable to reach the PermitWise consolidation yield service. Please retry.',
    deps,
  );
}

/**
 * Orchestrates POST /api/permitwise/assembly/evaluate followed by
 * POST /api/permitwise/assembly/consolidation-yield, forwarding the
 * assemblyEvaluation result to avoid redundant server-side contiguity math.
 */
export async function evaluateAssemblyAndYield(
  parcels: AssembledParcel[],
  options: {
    evaluationOptions?: AssemblyEvaluationRequest['options'];
    yieldOptions?: ConsolidationYieldOptions;
  } = {},
  deps: AssemblyClientDeps = {},
): Promise<CombinedAssemblyOutcome> {
  const evalOutcome = await evaluateSiteAssembly(parcels, options.evaluationOptions, deps);
  if (evalOutcome.kind !== 'ok') {
    return evalOutcome;
  }

  const yieldOutcome = await fetchConsolidationYield(
    parcels,
    {
      assemblyEvaluation: evalOutcome.result,
      yieldOptions: options.yieldOptions,
    },
    deps,
  );

  if (yieldOutcome.kind !== 'ok') {
    if (yieldOutcome.kind === 'error') {
      return {
        ...yieldOutcome,
        evaluation: evalOutcome.result,
      };
    }
    return yieldOutcome;
  }

  return {
    kind: 'ok',
    evaluation: evalOutcome.result,
    yieldResult: yieldOutcome.result,
  };
}
