/**
 * ============================================================
 * FILE: src/services/permitwise/OpportunityScoringService.ts
 * PURPOSE:
 *   Development Potential & Opportunity Scoring Engine under the City of
 *   Cape Town Development Management Scheme (DMS 2015), public transport
 *   parking overlay relief (Chapter 15), and ADR-0025 explainable MCDA scoring.
 *
 * RESPONSIBILITIES:
 *   - Calculate statutory building envelopes (coverage, FAR, GFA, height, storeys)
 *   - Calculate unutilized zoning headroom (GFA permissible - GFA existing)
 *   - Calculate PT1/PT2 parking relief and off-street bay requirements
 *   - Compute 5-factor explainable Multi-Criteria Decision Analysis (MCDA) score:
 *       Zoning Bulk Headroom (30%), Infrastructure Capacity (25%),
 *       Transit / PT Relief (20%), Topography / Slope (15%), Synergy (10%)
 *   - Cap the score at <= 25/100 for reported potential blockers, pending review
 *   - Provide Express route handler with fail-closed Bearer authentication
 *
 * ARCHITECTURE ROLE:
 *   Domain service for PBI-028, consumed by the authenticated Express route and
 *   the Planning Drawer scenario card. Neither establishes authoritative evidence.
 *
 * KEY ELEMENTS:
 *   - OpportunityScoringService (domain calculator)
 *   - handleOpportunityEvaluationRequest (Express route handler)
 *   - OpportunityEvaluationInput, OpportunityEvaluationResult (types)
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (zoning rules schedule)
 *   - ./DepartureDeltaService (isValidSg26, ParcelSpatialContext)
 *
 * CHANGE NOTES:
 *   - 2026-10-28: Caller labels and synthetic store facts cannot assert authority;
 *     stored scenario flags take precedence over conflicting caller flags.
 *   - 2026-10-27: Store-backed evidence is badged honestly rather than relabelled.
 *     `DEMO_FIXTURE_CADASTRE` is a distinct tier: the injected `CADASTRE_PARCELS_STORE`
 *     is a self-declared synthetic fixture, so a match yields DEMO provenance and is
 *     reported AUTHORITATIVE only when a caller explicitly declares an authoritative
 *     store. Scores are numerically unchanged; the provenance labels and the blocker
 *     tier changed (`DEMO_FIXTURE_SPATIAL` can no longer produce
 *     `AUTHORITATIVE_FATAL_BLOCKER`). Hard-coding `USER_SUPPLIED_UNVERIFIED` for
 *     store-resolved facts asserted the caller supplied what the server read out of a
 *     fixture, so it was not the fix. Also corrected: the 2026-10-25 note below claimed
 *     the cadastre store was wired into the route, which was false until `server.ts`
 *     mounted it, and described the MCDA weights as "ratified" — ADR-0025 remains
 *     Proposed (Gate 2 pending) and is applied, not ratified.
 *   - 2026-10-25: SPEC-UPDATE-041 (PBI-028 Reconciliation). Added dual-mode cadastre
 *     resolution to this service, integrated StatutoryHardBlockerService tiered verdicts
 *     (STATUTORILY_BLOCKED vs POTENTIAL_BLOCKER_REQUIRES_REVIEW), added DMS Table 13
 *     use-specific parking bay calculations with null fallback, applied ADR-0025 weights
 *     (30/25/20/15/10, Proposed), and emitted explicit dimensionProvenance audit map.
 *   - 2026-10-15: Created for PBI-028 / FEAT-PERM-003. Enforces ADR-0025 MCDA weights
 *     and fail-closed Bearer authentication parity matching PBI-036.
 *   - Unknown zoning and omitted parcel area fail closed; scenario results expose
 *     caller-supplied, unverified evidence and an explicit advisory limitation.
 *
 * AI AGENT NOTES:
 *   - Keep the <=25 scenario cap when a caller reports a potential blocker.
 *   - Do not present caller-supplied spatial facts or estimated storeys as verified.
 *   - Preserve transparent raw sub-scores in subScores even when capped.
 * ============================================================
 */

import { DMS_2015_RULES_MATRIX } from './dms2015RulesMatrix';
import { StatutoryHardBlockerService } from './StatutoryHardBlockerService';

/**
 * Validates South African cadastre SG26 identifiers and WCGP demo fixture IDs.
 */
export function isValidSg26(code: string): boolean {
  if (!code || typeof code !== 'string') return false;
  const clean = code.trim().toUpperCase();
  return /^[A-Z0-9]{18,26}$/.test(clean) || /^WCGP-\d+$/i.test(code.trim());
}

export type ParkingZone = 'STANDARD' | 'PT1' | 'PT2';
export type InfrastructureTier = 'OPTIMAL' | 'ADEQUATE' | 'CONSTRAINED' | 'CRITICAL_MORATORIUM';
export type SynergyTier = 'HIGH' | 'MODERATE' | 'LOW';

export type ProposedLandUseClass =
  'dwelling_house' | 'second_dwelling' | 'flats' | 'office' | 'retail' | 'restaurant' | 'industry';

export type DimensionSource =
  'AUTHORITATIVE' | 'DEMO_FIXTURE' | 'USER_SUPPLIED' | 'DEFAULT_ASSUMPTION';

export interface DimensionProvenance {
  zoningHeadroom: DimensionSource;
  infrastructureCapacity: DimensionSource;
  transitAccessibility: DimensionSource;
  slopeBuildability: DimensionSource;
  neighborhoodSynergy: DimensionSource;
}

export type OpportunityEvidenceStatus =
  'AUTHORITATIVE_CADASTRE' | 'DEMO_FIXTURE_CADASTRE' | 'USER_SUPPLIED_UNVERIFIED';

export interface OpportunityEvaluationInput {
  sg26: string;
  siteAreaSqm: number;
  baseZoningCode: string;
  proposedLandUseClass?: ProposedLandUseClass;
  existingBuiltGfaSqm?: number;
  parkingZone?: ParkingZone;
  transitDistanceM?: number;
  infrastructureTier?: InfrastructureTier;
  slopePct?: number;
  synergyTier?: SynergyTier;
  evidenceProvenance?: OpportunityEvidenceStatus; // Where the facts came from; never inferred as authority.
  // Server-trust marker. Only the route handler may set it, so an AUTHORITATIVE tier
  // cannot be self-declared by a caller — including a browser caller that imports this
  // service directly, which is what R-SEC-10 describes.
  provenanceSetByServer?: boolean;
  spatialContext?: {
    isHeritageProtected?: boolean;
    heritageGrade?: string;
    isCoastalSetbackZone?: boolean;
    isFloodLineHazard?: boolean;
    hasRoadReserveRestriction?: boolean;
    hasCriticalInfrastructureMoratorium?: boolean;
    hasSewerMoratorium?: boolean;
    additionalUnits?: number;
  };
}

export interface StatutoryEnvelope {
  maxCoveragePct: number;
  maxCoverageAreaSqm: number;
  floorFactor: number;
  maxPermissibleGfaSqm: number;
  maxHeightM: number;
  maxStoreys: number;
}

export interface ParkingReliefResult {
  parkingZone: ParkingZone;
  proposedLandUseClass?: ProposedLandUseClass;
  standardBayRequirement: number | null;
  reliefFactor: number | null;
  effectiveBayRequirement: number | null;
  subScore: number;
  citation: string;
}

export interface ZoningHeadroomResult {
  existingBuiltGfaSqm: number;
  zoningHeadroomSqm: number;
  headroomRatio: number;
  subScore: number;
}

export interface OpportunitySubScores {
  zoningHeadroom: number; // 30% weight
  infrastructureCapacity: number; // 25% weight
  transitAccessibility: number; // 20% weight
  slopeBuildability: number; // 15% weight
  neighborhoodSynergy: number; // 10% weight
}

export type OpportunityVerdict =
  | 'HIGH_OPPORTUNITY'
  | 'MODERATE_OPPORTUNITY'
  | 'LOW_OPPORTUNITY'
  | 'POTENTIAL_BLOCKER_REQUIRES_REVIEW'
  | 'STATUTORILY_BLOCKED';

export interface OpportunityEvaluationResult {
  sg26: string;
  baseZoningCode: string;
  siteAreaSqm: number;
  envelope: StatutoryEnvelope;
  parking: ParkingReliefResult;
  headroom: ZoningHeadroomResult;
  subScores: OpportunitySubScores;
  dimensionProvenance: DimensionProvenance;
  rawCompositeScore: number;
  opportunityScore: number;
  hasPotentialBlocker: boolean;
  reportedPotentialBlockers: string[];
  verdict: OpportunityVerdict;
  statutoryCitations: string[];
  evaluatedAt: string;
  evidenceStatus: OpportunityEvidenceStatus;
  limitations: string[];
}

/**
 * Domain service calculating development potential envelopes, parking relief,
 * and ADR-0025 explainable MCDA opportunity scores.
 */
export class OpportunityScoringService {
  /**
   * Calculates the statutory development envelope under DMS 2015.
   */
  public static calculateEnvelope(siteAreaSqm: number, zoningCode: string): StatutoryEnvelope {
    if (!Number.isFinite(siteAreaSqm) || siteAreaSqm <= 0) {
      throw new Error('siteAreaSqm must be a finite positive number');
    }
    const code = typeof zoningCode === 'string' ? zoningCode.trim().toUpperCase() : '';
    const rules = DMS_2015_RULES_MATRIX[code];
    if (
      !rules ||
      rules.maxCoveragePct === undefined ||
      rules.maxFloorFactor === undefined ||
      rules.maxHeightM === undefined
    ) {
      throw new Error(
        `No complete DMS zoning envelope is available for ${code || 'the supplied zoning code'}`
      );
    }

    const maxCoveragePct = rules.maxCoveragePct;
    const floorFactor = rules.maxFloorFactor;
    const maxHeightM = rules.maxHeightM;
    // Storeys are an indicative estimate derived from height, not a separate statutory limit.
    const maxStoreys = Math.max(1, Math.floor(maxHeightM / 3.3));
    const cleanSiteArea = siteAreaSqm;
    const maxCoverageAreaSqm = Math.round(((cleanSiteArea * maxCoveragePct) / 100) * 100) / 100;
    const maxPermissibleGfaSqm = Math.round(cleanSiteArea * floorFactor * 100) / 100;
    if (!Number.isFinite(maxCoverageAreaSqm) || !Number.isFinite(maxPermissibleGfaSqm)) {
      throw new Error('siteAreaSqm is too large to calculate a finite zoning envelope');
    }

    return {
      maxCoveragePct,
      maxCoverageAreaSqm,
      floorFactor,
      maxPermissibleGfaSqm,
      maxHeightM,
      maxStoreys,
    };
  }

  /**
   * Calculates off-street parking bay quotas under DMS Table 13 (Item 137).
   */
  public static calculateDmsParkingRequirement(
    landUse: ProposedLandUseClass,
    siteAreaSqm: number,
    maxPermissibleGfaSqm: number,
    parkingZone: ParkingZone = 'STANDARD'
  ): {
    standardBayRequirement: number;
    reliefFactor: number;
    effectiveBayRequirement: number;
    citation: string;
  } {
    let standard: number;
    let effective: number;
    let reliefFactor: number;
    let citation: string;

    switch (landUse) {
      case 'dwelling_house': {
        standard = siteAreaSqm <= 350 ? 1 : 2;
        if (parkingZone === 'PT2') {
          effective = 0;
          reliefFactor = 0.0;
          citation = `DMS Table 13 (dwelling_house): PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
        } else if (parkingZone === 'PT1') {
          effective = Math.max(1, Math.ceil(standard * 0.5));
          reliefFactor = 0.5;
          citation = `DMS Table 13 (dwelling_house): PT1 zone grants 50% relief (effective ${effective} bay vs ${standard} standard).`;
        } else {
          effective = standard;
          reliefFactor = 1.0;
          citation = `DMS Table 13 (dwelling_house): Standard parking ratio requires ${standard} bay(s) for site area ${siteAreaSqm}m².`;
        }
        break;
      }
      case 'second_dwelling': {
        standard = 1;
        if (parkingZone === 'PT2') {
          effective = 0;
          reliefFactor = 0.0;
          citation =
            'DMS Table 13 (second_dwelling): PT2 zone exempts off-street parking (0 bays required vs 1 standard).';
        } else if (parkingZone === 'PT1') {
          effective = 1;
          reliefFactor = 1.0;
          citation = 'DMS Table 13 (second_dwelling): PT1 zone requires 1 bay.';
        } else {
          effective = 1;
          reliefFactor = 1.0;
          citation = 'DMS Table 13 (second_dwelling): Standard parking ratio requires 1 bay.';
        }
        break;
      }
      case 'flats': {
        const units = Math.max(1, Math.floor(maxPermissibleGfaSqm / 80));
        standard = Math.ceil(units * 1.25);
        if (parkingZone === 'PT2') {
          effective = 0;
          reliefFactor = 0.0;
          citation = `DMS Table 13 (flats): PT2 zone exempts off-street parking (0 bays required for ${units} estimated units).`;
        } else if (parkingZone === 'PT1') {
          effective = units;
          reliefFactor = Math.round((units / standard) * 100) / 100;
          citation = `DMS Table 13 (flats): PT1 zone reduces quota to 1 bay per unit (${units} bays vs ${standard} standard).`;
        } else {
          effective = standard;
          reliefFactor = 1.0;
          citation = `DMS Table 13 (flats): Standard parking ratio requires 1.25 bays per unit (${standard} bays for ${units} units).`;
        }
        break;
      }
      case 'office': {
        standard = Math.ceil((maxPermissibleGfaSqm / 100) * 4);
        if (parkingZone === 'PT2') {
          effective = 0;
          reliefFactor = 0.0;
          citation = `DMS Table 13 (office): PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
        } else if (parkingZone === 'PT1') {
          effective = Math.ceil((maxPermissibleGfaSqm / 100) * 2);
          reliefFactor = 0.5;
          citation = `DMS Table 13 (office): PT1 zone reduces quota to 2 bays/100m² GFA (${effective} bays vs ${standard} standard).`;
        } else {
          effective = standard;
          reliefFactor = 1.0;
          citation = `DMS Table 13 (office): Standard parking ratio requires 4 bays/100m² GFA (${standard} bays).`;
        }
        break;
      }
      case 'retail': {
        standard = Math.ceil((maxPermissibleGfaSqm / 100) * 4);
        if (parkingZone === 'PT2') {
          effective = 0;
          reliefFactor = 0.0;
          citation = `DMS Table 13 (retail): PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
        } else if (parkingZone === 'PT1') {
          effective = Math.ceil((maxPermissibleGfaSqm / 100) * 2);
          reliefFactor = 0.5;
          citation = `DMS Table 13 (retail): PT1 zone reduces quota to 2 bays/100m² GFA (${effective} bays vs ${standard} standard).`;
        } else {
          effective = standard;
          reliefFactor = 1.0;
          citation = `DMS Table 13 (retail): Standard parking ratio requires 4 bays/100m² GFA (${standard} bays).`;
        }
        break;
      }
      case 'restaurant': {
        standard = Math.ceil(maxPermissibleGfaSqm / 25);
        if (parkingZone === 'PT2') {
          effective = 0;
          reliefFactor = 0.0;
          citation = `DMS Table 13 (restaurant): PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
        } else if (parkingZone === 'PT1') {
          effective = Math.ceil(maxPermissibleGfaSqm / 50);
          reliefFactor = 0.5;
          citation = `DMS Table 13 (restaurant): PT1 zone reduces quota to 1 bay/50m² GFA (${effective} bays vs ${standard} standard).`;
        } else {
          effective = standard;
          reliefFactor = 1.0;
          citation = `DMS Table 13 (restaurant): Standard parking ratio requires 1 bay/25m² GFA (${standard} bays).`;
        }
        break;
      }
      case 'industry': {
        standard = Math.ceil((maxPermissibleGfaSqm / 100) * 2);
        if (parkingZone === 'PT2') {
          effective = 0;
          reliefFactor = 0.0;
          citation = `DMS Table 13 (industry): PT2 zone exempts off-street parking (0 bays required vs ${standard} standard).`;
        } else if (parkingZone === 'PT1') {
          effective = Math.ceil((maxPermissibleGfaSqm / 100) * 1);
          reliefFactor = 0.5;
          citation = `DMS Table 13 (industry): PT1 zone reduces quota to 1 bay/100m² GFA (${effective} bays vs ${standard} standard).`;
        } else {
          effective = standard;
          reliefFactor = 1.0;
          citation = `DMS Table 13 (industry): Standard parking ratio requires 2 bays/100m² GFA (${standard} bays).`;
        }
        break;
      }
      default: {
        throw new Error(`Unsupported land use class for Table 13 parking calculation: ${landUse}`);
      }
    }

    return {
      standardBayRequirement: standard,
      reliefFactor,
      effectiveBayRequirement: effective,
      citation,
    };
  }

  /**
   * Calculates off-street parking bay requirements and PT1/PT2 relief under DMS 2015 Chapter 15.
   */
  public static calculateParkingRelief(
    gfaSqm: number,
    parkingZone: ParkingZone = 'STANDARD',
    transitDistanceM?: number,
    proposedLandUseClass?: ProposedLandUseClass,
    siteAreaSqm?: number
  ): ParkingReliefResult {
    if (!Number.isFinite(gfaSqm) || gfaSqm < 0) {
      throw new Error('gfaSqm must be a finite nonnegative number');
    }

    let subScore: number;
    if (parkingZone === 'PT2') {
      subScore = 100;
    } else if (parkingZone === 'PT1') {
      subScore = 75;
    } else {
      const isTransitProximate =
        typeof transitDistanceM === 'number' &&
        Number.isFinite(transitDistanceM) &&
        transitDistanceM >= 0 &&
        transitDistanceM <= 500;
      subScore = isTransitProximate ? 50 : 25;
    }

    if (proposedLandUseClass) {
      const dms = OpportunityScoringService.calculateDmsParkingRequirement(
        proposedLandUseClass,
        siteAreaSqm || 0,
        gfaSqm,
        parkingZone
      );
      return {
        parkingZone,
        proposedLandUseClass,
        standardBayRequirement: dms.standardBayRequirement,
        reliefFactor: dms.reliefFactor,
        effectiveBayRequirement: dms.effectiveBayRequirement,
        subScore,
        citation: dms.citation,
      };
    }

    // When proposedLandUseClass is omitted:
    const standardBayRequirement = null;
    let citation: string;
    if (parkingZone === 'PT2') {
      citation =
        'PT2 area supplied by caller. No bay quota calculated: MPBL item 137 / DMS Table 13 requires a use-specific parking row and a verified PT-area designation.';
    } else if (parkingZone === 'PT1') {
      citation =
        'PT1 area supplied by caller. No bay quota calculated: MPBL item 137 / DMS Table 13 requirements vary by use and PT-area designation.';
    } else {
      const isTransitProximate =
        typeof transitDistanceM === 'number' &&
        Number.isFinite(transitDistanceM) &&
        transitDistanceM >= 0 &&
        transitDistanceM <= 500;
      const distMsg = isTransitProximate
        ? 'Caller-supplied transit distance is within the 500m opportunity-score heuristic.'
        : 'Caller-supplied transit distance is outside the 500m opportunity-score heuristic or unavailable.';
      citation = `${distMsg} No statutory bay quota calculated: MPBL item 137 / DMS Table 13 is use-specific.`;
    }

    return {
      parkingZone,
      standardBayRequirement,
      reliefFactor: null,
      effectiveBayRequirement: null,
      subScore,
      citation,
    };
  }

  /**
   * Calculates unutilized zoning headroom and ratio.
   */
  public static calculateZoningHeadroom(
    maxPermissibleGfaSqm: number,
    existingBuiltGfaSqm?: number
  ): ZoningHeadroomResult {
    if (!Number.isFinite(maxPermissibleGfaSqm) || maxPermissibleGfaSqm < 0) {
      throw new Error('maxPermissibleGfaSqm must be a finite nonnegative number');
    }
    if (existingBuiltGfaSqm === undefined || existingBuiltGfaSqm === null) {
      return {
        existingBuiltGfaSqm: 0,
        zoningHeadroomSqm: maxPermissibleGfaSqm,
        headroomRatio: 1.0,
        subScore: 100,
      };
    }

    if (!Number.isFinite(existingBuiltGfaSqm) || (existingBuiltGfaSqm ?? 0) < 0) {
      throw new Error('existingBuiltGfaSqm must be a finite nonnegative number');
    }
    const cleanExisting = existingBuiltGfaSqm;
    const zoningHeadroomSqm = Math.max(0, maxPermissibleGfaSqm - cleanExisting);
    const headroomRatio =
      maxPermissibleGfaSqm > 0 ? Math.min(1.0, zoningHeadroomSqm / maxPermissibleGfaSqm) : 0;
    const subScore = Math.round(headroomRatio * 100);

    return {
      existingBuiltGfaSqm: cleanExisting,
      zoningHeadroomSqm,
      headroomRatio,
      subScore,
    };
  }

  /**
   * Converts parcel slope percentage into discrete buildability score (15% weight).
   */
  public static calculateSlopeScore(slopePct?: number): number {
    if (slopePct === undefined || slopePct === null) {
      return 100; // Defaults to flat if unmapped
    }
    if (!Number.isFinite(slopePct) || slopePct < 0) {
      throw new Error('slopePct must be a finite nonnegative number');
    }
    if (slopePct < 5.0) return 100;
    if (slopePct < 10.0) return 85;
    if (slopePct < 15.0) return 60;
    if (slopePct <= 25.0) return 30;
    return 10;
  }

  /**
   * Converts infrastructure servicing tier into numerical score (25% weight).
   */
  public static calculateInfrastructureScore(tier: InfrastructureTier = 'ADEQUATE'): number {
    switch (tier) {
      case 'OPTIMAL':
        return 100;
      case 'ADEQUATE':
        return 75;
      case 'CONSTRAINED':
        return 40;
      case 'CRITICAL_MORATORIUM':
        return 0;
      default:
        return 75;
    }
  }

  /**
   * Converts land use synergy tier into numerical score (10% weight).
   */
  public static calculateSynergyScore(tier: SynergyTier = 'MODERATE'): number {
    switch (tier) {
      case 'HIGH':
        return 100;
      case 'MODERATE':
        return 70;
      case 'LOW':
        return 40;
      default:
        return 70;
    }
  }

  /**
   * Primary evaluation engine: Computes statutory envelope, MCDA composite score,
   * checks Tier 1 hard blockers, and returns structured explainable intelligence.
   */
  public static evaluateOpportunity(
    input: OpportunityEvaluationInput
  ): OpportunityEvaluationResult {
    if (
      input.existingBuiltGfaSqm !== undefined &&
      (!Number.isFinite(input.existingBuiltGfaSqm) || input.existingBuiltGfaSqm < 0)
    ) {
      throw new Error('existingBuiltGfaSqm must be a finite nonnegative number');
    }
    if (
      input.transitDistanceM !== undefined &&
      (!Number.isFinite(input.transitDistanceM) || input.transitDistanceM < 0)
    ) {
      throw new Error('transitDistanceM must be a finite nonnegative number');
    }
    if (input.slopePct !== undefined && (!Number.isFinite(input.slopePct) || input.slopePct < 0)) {
      throw new Error('slopePct must be a finite nonnegative number');
    }
    if (
      input.parkingZone !== undefined &&
      !['STANDARD', 'PT1', 'PT2'].includes(input.parkingZone)
    ) {
      throw new Error('parkingZone must be STANDARD, PT1, or PT2');
    }
    if (
      input.infrastructureTier !== undefined &&
      !['OPTIMAL', 'ADEQUATE', 'CONSTRAINED', 'CRITICAL_MORATORIUM'].includes(
        input.infrastructureTier
      )
    ) {
      throw new Error('infrastructureTier is not supported');
    }
    if (
      input.synergyTier !== undefined &&
      !['HIGH', 'MODERATE', 'LOW'].includes(input.synergyTier)
    ) {
      throw new Error('synergyTier is not supported');
    }
    if (input.spatialContext !== undefined) {
      if (
        !input.spatialContext ||
        typeof input.spatialContext !== 'object' ||
        Array.isArray(input.spatialContext)
      ) {
        throw new Error('spatialContext must be an object of caller-reported flags');
      }
      if (
        input.spatialContext.heritageGrade !== undefined &&
        typeof input.spatialContext.heritageGrade !== 'string'
      ) {
        throw new Error('spatialContext.heritageGrade must be a string');
      }
      if (
        input.spatialContext.additionalUnits !== undefined &&
        (!Number.isFinite(input.spatialContext.additionalUnits) ||
          input.spatialContext.additionalUnits < 0)
      ) {
        throw new Error('spatialContext.additionalUnits must be a finite nonnegative number');
      }
      const booleanKeys = [
        'isHeritageProtected',
        'isCoastalSetbackZone',
        'isFloodLineHazard',
        'hasRoadReserveRestriction',
        'hasCriticalInfrastructureMoratorium',
        'hasSewerMoratorium',
      ] as const;
      for (const [key, value] of Object.entries(input.spatialContext)) {
        if (value === undefined || key === 'heritageGrade' || key === 'additionalUnits') continue;
        if (!booleanKeys.includes(key as any) || typeof value !== 'boolean') {
          throw new Error(`spatialContext.${key} must be a supported boolean flag`);
        }
      }
    }
    const envelope = OpportunityScoringService.calculateEnvelope(
      input.siteAreaSqm,
      input.baseZoningCode
    );

    const headroom = OpportunityScoringService.calculateZoningHeadroom(
      envelope.maxPermissibleGfaSqm,
      input.existingBuiltGfaSqm
    );

    const parking = OpportunityScoringService.calculateParkingRelief(
      envelope.maxPermissibleGfaSqm,
      input.parkingZone,
      input.transitDistanceM,
      input.proposedLandUseClass,
      input.siteAreaSqm
    );

    const slopeScore = OpportunityScoringService.calculateSlopeScore(input.slopePct);
    const infrastructureScore = OpportunityScoringService.calculateInfrastructureScore(
      input.infrastructureTier
    );
    const synergyScore = OpportunityScoringService.calculateSynergyScore(input.synergyTier);

    const subScores: OpportunitySubScores = {
      zoningHeadroom: headroom.subScore,
      infrastructureCapacity: infrastructureScore,
      transitAccessibility: parking.subScore,
      slopeBuildability: slopeScore,
      neighborhoodSynergy: synergyScore,
    };

    // ADR-0025 MCDA Formulation: 30% Headroom, 25% Infra, 20% Transit, 15% Slope, 10% Synergy
    const rawCompositeScore =
      0.3 * subScores.zoningHeadroom +
      0.25 * subScores.infrastructureCapacity +
      0.2 * subScores.transitAccessibility +
      0.15 * subScores.slopeBuildability +
      0.1 * subScores.neighborhoodSynergy;

    // Authority is never self-declarable: an AUTHORITATIVE tier only survives when the
    // route handler set it. A caller (or the browser card that imports this service
    // directly) passing AUTHORITATIVE_CADASTRE is demoted to caller-supplied.
    const provenance: OpportunityEvidenceStatus =
      input.evidenceProvenance === 'AUTHORITATIVE_CADASTRE' && !input.provenanceSetByServer
        ? 'USER_SUPPLIED_UNVERIFIED'
        : (input.evidenceProvenance ?? 'USER_SUPPLIED_UNVERIFIED');
    const isAuthoritative = provenance === 'AUTHORITATIVE_CADASTRE';
    const isDemoFixture = provenance === 'DEMO_FIXTURE_CADASTRE';
    // Scores are computed identically for both store-backed tiers; only the provenance
    // LABEL differs. A demo fixture must never be reported as authoritative evidence, and
    // store-resolved facts must not be labelled USER_SUPPLIED — that credits the caller for
    // values the server read out of a fixture.
    const storeSource: DimensionSource = isAuthoritative
      ? 'AUTHORITATIVE'
      : isDemoFixture
        ? 'DEMO_FIXTURE'
        : 'USER_SUPPLIED';

    // Dimension Provenance Mapping per DEC-PERM028-13
    const dimensionProvenance: DimensionProvenance = {
      zoningHeadroom: input.existingBuiltGfaSqm === undefined ? 'DEFAULT_ASSUMPTION' : storeSource,
      infrastructureCapacity:
        input.infrastructureTier !== undefined ? storeSource : 'DEFAULT_ASSUMPTION',
      transitAccessibility:
        input.parkingZone !== undefined || input.transitDistanceM !== undefined
          ? storeSource
          : 'DEFAULT_ASSUMPTION',
      slopeBuildability: input.slopePct !== undefined ? storeSource : 'DEFAULT_ASSUMPTION',
      neighborhoodSynergy: input.synergyTier !== undefined ? storeSource : 'DEFAULT_ASSUMPTION',
    };

    // Evaluate Tier 1 Regulatory Hard Blockers via unified StatutoryHardBlockerService
    const blockerAssessment = StatutoryHardBlockerService.evaluate(
      input.sg26,
      {
        isHeritageProtected: input.spatialContext?.isHeritageProtected,
        isHeritageGrade1Or2: Boolean(
          input.spatialContext?.isHeritageProtected &&
          (input.spatialContext?.heritageGrade === 'Grade 1' ||
            input.spatialContext?.heritageGrade === 'Grade 2' ||
            input.spatialContext?.heritageGrade === '1' ||
            input.spatialContext?.heritageGrade === '2')
        ),
        heritageGrade: input.spatialContext?.heritageGrade,
        isCoastalHazardZone: Boolean(input.spatialContext?.isCoastalSetbackZone),
        isCoastalSetbackZone: Boolean(input.spatialContext?.isCoastalSetbackZone),
        isFloodLineHazard: Boolean(input.spatialContext?.isFloodLineHazard),
        hasRoadReservation: Boolean(input.spatialContext?.hasRoadReserveRestriction),
        hasCriticalInfrastructureMoratorium: Boolean(
          input.infrastructureTier === 'CRITICAL_MORATORIUM' ||
          input.spatialContext?.hasCriticalInfrastructureMoratorium ||
          input.spatialContext?.hasSewerMoratorium
        ),
        slopePercentage: input.slopePct,
        evidenceProvenance: isAuthoritative
          ? 'SERVER_VERIFIED_SPATIAL'
          : isDemoFixture
            ? 'DEMO_FIXTURE_SPATIAL'
            : 'USER_SUPPLIED_UNVERIFIED',
      },
      {
        additionalUnits: input.spatialContext?.additionalUnits ?? 1,
      }
    );

    const reportedPotentialBlockers: string[] = [];
    const statutoryCitations: string[] = [
      `DMS rules matrix scenario: ${input.baseZoningCode.toUpperCase()} (Coverage: ${envelope.maxCoveragePct}%, Floor Factor: ${envelope.floorFactor}, Height: ${envelope.maxHeightM}m; inputs and matrix version unverified for this parcel)`,
      parking.citation,
    ];

    // Collect active blocker findings
    for (const finding of blockerAssessment.findings.filter((f) => f.active)) {
      if (finding.severity === 'FATAL_BLOCKER') {
        reportedPotentialBlockers.push(
          `${finding.key}: Scenario constraint requires independent verification.`
        );
      }
      statutoryCitations.push(
        `Potential ${finding.name}: confirm whether ${finding.statute} applies.`
      );
    }

    // Preserve caller-reported spatial context notices if not already covered
    if (
      input.spatialContext?.isHeritageProtected &&
      !reportedPotentialBlockers.some((b) => b.includes('HERITAGE_REQUIRES_REVIEW'))
    ) {
      reportedPotentialBlockers.push(
        'HERITAGE_REQUIRES_REVIEW: The scenario reports possible heritage protection; the parcel status and applicable restrictions are unverified.'
      );
      statutoryCitations.push(
        'Potential heritage concern reported by caller; confirm applicable NHRA and Heritage Western Cape status from authoritative records.'
      );
    }

    if (
      input.spatialContext?.isCoastalSetbackZone &&
      !reportedPotentialBlockers.some((b) => b.includes('COASTAL_REQUIRES_REVIEW'))
    ) {
      reportedPotentialBlockers.push(
        'COASTAL_REQUIRES_REVIEW: The scenario reports a possible coastal setback; the parcel status and applicable restrictions are unverified.'
      );
      statutoryCitations.push(
        'Potential coastal concern reported by caller; confirm the applicable NEM:ICMA setback from authoritative records.'
      );
    }

    if (
      input.spatialContext?.isFloodLineHazard &&
      !reportedPotentialBlockers.some((b) => b.includes('FLOOD_REQUIRES_REVIEW'))
    ) {
      reportedPotentialBlockers.push(
        'FLOOD_REQUIRES_REVIEW: The scenario reports a possible flood hazard; the parcel status and applicable restrictions are unverified.'
      );
      statutoryCitations.push(
        'Potential flood concern reported by caller; confirm hazard mapping, applicable by-law, and development constraints with the responsible authority.'
      );
    }

    if (
      input.spatialContext?.hasRoadReserveRestriction &&
      !reportedPotentialBlockers.some((b) => b.includes('TITLE_OR_RESERVE_REQUIRES_REVIEW'))
    ) {
      reportedPotentialBlockers.push(
        'TITLE_OR_RESERVE_REQUIRES_REVIEW: The scenario reports a possible title or road-reserve restriction; the parcel status and legal effect are unverified.'
      );
      statutoryCitations.push(
        'Potential title or road-reserve concern reported by caller; inspect registered title and authoritative reserve records.'
      );
    }

    if (
      (input.infrastructureTier === 'CRITICAL_MORATORIUM' ||
        input.spatialContext?.hasCriticalInfrastructureMoratorium) &&
      !reportedPotentialBlockers.some((b) => b.includes('INFRASTRUCTURE_REQUIRES_REVIEW'))
    ) {
      reportedPotentialBlockers.push(
        'INFRASTRUCTURE_REQUIRES_REVIEW: The scenario reports a possible service moratorium; current provider status and parcel applicability are unverified.'
      );
      statutoryCitations.push(
        'Potential servicing concern reported by caller; confirm current provider capacity and parcel applicability.'
      );
    }

    const hasPotentialBlocker =
      reportedPotentialBlockers.length > 0 || blockerAssessment.hasFatalBlocker;
    let opportunityScore: number;
    let verdict: OpportunityVerdict;

    if (hasPotentialBlocker) {
      // Scenario cap only: the reported constraint has not been independently verified.
      opportunityScore = Math.min(25, Math.round(rawCompositeScore));
      verdict = 'POTENTIAL_BLOCKER_REQUIRES_REVIEW';
    } else {
      const deductions = blockerAssessment.totalScoreDeductions || 0;
      const penalizedScore = Math.max(0, Math.round(rawCompositeScore) - deductions);
      opportunityScore = penalizedScore;
      if (opportunityScore >= 75) {
        verdict = 'HIGH_OPPORTUNITY';
      } else if (opportunityScore >= 50) {
        verdict = 'MODERATE_OPPORTUNITY';
      } else {
        verdict = 'LOW_OPPORTUNITY';
      }
    }

    return {
      sg26: input.sg26,
      baseZoningCode: input.baseZoningCode.toUpperCase(),
      siteAreaSqm: input.siteAreaSqm,
      envelope,
      parking,
      headroom,
      subScores,
      dimensionProvenance,
      rawCompositeScore: Math.round(rawCompositeScore * 10) / 10,
      opportunityScore,
      hasPotentialBlocker,
      reportedPotentialBlockers,
      verdict,
      statutoryCitations,
      evaluatedAt: new Date().toISOString(),
      evidenceStatus: provenance,
      limitations: [
        'Parcel and overlay inputs may be caller-supplied or demonstration data; none have been independently verified.',
        'Outputs are indicative scenarios, not a zoning certificate, statutory determination, or planning advice.',
        'Storey count is estimated from height; zone rules, use-specific parking requirements, overlays, title restrictions, and approvals may change the outcome.',
        'The opportunity score weights and transit rubric are product heuristics, not statutory measures. A reported potential blocker is not a verified legal finding.',
        'When omitted, existing built GFA assumes a vacant parcel, slope assumes flat, infrastructure assumes ADEQUATE, synergy assumes MODERATE, parking zone assumes STANDARD, and missing transit distance receives the lowest transit heuristic score.',
      ],
    };
  }
}

/**
 * Express route handler for POST /api/permitwise/parcels/:sg26/opportunity-eval
 * Enforces fail-closed Bearer authentication parity matching PBI-036.
 */
export async function handleOpportunityEvaluationRequest(
  req: {
    params: { sg26?: string };
    headers?: Record<string, string | string[] | undefined>;
    body?: any;
    auth?: { decodedToken?: { uid?: unknown }; identity?: unknown };
  },
  res: {
    status: (code: number) => any;
    json: (body: any) => any;
  },
  deps?: {
    verifyToken?: (token: string) => Promise<{ uid?: string; [key: string]: any } | null>;
    adminApp?: any;
    parcelsStore?: any[];
    // A store may only claim AUTHORITATIVE_CADASTRE by declaring it. An undeclared store
    // is badged DEMO_FIXTURE_CADASTRE, so a synthetic fixture can never mint an
    // authoritative statutory verdict by omission.
    parcelsStoreProvenance?: OpportunityEvidenceStatus;
  }
): Promise<void> {
  const rawSg26 = req.params?.sg26 || '';
  if (!isValidSg26(rawSg26)) {
    res.status(400).json({
      success: false,
      code: 'INVALID_SG26',
      error: `Invalid 26-character SG code: "${rawSg26}". Must match standard South African Surveyor-General cadastre formatting.`,
    });
    return;
  }
  const cleanSg26 = rawSg26.trim().toUpperCase();

  // Fail-closed Bearer authentication guard
  const authHeader = req.headers?.authorization ?? req.headers?.Authorization;
  const bearerToken =
    typeof authHeader === 'string' ? /^Bearer\s+(\S+)$/i.exec(authHeader.trim())?.[1] : undefined;

  const middlewareUid = req.auth?.decodedToken?.uid;
  let evaluatorUid =
    typeof middlewareUid === 'string' && middlewareUid.trim() ? middlewareUid : undefined;

  if (!evaluatorUid) {
    if (!bearerToken) {
      res.status(401).json({
        success: false,
        code: 'UNAUTHENTICATED',
        error: 'Authentication required. Missing or malformed Bearer authorization token.',
      });
      return;
    }

    if (deps?.verifyToken) {
      try {
        const user = await deps.verifyToken(bearerToken);
        if (typeof user?.uid !== 'string' || !user.uid.trim()) {
          res.status(401).json({
            success: false,
            code: 'UNAUTHENTICATED',
            error: 'Invalid or expired Bearer authentication token',
          });
          return;
        }
        evaluatorUid = user.uid;
      } catch (_err) {
        res.status(401).json({
          success: false,
          code: 'UNAUTHENTICATED',
          error: 'Bearer token verification failed',
        });
        return;
      }
    } else if (deps?.adminApp) {
      try {
        const decoded = await deps.adminApp.auth().verifyIdToken(bearerToken);
        if (typeof decoded?.uid !== 'string' || !decoded.uid.trim()) {
          res.status(401).json({
            success: false,
            code: 'UNAUTHENTICATED',
            error: 'Invalid or expired Bearer authentication token',
          });
          return;
        }
        evaluatorUid = decoded.uid;
      } catch (_err) {
        res.status(401).json({
          success: false,
          code: 'UNAUTHENTICATED',
          error: 'Bearer token verification failed',
        });
        return;
      }
    } else {
      res.status(500).json({
        success: false,
        code: 'AUTH_PROVIDER_UNAVAILABLE',
        error: 'Authentication provider is not configured on this server instance.',
      });
      return;
    }
  }

  // Parse input payload
  const body = req.body || {};
  let siteAreaSqm = body.siteAreaSqm;
  let baseZoningCode = body.baseZoningCode;
  let mergedSpatialContext = body.spatialContext;
  // Provenance of the facts actually used. Defaults to caller-supplied; a store
  // match below overwrites it, so the label always describes where the values came
  // from rather than being asserted regardless of them.
  let evidenceProvenance: OpportunityEvidenceStatus = 'USER_SUPPLIED_UNVERIFIED';

  // Dual-mode resolution: Check parcelsStore if siteAreaSqm or baseZoningCode is omitted
  const siteAreaSqmWasAbsent = siteAreaSqm === undefined;
  const baseZoningWasAbsent = baseZoningCode === undefined;
  if (siteAreaSqm === undefined || baseZoningCode === undefined) {
    if (deps?.parcelsStore && Array.isArray(deps.parcelsStore)) {
      const match = deps.parcelsStore.find(
        (p: any) =>
          p.id?.toUpperCase() === cleanSg26 ||
          p.sg26Code?.toUpperCase() === cleanSg26 ||
          p.sg26?.toUpperCase() === cleanSg26 ||
          p.properties?.SG26?.toUpperCase() === cleanSg26
      );
      if (match) {
        const props = match.properties || match;
        if (siteAreaSqm === undefined) {
          siteAreaSqm =
            props.extentM2 !== undefined
              ? Number(props.extentM2)
              : props.areaSqm !== undefined
                ? Number(props.areaSqm)
                : props.siteAreaSqm !== undefined
                  ? Number(props.siteAreaSqm)
                  : undefined;
        }
        if (baseZoningCode === undefined) {
          baseZoningCode =
            props.zoningCode || props.zoning || props.zoningCategory || props.baseZoningCode;
        }
        const areaFromStore = siteAreaSqmWasAbsent;
        const zoningFromStore = baseZoningWasAbsent;
        // Badge only facts the store actually supplied, and only when the store is
        // their sole source. If the caller provided either scoring fact, the result
        // stays caller-attributed rather than being relabelled as store-derived —
        // the mirror image of claiming authority it cannot support.
        if (areaFromStore && zoningFromStore) {
          evidenceProvenance =
            deps?.parcelsStoreProvenance === 'AUTHORITATIVE_CADASTRE'
              ? 'AUTHORITATIVE_CADASTRE'
              : 'DEMO_FIXTURE_CADASTRE';
        }
        const spatial: Record<string, any> = {};
        if (props.isHeritage !== undefined || props.isHeritageGrade1Or2 !== undefined) {
          spatial.isHeritageProtected = Boolean(props.isHeritage ?? props.isHeritageGrade1Or2);
        }
        if (props.heritageGrade !== undefined) spatial.heritageGrade = String(props.heritageGrade);
        if (
          props.isCoastalSetbackZone !== undefined ||
          props.isCoastalSetback !== undefined ||
          props.isCoastalHazardZone !== undefined
        ) {
          spatial.isCoastalSetbackZone = Boolean(
            props.isCoastalSetbackZone ?? props.isCoastalSetback ?? props.isCoastalHazardZone
          );
        }
        if (props.isFloodLineHazard !== undefined || props.isFloodline100Yr !== undefined) {
          spatial.isFloodLineHazard = Boolean(props.isFloodLineHazard ?? props.isFloodline100Yr);
        }
        if (
          props.hasRoadReservation !== undefined ||
          props.hasRoadReserveRestriction !== undefined
        ) {
          spatial.hasRoadReserveRestriction = Boolean(
            props.hasRoadReservation ?? props.hasRoadReserveRestriction
          );
        }
        if (props.hasCriticalInfrastructureMoratorium !== undefined) {
          spatial.hasCriticalInfrastructureMoratorium = Boolean(
            props.hasCriticalInfrastructureMoratorium
          );
        }
        if (props.hasSewerMoratorium !== undefined) {
          spatial.hasSewerMoratorium = Boolean(props.hasSewerMoratorium);
        }
        const callerContext = body.spatialContext;
        if (
          callerContext === undefined ||
          (callerContext && typeof callerContext === 'object' && !Array.isArray(callerContext))
        ) {
          mergedSpatialContext =
            Object.keys(spatial).length > 0 || callerContext
              ? { ...callerContext, ...spatial }
              : undefined;
        }
      }
    }
  }

  // If still missing siteAreaSqm or baseZoningCode, reject with MISSING_PARCEL_FACTS
  if (siteAreaSqm === undefined || baseZoningCode === undefined) {
    res.status(400).json({
      success: false,
      code: 'MISSING_PARCEL_FACTS',
      error: `Parcel "${cleanSg26}" has no available area and zoning. siteAreaSqm and baseZoningCode must be provided by caller.`,
    });
    return;
  }

  if (
    !Number.isFinite(siteAreaSqm) ||
    siteAreaSqm <= 0 ||
    typeof baseZoningCode !== 'string' ||
    !baseZoningCode.trim()
  ) {
    res.status(400).json({
      success: false,
      code: 'INVALID_SCENARIO_INPUT',
      error: 'A finite positive siteAreaSqm and supported baseZoningCode are required.',
    });
    return;
  }

  let evaluation: OpportunityEvaluationResult;
  try {
    evaluation = OpportunityScoringService.evaluateOpportunity({
      sg26: cleanSg26,
      siteAreaSqm,
      baseZoningCode,
      proposedLandUseClass: body.proposedLandUseClass,
      existingBuiltGfaSqm: body.existingBuiltGfaSqm,
      parkingZone: body.parkingZone,
      transitDistanceM: body.transitDistanceM,
      infrastructureTier: body.infrastructureTier,
      slopePct: body.slopePct,
      synergyTier: body.synergyTier,
      evidenceProvenance,
      provenanceSetByServer: true,
      spatialContext: mergedSpatialContext,
    });
  } catch (err) {
    res.status(400).json({
      success: false,
      code: 'INVALID_SCENARIO_INPUT',
      error: err instanceof Error ? err.message : 'Unable to evaluate supplied scenario.',
    });
    return;
  }

  res.status(200).json({
    success: true,
    data: evaluation,
  });
}
