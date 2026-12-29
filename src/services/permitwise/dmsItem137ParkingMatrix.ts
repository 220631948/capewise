/**
 * ============================================================
 * FILE: src/services/permitwise/dmsItem137ParkingMatrix.ts
 * PURPOSE:
 *   Canonical City of Cape Town Development Management Scheme (DMS)
 *   Chapter 15, Item 137 (Table 13) off-street parking rules matrix
 *   and pure deterministic bay requirement calculator.
 *
 * RESPONSIBILITIES:
 *   - Define Standard, PT1, and PT2 parking ratios across DMS Table 13 land uses
 *   - Compute required standard bays, PT relief factors, and effective off-street bays
 *   - Resolve default DMS Table 13 land use classes from CoCT base zoning codes
 *   - Provide canonical CoCT MPBL Schedule 3 (DMS) Chapter 15, Item 137 citations
 *   - Execute with zero external runtime dependencies
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for off-street parking math shared by
 *   DepartureDeltaService, OpportunityScoringService, PlanningScreeningService,
 *   dms2015RulesMatrix, statutoryVersions, and DepartureDeltaSimulator.
 *
 * KEY ELEMENTS:
 *   - DMS_ITEM_137_PARKING_CITATION
 *   - DMS_ITEM_137_PARKING_MATRIX
 *   - calculateDmsItem137Parking()
 *   - inferDefaultLandUseClassForZone()
 *   - ParkingZone, ProposedLandUseClass, DmsItem137ParkingRule
 *
 * DEPENDENCIES:
 *   - Pure TypeScript, zero external packages
 *
 * DATA FLOW:
 *   Input: Land use class, PT parking zone, site area (m²), GLA (m²), and/or units
 *   Output: Deterministic bay requirements, relief factor, and Item 137 citation
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to unify DMS Chapter 15 Item 137 parking calculations
 *     and citations across PermitWise and PlanningScreeningService.
 *
 * AI AGENT NOTES:
 *   - Keep this module pure TypeScript with zero external runtime dependencies.
 *   - Always cite "CoCT MPBL Schedule 3 (DMS) Chapter 15, Item 137" for parking rules.
 * ============================================================
 */

export const DMS_ITEM_137_PARKING_CITATION =
  'CoCT MPBL Schedule 3 (DMS) Chapter 15, Item 137';

export type ParkingZone = 'STANDARD' | 'PT1' | 'PT2';

export type ProposedLandUseClass =
  | 'dwelling_house'
  | 'second_dwelling'
  | 'flats'
  | 'office'
  | 'retail'
  | 'restaurant'
  | 'industry';

export type ParkingRuleBasis =
  | 'per_erf_threshold'
  | 'per_unit'
  | 'per_100sqm_gla'
  | 'per_25sqm_gla';

export interface DmsItem137ParkingRule {
  landUse: ProposedLandUseClass;
  basis: ParkingRuleBasis;
  standardRatio: number;
  pt1Ratio: number;
  pt2Ratio: number;
  /** Optional erf-size threshold in m² (e.g. 350 m² for dwelling_house). */
  smallErfThresholdSqm?: number;
  /** Standard bay count when siteAreaSqm <= smallErfThresholdSqm. */
  smallErfStandardBays?: number;
  basisLabel: string;
}

export interface DmsItem137ParkingInput {
  landUse: ProposedLandUseClass;
  parkingZone?: ParkingZone;
  siteAreaSqm?: number;
  glaSqm?: number;
  units?: number;
}

export interface DmsItem137ParkingCalculation {
  landUse: ProposedLandUseClass;
  parkingZone: ParkingZone;
  standardBayRequirement: number;
  reliefFactor: number;
  effectiveBayRequirement: number;
  citation: string;
  policyItem: string;
  basisDescription: string;
}

export const VALID_PARKING_ZONES: readonly ParkingZone[] = [
  'STANDARD',
  'PT1',
  'PT2',
] as const;

export const VALID_PROPOSED_LAND_USE_CLASSES: readonly ProposedLandUseClass[] = [
  'dwelling_house',
  'second_dwelling',
  'flats',
  'office',
  'retail',
  'restaurant',
  'industry',
] as const;

export function isValidParkingZone(value: unknown): value is ParkingZone {
  return (
    typeof value === 'string' &&
    (VALID_PARKING_ZONES as readonly string[]).includes(value)
  );
}

export function isValidProposedLandUseClass(
  value: unknown
): value is ProposedLandUseClass {
  return (
    typeof value === 'string' &&
    (VALID_PROPOSED_LAND_USE_CLASSES as readonly string[]).includes(value)
  );
}

/**
 * CoCT DMS Chapter 15, Item 137 (Table 13) minimum off-street parking ratios.
 */
export const DMS_ITEM_137_PARKING_MATRIX: Record<
  ProposedLandUseClass,
  DmsItem137ParkingRule
> = {
  dwelling_house: {
    landUse: 'dwelling_house',
    basis: 'per_erf_threshold',
    standardRatio: 2.0,
    pt1Ratio: 1.0,
    pt2Ratio: 0.0,
    smallErfThresholdSqm: 350,
    smallErfStandardBays: 1,
    basisLabel: 'per erf (1 bay <= 350m², 2 bays > 350m²)',
  },
  second_dwelling: {
    landUse: 'second_dwelling',
    basis: 'per_unit',
    standardRatio: 1.0,
    pt1Ratio: 1.0,
    pt2Ratio: 0.0,
    basisLabel: 'per dwelling unit',
  },
  flats: {
    landUse: 'flats',
    basis: 'per_unit',
    standardRatio: 2.0,
    pt1Ratio: 1.25,
    pt2Ratio: 0.0,
    basisLabel: 'bays per unit (incl. 0.25 visitor)',
  },
  office: {
    landUse: 'office',
    basis: 'per_100sqm_gla',
    standardRatio: 4.0,
    pt1Ratio: 2.0,
    pt2Ratio: 0.0,
    basisLabel: 'bays per 100m² GLA',
  },
  retail: {
    landUse: 'retail',
    basis: 'per_100sqm_gla',
    standardRatio: 4.0,
    pt1Ratio: 2.0,
    pt2Ratio: 0.0,
    basisLabel: 'bays per 100m² GLA',
  },
  restaurant: {
    landUse: 'restaurant',
    basis: 'per_25sqm_gla',
    standardRatio: 2.0,
    pt1Ratio: 1.0,
    pt2Ratio: 0.0,
    basisLabel: 'bays per 25m² GLA',
  },
  industry: {
    landUse: 'industry',
    basis: 'per_100sqm_gla',
    standardRatio: 2.0,
    pt1Ratio: 1.0,
    pt2Ratio: 0.0,
    basisLabel: 'bays per 100m² GLA',
  },
};

/**
 * Infers the default DMS Item 137 land use class from a CoCT base zoning code
 * when a caller does not specify `proposedLandUseClass`.
 */
export function inferDefaultLandUseClassForZone(
  zoneCode: string
): ProposedLandUseClass {
  const clean = typeof zoneCode === 'string' ? zoneCode.trim().toUpperCase() : '';
  if (clean.startsWith('SR')) return 'dwelling_house';
  if (clean.startsWith('GR')) return 'flats';
  if (clean.startsWith('GB') || clean.startsWith('MU')) return 'office';
  if (clean.startsWith('GI')) return 'industry';
  return 'dwelling_house';
}

/**
 * Computes off-street parking bay requirements under CoCT DMS Chapter 15, Item 137 (Table 13).
 */
export function calculateDmsItem137Parking(
  input: DmsItem137ParkingInput
): DmsItem137ParkingCalculation {
  const { landUse, parkingZone = 'STANDARD', siteAreaSqm, glaSqm, units } = input;
  const rule = DMS_ITEM_137_PARKING_MATRIX[landUse];

  if (!rule) {
    throw new Error(
      `Unsupported land use class for Table 13 parking calculation: ${String(landUse)}`
    );
  }

  const cleanGla =
    typeof glaSqm === 'number' && Number.isFinite(glaSqm) && glaSqm > 0
      ? glaSqm
      : 0;
  const cleanSiteArea =
    typeof siteAreaSqm === 'number' && Number.isFinite(siteAreaSqm) && siteAreaSqm > 0
      ? siteAreaSqm
      : undefined;
  const cleanUnits =
    typeof units === 'number' && Number.isFinite(units) && units > 0
      ? Math.max(1, Math.floor(units))
      : undefined;

  let standard: number;
  let effective: number;
  let reliefFactor: number;
  let detail: string;
  let basisDescription: string;

  switch (landUse) {
    case 'dwelling_house': {
      const isSmallErf =
        cleanSiteArea !== undefined &&
        rule.smallErfThresholdSqm !== undefined &&
        cleanSiteArea <= rule.smallErfThresholdSqm;
      standard = isSmallErf
        ? (rule.smallErfStandardBays ?? 1)
        : rule.standardRatio;
      basisDescription = isSmallErf
        ? `Erf <= ${rule.smallErfThresholdSqm}m² (1 bay Standard, 1 PT1, 0 PT2)`
        : `Erf > ${rule.smallErfThresholdSqm}m² (2 bays Standard, 1 PT1, 0 PT2)`;

      if (parkingZone === 'PT2') {
        effective = 0;
        reliefFactor = 0.0;
        detail = `PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
      } else if (parkingZone === 'PT1') {
        effective = rule.pt1Ratio;
        reliefFactor =
          standard > 0 ? Math.round((effective / standard) * 100) / 100 : 1.0;
        detail = `PT1 zone requires ${effective} bay (vs ${standard} standard).`;
      } else {
        effective = standard;
        reliefFactor = 1.0;
        const areaText =
          cleanSiteArea !== undefined ? ` for site area ${cleanSiteArea}m²` : '';
        detail = `Standard parking ratio requires ${standard} bay(s)${areaText}.`;
      }
      break;
    }

    case 'second_dwelling': {
      const unitCount = cleanUnits ?? 1;
      standard = Math.ceil(unitCount * rule.standardRatio);
      basisDescription = `${rule.standardRatio} bay Standard / ${rule.pt1Ratio} PT1 / 0 PT2 per unit`;

      if (parkingZone === 'PT2') {
        effective = 0;
        reliefFactor = 0.0;
        detail = `PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
      } else if (parkingZone === 'PT1') {
        effective = Math.ceil(unitCount * rule.pt1Ratio);
        reliefFactor = 1.0;
        detail = `PT1 zone requires ${effective} bay(s).`;
      } else {
        effective = standard;
        reliefFactor = 1.0;
        detail = `Standard parking ratio requires ${standard} bay(s).`;
      }
      break;
    }

    case 'flats': {
      const resolvedUnits =
        cleanUnits ?? Math.max(1, Math.floor(cleanGla / 80));
      standard = Math.ceil(resolvedUnits * rule.standardRatio);
      basisDescription = `${rule.standardRatio} bays/unit Standard, ${rule.pt1Ratio} bays/unit PT1, 0 PT2 (${resolvedUnits} units)`;

      if (parkingZone === 'PT2') {
        effective = 0;
        reliefFactor = 0.0;
        detail = `PT2 zone exempts off-street parking (0 bays required for ${resolvedUnits} units).`;
      } else if (parkingZone === 'PT1') {
        effective = Math.ceil(resolvedUnits * rule.pt1Ratio);
        reliefFactor =
          standard > 0 ? Math.round((effective / standard) * 100) / 100 : 0.0;
        detail = `PT1 zone reduces quota to 1.25 bays per unit (${effective} bays vs ${standard} standard for ${resolvedUnits} units).`;
      } else {
        effective = standard;
        reliefFactor = 1.0;
        detail = `Standard parking ratio requires 2.0 bays per unit (${standard} bays for ${resolvedUnits} units).`;
      }
      break;
    }

    case 'office':
    case 'retail':
    case 'industry': {
      standard = Math.ceil((cleanGla / 100) * rule.standardRatio);
      basisDescription = `${rule.standardRatio} bays/100m² GLA Standard, ${rule.pt1Ratio} bays/100m² PT1, 0 PT2`;

      if (parkingZone === 'PT2') {
        effective = 0;
        reliefFactor = 0.0;
        detail = `PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
      } else if (parkingZone === 'PT1') {
        effective = Math.ceil((cleanGla / 100) * rule.pt1Ratio);
        reliefFactor = 0.5;
        detail = `PT1 zone reduces quota to ${rule.pt1Ratio} bays/100m² GLA (${effective} bays vs ${standard} standard).`;
      } else {
        effective = standard;
        reliefFactor = 1.0;
        detail = `Standard parking ratio requires ${rule.standardRatio} bays/100m² GLA (${standard} bays).`;
      }
      break;
    }

    case 'restaurant': {
      standard = Math.ceil((cleanGla / 25) * rule.standardRatio);
      basisDescription = `${rule.standardRatio} bays/25m² GLA Standard, ${rule.pt1Ratio} bay/25m² PT1, 0 PT2`;

      if (parkingZone === 'PT2') {
        effective = 0;
        reliefFactor = 0.0;
        detail = `PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
      } else if (parkingZone === 'PT1') {
        effective = Math.ceil((cleanGla / 25) * rule.pt1Ratio);
        reliefFactor = 0.5;
        detail = `PT1 zone reduces quota to ${rule.pt1Ratio} bay/25m² GLA (${effective} bays vs ${standard} standard).`;
      } else {
        effective = standard;
        reliefFactor = 1.0;
        detail = `Standard parking ratio requires ${rule.standardRatio} bays/25m² GLA (${standard} bays).`;
      }
      break;
    }
  }

  return {
    landUse,
    parkingZone,
    standardBayRequirement: standard,
    reliefFactor,
    effectiveBayRequirement: effective,
    citation: `${DMS_ITEM_137_PARKING_CITATION} — DMS Table 13 (${landUse}): ${detail}`,
    policyItem: DMS_ITEM_137_PARKING_CITATION,
    basisDescription,
  };
}
