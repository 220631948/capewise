/**
 * ============================================================
 * FILE: src/server/services/serverAgentDeps.ts
 * PURPOSE:
 *   Shared server-side AgentEngineDeps factory wiring live injected adapters
 *   for parcel_lookup, neighborhood_profile, env_solar, env_airquality,
 *   gemini_area_summary, and bylaw_rag_search.
 *
 * RESPONSIBILITIES:
 *   - Provide a single createServerAgentDeps() factory consumed by both
 *     POST /api/agent/run (server.ts) and POST /api/agent/stream (agentStreamRoutes.ts)
 *     so both endpoints share identical live adapter behavior.
 *   - Query City of Cape Town ArcGIS Property FeatureServer directly for live
 *     parcel_lookup by erfNo or lngLat without any static demo fixture fallback.
 *   - Delegate neighborhoodLookup, solarLookup, airQualityLookup, and areaSummary
 *     to the reusable server services (sharing caches, API key resolution,
 *     Google 30-day solar expiry, and fail-closed tenant daily AI quotas).
 *   - Propagate ctx.traceId, ctx.tenantId, and ctx.signal (AbortSignal) into
 *     every adapter call.
 *
 * ARCHITECTURE ROLE:
 *   Server-only wiring layer bridging Express / Firebase / server services into
 *   pure TypeScript src/agent-core/ via AgentEngineDeps dependency injection.
 * ============================================================
 */

import crypto from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import type { Firestore } from 'firebase-admin/firestore';
import type { Feature } from 'geojson';
import type {
  AgentEngineDeps,
  AirQualityLookupResult,
  AreaSummaryResult,
  HostResolver,
  NeighborhoodLookupPlace,
  NeighborhoodLookupResult,
  SolarLookupResult,
} from '../../agent-core/index.ts';
import { searchNearbyPlacesForEnrichment } from '../routes/placesRoutes.ts';
import { lookupAirQuality } from '../routes/contextRoutes.ts';
import { executeAreaSummary } from '../routes/geminiRoutes.ts';
import { retrieveBylawsAndNotes } from '../rag/lexicalRagService.ts';
import { lookupSolarInsights } from './solarLookupService.ts';

const COCT_PROPERTY_QUERY_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query';

const PARCEL_LOOKUP_TIMEOUT_MS = 10_000;

export interface CreateServerAgentDepsOptions {
  getDb: () => Firestore | null;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  newId?: () => string;
  resolveHost?: HostResolver;
  isSuperAdmin?: boolean;
  env?: NodeJS.ProcessEnv;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: unknown; code?: unknown };
  return candidate.name === 'AbortError' || candidate.code === 'ABORT_ERR';
}

function composeSignal(timeoutMs: number, parentSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (parentSignal && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([parentSignal, timeoutSignal]);
  }
  return parentSignal ?? timeoutSignal;
}

function sanitizeErfToken(raw: string): string {
  return raw.replace(/[^A-Za-z0-9\-/ ]/g, '').trim().slice(0, 64);
}

/**
 * Live City of Cape Town ArcGIS Property FeatureServer lookup by erfNo or lngLat.
 * Returns the matched GeoJSON Feature or null when not found / upstream unavailable.
 * Propagates AbortError when cancelled via ctx.signal.
 */
export async function lookupParcelLive(
  input: { erfNo?: string; lngLat?: [number, number] },
  options: {
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {}
): Promise<Feature | null> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const signal = options.signal;
  const timeoutMs = options.timeoutMs ?? PARCEL_LOOKUP_TIMEOUT_MS;

  if (signal?.aborted) {
    const abortErr = new Error('Parcel lookup aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const params = new URLSearchParams({
    f: 'geojson',
    outFields:
      'OBJECTID,SG26_CODE,SL_LAND_PRCL_KEY,ADR_NO,ADR_NO_SFX,STR_NAME,LU_STR_NAME_TYPE,OFC_SBRB_NAME,ALT_NAME,WARD_NAME,LU_LGL_STS_DSCR,PRTY_NMBR,ZONING,SUB_CNCL_NMBR',
    returnGeometry: 'true',
    resultRecordCount: '1',
    outSR: '4326',
  });

  if (Array.isArray(input.lngLat) && input.lngLat.length === 2) {
    const [lng, lat] = input.lngLat;
    if (
      !Number.isFinite(lng) ||
      !Number.isFinite(lat) ||
      lng < -180 ||
      lng > 180 ||
      lat < -90 ||
      lat > 90 ||
      (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001)
    ) {
      return null;
    }
    params.set('where', '1=1');
    params.set('geometry', JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }));
    params.set('geometryType', 'esriGeometryPoint');
    params.set('inSR', '4326');
    params.set('spatialRel', 'esriSpatialRelIntersects');
  } else if (typeof input.erfNo === 'string' && input.erfNo.trim().length > 0) {
    const cleanErf = sanitizeErfToken(input.erfNo);
    if (!cleanErf) return null;
    const escapedErf = cleanErf.replace(/'/g, "''");
    params.set('where', `PRTY_NMBR = '${escapedErf}'`);
  } else {
    return null;
  }

  try {
    const res = await fetchImpl(`${COCT_PROPERTY_QUERY_URL}?${params.toString()}`, {
      signal: composeSignal(timeoutMs, signal),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { features?: Feature[] };
    const first = Array.isArray(json?.features) ? json.features[0] : undefined;
    return first ?? null;
  } catch (err) {
    if (isAbortError(err) && signal?.aborted) {
      throw err;
    }
    return null;
  }
}

export function createServerAgentDeps(options: CreateServerAgentDepsOptions): AgentEngineDeps {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => crypto.randomUUID());
  const resolveHost: HostResolver =
    options.resolveHost ?? ((hostname: string) => dnsLookup(hostname, { all: true }));
  const isSuperAdmin = options.isSuperAdmin === true;
  const env = options.env ?? process.env;

  return {
    fetch: fetchImpl,
    now,
    newId,
    resolveHost,

    parcelLookup: async (input, ctx) =>
      lookupParcelLive(input, {
        fetchImpl,
        signal: ctx.signal,
      }),

    neighborhoodLookup: async (input, ctx): Promise<NeighborhoodLookupResult> => {
      const [lng, lat] = input.center;
      const result = await searchNearbyPlacesForEnrichment({
        lat,
        lng,
        radiusMeters: input.radiusMeters,
        categories: input.categories as Parameters<
          typeof searchNearbyPlacesForEnrichment
        >[0]['categories'],
        parcelId: input.parcelId,
        tenantId: ctx.tenantId,
        traceId: ctx.traceId,
        db: options.getDb(),
        signal: ctx.signal,
        allowFixtureMode: false,
        fetchImpl,
      });

      if (result.status !== 'available') {
        return {
          status: 'unavailable',
          places: [],
          provider: 'none',
          fetchedAt: result.fetchedAt,
          reason: result.reason ?? 'places_unavailable',
          message: 'Live neighborhood places provider unavailable.',
        };
      }

      const livePlaces: NeighborhoodLookupPlace[] = result.places
        .filter((p) => p.source !== 'fixture')
        .map((p) => ({
          id: p.id,
          name: p.name,
          category: p.category,
          primaryType: p.primaryType,
          types: p.types ?? [],
          formattedAddress: p.formattedAddress,
          location: p.location,
          straightLineDistanceMeters: p.straightLineDistanceMeters,
          routeDistanceMeters: null,
          routeDurationMinutes: null,
          routeUnavailableReason: 'routes_api_unconfigured',
          rating: p.rating,
          userRatingCount: p.userRatingCount,
          websiteUri: p.websiteUri,
          source: p.source,
          tier: p.tier,
          fetchedAt: p.fetchedAt,
        }));

      return {
        status: 'available',
        places: livePlaces,
        provider: result.provider === 'google-places' ? 'google-places' : 'none',
        cached: result.cached,
        fetchedAt: result.fetchedAt,
      };
    },

    solarLookup: async (input, ctx): Promise<SolarLookupResult> => {
      const [lng, lat] = input.center;
      const outcome = await lookupSolarInsights({
        lat,
        lng,
        db: options.getDb(),
        env,
        fetchImpl,
        signal: ctx.signal,
      });

      if (outcome.status === 'unavailable') {
        return {
          status: 'unavailable',
          provider: 'google-solar',
          center: outcome.center,
          retrievedAt: outcome.retrievedAt,
          reason: outcome.reason,
          message: outcome.message,
        };
      }

      const solarPotential = (outcome.payload?.solarPotential ?? {}) as Record<string, unknown>;
      const wholeRoofStats = (solarPotential.wholeRoofStats ?? {}) as Record<string, unknown>;

      return {
        status: 'available',
        provider: 'google-solar',
        center: outcome.center,
        cached: outcome.cached,
        retrievedAt: outcome.retrievedAt,
        payload: outcome.payload,
        summary: {
          maxArrayPanelsCount:
            typeof solarPotential.maxArrayPanelsCount === 'number'
              ? solarPotential.maxArrayPanelsCount
              : undefined,
          maxArrayAreaMeters2:
            typeof solarPotential.maxArrayAreaMeters2 === 'number'
              ? solarPotential.maxArrayAreaMeters2
              : undefined,
          maxSunshineHoursPerYear:
            typeof solarPotential.maxSunshineHoursPerYear === 'number'
              ? solarPotential.maxSunshineHoursPerYear
              : undefined,
          carbonOffsetFactorKgPerMwh:
            typeof solarPotential.carbonOffsetFactorKgPerMwh === 'number'
              ? solarPotential.carbonOffsetFactorKgPerMwh
              : undefined,
          wholeRoofAreaMeters2:
            typeof wholeRoofStats.areaMeters2 === 'number'
              ? wholeRoofStats.areaMeters2
              : undefined,
          imageryQuality:
            typeof outcome.payload?.imageryQuality === 'string'
              ? outcome.payload.imageryQuality
              : undefined,
        },
      };
    },

    airQualityLookup: async (input, ctx): Promise<AirQualityLookupResult> => {
      const [lng, lat] = input.center;
      const result = await lookupAirQuality({
        lat,
        lon: lng,
        signal: ctx.signal,
        fetchImpl,
      });

      if (result.status !== 'available') {
        return {
          status: 'unavailable',
          center: input.center,
          current: null,
          measured: null,
          historicalNote: result.historicalNote,
          retrievedAt: result.retrievedAt,
          warnings: result.warnings,
          reason: 'air-quality-unavailable',
          message: result.warnings[0] ?? 'Live air quality data unavailable.',
        };
      }

      return {
        status: 'available',
        center: result.center,
        current: result.current,
        measured: result.measured
          ? ({ ...result.measured } as unknown as Record<string, unknown>)
          : null,
        historicalNote: result.historicalNote,
        evidenceBadge: result.evidenceBadge,
        retrievedAt: result.retrievedAt,
        warnings: result.warnings,
      };
    },

    areaSummary: async (input, ctx): Promise<AreaSummaryResult> => {
      const db = options.getDb();
      const outcome = await executeAreaSummary({
        center: input.center,
        erfNumber: input.erfNumber,
        parcelRef: input.parcelRef,
        include: input.include,
        tenantId: ctx.tenantId,
        quotaDb: db,
        cacheDb: db,
        apiKey: env.GEMINI_API_KEY,
        fetchImpl,
        signal: ctx.signal,
      });

      const generatedAt = now().toISOString();

      if (outcome.kind === 'quota_exceeded') {
        return {
          status: 'quota-exceeded',
          center: input.center,
          generatedAt,
          reason: 'tenant-daily-quota-exceeded',
          message: 'Tenant daily AI area summary quota exceeded.',
          quotaUsed: outcome.used,
          quotaLimit: outcome.limit,
        };
      }

      if (outcome.kind === 'quota_unavailable' || outcome.kind === 'quota_record_failed') {
        return {
          status: 'unavailable',
          center: input.center,
          generatedAt,
          reason: outcome.kind,
          message: 'Tenant daily AI summary quota service unavailable (fail closed).',
        };
      }

      if (outcome.kind === 'fallback') {
        return {
          status: 'unavailable',
          center: input.center,
          facts: typeof outcome.payload.facts === 'string' ? outcome.payload.facts : undefined,
          interpretation:
            typeof outcome.payload.interpretation === 'string'
              ? outcome.payload.interpretation
              : undefined,
          unavailable: Array.isArray(outcome.payload.unavailable)
            ? (outcome.payload.unavailable as string[])
            : undefined,
          evidenceHash:
            typeof outcome.payload.evidenceHash === 'string' ? outcome.payload.evidenceHash : null,
          model: typeof outcome.payload.model === 'string' ? outcome.payload.model : undefined,
          fallback: true,
          quarantined: outcome.payload.quarantined === true,
          generatedAt:
            typeof outcome.payload.generatedAt === 'string'
              ? outcome.payload.generatedAt
              : generatedAt,
          reason: outcome.reason,
          message:
            typeof outcome.payload.warning === 'string'
              ? outcome.payload.warning
              : 'Area summary fallback active; verified AI synthesis unavailable.',
        };
      }

      const p = outcome.payload;
      return {
        status: 'available',
        center: input.center,
        facts: typeof p.facts === 'string' ? p.facts : undefined,
        interpretation: typeof p.interpretation === 'string' ? p.interpretation : undefined,
        unavailable: Array.isArray(p.unavailable) ? (p.unavailable as string[]) : [],
        evidenceTable: Array.isArray(p.evidenceTable)
          ? (p.evidenceTable as AreaSummaryResult['evidenceTable'])
          : [],
        evidenceHash: typeof p.evidenceHash === 'string' ? p.evidenceHash : null,
        model: typeof p.model === 'string' ? p.model : 'gemini-3-flash-preview',
        cached: outcome.cached,
        fallback: false,
        quarantined: false,
        generatedAt: typeof p.generatedAt === 'string' ? p.generatedAt : generatedAt,
      };
    },

    bylawRagSearch: async (ragInput, ragCtx) => {
      const ragResult = await retrieveBylawsAndNotes(
        ragInput,
        {
          uid: ragCtx.userId,
          tenantId: ragCtx.tenantId,
          isSuperAdmin,
        },
        { firestoreDb: options.getDb() }
      );
      return {
        clauses: ragResult.clauses,
        workspaceRecords: ragResult.workspaceRecords,
        backend: ragResult.backend,
        latencyMs: ragResult.latencyMs,
      };
    },
  };
}
