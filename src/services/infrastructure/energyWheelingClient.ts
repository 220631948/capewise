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
import {
  fetchBoundedJson,
  getDefaultFirebaseIdToken,
  mapParcelHttpOutcome,
} from '@/services/parcelClientAdapter';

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
  const getToken = deps.getToken ?? getDefaultFirebaseIdToken;
  const token = await getToken();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const fetched = await fetchBoundedJson<Record<string, unknown>>({
    url,
    method: 'GET',
    headers,
    fetchImpl: deps.fetchImpl,
    timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    signal: deps.signal,
  });

  if (!fetched.ok) {
    if (fetched.error instanceof Error && fetched.error.name === 'AbortError') {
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
  }

  return mapParcelHttpOutcome<EnergyWheelingFetchOutcome, Record<string, unknown>>(
    fetched.status,
    fetched.body,
    {
      accept2xx: true,
      onOk: (payload) =>
        payload?.data
          ? { kind: 'ok', result: payload.data as EnergyWheelingScreeningResult }
          : null,
      mapUnavailable: (status, payload) =>
        status === 502 || status === 504
          ? {
              kind: 'unavailable',
              result: (payload?.data as EnergyWheelingScreeningResult) ?? null,
              message:
                typeof payload?.message === 'string'
                  ? payload.message
                  : 'Municipal electricity supply-authority register is currently unavailable.',
            }
          : null,
      formatErrorMessage: (_status, payload) =>
        typeof payload?.message === 'string'
          ? payload.message
          : 'Energy wheeling screening could not be completed.',
    },
  );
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
  const getToken = deps.getToken ?? getDefaultFirebaseIdToken;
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
