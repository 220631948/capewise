/**
 * ============================================================
 * FILE: src/server/routes/areaSummaryRoutes.ts
 * PURPOSE:
 *   Guarded handler for POST /api/analytics/area-summary.
 *   Enforces bounding box degree-span caps, BigQuery billing/query
 *   guardrails (maximumBytesBilled, useLegacySql: false, parameterMode: 'NAMED'),
 *   and fail-closed daily tenant quota enforcement before billed Gemini synthesis.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 bounding boxes, reject Null Island [0,0], and cap bbox degree span
 *   - Gate Gemini synthesis behind fail-closed checkTenantQuota() and recordTenantQuotaCall()
 *   - Enforce BigQuery maximumBytesBilled, useLegacySql: false, and parameterMode: 'NAMED'
 *   - Preserve graceful fallbacks when BigQuery or Gemini upstream calls fail
 *
 * ARCHITECTURE ROLE:
 *   Express RequestHandler factory mounted in server.ts behind geminiLimiter
 *   and requireAuth().
 *
 * KEY ELEMENTS:
 *   - AREA_SUMMARY_MAX_BBOX_SPAN_DEG: Max permitted longitude/latitude span (2 degrees)
 *   - validateAreaSummaryBbox(): Strict EPSG:4326 + Null Island + span validator
 *   - resolveAreaSummaryQuotaTenant(): Claims-first tenantId with per-UID fallback (fail-closed if absent)
 *   - createAreaSummaryHandler(): Express RequestHandler factory
 *
 * DEPENDENCIES:
 *   - express (Request, Response, RequestHandler)
 *   - @google-cloud/bigquery (BigQuery)
 *   - firebase-admin/firestore (FieldValue, Firestore)
 *   - ./bigqueryAnalyticsRoutes.ts (BIGQUERY_MAX_BYTES_BILLED)
 *   - ../quota/tenantQuotaGuard.ts (checkTenantQuota, recordTenantQuotaCall, QUOTA_RESPONSES)
 *   - ../authGuard.ts (AuthedRequest)
 *   - ../http/sendSafeError.ts (sendSafeError)
 *
 * DATA FLOW:
 *   Input: POST JSON { bbox: [minLng, minLat, maxLng, maxLat] } with verified req.auth
 *   Output: JSON { success: true, summary, data: { bbox, terrainStats, bigquery } }
 *           or HTTP 400 / 403 / 429 / 503 on validation or quota rejection
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted from server.ts to enforce bounding box span caps,
 *     BigQuery maximumBytesBilled guardrails, and fail-closed tenant quota checks.
 *
 * AI AGENT NOTES:
 *   - Keep bounding box validation ahead of quota, BigQuery, and Gemini calls so
 *     invalid or oversized payloads fail fast with HTTP 400.
 *   - Quota checks must fail closed (HTTP 429 on exceeded, HTTP 503 on unavailable
 *     or write failure) and run before upstream BigQuery/Gemini work when Gemini is enabled.
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import { BigQuery } from '@google-cloud/bigquery';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  checkTenantQuota,
  recordTenantQuotaCall,
  QUOTA_RESPONSES,
} from '../quota/tenantQuotaGuard.ts';
import { BIGQUERY_MAX_BYTES_BILLED } from './bigqueryAnalyticsRoutes.ts';
import {
  computeSrtmTerrainStats,
  isEarthEngineConfigured as defaultIsEarthEngineConfigured,
  type EarthEngineTerrainStats,
} from '../earthEngineService.ts';

export type AreaSummaryTerrainStats =
  | (EarthEngineTerrainStats & { configured: true; status: 'ok' })
  | {
      avgElevation: null;
      maxSlope: null;
      configured: boolean;
      status: 'unconfigured' | 'unavailable';
      message: string;
      provenance: 'earth-engine-unconfigured' | 'earth-engine-unavailable';
    };

/** Maximum permitted bounding box span in degrees (longitude or latitude). */
export const AREA_SUMMARY_MAX_BBOX_SPAN_DEG = 2;

export interface AreaSummaryBigQueryQueryOptions {
  query: string;
  params: {
    minLng: number;
    minLat: number;
    maxLng: number;
    maxLat: number;
  };
  parameterMode: 'NAMED';
  useLegacySql: false;
  maximumBytesBilled: string;
}

export interface AreaSummaryBigQueryClientLike {
  query(options: AreaSummaryBigQueryQueryOptions): Promise<[Array<{ feature_count?: unknown; types?: unknown }>]>;
}

export interface AreaSummaryRouteDependencies {
  getDb: () => Firestore | null;
  getBigQueryClient: () => AreaSummaryBigQueryClientLike | null;
  setBigQueryClient: (client: AreaSummaryBigQueryClientLike) => void;
  createBigQueryClient?: () => AreaSummaryBigQueryClientLike;
  getGeminiApiKey?: () => string | undefined;
  /** @deprecated Legacy API key hook retained for backwards compatibility; ignored in favor of OAuth2 service account readiness. */
  getEarthEngineApiKey?: () => string | undefined;
  isEarthEngineConfigured?: () => boolean;
  computeTerrainStats?: (bbox: [number, number, number, number]) => Promise<EarthEngineTerrainStats>;
  generateSummary?: (params: { apiKey: string; prompt: string }) => Promise<string>;
  increment?: (n: number) => unknown;
  now?: () => Date;
}

export type BboxValidationResult =
  | {
      ok: true;
      bbox: [number, number, number, number];
    }
  | {
      ok: false;
      error: string;
    };

export function validateAreaSummaryBbox(rawBbox: unknown): BboxValidationResult {
  if (!Array.isArray(rawBbox) || rawBbox.length !== 4) {
    return {
      ok: false,
      error: 'Invalid bounding box: Must be an array of 4 coordinates [minLng, minLat, maxLng, maxLat].',
    };
  }

  const [minLng, minLat, maxLng, maxLat] = rawBbox.map((n) => Number(n));
  if ([minLng, minLat, maxLng, maxLat].some((n) => !Number.isFinite(n))) {
    return {
      ok: false,
      error: 'Invalid bounding box: Coordinates must be finite numbers.',
    };
  }

  if (minLng < -180 || maxLng > 180 || minLat < -90 || maxLat > 90) {
    return {
      ok: false,
      error: 'SpatialBoundaryFailure: Bounding box coordinates out of EPSG:4326 bounds.',
    };
  }

  if (minLng >= maxLng || minLat >= maxLat) {
    return {
      ok: false,
      error: 'Invalid bounding box: minLng must be < maxLng and minLat must be < maxLat.',
    };
  }

  if (Math.abs((minLng + maxLng) / 2) < 0.0001 && Math.abs((minLat + maxLat) / 2) < 0.0001) {
    return {
      ok: false,
      error: 'SpatialThresholdFailure: Null-Island [0,0] coordinates strictly rejected.',
    };
  }

  const lngSpan = maxLng - minLng;
  const latSpan = maxLat - minLat;
  if (lngSpan > AREA_SUMMARY_MAX_BBOX_SPAN_DEG || latSpan > AREA_SUMMARY_MAX_BBOX_SPAN_DEG) {
    return {
      ok: false,
      error: `SpatialBoundaryFailure: Bounding box span exceeds the maximum allowed ${AREA_SUMMARY_MAX_BBOX_SPAN_DEG} degrees in longitude or latitude.`,
    };
  }

  return { ok: true, bbox: [minLng, minLat, maxLng, maxLat] };
}

/**
 * Resolve the quota tenant key from the verified auth context.
 * Prefers the verified tenantId claim/identity, falls back to the caller's UID
 * (matching POST /api/gemini so daily usage is shared across both routes), and
 * returns null if neither is available so callers can fail closed.
 */
export function resolveAreaSummaryQuotaTenant(req: Request): string | null {
  const auth = (req as Partial<AuthedRequest>).auth;
  const identityTenant = typeof auth?.identity?.tenantId === 'string' ? auth.identity.tenantId.trim() : '';
  if (identityTenant) return identityTenant;

  const tokenTenant = typeof auth?.decodedToken?.tenantId === 'string' ? auth.decodedToken.tenantId.trim() : '';
  if (tokenTenant) return tokenTenant;

  const identityUid = typeof auth?.identity?.uid === 'string' ? auth.identity.uid.trim() : '';
  if (identityUid) return identityUid;

  const tokenUid = typeof auth?.decodedToken?.uid === 'string' ? auth.decodedToken.uid.trim() : '';
  if (tokenUid) return tokenUid;

  return null;
}

async function defaultGenerateSummary({ apiKey, prompt }: { apiKey: string; prompt: string }): Promise<string> {
  const { GoogleGenAI } = await import('@google/genai');
  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: prompt,
  });
  return response.text || 'Failed to generate AI summary.';
}

export function createAreaSummaryHandler(deps: AreaSummaryRouteDependencies): RequestHandler {
  const createClient =
    deps.createBigQueryClient ?? (() => new BigQuery() as unknown as AreaSummaryBigQueryClientLike);
  const getGeminiApiKey = deps.getGeminiApiKey ?? (() => process.env.GEMINI_API_KEY);
  const checkEarthEngineConfigured =
    deps.isEarthEngineConfigured ?? (() => defaultIsEarthEngineConfigured());
  const computeTerrainStats =
    deps.computeTerrainStats ?? ((bbox: [number, number, number, number]) => computeSrtmTerrainStats(bbox));
  const generateSummary = deps.generateSummary ?? defaultGenerateSummary;
  const increment = deps.increment ?? ((n: number) => FieldValue.increment(n));
  const now = deps.now ?? (() => new Date());

  return async (req: Request, res: Response) => {
    try {
      const rawBbox = req.body?.bbox;
      const validation = validateAreaSummaryBbox(rawBbox);
      if ('error' in validation) {
        return res.status(400).json({ error: validation.error });
      }
      const [minLng, minLat, maxLng, maxLat] = validation.bbox;

      const genaiKey = getGeminiApiKey();
      let quotaDb: Firestore | null = null;
      let quotaTenantId: string | null = null;
      let quotaKey: string | null = null;

      // Fail-closed tenant quota check before upstream BigQuery/Gemini work
      // whenever Gemini synthesis is enabled.
      if (genaiKey) {
        quotaTenantId = resolveAreaSummaryQuotaTenant(req);
        if (!quotaTenantId) {
          return res.status(403).json({
            error: 'Authenticated tenant or user identity required for AI area summary.',
            code: 'TENANT_IDENTITY_MISSING',
          });
        }

        quotaDb = deps.getDb();
        if (!quotaDb) {
          console.error('[QUOTA] Firestore unavailable at area-summary quota gate (fail closed)');
          return res.status(503).json(QUOTA_RESPONSES.lookupUnavailable);
        }

        const today = now().toISOString().split('T')[0];
        quotaKey = `${quotaTenantId}_${today}`;

        try {
          const quota = await checkTenantQuota(quotaDb, quotaTenantId, quotaKey);
          if (quota.status === 'unavailable') {
            console.error('[QUOTA] area-summary tenant quota lookup failed (fail closed):', quota.reason);
            return res.status(503).json(QUOTA_RESPONSES.lookupUnavailable);
          }
          if (quota.status === 'exceeded') {
            return res.status(429).json(QUOTA_RESPONSES.exceeded(quota.used, quota.limit));
          }
        } catch (err) {
          console.error('[QUOTA] unexpected area-summary quota-gate error (fail closed):', err);
          return res.status(503).json(QUOTA_RESPONSES.lookupUnavailable);
        }
      }

      // 1. Earth Engine SRTM Terrain Computation (bounded bbox + timeout; never blocks Gemini)
      let terrainStats: AreaSummaryTerrainStats;
      if (checkEarthEngineConfigured()) {
        try {
          const computed = await computeTerrainStats([minLng, minLat, maxLng, maxLat]);
          terrainStats = {
            ...computed,
            configured: true,
            status: 'ok',
          };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Earth Engine terrain computation failed';
          console.warn('Earth Engine terrain computation skipped or failed:', message);
          terrainStats = {
            avgElevation: null,
            maxSlope: null,
            configured: true,
            status: 'unavailable',
            message: 'Earth Engine terrain computation temporarily unavailable.',
            provenance: 'earth-engine-unavailable',
          };
        }
      } else {
        terrainStats = {
          avgElevation: null,
          maxSlope: null,
          configured: false,
          status: 'unconfigured',
          message: 'Server-side GEE Service Account unconfigured. Supply EE_SERVICE_ACCOUNT for live SRTM terrain statistics.',
          provenance: 'earth-engine-unconfigured',
        };
      }

      // 2. BigQuery dataset querying with billing cap and Standard SQL named parameters
      let bqResults = 'No BigQuery data connected.';
      try {
        let client = deps.getBigQueryClient();
        if (!client) {
          client = createClient();
          deps.setBigQueryClient(client);
        }
        const query = `
          SELECT count(*) as feature_count, string_agg(type, ', ' LIMIT 5) as types
          FROM \`bigquery-public-data.geo_openstreetmap.planet_features\`
          WHERE ST_INTERSECTS(
            geometry,
            ST_MAKEPOLYGON(ST_MAKELINE([
              ST_GEOGPOINT(@minLng, @minLat),
              ST_GEOGPOINT(@maxLng, @minLat),
              ST_GEOGPOINT(@maxLng, @maxLat),
              ST_GEOGPOINT(@minLng, @maxLat),
              ST_GEOGPOINT(@minLng, @minLat)
            ]))
          )
        `;
        const [rows] = await client.query({
          query,
          params: { minLng, minLat, maxLng, maxLat },
          parameterMode: 'NAMED',
          useLegacySql: false,
          maximumBytesBilled: BIGQUERY_MAX_BYTES_BILLED,
        });
        bqResults = `Found ${rows[0]?.feature_count || 0} OpenStreetMap features in this area. Types include: ${rows[0]?.types || 'None'}.`;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('BigQuery API has not been used in project') || message.includes('disabled')) {
          console.warn('BigQuery skipped: API not enabled.');
        } else {
          console.warn('BigQuery skipped or failed:', message);
        }
      }

      // 3. Integrate @google/genai for natural language summary
      let aiSummary = '';
      if (genaiKey) {
        let geminiSucceeded = false;
        try {
          const prompt = `You are a Senior Geospatial Analyst. Analyze the following data bounds and return a natural language summary of the area's geography and statistics.
          Bounding Box: [${rawBbox.join(', ')}]
          Earth Engine Terrain Stats: ${JSON.stringify(terrainStats)}
          BigQuery Analysis: ${bqResults}
          Provide a concise 2-paragraph summary covering infrastructure potential and terrain suitability.`;

          aiSummary = await generateSummary({ apiKey: genaiKey, prompt });
          geminiSucceeded = true;
        } catch (genAiErr: unknown) {
          const message = genAiErr instanceof Error ? genAiErr.message : String(genAiErr);
          console.warn('Gemini API error during summary (503/unavailable usually):', message);
          aiSummary = 'AI analysis is currently unavailable (model experiencing high demand or quota exceeded).';
        }

        if (geminiSucceeded && quotaDb && quotaTenantId && quotaKey) {
          const quotaRecorded = await recordTenantQuotaCall(quotaDb, quotaTenantId, quotaKey, increment);
          if (!quotaRecorded) {
            console.error('[QUOTA] area-summary tenant quota increment failed (fail closed):', quotaKey);
            return sendSafeError(res, new Error('tenant quota could not be recorded'), {
              status: 503,
              code: QUOTA_RESPONSES.recordFailed.code,
              message: QUOTA_RESPONSES.recordFailed.error,
            });
          }
        }
      } else {
        aiSummary = 'Gemini API Key missing, AI analysis skipped.';
      }

      return res.json({
        success: true,
        summary: aiSummary,
        data: {
          bbox: rawBbox,
          terrainStats,
          bigquery: bqResults,
        },
      });
    } catch (err) {
      console.error('Pipeline Error:', err);
      return sendSafeError(res, err);
    }
  };
}
