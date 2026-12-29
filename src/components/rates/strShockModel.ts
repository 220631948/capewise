/**
 * ============================================================
 * FILE: src/components/rates/strShockModel.ts
 * PURPOSE:
 *   Pure calculation and indicative Single Residential 1 (SR1) DMS 2015
 *   compliance band helpers for the short-term rental (STR) reclassification
 *   shock comparison inside RatesCalculatorPanel.
 *
 * RESPONSIBILITIES:
 *   - Delegate Residential and Commercial FY2026/27 rates schedules to
 *     canonical computeCoctRates() and compute monthly/annual deltas plus
 *     R620,000 residential exemption loss.
 *   - Evaluate indicative SR1 room-threshold pathways from
 *     DMS_2015_RULES_MATRIX.SR1 (1-3 resident B&B, 4-6 Section 42(i)
 *     Consent Use, >6 Section 42(a) Rezoning or Departure).
 *   - Surface canonical STATUTORY_DISCLAIMER and computeCoctRates()
 *     advisory/0% VAT disclaimers without raw section symbols.
 *
 * ARCHITECTURE ROLE:
 *   Pure domain helper consumed by RatesCalculatorPanel.tsx.
 *
 * KEY ELEMENTS:
 *   - computeStrShockComparison()
 *   - evaluateSr1StrComplianceBand()
 *
 * DEPENDENCIES:
 *   - @/services/municipalRatesService (computeCoctRates, COCT_POST_SAPOA_2026_27_FACTORS)
 *   - @/services/permitwise/dms2015RulesMatrix (DMS_2015_RULES_MATRIX, STATUTORY_DISCLAIMER)
 *   - @/components/property/coctUtilityTariffs (CoctWaterMeterSizeMm)
 *   - @/config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *
 * DATA FLOW:
 *   Input: marketValueZar, meterSizeMm, includeFixedUtilities, guestRooms, residentOperator
 *   Output: Residential vs Commercial FY2026/27 delta struct and indicative SR1 pathway
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for STR rates-shock comparison mode on /rates.
 *   - 2026-12-29: Switched CoCT rates import to Turf-free municipalRatesService
 *     so RatesCalculatorPage excludes vendor-turf from its static chunk graph.
 *
 * AI AGENT NOTES:
 *   - Never hardcode rate factors; always delegate to computeCoctRates().
 *   - Spell out statutory sections in plain English (no raw section symbols).
 * ============================================================
 */

import {
  COCT_POST_SAPOA_2026_27_FACTORS,
  computeCoctRates,
  type ComputeCoctRatesResult,
} from '@/services/municipalRatesService';
import {
  DMS_2015_RULES_MATRIX,
  STATUTORY_DISCLAIMER,
} from '@/services/permitwise/dms2015RulesMatrix';
import type { CoctWaterMeterSizeMm } from '@/components/property/coctUtilityTariffs';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';

export interface StrShockComparisonInput {
  marketValueZar: number;
  meterSizeMm?: CoctWaterMeterSizeMm;
  includeFixedUtilities?: boolean;
}

export interface StrShockComparisonResult {
  residential: ComputeCoctRatesResult;
  commercial: ComputeCoctRatesResult;
  monthlyDeltaZar: number;
  annualDeltaZar: number;
  exemptionLossZar: number;
  baseFactorMultiplier: number;
  effectiveBillMultiplier: number | null;
  disclaimers: string[];
}

export type Sr1ComplianceBandTier =
  | 'ADDITIONAL_USE'
  | 'CONSENT_REQUIRED'
  | 'REZONING_OR_DEPARTURE';

export interface Sr1StrComplianceBand {
  tier: Sr1ComplianceBandTier;
  severity: 'info' | 'warning' | 'error';
  headline: string;
  statutoryPathway: string;
  policyReference: string;
  summary: string;
  bnbMaxRooms: number;
  guestHouseMaxRooms: number;
  disclaimer: string;
}

/**
 * Computes side-by-side Residential vs Commercial FY2026/27 post-SAPOA
 * municipal rates using canonical computeCoctRates().
 */
export function computeStrShockComparison(
  input: StrShockComparisonInput
): StrShockComparisonResult {
  const shared = {
    marketValueZar: input.marketValueZar,
    meterSizeMm: input.meterSizeMm ?? 15,
    includeFixedUtilities: input.includeFixedUtilities ?? false,
    annexure6FixedVerified: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  };

  const residential = computeCoctRates({
    ...shared,
    category: 'residential',
  });
  const commercial = computeCoctRates({
    ...shared,
    category: 'commercial',
  });

  const monthlyDeltaZar = commercial.monthlyRatesZar - residential.monthlyRatesZar;
  const annualDeltaZar = commercial.annualRatesZar - residential.annualRatesZar;
  const exemptionLossZar = Math.max(0, residential.exemptValueZar - commercial.exemptValueZar);
  const baseFactorMultiplier =
    COCT_POST_SAPOA_2026_27_FACTORS.commercial / COCT_POST_SAPOA_2026_27_FACTORS.residential;
  const effectiveBillMultiplier =
    residential.annualRatesZar > 0
      ? commercial.annualRatesZar / residential.annualRatesZar
      : null;

  const mergedDisclaimers = Array.from(
    new Set([...residential.disclaimers, ...commercial.disclaimers])
  );

  return {
    residential,
    commercial,
    monthlyDeltaZar,
    annualDeltaZar,
    exemptionLossZar,
    baseFactorMultiplier,
    effectiveBillMultiplier,
    disclaimers: mergedDisclaimers,
  };
}

/**
 * Evaluates indicative Single Residential 1 (SR1) DMS 2015 room-scale
 * pathways directly from DMS_2015_RULES_MATRIX.SR1.
 */
export function evaluateSr1StrComplianceBand(
  guestRooms: number,
  residentOperator: boolean
): Sr1StrComplianceBand {
  const sr1 = DMS_2015_RULES_MATRIX.SR1;
  const bnbRule = sr1.additionalUses.find(
    (u) => u.useName === 'Bed and breakfast establishment'
  );
  const guestHouseRule = sr1.consentUses.find((u) => u.useName === 'Guest house');

  const bnbMaxRooms =
    bnbRule?.scaleConditions?.find((c) => c.metric === 'guest_rooms')?.max ?? 3;
  const guestHouseMaxRooms =
    guestHouseRule?.scaleConditions?.find((c) => c.metric === 'guest_rooms')?.max ?? 6;

  const bnbCitation = bnbRule?.sectionReference ?? 'CoCT MPBL Item 21(b)';
  const guestHouseCitation = guestHouseRule?.sectionReference ?? 'CoCT MPBL Item 21(c)';
  const consentApplicationType =
    guestHouseRule?.applicationType ?? 'Section 42(i) Consent Use';

  const normalizedRooms = Math.max(1, Math.floor(Number.isFinite(guestRooms) ? guestRooms : 1));

  if (normalizedRooms <= bnbMaxRooms && residentOperator) {
    return {
      tier: 'ADDITIONAL_USE',
      severity: 'info',
      headline: `Indicative SR1 Additional Use: Bed and breakfast establishment (1 to ${bnbMaxRooms} rooms, resident operator)`,
      statutoryPathway: 'Additional Use (Resident Bed and Breakfast)',
      policyReference: bnbCitation,
      summary: `Up to ${bnbMaxRooms} guest bedrooms (maximum 6 paying guests) where the operator resides on the property is an Additional Use under Single Residential 1 (${bnbCitation}), subject to municipal compliance conditions.`,
      bnbMaxRooms,
      guestHouseMaxRooms,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  if (normalizedRooms <= bnbMaxRooms && !residentOperator) {
    return {
      tier: 'CONSENT_REQUIRED',
      severity: 'warning',
      headline: `Indicative SR1 ${consentApplicationType}: Non-resident operator (1 to ${bnbMaxRooms} rooms)`,
      statutoryPathway: consentApplicationType,
      policyReference: guestHouseCitation,
      summary: `Bed and breakfast Additional Use (${bnbCitation}) requires the operator to reside on the property. Non-resident short-term letting may trigger a ${consentApplicationType} application as a Guest house (${guestHouseCitation}) and commercial municipal rates reclassification.`,
      bnbMaxRooms,
      guestHouseMaxRooms,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  if (normalizedRooms <= guestHouseMaxRooms) {
    return {
      tier: 'CONSENT_REQUIRED',
      severity: 'warning',
      headline: `Indicative SR1 ${consentApplicationType}: Guest house (${bnbMaxRooms + 1} to ${guestHouseMaxRooms} rooms)`,
      statutoryPathway: consentApplicationType,
      policyReference: guestHouseCitation,
      summary: `Operating ${normalizedRooms} guest rooms on a Single Residential 1 property exceeds the ${bnbMaxRooms}-bedroom Bed and breakfast ceiling and requires a ${consentApplicationType} application (${guestHouseCitation}).`,
      bnbMaxRooms,
      guestHouseMaxRooms,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  return {
    tier: 'REZONING_OR_DEPARTURE',
    severity: 'error',
    headline: `Indicative SR1 Section 42(a) Rezoning or Departure: Over ${guestHouseMaxRooms} guest rooms`,
    statutoryPathway: 'Section 42(a) Rezoning or Departure',
    policyReference: guestHouseCitation,
    summary: `Operating ${normalizedRooms} guest rooms exceeds the Single Residential 1 Guest house maximum of ${guestHouseMaxRooms} rooms (${guestHouseCitation}) and requires a formal Section 42(a) Rezoning or Departure application.`,
    bnbMaxRooms,
    guestHouseMaxRooms,
    disclaimer: STATUTORY_DISCLAIMER,
  };
}
