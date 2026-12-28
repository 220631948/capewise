/**
 * ============================================================
 * FILE: src/services/valuationService.ts
 * PURPOSE:
 *   Estimates a property's market value for CapeWise using a comparable
 *   sales model (median ZAR/sqm from nearby sales applied to parcel area)
 *   with a municipal valuation-roll fallback when comparables are absent.
 *
 * RESPONSIBILITIES:
 *   - Compute a median price-per-square-meter from positive nearby sales.
 *   - Derive estimated value = medianPricePerSqm * parcelAreaSqm.
 *   - Fall back to landValue + improvementValue when no comparable model
 *     applies.
 *   - Score confidence (0-100) from data volume and simplified
 *     recency/distance/similarity proxies.
 *   - Map scores to High/Moderate/Low confidence categories and record the
 *     method used.
 *
 * ARCHITECTURE ROLE:
 *   Pure analytical utility consumed by property-analysis panels and the
 *   parcel inspector to surface valuation estimates. Distinct from
 *   rentalService (rental yield) and from SpatialComputationService's
 *   statutory CoCT rates — this service models market value, not municipal
 *   tariffs. Stateless; no I/O.
 *
 * KEY ELEMENTS:
 *   - calculatePropertyValuation(parcelAreaSqm?, zoning?, municipality?,
 *     recentSalesNearby?, landValue?, improvementValue?): ValuationResult.
 *   - filterAndRankComparables(parcelCoordinates?, parcelAreaSqm?, zoning?,
 *     municipalValuationZar?, allSales?, options?): FilteredComparableAnalysis.
 *
 * DEPENDENCIES:
 *   - @turf/helpers (point), @turf/distance (geodesic distance calculation)
 *   - ../types/valuation (ComparableSale, ComparableFilterOptions, FilteredComparableAnalysis,
 *     ValuationResult, ConfidenceCategory)
 *
 * DATA FLOW:
 *   Input:
 *     Optional parcel area and attributes, optional nearby ComparableSale
 *     records, optional land/improvement roll values.
 *   Output:
 *     ValuationResult with estimatedValue, valuationMethod,
 *     confidenceScore/category, and valuationTimestamp.
 *
 * CHANGE NOTES:
 *   - 2026-11-01 (PERF-005): Turf imports moved off the `@turf/turf` barrel to
 *     `@turf/helpers` + `@turf/distance`. `distance` is bound as `turfDistance`
 *     because a loop-local `let distance` already shadows that name.
 *   - Only sales with price > 0 and areaSqm > 0 count as valid comparables.
 *   - recency/distance/similarity sub-scores are simplified constants, not
 *     computed from real dates/distances.
 *   - Municipal-roll fallback scores a flat 50; comparable model can reach
 *     ~82.5 max given current constants.
 *   - estimatedValue can be null when neither model yields a number.
 *
 * AI AGENT NOTES:
 *   - Do not reuse this for municipal rates (SpatialComputationService) or
 *     rental estimates (rentalService) — each service models a distinct
 *     value.
 *   - If sales dates/coordinates become available, replace the constant
 *     sub-scores with real recency/distance computations.
 *   - P0 TRUST (2026-09-03): CoCT statutory math lives ONLY in
 *     SpatialComputationService.coctFY2025 (FY2025); never hardcode
 *     0.0063/0.0126 or tariff constants here.
 * ============================================================
 */

import { point } from '@turf/helpers';
// Aliased: `distance` is already a mutable loop-local accumulator in
// filterComparableSales, so an unaliased binding would self-reference.
import turfDistance from '@turf/distance';
import {
  ComparableSale,
  ComparableFilterOptions,
  FilteredComparableAnalysis,
  ValuationConfidenceBreakdown,
  ValuationResult,
  ConfidenceCategory
} from '../types/valuation';

export const GV2025_VALUATION_BASE_DATE = '2025-07-01';

function resolveValuationBaseDate(baseDateStr?: string): Date {
  if (baseDateStr) {
    const parsed = new Date(baseDateStr);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return new Date(`${GV2025_VALUATION_BASE_DATE}T00:00:00Z`);
}

function computeRecencyScore(validSales: ComparableSale[], baseDate: Date): number {
  const agesDays: number[] = [];
  for (const s of validSales) {
    const dateStr = s.date || (s as unknown as { saleDate?: string }).saleDate;
    if (!dateStr) continue;
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) continue;
    const ageDays = Math.abs(baseDate.getTime() - d.getTime()) / (24 * 60 * 60 * 1000);
    agesDays.push(ageDays);
  }
  if (agesDays.length === 0) return 0;
  const avgAgeDays = agesDays.reduce((sum, v) => sum + v, 0) / agesDays.length;
  if (avgAgeDays <= 90) return 25;
  if (avgAgeDays <= 180) return 20;
  if (avgAgeDays <= 365) return 15;
  if (avgAgeDays <= 730) return 8;
  return 3;
}

function computeDistanceScore(validSales: ComparableSale[]): number {
  const distances = validSales
    .map((s) => s.distanceMeter)
    .filter((d): d is number => typeof d === 'number' && Number.isFinite(d) && d >= 0);
  if (distances.length === 0) return 0;
  const avgDistance = distances.reduce((sum, v) => sum + v, 0) / distances.length;
  if (avgDistance <= 250) return 20;
  if (avgDistance <= 500) return 15;
  if (avgDistance <= 1000) return 10;
  if (avgDistance <= 2000) return 5;
  return 2;
}

function computeSimilarityScore(
  validSales: ComparableSale[],
  subjectZoning: string | undefined,
  parcelAreaSqm: number
): number {
  const targetZoning = subjectZoning ? subjectZoning.trim().toUpperCase() : '';
  let zoningPointsTotal = 0;
  let areaPointsTotal = 0;

  for (const s of validSales) {
    // Zoning similarity: up to 9 points
    if (targetZoning && s.zoning && s.zoning.trim().length > 0) {
      const saleZoning = s.zoning.trim().toUpperCase();
      if (saleZoning === targetZoning) {
        zoningPointsTotal += 9;
      } else if (saleZoning.startsWith(targetZoning) || targetZoning.startsWith(saleZoning)) {
        zoningPointsTotal += 6;
      } else if (saleZoning.slice(0, 2) === targetZoning.slice(0, 2)) {
        zoningPointsTotal += 3;
      }
    }

    // Area similarity: up to 6 points
    const areaRatioDiff = Math.abs(s.areaSqm - parcelAreaSqm) / Math.max(1, parcelAreaSqm);
    if (areaRatioDiff <= 0.15) {
      areaPointsTotal += 6;
    } else if (areaRatioDiff <= 0.3) {
      areaPointsTotal += 4;
    } else if (areaRatioDiff <= 0.5) {
      areaPointsTotal += 2;
    }
  }

  return Math.round((zoningPointsTotal + areaPointsTotal) / validSales.length);
}

export function calculatePropertyValuation(
  parcelAreaSqm: number | undefined,
  zoning: string | undefined,
  municipality: string | undefined,
  recentSalesNearby: ComparableSale[] | undefined,
  landValue: number | undefined,
  improvementValue: number | undefined,
  valuationBaseDate: string = GV2025_VALUATION_BASE_DATE
): ValuationResult {
  const timestamp = new Date().toISOString();
  const baseDate = resolveValuationBaseDate(valuationBaseDate);

  // Base fallback
  let estimatedValue: number | null = null;
  let method = 'Insufficient Data';
  let score = 0;
  let confidenceBreakdown: ValuationConfidenceBreakdown | null = null;
  
  if (recentSalesNearby && recentSalesNearby.length > 0 && parcelAreaSqm && parcelAreaSqm > 0) {
    // 1. Comparable Sales Model
    const validSales = recentSalesNearby.filter(s => s.price > 0 && s.areaSqm > 0);
    if (validSales.length > 0) {
      const pricesPerSqm = validSales.map(s => s.price / s.areaSqm).sort((a, b) => a - b);
      const medianPricePerSqm = pricesPerSqm[Math.floor(pricesPerSqm.length / 2)];
      
      estimatedValue = medianPricePerSqm * parcelAreaSqm;
      method = 'Comparable Sales Model';
      
      // Calculate confidence 0-100 from actual data volume, recency, proximity, and similarity
      const dataVolumeScore = Math.round(Math.min((validSales.length / 5) * 40, 40)); // 0-40
      const recencyScore = computeRecencyScore(validSales, baseDate); // 0-25
      const distanceScore = computeDistanceScore(validSales); // 0-20
      const similarityScore = computeSimilarityScore(validSales, zoning, parcelAreaSqm); // 0-15
      confidenceBreakdown = {
        dataVolume: dataVolumeScore,
        recency: recencyScore,
        distance: distanceScore,
        similarity: similarityScore,
      };
      score = Math.min(100, Math.round(dataVolumeScore + recencyScore + distanceScore + similarityScore));
    }
  } 

  if (!estimatedValue && landValue) {
    // Fallback Municipal
    estimatedValue = landValue + (improvementValue || 0);
    method = 'Municipal Valuation Roll';
    score = 50; 
  } else if (!estimatedValue) {
    method = 'Estimated value not available';
  }
  
  // Categorize
  let category: ConfidenceCategory | null = null;
  if (score >= 80) category = 'High';
  else if (score >= 50) category = 'Moderate';
  else if (score > 0) category = 'Low';

  return {
    estimatedValue,
    valuationMethod: method,
    confidenceScore: score > 0 ? score : null,
    confidenceCategory: category,
    confidenceBreakdown,
    valuationTimestamp: timestamp
  };
}

/**
 * Filter, distance-weight, and rank comparable sales around a subject parcel.
 * Calculates median ZAR/m², distance-weighted market valuation estimate,
 * and variance percentage against CoCT municipal valuation roll.
 */
export function filterAndRankComparables(
  parcelCoordinates: [number, number] | undefined, // [lng, lat] EPSG:4326
  parcelAreaSqm: number | undefined,
  zoning: string | undefined,
  municipalValuationZar: number | null | undefined,
  allSales: ComparableSale[] | undefined,
  options?: Partial<ComparableFilterOptions>
): FilteredComparableAnalysis {
  const defaultOptions: ComparableFilterOptions = {
    radiusMeters: options?.radiusMeters ?? 500,
    maxRecencyMonths: options?.maxRecencyMonths ?? null,
    sameZoningOnly: options?.sameZoningOnly ?? false,
    valuationBaseDate: options?.valuationBaseDate ?? GV2025_VALUATION_BASE_DATE,
  };

  const sales = allSales || [];
  const totalAvailable = sales.length;

  if (totalAvailable === 0 || !parcelAreaSqm || parcelAreaSqm <= 0) {
    return {
      comparables: [],
      totalAvailable,
      filteredCount: 0,
      medianPricePerSqm: null,
      distanceWeightedValuationZar: null,
      municipalValuationZar: municipalValuationZar ?? null,
      valuationVariancePercent: null,
      confidenceScore: 0,
      confidenceCategory: 'Low'
    };
  }

  const baseDate = resolveValuationBaseDate(defaultOptions.valuationBaseDate);

  // Hoist subject reference point outside the filter loop to eliminate O(N) GeoJSON allocations
  const hasSubjectCoords =
    parcelCoordinates &&
    parcelCoordinates[0] !== 0 &&
    parcelCoordinates[1] !== 0;
  const subjectPoint = hasSubjectCoords ? point(parcelCoordinates!) : null;

  // Pre-calculate latitude-exact bounding box delta limits for fast spatial filtering
  // Uses conservative 110,000 m/deg floor to ensure zero false negatives near radius boundary
  const radiusMeters = defaultOptions.radiusMeters;
  const maxLatDelta = radiusMeters / 110000;
  const latRad = hasSubjectCoords ? Math.abs(parcelCoordinates![1]) * (Math.PI / 180) : 0;
  const maxLngDelta = hasSubjectCoords ? radiusMeters / (110000 * Math.max(0.01, Math.cos(latRad))) : 0;

  // 1. Filter sales using cheap non-spatial predicates & AABB delta guard before Turf distance calculations
  const filtered: ComparableSale[] = [];

  for (const s of sales) {
    // Cheap predicate: valid price and area
    if (!s.price || s.price <= 0 || !s.areaSqm || s.areaSqm <= 0) continue;

    // Cheap predicate: zoning filter
    if (defaultOptions.sameZoningOnly && zoning && s.zoning) {
      const targetZoning = zoning.trim().toUpperCase();
      const saleZoning = s.zoning.trim().toUpperCase();
      if (targetZoning !== saleZoning && !saleZoning.startsWith(targetZoning) && !targetZoning.startsWith(saleZoning)) {
        continue;
      }
    }

    // Cheap predicate: recency filter anchored to valuation base date (default GV2025: 2025-07-01)
    if (defaultOptions.maxRecencyMonths !== null && (s.date || (s as any).saleDate)) {
      const saleDateStr = s.date || (s as any).saleDate;
      const saleDate = new Date(saleDateStr);
      if (!isNaN(saleDate.getTime())) {
        const monthsDiff = Math.abs(
          (baseDate.getUTCFullYear() - saleDate.getUTCFullYear()) * 12 +
          (baseDate.getUTCMonth() - saleDate.getUTCMonth())
        );
        if (monthsDiff > defaultOptions.maxRecencyMonths) continue;
      }
    }

    // Distance calculation with fast AABB delta guard
    let distance = s.distanceMeter;
    if (
      subjectPoint &&
      s.coordinates &&
      s.coordinates[0] !== 0 &&
      s.coordinates[1] !== 0
    ) {
      const dLat = Math.abs(s.coordinates[1] - parcelCoordinates![1]);
      const dLng = Math.abs(s.coordinates[0] - parcelCoordinates![0]);

      if (dLat > maxLatDelta || dLng > maxLngDelta) {
        continue;
      }

      const salePoint = point(s.coordinates);
      distance = Math.round(turfDistance(subjectPoint, salePoint, { units: 'meters' }));
    }

    if (distance > radiusMeters) continue;

    // Preserve updated distance without mutating original input sale object
    filtered.push(distance === s.distanceMeter ? s : { ...s, distanceMeter: distance });
  }

  // Sort by distance meter ascending
  filtered.sort((a, b) => a.distanceMeter - b.distanceMeter);

  if (filtered.length === 0) {
    return {
      comparables: [],
      totalAvailable,
      filteredCount: 0,
      medianPricePerSqm: null,
      distanceWeightedValuationZar: null,
      municipalValuationZar: municipalValuationZar ?? null,
      valuationVariancePercent: null,
      confidenceScore: 0,
      confidenceCategory: 'Low'
    };
  }

  // 2. Median Price / m²
  const unitPrices = filtered.map((s) => s.price / s.areaSqm).sort((a, b) => a - b);
  const mid = Math.floor(unitPrices.length / 2);
  const medianPricePerSqm =
    unitPrices.length % 2 !== 0
      ? unitPrices[mid]
      : (unitPrices[mid - 1] + unitPrices[mid]) / 2;

  // 2b. Hedonic Time-Adjusted Price / m² anchored to valuationBaseDate (default 2025-07-01)
  // 4.5% annual indexation -> 0.375% per month; never compounds past valuationBaseDate
  const timeAdjustedUnitPrices = filtered.map((s) => {
    const rawUnitPrice = s.price / s.areaSqm;
    const saleDateStr = s.date || (s as any).saleDate;
    if (!saleDateStr) return rawUnitPrice;
    const saleDate = new Date(saleDateStr);
    if (isNaN(saleDate.getTime())) return rawUnitPrice;

    const monthsDiff = Math.max(
      0,
      (baseDate.getUTCFullYear() - saleDate.getUTCFullYear()) * 12 +
        (baseDate.getUTCMonth() - saleDate.getUTCMonth())
    );
    // Compound monthly appreciation at 0.375% (4.5% annualized) strictly to valuationBaseDate
    const inflationFactor = Math.pow(1 + 0.045 / 12, monthsDiff);
    return rawUnitPrice * inflationFactor;
  });

  const timeAdjMid = Math.floor(timeAdjustedUnitPrices.length / 2);
  const sortedTimeAdj = [...timeAdjustedUnitPrices].sort((a, b) => a - b);
  const timeAdjustedPricePerSqm =
    sortedTimeAdj.length % 2 !== 0
      ? sortedTimeAdj[timeAdjMid]
      : (sortedTimeAdj[timeAdjMid - 1] + sortedTimeAdj[timeAdjMid]) / 2;

  // 3. Distance-Weighted Price / m²
  let weightedSum = 0;
  let weightTotal = 0;
  for (let i = 0; i < filtered.length; i++) {
    const s = filtered[i];
    const unitPrice = timeAdjustedUnitPrices[i];
    // Weight inversely proportional to distance (min 50m smoothing factor)
    const weight = 1 / (Math.max(s.distanceMeter, 10) + 50);
    weightedSum += unitPrice * weight;
    weightTotal += weight;
  }
  const weightedPricePerSqm = weightTotal > 0 ? weightedSum / weightTotal : timeAdjustedPricePerSqm;
  const distanceWeightedValuationZar = Math.round(weightedPricePerSqm * parcelAreaSqm);

  // Valuation range bands: -8% Low, +8% High
  const valuationRange = {
    lowZar: Math.round(distanceWeightedValuationZar * 0.92),
    expectedZar: distanceWeightedValuationZar,
    highZar: Math.round(distanceWeightedValuationZar * 1.08),
  };

  // 4. Valuation Variance % vs Municipal Roll
  let valuationVariancePercent: number | null = null;
  if (municipalValuationZar && municipalValuationZar > 0 && distanceWeightedValuationZar > 0) {
    valuationVariancePercent = parseFloat(
      (((distanceWeightedValuationZar - municipalValuationZar) / municipalValuationZar) * 100).toFixed(1)
    );
  }

  // 5. Confidence scoring & Five-Tier Letter Grade (A-E)
  const volumeScore = Math.min((filtered.length / 5) * 40, 40);
  const distanceScore = filtered[0].distanceMeter <= 250 ? 30 : filtered[0].distanceMeter <= 500 ? 20 : 10;
  const zoningScore = defaultOptions.sameZoningOnly ? 30 : 15;
  const score = Math.round(volumeScore + distanceScore + zoningScore);

  let category: ConfidenceCategory = 'Low';
  if (score >= 75) category = 'High';
  else if (score >= 45) category = 'Moderate';

  let confidenceGrade: 'A' | 'B' | 'C' | 'D' | 'E' = 'E';
  if (score >= 85) confidenceGrade = 'A';
  else if (score >= 70) confidenceGrade = 'B';
  else if (score >= 55) confidenceGrade = 'C';
  else if (score >= 40) confidenceGrade = 'D';

  return {
    comparables: filtered,
    totalAvailable,
    filteredCount: filtered.length,
    medianPricePerSqm: Math.round(medianPricePerSqm),
    timeAdjustedPricePerSqm: Math.round(timeAdjustedPricePerSqm),
    distanceWeightedValuationZar,
    valuationRange,
    municipalValuationZar: municipalValuationZar ?? null,
    valuationVariancePercent,
    confidenceScore: score,
    confidenceCategory: category,
    confidenceGrade
  };
}
