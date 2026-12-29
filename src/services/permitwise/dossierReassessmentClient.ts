/**
 * ============================================================
 * FILE: src/services/permitwise/dossierReassessmentClient.ts
 * PURPOSE:
 *   Browser client adapter for CapeWise statutory scheme currency inspection,
 *   authenticated dossier reassessment dispatch, and job status polling.
 *
 * RESPONSIBILITIES:
 *   - Build validated internal workspace return paths for stale-seal refresh links
 *   - Fetch zoning-specific scheme currency via GET /api/permitwise/parcels/:sg26/scheme-currency
 *   - Trigger reassessment via POST /api/permitwise/dossiers/:sealId/reassess with Firebase ID token
 *   - Poll job progress via GET /api/permitwise/jobs/:jobId with strict internal path validation
 *   - Format affected zoning fields and job stages into plain user-facing labels
 *
 * ARCHITECTURE ROLE:
 *   Thin client adapter shared by VerifyReportPage (return-path builder) and
 *   DossierReassessmentPanel (authenticated workspace reassessment workflow).
 *
 * KEY ELEMENTS:
 *   - buildReassessmentReturnPath()
 *   - fetchParcelSchemeCurrency()
 *   - triggerDossierReassessment()
 *   - pollReassessmentJob()
 *   - formatAffectedFieldLabel(), formatJobStageLabel()
 *
 * DEPENDENCIES:
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/returnPath (isSafeInternalPath)
 *   - ./sg26 (isValidSg26)
 *   - Type-only imports from ./StatutoryCurrencyService, ./DossierReassessmentService, ./PermitwiseJobService
 *
 * DATA FLOW:
 *   Input: sealId, sg26 cadastral key, optional Firebase auth token
 *   Output: Structured discriminated outcomes for UI rendering
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to connect /verify/:sealId and /app/library reassessment workspace
 *     to existing backend scheme-currency, reassessment, and job-polling routes.
 *
 * AI AGENT NOTES:
 *   - Keep imports of server-side permitwise services strictly `import type` so Vite
 *     never bundles node:crypto or express into browser chunks.
 *   - Never hardcode reassessment pricing in this module; always surface server-returned values.
 * ============================================================
 */

import { resolveApiUrl } from '@/utils/apiConfig';
import { isSafeInternalPath } from '@/utils/returnPath';
import { isValidSg26 } from './sg26';
import type { RegulatoryCurrencyReport } from './StatutoryCurrencyService';
import type { ReassessmentResult } from './DossierReassessmentService';
import type { PermitwiseJobStage, PermitwiseJobStatus } from './PermitwiseJobService';

export interface ReassessmentClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  isOnline?: () => boolean;
  timeoutMs?: number;
}

export type SchemeCurrencyFetchOutcome =
  | { kind: 'invalid_sg26' }
  | { kind: 'ok'; report: RegulatoryCurrencyReport }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export type DossierReassessmentOutcome =
  | { kind: 'accepted'; result: ReassessmentResult }
  | { kind: 'already_superseded'; result: ReassessmentResult }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'forbidden'; message: string }
  | { kind: 'tenant_required'; message: string }
  | { kind: 'not_found'; message: string }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export interface ReassessmentJobSnapshot {
  jobId: string;
  status: PermitwiseJobStatus;
  currentStage: PermitwiseJobStage;
  stageProgressPercent: number;
  sg26?: string;
  startedAt?: string;
  completedAt?: string;
  executionDurationMs?: number;
  retryAfterSeconds?: number;
  result?: Record<string, unknown>;
  error?: {
    code?: string;
    message?: string;
    stage?: PermitwiseJobStage;
    retryable?: boolean;
  };
}

export type ReassessmentJobPollOutcome =
  | { kind: 'ok'; job: ReassessmentJobSnapshot }
  | { kind: 'unauthorized'; message: string }
  | { kind: 'not_found'; message: string }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

const DEFAULT_TIMEOUT_MS = 15000;

const AFFECTED_FIELD_LABELS: Record<string, string> = {
  secondDwellingParking: 'Second dwelling parking rules',
  wallHeightMeasuringPoints: 'Wall height measuring points',
  inclusionaryIncentives: 'Inclusionary housing incentives',
  microUnitDensity: 'Micro-unit density limits',
  activeFrontages: 'Ground floor active frontages',
  parkingRatios: 'Parking ratio requirements',
  generalProvisions: 'General scheme provisions',
};

const JOB_STAGE_LABELS: Record<string, string> = {
  QUEUED: 'Queued for reassessment',
  CADASTRE_LOOKUP: 'Resolving cadastral parcel boundaries',
  ZONING_RULES: 'Evaluating current zoning rules',
  STATUTORY_BLOCKERS: 'Checking statutory constraints',
  DEPARTURE_EVAL: 'Computing departure compliance',
  SYNTHESIS: 'Compiling refreshed dossier summary',
  FINISHED: 'Reassessment complete',
};

export function formatAffectedFieldLabel(field: string): string {
  if (AFFECTED_FIELD_LABELS[field]) {
    return AFFECTED_FIELD_LABELS[field];
  }
  return field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^\w/, (ch) => ch.toUpperCase());
}

export function formatJobStageLabel(stage: string): string {
  return JOB_STAGE_LABELS[stage] || 'Processing reassessment';
}

export function buildReassessmentReturnPath(params: {
  sealId?: string | null;
  sg26?: string | null;
  zoningCode?: string | null;
}): { pathname: string; search: string; hash: string; fullPath: string } {
  const searchParams = new URLSearchParams();
  searchParams.set('tab', 'reassessment');

  const cleanSealId = params.sealId?.trim();
  if (cleanSealId) {
    searchParams.set('sealId', cleanSealId);
  }

  const cleanSg26 = params.sg26?.trim().toUpperCase();
  if (cleanSg26 && isValidSg26(cleanSg26)) {
    searchParams.set('sg26', cleanSg26);
  }

  const cleanZoning = params.zoningCode?.trim().toUpperCase();
  if (cleanZoning && cleanZoning !== 'UNKNOWN') {
    searchParams.set('zoning', cleanZoning);
  }

  const pathname = '/app/library';
  const search = `?${searchParams.toString()}`;
  const fullPath = `${pathname}${search}`;

  return {
    pathname,
    search,
    hash: '',
    fullPath: isSafeInternalPath(fullPath) ? fullPath : '/app/library?tab=reassessment',
  };
}

export function isSafePermitwisePollUrl(pollUrl: unknown): pollUrl is string {
  return (
    typeof pollUrl === 'string' &&
    isSafeInternalPath(pollUrl) &&
    pollUrl.startsWith('/api/permitwise/jobs/')
  );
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

export async function fetchParcelSchemeCurrency(
  sg26: string | null | undefined,
  options: {
    sealId?: string;
    zoning?: string;
    reportDate?: string;
    version?: string;
  } = {},
  deps: ReassessmentClientDeps = {},
): Promise<SchemeCurrencyFetchOutcome> {
  const cleanSg26 = sg26?.trim().toUpperCase() || '';
  if (!cleanSg26 || !isValidSg26(cleanSg26)) {
    return { kind: 'invalid_sg26' };
  }

  const isOnline = deps.isOnline ?? defaultIsOnline;
  if (!isOnline()) {
    return { kind: 'offline' };
  }

  const query = new URLSearchParams();
  if (options.sealId?.trim()) query.set('sealId', options.sealId.trim());
  if (options.zoning?.trim()) query.set('zoning', options.zoning.trim().toUpperCase());
  if (options.reportDate?.trim()) query.set('reportDate', options.reportDate.trim());
  if (options.version?.trim()) query.set('version', options.version.trim());

  const qs = query.toString();
  const path = `/api/permitwise/parcels/${encodeURIComponent(cleanSg26)}/scheme-currency${qs ? `?${qs}` : ''}`;
  const url = resolveApiUrl(path);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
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
      message: isAbort
        ? 'Checking zoning scheme currency timed out. Please retry.'
        : 'Unable to reach the zoning scheme currency service. Please retry.',
    };
  }

  let body: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = await response.json();
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    body = null;
  }

  if (response.ok && body?.success === true && body?.data) {
    return { kind: 'ok', report: body.data as RegulatoryCurrencyReport };
  }

  return {
    kind: 'error',
    status: response.status,
    message:
      typeof body?.error === 'string' && body.error
        ? body.error
        : `Failed to load scheme currency (HTTP ${response.status}).`,
  };
}

export async function triggerDossierReassessment(
  sealId: string,
  deps: ReassessmentClientDeps = {},
): Promise<DossierReassessmentOutcome> {
  const cleanSealId = sealId.trim();
  if (!cleanSealId) {
    return {
      kind: 'error',
      status: 400,
      message: 'Enter a valid dossier seal code before running a reassessment.',
    };
  }

  const isOnline = deps.isOnline ?? defaultIsOnline;
  if (!isOnline()) {
    return { kind: 'offline' };
  }

  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token || !token.trim()) {
    return {
      kind: 'unauthorized',
      message: 'Sign in with your workspace account to run an automated dossier reassessment.',
    };
  }

  const url = resolveApiUrl(`/api/permitwise/dossiers/${encodeURIComponent(cleanSealId)}/reassess`);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({}),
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
      message: isAbort
        ? 'The reassessment request timed out. Please retry.'
        : 'Unable to reach the reassessment service. Please retry.',
    };
  }

  let body: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = await response.json();
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    body = null;
  }

  if (response.status === 202 && body?.success === true && body?.data) {
    return { kind: 'accepted', result: body.data as ReassessmentResult };
  }

  const bodyData =
    body?.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : null;
  if (response.status === 200 && body?.success === true && bodyData?.status === 'ALREADY_SUPERSEDED') {
    return { kind: 'already_superseded', result: body.data as ReassessmentResult };
  }

  if (response.status === 401) {
    return {
      kind: 'unauthorized',
      message: 'Your session has expired. Sign in again to trigger a dossier reassessment.',
    };
  }

  if (response.status === 403) {
    if (body?.code === 'TENANT_REQUIRED') {
      return {
        kind: 'tenant_required',
        message: 'An active workspace is required to trigger an automated dossier reassessment.',
      };
    }
    return {
      kind: 'forbidden',
      message:
        'Only the workspace that originally issued this dossier can trigger an automated reassessment.',
    };
  }

  if (response.status === 404) {
    return {
      kind: 'not_found',
      message: 'We could not find a sealed dossier matching that code in the registry.',
    };
  }

  return {
    kind: 'error',
    status: response.status,
    message:
      typeof body?.error === 'string' && body.error
        ? body.error
        : `Reassessment request failed (HTTP ${response.status}).`,
  };
}

export async function pollReassessmentJob(
  pollUrl: string,
  deps: ReassessmentClientDeps = {},
): Promise<ReassessmentJobPollOutcome> {
  if (!isSafePermitwisePollUrl(pollUrl)) {
    return {
      kind: 'error',
      status: 400,
      message: 'Invalid reassessment job status address.',
    };
  }

  const isOnline = deps.isOnline ?? defaultIsOnline;
  if (!isOnline()) {
    return { kind: 'offline' };
  }

  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token || !token.trim()) {
    return {
      kind: 'unauthorized',
      message: 'Sign in to check reassessment job progress.',
    };
  }

  const url = resolveApiUrl(pollUrl);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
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
      message: isAbort
        ? 'Checking reassessment progress timed out. Retrying shortly.'
        : 'Unable to reach the reassessment status service.',
    };
  }

  let body: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = await response.json();
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    body = null;
  }

  if (response.status === 401) {
    return {
      kind: 'unauthorized',
      message: 'Your session has expired. Sign in again to track reassessment progress.',
    };
  }

  if (response.status === 404) {
    return {
      kind: 'not_found',
      message: 'This reassessment job could not be found in your current workspace.',
    };
  }

  if (response.ok && body && typeof body.jobId === 'string' && typeof body.status === 'string') {
    return { kind: 'ok', job: body as unknown as ReassessmentJobSnapshot };
  }

  return {
    kind: 'error',
    status: response.status,
    message:
      typeof body?.error === 'string' && body.error
        ? body.error
        : `Failed to read reassessment progress (HTTP ${response.status}).`,
  };
}
