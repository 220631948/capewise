/**
 * ============================================================
 * FILE: src/server/routes/adminSourceHealthRoute.ts
 * PURPOSE:
 *   Express handler for GET /api/admin/source-health. Probes configured
 *   live upstream spatial data sources in real time and reports honest
 *   latency, HTTP status, and error details while marking pending
 *   integrations as unprobed.
 *
 * RESPONSIBILITIES:
 *   - Probe live upstream GIS/imagery endpoints concurrently with a bounded timeout
 *   - Classify each live source as healthy, degraded, or failed from real HTTP/network results
 *   - Return pending integrations as unprobed rather than validated
 *
 * ARCHITECTURE ROLE:
 *   Admin-only server diagnostics route registered in server.ts behind
 *   adminRequireRole(['tenant_admin', 'super_admin']). Consumed by
 *   DataStatusDashboard.tsx during Run Validations.
 *
 * KEY ELEMENTS:
 *   - SourceProbeDefinition, SourceHealthResult, SourceHealthPayload
 *   - DEFAULT_SOURCE_PROBES
 *   - createAdminSourceHealthHandler(deps)
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - src/config/cctOpenDataConfig (CCT_OPEN_DATA_CONFIG)
 *
 * DATA FLOW:
 *   Input: Authenticated GET /api/admin/source-health (tenant_admin / super_admin)
 *   Output: JSON { checkedAt, sources: SourceHealthResult[] }
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to back DataStatusDashboard live validations instead of
 *     mutating timestamps on a static client-side SOURCES array.
 *
 * AI AGENT NOTES:
 *   - Keep fetchImpl and timeoutMs injectable for deterministic unit tests.
 *   - Never fabricate healthy responses when upstream probes fail or time out.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import { CCT_OPEN_DATA_CONFIG } from '../../config/cctOpenDataConfig.ts';

export type SourceHealthStatus = 'healthy' | 'degraded' | 'failed' | 'unprobed';

export interface SourceProbeDefinition {
  id: string;
  name: string;
  type: 'live' | 'metadata-only';
  probeUrl?: string;
  method?: 'GET' | 'HEAD';
  pendingReason?: string;
}

export interface SourceHealthResult {
  id: string;
  name: string;
  type: 'live' | 'metadata-only';
  status: SourceHealthStatus;
  httpStatus: number | null;
  latencyMs: number | null;
  lastValidation: string | null;
  message: string;
}

export interface SourceHealthPayload {
  checkedAt: string;
  sources: SourceHealthResult[];
}

export interface AdminSourceHealthDeps {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  degradedThresholdMs?: number;
  probes?: readonly SourceProbeDefinition[];
  now?: () => number;
}

export const DEFAULT_SOURCE_PROBES: readonly SourceProbeDefinition[] = [
  {
    id: 'cct_land_parcels',
    name: 'City of Cape Town Land Parcels',
    type: 'live',
    probeUrl: `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}?f=json`,
    method: 'GET',
  },
  {
    id: 'cct_zoning',
    name: 'City of Cape Town Zoning',
    type: 'live',
    probeUrl: `${CCT_OPEN_DATA_CONFIG.zoningEndpoint}?f=json`,
    method: 'GET',
  },
  {
    id: 'cct_open_data_portal',
    name: 'City of Cape Town Open Data Portal (Vector Layers)',
    type: 'live',
    probeUrl: `${CCT_OPEN_DATA_CONFIG.openDataPortalQueryUrl}?page[size]=1`,
    method: 'GET',
  },
  {
    id: 'osm_geofabrik_sa',
    name: 'OSM Geofabrik South Africa',
    type: 'live',
    probeUrl: 'https://download.geofabrik.de/africa/south-africa.html',
    method: 'HEAD',
  },
  {
    id: 'nasa_gibs',
    name: 'NASA GIBS Satellite Imagery',
    type: 'live',
    probeUrl: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml',
    method: 'HEAD',
  },
  {
    id: 'openaerialmap',
    name: 'OpenAerialMap Community Index',
    type: 'live',
    probeUrl: 'https://api.openaerialmap.org/meta?limit=1',
    method: 'GET',
  },
  {
    id: 'deeds_registration',
    name: 'Deeds Office Registration',
    type: 'metadata-only',
    pendingReason: 'Integration pending — not probed.',
  },
  {
    id: 'property24_property_data',
    name: 'Property24 Property Data',
    type: 'metadata-only',
    pendingReason: 'Integration pending — not probed.',
  },
  {
    id: 'property24_development_api',
    name: 'Property24 Development API',
    type: 'metadata-only',
    pendingReason: 'Integration pending — not probed.',
  },
];

async function probeSingleSource(
  probe: SourceProbeDefinition,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  degradedThresholdMs: number,
  now: () => number,
): Promise<SourceHealthResult> {
  if (probe.type === 'metadata-only' || !probe.probeUrl) {
    return {
      id: probe.id,
      name: probe.name,
      type: probe.type,
      status: 'unprobed',
      httpStatus: null,
      latencyMs: null,
      lastValidation: null,
      message: probe.pendingReason ?? 'Integration pending — not probed.',
    };
  }

  const start = now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(probe.probeUrl, {
      method: probe.method ?? 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json, text/plain, */*' },
    });
    const latencyMs = Math.max(0, Math.round(now() - start));
    const checkedAt = new Date(now()).toISOString();

    if (response.ok) {
      const isDegraded = latencyMs >= degradedThresholdMs;
      return {
        id: probe.id,
        name: probe.name,
        type: probe.type,
        status: isDegraded ? 'degraded' : 'healthy',
        httpStatus: response.status,
        latencyMs,
        lastValidation: checkedAt,
        message: isDegraded
          ? `HTTP ${response.status} (${latencyMs}ms — elevated latency)`
          : `HTTP ${response.status} (${latencyMs}ms)`,
      };
    }

    return {
      id: probe.id,
      name: probe.name,
      type: probe.type,
      status: 'failed',
      httpStatus: response.status,
      latencyMs,
      lastValidation: checkedAt,
      message: `Upstream returned HTTP ${response.status}`,
    };
  } catch (err: unknown) {
    const latencyMs = Math.max(0, Math.round(now() - start));
    const checkedAt = new Date(now()).toISOString();
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const detail = isAbort
      ? `Probe timed out after ${timeoutMs}ms`
      : err instanceof Error && err.message
        ? err.message
        : 'Upstream probe failed';

    return {
      id: probe.id,
      name: probe.name,
      type: probe.type,
      status: 'failed',
      httpStatus: null,
      latencyMs,
      lastValidation: checkedAt,
      message: detail,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function createAdminSourceHealthHandler(
  deps: AdminSourceHealthDeps = {},
): RequestHandler {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 5000;
  const degradedThresholdMs = deps.degradedThresholdMs ?? 2500;
  const probes = deps.probes ?? DEFAULT_SOURCE_PROBES;
  const now = deps.now ?? Date.now;

  return async (_req, res) => {
    const sources = await Promise.all(
      probes.map((probe) =>
        probeSingleSource(probe, fetchImpl, timeoutMs, degradedThresholdMs, now),
      ),
    );
    const payload: SourceHealthPayload = {
      checkedAt: new Date(now()).toISOString(),
      sources,
    };
    res.json(payload);
  };
}
