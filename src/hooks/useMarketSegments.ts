/**
 * ============================================================
 * FILE: src/hooks/useMarketSegments.ts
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
