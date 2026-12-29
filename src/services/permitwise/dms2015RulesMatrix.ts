/**
 * ============================================================
 * FILE: src/services/permitwise/dms2015RulesMatrix.ts
 * PURPOSE:
 *   Statutory City of Cape Town Development Management Scheme (DMS 2015)
 *   land use permitting rules schedule, intent-to-statutory matching engine,
 *   and base zoning classification definitions backed by the single
 *   schema-validated JSON schedule via DmsScheduleRepository.
 *
 * RESPONSIBILITIES:
 *   - Expose DMS_2015_RULES_MATRIX and DMS_SCHEDULE_VERSION from DmsScheduleRepository
 *   - Resolve statutory zone rules via normalized lookup with safe fallback
 *   - Map natural language search queries to statutory planning use terms
 *   - Deliver sub-millisecond in-memory evaluation with zero runtime disk I/O
 *
 * ARCHITECTURE ROLE:
 *   Core domain rules façade for the PermitWise module (FEAT-PERM-001 / PBI-026).
 *   Consumed by PermitFeasibilityService, Express API endpoints, and Planning UI.
 *
 * KEY ELEMENTS:
 *   - DMS_2015_RULES_MATRIX (frozen schedule from DmsScheduleRepository)
 *   - DMS_SCHEDULE_VERSION (pinned schedule version from JSON artifact)
 *   - getDmsZoningRules() (normalizer & schedule resolver)
 *   - resolveStatutoryUseName() & matchLandUseIntent() (natural language intent engine)
 *
 * DEPENDENCIES:
 *   - ./DmsScheduleRepository (validated frozen JSON schedule)
 *
 * DATA FLOW:
 *   Input: Zoning code string (e.g. "SR1", "GB1") and/or search query ("daycare")
 *   Output: Statutory rights matrix and regulatory determination match
 *
 * CHANGE NOTES:
 *   - 2026-10-14: Created for PBI-026 / FEAT-PERM-001 PermitWise Permitting Engine.
 *   - 2026-12-29: Removed hardcoded 12-zone table; now delegates exclusively to
 *     DmsScheduleRepository (all 27 standard CoCT DMS 2015 zones).
 *
 * AI AGENT NOTES:
 *   - All statutory notices must explicitly state that findings are indicative
 *     and derived from DMS 2015, not formal municipal zoning certificates.
 * ============================================================
 */

import {
  dmsScheduleRepository,
  DMS_SCHEDULE_VERSION,
  type DmsZoneCategory,
  type DmsScaleMetric,
  type DmsScaleCondition,
  type DmsUseEntry,
  type DmsZoneRules,
} from './DmsScheduleRepository';

export {
  DMS_SCHEDULE_VERSION,
  type DmsZoneCategory,
  type DmsScaleMetric,
  type DmsScaleCondition,
  type DmsUseEntry,
  type DmsZoneRules,
};

export type RegulatoryStatus =
  | 'PRIMARY_RIGHT'
  | 'ADDITIONAL_USE'
  | 'CONSENT_REQUIRED'
  | 'REZONING_REQUIRED';

export interface LandUseIntentMatch {
  query: string;
  statutoryUseName: string;
  regulatoryStatus: RegulatoryStatus;
  applicationType?: string;
  conditions?: string[];
  policyReference: string;
  explanation: string;
}

/**
 * Frozen DMS 2015 Rules Matrix covering all 27 standard Cape Town zoning categories,
 * loaded from the schema-validated statutory JSON schedule.
 */
export const DMS_2015_RULES_MATRIX: Readonly<Record<string, DmsZoneRules>> =
  dmsScheduleRepository.getAllZones();

/**
 * Resolves statutory DMS 2015 zoning rules with normalized zoning code lookup.
 */
export function getDmsZoningRules(code: string): DmsZoneRules {
  if (!code || typeof code !== 'string') {
    return createFallbackRules('UNKNOWN');
  }

  const cleanCode = code.trim().toUpperCase();

  // Strict direct lookup against canonical DMS 2015 zone codes (no legacy R1/R2 alias)
  if (Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, cleanCode)) {
    return DMS_2015_RULES_MATRIX[cleanCode];
  }

  // Prefix fallback (e.g. "SR1 - Single Residential" -> "SR1")
  const matchKey = dmsScheduleRepository.zoneCodes.find(
    (key) => cleanCode === key || cleanCode.startsWith(key)
  );
  if (matchKey) {
    return DMS_2015_RULES_MATRIX[matchKey];
  }

  return createFallbackRules(cleanCode);
}

function createFallbackRules(code: string): DmsZoneRules {
  return {
    code: code || 'UNKNOWN',
    name: `Zoning Zone (${code || 'Unspecified'})`,
    category: 'OTHER',
    primaryUses: [
      {
        useName: 'Existing Lawful Use',
        sectionReference: 'CoCT MPBL Item 14',
        description: 'Existing lawful use rights established prior to DMS 2015.',
      },
    ],
    additionalUses: [],
    consentUses: [],
    statutoryNotice:
      'indicative statutory intelligence based on CoCT DMS 2015. Unrecognized or undetermined zoning code; consult municipal zoning scheme map.',
  };
}

/**
 * Natural language intent synonyms mapping to standard statutory use terms.
 */
const INTENT_MAPPINGS: Array<{
  keywords: string[];
  statutoryUseName: string;
}> = [
  {
    keywords: [
      'daycare',
      'day care',
      'crèche',
      'creche',
      'nursery',
      'preschool',
      'pre-school',
      'kindergarten',
      'school',
      'college',
      'instruction',
      'training centre',
    ],
    statutoryUseName: 'Place of instruction',
  },
  {
    keywords: [
      'granny flat',
      'second dwelling',
      'secondary dwelling',
      'cottage',
      'flatlet',
      'garden cottage',
    ],
    statutoryUseName: 'Second dwelling',
  },
  {
    keywords: [
      'restaurant',
      'cafe',
      'café',
      'coffee shop',
      'eatery',
      'diner',
      'bistro',
      'takeaway',
    ],
    statutoryUseName: 'Restaurant',
  },
  {
    keywords: [
      'warehouse',
      'storage',
      'distribution',
      'depot',
      'logistics centre',
    ],
    statutoryUseName: 'Warehouse',
  },
  {
    keywords: [
      'guest house',
      'guesthouse',
      'boutique hotel',
      'lodge',
    ],
    statutoryUseName: 'Guest house',
  },
  {
    keywords: [
      'bed and breakfast',
      'b&b',
      'bnb',
    ],
    statutoryUseName: 'Bed and breakfast establishment',
  },
  {
    keywords: [
      'church',
      'mosque',
      'temple',
      'synagogue',
      'worship',
      'religious',
      'chapel',
    ],
    statutoryUseName: 'Place of worship',
  },
  {
    keywords: [
      'office',
      'business',
      'consulting rooms',
      'coworking',
      'agency',
      'studio',
    ],
    statutoryUseName: 'Business premises',
  },
  {
    keywords: [
      'dwelling house',
      'house',
      'home',
      'single family',
      'residence',
    ],
    statutoryUseName: 'Dwelling house',
  },
  {
    keywords: [
      'flats',
      'apartment',
      'apartments',
      'apartment block',
      'sectional title',
    ],
    statutoryUseName: 'Flats',
  },
  {
    keywords: [
      'industry',
      'factory',
      'manufacturing',
      'workshop',
      'industrial',
    ],
    statutoryUseName: 'Industry',
  },
  {
    keywords: [
      'house shop',
      'spaza',
      'tuck shop',
      'kiosk',
    ],
    statutoryUseName: 'House shop',
  },
];

/**
 * Resolves a natural language query or statutory use name to its canonical statutory use name.
 */
export function resolveStatutoryUseName(query: string): string | null {
  if (!query || typeof query !== 'string') {
    return null;
  }
  const queryLower = query.trim().toLowerCase();
  if (!queryLower) {
    return null;
  }

  // 1. Direct canonical use name match across matrix
  for (const zoneRules of Object.values(DMS_2015_RULES_MATRIX)) {
    for (const use of [
      ...zoneRules.primaryUses,
      ...zoneRules.additionalUses,
      ...zoneRules.consentUses,
    ]) {
      if (use.useName.toLowerCase() === queryLower) {
        return use.useName;
      }
    }
  }

  // 2. Keyword alias match from INTENT_MAPPINGS
  const matchedMapping = INTENT_MAPPINGS.find((m) =>
    m.keywords.some((kw) => queryLower.includes(kw) || kw.includes(queryLower))
  );

  return matchedMapping ? matchedMapping.statutoryUseName : null;
}

/**
 * Matches a user intent search string to statutory DMS 2015 rights for a given zone.
 */
export function matchLandUseIntent(
  intentQuery: string,
  zoneCode: string
): LandUseIntentMatch | null {
  if (!intentQuery || typeof intentQuery !== 'string') {
    return null;
  }

  const statutoryName = resolveStatutoryUseName(intentQuery);
  if (!statutoryName) {
    return null;
  }

  const rules = getDmsZoningRules(zoneCode);

  // Check 1: Primary Permitted Right
  const primaryMatch = rules.primaryUses.find(
    (u) => u.useName.toLowerCase() === statutoryName.toLowerCase()
  );
  if (primaryMatch) {
    return {
      query: intentQuery,
      statutoryUseName: statutoryName,
      regulatoryStatus: 'PRIMARY_RIGHT',
      policyReference: primaryMatch.sectionReference || 'DMS 2015 Part 2',
      explanation: `Permitted as of right under ${rules.code} (${rules.name}) without municipal land use approval.`,
    };
  }

  // Check 2: Additional Use Right
  const additionalMatch = rules.additionalUses.find(
    (u) => u.useName.toLowerCase() === statutoryName.toLowerCase()
  );
  if (additionalMatch) {
    return {
      query: intentQuery,
      statutoryUseName: statutoryName,
      regulatoryStatus: 'ADDITIONAL_USE',
      conditions: additionalMatch.conditions || [],
      policyReference: additionalMatch.sectionReference || 'DMS 2015 Part 2',
      explanation: `Permitted as an additional statutory right under ${rules.code} subject to compliance conditions.`,
    };
  }

  // Check 3: Consent Use Right
  const consentMatch = rules.consentUses.find(
    (u) => u.useName.toLowerCase() === statutoryName.toLowerCase()
  );
  if (consentMatch) {
    return {
      query: intentQuery,
      statutoryUseName: statutoryName,
      regulatoryStatus: 'CONSENT_REQUIRED',
      applicationType: consentMatch.applicationType || 'Section 42(i) Consent Use',
      policyReference: consentMatch.sectionReference || 'CoCT MPBL §42(i)',
      explanation: `Requires formal municipal consent application under CoCT MPBL Section 42(i).`,
    };
  }

  // Check 4: Prohibited / Rezoning Required
  return {
    query: intentQuery,
    statutoryUseName: statutoryName,
    regulatoryStatus: 'REZONING_REQUIRED',
    applicationType: 'Section 42(a) Rezoning Application',
    policyReference: 'CoCT MPBL §42(a)',
    explanation: `Prohibited as of right or consent under ${rules.code}. Requires formal rezoning application under CoCT MPBL §42(a).`,
  };
}
