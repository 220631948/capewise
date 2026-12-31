/**
 * ============================================================
 * FILE: src/services/permitwise/LiquorComplianceService.ts
 * PURPOSE:
 *   Deterministic Western Cape Liquor Act (Act 4 of 2008) & City of Cape Town
 *   Development Management Scheme (DMS 2015) liquor siting compliance engine,
 *   plus City of Cape Town Control of Undertakings that Sell Liquor to the
 *   Public By-law, 2013 trading-hours screening under WCLA Section 59.
 *
 * RESPONSIBILITIES:
 *   - Map normalized Cape Town zoning codes to DMS 2015 primary, additional,
 *     consent, or prohibited/rezoning rights for alcohol land uses
 *   - Evaluate WCLA Section 36(1)(b)-(c) zoning prerequisites for on-consumption
 *     and off-consumption liquor licence applications
 *   - Resolve CoCT 2013 Liquor Trading By-law Categories 1 to 4 default trading
 *     days and hours and Section 6 extended / Sunday off-consumption triggers
 *     under WCLA Section 59(1)-(2)
 *   - Fail closed (ZONING_UNAVAILABLE) whenever zoning is missing or unrecognized
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service in src/services/permitwise/ with zero network I/O,
 *   consumed by LiquorSitingWorkbench, liquorSitingDossierPdf, and tests.
 *
 * KEY ELEMENTS:
 *   - evaluateLiquorCompliance()
 *   - evaluateCoctTradingHours()
 *   - LIQUOR_STATUTORY_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - ./dms2015Registry (DMS_2015_RULES_MATRIX, getDmsZoningRules, matchLandUseIntent, normalizeDmsZoningCode)
 *   - ./DmsScheduleRepository (DMS_SCHEDULE_VERSION)
 *
 * DATA FLOW:
 *   Input:  LiquorComplianceInput (zoningCode, licenceType, venueSubtype, proposedTradingWindow)
 *   Output: Deterministic LiquorComplianceResult with zoning verdict, WCLA Section 36
 *           prerequisites, CoCT 2013 By-law Category 1-4 trading hours, and statutory disclaimer
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for Western Cape liquor licensing siting workbench.
 * ============================================================
 */

import {
  DMS_2015_RULES_MATRIX,
  DMS_SCHEDULE_VERSION,
  getDmsZoningRules,
  matchLandUseIntent,
  normalizeDmsZoningCode,
  type DmsZoneRules,
  type LandUseIntentMatch,
} from './dms2015Registry';

export type LiquorLicenceType = 'on_consumption' | 'off_consumption';

export type LiquorVenueSubtype =
  | 'restaurant_bar'
  | 'hotel_lounge'
  | 'place_of_entertainment'
  | 'tavern'
  | 'liquor_shop'
  | 'micro_manufacturer_taproom';

export type LiquorZoningComplianceStatus =
  | 'PERMITTED_PRIMARY'
  | 'PERMITTED_ADDITIONAL'
  | 'CONSENT_USE_REQUIRED'
  | 'REZONING_REQUIRED'
  | 'ZONING_UNAVAILABLE';

export type CoctBylawCategory = 'CATEGORY_1' | 'CATEGORY_2' | 'CATEGORY_3' | 'CATEGORY_4' | 'UNRESOLVED';

export interface ProposedTradingWindow {
  /** Proposed weekday / Saturday closing hour in 24h clock (e.g. 18, 20, 23, 24 for midnight, 26 for 02:00, 28 for 04:00). */
  closingHour24: number;
  /** Whether the operator proposes Sunday liquor trading. */
  sundayTradingRequested: boolean;
}

export interface LiquorComplianceInput {
  zoningCode: string | null | undefined;
  licenceType: LiquorLicenceType;
  venueSubtype?: LiquorVenueSubtype;
  proposedTradingWindow?: ProposedTradingWindow;
}

export interface WclaSection36Prerequisite {
  readonly requiredDocument: string;
  readonly statutoryCitation: string;
  readonly municipalApplicationRequired: boolean;
  readonly municipalApplicationType: string | null;
  readonly summary: string;
}

export interface CoctTradingHoursEvaluation {
  readonly bylawCategory: CoctBylawCategory;
  readonly categoryLabel: string;
  readonly statutoryCitation: string;
  readonly standardTradingDays: string;
  readonly standardOpeningTime: string;
  readonly standardClosingTime: string;
  readonly standardClosingHour24: number;
  readonly extendedHoursEligible: boolean;
  readonly maxExtendedClosingTime: string | null;
  readonly maxExtendedClosingHour24: number | null;
  readonly sundayDefaultPermitted: boolean;
  readonly sundaySection6Eligible: boolean;
  readonly sundayHoursWindow: string | null;
  readonly section6ExtendedHoursRequired: boolean;
  readonly section6SundayTradingRequired: boolean;
  readonly exceedsMaximumCeiling: boolean;
  readonly flags: readonly string[];
  readonly consentPrerequisites: readonly string[];
}

export interface LiquorComplianceResult {
  readonly status: LiquorZoningComplianceStatus;
  readonly normalizedZoneCode: string | null;
  readonly zoneName: string | null;
  readonly zoneCategory: DmsZoneRules['category'] | null;
  readonly licenceType: LiquorLicenceType;
  readonly venueSubtype: LiquorVenueSubtype;
  readonly mappedStatutoryUseName: string;
  readonly dmsMatch: LandUseIntentMatch | null;
  readonly dmsItemReference: string;
  readonly dmsScheduleVersion: string;
  readonly wclaSection36: WclaSection36Prerequisite;
  readonly tradingHours: CoctTradingHoursEvaluation;
  readonly statutoryCitations: readonly string[];
  readonly advisoryNotes: readonly string[];
  readonly statutoryDisclaimer: string;
}

export const LIQUOR_STATUTORY_DISCLAIMER =
  'Indicative regulatory intelligence only. This screening does not replace an official City of Cape Town zoning certificate, a South African Police Service Designated Liquor Officer (DLO) report, or formal adjudication by the Western Cape Liquor Authority (WCLA) Liquor Licensing Tribunal.';

const SUBTYPE_TO_STATUTORY_USE: Readonly<Record<LiquorVenueSubtype, string>> = Object.freeze({
  restaurant_bar: 'Sale of alcoholic beverages',
  hotel_lounge: 'Sale of alcoholic beverages',
  place_of_entertainment: 'Place of entertainment',
  tavern: 'Tavern',
  liquor_shop: 'Liquor shop',
  micro_manufacturer_taproom: 'Sale of alcoholic beverages',
});

export function defaultVenueSubtypeForLicence(licenceType: LiquorLicenceType): LiquorVenueSubtype {
  return licenceType === 'off_consumption' ? 'liquor_shop' : 'restaurant_bar';
}

function resolveCoctBylawCategory(zoneCode: string | null): {
  category: CoctBylawCategory;
  label: string;
} {
  if (!zoneCode) {
    return {
      category: 'UNRESOLVED',
      label: 'Unresolved (Zoning Unavailable)',
    };
  }

  if (/^GI[12]$/.test(zoneCode)) {
    return {
      category: 'CATEGORY_4',
      label: 'Category 4 — General Industrial & Commercial Entertainment',
    };
  }

  if (/^GB[1-7]$/.test(zoneCode) || /^MU[23]$/.test(zoneCode)) {
    return {
      category: 'CATEGORY_3',
      label: 'Category 3 — General Business & High-Intensity Mixed Use',
    };
  }

  if (zoneCode === 'LB2' || zoneCode === 'MU1') {
    return {
      category: 'CATEGORY_2',
      label: 'Category 2 — Local Business 2 & Mixed Use 1',
    };
  }

  // SR1, SR2, GR1-GR6, LB1, CO1-CO2, OS1-OS3 fall under Category 1 (Residential / Neighbourhood / Open Space / Community)
  return {
    category: 'CATEGORY_1',
    label: 'Category 1 — Residential, Local Business 1, Community & Open Space',
  };
}

function formatHour24(hour24: number): string {
  const normalized = ((Math.round(hour24) % 24) + 24) % 24;
  return `${String(normalized).padStart(2, '0')}:00`;
}

/**
 * Evaluates City of Cape Town Control of Undertakings that Sell Liquor to the
 * Public By-law, 2013 trading days/hours and Section 6 extended/Sunday rules
 * under Western Cape Liquor Act 4 of 2008 Section 59(1)-(2).
 */
export function evaluateCoctTradingHours(
  zoneCode: string | null,
  licenceType: LiquorLicenceType,
  proposed?: ProposedTradingWindow,
): CoctTradingHoursEvaluation {
  const { category, label } = resolveCoctBylawCategory(zoneCode);
  const statutoryCitation =
    'Western Cape Liquor Act 4 of 2008 Section 59(1)-(2); CoCT Control of Undertakings that Sell Liquor to the Public By-law, 2013 (Sections 5 & 6)';

  if (category === 'UNRESOLVED') {
    return {
      bylawCategory: 'UNRESOLVED',
      categoryLabel: label,
      statutoryCitation,
      standardTradingDays: 'Unverified — zoning required',
      standardOpeningTime: 'Unverified',
      standardClosingTime: 'Unverified',
      standardClosingHour24: 0,
      extendedHoursEligible: false,
      maxExtendedClosingTime: null,
      maxExtendedClosingHour24: null,
      sundayDefaultPermitted: false,
      sundaySection6Eligible: false,
      sundayHoursWindow: null,
      section6ExtendedHoursRequired: false,
      section6SundayTradingRequired: false,
      exceedsMaximumCeiling: false,
      flags: ['Zoning code unavailable; trading-hours category cannot be confirmed until municipal zoning is verified.'],
      consentPrerequisites: ['Obtain official City of Cape Town zoning certificate before lodging a Section 6 trading-hours application.'],
    };
  }

  const flags: string[] = [];
  const consentPrerequisites: string[] = [];

  if (licenceType === 'off_consumption') {
    // CoCT 2013 By-law Section 5 & Section 6: Off-consumption standard Mon-Sat 08:00-18:00;
    // Section 6(1) allows extended Mon-Sat 18:00-20:00 and Sunday 11:00-18:00 via Subcouncil application.
    const standardClosingHour24 = 18;
    const maxExtendedClosingHour24 = 20;
    const requestedClose = proposed?.closingHour24 ?? standardClosingHour24;
    const sundayRequested = Boolean(proposed?.sundayTradingRequested);

    const section6ExtendedHoursRequired =
      requestedClose > standardClosingHour24 && requestedClose <= maxExtendedClosingHour24;
    const exceedsMaximumCeiling = requestedClose > maxExtendedClosingHour24;
    const section6SundayTradingRequired = sundayRequested;

    if (section6ExtendedHoursRequired) {
      flags.push(
        `Proposed closing time (${formatHour24(requestedClose)}) exceeds standard off-consumption limit (18:00); requires a Section 6(1) Extended Liquor Trading Hours application (18:00-20:00).`,
      );
      consentPrerequisites.push(
        'CoCT By-law 2013 Section 6(1) Extended Trading Hours application (Mon-Sat 18:00-20:00) submitted to City Health / Subcouncil with public participation.',
      );
    }
    if (exceedsMaximumCeiling) {
      flags.push(
        `Proposed closing time (${formatHour24(requestedClose)}) exceeds the maximum CoCT 2013 By-law off-consumption ceiling of 20:00 under WCLA Section 59(1)-(2).`,
      );
    }
    if (section6SundayTradingRequired) {
      flags.push(
        'Sunday off-consumption trading is prohibited by default; requires a separate Section 6(1) Sunday Trading application (11:00-18:00) approved by the relevant Subcouncil.',
      );
      consentPrerequisites.push(
        'CoCT By-law 2013 Section 6(1) Sunday Off-Consumption Trading application (11:00-18:00) with Ward Councillor and Subcouncil comment.',
      );
    }

    return {
      bylawCategory: category,
      categoryLabel: label,
      statutoryCitation,
      standardTradingDays: 'Monday to Saturday (Sunday closed by default)',
      standardOpeningTime: '08:00',
      standardClosingTime: '18:00',
      standardClosingHour24,
      extendedHoursEligible: true,
      maxExtendedClosingTime: '20:00',
      maxExtendedClosingHour24,
      sundayDefaultPermitted: false,
      sundaySection6Eligible: true,
      sundayHoursWindow: '11:00 - 18:00 (Section 6 approval required)',
      section6ExtendedHoursRequired,
      section6SundayTradingRequired,
      exceedsMaximumCeiling,
      flags,
      consentPrerequisites,
    };
  }

  // On-consumption Schedule (CoCT Control of Undertakings that Sell Liquor to the Public By-law, 2013)
  let standardClosingHour24: number;
  let standardClosingTime = '23:00';
  let extendedHoursEligible = false;
  let maxExtendedClosingHour24: number | null = null;
  let maxExtendedClosingTime: string | null = null;

  if (category === 'CATEGORY_1') {
    standardClosingHour24 = 23;
    standardClosingTime = '23:00';
    extendedHoursEligible = false;
    maxExtendedClosingHour24 = null;
    maxExtendedClosingTime = null;
  } else if (category === 'CATEGORY_2') {
    standardClosingHour24 = 24;
    standardClosingTime = '00:00';
    extendedHoursEligible = true;
    maxExtendedClosingHour24 = 26; // 02:00 next day
    maxExtendedClosingTime = '02:00';
  } else {
    // CATEGORY_3 (GB1-GB7, MU2-MU3) and CATEGORY_4 (GI1-GI2)
    standardClosingHour24 = 26; // 02:00 next day
    standardClosingTime = '02:00';
    extendedHoursEligible = true;
    maxExtendedClosingHour24 = 28; // 04:00 next day
    maxExtendedClosingTime = '04:00';
  }

  const requestedClose = proposed?.closingHour24 ?? standardClosingHour24;
  const maxAllowed = maxExtendedClosingHour24 ?? standardClosingHour24;
  const exceedsMaximumCeiling = requestedClose > maxAllowed;
  const section6ExtendedHoursRequired =
    extendedHoursEligible && requestedClose > standardClosingHour24 && requestedClose <= maxAllowed;

  if (section6ExtendedHoursRequired) {
    flags.push(
      `Proposed on-consumption closing time (${formatHour24(requestedClose)}) exceeds ${category.replace('_', ' ')} standard limit (${standardClosingTime}); requires a Section 6(1) Extended Liquor Trading Hours application (up to ${maxExtendedClosingTime}).`,
    );
    consentPrerequisites.push(
      `CoCT By-law 2013 Section 6(1) Extended On-Consumption Trading Hours application (${standardClosingTime}-${maxExtendedClosingTime}) with Subcouncil and Law Enforcement comment.`,
    );
  }

  if (exceedsMaximumCeiling) {
    flags.push(
      `Proposed on-consumption closing time (${formatHour24(requestedClose)}) exceeds the maximum permitted ceiling (${formatHour24(maxAllowed)}) for ${label} under WCLA Section 59(1)-(2).`,
    );
    if (!extendedHoursEligible) {
      consentPrerequisites.push(
        'Category 1 zones are capped at 23:00 and do not qualify for Section 6 extended hours beyond 23:00 without rezoning.',
      );
    }
  }

  return {
    bylawCategory: category,
    categoryLabel: label,
    statutoryCitation,
    standardTradingDays: 'Monday to Sunday',
    standardOpeningTime: '11:00',
    standardClosingTime,
    standardClosingHour24,
    extendedHoursEligible,
    maxExtendedClosingTime,
    maxExtendedClosingHour24,
    sundayDefaultPermitted: true,
    sundaySection6Eligible: false,
    sundayHoursWindow: `11:00 - ${standardClosingTime} (included in standard on-consumption hours)`,
    section6ExtendedHoursRequired,
    section6SundayTradingRequired: false,
    exceedsMaximumCeiling,
    flags,
    consentPrerequisites,
  };
}

/**
 * Deterministically evaluates CoCT DMS 2015 zoning rights, WCLA Section 36(1)(b)-(c)
 * zoning prerequisites, and CoCT 2013 By-law trading hours for a Cape Town parcel.
 */
export function evaluateLiquorCompliance(input: LiquorComplianceInput): LiquorComplianceResult {
  const venueSubtype = input.venueSubtype ?? defaultVenueSubtypeForLicence(input.licenceType);
  const mappedStatutoryUseName = SUBTYPE_TO_STATUTORY_USE[venueSubtype];
  const rawZone = typeof input.zoningCode === 'string' ? input.zoningCode.trim() : '';

  if (!rawZone) {
    const tradingHours = evaluateCoctTradingHours(null, input.licenceType, input.proposedTradingWindow);
    return {
      status: 'ZONING_UNAVAILABLE',
      normalizedZoneCode: null,
      zoneName: null,
      zoneCategory: null,
      licenceType: input.licenceType,
      venueSubtype,
      mappedStatutoryUseName,
      dmsMatch: null,
      dmsItemReference: 'Unverified — zoning code missing',
      dmsScheduleVersion: DMS_SCHEDULE_VERSION,
      wclaSection36: {
        requiredDocument: 'Official City of Cape Town Zoning Certificate or Approved Planning Application',
        statutoryCitation: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)-(c)',
        municipalApplicationRequired: true,
        municipalApplicationType: 'Zoning Verification Required (Fail-Closed)',
        summary:
          'Parcel zoning is unavailable. Screening fails closed until an authoritative City of Cape Town zoning code is verified.',
      },
      tradingHours,
      statutoryCitations: [
        'Western Cape Liquor Act 4 of 2008 Section 34(a) & Section 34(e)',
        'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)-(c)',
        'Western Cape Liquor Act 4 of 2008 Section 59(1)-(2)',
      ],
      advisoryNotes: [
        'Zoning code is missing or unverified; cannot confirm DMS 2015 liquor rights or CoCT 2013 By-law trading category.',
      ],
      statutoryDisclaimer: LIQUOR_STATUTORY_DISCLAIMER,
    };
  }

  const normalizedZone = normalizeDmsZoningCode(rawZone);
  const knownZone = Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, normalizedZone);

  if (!knownZone) {
    const tradingHours = evaluateCoctTradingHours(null, input.licenceType, input.proposedTradingWindow);
    return {
      status: 'ZONING_UNAVAILABLE',
      normalizedZoneCode: null,
      zoneName: null,
      zoneCategory: null,
      licenceType: input.licenceType,
      venueSubtype,
      mappedStatutoryUseName,
      dmsMatch: null,
      dmsItemReference: `Unrecognized zoning code "${rawZone}"`,
      dmsScheduleVersion: DMS_SCHEDULE_VERSION,
      wclaSection36: {
        requiredDocument: 'Official City of Cape Town Zoning Certificate',
        statutoryCitation: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)-(c)',
        municipalApplicationRequired: true,
        municipalApplicationType: 'Manual Zoning Verification Required',
        summary:
          `Zoning code "${rawZone}" is not in the canonical 27-zone CoCT DMS 2015 schedule. Confirm special or overlay zoning manually before lodging a WCLA Section 36 application.`,
      },
      tradingHours,
      statutoryCitations: [
        'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)-(c)',
        'Western Cape Liquor Act 4 of 2008 Section 59(1)-(2)',
      ],
      advisoryNotes: [
        `Unrecognized zoning "${rawZone}" fails closed; confirm whether the parcel carries a Special Zone or Site Development Plan condition.`,
      ],
      statutoryDisclaimer: LIQUOR_STATUTORY_DISCLAIMER,
    };
  }

  const zoneRules = getDmsZoningRules(normalizedZone);
  const dmsMatch = matchLandUseIntent(mappedStatutoryUseName, normalizedZone);
  const tradingHours = evaluateCoctTradingHours(normalizedZone, input.licenceType, input.proposedTradingWindow);

  let status: LiquorZoningComplianceStatus = 'REZONING_REQUIRED';
  let wclaSection36: WclaSection36Prerequisite;
  const advisoryNotes: string[] = [];

  if (dmsMatch?.regulatoryStatus === 'PRIMARY_RIGHT') {
    status = 'PERMITTED_PRIMARY';
    wclaSection36 = {
      requiredDocument: 'City of Cape Town Zoning Certificate confirming primary right',
      statutoryCitation: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)',
      municipalApplicationRequired: false,
      municipalApplicationType: null,
      summary: `${mappedStatutoryUseName} is a Primary Right in ${zoneRules.code} (${zoneRules.name}). Obtain a current municipal zoning certificate to accompany the WCLA Section 36 application.`,
    };
    advisoryNotes.push(
      `Primary right under ${dmsMatch.policyReference}; confirm no restrictive title-deed conditions prohibit liquor trading (CoCT MPBL Section 42).`,
    );
  } else if (dmsMatch?.regulatoryStatus === 'ADDITIONAL_USE') {
    status = 'PERMITTED_ADDITIONAL';
    wclaSection36 = {
      requiredDocument: 'City of Cape Town Zoning Certificate and proof of compliance with DMS additional-use conditions',
      statutoryCitation: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)',
      municipalApplicationRequired: false,
      municipalApplicationType: null,
      summary: `${mappedStatutoryUseName} is permitted as an Additional Use in ${zoneRules.code} subject to DMS conditions.`,
    };
  } else if (dmsMatch?.regulatoryStatus === 'CONSENT_REQUIRED') {
    status = 'CONSENT_USE_REQUIRED';
    wclaSection36 = {
      requiredDocument: 'Approved CoCT MPBL Section 42(i) Consent Use or pending planning application confirmation',
      statutoryCitation: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)-(c); CoCT MPBL Section 42(i)',
      municipalApplicationRequired: true,
      municipalApplicationType: 'CoCT MPBL Section 42(i) Consent Use Application',
      summary: `${mappedStatutoryUseName} requires municipal Consent Use approval under CoCT MPBL Section 42(i) in ${zoneRules.code} (${zoneRules.name}). Public participation under CoCT MPBL Sections 79-82 applies.`,
    };
    advisoryNotes.push(
      'Lodge the municipal Consent Use application (CoCT MPBL Section 42(i)) and obtain proof of submission or approval prior to WCLA Section 36 adjudication.',
    );
  } else {
    status = 'REZONING_REQUIRED';
    wclaSection36 = {
      requiredDocument: 'Approved CoCT MPBL Section 42(a) Rezoning Application to a permitting base zone',
      statutoryCitation: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)-(c); CoCT MPBL Section 42(a)',
      municipalApplicationRequired: true,
      municipalApplicationType: 'CoCT MPBL Section 42(a) Rezoning Application',
      summary: `${mappedStatutoryUseName} is prohibited as of right or consent in ${zoneRules.code} (${zoneRules.name}). A formal rezoning application under CoCT MPBL Section 42(a) is required before a WCLA licence can be granted.`,
    };
    advisoryNotes.push(
      `Prohibited in base zone ${zoneRules.code}; WCLA Section 34(a) public-interest risk is elevated in predominantly residential or community zones.`,
    );
  }

  advisoryNotes.push(
    'WCLA Section 34(e) and Western Cape Liquor Regulations 2011 require Designated Liquor Officer (DLO) proximity reporting on schools, places of worship, aged-care facilities, rehabilitation centres, and residential areas.',
  );

  const statutoryCitations: string[] = [
    dmsMatch?.policyReference || zoneRules.bylawSection,
    'Western Cape Liquor Act 4 of 2008 Section 34(a) & Section 34(e)',
    wclaSection36.statutoryCitation,
    tradingHours.statutoryCitation,
    'Western Cape Liquor Regulations, 2011 (Provincial Gazette 6941)',
  ];

  return {
    status,
    normalizedZoneCode: zoneRules.code,
    zoneName: zoneRules.name,
    zoneCategory: zoneRules.category,
    licenceType: input.licenceType,
    venueSubtype,
    mappedStatutoryUseName,
    dmsMatch,
    dmsItemReference: dmsMatch?.policyReference || zoneRules.bylawSection,
    dmsScheduleVersion: DMS_SCHEDULE_VERSION,
    wclaSection36,
    tradingHours,
    statutoryCitations,
    advisoryNotes,
    statutoryDisclaimer: LIQUOR_STATUTORY_DISCLAIMER,
  };
}
