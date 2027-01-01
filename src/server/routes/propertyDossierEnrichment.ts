/**
 * ============================================================
 * FILE: src/server/routes/propertyDossierEnrichment.ts
 * PURPOSE:
 *   Server-side enrichment hook builder and provenance header resolver for
 *   POST /api/context/property-dossier. Runs recent and 180-day prior
 *   Sentinel-2 COG sampling windows concurrently under a shared request
 *   deadline and AbortSignal so dossiers complete within the 6-second map
 *   drawer budget and cancel upstream work immediately on disconnect.
 *
 * RESPONSIBILITIES:
 *   - Enforce a shared server-side enrichment deadline (< 6,000 ms)
 *   - Propagate request-scoped AbortSignal and remaining timeoutMs to both
 *     findNearestFireStation and searchAndSampleSentinelCog
 *   - Execute recent and 180-day prior Sentinel-2 windows concurrently via
 *     Promise.allSettled with singleWindowOnly: true
 *   - Derive x-capewise-provenance header ('verified-multi-provider',
 *     'partial-multi-provider', or 'degraded-multi-provider') from provenanceTrail
 *
 * ARCHITECTURE ROLE:
 *   Server-only helper imported by server.ts for POST /api/context/property-dossier.
 *
 * KEY ELEMENTS:
 *   - PROPERTY_DOSSIER_ENRICHMENT_BUDGET_MS
 *   - createPropertyDossierEnrichmentHooks()
 *   - resolveDossierProvenanceHeader()
 *
 * DEPENDENCIES:
 *   - ../../services/PropertySpatialContextService
 *   - ../../services/infrastructure/nearestFireStationService
 *   - ../../services/earthObservation/sentinelCogSampler
 *
 * DATA FLOW:
 *   Input: request-scoped AbortSignal, deadline budget, optional injected service functions
 *   Output: DossierEnrichmentHooks and x-capewise-provenance header value
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to parallelize Sentinel-2 COG seasonal delta windows
 *     under a shared 4,500 ms budget with end-to-end AbortSignal propagation
 *     and truthful partial/degraded provenance headers.
 *
 * AI AGENT NOTES:
 *   - Keep PROPERTY_DOSSIER_ENRICHMENT_BUDGET_MS strictly below the 6,000 ms
 *     client abort in PropertySpatialContextCard.tsx.
 * ============================================================
 */

import type {
  DossierEnrichmentHooks,
  DossierProvenanceItem,
  SeasonalSpectralDelta,
} from '../../services/PropertySpatialContextService.ts';
import {
  findNearestFireStation,
  type FindNearestFireStationDeps,
  type NearestFireStationSummary,
} from '../../services/infrastructure/nearestFireStationService.ts';
import {
  searchAndSampleSentinelCog,
  type SentinelCogDeps,
} from '../../services/earthObservation/sentinelCogSampler.ts';
import type {
  SpectralSampleQueryInput,
  SpectralSampleResult,
} from '../../types/earthObservation.ts';

export const PROPERTY_DOSSIER_ENRICHMENT_BUDGET_MS = 4_500;

const SEASONAL_SPECTRAL_ATTRIBUTION =
  'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling';

export interface PropertyDossierEnrichmentOptions {
  signal: AbortSignal;
  budgetMs?: number;
  now?: () => Date;
  findNearestFireStationFn?: (
    coordinates: [number, number],
    deps?: FindNearestFireStationDeps,
  ) => Promise<NearestFireStationSummary>;
  searchAndSampleSentinelCogFn?: (
    query: SpectralSampleQueryInput,
    deps?: SentinelCogDeps,
  ) => Promise<SpectralSampleResult>;
}

function formatSettledRejection(reason: unknown): string {
  if (reason instanceof Error) {
    return reason.message || reason.name || 'unknown_error';
  }
  if (typeof reason === 'string' && reason.trim().length > 0) {
    return reason.trim();
  }
  return 'unknown_error';
}

export function createPropertyDossierEnrichmentHooks(
  options: PropertyDossierEnrichmentOptions,
): DossierEnrichmentHooks {
  const budgetMs = options.budgetMs ?? PROPERTY_DOSSIER_ENRICHMENT_BUDGET_MS;
  const deadlineMs = Date.now() + Math.max(1, Math.floor(budgetMs));
  const getRemainingBudgetMs = (): number => Math.max(0, deadlineMs - Date.now());
  const nowFn = options.now ?? (() => new Date());
  const fireStationFn = options.findNearestFireStationFn ?? findNearestFireStation;
  const cogSamplerFn = options.searchAndSampleSentinelCogFn ?? searchAndSampleSentinelCog;

  return {
    signal: options.signal,
    timeoutMs: budgetMs,
    resolveNearestFireStation: (coords, ctx) => {
      const signal = ctx?.signal ?? options.signal;
      const timeoutMs = getRemainingBudgetMs();
      return fireStationFn(coords, { signal, timeoutMs });
    },
    resolveSeasonalSpectralDelta: async (coords, ctx): Promise<SeasonalSpectralDelta> => {
      const signal = ctx?.signal ?? options.signal;
      if (signal.aborted) {
        const abortErr = new Error('Seasonal spectral delta request aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      const remainingMs = getRemainingBudgetMs();
      if (remainingMs <= 0) {
        const timeoutErr = new Error('Seasonal spectral delta exceeded request budget');
        timeoutErr.name = 'AbortError';
        throw timeoutErr;
      }

      const dLat = 40 / 111_320;
      const dLng = 40 / (111_320 * Math.max(0.1, Math.cos((coords[1] * Math.PI) / 180)));
      const bbox: [number, number, number, number] = [
        coords[0] - dLng,
        coords[1] - dLat,
        coords[0] + dLng,
        coords[1] + dLat,
      ];

      const now = nowFn();
      const priorDate = new Date(now.getTime() - 180 * 24 * 3600 * 1000);
      const query: SpectralSampleQueryInput = {
        bbox,
        daysLookback: 60,
        maxCloudCover: 25,
      };

      const [recentSettled, priorSettled] = await Promise.allSettled([
        cogSamplerFn(query, {
          now: () => now,
          signal,
          timeoutMs: remainingMs,
          singleWindowOnly: true,
        }),
        cogSamplerFn(query, {
          now: () => priorDate,
          signal,
          timeoutMs: remainingMs,
          singleWindowOnly: true,
        }),
      ]);

      if (recentSettled.status === 'rejected' && priorSettled.status === 'rejected') {
        throw recentSettled.reason;
      }

      const recent = recentSettled.status === 'fulfilled' ? recentSettled.value : null;
      const prior = priorSettled.status === 'fulfilled' ? priorSettled.value : null;

      const recentNdvi = recent?.indexComputed ? recent.ndvi?.mean ?? null : null;
      const priorNdvi = prior?.indexComputed ? prior.ndvi?.mean ?? null : null;
      const recentNdwi = recent?.indexComputed ? recent.ndwi?.mean ?? null : null;
      const priorNdwi = prior?.indexComputed ? prior.ndwi?.mean ?? null : null;
      const recentNbr = recent?.indexComputed ? recent.nbr?.mean ?? null : null;
      const priorNbr = prior?.indexComputed ? prior.nbr?.mean ?? null : null;

      const delta = (a: number | null, b: number | null): number | null =>
        a !== null && b !== null ? Number((a - b).toFixed(4)) : null;

      const anyMeasured = recentNdvi !== null || priorNdvi !== null;
      const fallbackReason =
        recent?.indexUnavailableReason ??
        prior?.indexUnavailableReason ??
        (recentSettled.status === 'rejected'
          ? formatSettledRejection(recentSettled.reason)
          : priorSettled.status === 'rejected'
            ? formatSettledRejection(priorSettled.reason)
            : 'No clear Sentinel-2 pixels available for seasonal comparison.');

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
        attribution: SEASONAL_SPECTRAL_ATTRIBUTION,
        unavailableReason: anyMeasured ? null : fallbackReason,
      };
    },
  };
}

export type DossierProvenanceHeaderValue =
  | 'verified-multi-provider'
  | 'partial-multi-provider'
  | 'degraded-multi-provider';

export function resolveDossierProvenanceHeader(
  provenanceTrail: readonly DossierProvenanceItem[],
): DossierProvenanceHeaderValue {
  if (provenanceTrail.length === 0) {
    return 'degraded-multi-provider';
  }
  const unavailableCount = provenanceTrail.filter(
    (item) => item.lifecycleState === 'UNAVAILABLE',
  ).length;
  if (unavailableCount === 0) {
    return 'verified-multi-provider';
  }
  if (unavailableCount === provenanceTrail.length) {
    return 'degraded-multi-provider';
  }
  return 'partial-multi-provider';
}
