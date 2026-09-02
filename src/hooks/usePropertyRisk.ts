/**
 * ============================================================
 * FILE: src/hooks/usePropertyRisk.ts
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
 * FILE: src/hooks/usePropertyRisk.ts
 * PURPOSE:
 *   Memoized hook that computes a property risk assessment from environmental
 *   and regulatory inputs using the riskService.
 *   Returns null when disabled so callers can skip risk computation.
 *
 * RESPONSIBILITIES:
 *   - Compute property risk from flood/coast/zoning/restriction inputs
 *   - Memoize the risk result across input changes
 *
 * ARCHITECTURE ROLE:
 *   Thin analytical wrapper feeding risk scores into property detail views.
 *
 * KEY ELEMENTS:
 *   - usePropertyRisk(props)
 *   - returns PropertyRiskResult | null
 *
 * DEPENDENCIES:
 *   - react (useMemo)
 *   - ../services/riskService (calculatePropertyRisk)
 *   - ../types/risk (PropertyRiskResult)
 *
 * DATA FLOW:
 *   Input:
 *     floodHazardArea, distanceToCoast, zoningCompliance,
 *     planningRestrictions, disabled
 *   Output:
 *     PropertyRiskResult or null
 *
 * CHANGE NOTES:
 *   - planningRestrictions is serialized (JSON.stringify) for deep memo compare
 *
 * AI AGENT NOTES:
 *   - Keep props aligned with calculatePropertyRisk's signature.
 * ============================================================
 */
import { useMemo } from 'react';
import { calculatePropertyRisk } from '../services/riskService';
import { PropertyRiskResult } from '../types/risk';

interface UsePropertyRiskProps {
  floodHazardArea: boolean;
  distanceToCoast: number | null;
  zoningCompliance: boolean | null;
  planningRestrictions: string[];
  disabled?: boolean;
}

export function usePropertyRisk({
  floodHazardArea,
  distanceToCoast,
  zoningCompliance,
  planningRestrictions,
  disabled = false
}: UsePropertyRiskProps): PropertyRiskResult | null {
  
  const riskResult = useMemo(() => {
    if (disabled) return null;
    return calculatePropertyRisk(
      floodHazardArea,
      distanceToCoast,
      zoningCompliance,
      planningRestrictions
    );
  }, [
    floodHazardArea,
    distanceToCoast,
    zoningCompliance,
    JSON.stringify(planningRestrictions),
    disabled
  ]);

  return riskResult;
}
