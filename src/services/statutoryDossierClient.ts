/**
 * ============================================================
 * FILE: src/services/statutoryDossierClient.ts
 * PURPOSE:
 *   Authenticated frontend API client for project-scoped statutory dossiers
 *   (`GET`/`POST /api/projects/:projectId/statutory-dossiers`) and live
 *   heritage screening (`GET /api/planning/heritage/:parcelId`).
 *
 * RESPONSIBILITIES:
 *   - Attach Firebase Auth Bearer token to statutory backend requests.
 *   - Persist and retrieve versioned rezoning, heritage, and valuation appeal
 *     dossiers linked to a project and parcel.
 *   - Query GET /api/planning/heritage/:parcelId with live coordinates and
 *     fall back cleanly to HeritageService.checkHeritageStatusLive when
 *     offline or unauthenticated.
 *
 * ARCHITECTURE ROLE:
 *   Shared client service consumed by HeritagePage, RezoningWizard,
 *   ValuationAppealsPage, and ProjectDetailPage.
 * ============================================================
 */

import { getApiBaseUrl } from '@/utils/apiConfig';
import {
  HeritageService,
  type HeritageCheckOptions,
  type HeritageStatusResult,
} from '@/services/planning/HeritageService';
import type {
  SaveStatutoryDossierInput,
  StatutoryDossierRecord,
  StatutoryDossierType,
} from '@/types/statutoryDossier';

export interface StatutoryClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  apiBaseUrl?: string;
}

async function defaultGetToken(): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
}

function buildUrl(path: string, apiBaseUrl?: string): string {
  const base = apiBaseUrl ?? getApiBaseUrl();
  return `${base}${path}`;
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string; message?: string };
    if (typeof data?.error === 'string' && data.error.trim()) return data.error.trim();
    if (typeof data?.message === 'string' && data.message.trim()) return data.message.trim();
  } catch {
    // Ignore JSON parse failures
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function listStatutoryDossiers(
  projectId: string,
  filters: { erfNumber?: string; dossierType?: StatutoryDossierType } = {},
  deps: StatutoryClientDeps = {}
): Promise<StatutoryDossierRecord[]> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token) {
    throw new Error('Sign in required to load saved project statutory dossiers.');
  }

  const params = new URLSearchParams();
  if (filters.erfNumber) params.set('erfNumber', filters.erfNumber);
  if (filters.dossierType) params.set('dossierType', filters.dossierType);
  const qs = params.toString() ? `?${params.toString()}` : '';

  const res = await fetchImpl(
    buildUrl(`/api/projects/${encodeURIComponent(projectId)}/statutory-dossiers${qs}`, deps.apiBaseUrl),
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Failed to load statutory dossiers'));
  }

  const body = (await res.json()) as { dossiers?: StatutoryDossierRecord[] };
  return Array.isArray(body.dossiers) ? body.dossiers : [];
}

export async function getStatutoryDossier<TPayload = Record<string, unknown>>(
  projectId: string,
  dossierId: string,
  deps: StatutoryClientDeps = {}
): Promise<StatutoryDossierRecord<TPayload>> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token) {
    throw new Error('Sign in required to load saved statutory dossier.');
  }

  const res = await fetchImpl(
    buildUrl(
      `/api/projects/${encodeURIComponent(projectId)}/statutory-dossiers/${encodeURIComponent(dossierId)}`,
      deps.apiBaseUrl
    ),
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Failed to load statutory dossier'));
  }

  const body = (await res.json()) as { dossier?: StatutoryDossierRecord<TPayload> };
  if (!body.dossier) {
    throw new Error('Statutory dossier response missing dossier payload.');
  }
  return body.dossier;
}

export async function saveStatutoryDossier<TPayload = Record<string, unknown>>(
  projectId: string,
  input: SaveStatutoryDossierInput<TPayload>,
  deps: StatutoryClientDeps = {}
): Promise<StatutoryDossierRecord<TPayload>> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token) {
    throw new Error('Sign in required to persist statutory dossiers to your project.');
  }

  const res = await fetchImpl(
    buildUrl(`/api/projects/${encodeURIComponent(projectId)}/statutory-dossiers`, deps.apiBaseUrl),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(input),
    }
  );

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Failed to save statutory dossier'));
  }

  const body = (await res.json()) as { dossier?: StatutoryDossierRecord<TPayload> };
  if (!body.dossier) {
    throw new Error('Server did not return the persisted statutory dossier.');
  }
  return body.dossier;
}

/**
 * Fetches live heritage assessment via GET /api/planning/heritage/:parcelId
 * with explicit EPSG:4326 coordinates for both guests and signed-in users,
 * attaching Authorization only when a session token is available and falling
 * back to HeritageService.checkHeritageStatusLive only if the API endpoint is unreachable.
 */
export async function fetchLiveHeritageScreening(
  parcelId: string,
  coordinates: [number, number],
  options?: HeritageCheckOptions,
  deps: StatutoryClientDeps = {}
): Promise<HeritageStatusResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();

  const params = new URLSearchParams({
    lng: String(coordinates[0]),
    lat: String(coordinates[1]),
  });
  if (options?.yearBuilt !== undefined && options.yearBuilt !== null && Number.isFinite(options.yearBuilt)) {
    params.set('yearBuilt', String(options.yearBuilt));
  }
  if (
    options?.structureAgeYears !== undefined &&
    options.structureAgeYears !== null &&
    Number.isFinite(options.structureAgeYears)
  ) {
    params.set('structureAgeYears', String(options.structureAgeYears));
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetchImpl(
      buildUrl(
        `/api/planning/heritage/${encodeURIComponent(parcelId)}?${params.toString()}`,
        deps.apiBaseUrl
      ),
      {
        method: 'GET',
        headers,
      }
    );

    if (res.ok) {
      const body = (await res.json()) as { data?: HeritageStatusResult; assessment?: HeritageStatusResult };
      const assessment = body.data ?? body.assessment;
      if (assessment && typeof assessment.verdict === 'string') {
        return assessment;
      }
    }
  } catch {
    // Fall through to direct HeritageService.checkHeritageStatusLive evaluation
  }

  return HeritageService.checkHeritageStatusLive(coordinates, options, {
    fetchImpl,
  });
}
