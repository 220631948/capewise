/**
 * ============================================================
 * FILE: src/server/services/dossierEnrichmentService.ts
 * PURPOSE:
 *   Shared server-only enrichment hook factory for assemblePropertyDossier,
 *   providing municipal CoCT fire station proximity and concurrent 180-day
 *   Sentinel-2 L2A seasonal spectral delta resolution across HTTP and MCP.
 *
 * RESPONSIBILITIES:
 *   - Resolve nearest CoCT fire station via findNearestFireStation().
 *   - Query recent and 180-day prior Sentinel-2 L2A COG scenes concurrently
 *     via Promise.all(searchAndSampleSentinelCog(...)).
 *   - Report SeasonalSpectralDelta.status === 'measured' strictly when at least
 *     one of ndviDelta, ndwiDelta, or nbrDelta is non-null; otherwise return
 *     status: 'unavailable' with a clear unavailableReason while preserving
 *     any single-period readings.
 *   - Export createServerDossierEnrichmentHooks() for server.ts and
 *     src/mcp/capewiseMcpServer.ts.
 *
 * ARCHITECTURE ROLE:
 *   STRICTLY SERVER-ONLY module. Consumed by:
 *   - server.ts (POST /api/context/property-dossier)
 *   - src/mcp/capewiseMcpServer.ts (get_property_dossier, gemini_area_summary,
 *     capewise://dossiers/{erfNumber})
 *   Never import from browser/React bundles.
 *
 * KEY ELEMENTS:
 *   - resolveNearestFireStation()
 *   - resolveSeasonalSpectralDelta()
 *   - createServerDossierEnrichmentHooks()
 *
 * DEPENDENCIES:
 *   - ../../services/infrastructure/nearestFireStationService (findNearestFireStation)
 *   - ../../services/earthObservation/sentinelCogSampler (searchAndSampleSentinelCog)
 *   - ../../services/PropertySpatialContextService (DossierEnrichmentHooks, SeasonalSpectralDelta)
 *   - ../../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: EPSG:4326 [longitude, latitude] coordinate tuple
 *   Output: NearestFireStationSummary and SeasonalSpectralDelta payloads
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Extracted from inline server.ts route handler to establish
 *     HTTP/MCP parity, concurrent Sentinel-2 sampling, and truthful delta status.
 *   - 2027-01-01: Added optional AbortSignal and shared 18s seasonalDeadlineMs budget
 *     threading into both concurrent Sentinel-2 COG calls (parity with #2076).
 *
 * AI AGENT NOTES:
 *   - Do not import this file into src/components/ or browser-bundled services.
 *   - Preserve the SeasonalSpectralDelta TypeScript interface without breaking consumers.
 * ============================================================
 */

import {
  findNearestFireStation,
  type NearestFireStationSummary,
} from '../../services/infrastructure/nearestFireStationService.ts';
import { searchAndSampleSentinelCog } from '../../services/earthObservation/sentinelCogSampler.ts';
import type {
  DossierEnrichmentHooks,
  SeasonalSpectralDelta,
} from '../../services/PropertySpatialContextService.ts';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards.ts';

const SEASONAL_ATTRIBUTION =
  'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling';
const SEASONAL_LOOKBACK_DAYS = 60;
const SEASONAL_MAX_CLOUD_COVER = 25;
const SEASONAL_PRIOR_OFFSET_MS = 180 * 24 * 3600 * 1000;
export const DEFAULT_SEASONAL_DEADLINE_MS = 18_000;

export interface SeasonalSpectralDeltaDeps {
  searchAndSample?: typeof searchAndSampleSentinelCog;
  searchAndSampleSentinelCog?: typeof searchAndSampleSentinelCog;
  now?: () => Date;
  signal?: AbortSignal;
  seasonalDeadlineMs?: number;
}

export interface ServerDossierEnrichmentDeps extends SeasonalSpectralDeltaDeps {
  resolveNearestFireStation?: (
    coordinates: [number, number],
  ) => Promise<NearestFireStationSummary>;
  findNearestFireStation?: typeof findNearestFireStation;
}

export type ServerDossierEnrichmentHooksDeps = ServerDossierEnrichmentDeps;

function computeDelta(recentVal: number | null, priorVal: number | null): number | null {
  return recentVal !== null && priorVal !== null
    ? Number((recentVal - priorVal).toFixed(4))
    : null;
}

export function resolveNearestFireStation(
  coordinates: [number, number],
): Promise<NearestFireStationSummary> {
  return findNearestFireStation(coordinates);
}

export async function resolveSeasonalSpectralDelta(
  coordinates: [number, number],
  deps: SeasonalSpectralDeltaDeps = {},
): Promise<SeasonalSpectralDelta> {
  const [lon, lat] = coordinates;
  if (!isValidLngLat(lon, lat, NULL_ISLAND_EPSILON_1E4)) {
    return {
      status: 'unavailable',
      recentNdvi: null,
      recentNdwi: null,
      recentNbr: null,
      recentSceneDate: null,
      priorNdvi: null,
      priorNdwi: null,
      priorNbr: null,
      priorSceneDate: null,
      ndviDelta: null,
      ndwiDelta: null,
      nbrDelta: null,
      attribution: SEASONAL_ATTRIBUTION,
      unavailableReason: 'invalid_coordinates',
    };
  }

  const searchAndSample =
    deps.searchAndSample ?? deps.searchAndSampleSentinelCog ?? searchAndSampleSentinelCog;
  const nowFn = deps.now ?? (() => new Date());

  const dLat = 40 / 111_320;
  const dLng = 40 / (111_320 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  const bbox: [number, number, number, number] = [
    lon - dLng,
    lat - dLat,
    lon + dLng,
    lat + dLat,
  ];

  const now = nowFn();
  const priorDate = new Date(now.getTime() - SEASONAL_PRIOR_OFFSET_MS);
  const seasonalDeadlineMs = deps.seasonalDeadlineMs ?? DEFAULT_SEASONAL_DEADLINE_MS;
  const seasonalStartMs = Date.now();
  const remainingMs = () => Math.max(0, seasonalDeadlineMs - (Date.now() - seasonalStartMs));
  const signalOpt = deps.signal ? { signal: deps.signal } : {};

  const [recentRes, priorRes] = await Promise.allSettled([
    searchAndSample(
      { bbox, daysLookback: SEASONAL_LOOKBACK_DAYS, maxCloudCover: SEASONAL_MAX_CLOUD_COVER },
      { now: () => now, ...signalOpt, timeoutMs: remainingMs() },
    ),
    searchAndSample(
      { bbox, daysLookback: SEASONAL_LOOKBACK_DAYS, maxCloudCover: SEASONAL_MAX_CLOUD_COVER },
      { now: () => priorDate, ...signalOpt, timeoutMs: remainingMs() },
    ),
  ]);

  const recent = recentRes.status === 'fulfilled' ? recentRes.value : null;
  const prior = priorRes.status === 'fulfilled' ? priorRes.value : null;

  const recentNdvi = recent?.indexComputed ? (recent.ndvi?.mean ?? null) : null;
  const priorNdvi = prior?.indexComputed ? (prior.ndvi?.mean ?? null) : null;
  const recentNdwi = recent?.indexComputed ? (recent.ndwi?.mean ?? null) : null;
  const priorNdwi = prior?.indexComputed ? (prior.ndwi?.mean ?? null) : null;
  const recentNbr = recent?.indexComputed ? (recent.nbr?.mean ?? null) : null;
  const priorNbr = prior?.indexComputed ? (prior.nbr?.mean ?? null) : null;

  const ndviDelta = computeDelta(recentNdvi, priorNdvi);
  const ndwiDelta = computeDelta(recentNdwi, priorNdwi);
  const nbrDelta = computeDelta(recentNbr, priorNbr);

  const hasMeasuredDelta =
    ndviDelta !== null || ndwiDelta !== null || nbrDelta !== null;

  let unavailableReason: string | null = null;
  if (!hasMeasuredDelta) {
    const hasRecentAny =
      recentNdvi !== null || recentNdwi !== null || recentNbr !== null;
    const hasPriorAny =
      priorNdvi !== null || priorNdwi !== null || priorNbr !== null;

    if (hasRecentAny && !hasPriorAny) {
      unavailableReason =
        prior?.indexUnavailableReason ??
        '180-day prior Sentinel-2 window unavailable for seasonal delta comparison.';
    } else if (!hasRecentAny && hasPriorAny) {
      unavailableReason =
        recent?.indexUnavailableReason ??
        'Recent Sentinel-2 window unavailable for seasonal delta comparison.';
    } else if (!hasRecentAny && !hasPriorAny) {
      unavailableReason =
        recent?.indexUnavailableReason ??
        prior?.indexUnavailableReason ??
        'No clear Sentinel-2 pixels available for seasonal comparison.';
    } else {
      unavailableReason =
        'No overlapping Sentinel-2 spectral indices available for seasonal delta comparison.';
    }
  }

  return {
    status: hasMeasuredDelta ? 'measured' : 'unavailable',
    recentNdvi,
    recentNdwi,
    recentNbr,
    recentSceneDate: recent?.acquisitionDate ?? null,
    priorNdvi,
    priorNdwi,
    priorNbr,
    priorSceneDate: prior?.acquisitionDate ?? null,
    ndviDelta,
    ndwiDelta,
    nbrDelta,
    attribution: SEASONAL_ATTRIBUTION,
    unavailableReason,
  };
}

export function createServerDossierEnrichmentHooks(
  deps: ServerDossierEnrichmentDeps = {},
): DossierEnrichmentHooks {
  const nearestFireStationResolver =
    deps.resolveNearestFireStation ??
    deps.findNearestFireStation ??
    resolveNearestFireStation;

  return {
    resolveNearestFireStation: (coords) => nearestFireStationResolver(coords),
    resolveSeasonalSpectralDelta: (coords) =>
      resolveSeasonalSpectralDelta(coords, {
        searchAndSample: deps.searchAndSample ?? deps.searchAndSampleSentinelCog,
        now: deps.now,
        signal: deps.signal,
        seasonalDeadlineMs: deps.seasonalDeadlineMs,
      }),
  };
}
