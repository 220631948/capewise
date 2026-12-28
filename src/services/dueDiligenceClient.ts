/**
 * ============================================================
 * FILE: src/services/dueDiligenceClient.ts
 * PURPOSE:
 *   Authenticated frontend API client for multimodal legal document
 *   extraction (`POST /api/due-diligence/extract`) and project-scoped
 *   multi-parcel portfolio due-diligence runs
 *   (`POST /api/projects/:projectId/due-diligence/run`).
 *
 * RESPONSIBILITIES:
 *   - Attach Firebase Auth Bearer token to multipart document uploads.
 *   - Submit PDF/image files alongside optional parcel context metadata.
 *   - Parse structured extraction + discrepancy matrix responses and
 *     surface honest server error messages.
 *
 * ARCHITECTURE ROLE:
 *   Shared client service consumed by DueDiligenceUploadPanel on
 *   ProjectDetailPage and ParcelDetailPage.
 * ============================================================
 */

import { getApiBaseUrl } from '@/utils/apiConfig';
import type {
  DueDiligenceDocumentType,
  DueDiligenceExtractResponse,
  DueDiligencePortfolioRunResponse,
} from '@/types/dueDiligence';

export interface DueDiligenceClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  apiBaseUrl?: string;
}

export interface DueDiligenceParcelContext {
  parcelId?: string;
  erfNumber?: string;
  suburb?: string;
  extentSqm?: number | null;
  zoningCode?: string | null;
  center?: [number, number] | null;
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
    // Ignore non-JSON error bodies
  }
  return `${fallback} (HTTP ${res.status})`;
}

/**
 * Uploads one or more legal documents (PDF/image) to POST /api/due-diligence/extract
 * for structured extraction and deterministic cadastre cross-checking.
 */
export async function extractAndVerifyDocuments(
  files: File[],
  options: {
    parcel?: DueDiligenceParcelContext | null;
    documentType?: DueDiligenceDocumentType;
  } = {},
  deps: DueDiligenceClientDeps = {}
): Promise<DueDiligenceExtractResponse> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token) {
    throw new Error('Sign in is required to extract and verify legal documents.');
  }

  const formData = new FormData();
  for (const file of files) {
    formData.append('documents', file, file.name);
  }
  if (options.documentType) {
    formData.append('documentType', options.documentType);
  }
  if (options.parcel) {
    formData.append('parcel', JSON.stringify(options.parcel));
  }

  const res = await fetchImpl(buildUrl('/api/due-diligence/extract', deps.apiBaseUrl), {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Document verification failed'));
  }

  return (await res.json()) as DueDiligenceExtractResponse;
}

/**
 * Runs multi-parcel portfolio due diligence on a project, persisting a
 * versioned `due_diligence` statutory dossier record.
 */
export async function runProjectDueDiligence(
  projectId: string,
  files: File[],
  options: {
    parcels?: DueDiligenceParcelContext[];
    documentType?: DueDiligenceDocumentType;
    persistDossier?: boolean;
    dossierId?: string | null;
    title?: string;
  } = {},
  deps: DueDiligenceClientDeps = {}
): Promise<DueDiligencePortfolioRunResponse> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token) {
    throw new Error('Sign in is required to run project due diligence.');
  }

  const formData = new FormData();
  for (const file of files) {
    formData.append('documents', file, file.name);
  }
  if (options.documentType) {
    formData.append('documentType', options.documentType);
  }
  if (options.parcels && options.parcels.length > 0) {
    formData.append('parcels', JSON.stringify(options.parcels));
  }
  if (options.persistDossier !== undefined) {
    formData.append('persistDossier', String(options.persistDossier));
  }
  if (options.dossierId) {
    formData.append('dossierId', options.dossierId);
  }
  if (options.title) {
    formData.append('title', options.title);
  }

  const res = await fetchImpl(
    buildUrl(`/api/projects/${encodeURIComponent(projectId)}/due-diligence/run`, deps.apiBaseUrl),
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    }
  );

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Project due-diligence run failed'));
  }

  return (await res.json()) as DueDiligencePortfolioRunResponse;
}
