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
 *   - Enforce SR1 Bed and breakfast establishment limits (max 3 guest rooms, max 6 paying guests, resident operator under CoCT MPBL Item 21(b))
 *   - Enforce SR1 Guest house Section 42(i) Consent Use pathway under CoCT MPBL Item 21(c) with advisory scale guidance (no fixed 6-room statutory ceiling in DMS Schedule 3)
 *   - Delegate DMS Item 137 parking bay math to DevelopmentRightsService.calculateHospitalityParking()
 *   - Attach Planning Profession Act 36 of 2002 Section 41 non-reserved safe-harbor disclaimer (referencing MPBL Section 137 zoning certificates)
 *
 * ARCHITECTURE ROLE:
 *   Pure, Turf-free domain service consumed by StrHospitalityWorkbenchTab,
 *   FeasibilityDossierService (Tier 2 STR appendix), and unit test suites.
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
 *     { zoningCode, residentOperator, guestBedrooms, payingGuests, parkingZone }
 *   Output:
 *     Deterministic StrComplianceEvaluation with status, required application, conditions, and Item 137 parking schedule
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Updated safe-harbor notice to cite MPBL Section 137, replaced
 *     hardcoded Item 41(c) fallback with zone Schedule 3 references, and replaced
 *     unverified 6-room statutory Guest house ceiling language with advisory guidance.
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
  | 'OPERATOR_RESIDENCY_BREACH'
  | 'ZONING_UNAVAILABLE';

export interface StrComplianceInput {
  zoningCode: string | null | undefined;
  residentOperator: boolean;
  guestBedrooms: number;
  payingGuests: number;
  parkingZone: StrParkingZone;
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
  'Indicative planning intelligence derived from City of Cape Town Development Management Scheme (DMS 2015) Schedule 3 and Item 137. In accordance with Section 41 of the Planning Profession Act 36 of 2002, this output is non-reserved spatial information and does not constitute a formal MPBL Section 137 zoning certificate or professional town planning advice. Verify restrictive title deed conditions, body corporate conduct rules, and overlay zones before operating.';

const GUEST_HOUSE_NO_STATUTORY_CEILING_ADVISORY =
  'DMS 2015 Schedule 3 sets no fixed 6-room statutory ceiling for a Guest house; room count, on-site parking, and whether larger operations are assessed as a Hotel are determined by the City of Cape Town during municipal assessment.';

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

  const bnbPrimary = findUse(rules.primaryUses, 'Bed and breakfast establishment');
  const bnbAdditional = findUse(rules.additionalUses, 'Bed and breakfast establishment');
  const ghPrimary = findUse(rules.primaryUses, 'Guest house');
  const ghConsent = findUse(rules.consentUses, 'Guest house');
  const hotelPrimary = findUse(rules.primaryUses, 'Hotel');
  const hotelConsent = findUse(rules.consentUses, 'Hotel');

  // 1. Zones where Hotel and/or Guest house are Primary Rights (e.g. GB1-GB7, MU2, MU3)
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
        'Verify any restrictive title deed conditions or sectional title conduct rules',
        parking.rationale,
      ],
      parking,
      statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  // 2. Check B&B threshold (<= 3 guest bedrooms, <= 6 paying guests, resident operator)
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

    return {
      status: bnbPrimary ? 'PERMITTED_PRIMARY' : 'PERMITTED_ADDITIONAL',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: 'Bed and breakfast establishment',
      statutoryThresholdStatus: 'WITHIN_THRESHOLD',
      requiredApplication: bnbPrimary ? 'None (Primary Right)' : 'None (Additional Use Right)',
      policyReference: matchedUse.sectionReference || 'CoCT MPBL Item 21(b)',
      summary: `${rules.code} permits Bed and breakfast establishment as an ${bnbPrimary ? 'Primary' : 'Additional'} Use (${matchedUse.sectionReference || 'CoCT MPBL Item 21(b)'}) for up to 3 guest bedrooms and 6 paying guests with a resident operator on the property.`,
      conditions: [
        ...(matchedUse.conditions ?? [
          'Maximum 3 guest bedrooms',
          'Maximum 6 paying guests at any time',
          'Operator must reside permanently on the property',
        ]),
        parking.rationale,
      ],
      parking,
      statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  // 3. Hotel consent pathway in zones that list Hotel as a consent use (e.g. GR3-GR6) for larger operations
  if (safeBedrooms > 6 && hotelConsent) {
    const hotelCitation =
      hotelConsent.sectionReference || rules.bylawSection || 'CoCT DMS 2015 Schedule 3';
    const parking = DevelopmentRightsService.calculateHospitalityParking({
      useCategory: 'HOTEL',
      guestRooms: safeBedrooms,
      parkingZone,
      residentOperator: input.residentOperator,
    });

    return {
      status: 'CONSENT_USE_REQUIRED',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: 'Hotel',
      statutoryThresholdStatus: 'EXCEEDS_BNB_THRESHOLD',
      requiredApplication: hotelConsent.applicationType || 'Section 42(i) Consent Use',
      policyReference: hotelCitation,
      summary: `Larger transient lodging operations (${safeBedrooms} guest bedrooms proposed) in ${rules.code} (${rules.name}) require a Section 42(i) Consent Use (${hotelCitation}). ${GUEST_HOUSE_NO_STATUTORY_CEILING_ADVISORY}`,
      conditions: [
        `Requires formal Section 42(i) Consent Use application under ${hotelCitation}`,
        GUEST_HOUSE_NO_STATUTORY_CEILING_ADVISORY,
        'Traffic impact, liquor/business licensing, and fire compliance apply',
        parking.rationale,
      ],
      parking,
      statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  // 4. Guest house consent pathway (exceeds B&B limits or non-resident operator)
  if (ghConsent) {
    const thresholdStatus: StrThresholdStatus = !input.residentOperator
      ? 'OPERATOR_RESIDENCY_BREACH'
      : 'EXCEEDS_BNB_THRESHOLD';
    const ghCitation =
      ghConsent.sectionReference || rules.bylawSection || 'CoCT DMS 2015 Schedule 3';
    const parking = DevelopmentRightsService.calculateHospitalityParking({
      useCategory: 'GUEST_HOUSE',
      guestRooms: safeBedrooms,
      parkingZone,
      residentOperator: input.residentOperator,
    });

    const triggerReason = !input.residentOperator
      ? 'Non-owner-occupied / non-resident operation cannot qualify as a Bed and breakfast establishment under CoCT MPBL Item 21(b) and Item 24(a).'
      : `Proposed scale (${safeBedrooms} guest bedrooms, ${safeGuests} paying guests) exceeds the Bed and breakfast ceiling of 3 guest bedrooms and 6 paying guests under CoCT MPBL Item 24(a).`;

    return {
      status: 'CONSENT_USE_REQUIRED',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: 'Guest house',
      statutoryThresholdStatus: thresholdStatus,
      requiredApplication: ghConsent.applicationType || 'Section 42(i) Consent Use',
      policyReference: ghCitation,
      summary: `${triggerReason} Under ${rules.code}, operating ${safeBedrooms} guest room${safeBedrooms === 1 ? '' : 's'} requires a Section 42(i) Consent Use for Guest house (${ghCitation}). ${GUEST_HOUSE_NO_STATUTORY_CEILING_ADVISORY}`,
      conditions: [
        'Requires formal Section 42(i) Consent Use approval from the City of Cape Town before trading',
        GUEST_HOUSE_NO_STATUTORY_CEILING_ADVISORY,
        'Public participation and neighbouring owner notification apply',
        parking.rationale,
      ],
      parking,
      statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  // 5. Fallback when only B&B Additional Use exists without Guest house or Hotel consent
  if (bnbAdditional) {
    const parking = DevelopmentRightsService.calculateHospitalityParking({
      useCategory: 'GUEST_HOUSE',
      guestRooms: safeBedrooms,
      parkingZone,
      residentOperator: input.residentOperator,
    });

    return {
      status: 'REZONING_OR_DEPARTURE_REQUIRED',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: 'Guest house',
      statutoryThresholdStatus: !input.residentOperator
        ? 'OPERATOR_RESIDENCY_BREACH'
        : 'EXCEEDS_BNB_THRESHOLD',
      requiredApplication: 'Section 42(a) Rezoning Application',
      policyReference: `${bnbAdditional.sectionReference || rules.bylawSection || 'CoCT DMS 2015 Schedule 3'} / CoCT MPBL Section 42(a)`,
      summary: `Proposed ${safeBedrooms} guest rooms (${safeGuests} paying guests) exceeds Bed and breakfast Additional Use limits under ${rules.code} (${rules.name}), and neither Guest house nor Hotel is listed as a consent use. A formal Section 42(a) Rezoning Application is required.`,
      conditions: [
        'Exceeds Bed and breakfast Additional Use limits without a listed Guest house consent pathway in this base zone',
        GUEST_HOUSE_NO_STATUTORY_CEILING_ADVISORY,
        'Requires formal Section 42(a) Rezoning Application and Municipal Planning Tribunal approval',
        parking.rationale,
      ],
      parking,
      statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  // 6. Zones with no transient accommodation rights (e.g. GI1, GI2, GR1, MU1 without hotel/guest house)
  const fallbackCategory: StrApplicableUseCategory =
    safeBedrooms > 6 ? 'Hotel' : safeBedrooms > 3 || !input.residentOperator ? 'Guest house' : 'Bed and breakfast establishment';
  const parking = DevelopmentRightsService.calculateHospitalityParking({
    useCategory: mapUseCategoryToParkingKey(fallbackCategory),
    guestRooms: safeBedrooms,
    parkingZone,
    residentOperator: input.residentOperator,
  });

  return {
    status: 'PROHIBITED',
    zoningCode: rules.code,
    zoningName: rules.name,
    applicableUseCategory: fallbackCategory,
    statutoryThresholdStatus: !input.residentOperator
      ? 'OPERATOR_RESIDENCY_BREACH'
      : safeBedrooms > 6
        ? 'EXCEEDS_GUEST_HOUSE_THRESHOLD'
        : 'EXCEEDS_BNB_THRESHOLD',
    requiredApplication: 'Section 42(a) Rezoning Application',
    policyReference: 'CoCT MPBL Section 42(a)',
    summary: `Transient hospitality (${fallbackCategory}) is not listed as a primary, additional, or consent use under ${rules.code} (${rules.name}). A Section 42(a) Rezoning Application is required.`,
    conditions: [
      `Transient lodging is not permitted under base zone ${rules.code}`,
      'Requires formal Section 42(a) Rezoning Application before operating',
      parking.rationale,
    ],
    parking,
    statutoryDisclaimer: STR_STATUTORY_SAFE_HARBOR_NOTICE,
  };
}
