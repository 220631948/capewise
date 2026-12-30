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
  type ParkingZone,
  type ProposedLandUseClass,
  type DmsParkingBasis,
  type DmsParkingRules,
  type DmsZoneRules,
} from './DmsScheduleRepository';

export {
  DMS_SCHEDULE_VERSION,
  type DmsZoneCategory,
  type DmsScaleMetric,
  type DmsScaleCondition,
  type DmsUseEntry,
  type ParkingZone,
  type ProposedLandUseClass,
  type DmsParkingBasis,
  type DmsParkingRules,
  type DmsZoneRules,
};

export interface DmsItem137ParkingInput {
  landUseClass: ProposedLandUseClass;
  parkingZone?: ParkingZone;
  siteAreaSqm?: number;
  glaSqm?: number;
  units?: number;
  zoneCode?: string;
}

export interface DmsItem137ParkingResult {
  landUseClass: ProposedLandUseClass;
  parkingZone: ParkingZone;
  standardBayRequirement: number;
  effectiveBayRequirement: number;
  reliefFactor: number;
  ratioFormula: string;
  policyReference: string;
  citation: string;
}

export const DMS_ITEM_137_CITATION = 'CoCT MPBL Schedule 3 (DMS) Chapter 15, Item 137';

export const SUPPORTED_LAND_USE_CLASSES: readonly ProposedLandUseClass[] = [
  'dwelling_house',
  'second_dwelling',
  'flats',
  'office',
  'retail',
  'restaurant',
  'industry',
] as const;

export const GLA_BASED_LAND_USE_CLASSES: readonly ProposedLandUseClass[] = [
  'office',
  'retail',
  'restaurant',
  'industry',
] as const;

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

export interface DmsSr1EnvelopeBand {
  minArea: number;
  maxArea: number;
  maxFloorSpaceSqm: number | ((area: number) => number);
  coveragePct: number;
  maxHeightM: number;
  streetSetbackM: number;
  commonSetbackM: number;
}

export interface DmsResolvedEnvelope {
  permissibleGfaSqm: number;
  floorFactor: number;
  coveragePct: number;
  coverageRatio: number;
  maxCoverageSqm: number;
  maxHeightMeters: number;
  streetSetbackM: number;
  commonSetbackM: number;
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
      streetSetbackM: band.streetSetbackM,
      commonSetbackM: band.commonSetbackM,
    }),
  ),
);

const NORMALIZE_ZONING_CACHE_LIMIT = 500;
const normalizeZoningCache = new Map<string, string>();
const STANDARD_CODE_PATTERN = /\b(SR[12]|GR[1-6]|GB[1-7]|MU[1-3]|GI[12]|LB[12]|OS[1-3]|CO[12])\b/;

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
      if (clean.includes('BUSINESS') || clean.includes('COMMERCIAL') || clean.includes('RETAIL')) {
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
    streetSetbackM: resolved.streetSetbackM,
    commonSetbackM: resolved.commonSetbackM,
  };
}

/**
 * Resolves the full statutory development envelope for any DMS 2015 zoning code
 * and parcel area via `DmsScheduleRepository`.
 */
export function resolveZoneEnvelope(zoningCode: string, areaSqm: number): DmsResolvedEnvelope {
  const normZone = normalizeDmsZoningCode(zoningCode, { defaultToSr1: true });
  const safeArea = Number.isFinite(areaSqm) && areaSqm > 0 ? areaSqm : 0;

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
      streetSetbackM: resolved.streetSetbackM,
      commonSetbackM: resolved.commonSetbackM,
    };
  }

  const floorFactor = 1.0;
  const coveragePct = 50;
  const coverageRatio = coveragePct / 100;
  return {
    permissibleGfaSqm: Math.round(safeArea * floorFactor * 100) / 100,
    floorFactor,
    coveragePct,
    coverageRatio,
    maxCoverageSqm: Math.round(safeArea * coverageRatio * 100) / 100,
    maxHeightMeters: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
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
  const matchedMapping = INTENT_MAPPINGS.find((m) =>
    m.keywords.some((kw) => {
      if (kw.length <= 3) {
        const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const boundaryRe = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`);
        return boundaryRe.test(queryLower);
      }
      return queryLower.includes(kw) || (queryLower.length >= 4 && kw.includes(queryLower));
    }),
  );

  return matchedMapping ? matchedMapping.statutoryUseName : null;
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

  const rules = getDmsZoningRules(zoneCode);

  const primaryMatch = rules.primaryUses.find(
    (u) => u.useName.toLowerCase() === statutoryName.toLowerCase(),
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
      explanation: `Permitted as an additional statutory right under ${rules.code} subject to compliance conditions.`,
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
      policyReference: consentMatch.sectionReference || 'CoCT MPBL §42(i)',
      explanation: `Requires formal municipal consent application under CoCT MPBL Section 42(i).`,
    };
  }

  return {
    query: intentQuery,
    statutoryUseName: statutoryName,
    regulatoryStatus: 'REZONING_REQUIRED',
    applicationType: 'Section 42(a) Rezoning Application',
    policyReference: 'CoCT MPBL §42(a)',
    explanation: `Prohibited as of right or consent under ${rules.code}. Requires formal rezoning application under CoCT MPBL §42(a).`,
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

/**
 * Single source of truth for CoCT MPBL Schedule 3 (DMS) Chapter 15, Item 137
 * (Table 13) off-street parking bay calculations across all 7 land use classes
 * and 3 parking regimes (STANDARD, PT1, PT2).
 */
export function calculateDmsItem137Parking(
  input: DmsItem137ParkingInput
): DmsItem137ParkingResult {
  const { landUseClass, siteAreaSqm, glaSqm, units, zoneCode } = input;
  const parkingZone: ParkingZone = input.parkingZone ?? 'STANDARD';
  const normalizedZone = zoneCode ? zoneCode.trim().toUpperCase() : undefined;

  let standardBayRequirement: number;
  let effectiveBayRequirement: number;
  let reliefFactor: number;
  let ratioFormula: string;
  let citation: string;

  switch (landUseClass) {
    case 'dwelling_house': {
      const unitCount = Math.max(1, Number.isFinite(units) && (units ?? 0) > 0 ? Math.floor(units as number) : 1);
      const isSr2 = normalizedZone === 'SR2';
      const isSmallErf = siteAreaSqm !== undefined && Number.isFinite(siteAreaSqm) && siteAreaSqm <= 350;
      const baysPerUnit = isSr2 || isSmallErf ? 1 : 2;
      standardBayRequirement = unitCount * baysPerUnit;

      if (parkingZone === 'PT2') {
        effectiveBayRequirement = 0;
        reliefFactor = 0.0;
        ratioFormula = '0 bays / dwelling unit (PT2 exempt)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (dwelling_house): PT2 zone exempts off-street parking (0 bays required vs ${standardBayRequirement} standard).`;
      } else if (parkingZone === 'PT1') {
        effectiveBayRequirement = Math.max(unitCount, Math.ceil(standardBayRequirement * 0.5));
        reliefFactor = standardBayRequirement > 0 ? Math.round((effectiveBayRequirement / standardBayRequirement) * 100) / 100 : 1.0;
        ratioFormula = '1 bay / dwelling unit (PT1)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (dwelling_house): PT1 zone requires 1 bay/dwelling (${effectiveBayRequirement} bay(s) vs ${standardBayRequirement} standard).`;
      } else {
        effectiveBayRequirement = standardBayRequirement;
        reliefFactor = 1.0;
        ratioFormula = isSr2
          ? '1 bay / dwelling unit (SR2 incremental, Standard)'
          : isSmallErf
            ? '1 bay / dwelling unit (erf <= 350 m², Standard)'
            : '2 bays / dwelling unit (erf > 350 m², Standard)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (dwelling_house): ${ratioFormula} requires ${standardBayRequirement} bay(s).`;
      }
      break;
    }

    case 'second_dwelling': {
      const unitCount = Math.max(1, Number.isFinite(units) && (units ?? 0) > 0 ? Math.floor(units as number) : 1);
      standardBayRequirement = unitCount;
      if (parkingZone === 'PT2') {
        effectiveBayRequirement = 0;
        reliefFactor = 0.0;
        ratioFormula = '0 bays / second dwelling (PT2 exempt)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (second_dwelling): PT2 zone exempts off-street parking (0 bays required vs ${standardBayRequirement} standard).`;
      } else if (parkingZone === 'PT1') {
        effectiveBayRequirement = unitCount;
        reliefFactor = 1.0;
        ratioFormula = '1 bay / second dwelling (PT1)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (second_dwelling): PT1 zone requires ${effectiveBayRequirement} bay(s).`;
      } else {
        effectiveBayRequirement = standardBayRequirement;
        reliefFactor = 1.0;
        ratioFormula = '1 bay / second dwelling (Standard)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (second_dwelling): Standard parking ratio requires ${standardBayRequirement} bay(s).`;
      }
      break;
    }

    case 'flats': {
      const derivedUnits =
        Number.isFinite(units) && (units ?? 0) > 0
          ? Math.floor(units as number)
          : Math.max(1, Math.floor((glaSqm ?? 0) / 80));
      standardBayRequirement = Math.ceil(derivedUnits * 2.0);
      if (parkingZone === 'PT2') {
        effectiveBayRequirement = 0;
        reliefFactor = 0.0;
        ratioFormula = '0 bays / unit (PT2 exempt)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (flats): PT2 zone exempts off-street parking (0 bays required for ${derivedUnits} unit(s) vs ${standardBayRequirement} standard).`;
      } else if (parkingZone === 'PT1') {
        effectiveBayRequirement = Math.ceil(derivedUnits * 1.25);
        reliefFactor = standardBayRequirement > 0 ? Math.round((effectiveBayRequirement / standardBayRequirement) * 100) / 100 : 0.63;
        ratioFormula = '1.25 bays / unit (1.0 resident + 0.25 visitor, PT1)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (flats): PT1 zone reduces quota to 1.25 bays/unit (${effectiveBayRequirement} bays for ${derivedUnits} unit(s) vs ${standardBayRequirement} standard).`;
      } else {
        effectiveBayRequirement = standardBayRequirement;
        reliefFactor = 1.0;
        ratioFormula = '2.0 bays / unit (1.75 resident + 0.25 visitor, Standard)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (flats): Standard parking ratio requires 2.0 bays/unit (1.75 + 0.25 visitor; ${standardBayRequirement} bays for ${derivedUnits} unit(s)).`;
      }
      break;
    }

    case 'office': {
      const area = Math.max(0, Number(glaSqm) || 0);
      standardBayRequirement = Math.ceil((area / 100) * 4);
      if (parkingZone === 'PT2') {
        effectiveBayRequirement = 0;
        reliefFactor = 0.0;
        ratioFormula = '0 bays / 100 m² GLA (PT2 exempt)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (office): PT2 zone exempts off-street parking (0 bays required vs ${standardBayRequirement} standard).`;
      } else if (parkingZone === 'PT1') {
        effectiveBayRequirement = Math.ceil((area / 100) * 2);
        reliefFactor = 0.5;
        ratioFormula = '2 bays / 100 m² GLA (PT1)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (office): PT1 zone reduces quota to 2 bays/100m² GLA (${effectiveBayRequirement} bays vs ${standardBayRequirement} standard).`;
      } else {
        effectiveBayRequirement = standardBayRequirement;
        reliefFactor = 1.0;
        ratioFormula = '4 bays / 100 m² GLA (Standard)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (office): Standard parking ratio requires 4 bays/100m² GLA (${standardBayRequirement} bays).`;
      }
      break;
    }

    case 'retail': {
      const area = Math.max(0, Number(glaSqm) || 0);
      standardBayRequirement = Math.ceil((area / 100) * 4);
      if (parkingZone === 'PT2') {
        effectiveBayRequirement = 0;
        reliefFactor = 0.0;
        ratioFormula = '0 bays / 100 m² GLA (PT2 exempt)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (retail): PT2 zone exempts off-street parking (0 bays required vs ${standardBayRequirement} standard).`;
      } else if (parkingZone === 'PT1') {
        effectiveBayRequirement = Math.ceil((area / 100) * 2);
        reliefFactor = 0.5;
        ratioFormula = '2 bays / 100 m² GLA (PT1)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (retail): PT1 zone reduces quota to 2 bays/100m² GLA (${effectiveBayRequirement} bays vs ${standardBayRequirement} standard).`;
      } else {
        effectiveBayRequirement = standardBayRequirement;
        reliefFactor = 1.0;
        ratioFormula = '4 bays / 100 m² GLA (Standard)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (retail): Standard parking ratio requires 4 bays/100m² GLA (${standardBayRequirement} bays).`;
      }
      break;
    }

    case 'restaurant': {
      const area = Math.max(0, Number(glaSqm) || 0);
      standardBayRequirement = Math.ceil((area / 25) * 2);
      if (parkingZone === 'PT2') {
        effectiveBayRequirement = 0;
        reliefFactor = 0.0;
        ratioFormula = '0 bays / 25 m² GLA (PT2 exempt)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (restaurant): PT2 zone exempts off-street parking (0 bays required vs ${standardBayRequirement} standard).`;
      } else if (parkingZone === 'PT1') {
        effectiveBayRequirement = Math.ceil(area / 25);
        reliefFactor = 0.5;
        ratioFormula = '1 bay / 25 m² GLA (4 bays / 100 m² GLA, PT1)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (restaurant): PT1 zone reduces quota to 1 bay/25m² GLA (${effectiveBayRequirement} bays vs ${standardBayRequirement} standard).`;
      } else {
        effectiveBayRequirement = standardBayRequirement;
        reliefFactor = 1.0;
        ratioFormula = '2 bays / 25 m² GLA (8 bays / 100 m² GLA, Standard)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (restaurant): Standard parking ratio requires 2 bays/25m² GLA (8 bays/100m²; ${standardBayRequirement} bays).`;
      }
      break;
    }

    case 'industry': {
      const area = Math.max(0, Number(glaSqm) || 0);
      standardBayRequirement = Math.ceil((area / 100) * 2);
      if (parkingZone === 'PT2') {
        effectiveBayRequirement = 0;
        reliefFactor = 0.0;
        ratioFormula = '0 bays / 100 m² GLA (PT2 exempt)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (industry): PT2 zone exempts off-street parking (0 bays required vs ${standardBayRequirement} standard).`;
      } else if (parkingZone === 'PT1') {
        effectiveBayRequirement = Math.ceil((area / 100) * 1);
        reliefFactor = 0.5;
        ratioFormula = '1 bay / 100 m² GLA (PT1)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (industry): PT1 zone reduces quota to 1 bay/100m² GLA (${effectiveBayRequirement} bays vs ${standardBayRequirement} standard).`;
      } else {
        effectiveBayRequirement = standardBayRequirement;
        reliefFactor = 1.0;
        ratioFormula = '2 bays / 100 m² GLA (Standard)';
        citation = `${DMS_ITEM_137_CITATION} / DMS Table 13 (industry): Standard parking ratio requires 2 bays/100m² GLA (${standardBayRequirement} bays).`;
      }
      break;
    }

    default: {
      throw new Error(`Unsupported land use class for DMS Item 137 parking calculation: ${String(landUseClass)}`);
    }
  }

  return {
    landUseClass,
    parkingZone,
    standardBayRequirement,
    effectiveBayRequirement,
    reliefFactor,
    ratioFormula,
    policyReference: DMS_ITEM_137_CITATION,
    citation,
  };
}
