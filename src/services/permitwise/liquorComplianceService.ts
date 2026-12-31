/**
 * ============================================================
 * FILE: src/services/permitwise/liquorComplianceService.ts
 * PURPOSE:
 *   Deterministic City of Cape Town DMS 2015 alcohol land-use screening,
 *   Western Cape Liquor Act 4 of 2008 Section 36 zoning prerequisite checks,
 *   and City of Cape Town Control of Undertakings that Sell Liquor to the
 *   Public By-law, 2013 (Category 1 to 4) trading-hours lookup.
 *
 * RESPONSIBILITIES:
 *   - Evaluate all four canonical DMS 2015 alcohol land uses
 *     (Sale of alcoholic beverages, Liquor shop, Place of entertainment, Tavern)
 *   - Map verified CoCT base zones to Category 1–4 municipal trading hours
 *     and Section 6 extended trading-hours applicability under WCLA Section 59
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
 *
 * DATA FLOW:
 *   Input: zoningCode (string | null | undefined)
 *   Output: Deterministic LiquorScreeningResult with DMS 2015 use breakdown,
 *     WCLA Section 36 prerequisite, and CoCT 2013 By-law trading-hours schedule
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for PermitWise and hospitality tab liquor screening.
 *
 * AI AGENT NOTES:
 *   - Never fabricate a default zone or trading hours when zoningCode is empty
 *     or unrecognized; always fail closed to ZONING_UNAVAILABLE.
 *   - Keep all statutory citations in plain English (e.g. "Section 36") with
 *     zero raw section symbols.
 * ============================================================
 */

import {
  LIQUOR_STATUTORY_USES,
  getDmsZoningRules,
  matchLandUseIntent,
  type DmsZoneCategory,
  type RegulatoryStatus,
} from './dms2015RulesMatrix';

export type LiquorScreeningStatus =
  | 'PERMITTED_PRIMARY'
  | 'PERMITTED_ADDITIONAL'
  | 'CONSENT_USE_REQUIRED'
  | 'REZONING_REQUIRED'
  | 'ZONING_UNAVAILABLE';

export type CoctLiquorTradingCategoryNumber = 1 | 2 | 3 | 4;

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
  'Indicative screening derived from City of Cape Town DMS 2015 Schedule 3, City of Cape Town Control of Undertakings that Sell Liquor to the Public By-law, 2013, and Western Cape Liquor Act 4 of 2008 Sections 34, 36, and 59. This output does not constitute a municipal zoning certificate, Designated Liquor Officer report, or Western Cape Liquor Authority licence approval.';

/**
 * City of Cape Town Control of Undertakings that Sell Liquor to the Public By-law, 2013
 * Schedule of Categories 1 to 4 default trading hours and Section 6 extended-hours rules
 * (operating alongside Western Cape Liquor Act 4 of 2008 Section 59).
 */
export const COCT_LIQUOR_TRADING_HOURS_CATEGORIES: Readonly<
  Record<CoctLiquorTradingCategoryNumber, CoctLiquorTradingHoursCategory>
> = Object.freeze({
  1: Object.freeze({
    categoryNumber: 1,
    categoryLabel: 'Category 1 — Agricultural, Residential & Community Zones',
    zoningScope: 'Agricultural, Single/General Residential, Community, and Open Space zones (SR1, SR2, GR1–GR6, CO1, CO2, OS1–OS3)',
    onConsumptionStandard: '11:00 – 23:00 (Monday to Sunday)',
    offConsumptionStandard: '08:00 – 18:00 (Monday to Saturday; closed Sunday without Section 6 approval)',
    extendedTradingSection6:
      'Section 6 extended trading application available for on-consumption up to 02:00 and off-consumption Mon–Sat 18:00–20:00 / Sun 11:00–18:00, subject to City approval and public comment.',
    wclaSection59Note:
      'Western Cape Liquor Act Section 59 caps licence trading hours at the municipal by-law maximum unless an extension is lawfully granted.',
    bylawReference:
      'CoCT Control of Undertakings that Sell Liquor to the Public By-law, 2013 (Schedule Category 1; Section 4 & Section 6)',
  }),
  2: Object.freeze({
    categoryNumber: 2,
    categoryLabel: 'Category 2 — Local Business & Neighbourhood Mixed Use Zones',
    zoningScope: 'Local Business and low-intensity Mixed Use zones (LB1, LB2, MU1)',
    onConsumptionStandard: '11:00 – 00:00 (Monday to Sunday)',
    offConsumptionStandard: '08:00 – 18:00 (Monday to Saturday; closed Sunday without Section 6 approval)',
    extendedTradingSection6:
      'Section 6 extended trading application available for on-consumption up to 02:00 and off-consumption Mon–Sat 18:00–20:00 / Sun 11:00–18:00, subject to City approval.',
    wclaSection59Note:
      'Western Cape Liquor Act Section 59 binds licensed premises to municipal Category 2 limits unless a Section 6 extension is granted.',
    bylawReference:
      'CoCT Control of Undertakings that Sell Liquor to the Public By-law, 2013 (Schedule Category 2; Section 4 & Section 6)',
  }),
  3: Object.freeze({
    categoryNumber: 3,
    categoryLabel: 'Category 3 — General Business & High-Intensity Mixed Use Zones',
    zoningScope: 'General Business and high-intensity Mixed Use zones (GB1–GB7, MU2, MU3)',
    onConsumptionStandard: '11:00 – 02:00 (Monday to Sunday)',
    offConsumptionStandard: '08:00 – 18:00 (Monday to Saturday; closed Sunday without Section 6 approval)',
    extendedTradingSection6:
      'Section 6 extended trading application available for on-consumption up to 04:00 and off-consumption Mon–Sat 18:00–20:00 / Sun 11:00–18:00, subject to Subcouncil / City approval.',
    wclaSection59Note:
      'Western Cape Liquor Act Section 59 enforces municipal Category 3 default ceilings unless a Section 6 extension is approved.',
    bylawReference:
      'CoCT Control of Undertakings that Sell Liquor to the Public By-law, 2013 (Schedule Category 3; Section 4 & Section 6)',
  }),
  4: Object.freeze({
    categoryNumber: 4,
    categoryLabel: 'Category 4 — Industrial Zones',
    zoningScope: 'General Industrial zones (GI1, GI2)',
    onConsumptionStandard: '11:00 – 02:00 (Monday to Sunday, subject to lawful zoning consent)',
    offConsumptionStandard: '08:00 – 18:00 (Monday to Saturday; closed Sunday without Section 6 approval)',
    extendedTradingSection6:
      'Section 6 extended trading application available for on-consumption up to 04:00 and off-consumption Mon–Sat 18:00–20:00 / Sun 11:00–18:00, subject to City approval.',
    wclaSection59Note:
      'Western Cape Liquor Act Section 59 limits trading to Category 4 municipal hours unless extended under Section 6.',
    bylawReference:
      'CoCT Control of Undertakings that Sell Liquor to the Public By-law, 2013 (Schedule Category 4; Section 4 & Section 6)',
  }),
});

function sanitizePlainEnglishCitation(raw: string): string {
  return raw.replace(/§\s*/g, 'Section ');
}

function mapZoneToTradingCategoryNumber(
  zoneCode: string,
  zoneCategory: DmsZoneCategory,
): CoctLiquorTradingCategoryNumber | null {
  const code = zoneCode.trim().toUpperCase();
  if (/^GB[1-7]$/.test(code) || code === 'MU2' || code === 'MU3') {
    return 3;
  }
  if (code === 'LB1' || code === 'LB2' || code === 'MU1') {
    return 2;
  }
  if (code === 'GI1' || code === 'GI2' || zoneCategory === 'INDUSTRIAL') {
    return 4;
  }
  if (
    /^SR[12]$/.test(code) ||
    /^GR[1-6]$/.test(code) ||
    /^CO[12]$/.test(code) ||
    /^OS[1-3]$/.test(code) ||
    zoneCategory === 'RESIDENTIAL' ||
    zoneCategory === 'COMMUNITY' ||
    zoneCategory === 'OPEN_SPACE' ||
    zoneCategory === 'AGRICULTURAL'
  ) {
    return 1;
  }
  if (zoneCategory === 'COMMERCIAL' || zoneCategory === 'MIXED_USE') {
    return 3;
  }
  return null;
}

/**
 * Resolves the CoCT 2013 Liquor By-law Category 1–4 trading-hours schedule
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
  const categoryNumber = mapZoneToTradingCategoryNumber(rules.code, rules.category);
  if (!categoryNumber) {
    return null;
  }
  return COCT_LIQUOR_TRADING_HOURS_CATEGORIES[categoryNumber];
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
 * Evaluates deterministic DMS 2015 alcohol land-use rights, WCLA Section 36(1)(b)-(c)
 * zoning prerequisites, and CoCT 2013 By-law Category 1–4 trading hours.
 * Fails closed to ZONING_UNAVAILABLE when zoning is missing or unrecognized.
 */
export function evaluateLiquorScreening(
  zoningCode: string | null | undefined,
): LiquorScreeningResult {
  const normalizedCode = typeof zoningCode === 'string' ? zoningCode.trim().toUpperCase() : '';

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
          'Confirm parcel base zoning first. Western Cape Liquor Act Section 36(1)(b)–(c) requires a municipal zoning certificate or pending planning application before a liquor licence can be lodged.',
        statutoryReference: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)–(c)',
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
        requiredEvidence: `Zoning code "${normalizedCode}" is unrecognized in the verified CoCT DMS 2015 schedule. Obtain a formal municipal zoning certificate before lodging a Western Cape Liquor Act Section 36 application.`,
        statutoryReference: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)–(c)',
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
  const liquorShopEntry = useBreakdown.find(
    (entry) => entry.useName.toLowerCase() === 'liquor shop',
  );

  const onConsumptionStatus: RegulatoryStatus =
    saleEntry?.regulatoryStatus ?? 'REZONING_REQUIRED';
  const offConsumptionStatus: RegulatoryStatus =
    liquorShopEntry?.regulatoryStatus ?? 'REZONING_REQUIRED';
  const status = mapRegulatoryStatusToScreeningStatus(onConsumptionStatus);
  const tradingHours = resolveCoctLiquorTradingHours(rules.code);

  let wclaSection36Prerequisite: WclaSection36Prerequisite;
  let summary: string;

  if (status === 'PERMITTED_PRIMARY') {
    wclaSection36Prerequisite = {
      satisfiedByBaseZoning: true,
      requiredEvidence: `Obtain a municipal zoning certificate confirming ${rules.code} (${rules.name}) primary alcohol use rights (${saleEntry?.policyReference || 'CoCT DMS 2015 Schedule 3'}) to satisfy WCLA Section 36(1)(b).`,
      statutoryReference: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)',
    };
    summary = `Sale of alcoholic beverages is a Primary Right under ${rules.code} (${rules.name}) (${saleEntry?.policyReference || 'CoCT DMS 2015'}). Standard municipal trading hours follow ${tradingHours?.categoryLabel || 'CoCT 2013 Liquor By-law'} (${tradingHours?.onConsumptionStandard || 'verify by-law'}), subject to a WCLA liquor licence.`;
  } else if (status === 'PERMITTED_ADDITIONAL') {
    wclaSection36Prerequisite = {
      satisfiedByBaseZoning: true,
      requiredEvidence: `Obtain a municipal zoning certificate confirming ${rules.code} (${rules.name}) Additional Use compliance for Sale of alcoholic beverages (${saleEntry?.policyReference || 'CoCT DMS 2015'}) to satisfy WCLA Section 36(1)(b).`,
      statutoryReference: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(b)',
    };
    summary = `Sale of alcoholic beverages is permitted as an Additional Use under ${rules.code} (${rules.name}) (${saleEntry?.policyReference || 'CoCT DMS 2015'}) when incidental to a lawful Restaurant or Business premises. Trading hours fall under ${tradingHours?.categoryLabel || 'CoCT 2013 Liquor By-law'} (${tradingHours?.onConsumptionStandard || 'verify by-law'}).`;
  } else if (status === 'CONSENT_USE_REQUIRED') {
    wclaSection36Prerequisite = {
      satisfiedByBaseZoning: false,
      requiredEvidence: `Lodge a Section 42(i) Consent Use application under ${saleEntry?.policyReference || 'CoCT MPBL Section 42(i)'} and attach proof of planning application or approval per WCLA Section 36(1)(c).`,
      statutoryReference: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(c)',
    };
    summary = `Sale of alcoholic beverages requires a Section 42(i) Consent Use under ${rules.code} (${rules.name}) (${saleEntry?.policyReference || 'CoCT DMS 2015'}). If approved, default trading hours follow ${tradingHours?.categoryLabel || 'CoCT 2013 Liquor By-law'} (${tradingHours?.onConsumptionStandard || 'verify by-law'}).`;
  } else {
    wclaSection36Prerequisite = {
      satisfiedByBaseZoning: false,
      requiredEvidence: `Alcohol sales are not permitted as of right or consent under ${rules.code} (${rules.name}). A Section 42(a) Rezoning or departure application is required to satisfy WCLA Section 36(1)(c).`,
      statutoryReference: 'Western Cape Liquor Act 4 of 2008 Section 36(1)(c)',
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
