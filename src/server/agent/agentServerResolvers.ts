/**
 * ============================================================
 * FILE: src/server/agent/agentServerResolvers.ts
 * PURPOSE:
 *   Composes the five server-side OSINT data resolvers injected into
 *   AgentEngineDeps by POST /api/agent/run and POST /api/agent/stream:
 *   parcelLookup, placesLookup, airQualityLookup, solarLookup, and
 *   areaSummaryLookup.
 *
 * RESPONSIBILITIES:
 *   - Delegate parcelLookup to resolveServerParcel (direct CoCT FeatureServer
 *     query + LRU cache, no relative API_BASE_URL proxy dependency).
 *   - Delegate placesLookup to resolveNearbyPlaces with allowFixtureMode: false
 *     (zero synthetic/fixture places in agent runs) and tenant-scoped caching.
 *   - Delegate airQualityLookup to resolveAirQuality (Open-Meteo + OpenAQ v3).
 *   - Delegate solarLookup to resolveSolarPotential (Google Solar + 30-day cache).
 *   - Delegate areaSummaryLookup to resolveAreaSummary (server-derived evidence
 *     pack + scrubParcelData + scrubObject + per-tenant daily quota + cache).
 *
 * ARCHITECTURE ROLE:
 *   Backend adapter layer between Express/server route resolvers and pure
 *   src/agent-core/ tool contracts. Keeps src/agent-core/ free of Express and
 *   Firebase Admin imports.
 *
 * KEY ELEMENTS:
 *   - AgentServerResolverDeps
 *   - AgentServerResolvers
 *   - createAgentServerResolvers
 *
 * DEPENDENCIES:
 *   - firebase-admin/app, firebase-admin/firestore (types only)
 *   - ../../agent-core/types.ts
 *   - ../../source_connectors/cctOpenDataClient.ts
 *   - ../routes/placesRoutes.ts
 *   - ../routes/contextRoutes.ts
 *   - ../routes/solarResolver.ts
 *   - ../routes/geminiRoutes.ts
 *
 * DATA FLOW:
 *   Input: Tool call parameters + AgentToolContext (tenantId, traceId, signal)
 *   Output: Typed AgentEngineDeps resolver results with explicit available /
 *           unavailable status and zero fabricated values.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation to wire all five live server resolvers into
 *     POST /api/agent/run and POST /api/agent/stream.
 *
 * AI AGENT NOTES:
 *   - Never set allowFixtureMode: true in placesLookup.
 *   - Always forward ctx.tenantId and ctx.signal to preserve tenant isolation
 *     and abort cancellation.
 * ============================================================
 */

import type { App } from 'firebase-admin/app';
import type { Firestore } from 'firebase-admin/firestore';
import type {
  AgentAirQualityLookupInput,
  AgentAirQualityLookupResult,
  AgentAreaSummaryLookupInput,
  AgentAreaSummaryLookupResult,
  AgentEngineDeps,
  AgentPlacesLookupInput,
  AgentPlacesLookupResult,
  AgentSolarLookupInput,
  AgentSolarLookupResult,
  AgentToolContext,
} from '../../agent-core/types.ts';
import { resolveServerParcel } from '../../source_connectors/cctOpenDataClient.ts';
import { resolveNearbyPlaces } from '../routes/placesRoutes.ts';
import { resolveAirQuality } from '../routes/contextRoutes.ts';
import { resolveSolarPotential } from '../routes/solarResolver.ts';
import { resolveAreaSummary } from '../routes/geminiRoutes.ts';

export type AgentServerResolvers = Required<
  Pick<
    AgentEngineDeps,
    | 'parcelLookup'
    | 'placesLookup'
    | 'airQualityLookup'
    | 'solarLookup'
    | 'areaSummaryLookup'
  >
>;

export interface AgentServerResolverDeps {
  getDb: () => Firestore | null;
  getAdminApp?: () => App | null;
  fetchImpl?: typeof fetch;
}

export function createAgentServerResolvers(
  deps: AgentServerResolverDeps
): AgentServerResolvers {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const inFlightPlacesFetches = new Map<string, Promise<any>>();

  return {
    parcelLookup: async (
      input: { erfNo?: string; lngLat?: [number, number] },
      ctx?: AgentToolContext
    ) => {
      return resolveServerParcel(input, {
        fetchImpl,
        signal: ctx?.signal,
      });
    },

    placesLookup: async (
      input: AgentPlacesLookupInput,
      ctx: AgentToolContext
    ): Promise<AgentPlacesLookupResult> => {
      const result = await resolveNearbyPlaces(
        {
          center: input.center,
          parcelId: input.parcelId,
          radiusMeters: input.radiusMeters,
          categories: input.categories,
          maxResultCount: input.maxResultCount,
          tenantId: ctx.tenantId,
          traceId: ctx.traceId,
          allowFixtureMode: false,
          signal: ctx.signal,
        },
        {
          getDb: deps.getDb,
          inFlightCategoryFetches: inFlightPlacesFetches,
          fetchImpl,
        }
      );

      if (result.ok === false) {
        return {
          status: 'unavailable',
          reason: result.errorPayload.code || 'places-provider-unavailable',
          error: result.errorPayload.error,
          places: [],
          fetchedAt: new Date().toISOString(),
        };
      }

      if (result.provider === 'fixture') {
        return {
          status: 'unavailable',
          reason: 'fixture-data-rejected',
          error: 'Fixture places are not permitted in agent runs.',
          places: [],
          fetchedAt: new Date().toISOString(),
        };
      }

      return {
        status: 'available',
        provider: result.provider,
        places: result.places
          .filter((p) => p.source !== 'fixture')
          .map((p) => ({
            id: p.id,
            name: p.name,
            category: p.category,
            primaryType: p.primaryType,
            types: p.types,
            formattedAddress: p.formattedAddress,
            location: p.location,
            straightLineDistanceMeters: p.straightLineDistanceMeters,
            routeDistanceMeters: p.routeDistanceMeters,
            routeDurationMinutes: p.routeDurationMinutes,
            routeUnavailableReason: p.routeUnavailableReason,
            rating: p.rating,
            userRatingCount: p.userRatingCount,
            websiteUri: p.websiteUri,
            regularOpeningHours: p.regularOpeningHours,
            source: p.source,
            tier: p.tier === 'provider' ? 'provider' : 1,
            fetchedAt: p.fetchedAt,
          })),
        cached: result.cached,
        fetchedAt: result.fetchedAt || new Date().toISOString(),
      };
    },

    airQualityLookup: async (
      input: AgentAirQualityLookupInput,
      ctx: AgentToolContext
    ): Promise<AgentAirQualityLookupResult> => {
      try {
        const res = await resolveAirQuality(input.center, {
          fetchImpl,
          signal: ctx.signal,
        });
        return {
          status: res.status,
          center: res.center,
          current: res.current,
          measured: res.measured,
          historicalNote: res.historicalNote,
          warnings: res.warnings,
          retrievedAt: res.retrievedAt,
          reason: res.status === 'unavailable' ? 'air-quality-providers-unavailable' : undefined,
        };
      } catch (err) {
        return {
          status: 'unavailable',
          center: input.center,
          reason: 'air-quality-lookup-error',
          message: err instanceof Error ? err.message : String(err),
          retrievedAt: new Date().toISOString(),
        };
      }
    },

    solarLookup: async (
      input: AgentSolarLookupInput,
      ctx: AgentToolContext
    ): Promise<AgentSolarLookupResult> => {
      const res = await resolveSolarPotential(input, {
        getDb: deps.getDb,
        fetchImpl,
        signal: ctx.signal,
      });

      if (res.status === 'unavailable') {
        return {
          status: 'unavailable',
          center: res.center ?? input.center,
          provider: res.provider,
          reason: res.reason,
          message: res.message,
          retrievedAt: res.retrievedAt,
        };
      }

      const sp = res.solarPotential as Record<string, unknown> | undefined;
      return {
        status: 'available',
        center: res.center,
        provider: res.provider,
        retrievedAt: res.retrievedAt,
        solarPotential: sp
          ? {
              maxArrayPanelsCount:
                typeof sp.maxArrayPanelsCount === 'number' ? sp.maxArrayPanelsCount : undefined,
              maxArrayAreaMeters2:
                typeof sp.maxArrayAreaMeters2 === 'number' ? sp.maxArrayAreaMeters2 : undefined,
              maxSunshineHoursPerYear:
                typeof sp.maxSunshineHoursPerYear === 'number'
                  ? sp.maxSunshineHoursPerYear
                  : undefined,
              carbonOffsetFactorKgPerMwh:
                typeof sp.carbonOffsetFactorKgPerMwh === 'number'
                  ? sp.carbonOffsetFactorKgPerMwh
                  : undefined,
              panelCapacityWatts:
                typeof sp.panelCapacityWatts === 'number' ? sp.panelCapacityWatts : undefined,
              panelLifetimeYears:
                typeof sp.panelLifetimeYears === 'number' ? sp.panelLifetimeYears : undefined,
            }
          : undefined,
      };
    },

    areaSummaryLookup: async (
      input: AgentAreaSummaryLookupInput,
      ctx: AgentToolContext
    ): Promise<AgentAreaSummaryLookupResult> => {
      const res = await resolveAreaSummary(
        {
          center: input.center,
          erfNumber: input.erfNumber,
          parcelRef: input.parcelRef,
          include: input.include,
          tenantId: ctx.tenantId,
          signal: ctx.signal,
        },
        {
          getDb: deps.getDb,
          adminApp: deps.getAdminApp?.() ?? undefined,
          fetchImpl,
        }
      );

      if (res.ok === false) {
        return {
          status: 'unavailable',
          reason: res.reason,
          warning:
            typeof res.body?.error === 'string'
              ? res.body.error
              : typeof res.body?.warning === 'string'
                ? res.body.warning
                : `Area summary unavailable (${res.reason}).`,
          fallback: res.body?.fallback === true,
          generatedAt: new Date().toISOString(),
        };
      }

      const body = res.body;
      if (body.fallback === true || body.quarantined === true) {
        return {
          status: 'unavailable',
          reason: body.quarantined === true ? 'citation-quarantined' : 'template-fallback',
          warning:
            typeof body.warning === 'string'
              ? body.warning
              : 'Live AI synthesis unavailable; template fallback is not emitted as verified evidence.',
          fallback: true,
          quarantined: body.quarantined === true,
          evidenceHash: typeof body.evidenceHash === 'string' ? body.evidenceHash : undefined,
          generatedAt:
            typeof body.generatedAt === 'string' ? body.generatedAt : new Date().toISOString(),
        };
      }

      return {
        status: 'available',
        facts: typeof body.facts === 'string' ? body.facts : undefined,
        interpretation: typeof body.interpretation === 'string' ? body.interpretation : undefined,
        unavailable: Array.isArray(body.unavailable)
          ? (body.unavailable as string[])
          : undefined,
        evidenceTable: Array.isArray(body.evidenceTable)
          ? (body.evidenceTable as AgentAreaSummaryLookupResult['evidenceTable'])
          : undefined,
        evidenceHash: typeof body.evidenceHash === 'string' ? body.evidenceHash : undefined,
        model: typeof body.model === 'string' ? body.model : undefined,
        cache: body.cache === true,
        fallback: false,
        quarantined: false,
        generatedAt:
          typeof body.generatedAt === 'string' ? body.generatedAt : new Date().toISOString(),
      };
    },
  };
}
