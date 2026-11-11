/**
 * ============================================================
 * FILE: src/services/rentalService.ts
 * PURPOSE:
 *   Estimates monthly rental value for a CapeWise parcel strictly from
 *   verified nearby comparable rentals when listings exist, returning
 *   'Estimate not available' when comparables are absent.
 *
 * RESPONSIBILITIES:
 *   - Median-based rental estimate from positive nearby ComparableRental
 *     records.
 *   - Fail closed to 'Estimate not available' (null estimate & score)
 *     when no comparable rentals are available.
 *   - Compute a 0-100 confidence score from data volume, recency,
 *     distance, and attribute-similarity proxies.
 *   - Map scores to High/Moderate/Low confidence categories and track
 *     data sources used.
 *
 * ARCHITECTURE ROLE:
 *   Pure analytical utility consumed by property-analysis panels and the
 *   parcel inspector to populate rental-yield fields. Stateless and
 *   deterministic; performs no I/O or state mutation.
 *
 * KEY ELEMENTS:
 *   - calculateRentalEstimate(parcelAreaSqm?, zoning?, municipality?,
 *     propertyType?, bedrooms?, recentRentalsNearby?, municipalValuation?):
 *     RentalEstimateResult.
 *
 * DEPENDENCIES:
 *   - ../types/rental (ComparableRental, RentalEstimateResult,
 *     RentalConfidenceCategory)
 *
 * DATA FLOW:
 *   Input:
 *     Optional parcel attributes (area, zoning, municipality, type,
 *     bedrooms), optional nearby rental comparables, optional municipal
 *     valuation.
 *   Output:
 *     RentalEstimateResult with estimatedMonthlyRent, estimationMethod,
 *     confidenceScore/category, timestamp, and dataSources.
 *
 * CHANGE NOTES:
 *   - 2026-11-11 (Priority 1B Truth Hygiene): Removed the hardcoded 0.07
 *     (7%) valuation-roll yield guess so missing comparables report
 *     'Estimate not available' cleanly.
 *   - Only comparables with monthlyRent > 0 are considered valid.
 *   - The median (not mean) rental is used for the primary estimate.
 *   - Score can be null when no estimate could be produced (method
 *     'Estimate not available').
 *   - propertyType/bedrooms presence boosts the similarity sub-score.
 *
 * AI AGENT NOTES:
 *   - Do not conflate this with valuationService (purchase value vs rental
 *     yield); keep the two services separate.
 *   - Never fabricate rental estimates from hardcoded yield constants when
 *     comparable rental listings are absent.
 * ============================================================
 */

import { ComparableRental, RentalEstimateResult, RentalConfidenceCategory } from '../types/rental';

export function calculateRentalEstimate(
  parcelAreaSqm?: number,
  zoning?: string,
  municipality?: string,
  propertyType?: string,
  bedrooms?: number,
  recentRentalsNearby?: ComparableRental[],
  _municipalValuation?: number
): RentalEstimateResult {
  const timestamp = new Date().toISOString();

  let estimatedRent: number | null = null;
  let method: string;
  let score = 0;
  const sources: string[] = [];

  // Algorithm configuration
  const validRentals = (recentRentalsNearby || []).filter(r => r.monthlyRent > 0);

  if (validRentals.length > 0) {
    // Basic Comparable Similarity Scoring
    // Ideally we filter by propertyType, bedrooms, area similarity here
    const sortedRentals = validRentals.slice().sort((a, b) => a.monthlyRent - b.monthlyRent);
    // Use median for now
    estimatedRent = sortedRentals[Math.floor(sortedRentals.length / 2)].monthlyRent;
    method = 'Comparable Rentals Model';
    sources.push('Local Rental Listings');

    const dataVolumeScore = Math.min((validRentals.length / 5) * 40, 40);
    // Proxy scores
    const recencyScore = 20; 
    const distanceScore = 20;
    const similarityScore = (propertyType || bedrooms) ? 15 : 5;
    
    score = Math.round(dataVolumeScore + recencyScore + distanceScore + similarityScore);
  } else {
    // Missing comparables must fail closed instead of guessing via a hardcoded yield %
    method = 'Estimate not available';
  }

  let category: RentalConfidenceCategory | null = null;
  if (score >= 80) category = 'High';
  else if (score >= 50) category = 'Moderate';
  else if (score > 0) category = 'Low';

  return {
    estimatedMonthlyRent: estimatedRent,
    estimationMethod: method,
    confidenceScore: score > 0 ? score : null,
    confidenceCategory: category,
    estimationTimestamp: timestamp,
    dataSources: sources
  };
}
