/**
 * ============================================================
 * FILE: src/services/infrastructure/energyWheelingClient.ts
 * PURPOSE:
 *   Browser adapter for GET /api/infrastructure/wheeling/screen and
 *   POST /api/infrastructure/wheeling/dossier.
 *
 * RESPONSIBILITIES:
 *   - Attach Firebase ID Bearer token and forward AbortSignal cleanly
 *   - Map HTTP statuses onto explicit outcome variants (ok, unavailable,
 *     unauthorized, forbidden, offline, error)
 *   - Provide client-safe request builders for wheeling screening and sealed dossiers
 *
 * ARCHITECTURE ROLE:
 *   Thin client adapter consumed by EnergyWheelingWorkbenchPage and
 *   EnergyWheelingSummaryPanel.
 *
 * KEY ELEMENTS:
 *   - fetchEnergyWheelingScreen()
 *   - exportEnergyWheelingDossier()
 *   - buildEnergyWheelingScreenUrl()
 *
 * DEPENDENCIES:
 *   - @/types/energyWheeling
 *   - @/types/solarDispatch
 *   - @/utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: EPSG:4326 [lng, lat] coordinates, voltage tier, AMI flags, dossier params
 *   Output: Structured outcome variants with EnergyWheelingScreeningResult or PDF base64 + seal
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 * ============================================================
 */

import type {
  EnergyWheelingScreeningResult,
  WheelingSavingsResult,
} from '@/types/energyWheeling';
import type { LargeUserVoltageTier } from '@/types/solarDispatch';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';

export interface EnergyWheelingScreenParams {
  coordinates: [number, number];
  parcelSg26?: string | null;
  voltageTier?: LargeUserVoltageTier;
  amiMeterInstalled?: boolean;
  onLargeUserTouTariff?: boolean;
}

export type EnergyWheelingFetchOutcome =
  | { kind: 'ok'; result: EnergyWheelingScreeningResult }
  | { kind: 'unavailable'; result: EnergyWheelingScreeningResult }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; status: number | null; message: string };

export interface EnergyWheelingDossierExportParams {
  coordinates: [number, number];
  parcelLabel: string;
  suburb: string;
  erfNumber?: string | null;
  parcelSg26?: string | null;
  voltageTier: LargeUserVoltageTier;
  amiMeterInstalled: boolean;
  onLargeUserTouTariff: boolean;
  annualConsumptionKwh?: number;
  monthlyMaxDemandKva?: number;
  wheeledEnergySharePercent?: number;
  ippPpaRateZarPerKwh?: number;
  notes?: string | null;
}

export interface EnergyWheelingDossierApiResponse {
  dossierId: string;
  sha256Digest: string;
  shortCode: string;
  generatedAt: string;
  pdfBase64: string;
  screening: EnergyWheelingScreeningResult;
  savings: WheelingSavingsResult | null;
}

export interface EnergyWheelingClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const DEFAULT_TIMEOUT_MS = 15_000;

export function buildEnergyWheelingScreenUrl(
  params: EnergyWheelingScreenParams,
): string | null {
  const valid = extractValidLngLat(params.coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!valid) return null;
  const search = new URLSearchParams({
    lng: String(valid[0]),
    lat: String(valid[1]),
    voltageTier: params.voltageTier ?? 'MV',
    amiMeterInstalled: String(Boolean(params.amiMeterInstalled)),
    onLargeUserTouTariff: String(params.onLargeUserTouTariff ?? true),
  });
  if (params.parcelSg26) search.set('sg26', params.parcelSg26);
  return `/api/infrastructure/wheeling/screen?${search.toString()}`;
}

async function defaultGetToken(): Promise<string | null> {
  try {
    const { auth } = await import('@/lib/firebase');
    return (await auth.currentUser?.getIdToken()) ?? null;
  } catch {
    return null;
  }
}

export async function fetchEnergyWheelingScreen(
  params: EnergyWheelingScreenParams,
  deps: EnergyWheelingClientDeps = {},
): Promise<EnergyWheelingFetchOutcome> {
  const url = buildEnergyWheelingScreenUrl(params);
  if (!url) {
    return { kind: 'error', status: null, message: 'Valid Cape Town [lng, lat] coordinates are required.' };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  deps.signal?.addEventListener('abort', onExternalAbort, { once: true });

  let response: Response;
  try {
    response = await fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
  } catch {
    if (controller.signal.aborted && !deps.signal?.aborted) {
      return { kind: 'error', status: 504, message: 'Energy wheeling screen timed out. Please try again.' };
    }
    return { kind: 'offline' };
  } finally {
    clearTimeout(timer);
    deps.signal?.removeEventListener('abort', onExternalAbort);
  }

  let body: { data?: EnergyWheelingScreeningResult; message?: string } | null = null;
  try {
    body = (await response.json()) as { data?: EnergyWheelingScreeningResult; message?: string };
  } catch {
    body = null;
  }

  if (response.status === 200 && body?.data) {
    return { kind: 'ok', result: body.data };
  }
  if (
    (response.status === 502 || response.status === 504) &&
    body?.data?.supplyAuthority?.evidenceTier === 'UPSTREAM_UNAVAILABLE'
  ) {
    return { kind: 'unavailable', result: body.data };
  }
  if (response.status === 401) return { kind: 'unauthorized' };
  if (response.status === 403) return { kind: 'forbidden' };
  return {
    kind: 'error',
    status: response.status,
    message: body?.message ?? `Energy wheeling request failed (HTTP ${response.status}).`,
  };
}

export async function exportEnergyWheelingDossier(
  params: EnergyWheelingDossierExportParams,
  deps: EnergyWheelingClientDeps = {},
): Promise<
  | { kind: 'ok'; data: EnergyWheelingDossierApiResponse }
  | { kind: 'unauthorized' }
  | { kind: 'error'; message: string }
> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    const response = await fetchImpl('/api/infrastructure/wheeling/dossier', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
      signal: deps.signal,
    });
    if (response.status === 401) return { kind: 'unauthorized' };
    const body = (await response.json()) as Partial<EnergyWheelingDossierApiResponse> & {
      message?: string;
    };
    if (response.status === 200 && body.pdfBase64 && body.sha256Digest && body.shortCode) {
      return { kind: 'ok', data: body as EnergyWheelingDossierApiResponse };
    }
    return {
      kind: 'error',
      message: body?.message ?? `Dossier export failed (HTTP ${response.status}).`,
    };
  } catch {
    return { kind: 'error', message: 'Network error while generating sealed wheeling dossier.' };
  }
}
