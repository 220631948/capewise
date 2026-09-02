/**
 * ============================================================
 * FILE: src/hooks/usePriceForecast.ts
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
  disabled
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
