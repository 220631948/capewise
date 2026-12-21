/**
 * ============================================================
 * FILE: src/hooks/usePriceForecast.ts
 * PURPOSE:
 *   Memoized hook that produces a property price forecast from transaction
 *   history, valuation, and market context using the forecastService.
 *   Returns null when disabled or when no current valuation is provided.
 *
 * RESPONSIBILITIES:
 *   - Compute price forecast from property inputs
 *   - Memoize the forecast across dependency changes
 *
 * ARCHITECTURE ROLE:
 *   Thin analytical wrapper feeding forecast results into property detail views.
 *
 * KEY ELEMENTS:
 *   - usePriceForecast(props)
 *   - returns PriceForecastResult | null
 *
 * DEPENDENCIES:
 *   - react (useMemo)
 *   - ../services/forecastService (calculatePriceForecast)
 *   - ../types/forecast (PriceForecastResult)
 *
 * DATA FLOW:
 *   Input:
 *     transactions, currentValuation, marketSegment, municipality,
 *     propertyRiskScore, disabled
 *   Output:
 *     PriceForecastResult or null
 *
 * CHANGE NOTES:
 *   - Requires currentValuation; otherwise returns null regardless of inputs.
 *
 * AI AGENT NOTES:
 *   - Keep props aligned with calculatePriceForecast's signature.
 * ============================================================
 */
import { useMemo } from 'react';
import { calculatePriceForecast } from '../services/forecastService';
import { PriceForecastResult } from '../types/forecast';

interface UsePriceForecastProps {
  transactions?: { date: string; price: number; type: string }[];
  currentValuation?: number;
  marketSegment?: string;
  municipality?: string;
  propertyRiskScore?: number;
  disabled?: boolean;
}

export function usePriceForecast({
  transactions,
  currentValuation,
  marketSegment,
  municipality,
  propertyRiskScore,
  disabled,
}: UsePriceForecastProps): PriceForecastResult | null {
  return useMemo(() => {
    if (disabled || !currentValuation) return null;
    return calculatePriceForecast(
      transactions,
      currentValuation,
      marketSegment,
      municipality,
      propertyRiskScore
    );
  }, [transactions, currentValuation, marketSegment, municipality, propertyRiskScore, disabled]);
}
