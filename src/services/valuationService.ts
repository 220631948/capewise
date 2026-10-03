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
 *   - @turf/turf (geodesic distance calculation)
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

import * as turf from '@turf/turf';
import {
  ComparableSale,
  ComparableFilterOptions,
  FilteredComparableAnalysis,
  ValuationResult,
  ConfidenceCategory
} from '../types/valuation';

export function calculatePropertyValuation(
  parcelAreaSqm: number | undefined,
  zoning: string | undefined,
  municipality: string | undefined,
  recentSalesNearby: ComparableSale[] | undefined,
  landValue: number | undefined,
  improvementValue: number | undefined
): ValuationResult {
  const timestamp = new Date().toISOString();

  // Base fallback
  let estimatedValue: number | null = null;
  let method = 'Insufficient Data';
  let score = 0;
  
  if (recentSalesNearby && recentSalesNearby.length > 0 && parcelAreaSqm && parcelAreaSqm > 0) {
    // 1. Comparable Sales Model
    const validSales = recentSalesNearby.filter(s => s.price > 0 && s.areaSqm > 0);
    if (validSales.length > 0) {
      const pricesPerSqm = validSales.map(s => s.price / s.areaSqm).sort((a, b) => a - b);
      const medianPricePerSqm = pricesPerSqm[Math.floor(pricesPerSqm.length / 2)];
      
      estimatedValue = medianPricePerSqm * parcelAreaSqm;
      method = 'Comparable Sales Model';
      
      // Calculate confidence 0-100
      const dataVolumeScore = Math.min((validSales.length / 5) * 40, 40); // 5+ sales = 40%
      const recencyScore = 25; // simplified, normally calculated on dates
      const distanceScore = 20; // simplified, normally computed on distance
      const similarityScore = 15; // simplified
      score = Math.round(dataVolumeScore + recencyScore + distanceScore + (similarityScore * 0.5));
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
    sameZoningOnly: options?.sameZoningOnly ?? false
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

  const now = new Date();

  // Hoist subject reference point outside the filter loop to eliminate O(N) GeoJSON allocations
  const hasSubjectCoords =
    parcelCoordinates &&
    parcelCoordinates[0] !== 0 &&
    parcelCoordinates[1] !== 0;
  const subjectPoint = hasSubjectCoords ? turf.point(parcelCoordinates!) : null;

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

    // Cheap predicate: recency filter
    if (defaultOptions.maxRecencyMonths !== null && (s.date || (s as any).saleDate)) {
      const saleDateStr = s.date || (s as any).saleDate;
      const saleDate = new Date(saleDateStr);
      if (!isNaN(saleDate.getTime())) {
        const monthsDiff =
          (now.getFullYear() - saleDate.getFullYear()) * 12 +
          (now.getMonth() - saleDate.getMonth());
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

      const salePoint = turf.point(s.coordinates);
      distance = Math.round(turf.distance(subjectPoint, salePoint, { units: 'meters' }));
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

  // 3. Distance-Weighted Price / m²
  let weightedSum = 0;
  let weightTotal = 0;
  for (const s of filtered) {
    const unitPrice = s.price / s.areaSqm;
    // Weight inversely proportional to distance (min 50m smoothing factor)
    const weight = 1 / (Math.max(s.distanceMeter, 10) + 50);
    weightedSum += unitPrice * weight;
    weightTotal += weight;
  }
  const weightedPricePerSqm = weightTotal > 0 ? weightedSum / weightTotal : medianPricePerSqm;
  const distanceWeightedValuationZar = Math.round(weightedPricePerSqm * parcelAreaSqm);

  // 4. Valuation Variance % vs Municipal Roll
  let valuationVariancePercent: number | null = null;
  if (municipalValuationZar && municipalValuationZar > 0 && distanceWeightedValuationZar > 0) {
    valuationVariancePercent = parseFloat(
      (((distanceWeightedValuationZar - municipalValuationZar) / municipalValuationZar) * 100).toFixed(1)
    );
  }

  // 5. Confidence scoring
  const volumeScore = Math.min((filtered.length / 5) * 40, 40);
  const distanceScore = filtered[0].distanceMeter <= 250 ? 30 : filtered[0].distanceMeter <= 500 ? 20 : 10;
  const zoningScore = defaultOptions.sameZoningOnly ? 30 : 15;
  const score = Math.round(volumeScore + distanceScore + zoningScore);

  let category: ConfidenceCategory = 'Low';
  if (score >= 75) category = 'High';
  else if (score >= 45) category = 'Moderate';

  return {
    comparables: filtered,
    totalAvailable,
    filteredCount: filtered.length,
    medianPricePerSqm: Math.round(medianPricePerSqm),
    distanceWeightedValuationZar,
    municipalValuationZar: municipalValuationZar ?? null,
    valuationVariancePercent,
    confidenceScore: score,
    confidenceCategory: category
  };
}
