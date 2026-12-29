/**
 * ============================================================
 * FILE: src/server/routes/valuationAnomalyScan.ts
 * PURPOSE:
 *   Handler factory for POST /api/valuation/anomaly-scan backed by live
 *   City of Cape Town GV2022 vs GV2025 suburb valuation roll benchmarks
 *   (src/services/suburbRegistryService.ts -> cct-valuations-2022-2025).
 *   Replaces hardcoded sampleParcels and hardcoded 21.5% suburb medians.
 *
 * RESPONSIBILITIES:
 *   - Fetch live CoCT suburb valuation benchmarks via getSuburbList()
 *   - Compute true metro-wide median GV2022 -> GV2025 growth dynamically
 *   - Filter anomalous suburbs exceeding thresholdPercent and compute
 *     benchmark 5-year rates relief via coctFY2025()
 *   - Return matched suburb benchmark and transparent dataset provenance
 *
 * ARCHITECTURE ROLE:
 *   Express route module mounted in server.ts with planningLimiter and
 *   requireAuth(). Supports dependency injection for hermetic unit tests.
 * ============================================================
 */

import type { RequestHandler, Response as ExpressResponse } from 'express';
import { coctFY2025 } from '../../services/municipalRatesService.ts';
import {
  getSuburbList,
  matchSuburbFromList,
} from '../../services/suburbRegistryService.ts';
import type { SuburbListItem } from '../../types/suburb.ts';
import type {
  SuburbAnomalyScanItem,
  SuburbAnomalyScanResult,
  SuburbValuationBenchmark,
} from '../../types/valuationAppeal.ts';

export interface ValuationAnomalyScanDependencies {
  getSuburbList?: () => Promise<SuburbListItem[]>;
  sanitizeAgentText: (value: string, max?: number) => string;
  clampInt: (value: unknown, fallback: number, min: number, max: number) => number;
  planningError: (res: ExpressResponse, err: unknown) => void;
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];
  return Number(median.toFixed(1));
}

function toBenchmark(item: SuburbListItem): SuburbValuationBenchmark {
  const gv2025MedianZar = item.medianValueZar;
  let gv2022MedianZar = item.gv2022MedianValueZar ?? null;
  if (
    gv2022MedianZar === null &&
    gv2025MedianZar !== null &&
    item.valueChangePct !== null &&
    item.valueChangePct > -99
  ) {
    gv2022MedianZar = Math.round(gv2025MedianZar / (1 + item.valueChangePct / 100));
  }

  return {
    suburb: item.suburb,
    gv2022MedianZar,
    gv2025MedianZar,
    medianLandExtentM2: item.medianLandExtentM2 ?? null,
    zarPerSqm: item.zarPerSqm,
    propertyCount: item.propertyCount,
    valueChangePct: item.valueChangePct,
    provenanceBadge: item.provenanceBadge,
    datasetId: 'cct-valuations-2022-2025',
  };
}

export function createValuationAnomalyScanHandler(
  deps: ValuationAnomalyScanDependencies
): RequestHandler {
  const fetchSuburbs = deps.getSuburbList ?? getSuburbList;
  const { sanitizeAgentText, clampInt, planningError } = deps;

  return async (req, res) => {
    try {
      const raw = req.body || {};
      const suburbQuery = sanitizeAgentText(raw.suburb || 'Cape Town Metro', 80).trim();
      const thresholdPercent = clampInt(raw.thresholdPercent, 25, 5, 150);

      const liveSuburbs = await fetchSuburbs();
      if (!Array.isArray(liveSuburbs) || liveSuburbs.length === 0) {
        return res.status(503).json({
          success: false,
          code: 'SUBURB_BENCHMARK_UNAVAILABLE',
          error: 'Live City of Cape Town GV2022–GV2025 suburb valuation benchmarks are temporarily unavailable.',
        });
      }
      const validChanges = liveSuburbs
        .map((s) => s.valueChangePct)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

      const metroMedianGrowthPercent = computeMedian(validChanges);
      const matched = matchSuburbFromList(suburbQuery, liveSuburbs);
      const matchedSuburbBenchmark = matched ? toBenchmark(matched) : null;

      const isMetroWide =
        !suburbQuery ||
        suburbQuery.toLowerCase() === 'cape town metro' ||
        suburbQuery.toLowerCase() === 'all';

      const targetSuburbs = isMetroWide
        ? liveSuburbs
        : matched
          ? [matched]
          : liveSuburbs.filter((s) =>
              s.suburb.toLowerCase().includes(suburbQuery.toLowerCase())
            );

      const anomalies: SuburbAnomalyScanItem[] = [];
      let totalPotentialFiveYearSavingsZar = 0;

      for (const s of targetSuburbs) {
        if (s.valueChangePct === null || !Number.isFinite(s.valueChangePct)) continue;
        const changePercent = Number(s.valueChangePct.toFixed(1));
        const excessOverMetroMedian =
          metroMedianGrowthPercent !== null
            ? Number((changePercent - metroMedianGrowthPercent).toFixed(1))
            : 0;

        if (changePercent >= thresholdPercent) {
          const benchmark = toBenchmark(s);
          let fiveYearSavings = 0;
          if (
            benchmark.gv2022MedianZar &&
            benchmark.gv2025MedianZar &&
            metroMedianGrowthPercent !== null
          ) {
            const currentMatrix = coctFY2025(benchmark.gv2025MedianZar, 'Single Residential 1');
            const benchmarkFairZar = Math.round(
              benchmark.gv2022MedianZar * (1 + metroMedianGrowthPercent / 100)
            );
            const proposedMatrix = coctFY2025(benchmarkFairZar, 'Single Residential 1');
            const monthlySavings = Math.max(
              0,
              currentMatrix.monthlyPropertyRatesZar - proposedMatrix.monthlyPropertyRatesZar
            );
            fiveYearSavings = Math.round(monthlySavings * 12 * 5);
          }

          totalPotentialFiveYearSavingsZar += fiveYearSavings;
          anomalies.push({
            suburb: s.suburb,
            propertyCount: s.propertyCount,
            medianLandExtentM2: benchmark.medianLandExtentM2,
            gv2022MedianZar: benchmark.gv2022MedianZar,
            gv2025MedianZar: benchmark.gv2025MedianZar,
            zarPerSqm: s.zarPerSqm,
            percentageChange: changePercent,
            excessOverMetroMedian,
            anomalySeverity:
              excessOverMetroMedian >= 20 || changePercent >= 45
                ? 'CRITICAL'
                : excessOverMetroMedian >= 10 || changePercent >= 30
                  ? 'HIGH'
                  : 'MODERATE',
            potentialFiveYearSavingsZar: fiveYearSavings,
            provenanceBadge: s.provenanceBadge,
          });
        }
      }

      anomalies.sort((a, b) => b.percentageChange - a.percentageChange);

      const result: SuburbAnomalyScanResult = {
        success: true,
        suburb: suburbQuery || 'Cape Town Metro',
        datasetId: 'cct-valuations-2022-2025',
        provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2022/GV2025',
        scannedSuburbsCount: targetSuburbs.length,
        metroMedianGrowthPercent,
        matchedSuburbBenchmark,
        anomalousCount: anomalies.length,
        totalPotentialFiveYearSavingsZar,
        anomalies: anomalies.slice(0, 50),
      };

      res.json(result);
    } catch (err) {
      planningError(res, err);
    }
  };
}
