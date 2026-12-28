/**
 * ============================================================
 * FILE: src/server/services/portfolioAnomalyScanService.ts
 * PURPOSE:
 *   Server-side portfolio valuation anomaly scanner for MPRA Section 49
 *   objection screening. Replaces the static 7-parcel sample array in
 *   POST /api/valuation/anomaly-scan with authenticated evaluation of up
 *   to 500 caller-supplied enriched portfolio parcels.
 *
 * RESPONSIBILITIES:
 *   - Enforce 1..500 parcel batch limits and EPSG:4326 [lng, lat]
 *     coordinate validation (rejecting Null Island [0,0]).
 *   - Compute dynamic suburb/portfolio median GV2022 -> GV2025 growth.
 *   - Compute promulgated sliding-scale rates and post-SAPOA interim
 *     uniform rates exclusively through calculateDualModelMunicipalRates()
 *     (which delegates to coctFY2025()).
 *   - Mark unvalued parcels as UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED
 *     without fabricating valuations.
 *   - Return per-erf objection viability, severity, and five-year
 *     potential municipal rates savings.
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service mounted by POST /api/valuation/anomaly-scan in
 *   server.ts and unit-tested directly without external network calls.
 *
 * KEY ELEMENTS:
 *   - MAX_ANOMALY_SCAN_PARCELS (500)
 *   - scanPortfolioValuationAnomalies(options)
 *
 * DEPENDENCIES:
 *   - ../../utils/municipalRatesCalculator.ts (calculateDualModelMunicipalRates, SAPOA_JUDICIAL_NOTICE)
 *   - ../../utils/coordinateGuards.ts (isValidLngLat)
 *   - ../../types/valuationAppeal.ts (PortfolioAnomalyParcelInput, SuburbAnomalyScanResult)
 *
 * DATA FLOW:
 *   Input: Array of up to 500 PortfolioAnomalyParcelInput + thresholdPercent
 *   Output: SuburbAnomalyScanResult with per-erf anomalies and 5-year savings
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation replacing static 7-parcel sample array.
 *
 * AI AGENT NOTES:
 *   - All statutory rates math MUST delegate to calculateDualModelMunicipalRates() / coctFY2025().
 *   - Never fabricate valuations; exclude unvalued rows from anomaly totals.
 * ============================================================
 */

import {
  calculateDualModelMunicipalRates,
  SAPOA_JUDICIAL_NOTICE,
} from '../../utils/municipalRatesCalculator.ts';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '../../utils/coordinateGuards.ts';
import type {
  AnomalySeverity,
  PortfolioAnomalyParcelInput,
  SuburbAnomalyScanItem,
  SuburbAnomalyScanResult,
} from '../../types/valuationAppeal.ts';

export const MAX_ANOMALY_SCAN_PARCELS = 500;

export interface PortfolioAnomalyScanOptions {
  parcels: PortfolioAnomalyParcelInput[];
  suburb?: string;
  thresholdPercent?: number;
  medianSuburbGrowthPercent?: number;
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return Number(sorted[mid].toFixed(1));
  }
  return Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1));
}

function classifyAppealViability(
  excessOverMedian: number,
  fiveYearSavingsZar: number,
): 'HIGH' | 'MODERATE' | 'LOW' | 'UNLIKELY' {
  if (excessOverMedian >= 20 || fiveYearSavingsZar >= 50_000) return 'HIGH';
  if (excessOverMedian >= 10 || fiveYearSavingsZar >= 20_000) return 'MODERATE';
  if (excessOverMedian > 0 && fiveYearSavingsZar > 0) return 'LOW';
  return 'UNLIKELY';
}

function classifySeverity(excessOverMedian: number, changePercent: number): AnomalySeverity {
  if (excessOverMedian >= 20 || changePercent >= 45) return 'CRITICAL';
  if (excessOverMedian >= 10 || changePercent >= 30) return 'HIGH';
  if (excessOverMedian > 0) return 'MODERATE';
  return 'NORMAL';
}

/**
 * Evaluates a caller-supplied portfolio of up to 500 parcels for municipal
 * valuation anomalies and MPRA Section 49 five-year rates savings.
 */
export function scanPortfolioValuationAnomalies(
  options: PortfolioAnomalyScanOptions,
): SuburbAnomalyScanResult {
  const { parcels } = options;
  if (!Array.isArray(parcels) || parcels.length === 0) {
    throw new Error('At least one parcel is required for portfolio anomaly scanning.');
  }
  if (parcels.length > MAX_ANOMALY_SCAN_PARCELS) {
    throw new Error(`Maximum ${MAX_ANOMALY_SCAN_PARCELS} parcels allowed per anomaly scan.`);
  }

  const thresholdPercent = Math.max(5, Math.min(150, Math.round(options.thresholdPercent ?? 25)));
  const fallbackSuburb = (options.suburb || 'Portfolio Batch').trim() || 'Portfolio Batch';

  // Compute observed GV2022 -> GV2025 percentage changes across parcels with both positive rolls
  const growthRates: number[] = [];
  let valuedParcelsCount = 0;
  let unvaluedParcelsCount = 0;

  for (const p of parcels) {
    const gv2025 = typeof p.gv2025ValuationZar === 'number' && Number.isFinite(p.gv2025ValuationZar) && p.gv2025ValuationZar > 0
      ? p.gv2025ValuationZar
      : null;
    const gv2022 = typeof p.gv2022ValuationZar === 'number' && Number.isFinite(p.gv2022ValuationZar) && p.gv2022ValuationZar > 0
      ? p.gv2022ValuationZar
      : null;

    if (gv2025 !== null) {
      valuedParcelsCount += 1;
      if (gv2022 !== null) {
        growthRates.push(((gv2025 - gv2022) / gv2022) * 100);
      }
    } else {
      unvaluedParcelsCount += 1;
    }
  }

  const medianSuburbGrowth =
    typeof options.medianSuburbGrowthPercent === 'number' && Number.isFinite(options.medianSuburbGrowthPercent)
      ? Number(options.medianSuburbGrowthPercent.toFixed(1))
      : growthRates.length > 0
        ? computeMedian(growthRates)
        : 0;

  const anomalies: SuburbAnomalyScanItem[] = [];
  let totalPotentialFiveYearSavingsZar = 0;

  for (const p of parcels) {
    const gv2025 = typeof p.gv2025ValuationZar === 'number' && Number.isFinite(p.gv2025ValuationZar) && p.gv2025ValuationZar > 0
      ? p.gv2025ValuationZar
      : null;
    const gv2022 = typeof p.gv2022ValuationZar === 'number' && Number.isFinite(p.gv2022ValuationZar) && p.gv2022ValuationZar > 0
      ? p.gv2022ValuationZar
      : null;

    // Never fabricate valuations: skip unvalued parcels or parcels without prior GV2022 roll comparison
    if (gv2025 === null || gv2022 === null) {
      continue;
    }

    const changePercent = Number((((gv2025 - gv2022) / gv2022) * 100).toFixed(1));
    const excess = Number((changePercent - medianSuburbGrowth).toFixed(1));

    if (changePercent < thresholdPercent) {
      continue;
    }

    const zoningCode = (p.zoning || 'SR1').trim() || 'SR1';
    const currentDual = calculateDualModelMunicipalRates({
      valuationZar: gv2025,
      zoningCode,
    });
    const currentMonthlyRates = currentDual.promulgatedModel.monthlyRatesZar ?? 0;

    // Benchmark fair market value against observed median growth (or 0% if median is negative)
    const benchmarkGrowth = Math.max(0, Math.min(medianSuburbGrowth, changePercent));
    const fairMarketZar = Math.round(gv2022 * (1 + benchmarkGrowth / 100));
    const proposedDual = calculateDualModelMunicipalRates({
      valuationZar: fairMarketZar,
      zoningCode,
    });
    const proposedMonthlyRates = proposedDual.promulgatedModel.monthlyRatesZar ?? 0;

    const monthlySavings = Math.max(0, Math.round(currentMonthlyRates - proposedMonthlyRates));
    const annualSavings = monthlySavings * 12;
    const fiveYearSavings = Math.round(monthlySavings * 12 * 5);
    totalPotentialFiveYearSavingsZar += fiveYearSavings;

    const validCoords: [number, number] | null =
      Array.isArray(p.coordinates) &&
      p.coordinates.length === 2 &&
      isValidLngLat(p.coordinates[0], p.coordinates[1], NULL_ISLAND_EPSILON_1E4)
        ? [p.coordinates[0], p.coordinates[1]]
        : null;

    const suburbLabel = (p.suburb || fallbackSuburb).trim() || fallbackSuburb;
    const addressLabel = (p.address || `Erf ${p.erfNumber}, ${suburbLabel}`).trim();
    const annualDeltaZar =
      currentDual.promulgatedModel.annualRatesZar !== null &&
      currentDual.interimUniformModel.annualRatesZar !== null
        ? Math.round(
            currentDual.promulgatedModel.annualRatesZar -
              currentDual.interimUniformModel.annualRatesZar,
          )
        : null;

    anomalies.push({
      erfNumber: String(p.erfNumber).trim(),
      address: addressLabel,
      suburb: suburbLabel,
      zoning: zoningCode,
      extentM2:
        typeof p.extentM2 === 'number' && Number.isFinite(p.extentM2) && p.extentM2 > 0
          ? p.extentM2
          : null,
      gv2022ValuationZar: gv2022,
      gv2025ValuationZar: gv2025,
      valuationStatus: currentDual.valuationStatus,
      percentageChange: changePercent,
      excessOverSuburbMedian: excess,
      anomalySeverity: classifySeverity(excess, changePercent),
      appealViability: classifyAppealViability(excess, fiveYearSavings),
      promulgatedMonthlyRatesZar: currentDual.promulgatedModel.monthlyRatesZar,
      interimUniformMonthlyRatesZar: currentDual.interimUniformModel.monthlyRatesZar,
      annualRatesDeltaZar: annualDeltaZar,
      potentialMonthlySavingsZar: monthlySavings,
      potentialAnnualSavingsZar: annualSavings,
      potentialFiveYearSavingsZar: fiveYearSavings,
      coordinates: validCoords,
    });
  }

  // Rank highest 5-year savings first for rates consultants
  anomalies.sort((a, b) => b.potentialFiveYearSavingsZar - a.potentialFiveYearSavingsZar);

  return {
    success: true,
    suburb: fallbackSuburb,
    scannedParcelsCount: parcels.length,
    valuedParcelsCount,
    unvaluedParcelsCount,
    medianSuburbGrowthPercent: medianSuburbGrowth,
    anomalousCount: anomalies.length,
    totalPotentialFiveYearSavingsZar,
    sapoaLitigationNotice: SAPOA_JUDICIAL_NOTICE,
    anomalies,
  };
}
