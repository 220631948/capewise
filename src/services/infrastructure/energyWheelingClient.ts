/**
 * ============================================================
 * FILE: src/services/infrastructure/energyWheelingClient.ts
 * PURPOSE:
 *   Browser adapter for GET /api/infrastructure/energy-wheeling and
 *   POST /api/infrastructure/energy-wheeling/dossier.
 *
 * RESPONSIBILITIES:
 *   - Attach Firebase ID Bearer token and forward AbortSignal cleanly.
 *   - Map HTTP status codes onto explicit outcome variants for 10 UI states.
 *   - Decode sealed PDF base64 responses for client download.
 *
 * ARCHITECTURE ROLE:
 *   Thin client adapter consumed by EnergyWheelingPage and EnergyWheelingSummaryPanel.
 *
 * KEY ELEMENTS:
 *   - fetchEnergyWheelingScreening()
 *   - exportWheelingQualificationDossier()
 *   - EnergyWheelingFetchOutcome
 *
 * DEPENDENCIES:
 *   - @/types/energyWheeling, @/types/solarDispatch
 *   - @/utils/coordinateGuards, @/utils/apiConfig
 *
 * DATA FLOW:
 *   Input: EPSG:4326 [lng, lat] and optional tariff/PPA parameters
 *   Output: Typed screening outcome or sealed PDF export payload
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added pre-fetch token guard returning unauthorized before
 *     calling fetchImpl when the resolved auth token is null or empty.
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 * ============================================================
 */

import type {
  EnergyWheelingScreeningResult,
  WheelingTariffCalculationResult,
} from '@/types/energyWheeling';
import type { LargeUserVoltageLevel } from '@/types/solarDispatch';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';
import { resolveApiUrl } from '@/utils/apiConfig';

export type EnergyWheelingFetchOutcome =
  | { kind: 'ok'; result: EnergyWheelingScreeningResult }
  | { kind: 'unavailable'; result: EnergyWheelingScreeningResult | null; message: string }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export interface EnergyWheelingClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface WheelingDossierExportRequest {
  erfNumber: string;
  suburb: string;
  parcelSg26?: string | null;
  coordinates: [number, number];
  voltageLevel?: LargeUserVoltageLevel;
  annualConsumptionKwh?: number;
  notifiedMaxDemandKva?: number;
  ppaRateZarPerKwhExVat?: number;
  wheeledSharePercent?: number;
  hasAmiMeter?: boolean | null;
  notes?: string;
}

export interface WheelingDossierExportResponse {
  dossierId: string;
  sha256Digest: string | null;
  shortCode: string | null;
  createdAt: string;
  filename: string;
  pdfBase64: string;
  screening: EnergyWheelingScreeningResult;
  economics: WheelingTariffCalculationResult | null;
}

const DEFAULT_TIMEOUT_MS = 18_000;

async function defaultGetToken(): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
}

export async function fetchEnergyWheelingScreening(
  params: {
    coordinates: [number, number] | null;
    parcelSg26?: string | null;
    notifiedMaxDemandKva?: number | null;
    hasAmiMeter?: boolean | null;
  },
  deps: EnergyWheelingClientDeps = {},
): Promise<EnergyWheelingFetchOutcome> {
  const validCoords = extractValidLngLat(params.coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!validCoords) {
    return {
      kind: 'error',
      status: 400,
      message: 'Valid Cape Town coordinates are required for wheeling screening.',
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { kind: 'offline' };
  }

  const query = new URLSearchParams({
    lng: String(validCoords[0]),
    lat: String(validCoords[1]),
  });
  if (params.parcelSg26) query.set('sg26', params.parcelSg26);
  if (typeof params.notifiedMaxDemandKva === 'number' && Number.isFinite(params.notifiedMaxDemandKva)) {
    query.set('notifiedMaxDemandKva', String(params.notifiedMaxDemandKva));
  }
  if (typeof params.hasAmiMeter === 'boolean') {
    query.set('hasAmiMeter', String(params.hasAmiMeter));
  }

  const url = resolveApiUrl(`/api/infrastructure/energy-wheeling?${query.toString()}`);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  if (!token || !token.trim()) {
    return { kind: 'unauthorized' };
  }
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  deps.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const res = await fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
    const status = res.status;

    let payload: Record<string, unknown> | null = null;
    try {
      payload = (await res.json()) as Record<string, unknown>;
    } catch {
      payload = null;
    }

    if (status === 401) return { kind: 'unauthorized' };
    if (status === 403) return { kind: 'forbidden' };
    if (status === 502 || status === 504) {
      return {
        kind: 'unavailable',
        result: (payload?.data as EnergyWheelingScreeningResult) ?? null,
        message:
          typeof payload?.message === 'string'
            ? payload.message
            : 'Municipal electricity supply-authority register is currently unavailable.',
      };
    }
    if (status >= 200 && status < 300 && payload?.data) {
      return { kind: 'ok', result: payload.data as EnergyWheelingScreeningResult };
    }
    return {
      kind: 'error',
      status,
      message:
        typeof payload?.message === 'string'
          ? payload.message
          : 'Energy wheeling screening could not be completed.',
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        kind: 'error',
        status: null,
        message: 'Energy wheeling request timed out. Please retry.',
      };
    }
    return {
      kind: 'error',
      status: null,
      message: 'Network error while checking municipal energy wheeling eligibility.',
    };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function exportWheelingQualificationDossier(
  request: WheelingDossierExportRequest,
  deps: EnergyWheelingClientDeps = {},
): Promise<WheelingDossierExportResponse> {
  const validCoords = extractValidLngLat(request.coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!validCoords) {
    throw new Error('Valid Cape Town coordinates are required to export a qualification dossier.');
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const url = resolveApiUrl('/api/infrastructure/energy-wheeling/dossier');
  const res = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...request, coordinates: validCoords }),
    signal: deps.signal,
  });

  const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !payload?.pdfBase64) {
    const message =
      typeof payload?.message === 'string'
        ? payload.message
        : `Failed to export sealed wheeling dossier (HTTP ${res.status}).`;
    throw new Error(message);
  }

  return payload as unknown as WheelingDossierExportResponse;
}
