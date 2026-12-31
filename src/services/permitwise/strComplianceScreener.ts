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
  evaluateLiquorScreening,
  type LiquorScreeningResult,
} from './liquorComplianceService';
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

export interface StrComplianceInput {
  zoneCode: string;
  guestRooms: number;
  residentOperator: boolean;
}

export interface StrComplianceResult {
  zoneCode: string;
  zoneName: string;
  zoneCategory: DmsZoneCategory;
  guestRooms: number;
  residentOperator: boolean;
  pathway: RegulatoryStatus;
  pathwayLabel: string;
  canonicalUseName: string;
  applicationType: string | null;
  statutoryCitation: string;
  summary: string;
  conditions: string[];
  maxGuestRoomsForPathway: number | null;
  maxPayingGuestsNote: string | null;
  liquorScreening: LiquorScreeningResult;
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

/**
 * Evaluates an indicative CoCT DMS 2015 short-term rental compliance pathway
 * from base zoning, guest room count, and resident-operator status.
 */
export function screenStrCompliance(input: StrComplianceInput): StrComplianceResult {
  const guestRooms = normalizeGuestRooms(input.guestRooms);
  const residentOperator = Boolean(input.residentOperator);
  const rules = getDmsZoningRules(input.zoneCode || 'SR1');
  const liquorScreening = evaluateLiquorScreening(rules.code);

  // Single Residential 1 (SR1): explicit B&B (Additional Use) vs Guest House (Consent Use) vs Rezoning
  if (rules.code === 'SR1') {
    const bnbRule = rules.additionalUses.find(
      (u) => u.useName.toLowerCase() === 'bed and breakfast establishment'
    );
    const guestHouseRule = rules.consentUses.find(
      (u) => u.useName.toLowerCase() === 'guest house'
    );

    const bnbMaxRooms = extractGuestRoomCeiling(bnbRule?.scaleConditions) ?? 3;
    const guestHouseMaxRooms = extractGuestRoomCeiling(guestHouseRule?.scaleConditions) ?? 6;
    const bnbCitation = sanitizeCitation(bnbRule?.sectionReference || 'CoCT MPBL Item 21(b)');
    const guestHouseCitation = sanitizeCitation(
      guestHouseRule?.sectionReference || 'CoCT MPBL Item 21(c)'
    );
    const bnbScaleNote =
      bnbRule?.scaleConditions?.find((sc) => sc.metric === 'guest_rooms')?.policyNote ||
      'Maximum 3 guest bedrooms and maximum 6 paying guests';

    if (guestRooms <= bnbMaxRooms && residentOperator) {
      return {
        zoneCode: rules.code,
        zoneName: rules.name,
        zoneCategory: rules.category,
        guestRooms,
        residentOperator,
        pathway: 'ADDITIONAL_USE',
        pathwayLabel: 'Indicative Additional Use Compliance',
        canonicalUseName: bnbRule?.useName || 'Bed and breakfast establishment',
        applicationType: null,
        statutoryCitation: bnbCitation,
        summary: `Letting ${guestRooms} guest ${guestRooms === 1 ? 'room' : 'rooms'} with a resident operator falls within SR1 Additional Use limits for a Bed and breakfast establishment under ${bnbCitation}.`,
        conditions: [
          'Operator or owner must permanently reside on the property',
          `Maximum ${bnbMaxRooms} guest bedrooms available for transient letting`,
          'Maximum 6 paying guests accommodated at any one time',
          'Confirm title deed restrictions, servitude clauses, and body corporate rules before operating',
        ],
        maxGuestRoomsForPathway: bnbMaxRooms,
        maxPayingGuestsNote: bnbScaleNote,
        liquorScreening,
        disclaimer: STATUTORY_DISCLAIMER,
      };
    }

    if (guestRooms <= guestHouseMaxRooms) {
      const reason = !residentOperator
        ? `Operating without a resident on-site operator does not satisfy SR1 Additional Use B&B conditions under ${bnbCitation}.`
        : `Letting ${guestRooms} guest rooms exceeds the SR1 Additional Use ceiling of ${bnbMaxRooms} guest bedrooms under ${bnbCitation}.`;

      return {
        zoneCode: rules.code,
        zoneName: rules.name,
        zoneCategory: rules.category,
        guestRooms,
        residentOperator,
        pathway: 'CONSENT_REQUIRED',
        pathwayLabel: 'Section 42(i) Consent Use Required',
        canonicalUseName: guestHouseRule?.useName || 'Guest house',
        applicationType: sanitizeCitation(
          guestHouseRule?.applicationType || 'Section 42(i) Consent Use'
        ),
        statutoryCitation: guestHouseCitation,
        summary: `${reason} Indicative pathway requires a Section 42(i) Consent Use application for a Guest house under ${guestHouseCitation} (up to ${guestHouseMaxRooms} guest rooms).`,
        conditions: [
          'Formal municipal Section 42(i) Consent Use application with neighbour notification',
          `Guest house ceiling of ${guestHouseMaxRooms} guest rooms under ${guestHouseCitation}`,
          'On-site parking provision and title deed restrictive condition check required',
          'Municipal rates category may be reviewed toward Commercial tariffs upon consent approval',
        ],
        maxGuestRoomsForPathway: guestHouseMaxRooms,
        maxPayingGuestsNote: null,
        liquorScreening,
        disclaimer: STATUTORY_DISCLAIMER,
      };
    }

    return {
      zoneCode: rules.code,
      zoneName: rules.name,
      zoneCategory: rules.category,
      guestRooms,
      residentOperator,
      pathway: 'REZONING_REQUIRED',
      pathwayLabel: 'Section 42(a) Rezoning Required',
      canonicalUseName: 'Guest house / Hotel (exceeds 6 guest rooms)',
      applicationType: 'Section 42(a) Rezoning Application',
      statutoryCitation: 'CoCT MPBL Section 42(a)',
      summary: `Operating ${guestRooms} guest rooms exceeds the SR1 Guest house consent ceiling of ${guestHouseMaxRooms} rooms. Indicative pathway requires a formal Section 42(a) Rezoning or departure application.`,
      conditions: [
        `Exceeds the ${guestHouseMaxRooms}-room Guest house scale limit in ${rules.code}`,
        'Requires formal Section 42(a) Rezoning application to an appropriate commercial or general residential zone',
        'Traffic, parking, bulk, and title deed restrictive condition verification required',
      ],
      maxGuestRoomsForPathway: guestHouseMaxRooms,
      maxPayingGuestsNote: null,
      liquorScreening,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  // Non-SR1 zones: derive indicative pathway directly from DMS_2015_RULES_MATRIX
  const primaryHotelOrBoarding = rules.primaryUses.find((u) => {
    const lower = u.useName.toLowerCase();
    return lower === 'hotel' || lower === 'boarding house';
  });
  if (primaryHotelOrBoarding) {
    const citation = sanitizeCitation(
      primaryHotelOrBoarding.sectionReference || 'CoCT DMS 2015 Part 2'
    );
    return {
      zoneCode: rules.code,
      zoneName: rules.name,
      zoneCategory: rules.category,
      guestRooms,
      residentOperator,
      pathway: 'PRIMARY_RIGHT',
      pathwayLabel: 'Primary Right Accommodation Zone',
      canonicalUseName: primaryHotelOrBoarding.useName,
      applicationType: null,
      statutoryCitation: citation,
      summary: `${rules.code} (${rules.name}) lists ${primaryHotelOrBoarding.useName} as a primary right under ${citation}, subject to building plan compliance, fire safety, and body corporate rules.`,
      conditions: [
        `Primary right under ${citation}`,
        'Verify sectional title conduct rules, fire compliance, and business licensing',
        'Commercial or mixed-use parcels are typically rated on Commercial municipal tariffs',
      ],
      maxGuestRoomsForPathway: null,
      maxPayingGuestsNote: null,
      liquorScreening,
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
      liquorScreening,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  if (consentGuestHouse) {
    const citation = sanitizeCitation(
      consentGuestHouse.sectionReference || 'CoCT MPBL Section 42(i)'
    );
    if (guestRooms <= 6) {
      return {
        zoneCode: rules.code,
        zoneName: rules.name,
        zoneCategory: rules.category,
        guestRooms,
        residentOperator,
        pathway: 'CONSENT_REQUIRED',
        pathwayLabel: 'Section 42(i) Consent Use Required',
        canonicalUseName: consentGuestHouse.useName,
        applicationType: sanitizeCitation(
          consentGuestHouse.applicationType || 'Section 42(i) Consent Use'
        ),
        statutoryCitation: citation,
        summary: `Guest house use in ${rules.code} (${rules.name}) requires a Section 42(i) Consent Use application under ${citation}.`,
        conditions: [
          `Formal municipal Section 42(i) Consent Use application under ${citation}`,
          'Verify title deed restrictions and sectional title body corporate rules',
          'Commercial reclassification may apply if operated as a commercial accommodation establishment',
        ],
        maxGuestRoomsForPathway: 6,
        maxPayingGuestsNote: null,
        liquorScreening,
        disclaimer: STATUTORY_DISCLAIMER,
      };
    }

    return {
      zoneCode: rules.code,
      zoneName: rules.name,
      zoneCategory: rules.category,
      guestRooms,
      residentOperator,
      pathway: 'REZONING_REQUIRED',
      pathwayLabel: 'Section 42(a) Rezoning Required',
      canonicalUseName: 'Guest house / Hotel (exceeds 6 guest rooms)',
      applicationType: 'Section 42(a) Rezoning Application',
      statutoryCitation: 'CoCT MPBL Section 42(a)',
      summary: `Operating ${guestRooms} guest rooms exceeds standard 6-room Guest house consent scale in ${rules.code}. Indicative pathway requires a Section 42(a) Rezoning application.`,
      conditions: [
        `Exceeds standard 6-room Guest house consent scale in ${rules.code}`,
        'Requires formal Section 42(a) Rezoning or departure assessment by a registered town planner',
      ],
      maxGuestRoomsForPathway: 6,
      maxPayingGuestsNote: null,
      liquorScreening,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  return {
    zoneCode: rules.code,
    zoneName: rules.name,
    zoneCategory: rules.category,
    guestRooms,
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
    liquorScreening,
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
