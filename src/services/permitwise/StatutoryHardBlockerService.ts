/**
 * FILE: src/services/permitwise/StatutoryHardBlockerService.ts
 * PURPOSE: Domain evaluator for statutory hard blockers and conditional development gates
 *          under the National Heritage Resources Act (Act 25 of 1999), NEM:ICMA 24 of 2008,
 *          City of Cape Town Stormwater By-Law, Roads Ordinance 19 of 1976, and MPBL Section 42.
 * LAST-VERIFIED: 2026-10-27
 * ARCHITECTURE ROLE: Single source of truth for statutory feasibility and opportunity caps.
 * CHANGE NOTES:
 *   - 2026-10-27: BlockerEvidenceStatus gained DEMO_FIXTURE_SPATIAL. AUTHORITATIVE_FATAL_BLOCKER
 *     still requires SERVER_VERIFIED_SPATIAL, so a fatal blocker detected from the synthetic
 *     cadastre fixture now yields PROVISIONAL_SCENARIO_CAP instead of a statutory prohibition.
 *     The <=25 score cap is unchanged for every capped verdict.
 *   - Delegates SG26 validation and parcel lookup to ./permitwiseRouteHelpers, SG26 re-export to ./sg26, and Bearer auth to ./permitwiseRouteAuth.
 */

import { isValidSg26 } from './sg26';
import { resolvePermitwiseRouteAuth } from './permitwiseRouteAuth';
import {
  validatePermitwiseSg26Param,
  findParcelInStore,
} from './permitwiseRouteHelpers';
import { evaluateNhraSection38 } from '../planning/HeritageService';
import {
  isDeclaredHeritageGrade,
  isGrade3Heritage,
} from '../planning/hpozLiveAdapter';

export { isValidSg26 };

export type BlockerSeverity = 'FATAL_BLOCKER' | 'CONDITIONAL_GATE';

export type BlockerEvidenceStatus =
  | 'USER_SUPPLIED_UNVERIFIED'
  | 'SERVER_VERIFIED_SPATIAL'
  | 'DEMO_FIXTURE_SPATIAL';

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
      | 'ADVISORY_PROXIMITY_50M'
      | 'WITHIN_50M_BUFFER'
      | 'OUTSIDE_MAPPED_EXTENT'
      | 'INDICATIVE_ONLY'
      | 'UNAVAILABLE'
      | 'UNKNOWN_COVERAGE';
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
    verdict?: 'HAZARD_INTERSECTS' | 'BUFFER_PROXIMITY' | 'NO_MAPPED_INTERSECTION';
    hazardTypes?: Array<'100YR_FLOOD' | 'COASTAL_HIGH_HAZARD' | 'COASTAL_CPZ'>;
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
  /** NHRA Section 38(1) development triggers */
  siteAreaSqm?: number;
  affectedErvenCount?: number;
  changesCharacterOfSite?: boolean;
  isRezoning?: boolean;
  rezoningAreaSqm?: number;
  linearDevelopmentLengthM?: number;
}

export interface SpatialBlockerContext {
  isHeritageGrade1Or2?: boolean;
  heritageGrade?: string;
  isHeritageProtected?: boolean;
  isStructureAge60Plus?: boolean;
  structureAgeYears?: number;
  siteAreaSqm?: number;
  affectedErvenCount?: number;
  isCoastalHazardZone?: boolean;
  isCoastalSetbackZone?: boolean;
  isFloodLineHazard?: boolean;
  hasRoadReservation?: boolean;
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
    const consentPrerequisiteEngine = context?.subScreeners?.consentPrerequisiteEngine;
    const isDeclaredGrade = (grade?: string) => isDeclaredHeritageGrade(grade);
    const isGrade3 = (grade?: string) => isGrade3Heritage(grade);
    const screenerHazardTypes = environmentalScreener?.hazardTypes ?? [];
    const screenerHazardIntersects = environmentalScreener?.verdict === 'HAZARD_INTERSECTS';
    const screenerHeritageTriggered =
      heritageScreener?.verdict === 'TRIGGERED' ||
      heritageScreener?.verdict === 'INSIDE_MAPPED_HPOZ';

    // 1. Heritage: Grade 1 or 2 (I / II) Declared Site (FATAL_BLOCKER)
    const isHeritageFatal = Boolean(
      context?.isHeritageGrade1Or2 ||
        (context?.isHeritageProtected !== false && isDeclaredGrade(context?.heritageGrade)) ||
        (screenerHeritageTriggered && isDeclaredGrade(heritageScreener?.grade)) ||
        isDeclaredGrade(heritageScreener?.grade)
    );

    findings.push({
      key: 'HERITAGE_GRADE_1_OR_2',
      name: 'Provincial / National Heritage Site (Grade 1/2)',
      statute: 'National Heritage Resources Act (Act 25 of 1999) NHRA §27',
      severity: 'FATAL_BLOCKER',
      reason:
        'Erf intersects a declared National or Provincial Heritage Site. Demolition, alteration, or vertical massing is strictly prohibited without ministerial heritage consent.',
      active: isHeritageFatal,
      scoreDeduction: 0,
      statutoryNotice:
        'NHRA §27: Declared National/Provincial Heritage Site. Strict statutory bar on unauthorized development or demolition.',
    });

    // 1b. Heritage: HPOZ / Grade 3A-3C Local Heritage Resource (CONDITIONAL_GATE)
    const isHpozOrGrade3 = Boolean(
      !isHeritageFatal &&
        ((context?.isHeritageProtected !== false && isGrade3(context?.heritageGrade)) ||
          (context?.isHeritageProtected === true && !isDeclaredGrade(context?.heritageGrade)) ||
          (screenerHeritageTriggered && !isDeclaredGrade(heritageScreener?.grade)) ||
          isGrade3(heritageScreener?.grade))
    );

    findings.push({
      key: 'HERITAGE_HPOZ_OR_GRADE_3',
      name: 'Heritage Protection Overlay Zone (HPOZ) / Grade 3A–3C Resource',
      statute: 'City of Cape Town Municipal Planning By-Law (MPBL) & NHRA §34',
      severity: 'CONDITIONAL_GATE',
      reason:
        'Parcel lies within a Heritage Protection Overlay Zone (HPOZ) or carries a Grade 3A, 3B, or 3C local heritage grading. External alterations, additions, or demolition require CoCT Environment & Heritage Management consent.',
      active: isHpozOrGrade3,
      scoreDeduction: 15,
      statutoryNotice:
        'CoCT MPBL HPOZ / Grade 3A–3C: Heritage consent from CoCT Environment & Heritage Management (and HWC where applicable) is required prior to external alterations or demolition.',
    });

    // 1c. Heritage: NHRA Section 38(1) Notice of Intent to Develop (CONDITIONAL_GATE)
    const section38Eval = evaluateNhraSection38({
      siteAreaSqm: proposal?.siteAreaSqm ?? context?.siteAreaSqm,
      affectedErvenCount: proposal?.affectedErvenCount ?? context?.affectedErvenCount,
      changesCharacterOfSite: proposal?.changesCharacterOfSite,
      isRezoning:
        proposal?.isRezoning ??
        (consentPrerequisiteEngine?.requiredApplicationType === 'REZONING' ? true : undefined),
      rezoningAreaSqm: proposal?.rezoningAreaSqm,
      linearDevelopmentLengthM: proposal?.linearDevelopmentLengthM,
    });

    findings.push({
      key: 'HERITAGE_NHRA_SECTION_38_NID',
      name: 'NHRA Section 38(1) Notice of Intent to Develop (NID)',
      statute: 'National Heritage Resources Act (Act 25 of 1999) NHRA §38(1)',
      severity: 'CONDITIONAL_GATE',
      reason: section38Eval.triggered
        ? section38Eval.triggers.map((t) => t.description).join(' ')
        : 'Development parameters do not exceed NHRA §38(1) NID thresholds (>5,000 m² site, 3+ erven, >10,000 m² rezoning, or >300 m linear works).',
      active: section38Eval.triggered,
      scoreDeduction: 15,
      statutoryNotice: section38Eval.advisoryNotice,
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
          (screenerStructureAge !== undefined && screenerStructureAge >= 60))
    );

    findings.push({
      key: 'HERITAGE_STRUCTURE_60YR',
      name: 'Heritage Resource Protection (Structure Age >= 60 Years)',
      statute: 'National Heritage Resources Act (Act 25 of 1999) NHRA §34',
      severity: 'CONDITIONAL_GATE',
      reason:
        'Structures older than 60 years carry statutory heritage protection. Demolition or structural alteration requires a prior permit from Heritage Western Cape (HWC).',
      active: isHeritageSec34,
      scoreDeduction: 10,
      statutoryNotice:
        'NHRA §34: Alteration or demolition of structures older than 60 years requires a prior permit from Heritage Western Cape.',
    });

    // 3. Coastal: Seaward of High-Risk Hazard / Wave Run-Up Line (FATAL_BLOCKER)
    const isCoastalFatal = Boolean(
      context?.isCoastalHazardZone ||
        (screenerHazardIntersects && screenerHazardTypes.includes('COASTAL_HIGH_HAZARD'))
    );

    findings.push({
      key: 'COASTAL_HAZARD_BUFFER',
      name: 'High Risk Coastal Hazard Setback Line',
      statute:
        'National Environmental Management: Integrated Coastal Management Act 24 of 2008 & CoCT Coastal By-Law',
      severity: 'FATAL_BLOCKER',
      reason:
        'Erf lies seaward of the Coastal Hazard Setback Line (1:50yr wave run-up/erosion risk). Permanent building footprint expansion is prohibited.',
      active: isCoastalFatal,
      scoreDeduction: 0,
      statutoryNotice:
        'NEM:ICMA: Development seaward of coastal erosion/hazard line is statutorily prohibited.',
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
      statute:
        'National Environmental Management: Integrated Coastal Management Act 24 of 2008 NEMA §17',
      severity: 'CONDITIONAL_GATE',
      reason:
        'Erf sits within the 100m Coastal Protection Zone. Development triggers NEMA Environmental Impact Assessment / Basic Assessment screening.',
      active: isCoastalCpz,
      scoreDeduction: 10,
      statutoryNotice:
        'NEMA §17 / Coastal Management: Development within 100m of the High-Water Mark triggers an Environmental Impact Assessment (EIA) / Basic Assessment.',
    });

    // 5. Stormwater: 1:100 Year Stormwater Hazard Corridor (FATAL_BLOCKER)
    const isFloodFatal = Boolean(
      context?.isFloodLineHazard ||
        (screenerHazardIntersects && screenerHazardTypes.includes('100YR_FLOOD'))
    );

    findings.push({
      key: 'STORMWATER_100YR_FLOODLINE',
      name: '1:100 Year Stormwater Hazard Corridor',
      statute: 'City of Cape Town Stormwater Management By-Law (2020 Amendment)',
      severity: 'FATAL_BLOCKER',
      reason:
        'Cadastral boundary intersects the official 1:100 year flood hazard line. Habitable floor space and basement excavations are statutorily prohibited below design flood level.',
      active: isFloodFatal,
      scoreDeduction: 0,
      statutoryNotice:
        'CoCT Stormwater By-Law: Habitable structures prohibited below the 1:100 year flood level.',
    });

    // 6. Transport: Gazetted Road Reserve Widening Reservation (FATAL_BLOCKER)
    const isRoadFatal = Boolean(context?.hasRoadReservation);

    findings.push({
      key: 'STATUTORY_ROAD_RESERVATION',
      name: 'Statutory Transport Road Reserve Widening',
      statute: 'Roads Ordinance 19 of 1976 and CoCT Transport By-Law',
      severity: 'FATAL_BLOCKER',
      reason:
        'A gazetted public road reservation traverses the site boundary, requiring uncompensated land surrender prior to building plan approval.',
      active: isRoadFatal,
      scoreDeduction: 0,
      statutoryNotice:
        'Roads Ordinance 19 of 1976: Road reserve widening requires uncompensated land surrender.',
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
      statute: 'City of Cape Town Water & Sanitation By-Law & MPBL §42(e)',
      severity: 'FATAL_BLOCKER',
      reason:
        'Erf is within a catchment under a wastewater treatment works (WWTW) moratorium. Development adding net residential units or bulk floor area is prohibited until plant expansion is commissioned.',
      active: isSewerFatal,
      scoreDeduction: 0,
      statutoryNotice:
        'MPBL §42(e): Bulk infrastructure moratorium bars additional sewer connections.',
    });

    findings.push({
      key: 'INFRASTRUCTURE_SEWER_MORATORIUM_CONDITIONAL',
      name: 'Infrastructure Catchment Review (Non-Density Modification)',
      statute: 'City of Cape Town Water & Sanitation By-Law & MPBL §42(e)',
      severity: 'CONDITIONAL_GATE',
      reason:
        'Erf is within an infrastructure-constrained catchment. Non-density modifications require municipal bulk water & sanitation clearance prior to plan approval.',
      active: isSewerConditional,
      scoreDeduction: 15,
      statutoryNotice:
        'CoCT Water & Sanitation / MPBL §42(e): Non-density modification in active WWTW catchment requires municipal bulk service capacity clearance.',
    });

    // 8. Protected Nature Reserve / Mountain Catchment (FATAL_BLOCKER)
    const isReserveFatal = Boolean(context?.isProtectedNatureReserve);

    findings.push({
      key: 'PROTECTED_NATURE_RESERVE',
      name: 'Gazetted Nature Reserve / Mountain Catchment',
      statute: 'National Environmental Management: Protected Areas Act 57 of 2003',
      severity: 'FATAL_BLOCKER',
      reason:
        'Erf intersects a gazetted national or provincial protected area. Urban development and land subdivision are statutorily prohibited.',
      active: isReserveFatal,
      scoreDeduction: 0,
      statutoryNotice:
        'NEM:PAA: Urban development prohibited inside gazetted nature reserves and mountain catchments.',
    });

    // 9. Topographic Slope: > 25% Grade (CONDITIONAL_GATE unless in nature reserve)
    const isSteepSlope = Boolean(
      !isReserveFatal && context?.slopePercentage !== undefined && context.slopePercentage > 25
    );

    findings.push({
      key: 'SLOPE_GEOTECHNICAL_BURDEN',
      name: 'Severe Topographic Slope Constraint (>25% Grade)',
      statute:
        'National Building Regulations (SANS 10400) & CoCT Municipal Planning By-Law (Geotechnical & Departure Review)',
      severity: 'CONDITIONAL_GATE',
      reason:
        'Slope exceeds 25% grade. Development requires certified geotechnical foundation engineering investigation and municipal building-plan / departure review.',
      active: isSteepSlope,
      scoreDeduction: 20,
      statutoryNotice:
        'Geotechnical & Municipal Departure Notice: Slopes exceeding 25% require a certified geotechnical engineering investigation and municipal departure review prior to foundation works.',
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

    // Fail-closed evidence sufficiency: the three primary hazard layers must be attested
    // (or supplied via sub-screeners) before any "no identified blockers" advisory is
    // emitted. A parcel nobody screened must never read as a screened-clean parcel.
    const hasHeritageAttested =
      context?.isHeritageProtected !== undefined ||
      context?.isHeritageGrade1Or2 !== undefined ||
      context?.heritageGrade !== undefined;
    const hasCoastalAttested = context?.isCoastalHazardZone !== undefined;
    const hasFloodAttested = context?.isFloodLineHazard !== undefined;
    const hasCoreLayerEvidence =
      Boolean(context?.subScreeners) || (hasHeritageAttested && hasCoastalAttested && hasFloodAttested);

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
    } else if (!hasCoreLayerEvidence) {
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
  parcelsStore?: any[];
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
    let spatialContext: SpatialBlockerContext = body.spatialContext || {};
    const proposal: ProposalContext = body.proposal || {};

    // If parcel exists in parcelsStore, augment server-verified evidence
    const found = findParcelInStore(deps?.parcelsStore, cleanSg26, 'exactSpatial');
    if (found) {
      const props = found.properties || found;
      spatialContext = {
        ...spatialContext,
        isHeritageGrade1Or2: Boolean(props.isHeritageGrade1Or2 ?? props.isHeritage),
        heritageGrade: props.heritageGrade ?? spatialContext.heritageGrade,
        isCoastalHazardZone: Boolean(props.isCoastalHazardZone ?? props.isCoastalSetback),
        isCoastalSetbackZone: Boolean(props.isCoastalSetbackZone),
        isFloodLineHazard: Boolean(props.isFloodLineHazard ?? props.isFloodline100Yr),
        hasRoadReservation: Boolean(props.hasRoadReservation),
        hasCriticalInfrastructureMoratorium: Boolean(
          props.hasCriticalInfrastructureMoratorium ??
            props.infrastructureTier === 'CRITICAL_MORATORIUM'
        ),
        slopePercentage: props.slopePercentage ?? spatialContext.slopePercentage,
        isProtectedNatureReserve: Boolean(props.isProtectedNatureReserve),
        // A record flagged non-authoritative is a synthetic demo fixture, not surveyed
        // evidence; grading it SERVER_VERIFIED would let a demo data point issue an
        // authoritative statutory prohibition (PBI-029 evidence tiers).
        evidenceProvenance:
          props.isAuthoritative === false ? 'DEMO_FIXTURE_SPATIAL' : 'SERVER_VERIFIED_SPATIAL',
      };
    }

    const assessment = StatutoryHardBlockerService.evaluate(
      cleanSg26,
      spatialContext,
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

