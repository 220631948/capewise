/**
 * ============================================================
 * FILE: src/services/heritageSubmissionClient.ts
 * PURPOSE:
 *   Authenticated frontend API client for project-scoped HWC submission
 *   checklists and registered conservation-body consultation logs
 *   (`/api/projects/:projectId/heritage-submissions`).
 *
 * RESPONSIBILITIES:
 *   - Attach Firebase Auth Bearer token to all heritage submission requests.
 *   - List, load, create, and update versioned HWC NID and Section 34
 *     submission packages linked to the active project.
 *   - Surface honest error messages when unauthenticated or when backend
 *     persistence fails.
 *
 * ARCHITECTURE ROLE:
 *   Client service consumed by HwcSubmissionPanel.tsx and HeritagePage.tsx.
 * ============================================================
 */

import { getApiBaseUrl } from '@/utils/apiConfig';
import type {
  HwcSubmissionRecord,
  HwcSubmissionType,
  SaveHwcSubmissionInput,
} from '@/types/heritageSubmission';

export interface HeritageSubmissionClientDeps {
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
    // Ignore non-JSON error bodies
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function listHeritageSubmissions(
  projectId: string,
  filters: { erfNumber?: string; submissionType?: HwcSubmissionType } = {},
  deps: HeritageSubmissionClientDeps = {}
): Promise<HwcSubmissionRecord[]> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token) {
    throw new Error('Sign in required to load saved HWC submission packages.');
  }

  const params = new URLSearchParams();
  if (filters.erfNumber) params.set('erfNumber', filters.erfNumber);
  if (filters.submissionType) params.set('submissionType', filters.submissionType);
  const qs = params.toString() ? `?${params.toString()}` : '';

  const res = await fetchImpl(
    buildUrl(
      `/api/projects/${encodeURIComponent(projectId)}/heritage-submissions${qs}`,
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
    throw new Error(await parseErrorMessage(res, 'Failed to load HWC submission packages'));
  }

  const body = (await res.json()) as { submissions?: HwcSubmissionRecord[] };
  return Array.isArray(body.submissions) ? body.submissions : [];
}

export async function getHeritageSubmission(
  projectId: string,
  submissionId: string,
  deps: HeritageSubmissionClientDeps = {}
): Promise<HwcSubmissionRecord> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token) {
    throw new Error('Sign in required to load saved HWC submission package.');
  }

  const res = await fetchImpl(
    buildUrl(
      `/api/projects/${encodeURIComponent(projectId)}/heritage-submissions/${encodeURIComponent(submissionId)}`,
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
    throw new Error(await parseErrorMessage(res, 'Failed to load HWC submission package'));
  }

  const body = (await res.json()) as { submission?: HwcSubmissionRecord };
  if (!body.submission) {
    throw new Error('Server response missing heritage submission payload.');
  }
  return body.submission;
}

export async function saveHeritageSubmission(
  projectId: string,
  input: SaveHwcSubmissionInput,
  deps: HeritageSubmissionClientDeps = {}
): Promise<HwcSubmissionRecord> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token) {
    throw new Error('Sign in required to save HWC submission checklists to your project.');
  }

  const isUpdate = Boolean(input.submissionId);
  const path = isUpdate
    ? `/api/projects/${encodeURIComponent(projectId)}/heritage-submissions/${encodeURIComponent(input.submissionId!)}`
    : `/api/projects/${encodeURIComponent(projectId)}/heritage-submissions`;

  const res = await fetchImpl(buildUrl(path, deps.apiBaseUrl), {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Failed to save HWC submission package'));
  }

  const body = (await res.json()) as { submission?: HwcSubmissionRecord };
  if (!body.submission) {
    throw new Error('Server did not return the persisted HWC submission.');
  }
  return body.submission;
}
