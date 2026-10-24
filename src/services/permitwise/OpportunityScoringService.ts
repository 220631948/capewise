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
 *   - Enforce Tier 1 statutory hard blocker pre-flight gate capping composite score
 *     at <= 25/100 and setting verdict to STATUTORILY_BLOCKED
 *   - Provide Express route handler with fail-closed Bearer authentication
 *
 * ARCHITECTURE ROLE:
 *   Domain service for PBI-028 (FEAT-PERM-003), currently consumed only by the
 *   authenticated Express API POST /api/permitwise/parcels/:sg26/opportunity-eval.
 *   No Planning Drawer client is connected in this change.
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
import { isValidSg26 } from './DepartureDeltaService';

export type ParkingZone = 'STANDARD' | 'PT1' | 'PT2';
export type InfrastructureTier =
  | 'OPTIMAL'
  | 'ADEQUATE'
  | 'CONSTRAINED'
  | 'CRITICAL_MORATORIUM';
export type SynergyTier = 'HIGH' | 'MODERATE' | 'LOW';

export interface OpportunityEvaluationInput {
  sg26: string;
  siteAreaSqm: number;
  baseZoningCode: string;
  existingBuiltGfaSqm?: number;
  parkingZone?: ParkingZone;
  transitDistanceM?: number;
  infrastructureTier?: InfrastructureTier;
  slopePct?: number;
  synergyTier?: SynergyTier;
  spatialContext?: {
    isHeritageProtected?: boolean;
    isCoastalSetbackZone?: boolean;
    isFloodLineHazard?: boolean;
    hasRoadReserveRestriction?: boolean;
    hasCriticalInfrastructureMoratorium?: boolean;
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
  zoningHeadroom: number;         // 30% weight
  infrastructureCapacity: number; // 25% weight
  transitAccessibility: number;   // 20% weight
  slopeBuildability: number;      // 15% weight
  neighborhoodSynergy: number;    // 10% weight
}

export type OpportunityVerdict =
  | 'HIGH_OPPORTUNITY'
  | 'MODERATE_OPPORTUNITY'
  | 'LOW_OPPORTUNITY'
  | 'POTENTIAL_BLOCKER_REQUIRES_REVIEW';

export interface OpportunityEvaluationResult {
  sg26: string;
  baseZoningCode: string;
  siteAreaSqm: number;
  envelope: StatutoryEnvelope;
  parking: ParkingReliefResult;
  headroom: ZoningHeadroomResult;
  subScores: OpportunitySubScores;
  rawCompositeScore: number;
  opportunityScore: number;
  hasPotentialBlocker: boolean;
  reportedPotentialBlockers: string[];
  verdict: OpportunityVerdict;
  statutoryCitations: string[];
  evaluatedAt: string;
  evidenceStatus: 'USER_SUPPLIED_UNVERIFIED';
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
  public static calculateEnvelope(
    siteAreaSqm: number,
    zoningCode: string
  ): StatutoryEnvelope {
    if (!Number.isFinite(siteAreaSqm) || siteAreaSqm <= 0) {
      throw new Error('siteAreaSqm must be a finite positive number');
    }
    const code = typeof zoningCode === 'string' ? zoningCode.trim().toUpperCase() : '';
    const rules = DMS_2015_RULES_MATRIX[code];
    if (!rules || rules.maxCoveragePct === undefined || rules.maxFloorFactor === undefined || rules.maxHeightM === undefined) {
      throw new Error(`No complete DMS zoning envelope is available for ${code || 'the supplied zoning code'}`);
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
   * Calculates off-street parking bay requirements and PT1/PT2 relief under DMS 2015 Chapter 15.
   */
  public static calculateParkingRelief(
    gfaSqm: number,
    parkingZone: ParkingZone = 'STANDARD',
    transitDistanceM?: number
  ): ParkingReliefResult {
    if (!Number.isFinite(gfaSqm) || gfaSqm < 0) {
      throw new Error('gfaSqm must be a finite nonnegative number');
    }
    // MPBL item 137 / DMS Table 13 defines use-specific requirements. This
    // endpoint has no verified use-class input, so it must not invent a quota.
    const standardBayRequirement = null;

    if (parkingZone === 'PT2') {
      return {
        parkingZone: 'PT2',
        standardBayRequirement,
        reliefFactor: null,
        effectiveBayRequirement: null,
        subScore: 100,
        citation:
          'PT2 area supplied by caller. No bay quota calculated: MPBL item 137 / DMS Table 13 requires a use-specific parking row and a verified PT-area designation.',
      };
    }

    if (parkingZone === 'PT1') {
      return {
        parkingZone: 'PT1',
        standardBayRequirement,
        reliefFactor: null,
        effectiveBayRequirement: null,
        subScore: 75,
        citation:
          'PT1 area supplied by caller. No bay quota calculated: MPBL item 137 / DMS Table 13 requirements vary by use and PT-area designation.',
      };
    }

    // STANDARD Parking Zone
    const isTransitProximate =
      typeof transitDistanceM === 'number' && Number.isFinite(transitDistanceM) && transitDistanceM >= 0 && transitDistanceM <= 500;
    const subScore = isTransitProximate ? 50 : 25;
    const citation = isTransitProximate
      ? 'Caller-supplied transit distance is within the 500m opportunity-score heuristic.'
      : 'Caller-supplied transit distance is outside the 500m opportunity-score heuristic or unavailable.';

    return {
      parkingZone: 'STANDARD',
      standardBayRequirement,
      reliefFactor: null,
      effectiveBayRequirement: standardBayRequirement,
      subScore,
      citation: `${citation} No statutory bay quota calculated: MPBL item 137 / DMS Table 13 is use-specific.`,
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
      maxPermissibleGfaSqm > 0
        ? Math.min(1.0, zoningHeadroomSqm / maxPermissibleGfaSqm)
        : 0;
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
  public static calculateInfrastructureScore(
    tier: InfrastructureTier = 'ADEQUATE'
  ): number {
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
    if (input.existingBuiltGfaSqm !== undefined && (!Number.isFinite(input.existingBuiltGfaSqm) || input.existingBuiltGfaSqm < 0)) {
      throw new Error('existingBuiltGfaSqm must be a finite nonnegative number');
    }
    if (input.transitDistanceM !== undefined && (!Number.isFinite(input.transitDistanceM) || input.transitDistanceM < 0)) {
      throw new Error('transitDistanceM must be a finite nonnegative number');
    }
    if (input.slopePct !== undefined && (!Number.isFinite(input.slopePct) || input.slopePct < 0)) {
      throw new Error('slopePct must be a finite nonnegative number');
    }
    if (input.parkingZone !== undefined && !['STANDARD', 'PT1', 'PT2'].includes(input.parkingZone)) {
      throw new Error('parkingZone must be STANDARD, PT1, or PT2');
    }
    if (input.infrastructureTier !== undefined && !['OPTIMAL', 'ADEQUATE', 'CONSTRAINED', 'CRITICAL_MORATORIUM'].includes(input.infrastructureTier)) {
      throw new Error('infrastructureTier is not supported');
    }
    if (input.synergyTier !== undefined && !['HIGH', 'MODERATE', 'LOW'].includes(input.synergyTier)) {
      throw new Error('synergyTier is not supported');
    }
    if (input.spatialContext !== undefined) {
      if (!input.spatialContext || typeof input.spatialContext !== 'object' || Array.isArray(input.spatialContext)) {
        throw new Error('spatialContext must be an object of caller-reported flags');
      }
      for (const [key, value] of Object.entries(input.spatialContext)) {
        if (!['isHeritageProtected', 'isCoastalSetbackZone', 'isFloodLineHazard', 'hasRoadReserveRestriction', 'hasCriticalInfrastructureMoratorium'].includes(key) || typeof value !== 'boolean') {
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
      input.transitDistanceM
    );

    const slopeScore = OpportunityScoringService.calculateSlopeScore(input.slopePct);
    const infrastructureScore = OpportunityScoringService.calculateInfrastructureScore(
      input.infrastructureTier
    );
    const synergyScore = OpportunityScoringService.calculateSynergyScore(
      input.synergyTier
    );

    const subScores: OpportunitySubScores = {
      zoningHeadroom: headroom.subScore,
      infrastructureCapacity: infrastructureScore,
      transitAccessibility: parking.subScore,
      slopeBuildability: slopeScore,
      neighborhoodSynergy: synergyScore,
    };

    // ADR-0025 MCDA Formulation: 30% Headroom, 25% Infra, 20% Transit, 15% Slope, 10% Synergy
    const rawCompositeScore =
      0.30 * subScores.zoningHeadroom +
      0.25 * subScores.infrastructureCapacity +
      0.20 * subScores.transitAccessibility +
      0.15 * subScores.slopeBuildability +
      0.10 * subScores.neighborhoodSynergy;

    // Evaluate Tier 1 Regulatory Hard Blockers
    const reportedPotentialBlockers: string[] = [];
    const statutoryCitations: string[] = [
      `DMS rules matrix scenario: ${input.baseZoningCode.toUpperCase()} (Coverage: ${envelope.maxCoveragePct}%, Floor Factor: ${envelope.floorFactor}, Height: ${envelope.maxHeightM}m; inputs and matrix version unverified for this parcel)`,
      parking.citation,
    ];

    if (input.spatialContext?.isHeritageProtected) {
      reportedPotentialBlockers.push(
        'HERITAGE_REQUIRES_REVIEW: Caller reported possible heritage protection; the parcel status and applicable restrictions are unverified.'
      );
      statutoryCitations.push(
        'Potential heritage concern reported by caller; confirm applicable NHRA and Heritage Western Cape status from authoritative records.'
      );
    }

    if (input.spatialContext?.isCoastalSetbackZone) {
      reportedPotentialBlockers.push(
        'COASTAL_REQUIRES_REVIEW: Caller reported a possible coastal setback; the parcel status and applicable restrictions are unverified.'
      );
      statutoryCitations.push(
        'Potential coastal concern reported by caller; confirm the applicable NEM:ICMA setback from authoritative records.'
      );
    }

    if (input.spatialContext?.isFloodLineHazard) {
      reportedPotentialBlockers.push(
        'FLOOD_REQUIRES_REVIEW: Caller reported a possible flood hazard; the parcel status and applicable restrictions are unverified.'
      );
      statutoryCitations.push(
        'Potential flood concern reported by caller; confirm hazard mapping, applicable by-law, and development constraints with the responsible authority.'
      );
    }

    if (input.spatialContext?.hasRoadReserveRestriction) {
      reportedPotentialBlockers.push(
        'TITLE_OR_RESERVE_REQUIRES_REVIEW: Caller reported a possible title or road-reserve restriction; the parcel status and legal effect are unverified.'
      );
      statutoryCitations.push(
        'Potential title or road-reserve concern reported by caller; inspect registered title and authoritative reserve records.'
      );
    }

    if (
      input.infrastructureTier === 'CRITICAL_MORATORIUM' ||
      input.spatialContext?.hasCriticalInfrastructureMoratorium
    ) {
      reportedPotentialBlockers.push(
        'INFRASTRUCTURE_REQUIRES_REVIEW: Caller reported a possible service moratorium; current provider status and parcel applicability are unverified.'
      );
      statutoryCitations.push(
        'Potential servicing concern reported by caller; confirm current provider capacity and parcel applicability.'
      );
    }

    const hasPotentialBlocker = reportedPotentialBlockers.length > 0;
    let opportunityScore: number;
    let verdict: OpportunityVerdict;

    if (hasPotentialBlocker) {
      // Scenario cap only: the reported constraint has not been independently verified.
      opportunityScore = Math.min(25, Math.round(rawCompositeScore));
      verdict = 'POTENTIAL_BLOCKER_REQUIRES_REVIEW';
    } else {
      opportunityScore = Math.round(rawCompositeScore);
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
      rawCompositeScore: Math.round(rawCompositeScore * 10) / 10,
      opportunityScore,
      hasPotentialBlocker,
      reportedPotentialBlockers,
      verdict,
      statutoryCitations,
      evaluatedAt: new Date().toISOString(),
      evidenceStatus: 'USER_SUPPLIED_UNVERIFIED',
      limitations: [
        'Parcel area, zoning, overlay, infrastructure, slope, and synergy inputs are supplied by the caller and have not been independently verified.',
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
    typeof authHeader === 'string'
      ? /^Bearer\s+(\S+)$/i.exec(authHeader.trim())?.[1]
      : undefined;

  const middlewareUid = req.auth?.decodedToken?.uid;
  let evaluatorUid =
    typeof middlewareUid === 'string' && middlewareUid.trim()
      ? middlewareUid
      : undefined;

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
  const siteAreaSqm = body.siteAreaSqm;
  const baseZoningCode = body.baseZoningCode;
  if (!Number.isFinite(siteAreaSqm) || siteAreaSqm <= 0 || typeof baseZoningCode !== 'string' || !baseZoningCode.trim()) {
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
    existingBuiltGfaSqm: body.existingBuiltGfaSqm,
    parkingZone: body.parkingZone,
    transitDistanceM: body.transitDistanceM,
    infrastructureTier: body.infrastructureTier,
    slopePct: body.slopePct,
    synergyTier: body.synergyTier,
    spatialContext: body.spatialContext,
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
