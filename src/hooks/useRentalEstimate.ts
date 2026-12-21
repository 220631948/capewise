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
  
  const recentRentalsKey = JSON.stringify(recentRentalsNearby || []);

  const estimate = useMemo(() => {
    if (disabled) return null;
    const parsedRentals = JSON.parse(recentRentalsKey);
    
    return calculateRentalEstimate(
      parcelAreaSqm,
      zoning,
      municipality,
      propertyType,
      bedrooms,
      parsedRentals,
      municipalValuation
    );
  }, [
    parcelAreaSqm,
    zoning,
    municipality,
    propertyType,
    bedrooms,
    recentRentalsKey,
    municipalValuation,
    disabled
  ]);

  return estimate;
}
