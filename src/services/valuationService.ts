/**
 * ============================================================
 * FILE: src/services/valuationService.ts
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
 *
 * DEPENDENCIES:
 *   - ../types/valuation (ComparableSale, ValuationResult,
 *     ConfidenceCategory)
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
 * ============================================================
 */

import { ComparableSale, ValuationResult, ConfidenceCategory } from '../types/valuation';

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
