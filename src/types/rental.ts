/**
 * ============================================================
 * FILE: src/types/rental.ts
 * PURPOSE:
 *   Defines contracts for rental estimation — comparable rental records
 *   and the resulting monthly-rent estimate with confidence metadata.
 *
 * RESPONSIBILITIES:
 *   - Shape comparable rentals, confidence classification, and the result.
 *
 * ARCHITECTURE ROLE:
 *   Produced by src/services/rentalService.ts, loaded via
 *   src/hooks/useRentalEstimate.ts, and rendered by
 *   src/components/rentals/RentalEstimatePanel.tsx.
 *
 * KEY ELEMENTS:
 *   - ComparableRental (monthlyRent, propertyType, bedrooms, areaSqm,
 *     date, distanceMeter)
 *   - RentalConfidenceCategory ('High' | 'Moderate' | 'Low')
 *   - RentalEstimateResult (estimatedMonthlyRent, estimationMethod,
 *     confidenceScore, confidenceCategory, estimationTimestamp,
 *     dataSources)
 *
 * DEPENDENCIES:
 *   - none (self-contained)
 *
 * DATA FLOW:
 *   Input:
 *     rentalService gathers nearby comparable rentals and computes the estimate.
 *   Output:
 *     useRentalEstimate supplies the result to RentalEstimatePanel.
 *
 * CHANGE NOTES:
 *   - Core result fields are nullable to represent failed/insufficient
 *     estimation — do not make them required.
 *   - Confidence category union drives badge styling.
 *
 * AI AGENT NOTES:
 *   - monthlyRent is in ZAR; distanceMeter is distance from the subject.
 *   - Do not duplicate rental types in the service or panel.
 * ============================================================
 */
export interface ComparableRental {
  id: string;
  monthlyRent: number;
  propertyType?: string;
  bedrooms?: number;
  areaSqm?: number;
  date: string;
  distanceMeter: number;
}

export type RentalConfidenceCategory = 'High' | 'Moderate' | 'Low';

export interface RentalEstimateResult {
  estimatedMonthlyRent: number | null;
  estimationMethod: string;
  confidenceScore: number | null;
  confidenceCategory: RentalConfidenceCategory | null;
  estimationTimestamp: string;
  dataSources: string[];
}
