/**
 * ============================================================
 * FILE: src/services/property/sectionalTitleApi.ts
 * PURPOSE:
 *   Authenticated browser-safe API client for CapeWise Sectional Title
 *   endpoints (/api/parcels/:parcelId/sectional-scheme,
 *   /api/schemes/:schemeId/units, and POST /api/schemes/ingest).
 *
 * RESPONSIBILITIES:
 *   - Attach Firebase Auth Bearer token to all sectional title requests
 *   - Resolve sectional scheme summaries by parent parcel identifier
 *   - Fetch Pro-gated scheme unit rosters and cleanly surface HTTP 402
 *     payment-required responses without throwing unhandled errors
 *   - Submit POPIA-scrubbed scheme schedules to POST /api/schemes/ingest
 *     and return structured validation error details
 *
 * ARCHITECTURE ROLE:
 *   Client HTTP transport consumed by MapPage.tsx and SchemeIngestModal.tsx.
 *   Never imports SectionalTitleStore so browser bundles stay decoupled from
 *   server storage.
 *
 * KEY ELEMENTS:
 *   - fetchParcelSectionalScheme()
 *   - fetchSchemeUnits()
 *   - ingestSectionalScheme()
 *   - CAPEWISE_SECTIONAL_SCHEME_INGESTED_EVENT
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/types/sectionalTitle
 *
 * DATA FLOW:
 *   Input:  parcelId, schemeId, or SectionalTitleIngestPayload
 *   Output: Live server JSON responses (or structured 402 / error objects)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation replacing synchronous client-side
 *     SectionalTitleStore reads in MapPage.tsx.
 * ============================================================
 */

import { auth } from '@/lib/firebase';
import { resolveApiUrl } from '@/utils/apiConfig';
import type {
  PqIntegrityStatus,
  SectionalSchemeDetailResponse,
  SectionalSchemeSummaryResponse,
  SectionalTitleIngestPayload,
} from '@/types/sectionalTitle';

export const CAPEWISE_SECTIONAL_SCHEME_INGESTED_EVENT = 'capewise:sectional-scheme-ingested';

async function getBearerHeaders(explicitToken?: string | null): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  let token = explicitToken ?? null;
  if (!token) {
    try {
      token = (await auth?.currentUser?.getIdToken()) ?? null;
    } catch {
      token = null;
    }
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function fetchParcelSectionalScheme(
  parcelId: string,
  options: { token?: string | null; signal?: AbortSignal } = {},
): Promise<SectionalSchemeSummaryResponse> {
  const cleanId = parcelId.trim();
  if (!cleanId) {
    return { hasSectionalScheme: false };
  }
  const headers = await getBearerHeaders(options.token);
  const url = resolveApiUrl(`/api/parcels/${encodeURIComponent(cleanId)}/sectional-scheme`);
  const res = await fetch(url, {
    method: 'GET',
    headers,
    signal: options.signal,
  });

  if (!res.ok) {
    if (res.status === 404 || res.status === 401 || res.status === 403) {
      return { hasSectionalScheme: false };
    }
    throw new Error(`Failed to resolve sectional scheme (HTTP ${res.status})`);
  }

  const data = (await res.json()) as SectionalSchemeSummaryResponse;
  return data && typeof data.hasSectionalScheme === 'boolean'
    ? data
    : { hasSectionalScheme: false };
}

export type FetchSchemeUnitsResult =
  | { status: 'ok'; data: SectionalSchemeDetailResponse }
  | {
      status: 'payment_required';
      totalSections?: number;
      schemeNumber?: string;
      message?: string;
    }
  | { status: 'not_found' }
  | { status: 'error'; message: string; httpStatus: number };

export async function fetchSchemeUnits(
  schemeId: string,
  options: {
    parentValuationZar?: number | null;
    zoning?: string;
    limit?: number;
    offset?: number;
    token?: string | null;
    signal?: AbortSignal;
  } = {},
): Promise<FetchSchemeUnitsResult> {
  const cleanId = schemeId.trim();
  if (!cleanId) {
    return { status: 'not_found' };
  }

  const params = new URLSearchParams();
  if (
    options.parentValuationZar != null &&
    Number.isFinite(options.parentValuationZar) &&
    options.parentValuationZar > 0
  ) {
    params.set('parentValuationZar', String(options.parentValuationZar));
  }
  if (options.zoning && options.zoning.trim()) {
    params.set('zoning', options.zoning.trim());
  }
  if (options.limit != null && options.limit > 0) {
    params.set('limit', String(options.limit));
  }
  if (options.offset != null && options.offset >= 0) {
    params.set('offset', String(options.offset));
  }

  const query = params.toString();
  const url = resolveApiUrl(
    `/api/schemes/${encodeURIComponent(cleanId)}/units${query ? `?${query}` : ''}`,
  );
  const headers = await getBearerHeaders(options.token);
  const res = await fetch(url, {
    method: 'GET',
    headers,
    signal: options.signal,
  });

  if (res.status === 402) {
    const body = (await res.json().catch(() => ({}))) as {
      totalSections?: number;
      schemeNumber?: string;
      message?: string;
    };
    return {
      status: 'payment_required',
      totalSections: body.totalSections,
      schemeNumber: body.schemeNumber,
      message: body.message,
    };
  }

  if (res.status === 404) {
    return { status: 'not_found' };
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return {
      status: 'error',
      message: body.error || `Failed to load scheme units (HTTP ${res.status})`,
      httpStatus: res.status,
    };
  }

  const data = (await res.json()) as SectionalSchemeDetailResponse;
  return { status: 'ok', data };
}

export interface IngestSchemeApiSuccess {
  ok: true;
  schemeId: string;
  schemeNumber: string;
  pqSum: number;
  pqIntegrityStatus: PqIntegrityStatus;
  sectionsCount: number;
  warnings?: string[];
}

export interface IngestSchemeApiError {
  ok: false;
  httpStatus: number;
  code: string;
  error: string;
  pqSum?: number;
}

export type IngestSchemeApiResult = IngestSchemeApiSuccess | IngestSchemeApiError;

export async function ingestSectionalScheme(
  payload: SectionalTitleIngestPayload,
  options: { token?: string | null; signal?: AbortSignal } = {},
): Promise<IngestSchemeApiResult> {
  const headers = await getBearerHeaders(options.token);
  headers['Content-Type'] = 'application/json';
  const url = resolveApiUrl('/api/schemes/ingest');

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: options.signal,
  });

  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    return {
      ok: false,
      httpStatus: res.status,
      code: String(body.code || 'INGESTION_ERROR'),
      error: String(body.error || `Sectional scheme upload failed (HTTP ${res.status})`),
      pqSum: typeof body.pqSum === 'number' ? body.pqSum : undefined,
    };
  }

  return {
    ok: true,
    schemeId: String(body.schemeId),
    schemeNumber: String(body.schemeNumber),
    pqSum: Number(body.pqSum),
    pqIntegrityStatus: body.pqIntegrityStatus as PqIntegrityStatus,
    sectionsCount: Number(body.sectionsCount),
    warnings: Array.isArray(body.warnings) ? (body.warnings as string[]) : undefined,
  };
}
