/**
 * ============================================================
 * FILE: src/hooks/useMarketSegments.ts
 * PURPOSE:
 *   Memoized hook that classifies a property into a market segment using the
 *   segmentService.
 *   Returns null when disabled or inputs are missing so callers can degrade
 *   gracefully.
 *
 * RESPONSIBILITIES:
 *   - Compute market segment classification from property inputs
 *   - Memoize the result across input changes
 *
 * ARCHITECTURE ROLE:
 *   Thin analytical wrapper feeding market-segment labels into property views.
 *
 * KEY ELEMENTS:
 *   - useMarketSegments(props)
 *   - returns MarketSegmentResult | null
 *
 * DEPENDENCIES:
 *   - react (useMemo)
 *   - ../services/segmentService (determineMarketSegment)
 *   - ../types/segment (MarketSegmentResult)
 *
 * DATA FLOW:
 *   Input:
 *     areaSqm, zoning, distanceToCoast, valuation, municipality, disabled
 *   Output:
 *     MarketSegmentResult or null
 *
 * CHANGE NOTES:
 *   - disabled=true short-circuits computation and returns null.
 *
 * AI AGENT NOTES:
 *   - Keep props in sync with determineMarketSegment's signature.
 * ============================================================
 */
import { useMemo } from 'react';
import { determineMarketSegment } from '../services/segmentService';
import { MarketSegmentResult } from '../types/segment';

interface UseMarketSegmentsProps {
  areaSqm?: number;
  zoning?: string;
  distanceToCoast?: number | null;
  valuation?: number;
  municipality?: string;
  disabled?: boolean;
}

export function useMarketSegments({
  areaSqm,
  zoning,
  distanceToCoast,
  valuation,
  municipality,
  disabled
}: UseMarketSegmentsProps): MarketSegmentResult | null {
  return useMemo(() => {
    if (disabled) return null;
    return determineMarketSegment(areaSqm, zoning, distanceToCoast, valuation, municipality);
  }, [
    areaSqm,
    zoning,
    distanceToCoast,
    valuation,
    municipality,
    disabled
  ]);
}
