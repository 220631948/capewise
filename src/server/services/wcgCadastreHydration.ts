/**
 * ============================================================
 * FILE: src/server/services/wcgCadastreHydration.ts
 * PURPOSE:
 *   Bounded, ArcGIS-error-aware startup hydration helper for the Western Cape
 *   Government (WCG) Surveyor General provincial cadastre GeoJSON layer.
 *
 * RESPONSIBILITIES:
 *   - Enforce AbortSignal.timeout (default 15s) on direct WCG MapServer fetches
 *   - Inspect HTTP status and ArcGIS HTTP-200 { error } payloads before accepting data
 *   - Normalize WCG parcel feature attributes for provincial cadastre tile serving
 *   - Emit structured warning logs on failure and return null so server.ts keeps
 *     serving src/data/wcg_provincial_cadastre_seed.json cleanly
 *
 * ARCHITECTURE ROLE:
 *   Server-side startup hydration module imported by server.ts. Zero external deps.
 *
 * KEY ELEMENTS:
 *   - WCG_PROVINCIAL_CADASTRE_URL
 *   - DEFAULT_WCG_HYDRATION_TIMEOUT_MS
 *   - hydrateWcgProvincialCadastre()
 *
 * DEPENDENCIES:
 *   - ../http/proxyCoordinator.ts (extractArcGisErrorPayload)
 *
 * DATA FLOW:
 *   Input:  Optional { url, timeoutMs, fetchImpl, logger }
 *   Output: Normalized FeatureCollection or null (non-fatal fallback to seed)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from server.ts startup IIFE to add AbortSignal.timeout(15_000),
 *     ArcGIS HTTP-200 { error } rejection, structured warning logs, and unit test coverage.
 * ============================================================
 */

import { extractArcGisErrorPayload } from '../http/proxyCoordinator.ts';

export const WCG_PROVINCIAL_CADASTRE_URL =
  'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2/query?where=1%3D1&outFields=OBJECTID,PRCL_KEY,TAG_VALUE,MUNICNAME,DISTRICT_N,GEOM_AREA,CSG_link,RD_name&f=geojson&resultRecordCount=300';

export const DEFAULT_WCG_HYDRATION_TIMEOUT_MS = 15_000;

export interface WcgHydrationLogger {
  warn: (message: string, meta?: Record<string, unknown>) => void;
}

export interface WcgCadastreFeature {
  type?: string;
  geometry?: unknown;
  properties?: Record<string, unknown>;
}

export interface WcgCadastreFeatureCollection {
  type: 'FeatureCollection';
  features: WcgCadastreFeature[];
  [key: string]: unknown;
}

export interface HydrateWcgProvincialCadastreOptions {
  url?: string;
  timeoutMs?: number;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<globalThis.Response>;
  logger?: WcgHydrationLogger;
}

export async function hydrateWcgProvincialCadastre(
  options: HydrateWcgProvincialCadastreOptions = {}
): Promise<WcgCadastreFeatureCollection | null> {
  const {
    url = WCG_PROVINCIAL_CADASTRE_URL,
    timeoutMs = DEFAULT_WCG_HYDRATION_TIMEOUT_MS,
    fetchImpl = fetch,
    logger = console,
  } = options;

  try {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      logger.warn('[Provincial Cadastre] WCG hydration HTTP failure, using local seed', {
        status: response.status,
        statusText: response.statusText,
        url,
      });
      return null;
    }

    const data = (await response.json()) as Record<string, unknown> | null;
    const arcgisError = extractArcGisErrorPayload(data);
    if (arcgisError) {
      logger.warn('[Provincial Cadastre] WCG hydration ArcGIS error payload, using local seed', {
        code: arcgisError.code,
        message: arcgisError.message,
        url,
      });
      return null;
    }

    if (!data || !Array.isArray(data.features) || data.features.length === 0) {
      logger.warn('[Provincial Cadastre] WCG hydration returned empty or invalid GeoJSON, using local seed', {
        url,
      });
      return null;
    }

    const features = data.features as WcgCadastreFeature[];
    for (const f of features) {
      f.properties = f.properties || {};
      f.properties.CATEGORY = 'cadastre';
      f.properties.PROVENANCE = 'WCG_SURVEYOR_GENERAL_LIVE';
      f.properties.ERF_NO = f.properties.TAG_VALUE || f.properties.PRCL_KEY;
      f.properties.FARM_NAME = f.properties.RD_name
        ? `${String(f.properties.RD_name)} Farm`
        : 'Western Cape Farm Portion';
      f.properties.PORTION_NO = f.properties.TAG_VALUE || '';
      f.properties.DISTRICT = f.properties.DISTRICT_N || '';
      f.properties.MUNICIPALITY = f.properties.MUNICNAME || '';
      f.properties.AREA_M2 = f.properties.GEOM_AREA || 0;
    }

    return data as WcgCadastreFeatureCollection;
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : String(err);
    const name = err instanceof Error ? err.name : 'UnknownError';
    logger.warn('[Provincial Cadastre] WCG hydration failed, falling back to local seed', {
      name,
      reason,
      timeoutMs,
      url,
    });
    return null;
  }
}
