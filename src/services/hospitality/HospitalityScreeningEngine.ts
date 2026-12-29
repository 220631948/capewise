/**
 * ============================================================
 * FILE: src/services/hospitality/HospitalityScreeningEngine.ts
 * PURPOSE:
 *   Pure, deterministic domain engine for Cape Town Short-Term Rental (STR)
 *   and boutique hospitality underwriting. Evaluates DMS 2015 zoning legality,
 *   Item 137 guest-room parking, FY2026/27 & FY2025 commercial rates
 *   reclassification deltas, user-parameterized seasonal STR yield, and
 *   room-count sensitivity matrices.
 *
 * RESPONSIBILITIES:
 *   - Evaluate parcel STR legality from DMS_2015_RULES_MATRIX (fail-closed to
 *     ZONING_UNAVAILABLE for missing or unrecognized zoning codes)
 *   - Delegate all Item 137 parking math to DevelopmentRightsService
 *   - Delegate all municipal rates math to computeCoctRates & coctFY2025
 *     in src/services/municipalRatesService.ts (zero duplicated tariffs)
 *   - Model user-parameterized Cape Town seasonal STR yield without ever
 *     fabricating ADR or occupancy assumptions
 *   - Preserve calculateRentalEstimate fail-closed behavior for LTR baselines
 *   - Generate 1-to-8 room sensitivity grids highlighting exact statutory
 *     Section 42(i) Consent Use, Rezoning, and Rates Reclassification triggers
 *
 * ARCHITECTURE ROLE:
 *   Pure, Turf-free, Node-free domain engine shared by Express routes
 *   (src/server/routes/hospitalityRoutes.ts), PDF builder, and React studio UI.
 *
 * KEY ELEMENTS:
 *   - HOSPITALITY_STATUTORY_DISCLAIMER
 *   - evaluateHospitalityCompliance()
 *   - computeHospitalityRatesDelta()
 *   - computeSeasonalStrYield()
 *   - buildRoomCountSensitivityMatrix()
 *   - screenHospitalityParcel()
 *   - rankScreenedParcels()
 *
 * DEPENDENCIES:
 *   - ../permitwise/dms2015RulesMatrix (getDmsZoningRules)
 *   - ../planning/DevelopmentRightsService (DevelopmentRightsService)
 *   - ../municipalRatesService (computeCoctRates, coctFY2025)
 *   - ../rentalService (calculateRentalEstimate)
 *   - ../../types/hospitality
 *
 * DATA FLOW:
 *   Input:  Parcel attributes + user-supplied seasonal underwriting assumptions
 *   Output: Deterministic compliance, parking, rates delta, and yield structures
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial deterministic engine for /app/hospitality studio.
 *
 * AI AGENT NOTES:
 *   - Never import @turf/*, pdf-lib, or node:crypto here so client bundles stay clean.
 *   - Never hardcode CoCT rates factors; always delegate to municipalRatesService.
 *   - Never fabricate ADR or occupancy figures when absent.
 * ============================================================
 */

import { getDmsZoningRules } from '../permitwise/dms2015RulesMatrix';
import {
  DevelopmentRightsService,
  type HospitalityAccommodationType,
} from '../planning/DevelopmentRightsService';
import { computeCoctRates, coctFY2025 } from '../municipalRatesService';
import { calculateRentalEstimate } from '../rentalService';
import type {
  HospitalityComplianceAssessment,
  HospitalityParcelInput,
  HospitalityRatesDelta,
  HospitalityScreenedParcel,
  ParkingZoneCode,
  RoomCountSensitivityRow,
  SeasonalYieldAssumptions,
  SeasonalYieldResult,
} from '../../types/hospitality';

export const HOSPITALITY_STATUTORY_DISCLAIMER =
  'Advisory notice under the Planning Profession Act 36 of 2002 Section 41: This screening output provides indicative spatial and statutory intelligence derived from the City of Cape Town Development Management Scheme (DMS 2015) and advertised municipal rates schedules. It is not a formal Section 13 zoning certificate, town planning opinion, or municipal rates determination. Confirm all land-use rights, title deed restrictions, body corporate conduct rules, and rating classifications with a SACPLAN-registered town planner and the City of Cape Town.';

/** Cape Town seasonal calendar split (365 days total). */
export const CAPE_TOWN_SEASON_DAYS = {
  peak: 121, // Dec-Mar
  shoulder: 122, // Apr, May, Oct, Nov
  offPeak: 122, // Jun-Sep
} as const;

const HOTEL_PRIMARY_ZONES = new Set(['GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7', 'MU2', 'MU3']);
const HOTEL_CONSENT_ZONES = new Set(['GR4', 'GR5', 'GR6', 'LB2']);
const BNB_ADDITIONAL_ZONES = new Set(['SR1', 'GR3', 'LB1', 'LB2']);
const GUEST_HOUSE_CONSENT_ZONES = new Set(['SR1', 'SR2', 'GR2', 'GR3', 'GR5', 'GR6', 'LB1', 'LB2']);

/**
 * Evaluates deterministic DMS 2015 STR / transient lodging legality for a parcel.
 * Fails closed to ZONING_UNAVAILABLE when zoning is missing or unrecognized.
 */
export function evaluateHospitalityCompliance(options: {
  zoningCode?: string | null;
  guestRooms: number;
  residentOperator: boolean;
}): HospitalityComplianceAssessment {
  const rawZoning = typeof options.zoningCode === 'string' ? options.zoningCode.trim() : '';
  const guestRooms = Math.max(1, Math.floor(Number.isFinite(options.guestRooms) ? options.guestRooms : 1));
  const residentOperator = Boolean(options.residentOperator);

  if (!rawZoning) {
    return {
      status: 'ZONING_UNAVAILABLE',
      normalizedZoneCode: null,
      zoneName: 'Zoning unavailable',
      accommodationType: null,
      statutoryUseName: null,
      applicationType: null,
      sectionReference: null,
      allowedRoomsWithoutConsent: null,
      consentTriggerRoomCount: null,
      rezoningTriggerRoomCount: null,
      commercialRatesTriggered: false,
      conditions: ['Verify base zoning via official City of Cape Town Section 13 zoning certificate.'],
      explanation: 'Parcel zoning code is missing; STR compliance cannot be determined.',
    };
  }

  const rules = getDmsZoningRules(rawZoning);
  if (rules.category === 'OTHER') {
    return {
      status: 'ZONING_UNAVAILABLE',
      normalizedZoneCode: null,
      zoneName: rules.name,
      accommodationType: null,
      statutoryUseName: null,
      applicationType: null,
      sectionReference: null,
      allowedRoomsWithoutConsent: null,
      consentTriggerRoomCount: null,
      rezoningTriggerRoomCount: null,
      commercialRatesTriggered: false,
      conditions: ['Unrecognized zoning designation; verify base zoning on official CoCT zoning map.'],
      explanation: `Zoning code "${rawZoning}" is not recognized in the CoCT DMS 2015 schedule.`,
    };
  }

  const code = rules.code;
  const hotelPrimary = rules.primaryUses.find((u) => u.useName === 'Hotel');
  const bnbAdditional = rules.additionalUses.find(
    (u) => u.useName === 'Bed and breakfast establishment'
  );
  const guestHouseConsent = rules.consentUses.find((u) => u.useName === 'Guest house');
  const hotelConsent = rules.consentUses.find((u) => u.useName === 'Hotel');

  // 1. Zones where Hotel / commercial transient lodging is a Primary Right (GB2-GB7, MU2, MU3)
  if (hotelPrimary || HOTEL_PRIMARY_ZONES.has(code)) {
    return {
      status: 'PRIMARY_RIGHT',
      normalizedZoneCode: code,
      zoneName: rules.name,
      accommodationType: guestRooms <= 3 && residentOperator ? 'bed_and_breakfast' : 'hotel',
      statutoryUseName: 'Hotel',
      applicationType: null,
      sectionReference: hotelPrimary?.sectionReference ?? 'CoCT MPBL Schedule 3',
      allowedRoomsWithoutConsent: null, // Uncapped by room count; constrained by bulk/parking
      consentTriggerRoomCount: null,
      rezoningTriggerRoomCount: null,
      commercialRatesTriggered: true,
      conditions: [
        'Transient lodging / Hotel permitted as a primary right subject to bulk, height, and Item 137 parking.',
        'Commercial property rating applies under City of Cape Town Rates Policy.',
      ],
      explanation: `${code} permits Hotel and commercial transient accommodation as a primary right without Section 42(i) Consent Use.`,
    };
  }

  // 2. Zones where B&B is an Additional Use (SR1, GR3, LB1, LB2)
  if (bnbAdditional || BNB_ADDITIONAL_ZONES.has(code)) {
    const hasHotelConsent = Boolean(hotelConsent || HOTEL_CONSENT_ZONES.has(code));
    if (residentOperator && guestRooms <= 3) {
      return {
        status: 'ADDITIONAL_USE',
        normalizedZoneCode: code,
        zoneName: rules.name,
        accommodationType: 'bed_and_breakfast',
        statutoryUseName: 'Bed and breakfast establishment',
        applicationType: null,
        sectionReference: bnbAdditional?.sectionReference ?? 'CoCT MPBL Item 21(b)',
        allowedRoomsWithoutConsent: 3,
        consentTriggerRoomCount: 4,
        rezoningTriggerRoomCount: hasHotelConsent ? null : 7,
        commercialRatesTriggered: false,
        conditions: [
          'Maximum 3 guest bedrooms and maximum 6 paying guests.',
          'Dominant use remains a dwelling house and the operator must reside on the property.',
          'Exceeding 3 guest rooms or removing owner-occupancy triggers Section 42(i) Consent Use and commercial rates.',
        ],
        explanation: `${code} permits an owner-occupied Bed and breakfast establishment up to 3 guest bedrooms as an Additional Use right.`,
      };
    }

    if (guestRooms <= 6) {
      return {
        status: 'CONSENT_REQUIRED',
        normalizedZoneCode: code,
        zoneName: rules.name,
        accommodationType: 'guest_house',
        statutoryUseName: 'Guest house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: guestHouseConsent?.sectionReference ?? 'CoCT MPBL Item 21(c)',
        allowedRoomsWithoutConsent: 3,
        consentTriggerRoomCount: residentOperator ? 4 : 1,
        rezoningTriggerRoomCount: hasHotelConsent ? null : 7,
        commercialRatesTriggered: true,
        conditions: [
          !residentOperator && guestRooms <= 3
            ? 'Non-owner-occupied STR cannot rely on Additional Use B&B rights; requires Guest house Section 42(i) Consent Use.'
            : '4 to 6 guest rooms require a Section 42(i) Consent Use application for a Guest house.',
          'Commercial property rates tariff applies upon hospitality/guest house classification.',
        ],
        explanation: `${code} requires Section 42(i) Consent Use for a Guest house (${guestRooms} guest rooms${residentOperator ? '' : ', non-resident operator'}).`,
      };
    }

    if (hasHotelConsent) {
      return {
        status: 'CONSENT_REQUIRED',
        normalizedZoneCode: code,
        zoneName: rules.name,
        accommodationType: 'hotel',
        statutoryUseName: 'Hotel',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: hotelConsent?.sectionReference ?? 'CoCT MPBL Schedule 3',
        allowedRoomsWithoutConsent: 3,
        consentTriggerRoomCount: 4,
        rezoningTriggerRoomCount: null,
        commercialRatesTriggered: true,
        conditions: [
          'Exceeding 6 guest rooms requires Section 42(i) Consent Use for a Hotel.',
          'Commercial property rates tariff applies.',
        ],
        explanation: `${code} requires Section 42(i) Consent Use for a Hotel above 6 guest rooms.`,
      };
    }

    return {
      status: 'REZONING_REQUIRED',
      normalizedZoneCode: code,
      zoneName: rules.name,
      accommodationType: 'hotel',
      statutoryUseName: 'Hotel',
      applicationType: 'Section 42(a) Rezoning',
      sectionReference: guestHouseConsent?.sectionReference ?? 'CoCT MPBL Item 21(c)',
      allowedRoomsWithoutConsent: 3,
      consentTriggerRoomCount: 4,
      rezoningTriggerRoomCount: 7,
      commercialRatesTriggered: true,
      conditions: [
        'Operations exceeding 6 guest rooms exceed municipal Guest house practice in this zone.',
        'Requires Section 42(a) Rezoning to a Business, Mixed Use, or high-density Residential zone.',
      ],
      explanation: `${guestRooms} guest rooms in ${code} exceeds the 6-room Guest house ceiling and triggers Section 42(a) Rezoning.`,
    };
  }

  // 3. Zones with Hotel as Consent Use (GR4, GR5, GR6)
  if (hotelConsent || HOTEL_CONSENT_ZONES.has(code)) {
    const isGuestHouseScale = guestRooms <= 6 && Boolean(guestHouseConsent);
    return {
      status: 'CONSENT_REQUIRED',
      normalizedZoneCode: code,
      zoneName: rules.name,
      accommodationType: isGuestHouseScale ? 'guest_house' : 'hotel',
      statutoryUseName: isGuestHouseScale ? 'Guest house' : 'Hotel',
      applicationType: 'Section 42(i) Consent Use',
      sectionReference: (isGuestHouseScale ? guestHouseConsent : hotelConsent)?.sectionReference ?? 'CoCT MPBL Schedule 3',
      allowedRoomsWithoutConsent: 0,
      consentTriggerRoomCount: 1,
      rezoningTriggerRoomCount: null,
      commercialRatesTriggered: true,
      conditions: [
        'Transient accommodation requires Section 42(i) Consent Use in this General Residential sub-zone.',
        'Sectional title schemes may additionally restrict short-term letting via body corporate conduct rules.',
        'Commercial property rates tariff applies to dedicated commercial STR/hotel operation.',
      ],
      explanation: `${code} requires Section 42(i) Consent Use for ${isGuestHouseScale ? 'Guest house' : 'Hotel'} transient lodging.`,
    };
  }

  // 4. Zones with Guest house as Consent Use only (SR2, GR2)
  if (guestHouseConsent || GUEST_HOUSE_CONSENT_ZONES.has(code)) {
    if (guestRooms <= 6) {
      return {
        status: 'CONSENT_REQUIRED',
        normalizedZoneCode: code,
        zoneName: rules.name,
        accommodationType: 'guest_house',
        statutoryUseName: 'Guest house',
        applicationType: 'Section 42(i) Consent Use',
        sectionReference: guestHouseConsent?.sectionReference ?? 'CoCT MPBL Schedule 3',
        allowedRoomsWithoutConsent: 0,
        consentTriggerRoomCount: 1,
        rezoningTriggerRoomCount: 7,
        commercialRatesTriggered: true,
        conditions: [
          'Guest house up to 6 rooms requires Section 42(i) Consent Use.',
          'Commercial property rates tariff applies.',
        ],
        explanation: `${code} permits a Guest house up to 6 rooms only via Section 42(i) Consent Use.`,
      };
    }

    return {
      status: 'REZONING_REQUIRED',
      normalizedZoneCode: code,
      zoneName: rules.name,
      accommodationType: 'hotel',
      statutoryUseName: 'Hotel',
      applicationType: 'Section 42(a) Rezoning',
      sectionReference: guestHouseConsent?.sectionReference ?? 'CoCT MPBL Schedule 3',
      allowedRoomsWithoutConsent: 0,
      consentTriggerRoomCount: 1,
      rezoningTriggerRoomCount: 7,
      commercialRatesTriggered: true,
      conditions: [
        'Exceeding 6 guest rooms in this zone requires Section 42(a) Rezoning.',
      ],
      explanation: `${guestRooms} guest rooms in ${code} exceeds the 6-room Guest house limit and requires rezoning.`,
    };
  }

  // 5. Local Commercial / Suburban Mixed (GB1, MU1) - Boarding house / Dwelling primary; STR/Hotel needs Consent/Rezoning
  if (code === 'GB1' || code === 'MU1') {
    return {
      status: 'CONSENT_REQUIRED',
      normalizedZoneCode: code,
      zoneName: rules.name,
      accommodationType: guestRooms <= 6 ? 'guest_house' : 'hotel',
      statutoryUseName: guestRooms <= 6 ? 'Guest house' : 'Hotel',
      applicationType: 'Section 42(i) Consent Use',
      sectionReference: rules.primaryUses[0]?.sectionReference ?? 'CoCT MPBL Schedule 3',
      allowedRoomsWithoutConsent: 0,
      consentTriggerRoomCount: 1,
      rezoningTriggerRoomCount: null,
      commercialRatesTriggered: true,
      conditions: [
        `${code} lists Business premises and Flats as primary rights; dedicated transient lodging requires municipal consent confirmation.`,
        'Commercial property rates tariff applies.',
      ],
      explanation: `${code} requires municipal consent confirmation for dedicated transient lodging (${guestRooms} rooms).`,
    };
  }

  // 6. All other zones (GR1, GI1, GI2, etc.) - Rezoning required
  return {
    status: 'REZONING_REQUIRED',
    normalizedZoneCode: code,
    zoneName: rules.name,
    accommodationType: 'hotel',
    statutoryUseName: null,
    applicationType: 'Section 42(a) Rezoning',
    sectionReference: rules.primaryUses[0]?.sectionReference ?? 'CoCT MPBL Schedule 3',
    allowedRoomsWithoutConsent: 0,
    consentTriggerRoomCount: null,
    rezoningTriggerRoomCount: 1,
    commercialRatesTriggered: true,
    conditions: [
      `Transient lodging is not a permitted primary, additional, or consent use in ${code}.`,
      'Requires a formal Section 42(a) Rezoning application.',
    ],
    explanation: `${code} does not permit short-term rental or transient hospitality uses without rezoning.`,
  };
}

/**
 * Computes side-by-side Residential vs Commercial municipal rates deltas for
 * FY2026/27 post-SAPOA and FY2025 by delegating strictly to municipalRatesService.
 */
export function computeHospitalityRatesDelta(marketValueZar: number): HospitalityRatesDelta {
  if (!Number.isFinite(marketValueZar) || marketValueZar <= 0) {
    throw new RangeError('Market valuation must be a positive finite ZAR amount.');
  }

  const res26 = computeCoctRates({
    marketValueZar,
    category: 'residential',
    includeFixedUtilities: false,
  });
  const comm26 = computeCoctRates({
    marketValueZar,
    category: 'commercial',
    includeFixedUtilities: false,
  });

  const fy25Res = coctFY2025(marketValueZar, 'Single Residential 1');
  const fy25Comm = coctFY2025(marketValueZar, 'General Business GB1');

  const fy25ResAnnual = Math.round(fy25Res.monthlyPropertyRatesZar * 12);
  const fy25CommAnnual = Math.round(fy25Comm.monthlyPropertyRatesZar * 12);

  const annualDelta26 = comm26.annualRatesZar - res26.annualRatesZar;
  const monthlyDelta26 = comm26.monthlyRatesZar - res26.monthlyRatesZar;
  const multiplier =
    res26.annualRatesZar > 0
      ? Math.round((comm26.annualRatesZar / res26.annualRatesZar) * 100) / 100
      : null;

  return {
    marketValueZar,
    fy2026_27: {
      residentialAnnualZar: res26.annualRatesZar,
      residentialMonthlyZar: res26.monthlyRatesZar,
      commercialAnnualZar: comm26.annualRatesZar,
      commercialMonthlyZar: comm26.monthlyRatesZar,
      annualDeltaZar: annualDelta26,
      monthlyDeltaZar: monthlyDelta26,
      multiplier,
      residentialExemptionZar: res26.exemptValueZar,
      rebateCapExceeded: res26.rebateCapExceeded,
    },
    fy2025: {
      residentialAnnualZar: fy25ResAnnual,
      residentialMonthlyZar: fy25Res.monthlyPropertyRatesZar,
      commercialAnnualZar: fy25CommAnnual,
      commercialMonthlyZar: fy25Comm.monthlyPropertyRatesZar,
      annualDeltaZar: fy25CommAnnual - fy25ResAnnual,
      monthlyDeltaZar: fy25Comm.monthlyPropertyRatesZar - fy25Res.monthlyPropertyRatesZar,
    },
  };
}

/**
 * Computes user-parameterized seasonal STR yield for Cape Town.
 * Never fabricates ADR or occupancy; fails closed to ASSUMPTIONS_REQUIRED when
 * required user assumptions are missing or invalid.
 */
export function computeSeasonalStrYield(options: {
  parcel: HospitalityParcelInput;
  assumptions: SeasonalYieldAssumptions;
  commercialRatesTriggered: boolean;
  ratesDelta: HospitalityRatesDelta | null;
}): SeasonalYieldResult {
  const { parcel, assumptions, commercialRatesTriggered, ratesDelta } = options;

  // Always preserve calculateRentalEstimate fail-closed behavior for LTR baseline
  const ltrEstimate = calculateRentalEstimate(
    parcel.erfAreaSqm ?? undefined,
    parcel.zoningCode ?? undefined,
    'City of Cape Town',
    'Residential',
    assumptions.guestRooms,
    parcel.recentRentalsNearby,
    parcel.marketValueZar ?? undefined
  );

  const ltrAnnualRent =
    ltrEstimate.estimatedMonthlyRent !== null
      ? Math.round(ltrEstimate.estimatedMonthlyRent * 12)
      : null;
  const ltrNetYieldPct =
    ltrAnnualRent !== null &&
    parcel.marketValueZar &&
    parcel.marketValueZar > 0 &&
    ratesDelta
      ? Math.round(
          ((ltrAnnualRent - ratesDelta.fy2026_27.residentialAnnualZar) /
            parcel.marketValueZar) *
            10000
        ) / 100
      : null;

  const longTermRentalBaseline = {
    estimatedMonthlyRentZar: ltrEstimate.estimatedMonthlyRent,
    estimatedAnnualRentZar: ltrAnnualRent,
    estimationMethod: ltrEstimate.estimationMethod,
    netYieldPct: ltrNetYieldPct,
  };

  const adr = assumptions.adrZar;
  const peak = assumptions.peakOccupancyPct;
  const shoulder = assumptions.shoulderOccupancyPct;
  const offPeak = assumptions.offPeakOccupancyPct;
  const opExPct = assumptions.operatingExpensePct;
  const guestRooms = Math.max(1, Math.floor(assumptions.guestRooms));

  const hasValidAssumptions =
    typeof adr === 'number' &&
    Number.isFinite(adr) &&
    adr > 0 &&
    typeof peak === 'number' &&
    Number.isFinite(peak) &&
    peak >= 0 &&
    peak <= 100 &&
    typeof shoulder === 'number' &&
    Number.isFinite(shoulder) &&
    shoulder >= 0 &&
    shoulder <= 100 &&
    typeof offPeak === 'number' &&
    Number.isFinite(offPeak) &&
    offPeak >= 0 &&
    offPeak <= 100 &&
    Number.isFinite(opExPct) &&
    opExPct >= 0 &&
    opExPct <= 100;

  if (!hasValidAssumptions) {
    return {
      status: 'ASSUMPTIONS_REQUIRED',
      reason: 'Supply explicit nightly ADR and Peak/Shoulder/Off-Peak occupancy bands to compute seasonal STR yield.',
      guestRooms,
      adrZar: adr ?? null,
      blendedOccupancyPct: null,
      annualRoomNightsSold: null,
      grossAnnualRevenueZar: null,
      operatingExpensesZar: null,
      effectiveAnnualRatesZar: ratesDelta
        ? commercialRatesTriggered
          ? ratesDelta.fy2026_27.commercialAnnualZar
          : ratesDelta.fy2026_27.residentialAnnualZar
        : null,
      residentialAnnualRatesZar: ratesDelta?.fy2026_27.residentialAnnualZar ?? null,
      commercialAnnualRatesZar: ratesDelta?.fy2026_27.commercialAnnualZar ?? null,
      netOperatingIncomeZar: null,
      grossYieldPct: null,
      netYieldPct: null,
      longTermRentalBaseline,
    };
  }

  const occupiedNightsPerRoom =
    CAPE_TOWN_SEASON_DAYS.peak * (peak / 100) +
    CAPE_TOWN_SEASON_DAYS.shoulder * (shoulder / 100) +
    CAPE_TOWN_SEASON_DAYS.offPeak * (offPeak / 100);

  const blendedOccupancyPct = Math.round((occupiedNightsPerRoom / 365) * 10000) / 100;
  const annualRoomNightsSold = Math.round(occupiedNightsPerRoom * guestRooms);
  const grossAnnualRevenueZar = Math.round(occupiedNightsPerRoom * guestRooms * adr);
  const operatingExpensesZar = Math.round(grossAnnualRevenueZar * (opExPct / 100));

  const residentialAnnualRatesZar = ratesDelta?.fy2026_27.residentialAnnualZar ?? null;
  const commercialAnnualRatesZar = ratesDelta?.fy2026_27.commercialAnnualZar ?? null;
  const effectiveAnnualRatesZar = ratesDelta
    ? commercialRatesTriggered
      ? ratesDelta.fy2026_27.commercialAnnualZar
      : ratesDelta.fy2026_27.residentialAnnualZar
    : null;

  const netOperatingIncomeZar =
    grossAnnualRevenueZar - operatingExpensesZar - (effectiveAnnualRatesZar ?? 0);

  const marketValue =
    typeof parcel.marketValueZar === 'number' && Number.isFinite(parcel.marketValueZar) && parcel.marketValueZar > 0
      ? parcel.marketValueZar
      : null;

  const grossYieldPct =
    marketValue !== null
      ? Math.round((grossAnnualRevenueZar / marketValue) * 10000) / 100
      : null;
  const netYieldPct =
    marketValue !== null
      ? Math.round((netOperatingIncomeZar / marketValue) * 10000) / 100
      : null;

  return {
    status: 'COMPUTED',
    guestRooms,
    adrZar: adr,
    blendedOccupancyPct,
    annualRoomNightsSold,
    grossAnnualRevenueZar,
    operatingExpensesZar,
    effectiveAnnualRatesZar,
    residentialAnnualRatesZar,
    commercialAnnualRatesZar,
    netOperatingIncomeZar,
    grossYieldPct,
    netYieldPct,
    longTermRentalBaseline,
  };
}

/**
 * Screens a single candidate parcel for STR compliance, Item 137 parking,
 * FY2026/27 & FY2025 rates deltas, and seasonal yield.
 */
export function screenHospitalityParcel(
  parcel: HospitalityParcelInput,
  assumptions: SeasonalYieldAssumptions,
  lookupMeta?: { lookupStatus?: 'ok' | 'partial_failure' | 'zoning_unavailable'; lookupError?: string }
): HospitalityScreenedParcel {
  const compliance = evaluateHospitalityCompliance({
    zoningCode: parcel.zoningCode,
    guestRooms: assumptions.guestRooms,
    residentOperator: assumptions.residentOperator,
  });

  const parkingZone: ParkingZoneCode = parcel.parkingZone ?? assumptions.parkingZone ?? 'Standard';
  const parking =
    compliance.accommodationType !== null
      ? DevelopmentRightsService.calculateHospitalityParkingBays({
          accommodationType: compliance.accommodationType as HospitalityAccommodationType,
          guestRooms: assumptions.guestRooms,
          parkingZone,
          residentOperator: assumptions.residentOperator,
        })
      : null;

  const hasValidValue =
    typeof parcel.marketValueZar === 'number' &&
    Number.isFinite(parcel.marketValueZar) &&
    parcel.marketValueZar > 0;

  const ratesDelta = hasValidValue
    ? computeHospitalityRatesDelta(parcel.marketValueZar as number)
    : null;

  const yieldSummary = computeSeasonalStrYield({
    parcel,
    assumptions,
    commercialRatesTriggered: compliance.commercialRatesTriggered,
    ratesDelta,
  });

  const lookupStatus =
    lookupMeta?.lookupStatus ??
    (compliance.status === 'ZONING_UNAVAILABLE' ? 'zoning_unavailable' : 'ok');

  return {
    rank: null,
    erfId: parcel.erfId,
    erfNumber: parcel.erfNumber,
    suburb: parcel.suburb,
    centroid: parcel.centroid,
    zoningCode: compliance.normalizedZoneCode ?? parcel.zoningCode ?? null,
    marketValueZar: hasValidValue ? (parcel.marketValueZar as number) : null,
    erfAreaSqm:
      typeof parcel.erfAreaSqm === 'number' && Number.isFinite(parcel.erfAreaSqm) && parcel.erfAreaSqm > 0
        ? parcel.erfAreaSqm
        : null,
    lookupStatus,
    ...(lookupMeta?.lookupError ? { lookupError: lookupMeta.lookupError } : {}),
    compliance,
    parking,
    ratesDelta,
    yieldSummary,
  };
}

const COMPLIANCE_SORT_WEIGHT: Record<HospitalityComplianceAssessment['status'], number> = {
  PRIMARY_RIGHT: 4,
  ADDITIONAL_USE: 3,
  CONSENT_REQUIRED: 2,
  REZONING_REQUIRED: 1,
  ZONING_UNAVAILABLE: 0,
};

/**
 * Ranks screened parcels descending by net yield (then compliance tier) while
 * keeping ZONING_UNAVAILABLE / failed lookups at the bottom with rank = null.
 */
export function rankScreenedParcels(
  items: HospitalityScreenedParcel[]
): HospitalityScreenedParcel[] {
  const sorted = items.slice().sort((a, b) => {
    const aAvail = a.compliance.status !== 'ZONING_UNAVAILABLE' && a.lookupStatus !== 'partial_failure';
    const bAvail = b.compliance.status !== 'ZONING_UNAVAILABLE' && b.lookupStatus !== 'partial_failure';
    if (aAvail !== bAvail) return aAvail ? -1 : 1;

    const aYield = a.yieldSummary.netYieldPct;
    const bYield = b.yieldSummary.netYieldPct;
    if (aYield !== null && bYield !== null && aYield !== bYield) {
      return bYield - aYield;
    }
    if (aYield !== null && bYield === null) return -1;
    if (aYield === null && bYield !== null) return 1;

    const tierDiff =
      COMPLIANCE_SORT_WEIGHT[b.compliance.status] - COMPLIANCE_SORT_WEIGHT[a.compliance.status];
    if (tierDiff !== 0) return tierDiff;

    return a.erfNumber.localeCompare(b.erfNumber);
  });

  let rankCounter = 1;
  return sorted.map((item) => {
    if (item.compliance.status === 'ZONING_UNAVAILABLE' || item.lookupStatus === 'partial_failure') {
      return { ...item, rank: null };
    }
    return { ...item, rank: rankCounter++ };
  });
}

/**
 * Generates a 1..maxRooms (default 8) room-count and rates reclassification
 * sensitivity matrix for a single parcel, highlighting exact threshold rows
 * where Section 42(i) Consent Use, Rezoning, or Commercial Rates activate.
 */
export function buildRoomCountSensitivityMatrix(options: {
  parcel: HospitalityParcelInput;
  assumptions: SeasonalYieldAssumptions;
  minRooms?: number;
  maxRooms?: number;
}): RoomCountSensitivityRow[] {
  const minRooms = Math.max(1, Math.floor(options.minRooms ?? 1));
  const maxRooms = Math.max(minRooms, Math.min(20, Math.floor(options.maxRooms ?? 8)));
  const rows: RoomCountSensitivityRow[] = [];

  const hasValidValue =
    typeof options.parcel.marketValueZar === 'number' &&
    Number.isFinite(options.parcel.marketValueZar) &&
    options.parcel.marketValueZar > 0;
  const ratesDelta = hasValidValue
    ? computeHospitalityRatesDelta(options.parcel.marketValueZar as number)
    : null;

  let prevStatus: HospitalityComplianceAssessment['status'] | null = null;
  let prevCommercial = false;

  for (let rooms = minRooms; rooms <= maxRooms; rooms += 1) {
    const rowAssumptions: SeasonalYieldAssumptions = {
      ...options.assumptions,
      guestRooms: rooms,
    };

    const compliance = evaluateHospitalityCompliance({
      zoningCode: options.parcel.zoningCode,
      guestRooms: rooms,
      residentOperator: rowAssumptions.residentOperator,
    });

    const parking =
      compliance.accommodationType !== null
        ? DevelopmentRightsService.calculateHospitalityParkingBays({
            accommodationType: compliance.accommodationType,
            guestRooms: rooms,
            parkingZone: options.parcel.parkingZone ?? rowAssumptions.parkingZone,
            residentOperator: rowAssumptions.residentOperator,
          })
        : null;

    const yieldResult = computeSeasonalStrYield({
      parcel: options.parcel,
      assumptions: rowAssumptions,
      commercialRatesTriggered: compliance.commercialRatesTriggered,
      ratesDelta,
    });

    const isConsentThreshold =
      compliance.status === 'CONSENT_REQUIRED' &&
      (prevStatus === 'ADDITIONAL_USE' ||
        prevStatus === 'PRIMARY_RIGHT' ||
        (prevStatus === null && compliance.consentTriggerRoomCount === rooms));

    const isRezoningThreshold =
      compliance.status === 'REZONING_REQUIRED' &&
      (prevStatus !== 'REZONING_REQUIRED' &&
        (prevStatus !== null || compliance.rezoningTriggerRoomCount === rooms));

    const isCommercialRatesThreshold =
      compliance.commercialRatesTriggered && (!prevCommercial && prevStatus !== null);

    rows.push({
      guestRooms: rooms,
      residentOperator: rowAssumptions.residentOperator,
      complianceStatus: compliance.status,
      statutoryUseName: compliance.statutoryUseName,
      applicationType: compliance.applicationType,
      isConsentThreshold,
      isRezoningThreshold,
      isCommercialRatesThreshold,
      commercialRatesTriggered: compliance.commercialRatesTriggered,
      parkingBaysRequired: parking?.totalBaysRequired ?? 0,
      effectiveAnnualRatesZar: yieldResult.effectiveAnnualRatesZar,
      ratesDeltaAnnualZar: ratesDelta?.fy2026_27.annualDeltaZar ?? null,
      grossAnnualRevenueZar: yieldResult.grossAnnualRevenueZar,
      netOperatingIncomeZar: yieldResult.netOperatingIncomeZar,
      netYieldPct: yieldResult.netYieldPct,
    });

    prevStatus = compliance.status;
    prevCommercial = compliance.commercialRatesTriggered;
  }

  return rows;
}
