/**
 * ============================================================
 * FILE: src/services/permitwise/dms2015Registry.ts
 * PURPOSE:
 *   Authoritative City of Cape Town Development Management Scheme
 *   (DMS 2015) statutory zoning registry façade, area-tiered SR1 envelope
 *   resolver, zoning code normalizer, and land-use / STR hospitality
 *   intent matching engine backed exclusively by the schema-validated
 *   JSON schedule (`data/statutory/coct-dms-2015.json`) via
 *   `DmsScheduleRepository`.
 *
 * RESPONSIBILITIES:
 *   - Re-export frozen 27-zone DMS 2015 rules matrix and pinned
 *     DMS_SCHEDULE_VERSION from DmsScheduleRepository (zero hardcoded tables)
 *   - Provide canonical area-tiered SR1 and general zone envelope resolvers
 *     delegating to DmsScheduleRepository.resolveEnvelope()
 *   - Provide bounded-cache zoning code normalization across all 27 zones
 *   - Map natural language and short-term rental hospitality queries to
 *     statutory CoCT DMS 2015 land use terms
 *
 * ARCHITECTURE ROLE:
 *   Canonical domain helper layer re-exported by `dms2015RulesMatrix.ts`
 *   and backed by `DmsScheduleRepository.ts`.
 *
 * DEPENDENCIES:
 *   - ./DmsScheduleRepository (validated frozen JSON schedule)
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

export type EcdScaleTier =
  | 'HOME_CHILD_CARE_UP_TO_6'
  | 'MEDIUM_ECD_7_TO_34'
  | 'LARGE_ECD_35_PLUS';

export type SocialUseIntentCategory = 'ECD_CRECHE' | 'PRIMARY_CLINIC';

export interface SocialUseScaleParameters {
  children?: number;
  consulting_rooms?: number;
}

/**
 * Classifies a child-count parameter into the CoCT DMS 2015 / Children's Act
 * partial care scale tier (<=6 Home child care, 7-34 Medium ECD, 35+ Large ECD).
 */
export function classifyEcdChildCountTier(children: number): EcdScaleTier {
  if (!Number.isFinite(children) || children <= 6) {
    return 'HOME_CHILD_CARE_UP_TO_6';
  }
  if (children <= 34) {
    return 'MEDIUM_ECD_7_TO_34';
  }
  return 'LARGE_ECD_35_PLUS';
}

export interface LandUseIntentMatch {
  query: string;
  statutoryUseName: string;
  regulatoryStatus: RegulatoryStatus;
  applicationType?: string;
  conditions?: string[];
  policyReference: string;
  explanation: string;
}

export interface DmsSr1EnvelopeBand {
  minArea: number;
  maxArea: number;
  maxFloorSpaceSqm: number | ((area: number) => number);
  coveragePct: number | null;
  maxHeightM: number;
  maxHeightRoofM?: number;
  streetSetbackM: number;
  commonSetbackM: number;
}

export type DmsEnvelopeResolutionStatus = 'EXACT' | 'UNMAPPED_FALLBACK' | 'MISSING_INPUT';

export interface DmsResolvedEnvelope {
  permissibleGfaSqm: number;
  floorFactor: number;
  coveragePct: number | null;
  coverageRatio: number | null;
  maxCoverageSqm: number | null;
  maxHeightMeters: number;
  maxHeightRoofMeters?: number;
  streetSetbackM: number;
  commonSetbackM: number;
  resolutionStatus: DmsEnvelopeResolutionStatus;
}

export const STATUTORY_DISCLAIMER =
  'indicative statutory intelligence based on CoCT DMS 2015. Does not constitute a formal municipal zoning certificate or town planning advice.';

/**
 * Frozen DMS 2015 Rules Matrix covering all 27 standard Cape Town zoning
 * categories, loaded from the schema-validated statutory JSON schedule.
 */
export const DMS_2015_RULES_MATRIX: Readonly<Record<string, DmsZoneRules>> =
  dmsScheduleRepository.getAllZones();

/**
 * Canonical CoCT DMS 2015 Item 22 area-tiered SR1 development envelope bands,
 * projected from `data/statutory/coct-dms-2015.json` via `DmsScheduleRepository`.
 */
export const SR1_ENVELOPE_BANDS: readonly DmsSr1EnvelopeBand[] = Object.freeze(
  dmsScheduleRepository.getSr1AreaBands().map((band) =>
    Object.freeze({
      minArea: band.minAreaSqm,
      maxArea: band.maxAreaSqm ?? Number.POSITIVE_INFINITY,
      maxFloorSpaceSqm:
        band.floorFactor !== null && band.maxFloorSpaceSqm !== null
          ? (a: number) => Math.min(a * band.floorFactor!, band.maxFloorSpaceSqm!)
          : band.floorFactor !== null
            ? (a: number) => a * band.floorFactor!
            : (band.maxFloorSpaceSqm ?? 500),
      coveragePct: band.coveragePct,
      maxHeightM: band.maxHeightM,
      maxHeightRoofM: band.maxHeightRoofM ?? band.maxHeightM,
      streetSetbackM: band.streetSetbackM,
      commonSetbackM: band.commonSetbackM,
    }),
  ),
);

const NORMALIZE_ZONING_CACHE_LIMIT = 500;
const normalizeZoningCache = new Map<string, string>();
const STANDARD_CODE_PATTERN = /\b(SR[12]|GR[1-6]|GB[1-7]|MU[1-3]|GI[12]|RI|LB[12]|OS[1-3]|CO[12])\b/;

/**
 * Normalizes arbitrary zoning strings (e.g. "General Business 5", "sr 1", "R1")
 * into canonical CoCT DMS 2015 zoning codes.
 */
export function normalizeDmsZoningCode(
  zoningRaw: string | undefined | null,
  options?: { defaultToSr1?: boolean },
): string {
  const defaultToSr1 = options?.defaultToSr1 ?? false;
  if (!zoningRaw || typeof zoningRaw !== 'string') {
    return defaultToSr1 ? 'SR1' : 'UNKNOWN';
  }

  const cacheKey = `${defaultToSr1 ? '1' : '0'}:${zoningRaw}`;
  const cached = normalizeZoningCache.get(cacheKey);
  if (cached) return cached;

  const clean = zoningRaw.trim().toUpperCase();
  if (!clean) {
    return defaultToSr1 ? 'SR1' : 'UNKNOWN';
  }

  let result = clean;

  const codeMatch = clean.match(STANDARD_CODE_PATTERN);
  if (codeMatch) {
    result = codeMatch[1];
  } else if (
    clean.includes('SINGLE RESIDENTIAL 2') ||
    clean.includes('SR 2') ||
    clean.includes('SR-2') ||
    clean.includes('INCREMENTAL')
  ) {
    result = 'SR2';
  } else if (
    clean.includes('SINGLE RESIDENTIAL') ||
    clean.includes('SR 1') ||
    clean.includes('SR-1')
  ) {
    result = 'SR1';
  } else {
    let foundLoopMatch = false;
    for (let i = 1; i <= 7; i++) {
      if (
        clean.includes(`GENERAL BUSINESS ${i}`) ||
        clean.includes(`GB ${i}`) ||
        clean.includes(`GB-${i}`)
      ) {
        result = `GB${i}`;
        foundLoopMatch = true;
        break;
      }
    }
    if (!foundLoopMatch) {
      for (let i = 1; i <= 3; i++) {
        if (
          clean.includes(`MIXED USE ${i}`) ||
          clean.includes(`MU ${i}`) ||
          clean.includes(`MU-${i}`) ||
          clean.includes(`MIXED-USE ${i}`)
        ) {
          result = `MU${i}`;
          foundLoopMatch = true;
          break;
        }
      }
    }
    if (!foundLoopMatch) {
      for (let i = 1; i <= 6; i++) {
        if (
          clean.includes(`GENERAL RESIDENTIAL ${i}`) ||
          clean.includes(`GR ${i}`) ||
          clean.includes(`GR-${i}`)
        ) {
          result = `GR${i}`;
          foundLoopMatch = true;
          break;
        }
      }
    }
    if (!foundLoopMatch) {
      for (let i = 1; i <= 2; i++) {
        if (
          clean.includes(`LOCAL BUSINESS ${i}`) ||
          clean.includes(`LB ${i}`) ||
          clean.includes(`LB-${i}`)
        ) {
          result = `LB${i}`;
          foundLoopMatch = true;
          break;
        }
        if (
          clean.includes(`GENERAL INDUSTRIAL ${i}`) ||
          clean.includes(`GI ${i}`) ||
          clean.includes(`GI-${i}`)
        ) {
          result = `GI${i}`;
          foundLoopMatch = true;
          break;
        }
        if (
          clean.includes(`COMMUNITY ${i}`) ||
          clean.includes(`CO ${i}`) ||
          clean.includes(`CO-${i}`)
        ) {
          result = `CO${i}`;
          foundLoopMatch = true;
          break;
        }
      }
    }
    if (!foundLoopMatch) {
      for (let i = 1; i <= 3; i++) {
        if (
          clean.includes(`OPEN SPACE ${i}`) ||
          clean.includes(`OS ${i}`) ||
          clean.includes(`OS-${i}`)
        ) {
          result = `OS${i}`;
          foundLoopMatch = true;
          break;
        }
      }
    }

    if (!foundLoopMatch) {
      if (clean.includes('RISK INDUSTRY') || clean.includes('RISK-INDUSTRY')) {
        result = 'RI';
      } else if (clean.includes('BUSINESS') || clean.includes('COMMERCIAL') || clean.includes('RETAIL')) {
        result = 'GB1';
      } else if (clean.includes('MIXED')) {
        result = 'MU1';
      } else if (clean.includes('INDUSTRIAL') || clean.includes('FACTORY')) {
        result = 'GI1';
      } else if (clean.includes('OPEN SPACE') || clean.includes('PARK') || clean.includes('CONSERVATION')) {
        result = 'OS1';
      } else if (clean.includes('COMMUNITY')) {
        result = 'CO1';
      } else if (clean.includes('RESIDENTIAL')) {
        result = 'SR1';
      }
    }
  }

  if (normalizeZoningCache.size >= NORMALIZE_ZONING_CACHE_LIMIT) {
    normalizeZoningCache.clear();
  }
  normalizeZoningCache.set(cacheKey, result);

  return result;
}

/**
 * Resolves the canonical area-tiered SR1 development envelope under DMS 2015 Item 22
 * via `DmsScheduleRepository`.
 */
export function resolveSr1Envelope(areaSqm: number): DmsResolvedEnvelope {
  const safeArea = Number.isFinite(areaSqm) && areaSqm > 0 ? areaSqm : 0;
  const resolved = dmsScheduleRepository.resolveEnvelope('SR1', safeArea)!;

  return {
    permissibleGfaSqm: resolved.permissibleGfaSqm,
    floorFactor: resolved.floorFactor,
    coveragePct: resolved.coveragePct,
    coverageRatio: resolved.coverageRatio,
    maxCoverageSqm: resolved.maxCoverageSqm,
    maxHeightMeters: resolved.maxHeightMeters,
    maxHeightRoofMeters: resolved.maxHeightRoofMeters,
    streetSetbackM: resolved.streetSetbackM,
    commonSetbackM: resolved.commonSetbackM,
    resolutionStatus: 'EXACT',
  };
}

/**
 * Resolves the full statutory development envelope for any DMS 2015 zoning code
 * and parcel area via `DmsScheduleRepository`.
 * Tags every envelope with `resolutionStatus` (`EXACT`, `UNMAPPED_FALLBACK`, or `MISSING_INPUT`)
 * so callers can detect fallback envelopes without breaking synchronous consumers.
 */
export function resolveZoneEnvelope(zoningCode: string, areaSqm: number): DmsResolvedEnvelope {
  const safeArea = Number.isFinite(areaSqm) && areaSqm > 0 ? areaSqm : 0;
  const rawTrimmed = typeof zoningCode === 'string' ? zoningCode.trim().toUpperCase() : '';

  if (!rawTrimmed || rawTrimmed === 'UNKNOWN' || rawTrimmed === 'N/A') {
    return {
      ...resolveSr1Envelope(safeArea),
      resolutionStatus: 'MISSING_INPUT',
    };
  }

  const normZone = normalizeDmsZoningCode(rawTrimmed, { defaultToSr1: false });
  if (normZone === 'SR1') {
    return resolveSr1Envelope(safeArea);
  }

  const resolved = dmsScheduleRepository.resolveEnvelope(normZone, safeArea);
  if (resolved) {
    return {
      permissibleGfaSqm: resolved.permissibleGfaSqm,
      floorFactor: resolved.floorFactor,
      coveragePct: resolved.coveragePct,
      coverageRatio: resolved.coverageRatio,
      maxCoverageSqm: resolved.maxCoverageSqm,
      maxHeightMeters: resolved.maxHeightMeters,
      maxHeightRoofMeters: resolved.maxHeightRoofMeters,
      streetSetbackM: resolved.streetSetbackM,
      commonSetbackM: resolved.commonSetbackM,
      resolutionStatus: 'EXACT',
    };
  }

  const floorFactor = 1.0;
  return {
    permissibleGfaSqm: Math.round(safeArea * floorFactor * 100) / 100,
    floorFactor,
    coveragePct: null,
    coverageRatio: null,
    maxCoverageSqm: null,
    maxHeightMeters: 10.0,
    maxHeightRoofMeters: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
    resolutionStatus: 'UNMAPPED_FALLBACK',
  };
}

/**
 * Resolves statutory DMS 2015 zoning rules with normalized zoning code lookup.
 */
export function getDmsZoningRules(code: string): DmsZoneRules {
  if (!code || typeof code !== 'string') {
    return createFallbackRules('UNKNOWN');
  }

  const cleanCode = code.trim().toUpperCase();
  if (!cleanCode) {
    return createFallbackRules('UNKNOWN');
  }

  // Exact match first
  if (Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, cleanCode)) {
    return DMS_2015_RULES_MATRIX[cleanCode];
  }

  // Prefix / descriptive match on known standard zone codes
  const matchKey = dmsScheduleRepository.zoneCodes.find(
    (key) =>
      cleanCode === key ||
      cleanCode.startsWith(`${key} `) ||
      cleanCode.startsWith(`${key}:`) ||
      cleanCode.startsWith(`${key}-`),
  );
  if (matchKey && DMS_2015_RULES_MATRIX[matchKey]) {
    return DMS_2015_RULES_MATRIX[matchKey];
  }

  const normalized = normalizeDmsZoningCode(cleanCode, { defaultToSr1: false });
  if (Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, normalized)) {
    return DMS_2015_RULES_MATRIX[normalized];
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
  aliasNote?: string;
}> = [
  {
    keywords: [
      'ecd',
      'ecd centre',
      'ecd center',
      'early childhood',
      'early childhood development',
      'partial care',
      'daycare',
      'day care',
      'crèche',
      'creche',
      'ecd',
      'ecd centre',
      'ecd center',
      'early childhood development',
      'early childhood',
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
      'medical consulting rooms',
      'medical consulting room',
      'consulting rooms',
      'consulting room',
      'doctor rooms',
      'doctors rooms',
      'medical practice',
      'gp practice',
      'dental practice',
      'dentist',
      'physiotherapy',
      'practitioner rooms',
    ],
    statutoryUseName: 'Medical consulting rooms',
  },
  {
    keywords: [
      'clinic',
      'primary clinic',
      'health clinic',
      'community clinic',
      'day clinic',
      'medical clinic',
      'primary health care',
      'primary healthcare',
      'health centre',
      'health center',
    ],
    statutoryUseName: 'Clinic',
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
      'holiday let',
      'holiday letting',
      'self-catering',
      'self catering',
      'airbnb',
      'short-term rental',
      'short term rental',
      'str',
    ],
    statutoryUseName: 'Guest house',
  },
  {
    keywords: [
      'bed and breakfast',
      'b&b',
      'bnb',
      'airbnb',
      'short-term rental',
      'short term rental',
    ],
    statutoryUseName: 'Bed and breakfast establishment',
  },
  {
    keywords: [
      'hotel',
      'aparthotel',
      'serviced apartment',
      'serviced apartments',
      'transient accommodation',
    ],
    statutoryUseName: 'Hotel',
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
  {
    keywords: [
      'liquor shop',
      'liquor store',
      'bottle store',
      'liquor outlet',
      'off-consumption',
      'off consumption',
      'wine shop',
      'alcohol retail',
      'off-sales',
      'off sales',
    ],
    statutoryUseName: 'Business premises',
    aliasNote:
      'DMS 2015 does not define a standalone "Liquor shop" land use; off-consumption bottle stores map to canonical DMS "Business premises" (DMS Item 1 includes sale of alcoholic beverages).',
  },
  {
    keywords: [
      'place of entertainment',
      'bar',
      'pub',
      'nightclub',
      'night club',
      'cocktail bar',
      'lounge',
      'live music venue',
      'entertainment venue',
    ],
    statutoryUseName: 'Place of entertainment',
  },
  {
    keywords: [
      'tavern',
      'shebeen',
      'neighbourhood tavern',
      'neighborhood tavern',
      'house tavern',
      'sports bar',
    ],
    statutoryUseName: 'Place of entertainment',
    aliasNote:
      'DMS 2015 does not define a standalone "Tavern" land use; tavern and shebeen intents map to canonical DMS "Place of entertainment" (and require valid base zoning plus a WCLA licence).',
  },
  {
    keywords: [
      'sale of alcoholic beverages',
      'alcohol',
      'alcoholic beverages',
      'liquor',
      'liquor licence',
      'liquor license',
      'on-consumption',
      'on consumption',
      'restaurant alcohol',
      'restaurant alcohol service',
      'alcohol service',
      'wine bar',
      'wine tasting',
      'taproom',
      'tasting room',
      'microbrewery',
      'micro-brewery',
    ],
    statutoryUseName: 'Sale of alcoholic beverages',
  },
  {
    keywords: [
      '5g mast',
      '5g tower',
      'freestanding mast',
      'freestanding base telecommunication station',
      'telecom mast',
      'telecom tower',
      'cell tower',
      'cellular mast',
      'base telecommunication station',
      'dms item 130',
      'tmip',
    ],
    statutoryUseName: 'Freestanding base telecommunication station',
  },
  {
    keywords: [
      'rooftop mast',
      'rooftop 5g',
      'rooftop antenna',
      'rooftop telecom',
      'rooftop cellular',
      'rooftop base telecommunication station',
    ],
    statutoryUseName: 'Rooftop base telecommunication station',
  },
  {
    keywords: [
      'ev charging',
      'ev charger',
      'ev charging station',
      'ev fast-charging hub',
      'ev fast charging',
      'ev hub',
      'electric vehicle charging',
      'charge point',
      'charging station',
    ],
    statutoryUseName: 'EV charging station',
  },
  {
    keywords: [
      'bess',
      'grid-scale bess',
      'grid scale bess',
      'front-of-meter bess',
      'battery storage',
      'battery energy storage',
      'grid-scale battery energy storage system',
      'utility battery',
      'energy storage facility',
    ],
    statutoryUseName: 'Grid-scale battery energy storage system',
  },
];

/**
 * Canonical CoCT DMS 2015 Item 130 & Telecommunication Mast Infrastructure
 * Policy (TMIP) statutory screening criteria for freestanding and rooftop
 * base telecommunication stations.
 */
export const DMS_ITEM_130_CRITERIA = Object.freeze({
  bylawReference: 'CoCT DMS 2015 Item 130 (Telecommunication Infrastructure)',
  policyReference: 'CoCT Telecommunication Mast Infrastructure Policy (TMIP)',
  freestandingMaxHeightM: 25,
  freestandingMinCommonSetbackM: 5,
  rooftopMaxProjectionAboveRoofM: 1.5,
  tmipSchoolBufferM: 50,
  tmipHealthBufferM: 50,
  tmipHeritageBufferM: 100,
  requiresColocationAssessment: true,
  requiresIcnirpCompliance: true,
});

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

  // 2a. Exact keyword alias match from INTENT_MAPPINGS
  const exactMapping = INTENT_MAPPINGS.find((m) => m.keywords.includes(queryLower));
  if (exactMapping) {
    return exactMapping.statutoryUseName;
  }

  // 2b. Partial / word-boundary keyword alias match from INTENT_MAPPINGS
  // Prefer the longest matching keyword (preserving declaration order on ties)
  // so specific multi-word intents (e.g. "restaurant alcohol service") outrank
  // shorter single-word prefixes (e.g. "restaurant").
  let bestMapping: (typeof INTENT_MAPPINGS)[number] | null = null;
  let bestKeywordLength = -1;
  for (const m of INTENT_MAPPINGS) {
    for (const kw of m.keywords) {
      let matched = false;
      if (kw.length <= 3) {
        const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const boundaryRe = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`);
        matched = boundaryRe.test(queryLower);
      } else {
        matched = queryLower.includes(kw) || (queryLower.length >= 4 && kw.includes(queryLower));
      }
      if (matched && kw.length > bestKeywordLength) {
        bestKeywordLength = kw.length;
        bestMapping = m;
      }
    }
  }

  return bestMapping ? bestMapping.statutoryUseName : null;
}

export function resolveStatutoryUseAliasNote(query: string): string | null {
  if (!query || typeof query !== 'string') {
    return null;
  }
  const queryLower = query.trim().toLowerCase();
  if (!queryLower) {
    return null;
  }
  const exact = INTENT_MAPPINGS.find((m) => m.keywords.includes(queryLower));
  if (exact && 'aliasNote' in exact && typeof exact.aliasNote === 'string') {
    return exact.aliasNote;
  }
  let bestMapping: (typeof INTENT_MAPPINGS)[number] | null = null;
  let bestKeywordLength = -1;
  for (const m of INTENT_MAPPINGS) {
    for (const kw of m.keywords) {
      let matched = false;
      if (kw.length <= 3) {
        const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        matched = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(queryLower);
      } else {
        matched = queryLower.includes(kw) || (queryLower.length >= 4 && kw.includes(queryLower));
      }
      if (matched && kw.length > bestKeywordLength) {
        bestKeywordLength = kw.length;
        bestMapping = m;
      }
    }
  }
  if (bestMapping && 'aliasNote' in bestMapping && typeof bestMapping.aliasNote === 'string') {
    return bestMapping.aliasNote;
  }
  return null;
}

/**
 * Matches a user intent search string to statutory DMS 2015 rights for a given zone.
 */
export function matchLandUseIntent(
  intentQuery: string,
  zoneCode: string,
): LandUseIntentMatch | null {
  if (!intentQuery || typeof intentQuery !== 'string') {
    return null;
  }

  const statutoryName = resolveStatutoryUseName(intentQuery);
  if (!statutoryName) {
    return null;
  }

  const aliasNote = resolveStatutoryUseAliasNote(intentQuery);
  const appendAliasNote = (base: string): string => (aliasNote ? `${base} ${aliasNote}` : base);

  const rules = getDmsZoningRules(zoneCode);

  const primaryMatch = rules.primaryUses.find(
    (u) => u.useName.toLowerCase() === statutoryName.toLowerCase(),
  );
  if (primaryMatch) {
    return {
      query: intentQuery,
      statutoryUseName: statutoryName,
      regulatoryStatus: 'PRIMARY_RIGHT',
      conditions: primaryMatch.conditions || [],
      policyReference: primaryMatch.sectionReference || 'DMS 2015 Part 2',
      explanation: appendAliasNote(
        `Permitted as of right under ${rules.code} (${rules.name}) without municipal land use approval.`,
      ),
    };
  }

  const additionalMatch = rules.additionalUses.find(
    (u) => u.useName.toLowerCase() === statutoryName.toLowerCase(),
  );
  if (additionalMatch) {
    return {
      query: intentQuery,
      statutoryUseName: statutoryName,
      regulatoryStatus: 'ADDITIONAL_USE',
      conditions: additionalMatch.conditions || [],
      policyReference: additionalMatch.sectionReference || 'DMS 2015 Part 2',
      explanation: appendAliasNote(
        `Permitted as an additional statutory right under ${rules.code} subject to compliance conditions.`,
      ),
    };
  }

  const consentMatch = rules.consentUses.find(
    (u) => u.useName.toLowerCase() === statutoryName.toLowerCase(),
  );
  if (consentMatch) {
    return {
      query: intentQuery,
      statutoryUseName: statutoryName,
      regulatoryStatus: 'CONSENT_REQUIRED',
      applicationType: consentMatch.applicationType || 'Section 42(i) Consent Use',
      conditions: consentMatch.conditions || [],
      policyReference: consentMatch.sectionReference || 'CoCT MPBL §42(i)',
      explanation: appendAliasNote(
        `Requires formal municipal consent application under CoCT MPBL Section 42(i).`,
      ),
    };
  }

  return {
    query: intentQuery,
    statutoryUseName: statutoryName,
    regulatoryStatus: 'REZONING_REQUIRED',
    applicationType: 'Section 42(a) Rezoning Application',
    policyReference: 'CoCT MPBL §42(a)',
    explanation: appendAliasNote(
      `Prohibited as of right or consent under ${rules.code}. Requires formal rezoning application under CoCT MPBL §42(a).`,
    ),
  };
}

export const STR_HOSPITALITY_KEYWORDS: readonly string[] = [
  'airbnb',
  'short-term rental',
  'short term rental',
  'holiday let',
  'serviced apartment',
  'serviced apartments',
  'self-catering',
  'self catering',
  'bed and breakfast',
  'b&b',
  'bnb',
  'guest house',
  'guesthouse',
  'hotel',
  'boutique hotel',
  'transient accommodation',
];

export const HOSPITALITY_STATUTORY_USES: readonly string[] = [
  'Bed and breakfast establishment',
  'Guest house',
  'Hotel',
];

export const LIQUOR_STATUTORY_USES: readonly string[] = [
  'Business premises',
  'Place of entertainment',
  'Sale of alcoholic beverages',
];

/**
 * Checks whether a natural-language query targets short-term rental or transient
 * hospitality uses and resolves all matching DMS 2015 hospitality categories for the zone.
 */
export function isStrHospitalityQuery(query: string): boolean {
  if (!query || typeof query !== 'string') return false;
  const normalized = query.trim().toLowerCase();
  if (!normalized) return false;
  return STR_HOSPITALITY_KEYWORDS.some(
    (kw) => normalized.includes(kw) || kw.includes(normalized),
  );
}

/**
 * Resolves a short-term rental or hospitality search query across all three
 * CoCT DMS 2015 transient lodging categories (Bed and breakfast establishment,
 * Guest house, and Hotel) for the given base zone.
 */
export function matchHospitalityIntents(
  intentQuery: string,
  zoneCode: string,
): LandUseIntentMatch[] {
  if (!isStrHospitalityQuery(intentQuery)) {
    return [];
  }
  const matches: LandUseIntentMatch[] = [];
  for (const useName of HOSPITALITY_STATUTORY_USES) {
    const match = matchLandUseIntent(useName, zoneCode);
    if (match) {
      matches.push({
        ...match,
        query: intentQuery,
      });
    }
  }
  return matches;
}

export const SOCIAL_FACILITY_KEYWORDS: readonly string[] = [
  'ecd',
  'ecd centre',
  'ecd center',
  'early childhood development',
  'early childhood',
  'partial care',
  'creche',
  'crèche',
  'daycare',
  'day care',
  'preschool',
  'pre-school',
  'home child care',
  'clinic',
  'primary clinic',
  'health clinic',
  'community clinic',
  'day clinic',
  'medical clinic',
  'medical consulting rooms',
  'medical consulting room',
  'consulting rooms',
  'consulting room',
  'doctor rooms',
  'medical practice',
];

export const SOCIAL_FACILITY_STATUTORY_USES: readonly string[] = [
  'Home child care',
  'Place of instruction',
  'Clinic',
  'Medical consulting rooms',
];

/**
 * Checks whether a natural-language query targets ECD / child care or primary
 * clinic / medical consulting rooms social-infrastructure uses.
 */
export function isSocialFacilityQuery(query: string): boolean {
  if (!query || typeof query !== 'string') return false;
  const normalized = query.trim().toLowerCase();
  if (!normalized) return false;
  return SOCIAL_FACILITY_KEYWORDS.some((kw) => {
    if (kw.length <= 3) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(normalized);
    }
    return normalized.includes(kw) || (normalized.length >= 4 && kw.includes(normalized));
  });
}

/**
 * Resolves a social-facility search query across DMS 2015 ECD and primary clinic
 * statutory use categories for the given base zone.
 */
export function matchSocialFacilityIntents(
  intentQuery: string,
  zoneCode: string,
): LandUseIntentMatch[] {
  if (!isSocialFacilityQuery(intentQuery)) {
    return [];
  }
  const matches: LandUseIntentMatch[] = [];
  for (const useName of SOCIAL_FACILITY_STATUTORY_USES) {
    const match = matchLandUseIntent(useName, zoneCode);
    if (match) {
      matches.push({
        ...match,
        query: intentQuery,
      });
    }
  }
  return matches;
}

export const LIQUOR_LAND_USE_KEYWORDS: readonly string[] = [
  'liquor',
  'liquor shop',
  'liquor store',
  'liquor licence',
  'liquor license',
  'bottle store',
  'alcohol',
  'alcoholic beverages',
  'sale of alcoholic beverages',
  'on-consumption',
  'on consumption',
  'off-consumption',
  'off consumption',
  'place of entertainment',
  'nightclub',
  'night club',
  'tavern',
  'shebeen',
  'pub',
  'cocktail bar',
  'wine shop',
  'wine tasting',
  'taproom',
  'microbrewery',
  'micro-brewery',
];

/**
 * Checks whether a natural-language query targets alcohol or liquor land uses.
 */
export function isLiquorLandUseQuery(query: string): boolean {
  if (!query || typeof query !== 'string') return false;
  const normalized = query.trim().toLowerCase();
  if (!normalized) return false;
  return LIQUOR_LAND_USE_KEYWORDS.some((kw) => {
    if (kw.length <= 3) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(normalized);
    }
    return normalized.includes(kw) || (normalized.length >= 4 && kw.includes(normalized));
  });
}

/**
 * Resolves a liquor or alcohol search query across all four CoCT DMS 2015
 * alcohol land-use categories for the given base zone.
 */
export function matchLiquorIntents(
  intentQuery: string,
  zoneCode: string,
): LandUseIntentMatch[] {
  if (!isLiquorLandUseQuery(intentQuery)) {
    return [];
  }
  const matches: LandUseIntentMatch[] = [];
  for (const useName of LIQUOR_STATUTORY_USES) {
    const match = matchLandUseIntent(useName, zoneCode);
    if (match) {
      matches.push({
        ...match,
        query: intentQuery,
      });
    }
  }
  return matches;
}
