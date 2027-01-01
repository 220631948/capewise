/**
 * ============================================================
 * FILE: src/services/permitwise/liquorStatutoryRegistry.ts
 * PURPOSE:
 *   Canonical, browser- and Node-safe statutory registry for the City of Cape
 *   Town Control of Undertakings that Sell Liquor to the Public By-law, 2013
 *   (as amended 12 December 2014, Provincial Gazette 7219) and Western Cape
 *   Liquor Act 4 of 2008 (as amended by Act 10 of 2010 and Act 3 of 2015).
 *
 * RESPONSIBILITIES:
 *   - Load, validate, and deep-freeze `data/statutory/coct-liquor-bylaw-2013.json`
 *     at module initialization with zero filesystem or `node:crypto` I/O
 *   - Expose Schedule Categories 1 to 6, 27-zone DMS-to-category lookups,
 *     premises-type rows (business_premises, guest_accommodation, hotel_casino),
 *     off-consumption hours (09:00-18:00 standard, 18:00-20:00 extended,
 *     11:00-18:00 Sunday), and Section 6(5) / 6(6)(a) / 6(6)(b) / 6(7) / 6(9) rules
 *   - Map liquor venue subtypes to canonical DMS 2015 statutory use names and
 *     Schedule premises types with explanatory notes
 *   - Provide typed WCLA Section 34(1)(e) sensitive-site clause lookups backed
 *     by `statutoryCitationRegistry.ts`
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for Western Cape liquor statutory rules consumed by
 *   `LiquorComplianceService.ts`, `liquorScreeningService.ts`,
 *   `LiquorSensitiveSiteScreener.ts`, `LiquorSitingWorkbench.tsx`, and
 *   `liquorSitingDossierPdf.ts`.
 *
 * KEY ELEMENTS:
 *   - COCT_LIQUOR_BYLAW_SCHEDULE, COCT_LIQUOR_BYLAW_VERSION
 *   - validateLiquorBylawSchedule()
 *   - resolveLiquorBylawCategoryForZone()
 *   - getLiquorCategoryRule(), getPremisesScheduleRow(), getVenueSubtypeMapping()
 *   - getWclaSensitiveSiteClauses()
 *
 * DEPENDENCIES:
 *   - ../../../data/statutory/coct-liquor-bylaw-2013.json (static JSON import)
 *   - ./statutoryCitationRegistry (getStatutoryCitation)
 *
 * DATA FLOW:
 *   Input:  Normalized DMS 2015 zone code, venue subtype, or sensitive-site category
 *   Output: Frozen statutory schedule rules and verified WCLA citations
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation to centralize CoCT 2013 Liquor By-law Schedule
 *     and WCLA citations and eliminate unlawful hardcoded trading hours and
 *     repealed statutory references.
 * ============================================================
 */

import rawLiquorBylawSchedule from '../../../data/statutory/coct-liquor-bylaw-2013.json';
import { getStatutoryCitation } from './statutoryCitationRegistry';

export type CoctLiquorScheduleCategoryId =
  | 'CATEGORY_1'
  | 'CATEGORY_2'
  | 'CATEGORY_3'
  | 'CATEGORY_4'
  | 'CATEGORY_5'
  | 'CATEGORY_6';

export type LiquorSchedulePremisesType =
  | 'business_premises'
  | 'guest_accommodation'
  | 'hotel_casino';

export type LiquorVenueSubtypeKey =
  | 'restaurant_bar'
  | 'hotel_lounge'
  | 'place_of_entertainment'
  | 'tavern'
  | 'liquor_shop'
  | 'micro_manufacturer_taproom';

export interface LiquorPremisesScheduleRow {
  readonly label: string;
  readonly openingTime: string;
  readonly closingTime: string;
  readonly openingHour24: number;
  readonly closingHour24: number;
}

export interface CoctLiquorCategoryRule {
  readonly id: CoctLiquorScheduleCategoryId;
  readonly categoryNumber: 1 | 2 | 3 | 4 | 5 | 6;
  readonly label: string;
  readonly zoningScope: string;
  readonly extendedHoursEligible: boolean;
  readonly maxExtendedClosingTime: string | null;
  readonly maxExtendedClosingHour24: number | null;
  readonly section6Rule: string;
  readonly section6Summary: string;
  readonly premisesRows: Readonly<Record<LiquorSchedulePremisesType, LiquorPremisesScheduleRow>>;
}

export interface CoctOffConsumptionRule {
  readonly standardTradingDays: string;
  readonly standardOpeningTime: string;
  readonly standardClosingTime: string;
  readonly standardOpeningHour24: number;
  readonly standardClosingHour24: number;
  readonly extendedHoursEligible: boolean;
  readonly maxExtendedClosingTime: string;
  readonly maxExtendedClosingHour24: number;
  readonly sundayDefaultPermitted: boolean;
  readonly sundaySection6Eligible: boolean;
  readonly sundayOpeningTime: string;
  readonly sundayClosingTime: string;
  readonly sundayHoursWindow: string;
  readonly standardHoursCitation: string;
  readonly extendedHoursCitation: string;
  readonly sundayTradingCitation: string;
}

export interface CoctSectionRuleEntry {
  readonly citation: string;
  readonly summary: string;
}

export interface CoctLiquorSectionRules {
  readonly section5: CoctSectionRuleEntry;
  readonly section6_5: CoctSectionRuleEntry;
  readonly section6_6_a: CoctSectionRuleEntry;
  readonly section6_6_b: CoctSectionRuleEntry;
  readonly section6_7: CoctSectionRuleEntry;
  readonly section6_9: CoctSectionRuleEntry;
}

export interface VenueSubtypeStatutoryMapping {
  readonly canonicalDmsUse: 'Business premises' | 'Place of entertainment' | 'Sale of alcoholic beverages';
  readonly schedulePremisesType: LiquorSchedulePremisesType;
  readonly explanatoryNote: string;
}

export interface CoctLiquorBylawScheduleDocument {
  readonly schemaVersion: string;
  readonly version: string;
  readonly effectiveDate: string;
  readonly municipality: string;
  readonly bylawTitle: string;
  readonly gazetteReference: string;
  readonly offConsumption: CoctOffConsumptionRule;
  readonly sectionRules: CoctLiquorSectionRules;
  readonly categories: Readonly<Record<CoctLiquorScheduleCategoryId, CoctLiquorCategoryRule>>;
  readonly zoneToCategory: Readonly<Record<string, CoctLiquorScheduleCategoryId>>;
  readonly venueSubtypeMappings: Readonly<Record<LiquorVenueSubtypeKey, VenueSubtypeStatutoryMapping>>;
}

const REQUIRED_CATEGORY_IDS: readonly CoctLiquorScheduleCategoryId[] = [
  'CATEGORY_1',
  'CATEGORY_2',
  'CATEGORY_3',
  'CATEGORY_4',
  'CATEGORY_5',
  'CATEGORY_6',
];

const REQUIRED_PREMISES_TYPES: readonly LiquorSchedulePremisesType[] = [
  'business_premises',
  'guest_accommodation',
  'hotel_casino',
];

const REQUIRED_SUBTYPES: readonly LiquorVenueSubtypeKey[] = [
  'restaurant_bar',
  'hotel_lounge',
  'place_of_entertainment',
  'tavern',
  'liquor_shop',
  'micro_manufacturer_taproom',
];

const BARRED_EXTENSION_CATEGORIES = new Set<CoctLiquorScheduleCategoryId>([
  'CATEGORY_1',
  'CATEGORY_2',
  'CATEGORY_6',
]);

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

/**
 * Validates a candidate CoCT 2013 Liquor By-law JSON schedule against core
 * statutory invariants and throws a descriptive Error if malformed or drifted.
 */
export function validateLiquorBylawSchedule(candidate: unknown): CoctLiquorBylawScheduleDocument {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    throw new Error('CoCT Liquor By-law schedule must be a non-null JSON object.');
  }

  const doc = candidate as Record<string, unknown>;
  if (typeof doc.version !== 'string' || doc.version.trim().length === 0) {
    throw new Error('CoCT Liquor By-law schedule missing non-empty `version`.');
  }
  if (doc.municipality !== 'City of Cape Town') {
    throw new Error('CoCT Liquor By-law schedule `municipality` must be "City of Cape Town".');
  }

  const off = doc.offConsumption as Record<string, unknown> | undefined;
  if (!off || typeof off !== 'object') {
    throw new Error('CoCT Liquor By-law schedule missing `offConsumption` rules.');
  }
  if (off.standardOpeningTime !== '09:00' || off.standardOpeningHour24 !== 9) {
    throw new Error(
      `CoCT Liquor By-law Section 5 requires off-consumption opening at 09:00 (got ${String(off.standardOpeningTime)}).`,
    );
  }
  if (off.standardClosingTime !== '18:00' || off.standardClosingHour24 !== 18) {
    throw new Error(
      `CoCT Liquor By-law Section 5 requires off-consumption standard closing at 18:00 (got ${String(off.standardClosingTime)}).`,
    );
  }
  if (off.maxExtendedClosingTime !== '20:00' || off.maxExtendedClosingHour24 !== 20) {
    throw new Error(
      `CoCT Liquor By-law Section 6(6)(b) requires off-consumption extended ceiling at 20:00 (got ${String(off.maxExtendedClosingTime)}).`,
    );
  }

  const categories = doc.categories as Record<string, Record<string, unknown>> | undefined;
  if (!categories || typeof categories !== 'object') {
    throw new Error('CoCT Liquor By-law schedule missing `categories`.');
  }
  for (const catId of REQUIRED_CATEGORY_IDS) {
    const cat = categories[catId];
    if (!cat || typeof cat !== 'object') {
      throw new Error(`CoCT Liquor By-law schedule missing required category "${catId}".`);
    }
    if (BARRED_EXTENSION_CATEGORIES.has(catId) && cat.extendedHoursEligible !== false) {
      throw new Error(
        `CoCT Liquor By-law Section 6(5) prohibits extended on-consumption hours in ${catId}.`,
      );
    }
    const rows = cat.premisesRows as Record<string, unknown> | undefined;
    if (!rows || typeof rows !== 'object') {
      throw new Error(`CoCT Liquor By-law category "${catId}" missing premisesRows.`);
    }
    for (const pType of REQUIRED_PREMISES_TYPES) {
      if (!rows[pType] || typeof rows[pType] !== 'object') {
        throw new Error(`CoCT Liquor By-law category "${catId}" missing premisesRow "${pType}".`);
      }
    }
  }

  const zoneMap = doc.zoneToCategory as Record<string, unknown> | undefined;
  if (!zoneMap || typeof zoneMap !== 'object') {
    throw new Error('CoCT Liquor By-law schedule missing `zoneToCategory`.');
  }
  for (const cat2Zone of ['LB1', 'LB2', 'MU1', 'MU2', 'MU3']) {
    if (zoneMap[cat2Zone] !== 'CATEGORY_2') {
      throw new Error(
        `CoCT Liquor By-law Schedule requires ${cat2Zone} in CATEGORY_2 (got ${String(zoneMap[cat2Zone])}).`,
      );
    }
  }

  const subtypes = doc.venueSubtypeMappings as Record<string, unknown> | undefined;
  if (!subtypes || typeof subtypes !== 'object') {
    throw new Error('CoCT Liquor By-law schedule missing `venueSubtypeMappings`.');
  }
  for (const st of REQUIRED_SUBTYPES) {
    if (!subtypes[st] || typeof subtypes[st] !== 'object') {
      throw new Error(`CoCT Liquor By-law schedule missing venueSubtypeMapping "${st}".`);
    }
  }

  return doc as unknown as CoctLiquorBylawScheduleDocument;
}

export const COCT_LIQUOR_BYLAW_SCHEDULE: CoctLiquorBylawScheduleDocument = deepFreeze(
  validateLiquorBylawSchedule(rawLiquorBylawSchedule),
);

export const COCT_LIQUOR_BYLAW_VERSION: string = COCT_LIQUOR_BYLAW_SCHEDULE.version;

/**
 * Resolves the CoCT 2013 Liquor By-law Schedule category for a normalized DMS 2015 zone code.
 * Returns null when the zone code is absent or not mapped (fail-closed).
 */
export function resolveLiquorBylawCategoryForZone(
  zoneCode: string | null | undefined,
): CoctLiquorCategoryRule | null {
  if (!zoneCode || typeof zoneCode !== 'string') {
    return null;
  }
  const clean = zoneCode.trim().toUpperCase();
  if (!clean) {
    return null;
  }
  const categoryId = COCT_LIQUOR_BYLAW_SCHEDULE.zoneToCategory[clean];
  if (!categoryId) {
    return null;
  }
  return COCT_LIQUOR_BYLAW_SCHEDULE.categories[categoryId] ?? null;
}

/**
 * Retrieves a CoCT 2013 Liquor By-law Schedule category rule by ID.
 */
export function getLiquorCategoryRule(
  categoryId: CoctLiquorScheduleCategoryId,
): CoctLiquorCategoryRule {
  return COCT_LIQUOR_BYLAW_SCHEDULE.categories[categoryId];
}

/**
 * Retrieves the premises-type Schedule trading-hours row for a category.
 */
export function getPremisesScheduleRow(
  categoryId: CoctLiquorScheduleCategoryId,
  premisesType: LiquorSchedulePremisesType = 'business_premises',
): LiquorPremisesScheduleRow {
  return COCT_LIQUOR_BYLAW_SCHEDULE.categories[categoryId].premisesRows[premisesType];
}

/**
 * Retrieves the canonical DMS use name, Schedule premises type, and explanatory
 * note for a liquor venue subtype.
 */
export function getVenueSubtypeMapping(
  subtype: LiquorVenueSubtypeKey,
): VenueSubtypeStatutoryMapping {
  return COCT_LIQUOR_BYLAW_SCHEDULE.venueSubtypeMappings[subtype];
}

/**
 * Returns the canonical WCLA Section 34(1)(e) sensitive-site clauses backed by
 * `statutoryCitationRegistry.ts`, including Section 34(1)(e)(i) for residents
 * of a residential area and (ii)-(v) for mapped sensitive institutions.
 */
export function getWclaSensitiveSiteClauses(): Readonly<{
  residents: string;
  aged_care: string;
  school: string;
  rehabilitation_centre: string;
  place_of_worship: string;
  health_facility: string;
}> {
  return Object.freeze({
    residents: getStatutoryCitation('WCLA_SECTION_34_1_E_I_RESIDENTS').fullCitation,
    aged_care: getStatutoryCitation('WCLA_SECTION_34_1_E_II_AGED_CARE').fullCitation,
    school: getStatutoryCitation('WCLA_SECTION_34_1_E_III_SCHOOLS').fullCitation,
    rehabilitation_centre: getStatutoryCitation('WCLA_SECTION_34_1_E_IV_REHABILITATION').fullCitation,
    place_of_worship: getStatutoryCitation('WCLA_SECTION_34_1_E_V_WORSHIP').fullCitation,
    health_facility: `${getStatutoryCitation('WCLA_SECTION_34_1_A_PUBLIC_INTEREST').sectionRef} & ${getStatutoryCitation('WCLA_REGULATIONS_2011').sectionRef} — Public health / welfare facility`,
  });
}
