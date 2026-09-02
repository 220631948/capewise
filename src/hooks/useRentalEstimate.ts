/**
 * ============================================================
 * FILE: src/hooks/useRentalEstimate.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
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
 * FILE: src/hooks/useRentalEstimate.ts
 * PURPOSE:
 *   Memoized hook that computes a rental estimate for a property from parcel
 *   attributes, zoning, and nearby comparable rentals using the rentalService.
 *   Returns null when disabled so callers can skip the computation.
 *
 * RESPONSIBILITIES:
 *   - Compute rental estimate from property + comparable inputs
 *   - Memoize the estimate across dependency changes
 *
 * ARCHITECTURE ROLE:
 *   Thin analytical wrapper feeding rental estimates into property views.
 *
 * KEY ELEMENTS:
 *   - useRentalEstimate(props)
 *   - returns RentalEstimateResult | null
 *
 * DEPENDENCIES:
 *   - react (useMemo)
 *   - ../services/rentalService (calculateRentalEstimate)
 *   - ../types/rental (ComparableRental, RentalEstimateResult)
 *
 * DATA FLOW:
 *   Input:
 *     parcelAreaSqm, zoning, municipality, propertyType, bedrooms,
 *     recentRentalsNearby, municipalValuation, disabled
 *   Output:
 *     RentalEstimateResult or null
 *
 * CHANGE NOTES:
 *   - recentRentalsNearby is serialized for deep memo compare
 *
 * AI AGENT NOTES:
 *   - Keep props aligned with calculateRentalEstimate's signature.
 * ============================================================
 */
import { useMemo } from 'react';
import { calculateRentalEstimate } from '../services/rentalService';
import { ComparableRental, RentalEstimateResult } from '../types/rental';

interface UseRentalEstimateProps {
  parcelAreaSqm?: number;
  zoning?: string;
  municipality?: string;
  propertyType?: string;
  bedrooms?: number;
  recentRentalsNearby?: ComparableRental[];
  municipalValuation?: number;
  disabled?: boolean;
}

export function useRentalEstimate({
  parcelAreaSqm,
  zoning,
  municipality,
  propertyType,
  bedrooms,
  recentRentalsNearby,
  municipalValuation,
  disabled = false
}: UseRentalEstimateProps): RentalEstimateResult | null {
  
  const estimate = useMemo(() => {
    if (disabled) return null;
    
    return calculateRentalEstimate(
      parcelAreaSqm,
      zoning,
      municipality,
      propertyType,
      bedrooms,
      recentRentalsNearby,
      municipalValuation
    );
  }, [
    parcelAreaSqm,
    zoning,
    municipality,
    propertyType,
    bedrooms,
    JSON.stringify(recentRentalsNearby || []), 
    municipalValuation,
    disabled
  ]);

  return estimate;
}
