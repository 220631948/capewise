/**
 * FILE: src/services/permitwise/StatutoryHardBlockerService.ts
 * PURPOSE: Domain evaluator for statutory hard blockers and conditional development gates
 *          backed by verified primary-source citations in ./statutoryCitationRegistry.
 * LAST-VERIFIED: 2026-12-28
 * ARCHITECTURE ROLE: Single source of truth for statutory feasibility and opportunity caps.
 * CHANGE NOTES:
 *   - 2026-12-28: Resolved all finding `statute` and `statutoryNotice` fields from
 *     `./statutoryCitationRegistry`, remediating coastal CPZ, road reserve widening,
 *     sewer capacity moratorium, and steep slope geotechnical citations.
 *   - 2026-10-27: BlockerEvidenceStatus gained DEMO_FIXTURE_SPATIAL. AUTHORITATIVE_FATAL_BLOCKER
 *     still requires SERVER_VERIFIED_SPATIAL, so a fatal blocker detected from the synthetic
 *     cadastre fixture now yields PROVISIONAL_SCENARIO_CAP instead of a statutory prohibition.
 *     The <=25 score cap is unchanged for every capped verdict.
 *   - Delegates SG26 validation and parcel lookup to ./permitwiseRouteHelpers, SG26 re-export to ./sg26, and Bearer auth to ./permitwiseRouteAuth.
 */

import { isValidSg26 } from './sg26';
import { resolvePermitwiseRouteAuth } from './permitwiseRouteAuth';
import { validatePermitwiseSg26Param } from './permitwiseRouteHelpers';
import { PermitWiseScreeningOrchestrator } from './PermitWiseScreeningOrchestrator';
import {
  formatStatutoryNotice,
  getStatutoryCitation,
} from './statutoryCitationRegistry';

export { isValidSg26 };

export type BlockerSeverity = 'FATAL_BLOCKER' | 'CONDITIONAL_GATE';

export type BlockerEvidenceStatus =
  | 'USER_SUPPLIED_UNVERIFIED'
  | 'SERVER_VERIFIED_SPATIAL'
  | 'DEMO_FIXTURE_SPATIAL';

export type StatutoryLayerCoverageStatus =
  | 'UNKNOWN_COVERAGE'
  | 'USER_SUPPLIED_UNVERIFIED'
  | 'SERVER_VERIFIED_SPATIAL';

export interface RoadReservationOverlapMetrics {
  coverageStatus?: StatutoryLayerCoverageStatus;
  severedAreaSqm?: number;
  severedPercent?: number;
  takingWidthMeters?: number;
  isUneconomicRemnant?: boolean;
  estimatedCompensationZar?: number;
}

export interface ServitudeOverlapMetrics {
  coverageStatus?: StatutoryLayerCoverageStatus;
  encumberedAreaSqm?: number;
  encumberedPercent?: number;
  corridorWidthMeters?: number;
  servitudeType?: string;
}

export type AssessmentVerdict =
  | 'PROVISIONAL_SCENARIO_CAP'
  | 'AUTHORITATIVE_FATAL_BLOCKER'
  | 'CONDITIONAL_CLEARANCE_REQUIRED'
  | 'INSUFFICIENT_EVIDENCE'
  | 'NO_IDENTIFIED_BLOCKERS_ADVISORY';

export interface SubScreenerAdapters {
  heritageScreener?: {
    verdict?:
      | 'TRIGGERED'
      | 'BUFFER_PROXIMITY'
      | 'OUTSIDE_MAPPED_HPOZ'
      | 'INSIDE_MAPPED_HPOZ'
      | 'WITHIN_50M_BUFFER'
      | 'OUTSIDE_MAPPED_EXTENT'
      | 'UNKNOWN_COVERAGE'
      | 'REVIEW_REQUIRED';
    grade?: string;
    isStructureAge60Plus?: boolean | null;
    structureAgeYears?: number | null;
    source?: 'user-entered' | 'unverified' | 'official';
    section34?: {
      yearBuilt?: number | null;
      ageYears?: number | null;
      isStructureAge60Plus?: boolean | null;
      source?: string;
    };
  };
  environmentalScreener?: {
    verdict?:
      | 'HAZARD_INTERSECTS'
      | 'BUFFER_PROXIMITY'
      | 'NO_MAPPED_INTERSECTION'
      | 'UNKNOWN'
      | 'UNKNOWN_COVERAGE';
    hazardTypes?: Array<'50YR_FLOOD' | '100YR_FLOOD' | 'COASTAL_HIGH_HAZARD' | 'COASTAL_CPZ'>;
  };
  consentPrerequisiteEngine?: {
    requiredApplicationType?: 'REZONING' | 'CONSENT_USE' | 'DEPARTURE' | 'PRIMARY_RIGHT';
    hasFatalRestriction?: boolean;
  };
}

export interface StatutoryHardBlockerFinding {
  key: string;
  name: string;
  statute: string;
  severity: BlockerSeverity;
  reason: string;
  active: boolean;
  scoreDeduction: number;
  statutoryNotice: string;
}

export interface ProposalContext {
  additionalUnits?: number;
  additionalFar?: number;
  isDemolitionOrAlteration?: boolean;
  hasOnSiteSewagePackagePlant?: boolean;
}

export interface SpatialBlockerContext {
  isHeritageGrade1Or2?: boolean;
  heritageGrade?: string;
  isHeritageProtected?: boolean;
  isStructureAge60Plus?: boolean;
  structureAgeYears?: number;
  isCoastalHazardZone?: boolean;
  isCoastalSetbackZone?: boolean;
  isFloodLineHazard?: boolean;
  hasRoadReservation?: boolean;
  roadReservationMetrics?: RoadReservationOverlapMetrics;
  servitudeOverlapMetrics?: ServitudeOverlapMetrics;
  hasCriticalInfrastructureMoratorium?: boolean;
  infrastructureTier?: string;
  slopePercentage?: number;
  isProtectedNatureReserve?: boolean;
  evidenceProvenance?: BlockerEvidenceStatus;
  subScreeners?: SubScreenerAdapters;
}

export interface StatutoryBlockerAssessment {
  sg26: string;
  verdict: AssessmentVerdict;
  hasFatalBlocker: boolean;
  fatalBlockersCount: number;
  conditionalGatesCount: number;
  scoreCap: number | null;
  totalScoreDeductions: number;
  findings: StatutoryHardBlockerFinding[];
  statutoryNotices: string[];
  approvalPathway: string;
  evidenceStatus: BlockerEvidenceStatus;
  roadReserveCoverageStatus?: StatutoryLayerCoverageStatus;
  servitudeCoverageStatus?: StatutoryLayerCoverageStatus;
  evaluatedAt: string;
  advisoryDisclaimer: string;
}

export class StatutoryHardBlockerService {
  /**
   * Deterministically evaluate parcel spatial context and development proposal
   * against statutory fatal blockers and conditional regulatory gates.
   */
  public static evaluate(
    sg26: string,
    context?: SpatialBlockerContext,
    proposal?: ProposalContext
  ): StatutoryBlockerAssessment {
    const findings: StatutoryHardBlockerFinding[] = [];
    const statutoryNotices: string[] = [];

    const evidenceStatus: BlockerEvidenceStatus =
      context?.evidenceProvenance ?? 'USER_SUPPLIED_UNVERIFIED';

    // Normalized sub-screener adapters (QDR-088): accept structured inputs from the
    // Heritage (PBI-013) and Flood/Coastal (PBI-016) screeners as an alternative to
    // raw boolean flags, so the gate works before those layers are ingested.
    const heritageScreener = context?.subScreeners?.heritageScreener;
    const environmentalScreener = context?.subScreeners?.environmentalScreener;
    const isDeclaredGrade = (grade?: string) =>
      grade === 'Grade 1' || grade === 'Grade 2' || grade === '1' || grade === '2';
    const screenerHazardTypes = environmentalScreener?.hazardTypes ?? [];
    const screenerHazardIntersects = environmentalScreener?.verdict === 'HAZARD_INTERSECTS';
    const screenerHeritageTriggered =
      heritageScreener?.verdict === 'TRIGGERED' ||
      heritageScreener?.verdict === 'INSIDE_MAPPED_HPOZ';

    // 1. Heritage: Grade 1 or 2 Declared Site / HPOZ Demolition Ban (FATAL_BLOCKER)
    const isHeritageFatal = Boolean(
      context?.isHeritageGrade1Or2 ||
        (context?.isHeritageProtected && isDeclaredGrade(context?.heritageGrade)) ||
        (screenerHeritageTriggered && isDeclaredGrade(heritageScreener?.grade))
    );

    findings.push({
      key: 'HERITAGE_GRADE_1_OR_2',
      name: 'Provincial / National Heritage Site (Grade 1/2)',
      statute: getStatutoryCitation('NHRA_SECTION_27').fullCitation,
      severity: 'FATAL_BLOCKER',
      reason:
        'Erf intersects a declared National or Provincial Heritage Site. Demolition, alteration, or vertical massing is strictly prohibited without ministerial heritage consent.',
      active: isHeritageFatal,
      scoreDeduction: 0,
      statutoryNotice: formatStatutoryNotice(
        'NHRA_SECTION_27',
        'Declared National/Provincial Heritage Site. Strict statutory bar on unauthorized development or demolition.'
      ),
    });

    // 2. Heritage: Structure Age >= 60 Years (CONDITIONAL_GATE)
    const screenerStructureAge =
      heritageScreener?.structureAgeYears ?? heritageScreener?.section34?.ageYears;
    const screenerAge60 =
      heritageScreener?.isStructureAge60Plus ??
      heritageScreener?.section34?.isStructureAge60Plus;
    const isHeritageSec34 = Boolean(
      !isHeritageFatal &&
        (context?.isStructureAge60Plus ||
          (context?.structureAgeYears !== undefined && context.structureAgeYears >= 60) ||
          screenerAge60 === true ||
          (screenerStructureAge !== undefined &&
            screenerStructureAge !== null &&
            screenerStructureAge >= 60))
    );

    findings.push({
      key: 'HERITAGE_STRUCTURE_60YR',
      name: 'Heritage Resource Protection (Structure Age >= 60 Years)',
      statute: getStatutoryCitation('NHRA_SECTION_34').fullCitation,
      severity: 'CONDITIONAL_GATE',
      reason:
        'Structures older than 60 years carry statutory heritage protection. Demolition or structural alteration requires a prior permit from Heritage Western Cape (HWC).',
      active: isHeritageSec34,
      scoreDeduction: 10,
      statutoryNotice: formatStatutoryNotice(
        'NHRA_SECTION_34',
        'Alteration or demolition of structures older than 60 years requires a prior permit from Heritage Western Cape.'
      ),
    });

    // 3. Coastal: Seaward of High-Risk Hazard / Wave Run-Up Line (FATAL_BLOCKER)
    const isCoastalFatal = Boolean(
      context?.isCoastalHazardZone ||
        (screenerHazardIntersects && screenerHazardTypes.includes('COASTAL_HIGH_HAZARD'))
    );

    findings.push({
      key: 'COASTAL_HAZARD_BUFFER',
      name: 'High Risk Coastal Hazard Setback Line',
      statute: getStatutoryCitation('NEM_ICMA_COASTAL_HAZARD').fullCitation,
      severity: 'FATAL_BLOCKER',
      reason:
        'Erf lies seaward of the Coastal Hazard Setback Line (1:50yr wave run-up/erosion risk). Permanent building footprint expansion is prohibited.',
      active: isCoastalFatal,
      scoreDeduction: 0,
      statutoryNotice: formatStatutoryNotice(
        'NEM_ICMA_COASTAL_HAZARD',
        'Development seaward of coastal erosion/hazard line is statutorily prohibited.'
      ),
    });

    // 4. Coastal: 100m Coastal Protection Zone (CPZ, Landward of Hazard) (CONDITIONAL_GATE)
    const isCoastalCpz = Boolean(
      !isCoastalFatal &&
        (context?.isCoastalSetbackZone ||
          (screenerHazardIntersects && screenerHazardTypes.includes('COASTAL_CPZ')))
    );

    findings.push({
      key: 'COASTAL_NEM_ICMA_CPZ',
      name: 'NEM:ICMA Coastal Protection Zone (100m Buffer)',
      statute: getStatutoryCitation('COASTAL_CPZ_100M_EIA').fullCitation,
      severity: 'CONDITIONAL_GATE',
      reason:
        'Erf sits within the 100m Coastal Protection Zone. Development triggers Environmental Impact Assessment / Basic Assessment screening under the 2014 EIA Regulations.',
      active: isCoastalCpz,
      scoreDeduction: 10,
      statutoryNotice: formatStatutoryNotice(
        'COASTAL_CPZ_100M_EIA',
        'Development within 100m of the High-Water Mark triggers an Environmental Impact Assessment (EIA) / Basic Assessment.'
      ),
    });

    // 5a. Stormwater: 1:50 Year Municipal Floodline Corridor (FATAL_BLOCKER)
    const isFlood50Fatal = Boolean(
      screenerHazardIntersects && screenerHazardTypes.includes('50YR_FLOOD')
    );

    findings.push({
      key: 'STORMWATER_50YR_FLOODLINE',
      name: '1:50 Year Municipal Stormwater Floodline Corridor',
      statute: getStatutoryCitation('COCT_STORMWATER_50YR_FLOOD').fullCitation,
      severity: 'FATAL_BLOCKER',
      reason:
        'Cadastral boundary intersects the promulgated 1:50 year municipal floodline control corridor. Habitable development is statutorily restricted and requires certified freeboard and stormwater attenuation clearance.',
      active: isFlood50Fatal,
      scoreDeduction: 0,
      statutoryNotice: formatStatutoryNotice(
        'COCT_STORMWATER_50YR_FLOOD',
        'Habitable structures restricted inside the 1:50 year municipal floodline control corridor.'
      ),
    });

    // 5b. Stormwater: 1:100 Year Stormwater Hazard Corridor (FATAL_BLOCKER)
    const isFloodFatal = Boolean(
      context?.isFloodLineHazard ||
        (screenerHazardIntersects && screenerHazardTypes.includes('100YR_FLOOD'))
    );

    findings.push({
      key: 'STORMWATER_100YR_FLOODLINE',
      name: '1:100 Year Stormwater Hazard Corridor',
      statute: getStatutoryCitation('COCT_STORMWATER_100YR_FLOOD').fullCitation,
      severity: 'FATAL_BLOCKER',
      reason:
        'Cadastral boundary intersects the official 1:100 year flood hazard line. Habitable floor space and basement excavations are statutorily prohibited below design flood level.',
      active: isFloodFatal,
      scoreDeduction: 0,
      statutoryNotice: formatStatutoryNotice(
        'COCT_STORMWATER_100YR_FLOOD',
        'Habitable structures prohibited below the 1:100 year flood level.'
      ),
    });

    // 6. Transport: Gazetted Road Reserve Widening Reservation (FATAL_BLOCKER)
    const roadMetrics = context?.roadReservationMetrics;
    const hasRoadMetricOverlap = Boolean(
      roadMetrics && typeof roadMetrics.severedAreaSqm === 'number' && roadMetrics.severedAreaSqm > 0
    );
    const isRoadFatal = Boolean(context?.hasRoadReservation || hasRoadMetricOverlap);

    const roadReserveCoverageStatus: StatutoryLayerCoverageStatus =
      roadMetrics?.coverageStatus ??
      (context?.hasRoadReservation !== undefined && evidenceStatus === 'SERVER_VERIFIED_SPATIAL'
        ? 'SERVER_VERIFIED_SPATIAL'
        : roadMetrics !== undefined || context?.hasRoadReservation === true
          ? 'USER_SUPPLIED_UNVERIFIED'
          : 'UNKNOWN_COVERAGE');

    const roadMetricDetail = hasRoadMetricOverlap
      ? ` Simulated/measured taking: ${roadMetrics!.severedAreaSqm!.toFixed(1)} m²${
          typeof roadMetrics!.severedPercent === 'number'
            ? ` (${roadMetrics!.severedPercent.toFixed(1)}% of erf)`
            : ''
        }${roadMetrics!.isUneconomicRemnant ? ' — uneconomic remnant flagged' : ''} [coverage: ${roadReserveCoverageStatus}].`
      : '';

    findings.push({
      key: 'STATUTORY_ROAD_RESERVATION',
      name: 'Statutory Transport Road Reserve Widening',
      statute: getStatutoryCitation('ROAD_RESERVE_WIDENING').fullCitation,
      severity: 'FATAL_BLOCKER',
      reason:
        `A gazetted public road reservation traverses the site boundary. Compulsory acquisition for road reserve widening requires just and equitable compensation under Constitution Section 25(2)-(3) and Expropriation Act 13 of 2024; proportional road-widening cession applies only as a lawful development condition.${roadMetricDetail}`,
      active: isRoadFatal,
      scoreDeduction: 0,
      statutoryNotice: formatStatutoryNotice(
        'ROAD_RESERVE_WIDENING',
        `Compulsory acquisition for road reserve widening requires just and equitable compensation; cession without compensation applies only as a proportional development condition.${roadMetricDetail}`
      ),
    });

    // 6b. Servitude Corridor Encumbrance (CONDITIONAL_GATE when overlap metrics supplied)
    const servitudeMetrics = context?.servitudeOverlapMetrics;
    const hasServitudeOverlap = Boolean(
      servitudeMetrics &&
        typeof servitudeMetrics.encumberedAreaSqm === 'number' &&
        servitudeMetrics.encumberedAreaSqm > 0
    );
    const servitudeCoverageStatus: StatutoryLayerCoverageStatus =
      servitudeMetrics?.coverageStatus ??
      (servitudeMetrics !== undefined ? 'USER_SUPPLIED_UNVERIFIED' : 'UNKNOWN_COVERAGE');

    findings.push({
      key: 'SERVITUDE_CORRIDOR_ENCUMBRANCE',
      name: 'Registered / Simulated Servitude Corridor Encumbrance',
      statute: getStatutoryCitation('MPBL_TITLE_DEED_CONVEYANCER').fullCitation,
      severity: 'CONDITIONAL_GATE',
      reason: hasServitudeOverlap
        ? `Servitude corridor (${servitudeMetrics!.servitudeType ?? 'utility'}) encumbers ${servitudeMetrics!.encumberedAreaSqm!.toFixed(1)} m²${
            typeof servitudeMetrics!.encumberedPercent === 'number'
              ? ` (${servitudeMetrics!.encumberedPercent.toFixed(1)}% of erf)`
              : ''
          } [coverage: ${servitudeCoverageStatus}]. Permanent structures are restricted inside the servitude footprint; confirm title deed conditions.`
        : `Authoritative municipal servitude GIS coverage is ${servitudeCoverageStatus}. Verify title deeds for registered stormwater, sewer, electrical, or access servitudes.`,
      active: hasServitudeOverlap,
      scoreDeduction: 10,
      statutoryNotice: formatStatutoryNotice(
        'MPBL_TITLE_DEED_CONVEYANCER',
        hasServitudeOverlap
          ? `Servitude corridor encumbers ${servitudeMetrics!.encumberedAreaSqm!.toFixed(1)} m² (${servitudeCoverageStatus}); building footprint and compensation/encumbrance review required.`
          : `Servitude layer coverage is ${servitudeCoverageStatus}; conveyancer title deed check required.`
      ),
    });

    // 7. Infrastructure: Sewer Moratorium (Density-Dependent: FATAL vs CONDITIONAL)
    const inSewerMoratorium = Boolean(
      context?.hasCriticalInfrastructureMoratorium ||
        context?.infrastructureTier === 'CRITICAL_MORATORIUM'
    );
    const addsDensity = Boolean(
      (proposal?.additionalUnits !== undefined && proposal.additionalUnits > 0) ||
        (proposal?.additionalFar !== undefined && proposal.additionalFar > 0)
    );

    const isSewerFatal = inSewerMoratorium && addsDensity;
    const isSewerConditional = inSewerMoratorium && !addsDensity;

    findings.push({
      key: 'INFRASTRUCTURE_SEWER_MORATORIUM_FATAL',
      name: 'Critical Infrastructure Sewer Capacity Moratorium (Density Restricted)',
      statute: getStatutoryCitation('SEWER_CAPACITY_MORATORIUM').fullCitation,
      severity: 'FATAL_BLOCKER',
      reason:
        'Erf is within a catchment under a wastewater treatment works (WWTW) moratorium. Development adding net residential units or bulk floor area is prohibited until plant expansion is commissioned.',
      active: isSewerFatal,
      scoreDeduction: 0,
      statutoryNotice: formatStatutoryNotice(
        'SEWER_CAPACITY_MORATORIUM',
        'Bulk infrastructure capacity moratorium bars additional sewer connections until plant capacity is confirmed.'
      ),
    });

    findings.push({
      key: 'INFRASTRUCTURE_SEWER_MORATORIUM_CONDITIONAL',
      name: 'Infrastructure Catchment Review (Non-Density Modification)',
      statute: getStatutoryCitation('SEWER_CAPACITY_MORATORIUM').fullCitation,
      severity: 'CONDITIONAL_GATE',
      reason:
        'Erf is within an infrastructure-constrained catchment. Non-density modifications require municipal bulk water & sanitation clearance prior to plan approval.',
      active: isSewerConditional,
      scoreDeduction: 15,
      statutoryNotice: formatStatutoryNotice(
        'SEWER_CAPACITY_MORATORIUM',
        'Non-density modification in active WWTW catchment requires municipal bulk service capacity clearance.'
      ),
    });

    // 8. Protected Nature Reserve / Mountain Catchment (FATAL_BLOCKER)
    const isReserveFatal = Boolean(context?.isProtectedNatureReserve);

    findings.push({
      key: 'PROTECTED_NATURE_RESERVE',
      name: 'Gazetted Nature Reserve / Mountain Catchment',
      statute: getStatutoryCitation('NEM_PAA_PROTECTED_AREA').fullCitation,
      severity: 'FATAL_BLOCKER',
      reason:
        'Erf intersects a gazetted national or provincial protected area. Urban development and land subdivision are statutorily prohibited.',
      active: isReserveFatal,
      scoreDeduction: 0,
      statutoryNotice: formatStatutoryNotice(
        'NEM_PAA_PROTECTED_AREA',
        'Urban development prohibited inside gazetted nature reserves and mountain catchments.'
      ),
    });

    // 9. Topographic Slope: > 25% Grade (CONDITIONAL_GATE unless in nature reserve)
    const isSteepSlope = Boolean(
      !isReserveFatal && context?.slopePercentage !== undefined && context.slopePercentage > 25
    );

    findings.push({
      key: 'SLOPE_GEOTECHNICAL_BURDEN',
      name: 'Severe Topographic Slope Constraint (>25% Grade)',
      statute: getStatutoryCitation('STEEP_SLOPE_GEOTECHNICAL').fullCitation,
      severity: 'CONDITIONAL_GATE',
      reason:
        'Slope exceeds 25% grade. Development requires certified geotechnical foundation engineering investigation and earthworks / retaining structure compliance review.',
      active: isSteepSlope,
      scoreDeduction: 20,
      statutoryNotice: formatStatutoryNotice(
        'STEEP_SLOPE_GEOTECHNICAL',
        'Slopes exceeding 25% require certified geotechnical foundation engineering investigation and earthworks compliance review.'
      ),
    });

    // Compute Totals & Verdict
    const activeFatalBlockers = findings.filter((f) => f.active && f.severity === 'FATAL_BLOCKER');
    const activeConditionalGates = findings.filter(
      (f) => f.active && f.severity === 'CONDITIONAL_GATE'
    );

    const hasFatalBlocker = activeFatalBlockers.length > 0;
    const fatalBlockersCount = activeFatalBlockers.length;
    const conditionalGatesCount = activeConditionalGates.length;

    let scoreCap: number | null = null;
    let verdict: AssessmentVerdict;
    let approvalPathway: string;

    const totalScoreDeductions = activeConditionalGates.reduce(
      (sum, gate) => sum + gate.scoreDeduction,
      0
    );

    for (const gate of activeConditionalGates) {
      if (gate.statutoryNotice) {
        statutoryNotices.push(gate.statutoryNotice);
      }
    }
    for (const fatal of activeFatalBlockers) {
      if (fatal.statutoryNotice) {
        statutoryNotices.push(fatal.statutoryNotice);
      }
    }

    // NHRA §34 is advisory whenever structure age is unverified, not only when the gate
    // is active — an unknown age is itself a reason to warn the reader (QDR-087 Pattern 2).
    const sec34Notice = findings.find((f) => f.key === 'HERITAGE_STRUCTURE_60YR')?.statutoryNotice;
    if (sec34Notice && !statutoryNotices.includes(sec34Notice)) {
      statutoryNotices.push(sec34Notice);
    }

    // Fail-closed evidence sufficiency: each of the three primary hazard layers
    // (heritage, coastal, flood) must be individually attested via explicit flags
    // or a valid mapped sub-screener verdict before any "no identified blockers"
    // advisory is emitted. Empty subScreeners objects and UNKNOWN_COVERAGE/UNKNOWN
    // verdicts fail closed to INSUFFICIENT_EVIDENCE.
    const heritageSubScreenerAttested = Boolean(
      heritageScreener?.verdict &&
        heritageScreener.verdict !== 'UNKNOWN_COVERAGE' &&
        heritageScreener.verdict !== 'REVIEW_REQUIRED'
    );
    const environmentalSubScreenerAttested = Boolean(
      environmentalScreener?.verdict &&
        environmentalScreener.verdict !== 'UNKNOWN' &&
        environmentalScreener.verdict !== 'UNKNOWN_COVERAGE'
    );
    const hasHeritageAttested =
      context?.isHeritageProtected !== undefined ||
      context?.isHeritageGrade1Or2 !== undefined ||
      heritageSubScreenerAttested;
    const hasCoastalAttested =
      context?.isCoastalHazardZone !== undefined || environmentalSubScreenerAttested;
    const hasFloodAttested =
      context?.isFloodLineHazard !== undefined || environmentalSubScreenerAttested;
    const hasCoreLayerEvidence =
      hasHeritageAttested && hasCoastalAttested && hasFloodAttested;
    const hasVerifiedCoreLayerEvidence =
      evidenceStatus === 'SERVER_VERIFIED_SPATIAL' && hasCoreLayerEvidence;

    if (hasFatalBlocker) {
      scoreCap = 25;
      if (evidenceStatus === 'SERVER_VERIFIED_SPATIAL') {
        verdict = 'AUTHORITATIVE_FATAL_BLOCKER';
        approvalPathway =
          'Statutorily Prohibited — Mandatory Fatal Blocker Impeding Development';
      } else {
        verdict = 'PROVISIONAL_SCENARIO_CAP';
        approvalPathway =
          'Provisional Blocker Cap (User-Supplied Scenario) — Verification Required';
      }
    } else if (!hasVerifiedCoreLayerEvidence) {
      verdict = 'INSUFFICIENT_EVIDENCE';
      approvalPathway =
        'Specialized Statutory Investigation Required — Core Layers Unverified (Conveyancing Search Required)';
      statutoryNotices.push(
        'Core statutory layers unverified: heritage, coastal hazard and floodline screening could not be attested for this erf. No clearance, approval or compliance is implied.'
      );
    } else if (conditionalGatesCount > 0) {
      verdict = 'CONDITIONAL_CLEARANCE_REQUIRED';
      approvalPathway =
        'Requires Specialist Studies & Statutory Approvals (EIA / Heritage / Engineering)';
    } else {
      verdict = 'NO_IDENTIFIED_BLOCKERS_ADVISORY';
      approvalPathway =
        'No Identified Statutory Blockers Impeding Standard Evaluation — Advisory Only';
    }

    return {
      sg26,
      verdict,
      hasFatalBlocker,
      fatalBlockersCount,
      conditionalGatesCount,
      scoreCap,
      totalScoreDeductions,
      findings,
      statutoryNotices,
      approvalPathway,
      evidenceStatus,
      roadReserveCoverageStatus,
      servitudeCoverageStatus,
      evaluatedAt: new Date().toISOString(),
      advisoryDisclaimer:
        'Advisory intelligence only. Automated screening cannot detect unmapped servitudes, private title deed covenants, or statutory restrictions absent from the ingested layers. No clearance, approval or compliance is implied.',
    };
  }
}

import type { Auth } from 'firebase-admin/auth';

export interface BlockerRouteDeps {
  verifyToken?: (token: string) => Promise<any>;
  adminAuth?: Auth | null;
  orchestrator?: PermitWiseScreeningOrchestrator;
}

/**
 * Express route handler for POST /api/permitwise/parcels/:sg26/blockers.
 * Fail-closed authentication and input validation.
 */
export async function handleStatutoryBlockerRequest(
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
  deps?: BlockerRouteDeps
): Promise<void> {
  try {
    const sg26Result = validatePermitwiseSg26Param(req, res);
    if (!sg26Result.ok) return;
    const cleanSg26 = sg26Result.sg26;

    // Fail-closed Bearer authentication guard
    const auth = await resolvePermitwiseRouteAuth(req, res, deps, {
      mode: 'required',
      responses: {
        invalidToken: { error: 'Invalid or revoked authentication token.' },
        verifyTokenFailed: { error: 'Token verification failed. Invalid credentials.' },
        invalidAdminToken: { error: 'Invalid or revoked token.' },
        verifyAdminTokenFailed: { error: 'Firebase ID token verification failed.' },
        unconfiguredProvider: { error: 'Authentication verification service unavailable.' },
      },
    });
    if (!auth.ok) return;

    // Extract spatial context and proposal from request body
    const body = req.body || {};
    const proposal: ProposalContext = body.proposal || {};

    // Assemble immutable AttestedSpatialEvidence via PermitWiseScreeningOrchestrator
    const orchestrator =
      deps?.orchestrator ??
      PermitWiseScreeningOrchestrator.fromParcelStore(undefined, {
        defaultMatchMode: 'exactSpatial',
      });
    const evidence = await orchestrator.screenParcel(cleanSg26, {
      userSpatialContext: body.spatialContext,
      proposal,
      matchMode: 'exactSpatial',
    });

    const assessment = StatutoryHardBlockerService.evaluate(
      cleanSg26,
      evidence.spatialContext,
      proposal
    );

    res.status(200).json({
      success: true,
      assessment,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: `Hard blocker assessment failed: ${err?.message || 'Internal error'}`,
      code: 'BLOCKER_EVALUATION_ERROR',
    });
  }
}

