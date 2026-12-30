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
 *   - Sample an open 30m DEM elevation service (Open-Meteo Copernicus DEM) across
 *     a bounding box grid to compute numeric average elevation and maximum slope
 *   - Gate Gemini synthesis behind fail-closed checkTenantQuota() and recordTenantQuotaCall()
 *   - Enforce BigQuery maximumBytesBilled, useLegacySql: false, and parameterMode: 'NAMED'
 *   - Preserve graceful fallbacks when DEM, BigQuery, or Gemini upstream calls fail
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
 *   - 2026-12-29: Rewrote planet_features query to select feature_type and
 *     UNNEST(all_tags) summaries instead of the nonexistent type column.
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
  | (EarthEngineTerrainStats & { unitElevation: 'm'; unitSlope: 'deg'; configured: true; status: 'ok' })
  | AreaTerrainStats
  | {
      avgElevation: null;
      maxSlope: null;
      unitElevation: 'm';
      unitSlope: 'deg';
      sampleCount: 0;
      configured: boolean;
      status: 'unconfigured' | 'unavailable';
      message: string;
      provenance: 'earth-engine-unconfigured' | 'earth-engine-unavailable';
    };

/** Maximum permitted bounding box span in degrees (longitude or latitude). */
export const AREA_SUMMARY_MAX_BBOX_SPAN_DEG = 2;

export const OPEN_DEM_ELEVATION_BASE_URL = 'https://api.open-meteo.com/v1/elevation';
export const OPEN_DEM_HOST_ALLOWLIST: ReadonlySet<string> = new Set(['api.open-meteo.com']);
export const OPEN_DEM_GRID_SIZE = 5;
export const OPEN_DEM_TIMEOUT_MS = 8_000;
export const OPEN_DEM_PROVENANCE = 'open-meteo-copernicus-dem-30m';
export const OPEN_DEM_UNAVAILABLE_PROVENANCE = 'open-meteo-copernicus-dem-unavailable';

const METERS_PER_DEGREE_LAT = 111_320;

export interface AreaTerrainStats {
  avgElevation: number | null;
  maxSlope: number | null;
  minElevation: number | null;
  maxElevation: number | null;
  unitElevation: 'm';
  unitSlope: 'deg';
  sampleCount: number;
  provenance: string;
}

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
  query(options: AreaSummaryBigQueryQueryOptions): Promise<[Array<{
    feature_count?: unknown;
    types?: unknown;
    amenity_count?: unknown;
    building_count?: unknown;
  }>]>;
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
  sampleTerrain?: (bbox: [number, number, number, number]) => Promise<AreaTerrainStats>;
  fetchImpl?: typeof fetch;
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

function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Validate and construct an Open-Meteo Copernicus DEM elevation query URL
 * against the explicit hostname allowlist (SSRF protection).
 */
export function buildOpenDemElevationUrl(
  points: Array<{ lat: number; lng: number }>,
  baseUrl = OPEN_DEM_ELEVATION_BASE_URL,
): string {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Open DEM elevation URL must use HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Open DEM elevation URL must not embed credentials.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Open DEM elevation URL must not use a non-standard port.');
  }
  if (!OPEN_DEM_HOST_ALLOWLIST.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Open DEM elevation host "${parsed.hostname}" is not allowlisted.`);
  }

  parsed.searchParams.set(
    'latitude',
    points.map((p) => p.lat.toFixed(5)).join(','),
  );
  parsed.searchParams.set(
    'longitude',
    points.map((p) => p.lng.toFixed(5)).join(','),
  );
  return parsed.toString();
}

/**
 * Compute average elevation (m) and maximum slope (deg) from a regular
 * row-major gridSize x gridSize matrix of elevation samples spanning bbox.
 */
export function computeTerrainStatsFromElevationGrid(
  bbox: [number, number, number, number],
  elevations: number[],
  gridSize = OPEN_DEM_GRID_SIZE,
): AreaTerrainStats {
  const finiteValues = elevations.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (finiteValues.length === 0) {
    return {
      avgElevation: null,
      maxSlope: null,
      minElevation: null,
      maxElevation: null,
      unitElevation: 'm',
      unitSlope: 'deg',
      sampleCount: 0,
      provenance: OPEN_DEM_UNAVAILABLE_PROVENANCE,
    };
  }

  let sum = 0;
  let minElev = Infinity;
  let maxElev = -Infinity;
  for (const v of finiteValues) {
    sum += v;
    if (v < minElev) minElev = v;
    if (v > maxElev) maxElev = v;
  }

  const [minLng, minLat, maxLng, maxLat] = bbox;
  const steps = Math.max(gridSize - 1, 1);
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const dyMeters = ((maxLat - minLat) / steps) * METERS_PER_DEGREE_LAT;
  const dxMeters =
    ((maxLng - minLng) / steps) * METERS_PER_DEGREE_LAT * Math.max(Math.cos(midLatRad), 1e-6);

  let maxSlopeDeg = 0;
  if (elevations.length === gridSize * gridSize && gridSize >= 2 && dxMeters > 0 && dyMeters > 0) {
    const at = (r: number, c: number): number | null => {
      const val = elevations[r * gridSize + c];
      return typeof val === 'number' && Number.isFinite(val) ? val : null;
    };

    for (let r = 0; r < gridSize; r++) {
      for (let c = 0; c < gridSize; c++) {
        const center = at(r, c);
        if (center === null) continue;

        let dzDx = 0;
        const left = c > 0 ? at(r, c - 1) : null;
        const right = c < gridSize - 1 ? at(r, c + 1) : null;
        if (left !== null && right !== null) {
          dzDx = (right - left) / (2 * dxMeters);
        } else if (right !== null) {
          dzDx = (right - center) / dxMeters;
        } else if (left !== null) {
          dzDx = (center - left) / dxMeters;
        }

        let dzDy = 0;
        const down = r > 0 ? at(r - 1, c) : null;
        const up = r < gridSize - 1 ? at(r + 1, c) : null;
        if (down !== null && up !== null) {
          dzDy = (up - down) / (2 * dyMeters);
        } else if (up !== null) {
          dzDy = (up - center) / dyMeters;
        } else if (down !== null) {
          dzDy = (center - down) / dyMeters;
        }

        const slopeDeg = (Math.atan(Math.hypot(dzDx, dzDy)) * 180) / Math.PI;
        if (Number.isFinite(slopeDeg) && slopeDeg > maxSlopeDeg) {
          maxSlopeDeg = slopeDeg;
        }
      }
    }
  }

  return {
    avgElevation: roundToOneDecimal(sum / finiteValues.length),
    maxSlope: roundToOneDecimal(maxSlopeDeg),
    minElevation: roundToOneDecimal(minElev),
    maxElevation: roundToOneDecimal(maxElev),
    unitElevation: 'm',
    unitSlope: 'deg',
    sampleCount: finiteValues.length,
    provenance: OPEN_DEM_PROVENANCE,
  };
}

/**
 * Sample the Open-Meteo Copernicus 30m DEM elevation service across a regular
 * bounding-box grid and compute average elevation and maximum slope.
 */
export async function sampleOpenDemTerrainStats(
  bbox: [number, number, number, number],
  options: {
    fetchImpl?: typeof fetch;
    baseUrl?: string;
    gridSize?: number;
    timeoutMs?: number;
  } = {},
): Promise<AreaTerrainStats> {
  const gridSize = options.gridSize ?? OPEN_DEM_GRID_SIZE;
  const timeoutMs = options.timeoutMs ?? OPEN_DEM_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const [minLng, minLat, maxLng, maxLat] = bbox;
  const points: Array<{ lat: number; lng: number }> = [];
  const steps = Math.max(gridSize - 1, 1);

  for (let r = 0; r < gridSize; r++) {
    const lat = minLat + ((maxLat - minLat) * r) / steps;
    for (let c = 0; c < gridSize; c++) {
      const lng = minLng + ((maxLng - minLng) * c) / steps;
      points.push({ lat, lng });
    }
  }

  try {
    const url = buildOpenDemElevationUrl(points, options.baseUrl);
    const resp = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!resp.ok) {
      console.warn(`Open DEM elevation service returned HTTP ${resp.status}`);
      return {
        avgElevation: null,
        maxSlope: null,
        minElevation: null,
        maxElevation: null,
        unitElevation: 'm',
        unitSlope: 'deg',
        sampleCount: 0,
        provenance: OPEN_DEM_UNAVAILABLE_PROVENANCE,
      };
    }

    const payload = (await resp.json()) as { elevation?: unknown };
    const elevations = Array.isArray(payload?.elevation)
      ? payload.elevation.map((n) => Number(n))
      : [];
    return computeTerrainStatsFromElevationGrid(bbox, elevations, gridSize);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn('Open DEM elevation sampling failed:', message);
    return {
      avgElevation: null,
      maxSlope: null,
      minElevation: null,
      maxElevation: null,
      unitElevation: 'm',
      unitSlope: 'deg',
      sampleCount: 0,
      provenance: OPEN_DEM_UNAVAILABLE_PROVENANCE,
    };
  }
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
  const sampleTerrain =
    deps.sampleTerrain ??
    ((bbox: [number, number, number, number]) =>
      sampleOpenDemTerrainStats(bbox, { fetchImpl: deps.fetchImpl }));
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

      // 1. Terrain Statistics: GEE SRTM computePixels when EE_SERVICE_ACCOUNT is configured,
      //    falling back to Open 30m Copernicus DEM (Open-Meteo Elevation API) otherwise.
      //    Bounded bbox + timeout; never blocks Gemini synthesis.
      let terrainStats: AreaSummaryTerrainStats;
      if (checkEarthEngineConfigured()) {
        try {
          const computed = await computeTerrainStats(validation.bbox);
          terrainStats = {
            ...computed,
            unitElevation: 'm',
            unitSlope: 'deg',
            configured: true,
            status: 'ok',
          };
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Earth Engine terrain computation failed';
          console.warn('Earth Engine terrain computation skipped or failed:', message);
          terrainStats = {
            avgElevation: null,
            maxSlope: null,
            unitElevation: 'm',
            unitSlope: 'deg',
            sampleCount: 0,
            configured: true,
            status: 'unavailable',
            message: 'Earth Engine terrain computation temporarily unavailable.',
            provenance: 'earth-engine-unavailable',
          };
        }
      } else {
        terrainStats = await sampleTerrain(validation.bbox);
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
          SELECT
            COUNT(*) AS feature_count,
            STRING_AGG(DISTINCT feature_type, ', ' LIMIT 5) AS types,
            COUNTIF(EXISTS(SELECT 1 FROM UNNEST(all_tags) t WHERE t.key = 'amenity')) AS amenity_count,
            COUNTIF(EXISTS(SELECT 1 FROM UNNEST(all_tags) t WHERE t.key = 'building')) AS building_count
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
        const firstRow = rows[0];
        const featureCount = Number(firstRow?.feature_count) || 0;
        const typesSummary =
          typeof firstRow?.types === 'string' && firstRow.types.trim().length > 0
            ? firstRow.types
            : 'None';
        const tagCounts: string[] = [];
        if (firstRow?.amenity_count !== undefined && Number.isFinite(Number(firstRow.amenity_count))) {
          tagCounts.push(`${Number(firstRow.amenity_count)} amenities`);
        }
        if (firstRow?.building_count !== undefined && Number.isFinite(Number(firstRow.building_count))) {
          tagCounts.push(`${Number(firstRow.building_count)} buildings`);
        }
        const tagSuffix = tagCounts.length > 0 ? ` Tag summary: ${tagCounts.join(', ')}.` : '';
        bqResults = `Found ${featureCount} OpenStreetMap features in this area. Types include: ${typesSummary}.${tagSuffix}`;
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
          Copernicus 30m DEM Terrain Stats: ${JSON.stringify(terrainStats)}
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
