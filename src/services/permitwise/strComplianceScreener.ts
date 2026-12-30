/**
 * ============================================================
 * FILE: src/services/permitwise/strComplianceScreener.ts
 * PURPOSE:
 *   Pure, deterministic short-term rental (STR) zoning compliance and
 *   FY2026/27 residential-to-commercial municipal rates-shock screener
 *   for Cape Town properties under CoCT DMS 2015.
 *
 * RESPONSIBILITIES:
 *   - Expose STR_SUPPORTED_ZONES from DMS_2015_RULES_MATRIX
 *   - Delegate core STR zoning, residency, paying-guest count, and DMS Item 137
 *     parking evaluation to evaluateStrHospitalityCompliance()
 *   - Fail closed to ZONING_UNAVAILABLE when zoneCode is blank or unrecognized
 *   - Delegate FY2026/27 residential vs commercial rates math exclusively to
 *     computeCoctRates() and surface the R620,000 exemption loss & 0% VAT notices
 *   - Preserve STATUTORY_DISCLAIMER and Section 41 Planning Profession Act
 *     safe-harbor framing on every output
 *
 * ARCHITECTURE ROLE:
 *   Thin view adapter consumed by the public /str-screener route (StrScreenerPage)
 *   and its unit test suite. Pure and SSR-safe with zero network or DOM access.
 *
 * KEY ELEMENTS:
 *   - STR_SUPPORTED_ZONES
 *   - screenStrCompliance()
 *   - computeStrRatesShock()
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (DMS_2015_RULES_MATRIX, getDmsZoningRules, STATUTORY_DISCLAIMER)
 *   - ./StrHospitalityComplianceService (evaluateStrHospitalityCompliance, StrComplianceStatus, StrParkingZone)
 *   - @/services/planning/DevelopmentRightsService (HospitalityParkingSchedule)
 *   - @/services/SpatialComputationService (computeCoctRates, COCT_POST_SAPOA_2026_27_FACTORS)
 *   - @/config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *
 * DATA FLOW:
 *   Input: { zoneCode, guestRooms, residentOperator, payingGuests?, parkingZone?, publicRoomsGlaSqm? } and marketValueZar
 *   Output: Indicative DMS 2015 pathway determination (adapted from evaluateStrHospitalityCompliance) and FY2026/27 rates shock
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Refactored screenStrCompliance() into a thin view adapter delegating to
 *     evaluateStrHospitalityCompliance(); removed silent SR1 fallback, Boarding house primary-right
 *     bug, and unverified 6-room Guest house cutoff; added payingGuests support.
 *   - 2026-12-28: Created for public /str-screener compliance and rates-shock route.
 *
 * AI AGENT NOTES:
 *   - Never hardcode municipal rate factors; always delegate to computeCoctRates().
 *   - Never default blank/unknown zoneCode to SR1; fail closed via evaluateStrHospitalityCompliance().
 *   - Keep all citations in plain English (e.g. "Section 42(i)") with zero raw section symbols.
 * ============================================================
 */

import {
  DMS_2015_RULES_MATRIX,
  STATUTORY_DISCLAIMER,
  getDmsZoningRules,
  type DmsZoneCategory,
  type RegulatoryStatus,
} from './dms2015RulesMatrix';
import {
  evaluateStrHospitalityCompliance,
  type StrComplianceStatus,
  type StrParkingZone,
} from './StrHospitalityComplianceService';
import type { HospitalityParkingSchedule } from '@/services/planning/DevelopmentRightsService';
import {
  COCT_POST_SAPOA_2026_27_FACTORS,
  computeCoctRates,
  type ComputeCoctRatesResult,
} from '@/services/SpatialComputationService';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';

export interface StrZoneOption {
  code: string;
  label: string;
  category: DmsZoneCategory;
}

export const STR_SUPPORTED_ZONES: readonly StrZoneOption[] = Object.values(
  DMS_2015_RULES_MATRIX
).map((zone) => ({
  code: zone.code,
  label: `${zone.code} — ${zone.name}`,
  category: zone.category,
}));

export type StrScreenerPathway = RegulatoryStatus | 'ZONING_UNAVAILABLE';

export interface StrComplianceInput {
  zoneCode: string;
  guestRooms: number;
  residentOperator: boolean;
  payingGuests?: number;
  parkingZone?: StrParkingZone;
  publicRoomsGlaSqm?: number;
}

export interface StrComplianceResult {
  zoneCode: string;
  zoneName: string;
  zoneCategory: DmsZoneCategory;
  guestRooms: number;
  payingGuests: number;
  residentOperator: boolean;
  pathway: StrScreenerPathway;
  pathwayLabel: string;
  canonicalUseName: string;
  applicationType: string | null;
  statutoryCitation: string;
  summary: string;
  conditions: string[];
  maxGuestRoomsForPathway: number | null;
  maxPayingGuestsNote: string | null;
  parking: HospitalityParkingSchedule | null;
  safeHarborNotice: string;
  disclaimer: string;
}

export interface StrRatesShockResult {
  marketValueZar: number;
  residential: ComputeCoctRatesResult;
  commercial: ComputeCoctRatesResult;
  annualDeltaZar: number;
  monthlyDeltaZar: number;
  effectiveMultiplier: number | null;
  baseFactorRatio: number;
  residentialExemptionLostZar: number;
  residentialExemptionCapZar: number;
  disclaimers: string[];
}

function sanitizeCitation(raw: string): string {
  return raw.replace(/§\s*/g, 'Section ');
}

function normalizeGuestRooms(raw: number): number {
  if (!Number.isFinite(raw) || raw < 1) {
    return 1;
  }
  return Math.min(50, Math.round(raw));
}

function normalizePayingGuests(raw: number | undefined, guestRooms: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1) {
    return Math.min(120, Math.max(1, guestRooms * 2));
  }
  return Math.min(120, Math.round(raw));
}

function mapStatusToPathway(status: StrComplianceStatus): {
  pathway: StrScreenerPathway;
  pathwayLabel: string;
} {
  switch (status) {
    case 'PERMITTED_PRIMARY':
      return {
        pathway: 'PRIMARY_RIGHT',
        pathwayLabel: 'Primary Right Accommodation Zone',
      };
    case 'PERMITTED_ADDITIONAL':
      return {
        pathway: 'ADDITIONAL_USE',
        pathwayLabel: 'Indicative Additional Use Compliance',
      };
    case 'CONSENT_USE_REQUIRED':
      return {
        pathway: 'CONSENT_REQUIRED',
        pathwayLabel: 'Section 42(i) Consent Use Required',
      };
    case 'REZONING_OR_DEPARTURE_REQUIRED':
    case 'PROHIBITED':
      return {
        pathway: 'REZONING_REQUIRED',
        pathwayLabel: 'Section 42(a) Rezoning Required',
      };
    case 'ZONING_UNAVAILABLE':
    default:
      return {
        pathway: 'ZONING_UNAVAILABLE',
        pathwayLabel: 'Zoning Unavailable — Confirmation Required',
      };
  }
}

/**
 * Evaluates an indicative CoCT DMS 2015 short-term rental compliance pathway
 * by delegating core zoning, residency, guest-count, and Item 137 parking rules
 * to evaluateStrHospitalityCompliance(). Fails closed on blank or unrecognized zoneCode.
 */
export function screenStrCompliance(input: StrComplianceInput): StrComplianceResult {
  const guestRooms = normalizeGuestRooms(input.guestRooms);
  const payingGuests = normalizePayingGuests(input.payingGuests, guestRooms);
  const residentOperator = Boolean(input.residentOperator);

  const evaluation = evaluateStrHospitalityCompliance({
    zoningCode: input.zoneCode,
    guestBedrooms: guestRooms,
    payingGuests,
    residentOperator,
    parkingZone: input.parkingZone ?? 'Standard',
    publicRoomsGlaSqm: input.publicRoomsGlaSqm,
  });

  const { pathway, pathwayLabel } = mapStatusToPathway(evaluation.status);
  const isUnavailable = evaluation.status === 'ZONING_UNAVAILABLE';
  const rules = isUnavailable ? null : getDmsZoningRules(evaluation.zoningCode);

  const applicationType =
    evaluation.status === 'CONSENT_USE_REQUIRED' ||
    evaluation.status === 'REZONING_OR_DEPARTURE_REQUIRED' ||
    evaluation.status === 'PROHIBITED'
      ? sanitizeCitation(evaluation.requiredApplication)
      : null;

  const isBnb = evaluation.applicableUseCategory === 'Bed and breakfast establishment';

  return {
    zoneCode: evaluation.zoningCode,
    zoneName: evaluation.zoningName ?? 'Zoning Unavailable',
    zoneCategory: rules?.category ?? 'OTHER',
    guestRooms,
    payingGuests,
    residentOperator,
    pathway,
    pathwayLabel,
    canonicalUseName: evaluation.applicableUseCategory,
    applicationType,
    statutoryCitation: sanitizeCitation(evaluation.policyReference),
    summary: sanitizeCitation(evaluation.summary),
    conditions: evaluation.conditions.map(sanitizeCitation),
    maxGuestRoomsForPathway: isBnb ? 3 : null,
    maxPayingGuestsNote: isBnb
      ? 'DMS Item 24(a): maximum 3 guest bedrooms and maximum 6 paying guests (stays up to 30 consecutive days)'
      : null,
    parking: evaluation.parking,
    safeHarborNotice: sanitizeCitation(evaluation.statutoryDisclaimer),
    disclaimer: STATUTORY_DISCLAIMER,
  };
}

/**
 * Computes the FY2026/27 residential-to-commercial municipal rates reclassification
 * shock by delegating both legs to canonical computeCoctRates().
 */
export function computeStrRatesShock(marketValueZar: number): StrRatesShockResult {
  const residential = computeCoctRates({
    marketValueZar,
    category: 'residential',
    includeFixedUtilities: false,
    annexure6FixedVerified: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  });

  const commercial = computeCoctRates({
    marketValueZar,
    category: 'commercial',
    includeFixedUtilities: false,
    annexure6FixedVerified: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  });

  const annualDeltaZar = commercial.annualRatesZar - residential.annualRatesZar;
  const monthlyDeltaZar = commercial.monthlyRatesZar - residential.monthlyRatesZar;
  const effectiveMultiplier =
    residential.annualRatesZar > 0
      ? Number((commercial.annualRatesZar / residential.annualRatesZar).toFixed(2))
      : null;
  const baseFactorRatio = Number(
    (
      COCT_POST_SAPOA_2026_27_FACTORS.commercial / COCT_POST_SAPOA_2026_27_FACTORS.residential
    ).toFixed(2)
  );

  const disclaimers = Array.from(
    new Set([...residential.disclaimers, ...commercial.disclaimers])
  );

  return {
    marketValueZar: residential.marketValueZar,
    residential,
    commercial,
    annualDeltaZar,
    monthlyDeltaZar,
    effectiveMultiplier,
    baseFactorRatio,
    residentialExemptionLostZar: residential.exemptValueZar,
    residentialExemptionCapZar: COCT_POST_SAPOA_2026_27_FACTORS.residentialExemptionCapZar,
    disclaimers,
  };
}
