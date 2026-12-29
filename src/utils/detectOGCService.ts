/**
 * ============================================================
 * FILE: src/utils/detectOGCService.ts
 * PURPOSE:
 *   Inspects an external map service URL (WMS, WMTS, WFS, XYZ raster,
 *   vector tile, ArcGIS FeatureServer, or GeoJSON) via the authenticated,
 *   SSRF-hardened POST /api/ogc/inspect endpoint and returns complete
 *   MapSourceContract-compatible service metadata.
 *
 * RESPONSIBILITIES:
 *   - Call POST /api/ogc/inspect with the current user's Firebase Bearer token
 *   - Surface structured SSRF, timeout, and unsupported-service errors
 *   - Return discovered sub-layers (styles, CRS, tileMatrixSets, formats)
 *     alongside a default renderable MapSourceContract
 *
 * ARCHITECTURE ROLE:
 *   Client service adapter consumed by useOGCAutoDetection and AddLayerDialog.
 *
 * KEY ELEMENTS:
 *   - OGCServiceInfo interface
 *   - detectOGCService()
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth, getCurrentIdToken)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - ./ogcContractBuilder (buildExternalLayerContract, ExternalLayerOption, ...)
 *
 * DATA FLOW:
 *   Input: Service URL string
 *   Output: OGCServiceInfo with discovered layers and default MapSourceContract
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Replaced direct browser GetCapabilities fetches and regex
 *     parsing with server-side POST /api/ogc/inspect so non-CORS municipal
 *     OGC endpoints work safely and returned contracts always include unique
 *     id, isRenderable: true, mapLibreSource, and mapLibreLayers.
 * ============================================================
 */

import { auth, getCurrentIdToken } from '@/lib/firebase';
import { resolveApiUrl } from '@/utils/apiConfig';
import {
  buildExternalLayerContract,
  type ExternalLayerOption,
  type ExternalLayerServiceType,
  type ExternalMapSourceContract,
} from './ogcContractBuilder';

export interface OGCServiceInfo {
  id: string;
  type: ExternalLayerServiceType;
  serviceType: ExternalLayerServiceType;
  url: string;
  title: string;
  version: string | null;
  layers: string[];
  discoveredLayers: ExternalLayerOption[];
  requiresProxy: boolean;
  isRenderable: true;
  mapLibreSource: Record<string, unknown>;
  mapLibreLayers: Record<string, unknown>[];
  defaultContract: ExternalMapSourceContract;
}

interface InspectApiResponse {
  serviceType: ExternalLayerServiceType;
  url: string;
  title: string;
  version: string | null;
  layers: ExternalLayerOption[];
  requiresProxy: boolean;
  error?: string;
}

async function resolveBearerToken(): Promise<string | null> {
  try {
    const liveToken = await auth.currentUser?.getIdToken();
    if (liveToken) return liveToken;
  } catch {
    // Fall back to cached token
  }
  return getCurrentIdToken();
}

export async function detectOGCService(url: string): Promise<OGCServiceInfo | null> {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error('Please enter a service URL.');
  }

  const token = await resolveBearerToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(resolveApiUrl('/api/ogc/inspect'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ url: trimmed }),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Network error';
    throw new Error(`Service inspection failed: ${msg}`, { cause: err });
  }

  let payload: InspectApiResponse | null = null;
  try {
    payload = (await response.json()) as InspectApiResponse;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const serverMessage = payload?.error || `Service inspection failed (HTTP ${response.status})`;
    throw new Error(serverMessage);
  }

  if (!payload || !payload.serviceType) {
    return null;
  }

  const discoveredLayers = Array.isArray(payload.layers) ? payload.layers : [];
  const firstLayer = discoveredLayers[0] ?? null;
  const defaultContract = buildExternalLayerContract({
    label: firstLayer?.title || payload.title || payload.serviceType,
    serviceType: payload.serviceType,
    sourceUrl: payload.url || trimmed,
    version: payload.version ?? null,
    selectedLayer: firstLayer?.name ?? firstLayer?.id ?? null,
    selectedStyle: firstLayer?.styles?.[0] ?? null,
    selectedCrs: firstLayer?.crs?.[0] ?? null,
    selectedTileMatrixSet: firstLayer?.tileMatrixSets?.[0] ?? null,
    selectedFormat: firstLayer?.formats?.[0] ?? null,
    useProxy: Boolean(payload.requiresProxy),
  });

  return {
    id: defaultContract.id,
    type: payload.serviceType,
    serviceType: payload.serviceType,
    url: payload.url || trimmed,
    title: payload.title || payload.serviceType,
    version: payload.version ?? null,
    layers: discoveredLayers.map((l) => l.name),
    discoveredLayers,
    requiresProxy: Boolean(payload.requiresProxy),
    isRenderable: true,
    mapLibreSource: defaultContract.mapLibreSource,
    mapLibreLayers: defaultContract.mapLibreLayers,
    defaultContract,
  };
}
