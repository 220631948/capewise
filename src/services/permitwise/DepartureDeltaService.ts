/**
 * ============================================================
 * FILE: src/services/permitwise/DepartureDeltaService.ts
 * PURPOSE:
 *   Evaluates architectural building massing proposals against statutory
 *   City of Cape Town Development Management Scheme (DMS 2015) base limits,
 *   computes mathematical departure variances under Section 42(b) of the
 *   Municipal Planning By-Law, and enforces non-negotiable statutory hard
 *   blocker gates (capping feasibility at <= 25/100).
 *
 * RESPONSIBILITIES:
 *   - Resolve statutory envelope limits from DMS 2015 rules matrix
 *   - Calculate absolute and percentage deltas across height, bulk, coverage, and setbacks
 *   - Classify Section 42(b) permanent departure triggers
 *   - Evaluate fatal statutory blockers (Heritage Grade 1/2, Coastal setback, Floodlines, Road reserves)
 *   - Compute weighted multi-criteria departure risk score (0-100) and MPT approval pathway
 *   - Enforce statutory feasibility score capping at <= 25/100 on fatal blockers
 *   - Attach statutory legal advisory notices
 *
 * ARCHITECTURE ROLE:
 *   Core domain service for PermitWise Domain 13 (FEAT-PERM-002, PBI-027).
 *   Consumed by Express API routes (POST /api/permitwise/parcels/:sg26/departure-eval)
 *   and frontend planning drawer DepartureDeltaSimulator component.
 *
 * KEY ELEMENTS:
 *   - DepartureDeltaService: Main service class with static evaluateDepartures()
 *   - ProposedBuildingEnvelope: Client proposal input interface
 *   - DepartureDeltaItem: Dimension-specific delta result interface
 *   - HardBlockerFinding: Fatal statutory impediment record
 *   - DepartureEvaluationResult: Complete structured response contract
 *   - handleDepartureEvaluationRequest, DepartureRouteDeps: Fail-closed API handler and injected dependencies
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (getDmsZoningRules, DmsZoneRules)
 *   - ./PermitFeasibilityService (isValidSg26)
 *
 * DATA FLOW:
 *   Input:  SG26 cadastral parcel code, base zoning code, and ProposedBuildingEnvelope
 *   Output: DepartureEvaluationResult with deltas, blocker gates, and risk scoring
 *
 * CHANGE NOTES:
 *   - Created 2026-10-14 for PBI-027 (FEAT-PERM-002).
 *   - 2026-10-27: Zoning no longer defaults to 'SR1'. An absent zone returns 400
 *     MISSING_PARCEL_FACTS, and a zone the DMS schedule does not carry returns 400
 *     INVALID_SCENARIO_INPUT — previously the latter silently scored against the matrix's
 *     synthetic fallback envelope (25 m height, 75 % coverage), reporting variances against
 *     limits that do not exist.
 *   - Enforces deterministic blocker score capping at <=25 per statutory safety rules.
 *   - Updated 2026-10-15 for PBI-036: Enforces fail-closed Bearer authentication guard on route handler.
 *   - Reuses middleware decoded uid; rejects malformed credentials and verifier
 *     results without a uid. Does not log private parcel/principal associations.
 *
 * AI AGENT NOTES:
 *   - Do not weaken statutory hard blocker gates to artificially elevate scores.
 *   - Preserves CoCT MPBL DMS statutory citations throughout all copy.
 *   - Route handler requires verified Firebase principal (requireAuth() / Bearer token).
 * ============================================================
 */

import { getDmsZoningRules, DmsZoneRules } from './dms2015RulesMatrix';
import { isValidSg26 } from './PermitFeasibilityService';
export { isValidSg26 };

export interface ProposedBuildingEnvelope {
  proposedHeightM: number;
  proposedFloorFactor: number;
  proposedCoveragePct: number;
  proposedStreetSetbackM: number;
  proposedCommonSetbackM: number;
  proposedParkingBays?: number;
  expectedUnits?: number;
}

export interface ParcelSpatialContext {
  areaSqm?: number;
  isHeritage?: boolean;
  heritageGrade?: string | null;
  isCoastalSetback?: boolean;
  isFloodline100Yr?: boolean;
  hasRoadReservation?: boolean;
  isHeritageGrade1Or2?: boolean;
  isCoastalSetbackZone?: boolean;
  is100YrFloodline?: boolean;
  isRoadWideningReserve?: boolean;
}

export type DepartureDimension =
  | 'HEIGHT'
  | 'FLOOR_FACTOR'
  | 'COVERAGE'
  | 'STREET_SETBACK'
  | 'COMMON_SETBACK'
  | 'PARKING';

export interface DepartureDeltaItem {
  dimension: DepartureDimension;
  label: string;
  statutoryLimit: number;
  proposedValue: number;
  unit: string;
  deltaAbs: number;
  deltaPct: number;
  departureRequired: boolean;
  statutoryAuthority: string;
  policyItem: string;
  recommendation: string;
}

export type HardBlockerKey =
  | 'HERITAGE_GRADE_1_OR_2'
  | 'COASTAL_HAZARD_BUFFER'
  | 'STORMWATER_100YR_FLOODLINE'
  | 'STATUTORY_ROAD_RESERVATION';

export interface HardBlockerFinding {
  key: HardBlockerKey;
  name: string;
  statute: string;
  severity: 'FATAL_BLOCKER';
  reason: string;
  active: boolean;
}

export type DepartureRiskCategory =
  | 'LOW'
  | 'MODERATE'
  | 'HIGH'
  | 'SEVERE_BLOCKER';

export interface DepartureEvaluationResult {
  sg26: string;
  zoneCode: string;
  zoneName: string;
  proposedEnvelope: ProposedBuildingEnvelope;
  deltas: DepartureDeltaItem[];
  departuresRequiredCount: number;
  hardBlockers: HardBlockerFinding[];
  fatalBlockerDetected: boolean;
  rawRiskScore: number;
  feasibilityScore: number;
  riskCategory: DepartureRiskCategory;
  approvalPathway: string;
  statutoryDisclaimer: string;
}

const STATUTORY_NOTICE =
  'indicative statutory intelligence based on CoCT DMS 2015. Section 42(b) permanent departures are discretionary decisions made by the Municipal Planning Tribunal (MPT). Hard blocker detections indicate fatal statutory prohibitions requiring specialist legal and town planning verification.';

/**
 * Service evaluating building departures and statutory fatal blocker gates.
 */
export class DepartureDeltaService {
  /**
   * Instance method forwarding to static evaluateDepartures for interface compatibility.
   */
  public evaluateDepartures(
    sg26: string,
    zoneCode: string,
    proposal: ProposedBuildingEnvelope,
    spatialContext?: ParcelSpatialContext
  ): DepartureEvaluationResult {
    return DepartureDeltaService.evaluateDepartures(
      sg26,
      zoneCode,
      proposal,
      spatialContext
    );
  }

  /**
   * Evaluates proposed building massing parameters against statutory DMS 2015 limits.
   */
  public static evaluateDepartures(
    sg26: string,
    zoneCode: string,
    proposal: ProposedBuildingEnvelope,
    spatialContext?: ParcelSpatialContext
  ): DepartureEvaluationResult {
    const rules: DmsZoneRules = getDmsZoningRules(zoneCode);

    // 1. Calculate dimension-by-dimension deltas
    const deltas: DepartureDeltaItem[] = [];

    // Dimension A: Height
    const statHeight = rules.maxHeightM;
    const propHeight = Number(proposal.proposedHeightM) || statHeight;
    const heightDeltaAbs = Number(Math.max(0, propHeight - statHeight).toFixed(2));
    const heightDeltaPct =
      statHeight > 0
        ? Number(((heightDeltaAbs / statHeight) * 100).toFixed(1))
        : 0;
    const heightDeparture = propHeight > statHeight;

    deltas.push({
      dimension: 'HEIGHT',
      label: 'Building Height Ceiling',
      statutoryLimit: statHeight,
      proposedValue: propHeight,
      unit: 'm',
      deltaAbs: heightDeltaAbs,
      deltaPct: heightDeltaPct,
      departureRequired: heightDeparture,
      statutoryAuthority: 'City of Cape Town Municipal Planning By-Law MPBL §42(b)',
      policyItem: `CoCT MPBL Item ${rules.code === 'SR1' ? '22' : '61'} Height Regulations`,
      recommendation: heightDeparture
        ? `Exceeds statutory height by ${heightDeltaAbs}m (+${heightDeltaPct}%). Requires Section 42(b) permanent departure.`
        : 'Compliant within statutory height limit.',
    });

    // Dimension B: Floor Factor (FAR)
    const statFAR = rules.maxFloorFactor;
    const propFAR = Number(proposal.proposedFloorFactor) || statFAR;
    const farDeltaAbs = Number(Math.max(0, propFAR - statFAR).toFixed(2));
    const farDeltaPct =
      statFAR > 0 ? Number(((farDeltaAbs / statFAR) * 100).toFixed(1)) : 0;
    const farDeparture = propFAR > statFAR;

    deltas.push({
      dimension: 'FLOOR_FACTOR',
      label: 'Floor Space Ratio (FAR)',
      statutoryLimit: statFAR,
      proposedValue: propFAR,
      unit: 'factor',
      deltaAbs: farDeltaAbs,
      deltaPct: farDeltaPct,
      departureRequired: farDeparture,
      statutoryAuthority: 'City of Cape Town Municipal Planning By-Law MPBL §42(b)',
      policyItem: 'CoCT MPBL Scheme Regulations Bulk Control',
      recommendation: farDeparture
        ? `Exceeds permissible floor factor by ${farDeltaAbs} (+${farDeltaPct}%). Requires Section 42(b) bulk departure.`
        : 'Floor factor conforms within statutory bulk envelope.',
    });

    // Dimension C: Ground Coverage
    const statCoverage = rules.maxCoveragePct;
    const propCoverage = Number(proposal.proposedCoveragePct) || statCoverage;
    const covDeltaAbs = Number(Math.max(0, propCoverage - statCoverage).toFixed(1));
    const covDeltaPct =
      statCoverage > 0
        ? Number(((covDeltaAbs / statCoverage) * 100).toFixed(1))
        : 0;
    const covDeparture = propCoverage > statCoverage;

    deltas.push({
      dimension: 'COVERAGE',
      label: 'Ground Coverage Maximum',
      statutoryLimit: statCoverage,
      proposedValue: propCoverage,
      unit: '%',
      deltaAbs: covDeltaAbs,
      deltaPct: covDeltaPct,
      departureRequired: covDeparture,
      statutoryAuthority: 'City of Cape Town Municipal Planning By-Law MPBL §42(b)',
      policyItem: 'CoCT MPBL Scheme Regulations Coverage Ceilings',
      recommendation: covDeparture
        ? `Exceeds maximum allowable coverage by ${covDeltaAbs}% (+${covDeltaPct}%). Requires Section 42(b) coverage departure.`
        : 'Ground coverage conforms to permissible limit.',
    });

    // Dimension D: Street Boundary Setback (Relaxation is departure!)
    const statStreetSetback = rules.streetSetbackM ?? 3.5;
    const propStreetSetback =
      proposal.proposedStreetSetbackM !== undefined
        ? Number(proposal.proposedStreetSetbackM)
        : statStreetSetback;
    const streetRelaxationAbs = Number(
      Math.max(0, statStreetSetback - propStreetSetback).toFixed(2)
    );
    const streetRelaxationPct =
      statStreetSetback > 0
        ? Number(((streetRelaxationAbs / statStreetSetback) * 100).toFixed(1))
        : 0;
    const streetDeparture = propStreetSetback < statStreetSetback;

    deltas.push({
      dimension: 'STREET_SETBACK',
      label: 'Street Boundary Building Line',
      statutoryLimit: statStreetSetback,
      proposedValue: propStreetSetback,
      unit: 'm',
      deltaAbs: streetRelaxationAbs,
      deltaPct: streetRelaxationPct,
      departureRequired: streetDeparture,
      statutoryAuthority: 'City of Cape Town Municipal Planning By-Law MPBL §42(b)',
      policyItem: 'CoCT MPBL Street Boundary Setback Regulations',
      recommendation: streetDeparture
        ? `Building line relaxation of ${streetRelaxationAbs}m requested (${streetRelaxationPct}% reduction). Requires Section 42(b) departure.`
        : 'Street building line setback complies with statutory requirements.',
    });

    // Dimension E: Common Boundary Setback (Relaxation is departure!)
    const statCommonSetback = rules.commonSetbackM ?? 3.0;
    const propCommonSetback =
      proposal.proposedCommonSetbackM !== undefined
        ? Number(proposal.proposedCommonSetbackM)
        : statCommonSetback;
    const commonRelaxationAbs = Number(
      Math.max(0, statCommonSetback - propCommonSetback).toFixed(2)
    );
    const commonRelaxationPct =
      statCommonSetback > 0
        ? Number(((commonRelaxationAbs / statCommonSetback) * 100).toFixed(1))
        : 0;
    const commonDeparture = propCommonSetback < statCommonSetback;

    deltas.push({
      dimension: 'COMMON_SETBACK',
      label: 'Common Boundary Building Line',
      statutoryLimit: statCommonSetback,
      proposedValue: propCommonSetback,
      unit: 'm',
      deltaAbs: commonRelaxationAbs,
      deltaPct: commonRelaxationPct,
      departureRequired: commonDeparture,
      statutoryAuthority: 'City of Cape Town Municipal Planning By-Law MPBL §42(b)',
      policyItem: 'CoCT MPBL Common Boundary Setback Regulations',
      recommendation: commonDeparture
        ? `Side/rear building line relaxation of ${commonRelaxationAbs}m requested (${commonRelaxationPct}% reduction). Requires Section 42(b) departure.`
        : 'Common boundary setback complies with statutory requirements.',
    });

    // Dimension F: On-Site Parking Provision
    const units = Math.max(
      1,
      Number(proposal.expectedUnits ?? (proposal as any).proposedUnitsCount) || 1
    );
    const minRatio = rules.parkingRules?.standardRatio ?? 1.0;
    const statParking = Math.ceil(units * minRatio);
    const propParking =
      proposal.proposedParkingBays !== undefined
        ? Number(proposal.proposedParkingBays)
        : statParking;
    const parkingShortfall = Math.max(0, statParking - propParking);
    const parkingDeltaPct =
      statParking > 0
        ? Number(((parkingShortfall / statParking) * 100).toFixed(1))
        : 0;
    const parkingDeparture = propParking < statParking;

    deltas.push({
      dimension: 'PARKING',
      label: 'On-Site Parking Bays',
      statutoryLimit: statParking,
      proposedValue: propParking,
      unit: 'bays',
      deltaAbs: parkingShortfall,
      deltaPct: parkingDeltaPct,
      departureRequired: parkingDeparture,
      statutoryAuthority: 'City of Cape Town Municipal Planning By-Law MPBL §42(b)',
      policyItem: 'CoCT Parking Minimum Standards By-Law',
      recommendation: parkingDeparture
        ? `Shortfall of ${parkingShortfall} bay(s) (${parkingDeltaPct}% deficit). Requires Section 42(b) parking departure or PT1/PT2 overlay verification.`
        : 'On-site parking provision meets or exceeds municipal requirement.',
    });

    const departuresRequiredCount = deltas.filter(
      (d) => d.departureRequired
    ).length;

    // 2. Evaluate Hard Regulatory Blocker Pre-Flight Gate
    const hardBlockers = this.evaluateHardBlockers(spatialContext);
    const fatalBlockerDetected = hardBlockers.some((b) => b.active);

    // 3. Multi-Criteria Risk Scoring (MCDA)
    // Sub-risks (0–100):
    const heightRisk = Math.min(100, Math.round(heightDeltaPct * 1.5));
    const bulkRisk = Math.min(100, Math.round(farDeltaPct * 1.5));
    const setbackRisk = Math.min(
      100,
      Math.round(((streetRelaxationPct + commonRelaxationPct) / 2) * 1.2)
    );
    const parkingRisk = Math.min(100, Math.round(parkingDeltaPct * 1.2));

    // Weighted composite risk: Height 30%, Bulk 30%, Setbacks 25%, Parking 15%
    const rawRiskScore = Math.min(
      100,
      Math.round(
        heightRisk * 0.3 +
          bulkRisk * 0.3 +
          setbackRisk * 0.25 +
          parkingRisk * 0.15
      )
    );

    // Baseline feasibility is inverse of risk:
    let feasibilityScore = Math.max(0, 100 - rawRiskScore);

    let riskCategory: DepartureRiskCategory;
    let approvalPathway: string;

    if (fatalBlockerDetected) {
      // Deterministic Hard Blocker Capping: max 25/100
      feasibilityScore = Math.min(feasibilityScore, 25);
      riskCategory = 'SEVERE_BLOCKER';
      approvalPathway =
        'Statutorily Prohibited — Mandatory Fatal Blocker Impeding Development';
    } else if (rawRiskScore > 55 || departuresRequiredCount >= 3) {
      riskCategory = 'HIGH';
      approvalPathway =
        'Contested Municipal Planning Tribunal (MPT) Review & Public Advertising';
    } else if (rawRiskScore > 25 || departuresRequiredCount >= 1) {
      riskCategory = 'MODERATE';
      approvalPathway =
        'Standard Section 42(b) Departure with Affected Neighbor Notification';
    } else {
      riskCategory = 'LOW';
      approvalPathway =
        'Conforms to Permissible Rights — Administrative Clearance';
    }

    return {
      sg26,
      zoneCode: rules.code,
      zoneName: rules.name,
      proposedEnvelope: proposal,
      deltas,
      departuresRequiredCount,
      hardBlockers,
      fatalBlockerDetected,
      rawRiskScore,
      feasibilityScore,
      riskCategory,
      approvalPathway,
      statutoryDisclaimer: STATUTORY_NOTICE,
    };
  }

  /**
   * Deterministic evaluation of statutory fatal blocker gates.
   */
  public static evaluateHardBlockers(
    context?: ParcelSpatialContext
  ): HardBlockerFinding[] {
    const blockers: HardBlockerFinding[] = [];

    // Blocker 1: Heritage Grade 1 or 2 Prohibitions
    const isHeritageFatal = Boolean(
      (context?.isHeritage &&
        (context?.heritageGrade === 'Grade 1' ||
          context?.heritageGrade === 'Grade 2' ||
          context?.heritageGrade === '1' ||
          context?.heritageGrade === '2')) ||
        context?.isHeritageGrade1Or2
    );
    blockers.push({
      key: 'HERITAGE_GRADE_1_OR_2',
      name: 'Provincial / National Heritage Site (Grade 1/2)',
      statute: 'National Heritage Resources Act (Act 25 of 1999)',
      severity: 'FATAL_BLOCKER',
      reason:
        'Erf intersects a declared National or Provincial Heritage Site. Demolition, alteration, or vertical massing is strictly prohibited without ministerial heritage consent.',
      active: isHeritageFatal,
    });

    // Blocker 2: Coastal Setback High Risk Buffer
    const isCoastalFatal = Boolean(
      context?.isCoastalSetback || context?.isCoastalSetbackZone
    );
    blockers.push({
      key: 'COASTAL_HAZARD_BUFFER',
      name: 'High Risk Coastal Hazard Setback Line',
      statute:
        'National Environmental Management: Integrated Coastal Management Act 24 of 2008',
      severity: 'FATAL_BLOCKER',
      reason:
        'Erf lies seaward of the Coastal Protection Setback Line. Permanent building footprint expansion is prohibited due to storm surge and coastal erosion vulnerability.',
      active: isCoastalFatal,
    });

    // Blocker 3: 1:100 Year Stormwater Flood Hazard Corridor
    const isFloodFatal = Boolean(
      context?.isFloodline100Yr || context?.is100YrFloodline
    );
    blockers.push({
      key: 'STORMWATER_100YR_FLOODLINE',
      name: '1:100 Year Stormwater Hazard Corridor',
      statute:
        'City of Cape Town Stormwater Management By-Law (2020 Amendment)',
      severity: 'FATAL_BLOCKER',
      reason:
        'Cadastral boundary intersects the official 1:100 year flood hazard line. Habitable floor space and basement excavations are statutorily prohibited below design flood level.',
      active: isFloodFatal,
    });

    // Blocker 4: Gazetted Transport Road Widening Reservation
    const isRoadFatal = Boolean(
      context?.hasRoadReservation || context?.isRoadWideningReserve
    );
    blockers.push({
      key: 'STATUTORY_ROAD_RESERVATION',
      name: 'Statutory Transport Road Reserve Widening',
      statute: 'Roads Ordinance 19 of 1976 and CoCT Transport By-Law',
      severity: 'FATAL_BLOCKER',
      reason:
        'A gazetted public road reservation traverses the site boundary, requiring uncompensated land surrender prior to building plan approval.',
      active: isRoadFatal,
    });

    return blockers;
  }
}

export interface DepartureRouteDeps {
  verifyToken?: (token: string) => Promise<any>;
  adminApp?: any;
  parcelsStore?: any[];
}

/**
 * Express route handler for POST /api/permitwise/parcels/:sg26/departure-eval.
 */
export async function handleDepartureEvaluationRequest(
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
  deps?: DepartureRouteDeps
): Promise<void> {
  try {
    const rawSg26 = req.params.sg26 || '';
    if (!isValidSg26(rawSg26)) {
      res.status(400).json({
        success: false,
        error:
          'Invalid SG26 cadastral key. Expected 18-26 alphanumeric characters (e.g. C01600070000102900000).',
        code: 'INVALID_SG26_CODE',
      });
      return;
    }

    const cleanSg26 = rawSg26.trim().toUpperCase();

    // Fail-closed Bearer authentication guard
    const authHeader = req.headers?.authorization ?? req.headers?.Authorization;
    const bearerToken = typeof authHeader === 'string'
      ? /^Bearer\s+(\S+)$/i.exec(authHeader.trim())?.[1]
      : undefined;

    const middlewareUid = req.auth?.decodedToken?.uid;
    let evaluatorUid = typeof middlewareUid === 'string' && middlewareUid.trim()
      ? middlewareUid
      : undefined;

    if (!evaluatorUid) {
      if (!bearerToken) {
        res.status(401).json({
          success: false,
          error: 'Authentication required. Missing or malformed Bearer authorization token.',
          code: 'UNAUTHENTICATED',
        });
        return;
      }

      if (deps?.verifyToken) {
        try {
          const user = await deps.verifyToken(bearerToken);
          if (typeof user?.uid !== 'string' || !user.uid.trim()) {
            res.status(401).json({
              success: false,
              error: 'Invalid or expired Bearer authentication token',
              code: 'UNAUTHENTICATED',
            });
            return;
          }
          evaluatorUid = user.uid;
        } catch (_err) {
          res.status(401).json({
            success: false,
            error: 'Invalid or expired Bearer authentication token',
            code: 'UNAUTHENTICATED',
          });
          return;
        }
      } else if (deps?.adminApp) {
        try {
          const decoded = await deps.adminApp.auth().verifyIdToken(bearerToken);
          if (typeof decoded?.uid !== 'string' || !decoded.uid.trim()) {
            res.status(401).json({
              success: false,
              error: 'Invalid or expired Bearer authentication token',
              code: 'UNAUTHENTICATED',
            });
            return;
          }
          evaluatorUid = decoded.uid;
        } catch (_err) {
          res.status(401).json({
            success: false,
            error: 'Invalid or expired Bearer authentication token',
            code: 'UNAUTHENTICATED',
          });
          return;
        }
      } else {
        // Token was supplied, but auth dependencies are unconfigured/unavailable
        res.status(500).json({
          success: false,
          error: 'Auth provider unavailable. Verification dependencies not configured.',
          code: 'AUTH_PROVIDER_UNAVAILABLE',
        });
        return;
      }
    }
    const body = req.body || {};

    const rawProposal = body.proposal || body;
    // An absent zoning code is never defaulted to a real DMS zone: a departure delta
    // computed against a fabricated zone would report variances the scheme does not require.
    const asZone = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
    let zoningCode: string | undefined =
      asZone(body.zoneCode) || asZone(body.zoning) || asZone(rawProposal.zoneCode) || undefined;
    let spatialContext: ParcelSpatialContext = body.spatialContext || {};

    if (deps?.parcelsStore && Array.isArray(deps.parcelsStore)) {
      const match = deps.parcelsStore.find(
        (p: any) =>
          p.id === cleanSg26 ||
          p.sg26Code === cleanSg26 ||
          cleanSg26.includes(String(p.erfNumber))
      );
      if (match) {
        if (!zoningCode) {
          zoningCode = asZone(match.zoning) || asZone(match.zoningCategory);
        }
        spatialContext = {
          areaSqm: match.areaSqm ? Number(match.areaSqm) : spatialContext.areaSqm,
          isHeritage: match.isHeritage !== undefined ? match.isHeritage : spatialContext.isHeritage,
          heritageGrade: match.heritageGrade || spatialContext.heritageGrade,
          isCoastalSetback: match.isCoastalSetback !== undefined ? match.isCoastalSetback : spatialContext.isCoastalSetback,
          isFloodline100Yr: match.isFloodline100Yr !== undefined ? match.isFloodline100Yr : spatialContext.isFloodline100Yr,
          hasRoadReservation: match.hasRoadReservation !== undefined ? match.hasRoadReservation : spatialContext.hasRoadReservation,
        };
      }
    }

    if (!zoningCode) {
      res.status(400).json({
        success: false,
        code: 'MISSING_PARCEL_FACTS',
        error: `Zoning code for parcel "${cleanSg26}" is not available. Supply a zoning code explicitly, or select a parcel indexed with a DMS zoning code.`,
      });
      return;
    }

    // A zone the DMS matrix does not carry would otherwise be scored against the
    // matrix's synthetic fallback envelope (25 m height, 75 % coverage), reporting
    // variances against limits that do not exist. Refuse rather than invent them.
    if (getDmsZoningRules(zoningCode).category === 'OTHER') {
      res.status(400).json({
        success: false,
        code: 'INVALID_SCENARIO_INPUT',
        error: `Zoning code "${zoningCode}" is not recognised in the CoCT DMS 2015 scheme schedule and cannot be evaluated. Confirm the zone on the municipal scheme map.`,
      });
      return;
    }

    const proposal: ProposedBuildingEnvelope = {
      proposedHeightM: Number(rawProposal.proposedHeightM) || 0,
      proposedFloorFactor: Number(rawProposal.proposedFloorFactor) || 0,
      proposedCoveragePct: Number(rawProposal.proposedCoveragePct) || 0,
      proposedStreetSetbackM: Number(rawProposal.proposedStreetSetbackM) || 0,
      proposedCommonSetbackM: Number(rawProposal.proposedCommonSetbackM) || 0,
      proposedParkingBays: rawProposal.proposedParkingBays !== undefined ? Number(rawProposal.proposedParkingBays) : undefined,
      expectedUnits: rawProposal.expectedUnits !== undefined ? Number(rawProposal.expectedUnits) : undefined,
    };

    const evaluation = DepartureDeltaService.evaluateDepartures(
      cleanSg26,
      zoningCode,
      proposal,
      spatialContext
    );

    res.json({
      success: true,
      data: evaluation,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Departure evaluation failed',
      code: 'INTERNAL_ERROR',
    });
  }
}
