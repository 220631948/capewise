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
  
  const planningRestrictionsKey = JSON.stringify(planningRestrictions ?? null);

  const riskResult = useMemo(() => {
    if (disabled) return null;
    const parsedRestrictions = JSON.parse(planningRestrictionsKey) ?? undefined;
    return calculatePropertyRisk(
      floodHazardArea,
      distanceToCoast,
      zoningCompliance,
      parsedRestrictions
    );
  }, [
    floodHazardArea,
    distanceToCoast,
    zoningCompliance,
    planningRestrictionsKey,
    disabled
  ]);

  return riskResult;
}
