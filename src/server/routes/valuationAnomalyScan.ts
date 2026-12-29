/**
 * ============================================================
 * FILE: src/server/routes/valuationAnomalyScan.ts
 * PURPOSE:
 *   Handler factory for POST /api/valuation/anomaly-scan backed by live
 *   City of Cape Town GV2022/GV2025 suburb valuation roll metrics from
 *   suburbRegistryService.ts. Replaces hardcoded sampleParcels and
 *   hardcoded 21.5% suburb medians with live suburb-level benchmarks
 *   and explicit provenance metadata.
 *
 * RESPONSIBILITIES:
 *   - Query live CoCT suburb roll statistics via injected getSuburbList()
 *   - Match requested suburb (exact then substring) or evaluate metro-wide
 *   - Compute live median GV2022 -> GV2025 growth percentage (never hardcoded)
 *   - Return zero fabricated parcel rows (anomalies: []) with explicit
 *     suburb_aggregate provenance metadata
 *   - Map upstream timeout/unavailability cleanly to 504/502
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Route
 *   registration, planningLimiter, and requireAuth() remain inline in
 *   server.ts to preserve route-auth-parity checks.
 *
 * KEY ELEMENTS:
 *   - ValuationAnomalyScanDependencies
 *   - createValuationAnomalyScanHandler()
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../../types/suburb (SuburbListItem)
 *
 * DATA FLOW:
 *   Input: Authenticated JSON body { suburb?: string, thresholdPercent?: number }
 *   Output: Live suburb roll benchmarks, matched suburb, median growth, provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to eliminate the 7 hardcoded sampleParcels and
 *     hardcoded 21.5% median from POST /api/valuation/anomaly-scan.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { SuburbListItem } from '../../types/suburb.ts';

const COCT_VALUATION_DATASET_ID = 'cct-valuations-2022-2025';
const COCT_VALUATION_SOURCE_LABEL = 'CCT Open Data Portal — municipal valuation roll GV2025';

export interface ValuationAnomalyScanDependencies {
  getSuburbList: () => Promise<SuburbListItem[]>;
  sanitizeAgentText: (value: string, max?: number) => string;
  clampInt: (value: unknown, fallback: number, min: number, max: number) => number;
  planningError: (res: any, err: any) => void;
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, ' ');
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  return Number(raw.toFixed(1));
}

export function createValuationAnomalyScanHandler(
  deps: ValuationAnomalyScanDependencies
): RequestHandler {
  const { getSuburbList, sanitizeAgentText, clampInt, planningError } = deps;

  return async (req, res) => {
    try {
      const raw = req.body || {};
      const suburbQuery = sanitizeAgentText(raw.suburb || 'Cape Town Metro', 80).trim();
      const thresholdPercent = clampInt(raw.thresholdPercent, 25, 5, 150);

      let suburbs: SuburbListItem[];
      try {
        suburbs = await getSuburbList();
      } catch (err) {
        const timedOut = err instanceof Error && err.name === 'TimeoutError';
        return res.status(timedOut ? 504 : 502).json({
          success: false,
          error: timedOut
            ? 'The City of Cape Town valuation roll timed out before responding.'
            : 'The City of Cape Town valuation roll is temporarily unavailable.',
          code: timedOut ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        });
      }

      const isMetroWide =
        !suburbQuery || normalizeName(suburbQuery) === 'cape town metro';
      const queryCandidates = suburbQuery
        .split(',')
        .map((part) => normalizeName(part))
        .filter(Boolean);

      let matchedSuburb: SuburbListItem | null = null;
      let candidateSuburbs: SuburbListItem[] = suburbs;

      if (!isMetroWide) {
        for (const candidate of queryCandidates) {
          const exact = suburbs.find((s) => normalizeName(s.suburb) === candidate);
          if (exact) {
            matchedSuburb = exact;
            break;
          }
        }
        const substringMatches = suburbs.filter((s) => {
          const norm = normalizeName(s.suburb);
          return queryCandidates.some((c) => norm.includes(c) || c.includes(norm));
        });
        if (!matchedSuburb && substringMatches.length > 0) {
          matchedSuburb = substringMatches[0];
        }
        candidateSuburbs = matchedSuburb
          ? [matchedSuburb, ...substringMatches.filter((s) => s.suburb !== matchedSuburb!.suburb)]
          : substringMatches;
      }

      const growthValues = candidateSuburbs
        .map((s) => s.valueChangePct)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

      const medianSuburbGrowthPercent =
        matchedSuburb && typeof matchedSuburb.valueChangePct === 'number'
          ? matchedSuburb.valueChangePct
          : computeMedian(growthValues);

      const exceedingThreshold = candidateSuburbs.filter(
        (s) => typeof s.valueChangePct === 'number' && s.valueChangePct >= thresholdPercent
      );

      const suburbBenchmarks = (isMetroWide ? exceedingThreshold.slice(0, 50) : candidateSuburbs.slice(0, 20)).map(
        (s) => ({
          suburb: s.suburb,
          medianValueZar: s.medianValueZar,
          zarPerSqm: s.zarPerSqm,
          propertyCount: s.propertyCount,
          valueChangePct: s.valueChangePct,
          provenanceBadge: s.provenanceBadge,
        })
      );

      return res.json({
        success: true,
        suburb: matchedSuburb?.suburb || suburbQuery || 'Cape Town Metro',
        thresholdPercent,
        matchedSuburb: matchedSuburb
          ? {
              suburb: matchedSuburb.suburb,
              medianValueZar: matchedSuburb.medianValueZar,
              zarPerSqm: matchedSuburb.zarPerSqm,
              propertyCount: matchedSuburb.propertyCount,
              valueChangePct: matchedSuburb.valueChangePct,
              provenanceBadge: matchedSuburb.provenanceBadge,
            }
          : null,
        suburbBenchmarks,
        scannedSuburbsCount: candidateSuburbs.length,
        anomalousSuburbsCount: exceedingThreshold.length,
        scannedParcelsCount: 0,
        medianSuburbGrowthPercent,
        anomalousCount: 0,
        totalPotentialFiveYearSavingsZar: 0,
        anomalies: [],
        provenance: {
          source: matchedSuburb?.provenanceBadge || COCT_VALUATION_SOURCE_LABEL,
          datasetId: COCT_VALUATION_DATASET_ID,
          granularity: 'suburb_aggregate' as const,
          parcelLevelDataAvailable: false as const,
          retrievedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      planningError(res, err);
    }
  };
}
