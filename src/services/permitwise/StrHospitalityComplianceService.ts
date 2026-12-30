/**
 * ============================================================
 * FILE: src/services/permitwise/StrHospitalityComplianceService.ts
 * PURPOSE:
 *   Deterministic City of Cape Town Development Management Scheme (DMS 2015)
 *   short-term rental (STR) and boutique hospitality compliance evaluator.
 *   Resolves applicable statutory lodging categories, scale thresholds,
 *   Section 42(i) Consent Use or Section 42(a) rezoning triggers, and
 *   DMS Item 137 per-guest-room off-street parking bay schedules.
 *
 * RESPONSIBILITIES:
 *   - Evaluate STR / transient accommodation compliance across all supported DMS 2015 base zones
 *   - Fail closed to ZONING_UNAVAILABLE with zero permitted rights and null parking when zoning is absent or unrecognized
 *   - Exclude Boarding house (long-term lodgers) from transient STR primary rights
 *   - Enforce DMS Item 24(a) Bed and breakfast establishment limits (max 3 guest bedrooms, max 6 paying guests, resident operator, 30-consecutive-day transient-guest rule)
 *   - Route Guest house operations to Section 42(i) Consent Use using each zone's verified Schedule 3 Item without an unverified 6-room statutory rezoning cutoff, flagging larger room counts for town-planner scale confirmation
 *   - Delegate DMS Item 137 parking bay math to DevelopmentRightsService.calculateHospitalityParking()
 *   - Attach Planning Profession Act 36 of 2002 Section 41 non-reserved safe-harbor disclaimer citing MPBL Section 137
 *
 * ARCHITECTURE ROLE:
 *   Pure, Turf-free domain service consumed by strComplianceScreener.ts (public /str-screener),
 *   StrHospitalityWorkbenchTab, FeasibilityDossierService (Tier 2 STR appendix), and unit test suites.
 *
 * KEY ELEMENTS:
 *   - StrComplianceInput, StrComplianceEvaluation, StrComplianceStatus
 *   - evaluateStrHospitalityCompliance()
 *   - STR_STATUTORY_SAFE_HARBOR_NOTICE
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (getDmsZoningRules)
 *   - ../planning/DevelopmentRightsService (DevelopmentRightsService, HospitalityParkingSchedule, HospitalityParkingUseCategory)
 *
 * DATA FLOW:
 *   Input:
 *     { zoningCode, residentOperator, guestBedrooms, payingGuests, parkingZone, publicRoomsGlaSqm? }
 *   Output:
 *     Deterministic StrComplianceEvaluation with status, required application, conditions, and Item 137 parking schedule
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Unified STR evaluation engine; updated safe-harbor notice to cite MPBL Section 137,
 *     removed unverified 6-room Guest house cutoff and hardcoded DMS Item fallback, surfaced DMS Item 24(a)
 *     and 30-consecutive-day transient-guest rule.
 *   - 2026-12-29: Created for STR compliance, rates delta, and yield workbench.
 *
 * AI AGENT NOTES:
 *   - Never fabricate a default zone (e.g. SR1) when zoningCode is empty or unrecognized.
 *   - Never include internal governance markers in user-facing strings.
 * ============================================================
 */

import { getDmsZoningRules } from './dms2015RulesMatrix';
import {
  DevelopmentRightsService,
  type HospitalityParkingSchedule,
  type HospitalityParkingUseCategory,
} from '../planning/DevelopmentRightsService';

export type StrParkingZone = 'Standard' | 'PT1' | 'PT2';

export type StrComplianceStatus =
  | 'ZONING_UNAVAILABLE'
  | 'PERMITTED_PRIMARY'
  | 'PERMITTED_ADDITIONAL'
  | 'CONSENT_USE_REQUIRED'
  | 'REZONING_OR_DEPARTURE_REQUIRED'
  | 'PROHIBITED';

export type StrApplicableUseCategory =
  | 'Bed and breakfast establishment'
  | 'Guest house'
  | 'Hotel'
  | 'None';

export type StrThresholdStatus =
  | 'WITHIN_THRESHOLD'
  | 'EXCEEDS_BNB_THRESHOLD'
  | 'EXCEEDS_GUEST_HOUSE_THRESHOLD'
  | 'SCALE_CONFIRMATION_REQUIRED'
  | 'OPERATOR_RESIDENCY_BREACH'
  | 'ZONING_UNAVAILABLE';

export interface StrComplianceInput {
  zoningCode: string | null | undefined;
  residentOperator: boolean;
  guestBedrooms: number;
  payingGuests: number;
  parkingZone: StrParkingZone;
  publicRoomsGlaSqm?: number;
}

export interface StrComplianceEvaluation {
  status: StrComplianceStatus;
  zoningCode: string;
  zoningName: string | null;
  applicableUseCategory: StrApplicableUseCategory;
  statutoryThresholdStatus: StrThresholdStatus;
  requiredApplication: string;
  policyReference: string;
  summary: string;
  conditions: string[];
  parking: HospitalityParkingSchedule | null;
  statutoryDisclaimer: string;
}

export const STR_STATUTORY_SAFE_HARBOR_NOTICE =
  'Indicative planning intelligence derived from City of Cape Town Development Management Scheme (DMS 2015) Schedule 3 and Item 137 (working baseline pending formal gazette sign-off). In accordance with Section 41 of the Planning Profession Act 36 of 2002, this output is non-reserved spatial information and does not constitute a formal MPBL Section 137 zoning certificate or municipal clearance, nor professional town planning advice. Verify restrictive title deed conditions, body corporate conduct rules, and overlay zones before operating.';

const TRANSIENT_30_DAY_RULE_CONDITION =
  'Transient guest accommodation applies to stays not exceeding 30 consecutive days per guest under Cape Town DMS 2015 definitions';

function mapUseCategoryToParkingKey(
  category: StrApplicableUseCategory
): HospitalityParkingUseCategory {
  if (category === 'Bed and breakfast establishment') return 'BED_AND_BREAKFAST';
  if (category === 'Guest house') return 'GUEST_HOUSE';
  return 'HOTEL';
}

/**
 * Evaluates short-term rental and boutique hospitality legality and DMS Item 137
 * off-street parking requirements deterministically for a given Cape Town base zone.
 * Fails closed to ZONING_UNAVAILABLE when zoning is absent or unrecognized.
 */
export function evaluateStrHospitalityCompliance(
  input: StrComplianceInput
): StrComplianceEvaluation {
  const normalizedCode = typeof input.zoningCode === 'string' ? input.zoningCode.trim().toUpperCase() : '';
  const safeBedrooms = Number.isFinite(input.guestBedrooms)
    ? Math.max(1, Math.floor(input.guestBedrooms))
    : 1;
  const safeGuests = Number.isFinite(input.payingGuests)
    ? Math.max(1, Math.floor(input.payingGuests))
    : 1;
  const parkingZone: StrParkingZone = input.parkingZone ?? 'Standard';

  if (!normalizedCode) {
    return {
      status: 'ZONING_UNAVAILABLE',
      zoningCode: 'ZONING_UNAVAILABLE',
      zoningName: null,
      applicableUseCategory: 'None',
      statutoryThresholdStatus: 'ZONING_UNAVAILABLE',
      requiredApplication: 'Unavailable — confirm parcel base zoning first',
      policyReference: 'CoCT DMS 2015 Schedule 3',
      summary:
        'Parcel base zoning is absent. CapeWise fails closed and cannot confirm transient lodging rights or DMS Item 137 parking bays without a verified zoning designation.',
      conditions: [],
      parking: null,
      statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  const rules = getDmsZoningRules(normalizedCode);
  if (rules.category === 'OTHER') {
    return {
      status: 'ZONING_UNAVAILABLE',
      zoningCode: 'ZONING_UNAVAILABLE',
      zoningName: null,
      applicableUseCategory: 'None',
      statutoryThresholdStatus: 'ZONING_UNAVAILABLE',
      requiredApplication: 'Unavailable — unrecognized base zoning code',
      policyReference: 'CoCT DMS 2015 Schedule 3',
      summary: `Zoning code "${normalizedCode}" is not recognized in the verified CoCT DMS 2015 schedule. No permitted rights or parking bays are fabricated.`,
      conditions: [],
      parking: null,
      statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  const findUse = (
    list: typeof rules.primaryUses,
    name: string
  ) => list.find((u) => u.useName.toLowerCase() === name.toLowerCase());

  // Boarding house is intentionally excluded from transient STR rights because under
  // CoCT DMS 2015 it serves long-term lodgers rather than transient guests.
  const bnbPrimary = findUse(rules.primaryUses, 'Bed and breakfast establishment');
  const bnbAdditional = findUse(rules.additionalUses, 'Bed and breakfast establishment');
  const ghPrimary = findUse(rules.primaryUses, 'Guest house');
  const ghConsent = findUse(rules.consentUses, 'Guest house');
  const hotelPrimary = findUse(rules.primaryUses, 'Hotel');
  const hotelConsent = findUse(rules.consentUses, 'Hotel');

  // 1. Zones where Hotel and/or Guest house are Primary Rights (e.g. GB2-GB7, MU2, MU3)
  if (hotelPrimary || ghPrimary) {
    const applicableUseCategory: StrApplicableUseCategory =
      safeBedrooms > 6 && hotelPrimary
        ? 'Hotel'
        : ghPrimary && safeBedrooms <= 6
          ? 'Guest house'
          : hotelPrimary
            ? 'Hotel'
            : 'Guest house';
    const matchedUse = applicableUseCategory === 'Hotel' ? hotelPrimary : ghPrimary;
    const parking = DevelopmentRightsService.calculateHospitalityParking({
      useCategory: mapUseCategoryToParkingKey(applicableUseCategory),
      guestRooms: safeBedrooms,
      parkingZone,
      residentOperator: input.residentOperator,
      publicRoomsGlaSqm: input.publicRoomsGlaSqm,
    });

    return {
      status: 'PERMITTED_PRIMARY',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory,
      statutoryThresholdStatus: 'WITHIN_THRESHOLD',
      requiredApplication: 'None (Primary Right)',
      policyReference: matchedUse?.sectionReference || 'CoCT DMS 2015 Schedule 3',
      summary: `${applicableUseCategory} is a Primary Right under ${rules.code} (${rules.name}). Transient accommodation of ${safeBedrooms} guest bedroom${safeBedrooms === 1 ? '' : 's'} is permitted subject to building plan, fire safety, and Item 137 parking compliance.`,
      conditions: [
        'Comply with building plan, health, and fire-safety occupancy certificates',
        TRANSIENT_30_DAY_RULE_CONDITION,
        'Verify any restrictive title deed conditions or sectional title conduct rules',
        parking.rationale,
      ],
      parking,
      statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  // 2. Check DMS Item 24(a) B&B threshold (<= 3 guest bedrooms, <= 6 paying guests, resident operator)
  const qualifiesForBnb =
    input.residentOperator && safeBedrooms <= 3 && safeGuests <= 6;

  if (qualifiesForBnb && (bnbPrimary || bnbAdditional)) {
    const matchedUse = bnbPrimary ?? bnbAdditional!;
    const parking = DevelopmentRightsService.calculateHospitalityParking({
      useCategory: 'BED_AND_BREAKFAST',
      guestRooms: safeBedrooms,
      parkingZone,
      residentOperator: true,
    });
    const useRef = matchedUse.sectionReference || 'CoCT DMS 2015 Schedule 3';

    return {
      status: bnbPrimary ? 'PERMITTED_PRIMARY' : 'PERMITTED_ADDITIONAL',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: 'Bed and breakfast establishment',
      statutoryThresholdStatus: 'WITHIN_THRESHOLD',
      requiredApplication: bnbPrimary ? 'None (Primary Right)' : 'None (Additional Use Right)',
      policyReference: useRef,
      summary: `${rules.code} permits Bed and breakfast establishment as ${bnbPrimary ? 'a Primary' : 'an Additional'} Use (${useRef}) under DMS Item 24(a) for up to 3 guest bedrooms and 6 paying guests with a resident operator on the property (transient stays up to 30 consecutive days).`,
      conditions: [
        'DMS Item 24(a): maximum 3 guest bedrooms and maximum 6 paying guests at any one time',
        'Operator or owner must permanently reside on the property',
        TRANSIENT_30_DAY_RULE_CONDITION,
        'Verify any restrictive title deed conditions or sectional title conduct rules',
        parking.rationale,
      ],
      parking,
      statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  // 3. Guest house Section 42(i) Consent Use pathway (SR1, SR2, GR2-GR6, LB1-LB2)
  // DMS Schedule 3 does not prescribe a statutory 6-room upper ceiling for Guest house;
  // larger room counts (> 6 rooms) require town-planner scale confirmation rather than
  // an unverified hardcoded rezoning cutoff.
  if (ghConsent) {
    const requiresScaleConfirmation = safeBedrooms > 6;
    const thresholdStatus: StrThresholdStatus = requiresScaleConfirmation
      ? 'SCALE_CONFIRMATION_REQUIRED'
      : !input.residentOperator
        ? 'OPERATOR_RESIDENCY_BREACH'
        : 'EXCEEDS_BNB_THRESHOLD';

    const parking = DevelopmentRightsService.calculateHospitalityParking({
      useCategory: 'GUEST_HOUSE',
      guestRooms: safeBedrooms,
      parkingZone,
      residentOperator: input.residentOperator,
    });

    const useRef = ghConsent.sectionReference || 'CoCT DMS 2015 Schedule 3';
    const bnbRef = bnbAdditional?.sectionReference || bnbPrimary?.sectionReference || 'DMS Item 24(a)';

    let triggerReason: string;
    if (!input.residentOperator) {
      triggerReason = `Non-owner-occupied / non-resident operation cannot qualify as a Bed and breakfast establishment under DMS Item 24(a) (${bnbRef}).`;
    } else if (safeGuests > 6 && safeBedrooms <= 3) {
      triggerReason = `Proposed occupancy (${safeGuests} paying guests across ${safeBedrooms} guest bedroom${safeBedrooms === 1 ? '' : 's'}) exceeds the DMS Item 24(a) Bed and breakfast cap of 6 paying guests (maximum 3 guest bedrooms, 6 paying guests, transient stays up to 30 consecutive days).`;
    } else {
      triggerReason = `Proposed scale (${safeBedrooms} guest bedroom${safeBedrooms === 1 ? '' : 's'}, ${safeGuests} paying guest${safeGuests === 1 ? '' : 's'}) exceeds the DMS Item 24(a) Bed and breakfast cap of 3 guest bedrooms and 6 paying guests (transient stays up to 30 consecutive days).`;
    }

    const scaleConfirmationNote = requiresScaleConfirmation
      ? hotelConsent
        ? ` DMS Schedule 3 does not prescribe a statutory 6-room Guest house ceiling; at ${safeBedrooms} guest rooms, town-planner scale confirmation is required to determine whether the application is processed as a Guest house or Hotel Section 42(i) Consent Use under ${hotelConsent.sectionReference || useRef}.`
        : ` DMS Schedule 3 does not prescribe a statutory 6-room Guest house ceiling; at ${safeBedrooms} guest rooms, town-planner scale confirmation is required to verify whether the proposal remains a Guest house under Section 42(i) Consent Use or crosses into Hotel classification (which would require a Section 42(a) Rezoning in ${rules.code}).`
      : '';

    const conditions: string[] = [
      `Requires formal Section 42(i) Consent Use approval from the City of Cape Town before trading (${useRef})`,
      'DMS Item 24(a) Additional Use B&B limits (3 guest bedrooms, 6 paying guests, resident operator) are exceeded or not met',
      TRANSIENT_30_DAY_RULE_CONDITION,
      ...(requiresScaleConfirmation
        ? [
            'Town-planner scale confirmation required: DMS Schedule 3 contains no statutory 6-room Guest house ceiling, so municipal classification between Guest house and Hotel depends on scale and operational character',
          ]
        : []),
      'Public participation and neighbouring owner notification apply',
      parking.rationale,
    ];

    return {
      status: 'CONSENT_USE_REQUIRED',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: 'Guest house',
      statutoryThresholdStatus: thresholdStatus,
      requiredApplication: ghConsent.applicationType || 'Section 42(i) Consent Use',
      policyReference: useRef,
      summary: `${triggerReason} Under ${rules.code} (${rules.name}), operating ${safeBedrooms} guest room${safeBedrooms === 1 ? '' : 's'} requires a Section 42(i) Consent Use for a Guest house under ${useRef}.${scaleConfirmationNote}`,
      conditions,
      parking,
      statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  // 4. Zones with Hotel Consent Use only (without Guest house Consent Use)
  if (hotelConsent) {
    const parking = DevelopmentRightsService.calculateHospitalityParking({
      useCategory: 'HOTEL',
      guestRooms: safeBedrooms,
      parkingZone,
      residentOperator: input.residentOperator,
      publicRoomsGlaSqm: input.publicRoomsGlaSqm,
    });
    const useRef = hotelConsent.sectionReference || 'CoCT DMS 2015 Schedule 3';

    return {
      status: 'CONSENT_USE_REQUIRED',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: 'Hotel',
      statutoryThresholdStatus: 'EXCEEDS_BNB_THRESHOLD',
      requiredApplication: hotelConsent.applicationType || 'Section 42(i) Consent Use',
      policyReference: useRef,
      summary: `Under ${rules.code} (${rules.name}), transient accommodation (${safeBedrooms} guest bedroom${safeBedrooms === 1 ? '' : 's'}) requires a Section 42(i) Consent Use for a Hotel under ${useRef}.`,
      conditions: [
        `Requires formal Section 42(i) Consent Use application for Hotel (${useRef})`,
        TRANSIENT_30_DAY_RULE_CONDITION,
        'Traffic impact, liquor/business licensing, and fire compliance apply',
        parking.rationale,
      ],
      parking,
      statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  // 5. Zones with no transient accommodation rights (e.g. GI1, GI2, GR1, GB1, MU1, OS1-OS3, CO1-CO2)
  const fallbackCategory: StrApplicableUseCategory =
    safeBedrooms > 6 ? 'Hotel' : safeBedrooms > 3 || safeGuests > 6 || !input.residentOperator ? 'Guest house' : 'Bed and breakfast establishment';
  const parking = DevelopmentRightsService.calculateHospitalityParking({
    useCategory: mapUseCategoryToParkingKey(fallbackCategory),
    guestRooms: safeBedrooms,
    parkingZone,
    residentOperator: input.residentOperator,
    publicRoomsGlaSqm: input.publicRoomsGlaSqm,
  });

  return {
    status: 'PROHIBITED',
    zoningCode: rules.code,
    zoningName: rules.name,
    applicableUseCategory: fallbackCategory,
    statutoryThresholdStatus: !input.residentOperator
      ? 'OPERATOR_RESIDENCY_BREACH'
      : safeBedrooms > 6
        ? 'SCALE_CONFIRMATION_REQUIRED'
        : 'EXCEEDS_BNB_THRESHOLD',
    requiredApplication: 'Section 42(a) Rezoning Application',
    policyReference: 'CoCT MPBL Section 42(a)',
    summary: `Transient hospitality (${fallbackCategory}) is not listed as a primary, additional, or consent use under ${rules.code} (${rules.name}). A Section 42(a) Rezoning Application is required.`,
    conditions: [
      `Transient lodging is not permitted under base zone ${rules.code}`,
      'Requires formal Section 42(a) Rezoning Application before operating',
      TRANSIENT_30_DAY_RULE_CONDITION,
      parking.rationale,
    ],
    parking,
    statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
  };
}
