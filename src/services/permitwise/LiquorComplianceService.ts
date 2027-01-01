/**
 * ============================================================
 * FILE: src/services/permitwise/LiquorComplianceService.ts
 * PURPOSE:
 *   Deterministic Western Cape Liquor Act (Act 4 of 2008, as amended by Act 10
 *   of 2010 and Act 3 of 2015) & City of Cape Town Development Management
 *   Scheme (DMS 2015) liquor siting compliance engine, plus City of Cape Town
 *   Control of Undertakings that Sell Liquor to the Public By-law, 2013 (as
 *   amended 2014) trading-hours screening under WCLA Section 59(1).
 *
 * RESPONSIBILITIES:
 *   - Map normalized Cape Town zoning codes to canonical DMS 2015 primary,
 *     additional, consent, or prohibited/rezoning rights for alcohol land uses
 *   - Evaluate WCLA Section 36(1)(b) zoning prerequisites for on-consumption
 *     and off-consumption liquor licence applications
 *   - Resolve CoCT 2013 Liquor Trading By-law Categories 1 to 6 default trading
 *     days and hours, premises-type Schedule rows (including Hotel 11:00-02:00),
 *     Section 5 off-consumption hours (09:00-18:00), Section 6(5) extension
 *     prohibitions (Categories 1, 2, and 6), and Section 6(6)(a), 6(6)(b),
 *     6(7), and 6(9) triggers under WCLA Section 59(1)
 *   - Fail closed (ZONING_UNAVAILABLE) whenever zoning is missing or unrecognized
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service in src/services/permitwise/ with zero network I/O or
 *   Node-only APIs, consumed by LiquorSitingWorkbench, liquorSitingDossierPdf,
 *   planningDossierRoutes, and tests.
 *
 * KEY ELEMENTS:
 *   - evaluateLiquorCompliance()
 *   - evaluateCoctTradingHours()
 *   - LIQUOR_STATUTORY_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - ./dms2015Registry (DMS_2015_RULES_MATRIX, getDmsZoningRules, matchLandUseIntent, normalizeDmsZoningCode)
 *   - ./liquorStatutoryRegistry (COCT_LIQUOR_BYLAW_SCHEDULE, getPremisesScheduleRow, getVenueSubtypeMapping, resolveLiquorBylawCategoryForZone)
 *   - ./statutoryCitationRegistry (getStatutoryCitation)
 *
 * DATA FLOW:
 *   Input:  LiquorComplianceInput (zoningCode, licenceType, venueSubtype, proposedTradingWindow)
 *   Output: Deterministic LiquorComplianceResult with zoning verdict, WCLA Section 36(1)(b)
 *           prerequisites, CoCT 2013 By-law trading hours, and statutory disclaimer
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Refactored to read all trading-hours ceilings, Category 1-6 mappings,
 *     hotel Schedule overrides, and primary-source WCLA citations from
 *     liquorStatutoryRegistry.ts and statutoryCitationRegistry.ts.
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
import {
  COCT_LIQUOR_BYLAW_SCHEDULE,
  getPremisesScheduleRow,
  getVenueSubtypeMapping,
  resolveLiquorBylawCategoryForZone,
  type CoctLiquorScheduleCategoryId,
  type LiquorSchedulePremisesType,
  type LiquorVenueSubtypeKey,
} from './liquorStatutoryRegistry';
import { getStatutoryCitation } from './statutoryCitationRegistry';

export type LiquorLicenceType = 'on_consumption' | 'off_consumption';

export type LiquorVenueSubtype = LiquorVenueSubtypeKey;

export type LiquorZoningComplianceStatus =
  | 'PERMITTED_PRIMARY'
  | 'PERMITTED_ADDITIONAL'
  | 'CONSENT_USE_REQUIRED'
  | 'REZONING_REQUIRED'
  | 'ZONING_UNAVAILABLE';

export type CoctBylawCategory = CoctLiquorScheduleCategoryId | 'UNRESOLVED';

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

export function defaultVenueSubtypeForLicence(licenceType: LiquorLicenceType): LiquorVenueSubtype {
  return licenceType === 'off_consumption' ? 'liquor_shop' : 'restaurant_bar';
}

function formatHour24(hour24: number): string {
  const normalized = ((Math.round(hour24) % 24) + 24) % 24;
  return `${String(normalized).padStart(2, '0')}:00`;
}

/**
 * Evaluates City of Cape Town Control of Undertakings that Sell Liquor to the
 * Public By-law, 2013 (as amended 2014) trading days/hours, premises-type
 * Schedule rows, and Section 6 extended/Sunday rules under WCLA Section 59(1).
 */
export function evaluateCoctTradingHours(
  zoneCode: string | null,
  licenceType: LiquorLicenceType,
  proposed?: ProposedTradingWindow,
  venueSubtype?: LiquorVenueSubtype,
): CoctTradingHoursEvaluation {
  const normalizedZone = zoneCode ? normalizeDmsZoningCode(zoneCode) : null;
  const categoryRule = resolveLiquorBylawCategoryForZone(normalizedZone);
  const wcla59 = getStatutoryCitation('WCLA_SECTION_59_1_TRADING_HOURS');
  const sectionRules = COCT_LIQUOR_BYLAW_SCHEDULE.sectionRules;

  if (!categoryRule) {
    const statutoryCitation = `${wcla59.fullCitation}; ${sectionRules.section5.citation}`;
    return {
      bylawCategory: 'UNRESOLVED',
      categoryLabel: 'Unresolved (Zoning Unavailable)',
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
    const off = COCT_LIQUOR_BYLAW_SCHEDULE.offConsumption;
    const requestedClose = proposed?.closingHour24 ?? off.standardClosingHour24;
    const sundayRequested = Boolean(proposed?.sundayTradingRequested);

    const section6ExtendedHoursRequired =
      requestedClose > off.standardClosingHour24 && requestedClose <= off.maxExtendedClosingHour24;
    const exceedsMaximumCeiling = requestedClose > off.maxExtendedClosingHour24;
    const section6SundayTradingRequired = sundayRequested;

    if (section6ExtendedHoursRequired) {
      flags.push(
        `Proposed closing time (${formatHour24(requestedClose)}) exceeds standard off-consumption limit (${off.standardClosingTime} under Section 5); requires a Section 6(6)(b) Extended Liquor Trading Hours application (${off.standardClosingTime}-${off.maxExtendedClosingTime}) assessed under Section 6(9).`,
      );
      consentPrerequisites.push(
        `${off.extendedHoursCitation}: Mon-Sat extended off-consumption trading (${off.standardClosingTime}-${off.maxExtendedClosingTime}) submitted to City Health / Subcouncil with public participation.`,
      );
    }
    if (exceedsMaximumCeiling) {
      flags.push(
        `Proposed closing time (${formatHour24(requestedClose)}) exceeds the maximum CoCT 2013 By-law off-consumption ceiling of ${off.maxExtendedClosingTime} under Section 6(6)(b) and ${wcla59.sectionRef}.`,
      );
    }
    if (section6SundayTradingRequired) {
      flags.push(
        `Sunday off-consumption trading is prohibited by default under Section 5; requires a separate Section 6(7) Sunday Trading application (${off.sundayOpeningTime}-${off.sundayClosingTime}) assessed under Section 6(9) and approved by the relevant Subcouncil.`,
      );
      consentPrerequisites.push(
        `${off.sundayTradingCitation}: Sunday off-consumption trading (${off.sundayOpeningTime}-${off.sundayClosingTime}) with Ward Councillor and Subcouncil comment.`,
      );
    }

    const statutoryCitation = `${wcla59.fullCitation}; CoCT Control of Undertakings that Sell Liquor to the Public By-law, 2013 (Section 5, Section 6(6)(b), Section 6(7) & Section 6(9))`;

    return {
      bylawCategory: categoryRule.id,
      categoryLabel: categoryRule.label,
      statutoryCitation,
      standardTradingDays: off.standardTradingDays,
      standardOpeningTime: off.standardOpeningTime,
      standardClosingTime: off.standardClosingTime,
      standardClosingHour24: off.standardClosingHour24,
      extendedHoursEligible: off.extendedHoursEligible,
      maxExtendedClosingTime: off.maxExtendedClosingTime,
      maxExtendedClosingHour24: off.maxExtendedClosingHour24,
      sundayDefaultPermitted: off.sundayDefaultPermitted,
      sundaySection6Eligible: off.sundaySection6Eligible,
      sundayHoursWindow: off.sundayHoursWindow,
      section6ExtendedHoursRequired,
      section6SundayTradingRequired,
      exceedsMaximumCeiling,
      flags,
      consentPrerequisites,
    };
  }

  // On-consumption Schedule (CoCT Control of Undertakings that Sell Liquor to the Public By-law, 2013)
  const premisesType: LiquorSchedulePremisesType = venueSubtype
    ? getVenueSubtypeMapping(venueSubtype).schedulePremisesType
    : 'business_premises';
  const scheduleRow = getPremisesScheduleRow(categoryRule.id, premisesType);

  const standardClosingHour24 = scheduleRow.closingHour24;
  const standardClosingTime = scheduleRow.closingTime;
  const extendedHoursEligible = categoryRule.extendedHoursEligible;
  const maxExtendedClosingHour24 = categoryRule.maxExtendedClosingHour24;
  const maxExtendedClosingTime = categoryRule.maxExtendedClosingTime;

  const requestedClose = proposed?.closingHour24 ?? standardClosingHour24;
  const maxAllowed = maxExtendedClosingHour24 ?? standardClosingHour24;
  const exceedsMaximumCeiling = requestedClose > maxAllowed;
  const section6ExtendedHoursRequired =
    extendedHoursEligible && requestedClose > standardClosingHour24 && requestedClose <= maxAllowed;

  if (section6ExtendedHoursRequired) {
    flags.push(
      `Proposed on-consumption closing time (${formatHour24(requestedClose)}) exceeds ${categoryRule.id.replace('_', ' ')} standard limit (${standardClosingTime}); requires a Section 6(6)(a) Extended Liquor Trading Hours application (up to ${maxExtendedClosingTime}) assessed under Section 6(9).`,
    );
    consentPrerequisites.push(
      `CoCT By-law 2013 Section 6(6)(a) & Section 6(9) Extended On-Consumption Trading Hours application (${standardClosingTime}-${maxExtendedClosingTime}) with Subcouncil and Law Enforcement comment.`,
    );
  }

  if (exceedsMaximumCeiling) {
    flags.push(
      `Proposed on-consumption closing time (${formatHour24(requestedClose)}) exceeds the maximum permitted ceiling (${formatHour24(maxAllowed)}) for ${categoryRule.label} (${scheduleRow.label}) under ${wcla59.sectionRef}.`,
    );
    if (!extendedHoursEligible) {
      consentPrerequisites.push(
        `${sectionRules.section6_5.citation}: ${categoryRule.section6Summary}`,
      );
    }
  }

  const statutoryCitation = `${wcla59.fullCitation}; CoCT Control of Undertakings that Sell Liquor to the Public By-law, 2013 (Schedule Category ${categoryRule.categoryNumber}; ${categoryRule.section6Rule})`;

  return {
    bylawCategory: categoryRule.id,
    categoryLabel: categoryRule.label,
    statutoryCitation,
    standardTradingDays: 'Monday to Sunday',
    standardOpeningTime: scheduleRow.openingTime,
    standardClosingTime,
    standardClosingHour24,
    extendedHoursEligible,
    maxExtendedClosingTime,
    maxExtendedClosingHour24,
    sundayDefaultPermitted: true,
    sundaySection6Eligible: false,
    sundayHoursWindow: `${scheduleRow.openingTime} - ${standardClosingTime} (included in standard on-consumption hours)`,
    section6ExtendedHoursRequired,
    section6SundayTradingRequired: false,
    exceedsMaximumCeiling,
    flags,
    consentPrerequisites,
  };
}

/**
 * Deterministically evaluates CoCT DMS 2015 zoning rights, WCLA Section 36(1)(b)
 * zoning prerequisites, and CoCT 2013 By-law trading hours for a Cape Town parcel.
 */
export function evaluateLiquorCompliance(input: LiquorComplianceInput): LiquorComplianceResult {
  const venueSubtype = input.venueSubtype ?? defaultVenueSubtypeForLicence(input.licenceType);
  const subtypeMapping = getVenueSubtypeMapping(venueSubtype);
  const mappedStatutoryUseName = subtypeMapping.canonicalDmsUse;
  const rawZone = typeof input.zoningCode === 'string' ? input.zoningCode.trim() : '';

  const wcla34a = getStatutoryCitation('WCLA_SECTION_34_1_A_PUBLIC_INTEREST');
  const wcla34e = getStatutoryCitation('WCLA_SECTION_34_1_E_PROTECTED_GROUPS');
  const wcla36b = getStatutoryCitation('WCLA_SECTION_36_1_B_ZONING');
  const wcla59 = getStatutoryCitation('WCLA_SECTION_59_1_TRADING_HOURS');
  const wclaRegs = getStatutoryCitation('WCLA_REGULATIONS_2011');
  const mpbl42a = getStatutoryCitation('MPBL_SECTION_42_A_REZONING');
  const mpbl42i = getStatutoryCitation('MPBL_SECTION_42_I_CONSENT_USE');

  const wcla34SummaryCitation = `${wcla34a.fullCitation} & ${wcla34e.sectionRef}`;

  if (!rawZone) {
    const tradingHours = evaluateCoctTradingHours(
      null,
      input.licenceType,
      input.proposedTradingWindow,
      venueSubtype,
    );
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
        statutoryCitation: wcla36b.fullCitation,
        municipalApplicationRequired: true,
        municipalApplicationType: 'Zoning Verification Required (Fail-Closed)',
        summary:
          'Parcel zoning is unavailable. Screening fails closed until an authoritative City of Cape Town zoning code is verified.',
      },
      tradingHours,
      statutoryCitations: [
        wcla34SummaryCitation,
        wcla36b.fullCitation,
        wcla59.fullCitation,
      ],
      advisoryNotes: [
        'Zoning code is missing or unverified; cannot confirm DMS 2015 liquor rights or CoCT 2013 By-law trading category.',
        subtypeMapping.explanatoryNote,
      ],
      statutoryDisclaimer: LIQUOR_STATUTORY_DISCLAIMER,
    };
  }

  const normalizedZone = normalizeDmsZoningCode(rawZone);
  const knownZone = Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, normalizedZone);

  if (!knownZone) {
    const tradingHours = evaluateCoctTradingHours(
      null,
      input.licenceType,
      input.proposedTradingWindow,
      venueSubtype,
    );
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
        statutoryCitation: wcla36b.fullCitation,
        municipalApplicationRequired: true,
        municipalApplicationType: 'Manual Zoning Verification Required',
        summary:
          `Zoning code "${rawZone}" is not in the canonical 27-zone CoCT DMS 2015 schedule. Confirm special or overlay zoning manually before lodging a ${wcla36b.sectionRef} application.`,
      },
      tradingHours,
      statutoryCitations: [
        wcla36b.fullCitation,
        wcla59.fullCitation,
      ],
      advisoryNotes: [
        `Unrecognized zoning "${rawZone}" fails closed; confirm whether the parcel carries a Special Zone or Site Development Plan condition.`,
        subtypeMapping.explanatoryNote,
      ],
      statutoryDisclaimer: LIQUOR_STATUTORY_DISCLAIMER,
    };
  }

  const zoneRules = getDmsZoningRules(normalizedZone);
  const dmsMatch = matchLandUseIntent(mappedStatutoryUseName, normalizedZone);
  const tradingHours = evaluateCoctTradingHours(
    normalizedZone,
    input.licenceType,
    input.proposedTradingWindow,
    venueSubtype,
  );

  let status: LiquorZoningComplianceStatus;
  let wclaSection36: WclaSection36Prerequisite;
  const advisoryNotes: string[] = [subtypeMapping.explanatoryNote];

  if (dmsMatch?.regulatoryStatus === 'PRIMARY_RIGHT') {
    status = 'PERMITTED_PRIMARY';
    wclaSection36 = {
      requiredDocument: 'City of Cape Town Zoning Certificate confirming primary right',
      statutoryCitation: wcla36b.fullCitation,
      municipalApplicationRequired: false,
      municipalApplicationType: null,
      summary: `${mappedStatutoryUseName} is a Primary Right in ${zoneRules.code} (${zoneRules.name}). Obtain a current municipal zoning certificate to accompany the ${wcla36b.sectionRef} application.`,
    };
    advisoryNotes.push(
      `Primary right under ${dmsMatch.policyReference}; confirm no restrictive title-deed conditions prohibit liquor trading (CoCT MPBL Section 42).`,
    );
  } else if (dmsMatch?.regulatoryStatus === 'ADDITIONAL_USE') {
    status = 'PERMITTED_ADDITIONAL';
    wclaSection36 = {
      requiredDocument: 'City of Cape Town Zoning Certificate and proof of compliance with DMS additional-use conditions',
      statutoryCitation: wcla36b.fullCitation,
      municipalApplicationRequired: false,
      municipalApplicationType: null,
      summary: `${mappedStatutoryUseName} is permitted as an Additional Use in ${zoneRules.code} subject to DMS conditions.`,
    };
  } else if (dmsMatch?.regulatoryStatus === 'CONSENT_REQUIRED') {
    status = 'CONSENT_USE_REQUIRED';
    wclaSection36 = {
      requiredDocument: 'Approved CoCT MPBL Section 42(i) Consent Use or pending planning application confirmation',
      statutoryCitation: `${wcla36b.fullCitation}; ${mpbl42i.noticePrefix}`,
      municipalApplicationRequired: true,
      municipalApplicationType: 'CoCT MPBL Section 42(i) Consent Use Application',
      summary: `${mappedStatutoryUseName} requires municipal Consent Use approval under CoCT MPBL Section 42(i) in ${zoneRules.code} (${zoneRules.name}). Public participation under CoCT MPBL Sections 79-82 applies.`,
    };
    advisoryNotes.push(
      `Lodge the municipal Consent Use application (CoCT MPBL Section 42(i)) and obtain proof of submission or approval prior to ${wcla36b.sectionRef} adjudication.`,
    );
  } else {
    status = 'REZONING_REQUIRED';
    wclaSection36 = {
      requiredDocument: 'Approved CoCT MPBL Section 42(a) Rezoning Application to a permitting base zone',
      statutoryCitation: `${wcla36b.fullCitation}; ${mpbl42a.noticePrefix}`,
      municipalApplicationRequired: true,
      municipalApplicationType: 'CoCT MPBL Section 42(a) Rezoning Application',
      summary: `${mappedStatutoryUseName} is prohibited as of right or consent in ${zoneRules.code} (${zoneRules.name}). A formal rezoning application under CoCT MPBL Section 42(a) is required before a WCLA licence can be granted.`,
    };
    advisoryNotes.push(
      `Prohibited in base zone ${zoneRules.code}; ${wcla34a.sectionRef} public-interest risk is elevated in predominantly residential or community zones.`,
    );
  }

  advisoryNotes.push(
    `${wcla34e.sectionRef} and ${wclaRegs.sectionRef} require Designated Liquor Officer (DLO) proximity reporting on residential areas (Section 34(1)(e)(i)), aged-care facilities (Section 34(1)(e)(ii)), schools (Section 34(1)(e)(iii)), rehabilitation centres (Section 34(1)(e)(iv)), and places of worship (Section 34(1)(e)(v)).`,
  );

  const statutoryCitations: string[] = [
    dmsMatch?.policyReference || zoneRules.bylawSection,
    wcla34SummaryCitation,
    wclaSection36.statutoryCitation,
    tradingHours.statutoryCitation,
    wclaRegs.fullCitation,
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
