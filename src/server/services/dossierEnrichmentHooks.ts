/**
 * ============================================================
 * FILE: src/server/services/dossierEnrichmentHooks.ts
 * PURPOSE:
 *   Shared server-only builder for PropertySpatialContextService enrichment
 *   hooks (nearest CoCT fire station lookup and dual-epoch Sentinel-2 L2A
 *   COG seasonal spectral delta).
 *
 * RESPONSIBILITIES:
 *   - Keep sentinelCogSampler.ts strictly server-only (never imported by client bundles).
 *   - Execute recent and prior Sentinel-2 COG epoch lookups concurrently via Promise.allSettled.
 *   - Isolate single-epoch COG failures so surviving epoch measurements are preserved
 *     with null deltas, populating unavailableReason only when both epochs fail.
 *   - Support optional dependency injection for deterministic unit testing.
 *
 * ARCHITECTURE ROLE:
 *   Server-only enrichment hook factory consumed by POST /api/context/property-dossier
 *   in server.ts and all three MCP dossier entrypoints in src/mcp/capewiseMcpServer.ts.
 *
 * KEY ELEMENTS:
 *   - ServerDossierEnrichmentHooksDeps interface
 *   - createServerDossierEnrichmentHooks(deps?)
 *
 * DEPENDENCIES:
 *   - ../../services/infrastructure/nearestFireStationService.ts (findNearestFireStation)
 *   - ../../services/earthObservation/sentinelCogSampler.ts (searchAndSampleSentinelCog)
 *   - ../../services/PropertySpatialContextService.ts (DossierEnrichmentHooks, SeasonalSpectralDelta)
 *
 * DATA FLOW:
 *   Input:
 *     WGS84 EPSG:4326 [longitude, latitude] coordinates passed into hook callbacks
 *   Output:
 *     NearestFireStationSummary and SeasonalSpectralDelta payloads for PropertySpatialDossier
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted from server.ts inline hooks, switched dual-epoch COG reads
 *     from sequential awaits to concurrent Promise.allSettled, and shared with MCP server.
 *   - 2026-12-31: Added optional AbortSignal and shared 18s seasonalDeadlineMs budget
 *     threading into both concurrent Sentinel-2 COG calls.
 *
 * AI AGENT NOTES:
 *   - Never import this module from browser/React components; it pulls in server-only
 *     geotiff COG sampling code.
 * ============================================================
 */

import { findNearestFireStation } from '../../services/infrastructure/nearestFireStationService.ts';
import { searchAndSampleSentinelCog } from '../../services/earthObservation/sentinelCogSampler.ts';
import type {
  DossierEnrichmentHooks,
  SeasonalSpectralDelta,
} from '../../services/PropertySpatialContextService.ts';

const SENTINEL_COG_ATTRIBUTION =
  'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling';
const DEFAULT_UNAVAILABLE_REASON =
  'No clear Sentinel-2 pixels available for seasonal comparison.';
const PRIOR_EPOCH_OFFSET_MS = 180 * 24 * 3600 * 1000;
export const DEFAULT_SEASONAL_DEADLINE_MS = 18_000;

export interface ServerDossierEnrichmentHooksDeps {
  findNearestFireStation?: typeof findNearestFireStation;
  searchAndSampleSentinelCog?: typeof searchAndSampleSentinelCog;
  now?: () => Date;
  signal?: AbortSignal;
  seasonalDeadlineMs?: number;
}

export function createServerDossierEnrichmentHooks(
  deps: ServerDossierEnrichmentHooksDeps = {},
): DossierEnrichmentHooks {
  const resolveFireStation = deps.findNearestFireStation ?? findNearestFireStation;
  const sampleSentinelCog = deps.searchAndSampleSentinelCog ?? searchAndSampleSentinelCog;
  const getNow = deps.now ?? (() => new Date());
  const seasonalDeadlineMs = deps.seasonalDeadlineMs ?? DEFAULT_SEASONAL_DEADLINE_MS;

  return {
    resolveNearestFireStation: (coords) => resolveFireStation(coords),
    resolveSeasonalSpectralDelta: async (coords): Promise<SeasonalSpectralDelta> => {
      const dLat = 40 / 111_320;
      const dLng = 40 / (111_320 * Math.max(0.1, Math.cos((coords[1] * Math.PI) / 180)));
      const bbox: [number, number, number, number] = [
        coords[0] - dLng,
        coords[1] - dLat,
        coords[0] + dLng,
        coords[1] + dLat,
      ];

      const now = getNow();
      const priorDate = new Date(now.getTime() - PRIOR_EPOCH_OFFSET_MS);
      const seasonalStartMs = Date.now();
      const remainingMs = () => Math.max(0, seasonalDeadlineMs - (Date.now() - seasonalStartMs));
      const signalOpt = deps.signal ? { signal: deps.signal } : {};

      const [recentRes, priorRes] = await Promise.allSettled([
        sampleSentinelCog(
          { bbox, daysLookback: 60, maxCloudCover: 25 },
          { now: () => now, ...signalOpt, timeoutMs: remainingMs() },
        ),
        sampleSentinelCog(
          { bbox, daysLookback: 60, maxCloudCover: 25 },
          { now: () => priorDate, ...signalOpt, timeoutMs: remainingMs() },
        ),
      ]);

      const recent = recentRes.status === 'fulfilled' ? recentRes.value : null;
      const prior = priorRes.status === 'fulfilled' ? priorRes.value : null;

      const recentNdvi = recent?.indexComputed ? recent.ndvi?.mean ?? null : null;
      const priorNdvi = prior?.indexComputed ? prior.ndvi?.mean ?? null : null;
      const recentNdwi = recent?.indexComputed ? recent.ndwi?.mean ?? null : null;
      const priorNdwi = prior?.indexComputed ? prior.ndwi?.mean ?? null : null;
      const recentNbr = recent?.indexComputed ? recent.nbr?.mean ?? null : null;
      const priorNbr = prior?.indexComputed ? prior.nbr?.mean ?? null : null;

      const delta = (a: number | null, b: number | null): number | null =>
        a !== null && b !== null ? Number((a - b).toFixed(4)) : null;

      const anyMeasured =
        recentNdvi !== null ||
        priorNdvi !== null ||
        recentNdwi !== null ||
        priorNdwi !== null ||
        recentNbr !== null ||
        priorNbr !== null;

      return {
        status: anyMeasured ? 'measured' : 'unavailable',
        recentNdvi,
        recentNdwi,
        recentNbr,
        recentSceneDate: recent?.acquisitionDate ?? null,
        priorNdvi,
        priorNdwi,
        priorNbr,
        priorSceneDate: prior?.acquisitionDate ?? null,
        ndviDelta: delta(recentNdvi, priorNdvi),
        ndwiDelta: delta(recentNdwi, priorNdwi),
        nbrDelta: delta(recentNbr, priorNbr),
        attribution: SENTINEL_COG_ATTRIBUTION,
        unavailableReason: anyMeasured
          ? null
          : (recent?.indexUnavailableReason ??
              prior?.indexUnavailableReason ??
              DEFAULT_UNAVAILABLE_REASON),
      };
    },
  };
}
