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
 *   - ./sg26 (isValidSg26)
 *   - ./permitwiseRouteAuth (resolvePermitwiseRouteAuth)
 *   - ./permitwiseRouteHelpers (validatePermitwiseSg26Param, findParcelInStore, sendMissingParcelFactsResponse)
 *   - ./StatutoryHardBlockerService (StatutoryHardBlockerService)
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

import {
  getDmsZoningRules,
  DmsZoneRules,
  ParkingZone,
  ProposedLandUseClass,
  DMS_ITEM_137_CITATION,
  SUPPORTED_LAND_USE_CLASSES,
  GLA_BASED_LAND_USE_CLASSES,
  calculateDmsItem137Parking,
} from './dms2015RulesMatrix';
import {
  PtOverlayLookupService,
  extractParcelCoordinates,
  type ParkingZoneProvenance,
  type PtOverlayLookupInput,
  type PtOverlayLookupOptions,
  type PtOverlayResolution,
} from './PtOverlayLookupService';
import { isValidSg26 } from './sg26';
import { resolvePermitwiseRouteAuth } from './permitwiseRouteAuth';
import {
  validatePermitwiseSg26Param,
  findParcelInStore,
  sendMissingParcelFactsResponse,
} from './permitwiseRouteHelpers';
import {
  StatutoryHardBlockerService,
  type BlockerEvidenceStatus,
  type ProposalContext,
  type SubScreenerAdapters,
} from './StatutoryHardBlockerService';
import {
  PermitWiseScreeningOrchestrator,
  isAttestedSpatialEvidence,
  type AttestedSpatialEvidence,
} from './PermitWiseScreeningOrchestrator';
import { getStatutoryCitation } from './statutoryCitationRegistry';
export { isValidSg26 };
export type { ParkingZone, ProposedLandUseClass, ParkingZoneProvenance };

export class MissingParcelFactsError extends Error {
  public readonly code = 'MISSING_PARCEL_FACTS' as const;
  constructor(message: string) {
    super(message);
    this.name = 'MissingParcelFactsError';
  }
}

export class InvalidScenarioInputError extends Error {
  public readonly code = 'INVALID_SCENARIO_INPUT' as const;
  constructor(message: string) {
    super(message);
    this.name = 'InvalidScenarioInputError';
  }
}

export interface ProposedBuildingEnvelope {
  proposedHeightM: number;
  proposedFloorFactor: number;
  proposedCoveragePct: number;
  proposedStreetSetbackM?: number;
  proposedCommonSetbackM?: number;
  proposedParkingBays?: number;
  expectedUnits?: number;
  proposedGlaSqm?: number;
  proposedLandUseClass?: ProposedLandUseClass;
  parkingZone?: ParkingZone;
}

export interface ParcelSpatialContext {
  areaSqm?: number;
  coordinates?: [number, number] | null;
  parkingZone?: ParkingZone;
  parkingZoneProvenance?: ParkingZoneProvenance;
  parkingAdvisoryNotice?: string;
  provenanceSetByServer?: boolean;
  isHeritage?: boolean;
  heritageGrade?: string | null;
  isCoastalSetback?: boolean;
  isCoastalHazardZone?: boolean;
  isFloodline100Yr?: boolean;
  isFloodLineHazard?: boolean;
  hasRoadReservation?: boolean;
  isHeritageGrade1Or2?: boolean;
  isCoastalSetbackZone?: boolean;
  is100YrFloodline?: boolean;
  isRoadWideningReserve?: boolean;
  hasCriticalInfrastructureMoratorium?: boolean;
  infrastructureTier?: string;
  isProtectedNatureReserve?: boolean;
  evidenceProvenance?: BlockerEvidenceStatus;
  subScreeners?: SubScreenerAdapters;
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
  ratioFormula?: string;
  parkingZone?: ParkingZone;
  parkingZoneProvenance?: ParkingZoneProvenance;
}

export type HardBlockerKey =
  | 'HERITAGE_GRADE_1_OR_2'
  | 'COASTAL_HAZARD_BUFFER'
  | 'STORMWATER_100YR_FLOODLINE'
  | 'STATUTORY_ROAD_RESERVATION'
  | 'INFRASTRUCTURE_SEWER_MORATORIUM_FATAL'
  | 'PROTECTED_NATURE_RESERVE';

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
  parkingZone: ParkingZone;
  parkingZoneProvenance: ParkingZoneProvenance;
  parkingRatioFormula: string;
  parkingAdvisoryNotice?: string;
  deltas: DepartureDeltaItem[];
  departuresRequiredCount: number;
  hardBlockers: HardBlockerFinding[];
  fatalBlockerDetected: boolean;
  rawRiskScore: number;
  effectiveRiskScore: number;
  feasibilityScore: number;
  riskCategory: DepartureRiskCategory;
  approvalPathway: string;
  statutoryDisclaimer: string;
}

const STATUTORY_NOTICE =
  'indicative statutory intelligence based on CoCT DMS 2015. Section 42(b) permanent departures are discretionary decisions made by the Municipal Planning Tribunal (MPT). Hard blocker detections indicate fatal statutory prohibitions requiring specialist legal and town planning verification.';

export interface ParkingSpatialContextOverrides {
  areaSqm?: number;
  parkingZone?: ParkingZone;
  parkingZoneProvenance?: ParkingZoneProvenance;
  parkingAdvisoryNotice?: string;
  provenanceSetByServer?: boolean;
}

export type DepartureSpatialContextInput =
  | ParcelSpatialContext
  | (AttestedSpatialEvidence & ParkingSpatialContextOverrides);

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
    spatialContext?: DepartureSpatialContextInput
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
    spatialContext?: DepartureSpatialContextInput
  ): DepartureEvaluationResult {
    const rules: DmsZoneRules = getDmsZoningRules(zoneCode);

    // Fail closed if the zone lacks explicit DMS 2015 height or parking rules
    if (
      !rules ||
      rules.category === 'OTHER' ||
      !rules.heightItemReference ||
      !rules.parkingRules ||
      rules.maxHeightM === undefined ||
      rules.maxFloorFactor === undefined ||
      rules.maxCoveragePct === undefined
    ) {
      throw new InvalidScenarioInputError(
        `Zoning code "${zoneCode}" lacks explicit DMS 2015 heightItemReference or parkingRules and cannot be evaluated.`
      );
    }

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
      statutoryAuthority: getStatutoryCitation('MPBL_SECTION_42_B_DEPARTURE').fullCitation,
      policyItem: `${rules.heightItemReference} Height Regulations`,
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
      statutoryAuthority: getStatutoryCitation('MPBL_SECTION_42_B_DEPARTURE').fullCitation,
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
      statutoryAuthority: getStatutoryCitation('MPBL_SECTION_42_B_DEPARTURE').fullCitation,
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
      statutoryAuthority: getStatutoryCitation('MPBL_SECTION_42_B_DEPARTURE').fullCitation,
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
      statutoryAuthority: getStatutoryCitation('MPBL_SECTION_42_B_DEPARTURE').fullCitation,
      policyItem: 'CoCT MPBL Common Boundary Setback Regulations',
      recommendation: commonDeparture
        ? `Side/rear building line relaxation of ${commonRelaxationAbs}m requested (${commonRelaxationPct}% reduction). Requires Section 42(b) departure.`
        : 'Common boundary setback complies with statutory requirements.',
    });

    // Dimension F: On-Site Parking Provision (CoCT MPBL Schedule 3 (DMS) Chapter 15, Item 137)
    const landUseClass: ProposedLandUseClass =
      proposal.proposedLandUseClass ?? rules.parkingRules.defaultLandUseClass;
    if (!SUPPORTED_LAND_USE_CLASSES.includes(landUseClass)) {
      throw new InvalidScenarioInputError(
        `Unsupported proposedLandUseClass "${String(landUseClass)}" for DMS Item 137 parking calculation.`
      );
    }

    const parkingZone: ParkingZone =
      proposal.parkingZone ?? spatialContext?.parkingZone ?? 'STANDARD';
    if (!['STANDARD', 'PT1', 'PT2'].includes(parkingZone)) {
      throw new InvalidScenarioInputError(
        `Unsupported parkingZone "${String(parkingZone)}". Expected STANDARD, PT1, or PT2.`
      );
    }

    // Authority is never self-declarable by direct callers without server verification
    const parkingZoneProvenance: ParkingZoneProvenance =
      spatialContext?.parkingZoneProvenance === 'AUTHORITATIVE_OVERLAY' &&
      !spatialContext?.provenanceSetByServer
        ? 'CALLER_SUPPLIED'
        : spatialContext?.parkingZoneProvenance ?? 'CALLER_SUPPLIED';

    const parkingAdvisoryNotice =
      spatialContext?.parkingAdvisoryNotice ??
      (parkingZoneProvenance !== 'AUTHORITATIVE_OVERLAY'
        ? `Parking regime (${parkingZone}) is unverified (${parkingZoneProvenance}); confirm against the CoCT PT1/PT2 overlay.`
        : undefined);

    const requiresGlaInput =
      GLA_BASED_LAND_USE_CLASSES.includes(landUseClass) &&
      (rules.category === 'COMMERCIAL' ||
        rules.category === 'MIXED_USE' ||
        rules.category === 'INDUSTRIAL' ||
        proposal.proposedLandUseClass !== undefined);

    let effectiveGlaSqm: number | undefined;
    if (
      proposal.proposedGlaSqm !== undefined &&
      Number.isFinite(proposal.proposedGlaSqm) &&
      proposal.proposedGlaSqm > 0
    ) {
      effectiveGlaSqm = Number(proposal.proposedGlaSqm);
    } else if (
      spatialContext?.areaSqm !== undefined &&
      Number.isFinite(spatialContext.areaSqm) &&
      spatialContext.areaSqm > 0
    ) {
      effectiveGlaSqm = Number(spatialContext.areaSqm) * propFAR;
    }

    if (requiresGlaInput && effectiveGlaSqm === undefined) {
      throw new MissingParcelFactsError(
        `Cannot compute DMS Chapter 15 Item 137 parking for ${rules.code} (${landUseClass}): supply proposedGlaSqm or parcel areaSqm.`
      );
    }

    const rawUnits = proposal.expectedUnits ?? (proposal as any).proposedUnitsCount;
    const units =
      rawUnits !== undefined && Number.isFinite(Number(rawUnits)) && Number(rawUnits) > 0
        ? Math.floor(Number(rawUnits))
        : 1;

    const dmsParking = calculateDmsItem137Parking({
      landUseClass,
      parkingZone,
      siteAreaSqm: spatialContext?.areaSqm,
      glaSqm: effectiveGlaSqm,
      units,
      zoneCode: rules.code,
    });

    const statParking = dmsParking.effectiveBayRequirement;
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
      statutoryAuthority: getStatutoryCitation('MPBL_SECTION_42_B_DEPARTURE').fullCitation,
      policyItem: DMS_ITEM_137_CITATION,
      ratioFormula: dmsParking.ratioFormula,
      parkingZone,
      parkingZoneProvenance,
      recommendation: parkingDeparture
        ? `Shortfall of ${parkingShortfall} bay(s) (${parkingDeltaPct}% deficit) under ${dmsParking.ratioFormula} [${parkingZone} · ${parkingZoneProvenance}]. Requires Section 42(b) parking departure or verified PT1/PT2 overlay relief.`
        : `On-site parking provision meets or exceeds municipal requirement (${dmsParking.ratioFormula}; ${parkingZone} · ${parkingZoneProvenance}).`,
    });

    const departuresRequiredCount = deltas.filter(
      (d) => d.departureRequired
    ).length;

    // 2. Evaluate Hard Regulatory Blocker Pre-Flight Gate
    const densityProposal: ProposalContext = {
      additionalUnits:
        proposal.expectedUnits !== undefined ? Number(proposal.expectedUnits) : 1,
      additionalFar: farDeltaAbs,
    };
    const hardBlockers = this.evaluateHardBlockers(spatialContext, densityProposal);
    const fatalBlockerDetected = hardBlockers.some((b) => b.active);

    // 3. Multi-Criteria Risk Scoring (MCDA)
    // Sub-risks (0–100):
    const heightRisk = Math.min(100, Math.round(heightDeltaPct * 1.5));
    const bulkRisk = Math.min(100, Math.round(farDeltaPct * 1.5));
    const coverageRisk = Math.min(100, Math.round(covDeltaPct * 1.5));
    const setbackRisk = Math.min(
      100,
      Math.round(((streetRelaxationPct + commonRelaxationPct) / 2) * 1.2)
    );
    const parkingRisk = Math.min(100, Math.round(parkingDeltaPct * 1.2));

    // Weighted composite risk: Height 25%, Bulk 25%, Coverage 15%, Setbacks 20%, Parking 15%
    const rawRiskScore = Math.min(
      100,
      Math.round(
        heightRisk * 0.25 +
          bulkRisk * 0.25 +
          coverageRisk * 0.15 +
          setbackRisk * 0.2 +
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

    // Metric separation (QDR-086): rawRiskScore stays the envelope-variance score; a detected
    // fatal blocker pins effectiveRiskScore to 100 so a conforming envelope cannot mask it.
    const effectiveRiskScore = fatalBlockerDetected ? 100 : rawRiskScore;

    return {
      sg26,
      zoneCode: rules.code,
      zoneName: rules.name,
      proposedEnvelope: proposal,
      parkingZone,
      parkingZoneProvenance,
      parkingRatioFormula: dmsParking.ratioFormula,
      ...(parkingAdvisoryNotice ? { parkingAdvisoryNotice } : {}),
      deltas,
      departuresRequiredCount,
      hardBlockers,
      fatalBlockerDetected,
      rawRiskScore,
      effectiveRiskScore,
      feasibilityScore,
      riskCategory,
      approvalPathway,
      statutoryDisclaimer: STATUTORY_NOTICE,
    };
  }

  /**
   * Deterministic evaluation of statutory fatal blocker gates.
   *
   * Single source of truth (QDR-086): delegates to StatutoryHardBlockerService so the
   * departure simulator and the statutory gate can never disagree about what blocks a site.
   * Only FATAL_BLOCKER findings are returned; conditional gates are reported through
   * StatutoryHardBlockerService.evaluate() directly.
   */
  public static evaluateHardBlockers(
    context?: ParcelSpatialContext | AttestedSpatialEvidence,
    proposal?: ProposalContext
  ): HardBlockerFinding[] {
    const effectiveProposal: ProposalContext = proposal ?? { additionalUnits: 1 };

    const assessment = isAttestedSpatialEvidence(context)
      ? StatutoryHardBlockerService.evaluate(
          context.sg26,
          context.spatialContext,
          effectiveProposal
        )
      : StatutoryHardBlockerService.evaluate(
          '',
          {
            isHeritageProtected: context?.isHeritage,
            isHeritageGrade1Or2: context?.isHeritageGrade1Or2,
            heritageGrade: context?.heritageGrade ?? undefined,
            // Keep 100m Coastal Protection Zone (isCoastalSetbackZone) strictly
            // separate from fatal High-Risk Coastal Hazard (isCoastalHazardZone).
            isCoastalHazardZone: context?.isCoastalHazardZone ?? context?.isCoastalSetback,
            isCoastalSetbackZone: context?.isCoastalSetbackZone,
            isFloodLineHazard:
              context?.isFloodLineHazard ?? context?.isFloodline100Yr ?? context?.is100YrFloodline,
            hasRoadReservation: context?.hasRoadReservation ?? context?.isRoadWideningReserve,
            hasCriticalInfrastructureMoratorium: context?.hasCriticalInfrastructureMoratorium,
            infrastructureTier: context?.infrastructureTier,
            isProtectedNatureReserve: context?.isProtectedNatureReserve,
            evidenceProvenance: context?.evidenceProvenance,
            subScreeners: context?.subScreeners,
          },
          effectiveProposal
        );

    return assessment.findings
      .filter((finding) => finding.severity === 'FATAL_BLOCKER')
      .map((finding) => ({
        // The canonical evaluator emits a fixed key set; HardBlockerKey narrows it.
        key: finding.key as HardBlockerKey,
        name: finding.name,
        statute: finding.statute,
        severity: 'FATAL_BLOCKER' as const,
        reason: finding.reason,
        active: finding.active,
      }));
  }
}

import type { Auth } from 'firebase-admin/auth';

export interface DepartureRouteDeps {
  verifyToken?: (token: string) => Promise<any>;
  adminAuth?: Auth | null;
  orchestrator?: PermitWiseScreeningOrchestrator;
  parcelsStore?: any[];
  parcelsStoreProvenance?: 'AUTHORITATIVE_CADASTRE' | 'DEMO_FIXTURE_CADASTRE' | 'USER_SUPPLIED_UNVERIFIED';
  ptOverlayLookup?: (
    input: PtOverlayLookupInput,
    options?: PtOverlayLookupOptions
  ) => Promise<PtOverlayResolution>;
  fetchImpl?: typeof fetch;
  enableLivePtLookup?: boolean;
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
    const sg26Result = validatePermitwiseSg26Param(req, res);
    if (!sg26Result.ok) return;
    const cleanSg26 = sg26Result.sg26;

    // Fail-closed Bearer authentication guard
    const auth = await resolvePermitwiseRouteAuth(req, res, deps, {
      mode: 'required',
    });
    if (!auth.ok) return;
    const body = req.body || {};

    const rawProposal = body.proposal || body;
    // An absent zoning code is never defaulted to a real DMS zone: a departure delta
    // computed against a fabricated zone would report variances the scheme does not require.
    const asZone = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
    let zoningCode: string | undefined =
      asZone(body.zoneCode) || asZone(body.zoning) || asZone(rawProposal.zoneCode) || undefined;
    // Assemble immutable AttestedSpatialEvidence via PermitWiseScreeningOrchestrator
    const orchestrator =
      deps?.orchestrator ??
      PermitWiseScreeningOrchestrator.fromParcelStore(deps?.parcelsStore, {
        defaultMatchMode: 'legacyErfFallback',
        storeProvenance: deps?.parcelsStoreProvenance,
      });
    const evidence = await orchestrator.screenParcel(cleanSg26, {
      userSpatialContext: body.spatialContext,
      matchMode: 'legacyErfFallback',
    });

    const match = findParcelInStore(deps?.parcelsStore, cleanSg26, 'legacyErfFallback');
    if (!zoningCode && evidence.zoningCode) {
      zoningCode = asZone(evidence.zoningCode);
    }
    if (!zoningCode && match) {
      zoningCode = asZone(match.zoning) || asZone(match.zoningCategory) || undefined;
    }

    const bodySpatialContext: ParcelSpatialContext =
      body.spatialContext && typeof body.spatialContext === 'object' ? body.spatialContext : {};

    const parseOptionalFinite = (val: unknown): number | undefined => {
      if (val === undefined || val === null || val === '') return undefined;
      const num = Number(val);
      return Number.isFinite(num) ? num : undefined;
    };

    const rawAreaCandidates = [
      evidence.areaSqm,
      match?.areaSqm,
      match?.extentM2,
      bodySpatialContext.areaSqm,
      body.areaSqm,
      body.siteAreaSqm,
    ];
    let effectiveAreaSqm: number | undefined;
    for (const candidate of rawAreaCandidates) {
      const parsed = parseOptionalFinite(candidate);
      if (parsed !== undefined && parsed > 0) {
        effectiveAreaSqm = parsed;
        break;
      }
    }

    if (!zoningCode) {
      sendMissingParcelFactsResponse(
        res,
        `Zoning code for parcel "${cleanSg26}" is not available. Supply a zoning code explicitly, or select a parcel indexed with a DMS zoning code.`
      );
      return;
    }

    // A zone the DMS matrix does not carry, or one lacking explicit height or parking
    // rules, must fail closed rather than score against synthetic fallback limits.
    const resolvedRules = getDmsZoningRules(zoningCode);
    if (
      resolvedRules.category === 'OTHER' ||
      !resolvedRules.heightItemReference ||
      !resolvedRules.parkingRules
    ) {
      res.status(400).json({
        success: false,
        code: 'INVALID_SCENARIO_INPUT',
        error: `Zoning code "${zoningCode}" is not recognised in the CoCT DMS 2015 scheme schedule or lacks explicit height/parking rules and cannot be evaluated. Confirm the zone on the municipal scheme map.`,
      });
      return;
    }

    const rawParkingZone = rawProposal.parkingZone ?? body.parkingZone ?? bodySpatialContext.parkingZone;
    if (rawParkingZone !== undefined && !['STANDARD', 'PT1', 'PT2'].includes(String(rawParkingZone).toUpperCase())) {
      res.status(400).json({
        success: false,
        code: 'INVALID_SCENARIO_INPUT',
        error: `Unsupported parkingZone "${String(rawParkingZone)}". Expected STANDARD, PT1, or PT2.`,
      });
      return;
    }

    const resolvePt = deps?.ptOverlayLookup ?? PtOverlayLookupService.resolve;
    const ptResolution = await resolvePt(
      {
        callerParkingZone:
          rawParkingZone !== undefined ? (String(rawParkingZone).toUpperCase() as ParkingZone) : undefined,
        parcelRecord: match,
        parcelsStoreProvenance: deps?.parcelsStoreProvenance,
        coordinates: extractParcelCoordinates(match, body.coordinates ?? bodySpatialContext.coordinates),
      },
      {
        fetchImpl: deps?.fetchImpl,
        enableLiveLookup: deps?.enableLivePtLookup,
      }
    );

    const rawGla = rawProposal.proposedGlaSqm ?? body.proposedGlaSqm;
    const rawLandUse = rawProposal.proposedLandUseClass ?? body.proposedLandUseClass;

    const proposal: ProposedBuildingEnvelope = {
      proposedHeightM: Number(rawProposal.proposedHeightM) || 0,
      proposedFloorFactor: Number(rawProposal.proposedFloorFactor) || 0,
      proposedCoveragePct: Number(rawProposal.proposedCoveragePct) || 0,
      proposedStreetSetbackM: parseOptionalFinite(rawProposal.proposedStreetSetbackM),
      proposedCommonSetbackM: parseOptionalFinite(rawProposal.proposedCommonSetbackM),
      proposedParkingBays: parseOptionalFinite(rawProposal.proposedParkingBays),
      expectedUnits: parseOptionalFinite(rawProposal.expectedUnits),
      proposedGlaSqm: parseOptionalFinite(rawGla),
      proposedLandUseClass: rawLandUse !== undefined ? (rawLandUse as ProposedLandUseClass) : undefined,
      parkingZone: ptResolution.parkingZone,
    };

    const evaluation = DepartureDeltaService.evaluateDepartures(
      cleanSg26,
      zoningCode,
      proposal,
      {
        ...evidence,
        ...(effectiveAreaSqm !== undefined ? { areaSqm: effectiveAreaSqm } : {}),
        parkingZone: ptResolution.parkingZone,
        parkingZoneProvenance: ptResolution.parkingZoneProvenance,
        parkingAdvisoryNotice: ptResolution.advisoryNotice,
        provenanceSetByServer: true,
      }
    );

    res.json({
      success: true,
      data: evaluation,
    });
  } catch (err: any) {
    if (err instanceof MissingParcelFactsError) {
      sendMissingParcelFactsResponse(res, err.message);
      return;
    }
    if (err instanceof InvalidScenarioInputError) {
      res.status(400).json({
        success: false,
        code: 'INVALID_SCENARIO_INPUT',
        error: err.message,
      });
      return;
    }
    res.status(500).json({
      success: false,
      error: err?.message || 'Departure evaluation failed',
      code: 'INTERNAL_ERROR',
    });
  }
}
