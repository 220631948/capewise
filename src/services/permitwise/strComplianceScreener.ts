/**
 * ============================================================
 * FILE: src/services/permitwise/strComplianceScreener.ts
 * PURPOSE:
 *   Pure, deterministic short-term rental (STR) zoning compliance and
 *   FY2026/27 residential-to-commercial municipal rates-shock screener
 *   for Cape Town properties under CoCT DMS 2015.
 *
 * RESPONSIBILITIES:
 *   - Read statutory accommodation rules from DMS_2015_RULES_MATRIX
 *   - Classify guest room count, resident-operator status, and base zone
 *     into indicative regulatory pathways (PRIMARY_RIGHT, ADDITIONAL_USE,
 *     CONSENT_REQUIRED, REZONING_REQUIRED) with plain-English MPBL citations
 *   - Delegate FY2026/27 residential vs commercial rates math exclusively to
 *     computeCoctRates() and surface the R620,000 exemption loss & 0% VAT notices
 *   - Preserve STATUTORY_DISCLAIMER advisory framing on every output
 *
 * ARCHITECTURE ROLE:
 *   Domain helper consumed by the public /str-screener route (StrScreenerPage)
 *   and its unit test suite. Pure and SSR-safe with zero network or DOM access.
 *
 * KEY ELEMENTS:
 *   - STR_SUPPORTED_ZONES
 *   - screenStrCompliance()
 *   - computeStrRatesShock()
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (DMS_2015_RULES_MATRIX, getDmsZoningRules, STATUTORY_DISCLAIMER)
 *   - @/services/SpatialComputationService (computeCoctRates, COCT_POST_SAPOA_2026_27_FACTORS)
 *   - @/config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *
 * DATA FLOW:
 *   Input: { zoneCode, guestRooms, residentOperator } and marketValueZar
 *   Output: Indicative DMS 2015 pathway determination and FY2026/27 rates shock
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Removed boarding house from PRIMARY_RIGHT, failed closed on
 *     empty/unrecognized zones, added optional payingGuests + DMS Item 24(a)
 *     6-guest and 30-consecutive-day checks, and replaced unverified 6-room
 *     Guest house statutory ceiling language with advisory guidance.
 *   - 2026-12-28: Created for public /str-screener compliance and rates-shock route.
 *
 * AI AGENT NOTES:
 *   - Never hardcode municipal rate factors; always delegate to computeCoctRates().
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
}

export interface StrComplianceResult {
  zoneCode: string;
  zoneName: string;
  zoneCategory: DmsZoneCategory;
  guestRooms: number;
  payingGuests?: number | null;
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

function extractGuestRoomCeiling(
  scaleConditions?: Array<{ metric: string; max?: number }>
): number | null {
  if (!scaleConditions) return null;
  const match = scaleConditions.find((sc) => sc.metric === 'guest_rooms');
  return typeof match?.max === 'number' && Number.isFinite(match.max) ? match.max : null;
}

const BNB_MAX_PAYING_GUESTS = 6;
const TRANSIENT_GUEST_MAX_CONSECUTIVE_DAYS = 30;
const GUEST_HOUSE_NO_STATUTORY_CEILING_ADVISORY =
  'DMS 2015 Schedule 3 sets no fixed 6-room statutory ceiling for a Guest house; scale, on-site parking, and whether larger operations are assessed as a Hotel are determined by the City of Cape Town during municipal assessment.';

function normalizePayingGuests(raw?: number): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return null;
  }
  if (raw < 1) {
    return 1;
  }
  return Math.min(200, Math.round(raw));
}

/**
 * Evaluates an indicative CoCT DMS 2015 short-term rental compliance pathway
 * from base zoning, guest room count, optional paying guest count, and
 * resident-operator status. Fails closed when zoneCode is blank or unrecognized.
 */
export function screenStrCompliance(input: StrComplianceInput): StrComplianceResult {
  const guestRooms = normalizeGuestRooms(input.guestRooms);
  const payingGuests = normalizePayingGuests(input.payingGuests);
  const residentOperator = Boolean(input.residentOperator);
  const rawZoneCode = typeof input.zoneCode === 'string' ? input.zoneCode.trim() : '';

  if (!rawZoneCode) {
    return {
      zoneCode: 'ZONING_UNAVAILABLE',
      zoneName: 'Base zoning unavailable',
      zoneCategory: 'OTHER',
      guestRooms,
      payingGuests,
      residentOperator,
      pathway: 'ZONING_UNAVAILABLE',
      pathwayLabel: 'Base Zoning Unavailable',
      canonicalUseName: 'Unavailable',
      applicationType: null,
      statutoryCitation: 'CoCT DMS 2015 Schedule 3',
      summary:
        'Parcel base zoning is blank or unverified. CapeWise fails closed and does not assume SR1 or confirm short-term rental rights until a valid City of Cape Town base zone is supplied.',
      conditions: [
        'Confirm the official parcel base zoning via a City of Cape Town MPBL Section 137 zoning certificate before operating',
        'No transient accommodation pathway is assumed without a verified DMS 2015 base zone',
      ],
      maxGuestRoomsForPathway: null,
      maxPayingGuestsNote: null,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  const rules = getDmsZoningRules(rawZoneCode);
  if (rules.category === 'OTHER') {
    return {
      zoneCode: 'ZONING_UNAVAILABLE',
      zoneName: `Unrecognized base zone (${rawZoneCode})`,
      zoneCategory: 'OTHER',
      guestRooms,
      payingGuests,
      residentOperator,
      pathway: 'ZONING_UNAVAILABLE',
      pathwayLabel: 'Base Zoning Unavailable',
      canonicalUseName: 'Unavailable',
      applicationType: null,
      statutoryCitation: 'CoCT DMS 2015 Schedule 3',
      summary: `Zoning code "${rawZoneCode}" is not recognized in the CoCT DMS 2015 schedule. CapeWise fails closed and does not default to SR1 or infer short-term rental rights.`,
      conditions: [
        'Confirm the official parcel base zoning via a City of Cape Town MPBL Section 137 zoning certificate before operating',
        'Verify any overlay zones, title deed restrictions, and sectional title conduct rules with a registered town planner',
      ],
      maxGuestRoomsForPathway: null,
      maxPayingGuestsNote: null,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  // Single Residential 1 (SR1): explicit B&B (Additional Use) vs Guest House (Consent Use)
  if (rules.code === 'SR1') {
    const bnbRule = rules.additionalUses.find(
      (u) => u.useName.toLowerCase() === 'bed and breakfast establishment'
    );
    const guestHouseRule = rules.consentUses.find(
      (u) => u.useName.toLowerCase() === 'guest house'
    );

    const bnbMaxRooms = extractGuestRoomCeiling(bnbRule?.scaleConditions) ?? 3;
    const bnbCitation = sanitizeCitation(bnbRule?.sectionReference || 'CoCT MPBL Item 21(b)');
    const guestHouseCitation = sanitizeCitation(
      guestHouseRule?.sectionReference || 'CoCT MPBL Item 21(c)'
    );
    const bnbScaleNote =
      bnbRule?.scaleConditions?.find((sc) => sc.metric === 'guest_rooms')?.policyNote ||
      `Maximum ${bnbMaxRooms} guest bedrooms and maximum ${BNB_MAX_PAYING_GUESTS} paying guests (transient stays up to ${TRANSIENT_GUEST_MAX_CONSECUTIVE_DAYS} consecutive days under CoCT MPBL Item 24(a))`;
    const exceedsPayingGuestCap = payingGuests !== null && payingGuests > BNB_MAX_PAYING_GUESTS;

    if (guestRooms <= bnbMaxRooms && !exceedsPayingGuestCap && residentOperator) {
      return {
        zoneCode: rules.code,
        zoneName: rules.name,
        zoneCategory: rules.category,
        guestRooms,
        payingGuests,
        residentOperator,
        pathway: 'ADDITIONAL_USE',
        pathwayLabel: 'Indicative Additional Use Compliance',
        canonicalUseName: bnbRule?.useName || 'Bed and breakfast establishment',
        applicationType: null,
        statutoryCitation: bnbCitation,
        summary: `Letting ${guestRooms} guest ${guestRooms === 1 ? 'room' : 'rooms'}${payingGuests !== null ? ` for up to ${payingGuests} paying ${payingGuests === 1 ? 'guest' : 'guests'}` : ''} with a resident operator falls within SR1 Additional Use limits for a Bed and breakfast establishment under ${bnbCitation} and CoCT MPBL Item 24(a).`,
        conditions: [
          'Operator or owner must permanently reside on the property',
          `Maximum ${bnbMaxRooms} guest bedrooms available for transient letting (CoCT MPBL Item 24(a))`,
          `Maximum ${BNB_MAX_PAYING_GUESTS} paying guests accommodated at any one time (CoCT MPBL Item 24(a))`,
          `Transient guests may not stay for more than ${TRANSIENT_GUEST_MAX_CONSECUTIVE_DAYS} consecutive days`,
          'Confirm title deed restrictions, servitude clauses, and body corporate rules before operating',
        ],
        maxGuestRoomsForPathway: bnbMaxRooms,
        maxPayingGuestsNote: bnbScaleNote,
        disclaimer: STATUTORY_DISCLAIMER,
      };
    }

    const reason = !residentOperator
      ? `Operating without a resident on-site operator does not satisfy SR1 Additional Use B&B conditions under ${bnbCitation} and CoCT MPBL Item 24(a).`
      : exceedsPayingGuestCap
        ? `Accommodating ${payingGuests} paying guests exceeds the SR1 Additional Use B&B limit of ${BNB_MAX_PAYING_GUESTS} paying guests under CoCT MPBL Item 24(a).`
        : `Letting ${guestRooms} guest rooms exceeds the SR1 Additional Use ceiling of ${bnbMaxRooms} guest bedrooms under ${bnbCitation} and CoCT MPBL Item 24(a).`;

    return {
      zoneCode: rules.code,
      zoneName: rules.name,
      zoneCategory: rules.category,
      guestRooms,
      payingGuests,
      residentOperator,
      pathway: 'CONSENT_REQUIRED',
      pathwayLabel: 'Section 42(i) Consent Use Required',
      canonicalUseName: guestHouseRule?.useName || 'Guest house',
      applicationType: sanitizeCitation(
        guestHouseRule?.applicationType || 'Section 42(i) Consent Use'
      ),
      statutoryCitation: guestHouseCitation,
      summary: `${reason} Indicative pathway requires a Section 42(i) Consent Use application for a Guest house under ${guestHouseCitation}. ${GUEST_HOUSE_NO_STATUTORY_CEILING_ADVISORY}`,
      conditions: [
        'Formal municipal Section 42(i) Consent Use application with neighbour notification',
        GUEST_HOUSE_NO_STATUTORY_CEILING_ADVISORY,
        `Transient guests may not stay for more than ${TRANSIENT_GUEST_MAX_CONSECUTIVE_DAYS} consecutive days`,
        'On-site parking provision and title deed restrictive condition check required',
        'Municipal rates category may be reviewed toward Commercial tariffs upon consent approval',
      ],
      maxGuestRoomsForPathway: null,
      maxPayingGuestsNote: null,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  // Non-SR1 zones: derive indicative pathway directly from DMS_2015_RULES_MATRIX
  // Only Hotel or Guest house confer a transient accommodation primary right (Boarding house is long-term lodging).
  const primaryTransientAccommodation = rules.primaryUses.find((u) => {
    const lower = u.useName.toLowerCase();
    return lower === 'hotel' || lower === 'guest house';
  });
  if (primaryTransientAccommodation) {
    const citation = sanitizeCitation(
      primaryTransientAccommodation.sectionReference || 'CoCT DMS 2015 Part 2'
    );
    return {
      zoneCode: rules.code,
      zoneName: rules.name,
      zoneCategory: rules.category,
      guestRooms,
      payingGuests,
      residentOperator,
      pathway: 'PRIMARY_RIGHT',
      pathwayLabel: 'Primary Right Accommodation Zone',
      canonicalUseName: primaryTransientAccommodation.useName,
      applicationType: null,
      statutoryCitation: citation,
      summary: `${rules.code} (${rules.name}) lists ${primaryTransientAccommodation.useName} as a primary right under ${citation}, subject to building plan compliance, fire safety, and body corporate rules.`,
      conditions: [
        `Primary right under ${citation}`,
        'Verify sectional title conduct rules, fire compliance, and liquor or business licensing',
        'Commercial or mixed-use parcels are typically rated on Commercial municipal tariffs',
      ],
      maxGuestRoomsForPathway: null,
      maxPayingGuestsNote: null,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  const consentHotel = rules.consentUses.find((u) => u.useName.toLowerCase() === 'hotel');
  const consentGuestHouse = rules.consentUses.find(
    (u) => u.useName.toLowerCase() === 'guest house'
  );

  if (consentHotel) {
    const citation = sanitizeCitation(consentHotel.sectionReference || 'CoCT MPBL Section 42(i)');
    return {
      zoneCode: rules.code,
      zoneName: rules.name,
      zoneCategory: rules.category,
      guestRooms,
      payingGuests,
      residentOperator,
      pathway: 'CONSENT_REQUIRED',
      pathwayLabel: 'Section 42(i) Consent Use Required',
      canonicalUseName: consentHotel.useName,
      applicationType: sanitizeCitation(consentHotel.applicationType || 'Section 42(i) Consent Use'),
      statutoryCitation: citation,
      summary: `Transient guest accommodation in ${rules.code} (${rules.name}) is guided through a Section 42(i) Consent Use pathway under ${citation}.`,
      conditions: [
        `Requires formal municipal Section 42(i) Consent Use application under ${citation}`,
        'Check sectional title body corporate conduct rules for short-term letting restrictions',
        'Confirm parking, fire egress, and municipal rating category implications',
      ],
      maxGuestRoomsForPathway: null,
      maxPayingGuestsNote: null,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  if (consentGuestHouse) {
    const citation = sanitizeCitation(
      consentGuestHouse.sectionReference || 'CoCT MPBL Section 42(i)'
    );
    return {
      zoneCode: rules.code,
      zoneName: rules.name,
      zoneCategory: rules.category,
      guestRooms,
      payingGuests,
      residentOperator,
      pathway: 'CONSENT_REQUIRED',
      pathwayLabel: 'Section 42(i) Consent Use Required',
      canonicalUseName: consentGuestHouse.useName,
      applicationType: sanitizeCitation(
        consentGuestHouse.applicationType || 'Section 42(i) Consent Use'
      ),
      statutoryCitation: citation,
      summary: `Guest house use in ${rules.code} (${rules.name}) requires a Section 42(i) Consent Use application under ${citation}. ${GUEST_HOUSE_NO_STATUTORY_CEILING_ADVISORY}`,
      conditions: [
        `Formal municipal Section 42(i) Consent Use application under ${citation}`,
        GUEST_HOUSE_NO_STATUTORY_CEILING_ADVISORY,
        'Verify title deed restrictions and sectional title body corporate rules',
        'Commercial reclassification may apply if operated as a commercial accommodation establishment',
      ],
      maxGuestRoomsForPathway: null,
      maxPayingGuestsNote: null,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  return {
    zoneCode: rules.code,
    zoneName: rules.name,
    zoneCategory: rules.category,
    guestRooms,
    payingGuests,
    residentOperator,
    pathway: 'REZONING_REQUIRED',
    pathwayLabel: 'Section 42(a) Rezoning Required',
    canonicalUseName: 'Guest house / Transient Accommodation',
    applicationType: 'Section 42(a) Rezoning Application',
    statutoryCitation: 'CoCT MPBL Section 42(a)',
    summary: `Transient short-term guest accommodation is not listed as a primary or consent accommodation use in ${rules.code} (${rules.name}). Indicative pathway requires a Section 42(a) Rezoning or formal zoning determination.`,
    conditions: [
      `Not listed as an as-of-right or consent accommodation use in ${rules.code}`,
      'Confirm zoning certificate, overlay zones, and title deed clauses with a registered town planner',
    ],
    maxGuestRoomsForPathway: null,
    maxPayingGuestsNote: null,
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
