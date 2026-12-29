/**
 * ============================================================
 * FILE: src/services/property/sectionalTitleClient.ts
 * PURPOSE:
 *   Typed browser client for CapeWise's authenticated Sectional Title
 *   Express endpoints:
 *     - GET  /api/parcels/:parcelId/sectional-scheme
 *     - GET  /api/schemes/:schemeId/units
 *     - POST /api/schemes/ingest
 *   Includes CSV-to-payload parsing for the admin scheme ingest modal.
 *
 * RESPONSIBILITIES:
 *   - Attach caller Firebase ID token (Authorization: Bearer <token>)
 *   - Discriminate HTTP 200/201, HTTP 402 (Pro entitlement required),
 *     HTTP 401/403, HTTP 404, and validation errors (INVALID_SCHEME_NUMBER_FORMAT,
 *     PQ_SUM_INTEGRITY_VIOLATION, TENANT_MISMATCH)
 *   - Remain strictly browser-safe with zero imports of SectionalTitleStore
 *
 * ARCHITECTURE ROLE:
 *   Client transport layer consumed by MapPage.tsx and
 *   SectionalSchemeIngestModal.tsx.
 *
 * KEY ELEMENTS:
 *   - fetchParcelSectionalScheme()
 *   - fetchSchemeUnits()
 *   - ingestSectionalScheme()
 *   - parseSectionalCsvToPayload()
 *
 * DEPENDENCIES:
 *   - @/types/sectionalTitle
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/lib/firebase (lazy dynamic import for auth.currentUser.getIdToken)
 *
 * DATA FLOW:
 *   Input: parcelId, schemeId, or SectionalTitleIngestPayload
 *   Output: Discriminated outcome objects with typed payloads or error codes
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace client-side SectionalTitleStore lookups
 *     and wire live authenticated Express endpoints.
 * ============================================================
 */

import { resolveApiUrl } from '@/utils/apiConfig';
import type {
  EuaStatutoryOrigin,
  EuaType,
  SchemeStatus,
  SectionUseType,
  SectionalSchemeDetailResponse,
  SectionalSchemeIngestResponse,
  SectionalSchemeSummaryResponse,
  SectionalTitleIngestPayload,
} from '@/types/sectionalTitle';

export interface SectionalTitleClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
}

export type SectionalSchemeLookupResult =
  | { kind: 'ok'; data: SectionalSchemeSummaryResponse }
  | { kind: 'unauthorized'; status: number; code: string; message: string }
  | { kind: 'error'; status: number | null; code: string; message: string; aborted?: boolean };

export type SectionalSchemeUnitsResult =
  | { kind: 'ok'; data: SectionalSchemeDetailResponse }
  | {
      kind: 'entitlement_required';
      code: 'ENTITLEMENT_REQUIRED';
      feature: string;
      totalSections: number | null;
      schemeNumber: string | null;
      message: string;
    }
  | { kind: 'unauthorized'; status: number; code: string; message: string }
  | { kind: 'not_found'; code: string; message: string }
  | { kind: 'error'; status: number | null; code: string; message: string; aborted?: boolean };

export type SectionalSchemeIngestResult =
  | { kind: 'ok'; status: number; data: SectionalSchemeIngestResponse }
  | {
      kind: 'error';
      status: number | null;
      code: string;
      message: string;
      pqSum?: number;
      aborted?: boolean;
    };

async function defaultGetToken(): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
}

async function readJsonSafe(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await response.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
}

/**
 * Resolves whether a parent cadastral parcel belongs to a registered sectional scheme.
 * Calls GET /api/parcels/:parcelId/sectional-scheme.
 */
export async function fetchParcelSectionalScheme(
  parcelId: string,
  options: {
    signal?: AbortSignal;
    deps?: SectionalTitleClientDeps;
  } = {},
): Promise<SectionalSchemeLookupResult> {
  const cleanParcelId = parcelId.trim();
  if (!cleanParcelId) {
    return { kind: 'ok', data: { hasSectionalScheme: false } };
  }

  const getToken = options.deps?.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token || !token.trim()) {
    return {
      kind: 'unauthorized',
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Sign in to load sectional title scheme metadata.',
    };
  }

  const fetchImpl = options.deps?.fetchImpl ?? fetch;
  const url = resolveApiUrl(
    `/api/parcels/${encodeURIComponent(cleanParcelId)}/sectional-scheme`,
  );

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      signal: options.signal,
    });
  } catch (err) {
    const aborted = isAbortError(err);
    return {
      kind: 'error',
      status: null,
      code: aborted ? 'REQUEST_ABORTED' : 'NETWORK_ERROR',
      message: aborted
        ? 'Sectional scheme lookup was cancelled.'
        : 'Unable to reach sectional scheme service.',
      aborted,
    };
  }

  const body = await readJsonSafe(response);

  if (response.status === 401 || response.status === 403) {
    return {
      kind: 'unauthorized',
      status: response.status,
      code: typeof body?.code === 'string' ? body.code : 'UNAUTHORIZED',
      message:
        typeof body?.error === 'string'
          ? body.error
          : 'Authentication required to view sectional scheme metadata.',
    };
  }

  if (!response.ok || !body) {
    return {
      kind: 'error',
      status: response.status,
      code: typeof body?.code === 'string' ? body.code : 'SCHEME_LOOKUP_FAILED',
      message:
        typeof body?.error === 'string'
          ? body.error
          : `Sectional scheme lookup failed (HTTP ${response.status}).`,
    };
  }

  return {
    kind: 'ok',
    data: body as unknown as SectionalSchemeSummaryResponse,
  };
}

/**
 * Fetches the unit roster, server-computed PQ integrity, rates provenance,
 * and STSMA EUA disclaimer for a registered sectional scheme.
 * Calls GET /api/schemes/:schemeId/units.
 */
export async function fetchSchemeUnits(
  schemeId: string,
  options: {
    parentValuationZar?: number | null;
    zoning?: string;
    limit?: number;
    offset?: number;
    signal?: AbortSignal;
    deps?: SectionalTitleClientDeps;
  } = {},
): Promise<SectionalSchemeUnitsResult> {
  const cleanSchemeId = schemeId.trim();
  if (!cleanSchemeId) {
    return {
      kind: 'not_found',
      code: 'SCHEME_NOT_FOUND',
      message: 'Scheme identifier is required.',
    };
  }

  const getToken = options.deps?.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token || !token.trim()) {
    return {
      kind: 'unauthorized',
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Sign in to load sectional unit rosters.',
    };
  }

  const params = new URLSearchParams();
  if (
    typeof options.parentValuationZar === 'number' &&
    Number.isFinite(options.parentValuationZar) &&
    options.parentValuationZar > 0
  ) {
    params.set('parentValuationZar', String(options.parentValuationZar));
  }
  if (options.zoning && options.zoning.trim()) {
    params.set('zoning', options.zoning.trim());
  }
  if (typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0) {
    params.set('limit', String(Math.floor(options.limit)));
  }
  if (typeof options.offset === 'number' && Number.isFinite(options.offset) && options.offset >= 0) {
    params.set('offset', String(Math.floor(options.offset)));
  }

  const qs = params.toString();
  const path = `/api/schemes/${encodeURIComponent(cleanSchemeId)}/units${qs ? `?${qs}` : ''}`;
  const url = resolveApiUrl(path);
  const fetchImpl = options.deps?.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      signal: options.signal,
    });
  } catch (err) {
    const aborted = isAbortError(err);
    return {
      kind: 'error',
      status: null,
      code: aborted ? 'REQUEST_ABORTED' : 'NETWORK_ERROR',
      message: aborted
        ? 'Sectional unit roster request was cancelled.'
        : 'Unable to reach sectional units service.',
      aborted,
    };
  }

  const body = await readJsonSafe(response);

  if (response.status === 402) {
    return {
      kind: 'entitlement_required',
      code: 'ENTITLEMENT_REQUIRED',
      feature:
        typeof body?.feature === 'string' ? body.feature : 'sectional_title_intelligence',
      totalSections:
        typeof body?.totalSections === 'number' && Number.isFinite(body.totalSections)
          ? body.totalSections
          : null,
      schemeNumber: typeof body?.schemeNumber === 'string' ? body.schemeNumber : null,
      message:
        typeof body?.message === 'string'
          ? body.message
          : 'Unit roster and participation quota analysis require a Pro or Team subscription.',
    };
  }

  if (response.status === 401 || response.status === 403) {
    return {
      kind: 'unauthorized',
      status: response.status,
      code: typeof body?.code === 'string' ? body.code : 'UNAUTHORIZED',
      message:
        typeof body?.error === 'string'
          ? body.error
          : 'Authentication required to view sectional unit rosters.',
    };
  }

  if (response.status === 404) {
    return {
      kind: 'not_found',
      code: typeof body?.code === 'string' ? body.code : 'SCHEME_NOT_FOUND',
      message:
        typeof body?.error === 'string' ? body.error : 'Sectional scheme not found.',
    };
  }

  if (!response.ok || !body) {
    return {
      kind: 'error',
      status: response.status,
      code: typeof body?.code === 'string' ? body.code : 'UNITS_FETCH_FAILED',
      message:
        typeof body?.error === 'string'
          ? body.error
          : `Failed to load sectional unit roster (HTTP ${response.status}).`,
    };
  }

  return {
    kind: 'ok',
    data: body as unknown as SectionalSchemeDetailResponse,
  };
}

/**
 * Ingests a sectional scheme schedule payload (tenant_admin and super_admin only).
 * Calls POST /api/schemes/ingest.
 */
export async function ingestSectionalScheme(
  payload: SectionalTitleIngestPayload,
  options: {
    signal?: AbortSignal;
    deps?: SectionalTitleClientDeps;
  } = {},
): Promise<SectionalSchemeIngestResult> {
  const getToken = options.deps?.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token || !token.trim()) {
    return {
      kind: 'error',
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Sign in with a tenant administrator account to ingest sectional schemes.',
    };
  }

  const fetchImpl = options.deps?.fetchImpl ?? fetch;
  const url = resolveApiUrl('/api/schemes/ingest');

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
      signal: options.signal,
    });
  } catch (err) {
    const aborted = isAbortError(err);
    return {
      kind: 'error',
      status: null,
      code: aborted ? 'REQUEST_ABORTED' : 'NETWORK_ERROR',
      message: aborted
        ? 'Scheme ingestion request was cancelled.'
        : 'Unable to reach scheme ingestion endpoint.',
      aborted,
    };
  }

  const body = await readJsonSafe(response);

  if (response.ok && body && body.success === true) {
    return {
      kind: 'ok',
      status: response.status,
      data: body as unknown as SectionalSchemeIngestResponse,
    };
  }

  const code = typeof body?.code === 'string' ? body.code : 'INGESTION_ERROR';
  const rawMessage =
    typeof body?.error === 'string'
      ? body.error
      : typeof body?.message === 'string'
        ? body.message
        : `Scheme ingestion failed (HTTP ${response.status}).`;

  return {
    kind: 'error',
    status: response.status,
    code,
    message: rawMessage,
    pqSum:
      typeof body?.pqSum === 'number' && Number.isFinite(body.pqSum) ? body.pqSum : undefined,
  };
}

const VALID_USE_TYPES = new Set<SectionUseType>([
  'residential',
  'commercial',
  'retail',
  'industrial',
  'mixed',
]);

const VALID_EUA_TYPES = new Set<EuaType>([
  'parking',
  'storeroom',
  'garden',
  'balcony',
  'terrace',
  'yard',
]);

function normalizeUseType(raw: string | undefined): SectionUseType {
  const lowered = (raw ?? '').trim().toLowerCase() as SectionUseType;
  return VALID_USE_TYPES.has(lowered) ? lowered : 'residential';
}

function normalizeEuaType(raw: string | undefined): EuaType {
  const lowered = (raw ?? '').trim().toLowerCase() as EuaType;
  return VALID_EUA_TYPES.has(lowered) ? lowered : 'parking';
}

function normalizeStatutoryOrigin(raw: string | undefined): EuaStatutoryOrigin | undefined {
  const upper = (raw ?? '').trim().toUpperCase();
  if (upper === 'BODY_CORPORATE_RULE_UNRECORDED') return 'BODY_CORPORATE_RULE_UNRECORDED';
  if (upper === 'NOTARIAL_DEED_OF_CESSION') return 'NOTARIAL_DEED_OF_CESSION';
  return undefined;
}

/**
 * Parses a simple CSV unit schedule into a SectionalTitleIngestPayload.
 * Expected header columns (case-insensitive):
 *   sectionNumber,doorNumber,floorAreaM2,participationQuota,floorLevel,useType,valuationZar,euaIdentifier,euaType,euaFloorAreaM2,euaStatutoryOrigin
 */
export function parseSectionalCsvToPayload(
  csvText: string,
  meta: {
    schemeNumber: string;
    name: string;
    parentErfId: string;
    tenantId: string;
    registrationDate: string;
    status?: SchemeStatus;
    provenance?: 'DEMO_FIXTURE_CADASTRE' | 'DEEDS_OFFICE_OFFICIAL';
    idempotencyKey?: string;
  },
): SectionalTitleIngestPayload {
  const lines = csvText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length < 2) {
    throw new Error('CSV must include a header row and at least one section row.');
  }

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const colIndex = (candidates: string[]): number =>
    headers.findIndex((h) => candidates.includes(h));

  const idxSection = colIndex(['sectionnumber', 'section_number', 'section']);
  const idxDoor = colIndex(['doornumber', 'door_number', 'door']);
  const idxArea = colIndex(['flooraream2', 'floor_area_m2', 'area', 'sqm']);
  const idxPq = colIndex(['participationquota', 'participation_quota', 'pq']);
  const idxFloor = colIndex(['floorlevel', 'floor_level', 'floor']);
  const idxUse = colIndex(['usetype', 'use_type', 'use']);
  const idxValuation = colIndex(['valuationzar', 'valuation_zar', 'valuation']);
  const idxEuaId = colIndex(['euaidentifier', 'eua_identifier', 'eua']);
  const idxEuaType = colIndex(['euatype', 'eua_type']);
  const idxEuaArea = colIndex(['euaflooraream2', 'eua_floor_area_m2']);
  const idxEuaOrigin = colIndex(['euastatutoryorigin', 'eua_statutory_origin', 'statutoryorigin', 'statutory_origin']);

  if (idxSection === -1 || idxArea === -1 || idxPq === -1) {
    throw new Error(
      'CSV header must include sectionNumber, floorAreaM2, and participationQuota columns.',
    );
  }

  const sections: SectionalTitleIngestPayload['dataPayload']['sections'] = [];
  let totalFloorAreaSqm = 0;

  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split(',').map((c) => c.trim());
    const sectionNumber = Number(cells[idxSection]);
    const floorAreaM2 = Number(cells[idxArea]);
    const participationQuota = Number(cells[idxPq]);

    if (!Number.isFinite(sectionNumber) || sectionNumber < 1) {
      throw new Error(`Invalid sectionNumber on CSV row ${i + 1}.`);
    }
    if (!Number.isFinite(floorAreaM2) || floorAreaM2 <= 0) {
      throw new Error(`Invalid floorAreaM2 on CSV row ${i + 1}.`);
    }
    if (!Number.isFinite(participationQuota) || participationQuota < 0) {
      throw new Error(`Invalid participationQuota on CSV row ${i + 1}.`);
    }

    totalFloorAreaSqm += floorAreaM2;

    const euaId = idxEuaId >= 0 ? cells[idxEuaId] : '';
    const exclusiveUseAreas =
      euaId && euaId.length > 0
        ? [
            {
              euaType: normalizeEuaType(idxEuaType >= 0 ? cells[idxEuaType] : undefined),
              euaIdentifier: euaId,
              floorAreaM2:
                idxEuaArea >= 0 && cells[idxEuaArea] && Number.isFinite(Number(cells[idxEuaArea]))
                  ? Number(cells[idxEuaArea])
                  : undefined,
              statutoryOrigin: normalizeStatutoryOrigin(
                idxEuaOrigin >= 0 ? cells[idxEuaOrigin] : undefined,
              ),
            },
          ]
        : [];

    const rawVal = idxValuation >= 0 ? Number(cells[idxValuation]) : NaN;

    sections.push({
      sectionNumber: Math.floor(sectionNumber),
      doorNumber: idxDoor >= 0 && cells[idxDoor] ? cells[idxDoor] : undefined,
      floorAreaM2,
      participationQuota,
      floorLevel: idxFloor >= 0 && cells[idxFloor] ? cells[idxFloor] : undefined,
      useType: normalizeUseType(idxUse >= 0 ? cells[idxUse] : undefined),
      valuationZar: Number.isFinite(rawVal) && rawVal > 0 ? rawVal : undefined,
      exclusiveUseAreas,
    });
  }

  const trimmedSchemeNumber = meta.schemeNumber.trim();
  const trimmedParentErf = meta.parentErfId.trim();
  const idempotencyKey =
    meta.idempotencyKey?.trim() ||
    `ingest-${trimmedParentErf}-${trimmedSchemeNumber.replace(/\s+/g, '-')}-${Date.now()}`;

  return {
    schemeNumber: trimmedSchemeNumber,
    parentErfId: trimmedParentErf,
    tenantId: meta.tenantId.trim(),
    idempotencyKey,
    provenance: meta.provenance ?? 'DEEDS_OFFICE_OFFICIAL',
    dataPayload: {
      scheme: {
        schemeNumber: trimmedSchemeNumber,
        name: meta.name.trim() || trimmedSchemeNumber,
        parentErfId: trimmedParentErf,
        totalSections: sections.length,
        totalFloorAreaSqm: Number(totalFloorAreaSqm.toFixed(2)),
        registrationDate: meta.registrationDate.trim() || new Date().toISOString().slice(0, 10),
        status: meta.status ?? 'REGISTERED',
      },
      sections,
    },
  };
}
