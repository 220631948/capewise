/**
 * ============================================================
 * FILE: src/services/rentalService.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's services layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/services/rentalService.ts
 * PURPOSE:
 *   Estimates monthly rental value for a CapeWise parcel using a
 *   comparable-rentals model when nearby listings exist, falling back to a
 *   municipal-valuation yield proxy when they do not.
 *
 * RESPONSIBILITIES:
 *   - Median-based rental estimate from positive nearby ComparableRental
 *     records.
 *   - Yield-proxy estimate (7% gross annual yield / 12) from the municipal
 *     valuation roll when no comparables are available.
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
 *   - Only comparables with monthlyRent > 0 are considered valid.
 *   - The median (not mean) rental is used for the primary estimate.
 *   - Score can be null when no estimate could be produced (method
 *     'Estimate not available').
 *   - propertyType/bedrooms presence boosts the similarity sub-score.
 *
 * AI AGENT NOTES:
 *   - Do not conflate this with valuationService (purchase value vs rental
 *     yield); keep the two services separate.
 *   - The 0.07 yield constant is a coarse approximation — callers should
 *     treat confidence 45 as provisional.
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
  municipalValuation?: number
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

  } else if (municipalValuation && municipalValuation > 0) {
    // Yield-based estimate fallback
    // e.g. 7% gross yield roughly, divided by 12 months
    const assumedYieldPercentage = 0.07;
    estimatedRent = Math.round((municipalValuation * assumedYieldPercentage) / 12);
    method = 'Valuation-roll Yield Proxy';
    sources.push('Municipal Valuation Roll');
    
    score = 45; // Low confidence
  } else {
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
