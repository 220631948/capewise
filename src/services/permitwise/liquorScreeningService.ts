/**
 * ============================================================
 * FILE: src/services/permitwise/liquorScreeningService.ts
 * PURPOSE:
 *   Deterministic City of Cape Town DMS 2015 alcohol land-use screening,
 *   Western Cape Liquor Act 4 of 2008 Section 36(1)(b) zoning prerequisite
 *   checks, and City of Cape Town Control of Undertakings that Sell Liquor to
 *   the Public By-law, 2013 (as amended 2014) trading-hours lookup backed by
 *   `liquorStatutoryRegistry.ts`.
 *
 * RESPONSIBILITIES:
 *   - Evaluate canonical DMS 2015 alcohol-related land uses
 *     (Business premises, Place of entertainment, Sale of alcoholic beverages)
 *   - Map verified CoCT base zones to Schedule Categories 1 to 6 via
 *     `liquorStatutoryRegistry.ts` under WCLA Section 59(1)
 *   - Fail closed to ZONING_UNAVAILABLE with null trading hours when zoning
 *     is missing or unrecognized
 *   - Emit plain-English statutory references with zero raw section symbols
 *
 * ARCHITECTURE ROLE:
 *   Pure, zero-network domain service consumed by StrHospitalityComplianceService,
 *   strComplianceScreener, LiquorComplianceCard, and unit test suites.
 *
 * KEY ELEMENTS:
 *   - COCT_LIQUOR_TRADING_HOURS_CATEGORIES
 *   - resolveCoctLiquorTradingHours()
 *   - evaluateLiquorScreening()
 *   - LIQUOR_SCREENING_STATUTORY_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (getDmsZoningRules, matchLandUseIntent, LIQUOR_STATUTORY_USES)
 *   - ./liquorStatutoryRegistry (COCT_LIQUOR_BYLAW_SCHEDULE, resolveLiquorBylawCategoryForZone)
 *   - ./statutoryCitationRegistry (getStatutoryCitation)
 *
 * DATA FLOW:
 *   Input: zoningCode (string | null | undefined)
 *   Output: Deterministic LiquorScreeningResult with DMS 2015 use breakdown,
 *     WCLA Section 36(1)(b) prerequisite, and CoCT 2013 By-law trading-hours schedule
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Refactored to consume liquorStatutoryRegistry.ts and
 *     statutoryCitationRegistry.ts (09:00 off-consumption opening, Category 1/2
 *     Section 6(5) extension ban, MU1-MU3 & LB1-LB2 Category 2 alignment,
 *     canonical DMS uses, and WCLA Section 36(1)(b) / 59(1) citations).
 * ============================================================
 */

import {
  LIQUOR_STATUTORY_USES,
  getDmsZoningRules,
  matchLandUseIntent,
  type RegulatoryStatus,
} from './dms2015RulesMatrix';
import {
  COCT_LIQUOR_BYLAW_SCHEDULE,
  resolveLiquorBylawCategoryForZone,
  type CoctLiquorCategoryRule,
} from './liquorStatutoryRegistry';
import { getStatutoryCitation } from './statutoryCitationRegistry';

export type LiquorScreeningStatus =
  | 'PERMITTED_PRIMARY'
  | 'PERMITTED_ADDITIONAL'
  | 'CONSENT_USE_REQUIRED'
  | 'REZONING_REQUIRED'
  | 'ZONING_UNAVAILABLE';

export type CoctLiquorTradingCategoryNumber = 1 | 2 | 3 | 4 | 5 | 6;

export interface CoctLiquorTradingHoursCategory {
  categoryNumber: CoctLiquorTradingCategoryNumber;
  categoryLabel: string;
  zoningScope: string;
  onConsumptionStandard: string;
  offConsumptionStandard: string;
  extendedTradingSection6: string;
  wclaSection59Note: string;
  bylawReference: string;
}

export interface LiquorUseStatusEntry {
  useName: string;
  regulatoryStatus: RegulatoryStatus;
  policyReference: string;
  applicationType: string | null;
}

export interface WclaSection36Prerequisite {
  satisfiedByBaseZoning: boolean;
  requiredEvidence: string;
  statutoryReference: string;
}

export interface LiquorScreeningResult {
  status: LiquorScreeningStatus;
  zoningCode: string;
  zoningName: string | null;
  onConsumptionStatus: RegulatoryStatus | 'ZONING_UNAVAILABLE';
  offConsumptionStatus: RegulatoryStatus | 'ZONING_UNAVAILABLE';
  useBreakdown: LiquorUseStatusEntry[];
  wclaSection36Prerequisite: WclaSection36Prerequisite;
  tradingHours: CoctLiquorTradingHoursCategory | null;
  summary: string;
  statutoryDisclaimer: string;
}

export const LIQUOR_SCREENING_STATUTORY_DISCLAIMER =
  'Indicative screening derived from City of Cape Town DMS 2015 Schedule 3, City of Cape Town Control of Undertakings that Sell Liquor to the Public By-law, 2013 (as amended 2014), and Western Cape Liquor Act 4 of 2008 Sections 34(1), 36(1)(b), and 59(1). This output does not constitute a municipal zoning certificate, Designated Liquor Officer report, or Western Cape Liquor Authority licence approval.';

function buildTradingHoursSummary(rule: CoctLiquorCategoryRule): CoctLiquorTradingHoursCategory {
  const off = COCT_LIQUOR_BYLAW_SCHEDULE.offConsumption;
  const biz = rule.premisesRows.business_premises;
  const wcla59 = getStatutoryCitation('WCLA_SECTION_59_1_TRADING_HOURS');

  const offExtendedSummary = `Off-consumption extensions: Mon-Sat ${off.standardClosingTime}-${off.maxExtendedClosingTime} (Section 6(6)(b)) and Sunday ${off.sundayOpeningTime}-${off.sundayClosingTime} (Section 6(7)), subject to Section 6(9) criteria.`;

  return Object.freeze({
    categoryNumber: rule.categoryNumber,
    categoryLabel: rule.label,
    zoningScope: rule.zoningScope,
    onConsumptionStandard: `${biz.openingTime} – ${biz.closingTime} (Monday to Sunday; Hotels 11:00 – ${rule.premisesRows.hotel_casino.closingTime})`,
    offConsumptionStandard: `${off.standardOpeningTime} – ${off.standardClosingTime} (${off.standardTradingDays}; Section 5)`,
    extendedTradingSection6: `${rule.section6Summary} ${offExtendedSummary}`,
    wclaSection59Note: `${wcla59.fullCitation} binds licensed premises to City of Cape Town By-law trading days and hours.`,
    bylawReference: `CoCT Control of Undertakings that Sell Liquor to the Public By-law, 2013 (Schedule Category ${rule.categoryNumber}; Section 5 & ${rule.section6Rule})`,
  });
}

/**
 * City of Cape Town Control of Undertakings that Sell Liquor to the Public By-law, 2013
 * Schedule of Categories 1 to 6 default trading hours and Section 6 rules
 * (operating alongside Western Cape Liquor Act 4 of 2008 Section 59(1)).
 */
export const COCT_LIQUOR_TRADING_HOURS_CATEGORIES: Readonly<
  Record<CoctLiquorTradingCategoryNumber, CoctLiquorTradingHoursCategory>
> = Object.freeze({
  1: buildTradingHoursSummary(COCT_LIQUOR_BYLAW_SCHEDULE.categories.CATEGORY_1),
  2: buildTradingHoursSummary(COCT_LIQUOR_BYLAW_SCHEDULE.categories.CATEGORY_2),
  3: buildTradingHoursSummary(COCT_LIQUOR_BYLAW_SCHEDULE.categories.CATEGORY_3),
  4: buildTradingHoursSummary(COCT_LIQUOR_BYLAW_SCHEDULE.categories.CATEGORY_4),
  5: buildTradingHoursSummary(COCT_LIQUOR_BYLAW_SCHEDULE.categories.CATEGORY_5),
  6: buildTradingHoursSummary(COCT_LIQUOR_BYLAW_SCHEDULE.categories.CATEGORY_6),
});

function sanitizePlainEnglishCitation(raw: string): string {
  return raw.replace(/§\s*/g, 'Section ');
}

/**
 * Resolves the CoCT 2013 Liquor By-law Schedule trading-hours summary
 * for a given DMS 2015 zoning code. Fails closed to null if zoning is missing
 * or unrecognized.
 */
export function resolveCoctLiquorTradingHours(
  zoningCode: string | null | undefined,
): CoctLiquorTradingHoursCategory | null {
  const normalizedCode = typeof zoningCode === 'string' ? zoningCode.trim().toUpperCase() : '';
  if (!normalizedCode) {
    return null;
  }
  const rules = getDmsZoningRules(normalizedCode);
  if (rules.category === 'OTHER') {
    return null;
  }
  const categoryRule = resolveLiquorBylawCategoryForZone(rules.code);
  if (!categoryRule) {
    return null;
  }
  return COCT_LIQUOR_TRADING_HOURS_CATEGORIES[categoryRule.categoryNumber];
}

function mapRegulatoryStatusToScreeningStatus(
  status: RegulatoryStatus,
): LiquorScreeningStatus {
  switch (status) {
    case 'PRIMARY_RIGHT':
      return 'PERMITTED_PRIMARY';
    case 'ADDITIONAL_USE':
      return 'PERMITTED_ADDITIONAL';
    case 'CONSENT_REQUIRED':
      return 'CONSENT_USE_REQUIRED';
    case 'REZONING_REQUIRED':
    default:
      return 'REZONING_REQUIRED';
  }
}

/**
 * Evaluates deterministic DMS 2015 alcohol land-use rights, WCLA Section 36(1)(b)
 * zoning prerequisites, and CoCT 2013 By-law trading hours.
 * Fails closed to ZONING_UNAVAILABLE when zoning is missing or unrecognized.
 */
export function evaluateLiquorScreening(
  zoningCode: string | null | undefined,
): LiquorScreeningResult {
  const normalizedCode = typeof zoningCode === 'string' ? zoningCode.trim().toUpperCase() : '';
  const wcla36b = getStatutoryCitation('WCLA_SECTION_36_1_B_ZONING');

  if (!normalizedCode) {
    return {
      status: 'ZONING_UNAVAILABLE',
      zoningCode: 'ZONING_UNAVAILABLE',
      zoningName: null,
      onConsumptionStatus: 'ZONING_UNAVAILABLE',
      offConsumptionStatus: 'ZONING_UNAVAILABLE',
      useBreakdown: [],
      wclaSection36Prerequisite: {
        satisfiedByBaseZoning: false,
        requiredEvidence:
          `Confirm parcel base zoning first. ${wcla36b.fullCitation} requires a municipal zoning certificate or pending planning application before a liquor licence can be lodged.`,
        statutoryReference: wcla36b.fullCitation,
      },
      tradingHours: null,
      summary:
        'Parcel base zoning is absent. CapeWise fails closed and cannot determine DMS 2015 alcohol land-use rights or CoCT 2013 By-law trading hours.',
      statutoryDisclaimer: LIQUOR_SCREENING_STATUTORY_DISCLAIMER,
    };
  }

  const rules = getDmsZoningRules(normalizedCode);
  if (rules.category === 'OTHER') {
    return {
      status: 'ZONING_UNAVAILABLE',
      zoningCode: 'ZONING_UNAVAILABLE',
      zoningName: null,
      onConsumptionStatus: 'ZONING_UNAVAILABLE',
      offConsumptionStatus: 'ZONING_UNAVAILABLE',
      useBreakdown: [],
      wclaSection36Prerequisite: {
        satisfiedByBaseZoning: false,
        requiredEvidence: `Zoning code "${normalizedCode}" is unrecognized in the verified CoCT DMS 2015 schedule. Obtain a formal municipal zoning certificate before lodging a ${wcla36b.sectionRef} application.`,
        statutoryReference: wcla36b.fullCitation,
      },
      tradingHours: null,
      summary: `Zoning code "${normalizedCode}" is not recognized in the verified CoCT DMS 2015 schedule. No alcohol use rights or municipal trading hours are fabricated.`,
      statutoryDisclaimer: LIQUOR_SCREENING_STATUTORY_DISCLAIMER,
    };
  }

  const useBreakdown: LiquorUseStatusEntry[] = LIQUOR_STATUTORY_USES.map((useName) => {
    const match = matchLandUseIntent(useName, rules.code);
    if (!match) {
      return {
        useName,
        regulatoryStatus: 'REZONING_REQUIRED' as RegulatoryStatus,
        policyReference: 'CoCT MPBL Section 42(a)',
        applicationType: 'Section 42(a) Rezoning Application',
      };
    }
    return {
      useName: match.statutoryUseName,
      regulatoryStatus: match.regulatoryStatus,
      policyReference: sanitizePlainEnglishCitation(match.policyReference),
      applicationType: match.applicationType
        ? sanitizePlainEnglishCitation(match.applicationType)
        : null,
    };
  });

  const saleEntry = useBreakdown.find(
    (entry) => entry.useName.toLowerCase() === 'sale of alcoholic beverages',
  );
  const businessPremisesEntry = useBreakdown.find(
    (entry) => entry.useName.toLowerCase() === 'business premises',
  );

  const onConsumptionStatus: RegulatoryStatus =
    saleEntry?.regulatoryStatus ?? 'REZONING_REQUIRED';
  const offConsumptionStatus: RegulatoryStatus =
    businessPremisesEntry?.regulatoryStatus ?? 'REZONING_REQUIRED';
  const status = mapRegulatoryStatusToScreeningStatus(onConsumptionStatus);
  const tradingHours = resolveCoctLiquorTradingHours(rules.code);

  let wclaSection36Prerequisite: WclaSection36Prerequisite;
  let summary: string;

  if (status === 'PERMITTED_PRIMARY') {
    wclaSection36Prerequisite = {
      satisfiedByBaseZoning: true,
      requiredEvidence: `Obtain a municipal zoning certificate confirming ${rules.code} (${rules.name}) primary alcohol use rights (${saleEntry?.policyReference || 'CoCT DMS 2015 Schedule 3'}) to satisfy ${wcla36b.sectionRef}.`,
      statutoryReference: wcla36b.fullCitation,
    };
    summary = `Sale of alcoholic beverages is a Primary Right under ${rules.code} (${rules.name}) (${saleEntry?.policyReference || 'CoCT DMS 2015'}). Standard municipal trading hours follow ${tradingHours?.categoryLabel || 'CoCT 2013 Liquor By-law'} (${tradingHours?.onConsumptionStandard || 'verify by-law'}), subject to a WCLA liquor licence.`;
  } else if (status === 'PERMITTED_ADDITIONAL') {
    wclaSection36Prerequisite = {
      satisfiedByBaseZoning: true,
      requiredEvidence: `Obtain a municipal zoning certificate confirming ${rules.code} (${rules.name}) Additional Use compliance for Sale of alcoholic beverages (${saleEntry?.policyReference || 'CoCT DMS 2015'}) to satisfy ${wcla36b.sectionRef}.`,
      statutoryReference: wcla36b.fullCitation,
    };
    summary = `Sale of alcoholic beverages is permitted as an Additional Use under ${rules.code} (${rules.name}) (${saleEntry?.policyReference || 'CoCT DMS 2015'}) when incidental to a lawful Restaurant or Business premises. Trading hours fall under ${tradingHours?.categoryLabel || 'CoCT 2013 Liquor By-law'} (${tradingHours?.onConsumptionStandard || 'verify by-law'}).`;
  } else if (status === 'CONSENT_USE_REQUIRED') {
    wclaSection36Prerequisite = {
      satisfiedByBaseZoning: false,
      requiredEvidence: `Lodge a Section 42(i) Consent Use application under ${saleEntry?.policyReference || 'CoCT MPBL Section 42(i)'} and attach proof of planning application or approval per ${wcla36b.sectionRef}.`,
      statutoryReference: wcla36b.fullCitation,
    };
    summary = `Sale of alcoholic beverages requires a Section 42(i) Consent Use under ${rules.code} (${rules.name}) (${saleEntry?.policyReference || 'CoCT DMS 2015'}). If approved, default trading hours follow ${tradingHours?.categoryLabel || 'CoCT 2013 Liquor By-law'} (${tradingHours?.onConsumptionStandard || 'verify by-law'}).`;
  } else {
    wclaSection36Prerequisite = {
      satisfiedByBaseZoning: false,
      requiredEvidence: `Alcohol sales are not permitted as of right or consent under ${rules.code} (${rules.name}). A Section 42(a) Rezoning or departure application is required to satisfy ${wcla36b.sectionRef}.`,
      statutoryReference: wcla36b.fullCitation,
    };
    summary = `Sale of alcoholic beverages is not listed as a primary, additional, or consent use under ${rules.code} (${rules.name}). A Section 42(a) Rezoning or formal land-use approval is required before a WCLA liquor licence can be granted.`;
  }

  return {
    status,
    zoningCode: rules.code,
    zoningName: rules.name,
    onConsumptionStatus,
    offConsumptionStatus,
    useBreakdown,
    wclaSection36Prerequisite,
    tradingHours,
    summary,
    statutoryDisclaimer: LIQUOR_SCREENING_STATUTORY_DISCLAIMER,
  };
}
