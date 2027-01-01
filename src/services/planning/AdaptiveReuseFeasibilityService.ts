/**
 * ============================================================
 * FILE: src/services/planning/AdaptiveReuseFeasibilityService.ts
 * PURPOSE:
 *   Pure domain service underwriting single-parcel office-to-residential
 *   adaptive reuse conversions in the City of Cape Town. Unifies DMS 2015
 *   conversion rights, floor-plate daylighting checks, PT1/PT2 off-street
 *   parking bay deltas, net Development Charges with surrendered office GLA
 *   credit, and SARS Section 13quat UDZ refurbishment vs. new-erection NPV.
 *
 * RESPONSIBILITIES:
 *   - Verify office-to-flats primary, additional, consent, or rezoning rights
 *     for GB1-GB7, MU1-MU3, and other zones via matchLandUseIntent (failing
 *     closed on unknown or missing zoning)
 *   - Classify core-to-perimeter floor-plate depth into daylighting feasibility
 *     tiers (<= 14 m optimal, 14-18 m lightwell intervention, > 18 m risk)
 *   - Compute surrendered office vs. required flats parking bay deltas across
 *     STANDARD, PT1, and PT2 zones using OpportunityScoringService and
 *     referencing COCT_ODP_LAYERS.parkingPt1
 *   - Compute net Development Charges with cross-use surrendered commercial
 *     GLA credit via DevelopmentChargesService.estimate
 *   - Validate EPSG:4326 [lng, lat] coordinates (rejecting [0, 0]) and run
 *     UDZ eligibility plus side-by-side refurbishment vs. new-erection NPV
 *     comparison via UdzTaxService
 *
 * ARCHITECTURE ROLE:
 *   Framework-free domain service consumed by AdaptiveReuseWorkbench in
 *   ParcelPlanningTab (RightDetailDrawer) and PlanningPage (/app/planning).
 *
 * KEY ELEMENTS:
 *   - AdaptiveReuseFeasibilityService.evaluateZoningConversionRights()
 *   - AdaptiveReuseFeasibilityService.evaluateFloorPlateDaylighting()
 *   - AdaptiveReuseFeasibilityService.evaluateParkingBayDelta()
 *   - AdaptiveReuseFeasibilityService.evaluateAdaptiveReuse()
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/dms2015Registry
 *   - @/services/permitwise/OpportunityScoringService
 *   - @/services/planning/DevelopmentChargesService
 *   - @/services/tax/UdzTaxService
 *   - @/registry/gisEndpoints
 *   - @/types/planning, @/types/tax
 *
 * DATA FLOW:
 *   Input:
 *     AdaptiveReuseEvaluationInput (zoning, coord, office GLA, proposed units,
 *     floor-plate depth, parking zone, conversion capex, UDZ purchase mode)
 *   Output:
 *     AdaptiveReuseFeasibilityReport with deterministic verdict and disclaimers
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for CapeWise Adaptive Reuse Workbench.
 *
 * AI AGENT NOTES:
 *   - Strictly fail closed on unknown zoning or missing/invalid coordinates.
 *   - All outputs carry non-authoritative statutory disclaimers for CoCT DMS
 *     2015, MPBL Item 139 Development Charges, and SARS Section 13quat.
 * ============================================================
 */

import {
  DMS_2015_RULES_MATRIX,
  STATUTORY_DISCLAIMER,
  matchLandUseIntent,
  normalizeDmsZoningCode,
  type LandUseIntentMatch,
  type RegulatoryStatus,
} from '@/services/permitwise/dms2015Registry';
import {
  OpportunityScoringService,
  type ParkingZone,
} from '@/services/permitwise/OpportunityScoringService';
import {
  COCT_DC_TARIFF_META,
  DevelopmentChargesService,
} from '@/services/planning/DevelopmentChargesService';
import { UdzTaxService } from '@/services/tax/UdzTaxService';
import { COCT_ODP_LAYERS } from '@/registry/gisEndpoints';
import type { DevelopmentChargesEstimate } from '@/types/planning';
import {
  assertValidWgs84Coord,
  type UdzEligibilityResult,
  type UdzPurchaseMode,
  type UdzRefurbishmentComparisonResult,
} from '@/types/tax';

export const CONVERSION_CORRIDOR_ZONES = [
  'GB1',
  'GB2',
  'GB3',
  'GB4',
  'GB5',
  'GB6',
  'GB7',
  'MU1',
  'MU2',
  'MU3',
] as const;

export type ConversionCorridorZone = (typeof CONVERSION_CORRIDOR_ZONES)[number];

export type AdaptiveReuseRegulatoryStatus = RegulatoryStatus | 'UNVERIFIED';

export interface ZoningConversionAssessment {
  rawZoning: string | null;
  normalizedZone: string | null;
  zoneName: string | null;
  isVerifiedZoning: boolean;
  isConversionCorridorZone: boolean;
  regulatoryStatus: AdaptiveReuseRegulatoryStatus;
  isAsOfRightConversion: boolean;
  flatsMatch: LandUseIntentMatch | null;
  officeMatch: LandUseIntentMatch | null;
  applicationType: string | null;
  policyReference: string;
  explanation: string;
  disclaimer: string;
}

export type FloorPlateDaylightingTier =
  | 'optimal'
  | 'lightwell_intervention'
  | 'deep_plate_risk'
  | 'unverified';

export type FloorPlateDepthSource = 'user_entered' | 'parcel_derived' | 'missing';

export interface FloorPlateDaylightingAssessment {
  depthMeters: number | null;
  source: FloorPlateDepthSource;
  isVerified: boolean;
  provenanceLabel: string;
  tier: FloorPlateDaylightingTier;
  label: string;
  summary: string;
}

export type ParkingDeltaStatus = 'surplus' | 'balanced' | 'shortfall' | 'exempt';

export interface ParkingZoneComparisonRow {
  parkingZone: ParkingZone;
  surrenderedOfficeBays: number;
  requiredFlatBays: number;
  netBayDelta: number;
  status: ParkingDeltaStatus;
  officeCitation: string;
  flatsCitation: string;
}

export interface ParkingBayDeltaAssessment {
  selectedZone: ParkingZone;
  surrenderedOfficeGlaM2: number;
  proposedResidentialUnits: number;
  surrenderedOfficeBays: number;
  requiredFlatBays: number;
  netBayDelta: number;
  status: ParkingDeltaStatus;
  summary: string;
  zoneComparisons: ParkingZoneComparisonRow[];
  parkingLayerSource: {
    url: string;
    layerId: number;
    label: string;
  };
}

export interface AdaptiveReuseUdzAssessment {
  coordinateStatus: 'VALID' | 'UNVERIFIED';
  coord: [number, number] | null;
  eligibility: UdzEligibilityResult | null;
  comparison: UdzRefurbishmentComparisonResult | null;
  unverifiedReason: string | null;
}

export type AdaptiveReuseVerdict = 'VIABLE' | 'CONDITIONAL' | 'CONSTRAINED' | 'UNVERIFIED';

export interface AdaptiveReuseEvaluationInput {
  zoning?: string | null;
  coord?: [number, number] | null;
  siteAreaSqm?: number | null;
  baselineOfficeGlaM2: number;
  proposedCommercialGlaM2?: number;
  baselineUnits?: number;
  proposedResidentialUnits: number;
  floorPlateDepthMeters?: number | null;
  floorPlateDepthSource?: FloorPlateDepthSource;
  parkingZone?: ParkingZone;
  enableConversionCredit?: boolean;
  ssruOrAffordableExemption?: boolean;
  refurbishmentCapexZar?: number;
  newErectionCapexZar?: number;
  udzPurchaseMode?: UdzPurchaseMode;
  marginalTaxRatePercent?: number;
  discountRatePercent?: number;
}

export interface AdaptiveReuseFeasibilityReport {
  verdict: AdaptiveReuseVerdict;
  verdictLabel: string;
  verdictSummary: string;
  keyFlags: string[];
  zoning: ZoningConversionAssessment;
  floorPlate: FloorPlateDaylightingAssessment;
  parking: ParkingBayDeltaAssessment;
  developmentCharges: DevelopmentChargesEstimate;
  udz: AdaptiveReuseUdzAssessment;
  disclaimers: {
    dms2015: string;
    developmentCharges: string;
    udzTax: string;
  };
}

export const ADAPTIVE_REUSE_DISCLAIMERS = Object.freeze({
  dms2015:
    'Advisory screening only under CoCT DMS 2015. Verify lawful zoning, overlay zones, title-deed restrictions, and departure requirements with an official City of Cape Town zoning certificate.',
  developmentCharges: COCT_DC_TARIFF_META.disclaimer,
  udzTax:
    'Advisory tax simulation under SARS Section 13quat. Final claims require a municipal UDZ location certificate, exclusion of land cost, and verification by a registered tax practitioner.',
});

const FLOOR_PLATE_OPTIMAL_MAX_M = 14;
const FLOOR_PLATE_INTERVENTION_MAX_M = 18;
const DMS_FLATS_UNIT_AREA_SQM = 80;

function sanitizeNonNegativeNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return num;
}

function isConversionCorridorCode(code: string): code is ConversionCorridorZone {
  return (CONVERSION_CORRIDOR_ZONES as readonly string[]).includes(code);
}

export class AdaptiveReuseFeasibilityService {
  /**
   * Verifies office-to-flats statutory conversion status via DMS 2015 matchLandUseIntent.
   * Fails closed when zoning is missing or not present in the canonical DMS 2015 schedule.
   */
  public static evaluateZoningConversionRights(
    zoningRaw: string | null | undefined,
  ): ZoningConversionAssessment {
    const trimmed = typeof zoningRaw === 'string' ? zoningRaw.trim() : '';
    const normalized = normalizeDmsZoningCode(trimmed, { defaultToSr1: false });
    const hasCanonicalZone =
      normalized !== 'UNKNOWN' &&
      Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, normalized);

    if (!trimmed || !hasCanonicalZone) {
      return {
        rawZoning: trimmed || null,
        normalizedZone: null,
        zoneName: null,
        isVerifiedZoning: false,
        isConversionCorridorZone: false,
        regulatoryStatus: 'UNVERIFIED',
        isAsOfRightConversion: false,
        flatsMatch: null,
        officeMatch: null,
        applicationType: null,
        policyReference: 'CoCT DMS 2015 (Unverified Zoning)',
        explanation:
          'Parcel zoning is missing or unrecognized in the CoCT DMS 2015 schedule. Conversion rights cannot be assumed; obtain an official municipal zoning certificate.',
        disclaimer: STATUTORY_DISCLAIMER,
      };
    }

    const rules = DMS_2015_RULES_MATRIX[normalized];
    const flatsMatch = matchLandUseIntent('Flats', normalized);
    const officeMatch = matchLandUseIntent('Business premises', normalized);
    const isCorridorZone = isConversionCorridorCode(normalized);

    if (!flatsMatch) {
      return {
        rawZoning: trimmed,
        normalizedZone: normalized,
        zoneName: rules.name,
        isVerifiedZoning: false,
        isConversionCorridorZone: isCorridorZone,
        regulatoryStatus: 'UNVERIFIED',
        isAsOfRightConversion: false,
        flatsMatch: null,
        officeMatch,
        applicationType: null,
        policyReference: 'CoCT DMS 2015',
        explanation: `Unable to resolve statutory Flats conversion rights for ${normalized}.`,
        disclaimer: STATUTORY_DISCLAIMER,
      };
    }

    const isAsOfRightConversion =
      flatsMatch.regulatoryStatus === 'PRIMARY_RIGHT' ||
      flatsMatch.regulatoryStatus === 'ADDITIONAL_USE';

    const corridorContext = isCorridorZone
      ? `${normalized} (${rules.name}) is a qualifying commercial/mixed-use conversion zone.`
      : `${normalized} (${rules.name}) lies outside the primary GB1-GB7 / MU1-MU3 commercial conversion corridors.`;

    return {
      rawZoning: trimmed,
      normalizedZone: normalized,
      zoneName: rules.name,
      isVerifiedZoning: true,
      isConversionCorridorZone: isCorridorZone,
      regulatoryStatus: flatsMatch.regulatoryStatus,
      isAsOfRightConversion,
      flatsMatch,
      officeMatch,
      applicationType: flatsMatch.applicationType ?? null,
      policyReference: flatsMatch.policyReference,
      explanation: `${corridorContext} ${flatsMatch.explanation}`,
      disclaimer: STATUTORY_DISCLAIMER,
    };
  }

  /**
   * Evaluates floor-plate core-to-perimeter depth and residential daylighting feasibility.
   * Always marks user-entered or parcel-derived values as unverified assumptions.
   */
  public static evaluateFloorPlateDaylighting(
    depthMeters: number | null | undefined,
    source: FloorPlateDepthSource = 'user_entered',
  ): FloorPlateDaylightingAssessment {
    const num = depthMeters === null || depthMeters === undefined ? NaN : Number(depthMeters);
    if (!Number.isFinite(num) || num <= 0) {
      return {
        depthMeters: null,
        source: 'missing',
        isVerified: false,
        provenanceLabel: 'Unverified — missing building geometry',
        tier: 'unverified',
        label: 'Unverified Floor-Plate Depth',
        summary:
          'Core-to-perimeter floor-plate depth is not provided. Enter an indicative dimension to assess residential daylighting and layout efficiency.',
      };
    }

    const roundedDepth = Math.round(num * 10) / 10;
    const provenanceLabel =
      source === 'parcel_derived'
        ? 'Unverified parcel-derived estimate'
        : 'Unverified analyst assumption';

    if (roundedDepth <= FLOOR_PLATE_OPTIMAL_MAX_M) {
      return {
        depthMeters: roundedDepth,
        source,
        isVerified: false,
        provenanceLabel,
        tier: 'optimal',
        label: `Optimal Daylighting (≤ ${FLOOR_PLATE_OPTIMAL_MAX_M} m)`,
        summary: `${roundedDepth} m core-to-perimeter depth supports natural daylighting and residential unit layouts without structural atrium cutouts.`,
      };
    }

    if (roundedDepth <= FLOOR_PLATE_INTERVENTION_MAX_M) {
      return {
        depthMeters: roundedDepth,
        source,
        isVerified: false,
        provenanceLabel,
        tier: 'lightwell_intervention',
        label: `Courtyard / Lightwell Intervention (${FLOOR_PLATE_OPTIMAL_MAX_M}–${FLOOR_PLATE_INTERVENTION_MAX_M} m)`,
        summary: `${roundedDepth} m depth exceeds 14 m; conversion typically requires recessed balconies, internal lightwells, or courtyard interventions for habitable rooms.`,
      };
    }

    return {
      depthMeters: roundedDepth,
      source,
      isVerified: false,
      provenanceLabel,
      tier: 'deep_plate_risk',
      label: `Deep-Plate Conversion Risk (> ${FLOOR_PLATE_INTERVENTION_MAX_M} m)`,
      summary: `${roundedDepth} m depth exceeds 18 m; deep office floor plates face high daylighting risk and structural slab-cut costs for compliant residential apartments.`,
    };
  }

  /**
   * Computes net off-street parking bay delta comparing surrendered office bays against
   * required residential flat bays across STANDARD, PT1, and PT2 zones using DMS Table 13.
   */
  public static evaluateParkingBayDelta(params: {
    baselineOfficeGlaM2: number;
    proposedCommercialGlaM2?: number;
    proposedResidentialUnits: number;
    siteAreaSqm?: number | null;
    parkingZone?: ParkingZone;
  }): ParkingBayDeltaAssessment {
    const baselineOfficeGlaM2 = sanitizeNonNegativeNumber(params.baselineOfficeGlaM2, 0);
    const proposedCommercialGlaM2 = sanitizeNonNegativeNumber(params.proposedCommercialGlaM2, 0);
    const surrenderedOfficeGlaM2 = Math.max(0, baselineOfficeGlaM2 - proposedCommercialGlaM2);
    const proposedResidentialUnits = Math.round(
      sanitizeNonNegativeNumber(params.proposedResidentialUnits, 0),
    );
    const siteAreaSqm = Math.max(100, sanitizeNonNegativeNumber(params.siteAreaSqm, 1000));
    const selectedZone: ParkingZone = params.parkingZone ?? 'PT1';

    const zones: ParkingZone[] = ['STANDARD', 'PT1', 'PT2'];
    const zoneComparisons: ParkingZoneComparisonRow[] = zones.map((zone) => {
      const officeReq =
        surrenderedOfficeGlaM2 > 0
          ? OpportunityScoringService.calculateDmsParkingRequirement(
              'office',
              siteAreaSqm,
              surrenderedOfficeGlaM2,
              zone,
            )
          : {
              standardBayRequirement: 0,
              reliefFactor: zone === 'PT2' ? 0 : zone === 'PT1' ? 0.5 : 1,
              effectiveBayRequirement: 0,
              citation: 'No surrendered office GLA entered.',
            };

      const flatsReq =
        proposedResidentialUnits > 0
          ? OpportunityScoringService.calculateDmsParkingRequirement(
              'flats',
              siteAreaSqm,
              proposedResidentialUnits * DMS_FLATS_UNIT_AREA_SQM,
              zone,
            )
          : {
              standardBayRequirement: 0,
              reliefFactor: zone === 'PT2' ? 0 : zone === 'PT1' ? 0.8 : 1,
              effectiveBayRequirement: 0,
              citation: 'No proposed residential units entered.',
            };

      const surrenderedOfficeBays = officeReq.effectiveBayRequirement;
      const requiredFlatBays = flatsReq.effectiveBayRequirement;
      const netBayDelta = surrenderedOfficeBays - requiredFlatBays;

      const status: ParkingDeltaStatus =
        zone === 'PT2'
          ? 'exempt'
          : netBayDelta > 0
          ? 'surplus'
          : netBayDelta < 0
          ? 'shortfall'
          : 'balanced';

      return {
        parkingZone: zone,
        surrenderedOfficeBays,
        requiredFlatBays,
        netBayDelta,
        status,
        officeCitation: officeReq.citation,
        flatsCitation: flatsReq.citation,
      };
    });

    const activeRow =
      zoneComparisons.find((row) => row.parkingZone === selectedZone) ?? zoneComparisons[1];

    const summary =
      activeRow.status === 'exempt'
        ? `PT2 public transport zone exempts off-street parking requirements (0 bays required for ${proposedResidentialUnits} flats).`
        : activeRow.status === 'surplus'
        ? `${selectedZone} zone yields a +${activeRow.netBayDelta} bay surplus (${activeRow.surrenderedOfficeBays} surrendered office bays vs ${activeRow.requiredFlatBays} required flat bays).`
        : activeRow.status === 'shortfall'
        ? `${selectedZone} zone indicates a ${Math.abs(activeRow.netBayDelta)} bay shortfall (${activeRow.surrenderedOfficeBays} surrendered office bays vs ${activeRow.requiredFlatBays} required flat bays).`
        : `${selectedZone} zone is bay-neutral (${activeRow.surrenderedOfficeBays} surrendered office bays match ${activeRow.requiredFlatBays} required flat bays).`;

    return {
      selectedZone,
      surrenderedOfficeGlaM2,
      proposedResidentialUnits,
      surrenderedOfficeBays: activeRow.surrenderedOfficeBays,
      requiredFlatBays: activeRow.requiredFlatBays,
      netBayDelta: activeRow.netBayDelta,
      status: activeRow.status,
      summary,
      zoneComparisons,
      parkingLayerSource: {
        url: COCT_ODP_LAYERS.parkingPt1.url,
        layerId: COCT_ODP_LAYERS.parkingPt1.layerId,
        label: 'CoCT Open Data Portal — Public Transport Parking Zones (PT1/PT2)',
      },
    };
  }

  /**
   * Executes full single-parcel adaptive reuse feasibility evaluation.
   */
  public static evaluateAdaptiveReuse(
    input: AdaptiveReuseEvaluationInput,
  ): AdaptiveReuseFeasibilityReport {
    const zoning = AdaptiveReuseFeasibilityService.evaluateZoningConversionRights(input.zoning);

    const floorPlate = AdaptiveReuseFeasibilityService.evaluateFloorPlateDaylighting(
      input.floorPlateDepthMeters,
      input.floorPlateDepthSource ?? (input.floorPlateDepthMeters ? 'user_entered' : 'missing'),
    );

    const baselineOfficeGlaM2 = sanitizeNonNegativeNumber(input.baselineOfficeGlaM2, 0);
    const proposedCommercialGlaM2 = sanitizeNonNegativeNumber(input.proposedCommercialGlaM2, 0);
    const proposedResidentialUnits = Math.round(
      sanitizeNonNegativeNumber(input.proposedResidentialUnits, 0),
    );
    const baselineUnits = Math.round(sanitizeNonNegativeNumber(input.baselineUnits, 0));

    const parking = AdaptiveReuseFeasibilityService.evaluateParkingBayDelta({
      baselineOfficeGlaM2,
      proposedCommercialGlaM2,
      proposedResidentialUnits,
      siteAreaSqm: input.siteAreaSqm,
      parkingZone: input.parkingZone ?? 'PT1',
    });

    const developmentCharges = DevelopmentChargesService.estimate({
      landUseCategory: proposedCommercialGlaM2 > 0 ? 'mixed_use' : 'general_residential',
      baselineUnits,
      proposedUnits: proposedResidentialUnits,
      baselineCommercialFloorAreaM2: baselineOfficeGlaM2,
      proposedCommercialFloorAreaM2: proposedCommercialGlaM2,
      enableConversionCredit: input.enableConversionCredit ?? true,
      baselineCommercialCategory: 'commercial_office',
      ssruOrAffordableExemption: Boolean(input.ssruOrAffordableExemption),
    });

    // Fail-closed spatial check for UDZ eligibility (EPSG:4326 [lng, lat], rejecting [0, 0])
    let udz: AdaptiveReuseUdzAssessment;
    if (!input.coord || !Array.isArray(input.coord) || input.coord.length !== 2) {
      udz = {
        coordinateStatus: 'UNVERIFIED',
        coord: null,
        eligibility: null,
        comparison: null,
        unverifiedReason:
          'Parcel coordinates are missing. Valid EPSG:4326 [longitude, latitude] coordinates are required to screen CoCT Urban Development Zone (UDZ) eligibility.',
      };
    } else {
      try {
        const coordTuple: [number, number] = [Number(input.coord[0]), Number(input.coord[1])];
        assertValidWgs84Coord(coordTuple);
        const eligibility = UdzTaxService.checkEligibility(coordTuple);
        const defaultCapex = Math.max(
          0,
          sanitizeNonNegativeNumber(
            input.refurbishmentCapexZar,
            baselineOfficeGlaM2 > 0 ? Math.round(baselineOfficeGlaM2 * 12000) : 25_000_000,
          ),
        );
        const comparison = eligibility.isEligible
          ? UdzTaxService.compareRefurbishmentVsNewErection({
              refurbishmentCapexZar: defaultCapex,
              newErectionCapexZar: input.newErectionCapexZar,
              purchaseMode: input.udzPurchaseMode ?? 'direct_cost',
              marginalTaxRatePercent: input.marginalTaxRatePercent,
              discountRatePercent: input.discountRatePercent,
            })
          : null;

        udz = {
          coordinateStatus: 'VALID',
          coord: coordTuple,
          eligibility,
          comparison,
          unverifiedReason: null,
        };
      } catch {
        udz = {
          coordinateStatus: 'UNVERIFIED',
          coord: null,
          eligibility: null,
          comparison: null,
          unverifiedReason:
            'Parcel coordinates are invalid or at the origin [0, 0]. UDZ spatial eligibility cannot be determined without verified WGS84 coordinates.',
        };
      }
    }

    const keyFlags: string[] = [];
    if (!zoning.isVerifiedZoning) {
      keyFlags.push('Unverified zoning: official CoCT zoning certificate required.');
    } else if (!zoning.isAsOfRightConversion) {
      keyFlags.push(
        `${zoning.regulatoryStatus === 'CONSENT_REQUIRED' ? 'Consent use' : 'Rezoning'} required for Flats under ${zoning.normalizedZone}.`,
      );
    }

    if (floorPlate.tier === 'unverified') {
      keyFlags.push('Floor-plate depth unverified: daylighting risk not yet screened.');
    } else if (floorPlate.tier === 'deep_plate_risk') {
      keyFlags.push('Deep floor plate (> 18 m): high daylighting and structural cutout risk.');
    } else if (floorPlate.tier === 'lightwell_intervention') {
      keyFlags.push('Moderate plate depth (14–18 m): courtyard or lightwell intervention needed.');
    }

    if (parking.status === 'shortfall') {
      keyFlags.push(
        `Parking shortfall of ${Math.abs(parking.netBayDelta)} bays under ${parking.selectedZone} rules.`,
      );
    }

    if (udz.coordinateStatus === 'UNVERIFIED') {
      keyFlags.push('Coordinates unverified: SARS Section 13quat UDZ eligibility could not be checked.');
    }

    let verdict: AdaptiveReuseVerdict;
    let verdictLabel: string;
    let verdictSummary: string;

    if (!zoning.isVerifiedZoning) {
      verdict = 'UNVERIFIED';
      verdictLabel = 'Unverified Zoning — Fail Closed';
      verdictSummary =
        'Cannot confirm as-of-right residential conversion because parcel zoning is missing or unrecognized in DMS 2015.';
    } else if (
      zoning.regulatoryStatus === 'REZONING_REQUIRED' ||
      floorPlate.tier === 'deep_plate_risk'
    ) {
      verdict = 'CONSTRAINED';
      verdictLabel = 'Constrained Conversion';
      verdictSummary =
        zoning.regulatoryStatus === 'REZONING_REQUIRED'
          ? `Flats require formal rezoning under ${zoning.normalizedZone}, adding statutory approval risk.`
          : 'Floor-plate depth exceeds 18 m, posing material daylighting and layout efficiency constraints.';
    } else if (
      zoning.regulatoryStatus === 'CONSENT_REQUIRED' ||
      floorPlate.tier === 'lightwell_intervention' ||
      floorPlate.tier === 'unverified' ||
      parking.status === 'shortfall'
    ) {
      verdict = 'CONDITIONAL';
      verdictLabel = 'Conditional Feasibility';
      verdictSummary =
        'Conversion is potentially viable subject to resolving highlighted floor-plate, parking, or consent conditions.';
    } else {
      verdict = 'VIABLE';
      verdictLabel = 'As-of-Right Conversion Viable';
      verdictSummary = `${zoning.normalizedZone} supports as-of-right Flats with optimal daylighting and no off-street parking shortfall under ${parking.selectedZone} rules.`;
    }

    return {
      verdict,
      verdictLabel,
      verdictSummary,
      keyFlags,
      zoning,
      floorPlate,
      parking,
      developmentCharges,
      udz,
      disclaimers: {
        dms2015: ADAPTIVE_REUSE_DISCLAIMERS.dms2015,
        developmentCharges: ADAPTIVE_REUSE_DISCLAIMERS.developmentCharges,
        udzTax: ADAPTIVE_REUSE_DISCLAIMERS.udzTax,
      },
    };
  }
}
