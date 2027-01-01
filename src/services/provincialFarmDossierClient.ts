/**
 * ============================================================
 * FILE: src/services/provincialFarmDossierClient.ts
 * PURPOSE:
 *   Browser-safe client helper that fetches live Sentinel-2 NDVI and NASA FIRMS
 *   wildfire snapshots from existing server EO endpoints (degrading gracefully
 *   to null when unavailable) and requests a cryptographically sealed Western
 *   Cape provincial farm dossier from POST /api/planning/dossier/generate.
 *
 * RESPONSIBILITIES:
 *   - Query GET /api/raster/stac/ndvi for the farm bounding box (180-day window)
 *   - Query POST /api/environmental/risk for NASA FIRMS wildfire telemetry
 *   - Degrade gracefully to null EO snapshots when either upstream EO route fails
 *   - POST farm properties + EO snapshots to POST /api/planning/dossier/generate
 *   - Decode server-returned base64 PDF into Uint8Array and surface structured
 *     HTTP 401 / HTTP 402 errors for UI toast handling
 *
 * ARCHITECTURE ROLE:
 *   Client-side export adapter consumed by ParcelDetailPage.tsx. Kept free of
 *   Node built-in imports so Vite client bundles stay clean.
 *
 * KEY ELEMENTS:
 *   - ProvincialFarmExportError
 *   - fetchProvincialFarmEoSnapshots
 *   - exportProvincialFarmDossierFromServer
 *
 * DEPENDENCIES:
 *   - @/utils/apiConfig (getApiBaseUrl)
 *   - @/services/provincialFarmService (computeFeatureBboxLngLat)
 *   - @/types/earthObservation (NormalizedStacScene)
 *   - @/types/environmentalRisk (EnvironmentalRiskResult)
 *   - @/services/dossierPdfService (ProvincialFarmNdviSnapshot, ProvincialFarmWildfireSnapshot)
 * ============================================================
 */

import type { Geometry } from 'geojson';
import { getApiBaseUrl } from '@/utils/apiConfig';
import {
  computeFeatureBboxLngLat,
  type Wgs84Bbox,
} from '@/services/provincialFarmService';
import type { NormalizedStacScene } from '@/types/earthObservation';
import type { EnvironmentalRiskResult } from '@/types/environmentalRisk';
import type {
  ProvincialFarmNdviSnapshot,
  ProvincialFarmWildfireSnapshot,
} from '@/services/dossierPdfService';

export interface ProvincialFarmDossierClientDeps {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  apiBaseUrl?: string;
  now?: () => Date;
}

export interface ProvincialFarmEoFetchParams {
  parcelSg26: string;
  coordinates: [number, number];
  geometry?: Geometry | null;
  bbox?: Wgs84Bbox | null;
}

export interface ProvincialFarmEoSnapshots {
  ndvi: ProvincialFarmNdviSnapshot | null;
  wildfire: ProvincialFarmWildfireSnapshot | null;
}

export interface ProvincialFarmServerExportParams {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  coordinates: [number, number];
  zoningCode: string;
  extentM2: number | null;
  valuationZar: number | null;
  properties: Record<string, unknown>;
  geometry?: Geometry | null;
  bbox?: Wgs84Bbox | null;
  prefetchedEo?: ProvincialFarmEoSnapshots | null;
}

export interface ProvincialFarmServerExportResult {
  pdfBytes: Uint8Array;
  filename: string;
  shortCode: string | null;
  sha256Digest: string | null;
  dossierId: string | null;
  ndvi: ProvincialFarmNdviSnapshot | null;
  wildfire: ProvincialFarmWildfireSnapshot | null;
}

export class ProvincialFarmExportError extends Error {
  public readonly status: number;
  public readonly code: string | null;
  public readonly upgradeUrl: string | null;

  public constructor(
    message: string,
    options: { status: number; code?: string | null; upgradeUrl?: string | null }
  ) {
    super(message);
    this.name = 'ProvincialFarmExportError';
    this.status = options.status;
    this.code = options.code ?? null;
    this.upgradeUrl = options.upgradeUrl ?? null;
  }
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

function decodeBase64ToUint8Array(base64: string): Uint8Array {
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

function isValidBbox(bbox: unknown): bbox is Wgs84Bbox {
  return (
    Array.isArray(bbox) &&
    bbox.length === 4 &&
    bbox.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    bbox[0] < bbox[2] &&
    bbox[1] < bbox[3]
  );
}

/**
 * Concurrently fetches Sentinel-2 NDVI and NASA FIRMS wildfire snapshots from
 * existing server EO routes. Never throws; returns null for any unavailable feed.
 */
export async function fetchProvincialFarmEoSnapshots(
  params: ProvincialFarmEoFetchParams,
  deps: ProvincialFarmDossierClientDeps = {},
  prefetchedToken?: string | null
): Promise<ProvincialFarmEoSnapshots> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? (() => new Date());
  const resolvedBbox = isValidBbox(params.bbox)
    ? params.bbox
    : computeFeatureBboxLngLat(params.geometry ?? null, params.coordinates);

  const ndviPromise = (async (): Promise<ProvincialFarmNdviSnapshot | null> => {
    if (!resolvedBbox) return null;
    try {
      const endDate = now();
      const startDate = new Date(endDate.getTime() - 180 * 24 * 60 * 60 * 1000);
      const dateParam = `${startDate.toISOString().slice(0, 10)}/${endDate.toISOString().slice(0, 10)}`;
      const bboxParam = resolvedBbox.map((n) => n.toFixed(6)).join(',');
      const url = buildUrl(
        `/api/raster/stac/ndvi?bbox=${encodeURIComponent(bboxParam)}&date=${encodeURIComponent(dateParam)}&maxCloudCover=30`,
        deps.apiBaseUrl
      );
      const res = await fetchImpl(url, { method: 'GET' });
      if (!res.ok) return null;
      const payload = (await res.json()) as { scenes?: NormalizedStacScene[] } | null;
      const scenes = Array.isArray(payload?.scenes) ? payload.scenes : [];
      if (scenes.length === 0) return null;

      const latest = scenes[0];
      const previous = scenes[1] ?? null;
      return {
        sceneId: latest.id ?? null,
        acquisitionDate: latest.acquisitionDate ?? null,
        cloudCoverPercent:
          typeof latest.cloudCoverPercent === 'number' && Number.isFinite(latest.cloudCoverPercent)
            ? latest.cloudCoverPercent
            : null,
        ndviScore: null,
        sceneCount: scenes.length,
        previousAcquisitionDate: previous?.acquisitionDate ?? null,
        retrievedAt: latest.provenance?.retrievedAt ?? endDate.toISOString(),
      };
    } catch {
      return null;
    }
  })();

  const wildfirePromise = (async (): Promise<ProvincialFarmWildfireSnapshot | null> => {
    if (!params.parcelSg26) return null;
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (prefetchedToken) {
        headers.Authorization = `Bearer ${prefetchedToken}`;
      }
      const res = await fetchImpl(buildUrl('/api/environmental/risk', deps.apiBaseUrl), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          parcelSg26: params.parcelSg26,
          coordinates: params.coordinates,
        }),
      });
      if (!res.ok) return null;
      const rawBody = (await res.json()) as
        | { data?: EnvironmentalRiskResult | null }
        | EnvironmentalRiskResult
        | null;
      const data =
        rawBody && typeof rawBody === 'object' && 'data' in rawBody
          ? rawBody.data
          : (rawBody as EnvironmentalRiskResult | null);
      if (!data || typeof data !== 'object' || data.dataAvailability === 'unavailable') {
        return null;
      }
      return {
        riskTier: data.riskTier ?? null,
        activeFiresWithin10km:
          typeof data.activeFiresWithin10km === 'number' ? data.activeFiresWithin10km : null,
        historicalFiresWithin5km:
          typeof data.historicalFiresWithin5km === 'number' ? data.historicalFiresWithin5km : null,
        nearestFireDistanceMeters:
          typeof data.nearestFireDistanceMeters === 'number'
            ? data.nearestFireDistanceMeters
            : null,
        wuiDistanceMeters:
          typeof data.wuiDistanceMeters === 'number' ? data.wuiDistanceMeters : null,
        queriedAt: data.provenance?.queriedAt ?? null,
      };
    } catch {
      return null;
    }
  })();

  const [ndvi, wildfire] = await Promise.all([ndviPromise, wildfirePromise]);
  return { ndvi, wildfire };
}

/**
 * Fetches client EO snapshots (gracefully degrading to null) and requests a
 * cryptographically sealed provincial farm PDF from POST /api/planning/dossier/generate.
 */
export async function exportProvincialFarmDossierFromServer(
  params: ProvincialFarmServerExportParams,
  deps: ProvincialFarmDossierClientDeps = {}
): Promise<ProvincialFarmServerExportResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getToken = deps.getToken ?? defaultGetToken;
  const token = await getToken();

  const parcelSg26 = String(
    params.properties.PRCL_KEY ?? params.properties.prclKey ?? params.parcelId
  ).trim();

  const { ndvi, wildfire } = params.prefetchedEo
    ? params.prefetchedEo
    : await fetchProvincialFarmEoSnapshots(
        {
          parcelSg26,
          coordinates: params.coordinates,
          geometry: params.geometry ?? null,
          bbox: params.bbox ?? null,
        },
        deps,
        token
      );

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const requestBody: Record<string, unknown> = {
    jurisdictionMode: 'provincial_farm',
    isProvincialFarm: true,
    parcelId: params.parcelId,
    erfNumber: params.erfNumber,
    suburb: params.suburb,
    coordinates: params.coordinates,
    zoningCode: params.zoningCode,
    properties: params.properties,
    ndvi,
    wildfire,
  };
  if (typeof params.extentM2 === 'number' && Number.isFinite(params.extentM2)) {
    requestBody.extentM2 = params.extentM2;
  }
  if (typeof params.valuationZar === 'number' && Number.isFinite(params.valuationZar)) {
    requestBody.valuationZar = params.valuationZar;
  }
  if (params.properties.PRCL_KEY) requestBody.PRCL_KEY = params.properties.PRCL_KEY;
  if (params.properties.FARM_NAME) requestBody.FARM_NAME = params.properties.FARM_NAME;
  if (params.properties.PORTION_NO) requestBody.PORTION_NO = params.properties.PORTION_NO;
  if (params.properties.RD_name) requestBody.RD_name = params.properties.RD_name;
  if (params.properties.DISTRICT) requestBody.DISTRICT = params.properties.DISTRICT;
  if (params.properties.MUNICNAME) requestBody.MUNICNAME = params.properties.MUNICNAME;
  if (params.properties.CSG_link) requestBody.CSG_link = params.properties.CSG_link;
  if (params.properties.AREA_M2 !== undefined && params.properties.AREA_M2 !== null) {
    requestBody.AREA_M2 = params.properties.AREA_M2;
  }

  const response = await fetchImpl(
    buildUrl('/api/planning/dossier/generate', deps.apiBaseUrl),
    {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
    }
  );

  if (!response.ok) {
    let errorMessage = `Unable to generate provincial farm dossier (HTTP ${response.status}).`;
    let errorCode: string | null = null;
    let upgradeUrl: string | null = null;
    try {
      const errBody = (await response.json()) as {
        error?: string;
        message?: string;
        code?: string;
        upgradeUrl?: string;
      };
      if (typeof errBody?.error === 'string' && errBody.error.trim()) {
        errorMessage = errBody.error.trim();
      } else if (typeof errBody?.message === 'string' && errBody.message.trim()) {
        errorMessage = errBody.message.trim();
      }
      if (typeof errBody?.code === 'string') {
        errorCode = errBody.code;
      }
      if (typeof errBody?.upgradeUrl === 'string') {
        upgradeUrl = errBody.upgradeUrl;
      }
    } catch {
      // Preserve fallback HTTP status message when error body is non-JSON.
    }
    throw new ProvincialFarmExportError(errorMessage, {
      status: response.status,
      code: errorCode,
      upgradeUrl,
    });
  }

  const payload = (await response.json()) as {
    pdfBase64?: string;
    filename?: string;
    shortCode?: string;
    sha256Digest?: string;
    dossierId?: string;
  };
  if (typeof payload?.pdfBase64 !== 'string' || payload.pdfBase64.length === 0) {
    throw new ProvincialFarmExportError(
      'Server returned an incomplete provincial farm dossier response.',
      { status: 502, code: 'INVALID_SERVER_RESPONSE' }
    );
  }

  const safeErf = params.erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
  return {
    pdfBytes: decodeBase64ToUint8Array(payload.pdfBase64),
    filename: payload.filename || `CapeWise_Provincial_Farm_Dossier_${safeErf}.pdf`,
    shortCode: typeof payload.shortCode === 'string' ? payload.shortCode : null,
    sha256Digest: typeof payload.sha256Digest === 'string' ? payload.sha256Digest : null,
    dossierId: typeof payload.dossierId === 'string' ? payload.dossierId : null,
    ndvi,
    wildfire,
  };
}
