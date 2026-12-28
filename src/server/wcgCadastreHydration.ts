/**
 * ============================================================
 * FILE: src/server/wcgCadastreHydration.ts
 * PURPOSE:
 *   Bounded startup hydration helper for the Western Cape Government (WCG)
 *   Surveyor General provincial cadastre layer. Applies AbortSignal.timeout,
 *   detects ArcGIS HTTP-200 { error } payloads, and emits structured warning
 *   logs on failure so the server cleanly falls back to the local seed JSON.
 *
 * RESPONSIBILITIES:
 *   - Fetch live WCG SG_PlanningCadastre MapServer/2 GeoJSON with a 15s timeout
 *   - Reject HTTP non-2xx and ArcGIS HTTP-200 { error } payloads
 *   - Normalize provincial cadastre feature properties for vector tile serving
 *   - Log structured warnings on timeout, HTTP error, ArcGIS error, or parse failure
 *   - Return null on any failure so local seed data remains active
 *
 * ARCHITECTURE ROLE:
 *   Server-side hydration helper invoked during Express startup in server.ts.
 *
 * KEY ELEMENTS:
 *   - WCG_PROVINCIAL_CADASTRE_QUERY_URL
 *   - WCG_HYDRATION_TIMEOUT_MS (15_000)
 *   - hydrateWcgProvincialCadastre(options)
 *
 * DEPENDENCIES:
 *   - ../lib/arcgisPayloadGuard (extractArcGisError)
 *
 * DATA FLOW:
 *   Input:  Optional fetchImpl, timeoutMs, logger, url
 *   Output: Normalized GeoJSON FeatureCollection or null on failure
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from server.ts startup IIFE to add AbortSignal.timeout,
 *     ArcGIS HTTP-200 { error } inspection, structured warning logging, and unit tests.
 * ============================================================
 */

import { extractArcGisError } from '../lib/arcgisPayloadGuard';

export const WCG_PROVINCIAL_CADASTRE_QUERY_URL =
  'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2/query?where=1%3D1&outFields=OBJECTID,PRCL_KEY,TAG_VALUE,MUNICNAME,DISTRICT_N,GEOM_AREA,CSG_link,RD_name&f=geojson&resultRecordCount=300';

export const WCG_HYDRATION_TIMEOUT_MS = 15_000;

export interface WcgHydrationLogger {
  warn: (message: string, meta?: Record<string, unknown>) => void;
}

export interface WcgHydrationOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  url?: string;
  logger?: WcgHydrationLogger;
}

export interface WcgCadastreFeature {
  type?: string;
  geometry?: unknown;
  properties?: Record<string, unknown>;
}

export interface WcgCadastreFeatureCollection {
  type: 'FeatureCollection';
  features: WcgCadastreFeature[];
}

export async function hydrateWcgProvincialCadastre(
  options: WcgHydrationOptions = {}
): Promise<WcgCadastreFeatureCollection | null> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? WCG_HYDRATION_TIMEOUT_MS;
  const url = options.url ?? WCG_PROVINCIAL_CADASTRE_QUERY_URL;
  const logger: WcgHydrationLogger = options.logger ?? {
    warn: (message, meta) => console.warn(message, meta ?? {}),
  };

  try {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      logger.warn('[Provincial Cadastre] WCG startup hydration failed; serving local seed', {
        reason: `HTTP ${response.status}`,
        httpStatus: response.status,
        url,
      });
      return null;
    }

    const data = (await response.json()) as Record<string, unknown>;
    const arcGisError = extractArcGisError(data);
    if (arcGisError) {
      logger.warn('[Provincial Cadastre] WCG startup hydration returned ArcGIS error; serving local seed', {
        reason: arcGisError.message,
        errorCode: arcGisError.code,
        url,
      });
      return null;
    }

    if (!data || !Array.isArray(data.features) || data.features.length === 0) {
      logger.warn('[Provincial Cadastre] WCG startup hydration returned empty dataset; serving local seed', {
        reason: 'empty_features',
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

    return {
      type: 'FeatureCollection',
      features,
    };
  } catch (err) {
    const errName = err instanceof Error ? err.name : 'UnknownError';
    const errMessage = err instanceof Error ? err.message : String(err);
    logger.warn('[Provincial Cadastre] WCG startup hydration error; serving local seed', {
      reason: errMessage,
      errorName: errName,
      timeoutMs,
      url,
    });
    return null;
  }
}
