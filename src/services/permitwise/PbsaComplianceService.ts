/**
 * ============================================================
 * FILE: src/services/permitwise/PbsaComplianceService.ts
 * PURPOSE:
 *   Deterministic City of Cape Town Development Management Scheme (DMS 2015)
 *   Purpose-Built Student Accommodation (PBSA) compliance evaluator.
 *   Resolves statutory Boarding house and Institution primary and consent
 *   rights across DMS 2015 base zones and calculates DMS Item 137 off-street
 *   parking bay schedules across Standard, PT1, and PT2 zones.
 *
 * RESPONSIBILITIES:
 *   - Evaluate Boarding house and Institution compliance across all supported DMS 2015 base zones
 *   - Fail closed to ZONING_UNAVAILABLE with zero permitted rights and null parking when zoning is absent or unrecognized
 *   - Resolve Section 42(i) Consent Use vs Primary Right vs Section 42(a) Rezoning pathways
 *   - Delegate DMS Item 137 parking bay math to DevelopmentRightsService.calculatePbsaParking()
 *   - Attach Planning Profession Act 36 of 2002 Section 41 non-reserved safe-harbor disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Pure, Turf-free domain service consumed by PbsaStudentWorkbenchTab and unit test suites.
 *
 * KEY ELEMENTS:
 *   - PbsaComplianceInput, PbsaComplianceEvaluation, PbsaComplianceStatus
 *   - evaluatePbsaCompliance()
 *   - PBSA_STATUTORY_SAFE_HARBOR_NOTICE
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (getDmsZoningRules)
 *   - ../planning/DevelopmentRightsService (DevelopmentRightsService, PbsaParkingSchedule, PbsaParkingUseCategory)
 *
 * DATA FLOW:
 *   Input:
 *     { zoningCode, bedsOrHabitableRooms, requestedUse?, parkingZone }
 *   Output:
 *     Deterministic PbsaComplianceEvaluation with status, required application, conditions, and Item 137 parking schedule
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created alongside StrHospitalityComplianceService for PBSA parcel screening.
 *
 * AI AGENT NOTES:
 *   - Never fabricate a default zone when zoningCode is empty or unrecognized.
 *   - Only cite verified MPBL sections allowlisted in statutoryCitationRegistry.ts.
 *   - Never include internal governance markers in user-facing strings.
 * ============================================================
 */

import { getDmsZoningRules } from './dms2015RulesMatrix';
import {
  DevelopmentRightsService,
  type PbsaParkingSchedule,
  type PbsaParkingUseCategory,
} from '../planning/DevelopmentRightsService';
import { OFFICIAL_ZONING_CERTIFICATE_LOWER } from '../statutoryCitationConstants';

export type PbsaParkingZone = 'Standard' | 'PT1' | 'PT2';

export type PbsaComplianceStatus =
  | 'ZONING_UNAVAILABLE'
  | 'PERMITTED_PRIMARY'
  | 'CONSENT_USE_REQUIRED'
  | 'PROHIBITED';

export type PbsaApplicableUseCategory = 'Boarding house' | 'Institution' | 'None';

export type PbsaRequestedUse = 'Auto' | 'Boarding house' | 'Institution';

export interface PbsaComplianceInput {
  zoningCode: string | null | undefined;
  bedsOrHabitableRooms: number;
  requestedUse?: PbsaRequestedUse;
  parkingZone: PbsaParkingZone;
}

export interface PbsaComplianceEvaluation {
  status: PbsaComplianceStatus;
  zoningCode: string;
  zoningName: string | null;
  applicableUseCategory: PbsaApplicableUseCategory;
  boardingHouseRight: 'PRIMARY' | 'CONSENT' | 'PROHIBITED' | 'UNAVAILABLE';
  institutionRight: 'PRIMARY' | 'CONSENT' | 'PROHIBITED' | 'UNAVAILABLE';
  requiredApplication: string;
  policyReference: string;
  summary: string;
  conditions: string[];
  parking: PbsaParkingSchedule | null;
  statutoryDisclaimer: string;
}

export const PBSA_STATUTORY_SAFE_HARBOR_NOTICE =
  `Indicative planning intelligence derived from City of Cape Town Development Management Scheme (DMS 2015) Schedule 3 and Item 137. In accordance with Section 41 of the Planning Profession Act 36 of 2002, this output is non-reserved spatial information and does not constitute a formal ${OFFICIAL_ZONING_CERTIFICATE_LOWER} or professional town planning advice. Verify restrictive title deed conditions, heritage overlays, and municipal land-use scheme provisions (including Stellenbosch Municipal Land Use Planning By-Law where applicable) before acquiring or developing.`;

function mapUseCategoryToParkingKey(
  category: Exclude<PbsaApplicableUseCategory, 'None'>
): PbsaParkingUseCategory {
  return category === 'Boarding house' ? 'BOARDING_HOUSE' : 'INSTITUTION';
}

/**
 * Evaluates PBSA (Boarding house / Institution) land-use rights and DMS Item 137
 * off-street parking requirements deterministically for a given base zone.
 * Fails closed to ZONING_UNAVAILABLE when zoning is absent or unrecognized.
 */
export function evaluatePbsaCompliance(
  input: PbsaComplianceInput
): PbsaComplianceEvaluation {
  const normalizedCode =
    typeof input.zoningCode === 'string' ? input.zoningCode.trim().toUpperCase() : '';
  const safeUnits = Number.isFinite(input.bedsOrHabitableRooms)
    ? Math.max(1, Math.floor(input.bedsOrHabitableRooms))
    : 1;
  const requestedUse: PbsaRequestedUse = input.requestedUse ?? 'Auto';
  const parkingZone: PbsaParkingZone = input.parkingZone ?? 'Standard';

  if (!normalizedCode) {
    return {
      status: 'ZONING_UNAVAILABLE',
      zoningCode: 'ZONING_UNAVAILABLE',
      zoningName: null,
      applicableUseCategory: 'None',
      boardingHouseRight: 'UNAVAILABLE',
      institutionRight: 'UNAVAILABLE',
      requiredApplication: 'Unavailable — confirm parcel base zoning first',
      policyReference: 'CoCT DMS 2015 Schedule 3',
      summary:
        'Parcel base zoning is absent. CapeWise fails closed and cannot confirm Boarding house or Institution rights or DMS Item 137 parking bays without a verified zoning designation.',
      conditions: [],
      parking: null,
      statutoryDisclaimer: PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  const rules = getDmsZoningRules(normalizedCode);
  if (rules.category === 'OTHER') {
    return {
      status: 'ZONING_UNAVAILABLE',
      zoningCode: 'ZONING_UNAVAILABLE',
      zoningName: null,
      applicableUseCategory: 'None',
      boardingHouseRight: 'UNAVAILABLE',
      institutionRight: 'UNAVAILABLE',
      requiredApplication: 'Unavailable — unrecognized base zoning code',
      policyReference: 'CoCT DMS 2015 Schedule 3',
      summary: `Zoning code "${normalizedCode}" is not recognized in the verified CoCT DMS 2015 schedule. No permitted rights or parking bays are fabricated.`,
      conditions: [],
      parking: null,
      statutoryDisclaimer: PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  const findUse = (list: typeof rules.primaryUses, name: string) =>
    list.find((u) => u.useName.toLowerCase() === name.toLowerCase());

  const bhPrimary = findUse(rules.primaryUses, 'Boarding house');
  const bhConsent = findUse(rules.consentUses, 'Boarding house');
  const instPrimary = findUse(rules.primaryUses, 'Institution');
  const instConsent = findUse(rules.consentUses, 'Institution');

  const boardingHouseRight: PbsaComplianceEvaluation['boardingHouseRight'] = bhPrimary
    ? 'PRIMARY'
    : bhConsent
      ? 'CONSENT'
      : 'PROHIBITED';
  const institutionRight: PbsaComplianceEvaluation['institutionRight'] = instPrimary
    ? 'PRIMARY'
    : instConsent
      ? 'CONSENT'
      : 'PROHIBITED';

  // Select which use category to evaluate based on requestedUse ('Auto' picks most permissive pathway)
  let selectedCategory: Exclude<PbsaApplicableUseCategory, 'None'>;
  if (requestedUse === 'Boarding house') {
    selectedCategory = 'Boarding house';
  } else if (requestedUse === 'Institution') {
    selectedCategory = 'Institution';
  } else if (bhPrimary) {
    selectedCategory = 'Boarding house';
  } else if (instPrimary) {
    selectedCategory = 'Institution';
  } else if (bhConsent) {
    selectedCategory = 'Boarding house';
  } else if (instConsent) {
    selectedCategory = 'Institution';
  } else {
    selectedCategory = 'Boarding house';
  }

  const selectedPrimary = selectedCategory === 'Boarding house' ? bhPrimary : instPrimary;
  const selectedConsent = selectedCategory === 'Boarding house' ? bhConsent : instConsent;

  const parking = DevelopmentRightsService.calculatePbsaParking({
    useCategory: mapUseCategoryToParkingKey(selectedCategory),
    bedsOrHabitableRooms: safeUnits,
    parkingZone,
  });

  if (selectedPrimary) {
    return {
      status: 'PERMITTED_PRIMARY',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: selectedCategory,
      boardingHouseRight,
      institutionRight,
      requiredApplication: 'None (Primary Right)',
      policyReference: selectedPrimary.sectionReference || 'CoCT DMS 2015 Schedule 3',
      summary: `${selectedCategory} is a Primary Right under ${rules.code} (${rules.name}). Student accommodation of ${safeUnits} ${parking.unitBasis}${safeUnits === 1 ? '' : 's'} is permitted subject to building plan approval, fire safety, and DMS Item 137 parking compliance.`,
      conditions: [
        'Comply with National Building Regulations, fire-safety, and occupancy certificates',
        'Verify restrictive title deed conditions, height/coverage limits, and overlay zones',
        parking.rationale,
      ],
      parking,
      statutoryDisclaimer: PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  if (selectedConsent) {
    return {
      status: 'CONSENT_USE_REQUIRED',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: selectedCategory,
      boardingHouseRight,
      institutionRight,
      requiredApplication: selectedConsent.applicationType || 'Section 42(i) Consent Use',
      policyReference: selectedConsent.sectionReference || 'CoCT DMS 2015 Schedule 3',
      summary: `Under ${rules.code} (${rules.name}), operating a ${selectedCategory} for student accommodation requires a Section 42(i) Consent Use approval (${selectedConsent.sectionReference || 'CoCT DMS 2015 Schedule 3'}).`,
      conditions: [
        'Requires formal Section 42(i) Consent Use approval from the municipality before operating',
        'Public participation and neighbouring owner notification apply',
        'Comply with fire-safety, student occupancy density, and site development plan conditions',
        parking.rationale,
      ],
      parking,
      statutoryDisclaimer: PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  return {
    status: 'PROHIBITED',
    zoningCode: rules.code,
    zoningName: rules.name,
    applicableUseCategory: selectedCategory,
    boardingHouseRight,
    institutionRight,
    requiredApplication: 'Section 42(a) Rezoning Application',
    policyReference: 'CoCT MPBL Section 42(a)',
    summary: `${selectedCategory} is not listed as a primary or consent use under ${rules.code} (${rules.name}). A formal Section 42(a) Rezoning Application is required before developing student accommodation.`,
    conditions: [
      `${selectedCategory} is not permitted under base zone ${rules.code}`,
      'Requires formal Section 42(a) Rezoning Application and Municipal Planning Tribunal approval',
      parking.rationale,
    ],
    parking,
    statutoryDisclaimer: PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
  };
}
