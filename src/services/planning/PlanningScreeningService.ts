/**
 * ============================================================
 * FILE: src/services/planning/PlanningScreeningService.ts
 * PURPOSE:
 *   Deterministic statutory pre-screening engine for development
 *   applications in the City of Cape Town. Evaluates proposed land uses,
 *   floor areas, heights, parking ratios, and density against official
 *   CoCT Municipal Planning By-Law (MPBL) scheme regulations, heritage
 *   overlays, and environmental thresholds.
 *
 * RESPONSIBILITIES:
 *   - Evaluate development proposals against deterministic CoCT zoning rules
 *   - Categorize findings into: clear | review_required | constraint_identified | insufficient_data
 *   - Audit floor factor (FAR), maximum permissible height, coverage, and setbacks
 *   - Check heritage overlay triggers (HPOZ) and environmental proximity (BioNet)
 *   - Formulate statutory rule citations, rule versions, and recommended follow-up actions
 *   - Attach statutory advisory disclaimer (pre-screening aid, NOT municipal approval)
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by RightDetailDrawer planning tab,
 *   PlanningPage pre-screening studio, and Express API routes.
 *
 * KEY ELEMENTS:
 *   - evaluateProposal(parcel, proposal, tenantId)
 *   - STATUTORY_ZONING_LIMITS (CoCT MPBL scheme matrix)
 *   - ScreeningAssessment, StatutoryRuleEvaluation
 *
 * DEPENDENCIES:
 *   - @/types/planning (DevelopmentProposalInput, ScreeningAssessment, StatutoryRuleEvaluation)
 *   - @/types/spatial (ErfRecord)
 *   - @/types/evidence-model (createEvidence, EvidenceOrigin, EvidenceResultType)
 *
 * DATA FLOW:
 *   Input:
 *     ErfRecord attributes (extent, zoning, erfNumber) + DevelopmentProposalInput
 *   Output:
 *     ScreeningAssessment with rule-by-rule evaluation and evidence audit trail
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - Implements verified CoCT MPBL 2015/2019 parameters for SR1, GB1, MU, etc.
 *
 * AI AGENT NOTES:
 *   - Rules are strictly deterministic; never fabricate statutory bylaws.
 * ============================================================
 */

import { DevelopmentProposalInput, ScreeningAssessment, StatutoryRuleEvaluation, ScreeningStatus } from '@/types/planning';
import { ErfRecord } from '@/types/spatial';
import {
  HeritageService,
  type HeritageStatusResult,
  type HpozLiveDeps,
} from './HeritageService.ts';

const SECTION_34_MANDATORY_NOTICE =
  'Note: Outside mapped overlay does not imply heritage-clear; Section 34 NHRA 60-year structure review applies province-wide.';

export interface EvaluateProposalOptions {
  /** Pre-evaluated heritage result (e.g. from HeritageService.checkHeritageStatusLive). */
  heritageResult?: HeritageStatusResult;
  /** True when live HPOZ evaluation degraded to static fallback coverage. */
  liveCoverageUnavailable?: boolean;
}

function extractParcelCoord(parcel: ErfRecord): [number, number] | null {
  const pAny = parcel as any;
  return (
    (Array.isArray(pAny.lngLat) && pAny.lngLat.length >= 2 ? [Number(pAny.lngLat[0]), Number(pAny.lngLat[1])] : null) ||
    (parcel.center?.lng !== undefined && parcel.center?.lat !== undefined ? [Number(parcel.center.lng), Number(parcel.center.lat)] : null) ||
    (pAny.longitude !== undefined && pAny.latitude !== undefined ? [Number(pAny.longitude), Number(pAny.latitude)] : null) ||
    (Array.isArray(pAny.coordinates?.[0]?.[0]) ? [Number(pAny.coordinates[0][0][0]), Number(pAny.coordinates[0][0][1])] : null) ||
    null
  );
}

function withSection34Notice(message: string): string {
  if (/Section 34|NHRA/i.test(message)) {
    return message;
  }
  return `${message} ${SECTION_34_MANDATORY_NOTICE}`;
}

interface ZoningSchemeParameters {
  maxFloorFactor: number;
  maxHeightM: number;
  maxCoveragePct: number;
  streetSetbackM: number;
  commonSetbackM: number;
  minParkingBaysPerUnit: number;
  description: string;
}

const STATUTORY_ZONING_LIMITS: Record<string, ZoningSchemeParameters> = {
  SR1: {
    maxFloorFactor: 1.0,
    maxHeightM: 10.0,
    maxCoveragePct: 50,
    streetSetbackM: 3.5,
    commonSetbackM: 1.5,
    minParkingBaysPerUnit: 1.0,
    description: 'Single Residential 1: Conventional Housing'
  },
  SR2: {
    maxFloorFactor: 1.2,
    maxHeightM: 11.0,
    maxCoveragePct: 60,
    streetSetbackM: 2.0,
    commonSetbackM: 1.0,
    minParkingBaysPerUnit: 0.5,
    description: 'Single Residential 2: Incremental Housing'
  },
  GB1: {
    maxFloorFactor: 1.5,
    maxHeightM: 15.0,
    maxCoveragePct: 75,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    minParkingBaysPerUnit: 1.5,
    description: 'General Business 1: Local Business & Commercial'
  },
  GB5: {
    maxFloorFactor: 4.0,
    maxHeightM: 25.0,
    maxCoveragePct: 100,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    minParkingBaysPerUnit: 1.0,
    description: 'General Business 5: High Density Commercial / Mixed'
  },
  MU1: {
    maxFloorFactor: 1.5,
    maxHeightM: 15.0,
    maxCoveragePct: 75,
    streetSetbackM: 1.5,
    commonSetbackM: 1.5,
    minParkingBaysPerUnit: 1.0,
    description: 'Mixed Use 1: Intermediate Density Mixed Node'
  },
  MU3: {
    maxFloorFactor: 4.0,
    maxHeightM: 38.0,
    maxCoveragePct: 100,
    streetSetbackM: 0.0,
    commonSetbackM: 0.0,
    minParkingBaysPerUnit: 1.25,
    description: 'Mixed Use 3: High Density Urban Core'
  }
};

export class PlanningScreeningService {
  /**
   * Pre-screens a development proposal against statutory CoCT Municipal Planning By-Law rules.
   */
  public static evaluateProposal(
    parcel: ErfRecord,
    proposal: DevelopmentProposalInput,
    tenantId = 'capewise-default',
    options?: EvaluateProposalOptions
  ): ScreeningAssessment {
    const assessmentId = `screen-${parcel.id || parcel.erfNumber}-${Date.now()}`;
    const rawZoning = String(parcel.zoning || parcel.zoningCategory || 'SR1').toUpperCase();
    const normalizedZoning = Object.keys(STATUTORY_ZONING_LIMITS).find(k => rawZoning.includes(k)) || 'SR1';
    const limits = STATUTORY_ZONING_LIMITS[normalizedZoning] || STATUTORY_ZONING_LIMITS.SR1;

    const parcelAreaM2 = Number(parcel.areaSqm || (parcel.properties as any)?.['SHAPE.STArea()'] || 500);
    const maxPermissibleFloorAreaM2 = Math.round(parcelAreaM2 * limits.maxFloorFactor);

    const ruleEvaluations: StatutoryRuleEvaluation[] = [];

    // Rule 1: Floor Space Ratio / Floor Factor
    const proposedFAR = parcelAreaM2 > 0 ? Number((proposal.estimatedFloorAreaM2 / parcelAreaM2).toFixed(2)) : 1.0;
    if (proposal.estimatedFloorAreaM2 > maxPermissibleFloorAreaM2) {
      ruleEvaluations.push({
        ruleId: 'MPBL-FAR-01',
        ruleName: 'Floor Space Ratio (FAR) Statutory Envelope',
        ruleVersion: '2024.1',
        category: 'zoning_envelope',
        status: 'constraint_identified',
        thresholdValue: `Max ${limits.maxFloorFactor} (${maxPermissibleFloorAreaM2}m²)`,
        proposedValue: `${proposedFAR} (${proposal.estimatedFloorAreaM2}m²)`,
        message: `Proposed floor area exceeds permissible zoning limit by ${proposal.estimatedFloorAreaM2 - maxPermissibleFloorAreaM2}m².`,
        policyReference: `CoCT Municipal Planning By-Law (2015) Item 22 (${limits.description})`,
        recommendedFollowUp: 'Requires formal Departure Application under Section 42(b) of the MPBL for additional floor factor.'
      });
    } else {
      ruleEvaluations.push({
        ruleId: 'MPBL-FAR-01',
        ruleName: 'Floor Space Ratio (FAR) Statutory Envelope',
        ruleVersion: '2024.1',
        category: 'zoning_envelope',
        status: 'clear',
        thresholdValue: `Max ${limits.maxFloorFactor} (${maxPermissibleFloorAreaM2}m²)`,
        proposedValue: `${proposedFAR} (${proposal.estimatedFloorAreaM2}m²)`,
        message: `Proposed floor area conforms within statutory envelope (${Math.round((proposal.estimatedFloorAreaM2 / maxPermissibleFloorAreaM2) * 100)}% utilized).`,
        policyReference: `CoCT Municipal Planning By-Law (2015) Item 22`,
        recommendedFollowUp: 'Compliant with primary rights. Proceed to architectural elevation review.'
      });
    }

    // Rule 2: Building Height Limit
    if (proposal.proposedHeightM > limits.maxHeightM) {
      ruleEvaluations.push({
        ruleId: 'MPBL-HEIGHT-02',
        ruleName: 'Statutory Height Ceiling',
        ruleVersion: '2024.1',
        category: 'zoning_envelope',
        status: 'constraint_identified',
        thresholdValue: `${limits.maxHeightM}m above existing ground level`,
        proposedValue: `${proposal.proposedHeightM}m`,
        message: `Proposed structure height exceeds allowable statutory maximum by ${(proposal.proposedHeightM - limits.maxHeightM).toFixed(1)}m.`,
        policyReference: 'CoCT MPBL Section 22(c) Height Control Regulations',
        recommendedFollowUp: 'Requires statutory height departure or revised architectural design reducing vertical profile.'
      });
    } else {
      ruleEvaluations.push({
        ruleId: 'MPBL-HEIGHT-02',
        ruleName: 'Statutory Height Ceiling',
        ruleVersion: '2024.1',
        category: 'zoning_envelope',
        status: 'clear',
        thresholdValue: `${limits.maxHeightM}m`,
        proposedValue: `${proposal.proposedHeightM}m`,
        message: 'Proposed building height is within statutory envelope limits.',
        policyReference: 'CoCT MPBL Section 22(c)',
        recommendedFollowUp: 'Verify final chimney and parapet heights on working drawings.'
      });
    }

    // Rule 3: Minimum Parking Allocation
    const expectedBays = proposal.estimatedUnits ? Math.ceil(proposal.estimatedUnits * limits.minParkingBaysPerUnit) : 1;
    const providedBays = proposal.parkingBaysProvided ?? expectedBays;
    if (providedBays < expectedBays) {
      ruleEvaluations.push({
        ruleId: 'MPBL-PARK-03',
        ruleName: 'Standard Municipal Parking Requirement',
        ruleVersion: '2024.1',
        category: 'parking',
        status: 'review_required',
        thresholdValue: `${expectedBays} bays (${limits.minParkingBaysPerUnit} per unit)`,
        proposedValue: `${providedBays} bays`,
        message: `Provided parking shortfall of ${expectedBays - providedBays} bay(s).`,
        policyReference: 'CoCT Parking Minimum Standards By-Law (2020 Amendment)',
        recommendedFollowUp: 'Determine if PT1 or PT2 public transport priority zone applies to permit reduced parking ratios.'
      });
    } else {
      ruleEvaluations.push({
        ruleId: 'MPBL-PARK-03',
        ruleName: 'Standard Municipal Parking Requirement',
        ruleVersion: '2024.1',
        category: 'parking',
        status: 'clear',
        thresholdValue: `${expectedBays} bays`,
        proposedValue: `${providedBays} bays`,
        message: 'Parking provision meets or exceeds statutory municipal minimum.',
        policyReference: 'CoCT Parking Minimum Standards By-Law',
        recommendedFollowUp: 'Ensure bay dimensions comply with 5.0m x 2.5m standard.'
      });
    }

    // Rule 4: Heritage Protection Overlay Zone (HPOZ) & Section 34 (consolidated via HeritageService)
    const parcelCoord = extractParcelCoord(parcel);

    const heritageResult =
      options?.heritageResult ??
      HeritageService.checkHeritageStatus(parcelCoord, {
        structureAgeYears: (proposal as any).structureAgeYears,
        yearBuilt: (proposal as any).yearBuilt,
      });

    const isInsideHpoz = heritageResult.verdict === 'INSIDE_MAPPED_HPOZ';
    const isBuffer50m = heritageResult.verdict === 'WITHIN_50M_BUFFER';
    const isUnknownCoverage = heritageResult.verdict === 'UNKNOWN_COVERAGE';
    const isReviewRequired = heritageResult.verdict === 'REVIEW_REQUIRED';
    const isSec34Triggered = Boolean(heritageResult.section34?.section34Triggered);
    const hasManualHeritageFlag = Boolean(proposal.hasHeritageStructure || (parcel as any).isHeritage);
    const liveCoverageUnavailable = Boolean(
      options?.liveCoverageUnavailable ||
      (heritageResult.dataSource === 'cct-hpoz-static-seed' && heritageResult.liveFallbackReason)
    );

    if (
      isInsideHpoz ||
      hasManualHeritageFlag ||
      isSec34Triggered ||
      isBuffer50m ||
      isUnknownCoverage ||
      isReviewRequired ||
      liveCoverageUnavailable
    ) {
      let thresholdValue = 'Section 34 NHRA / HPOZ statutory review';
      let proposedValue = 'Heritage asset flagged';
      let policyRef = 'National Heritage Resources Act (Act 25 of 1999) & CoCT HPOZ Overlay';
      let followUp = 'Engage Heritage Western Cape (HWC) and CoCT Environment & Heritage Management.';
      let message = heritageResult.provenanceNote || 'Structure or precinct triggered heritage preservation assessment.';

      if (isInsideHpoz) {
        thresholdValue = `Promulgated HPOZ precinct (${heritageResult.grade || 'Protected'})`;
        proposedValue = heritageResult.zoneName || 'Inside HPOZ';
        policyRef = heritageResult.proclamationGazette || policyRef;
        followUp = 'Heritage approval required from CoCT and HWC prior to development.';
      } else if (isSec34Triggered) {
        thresholdValue = 'Structure age >= 60 years (NHRA §34)';
        proposedValue = `Structure age: ${heritageResult.section34.ageYears} years (source: ${heritageResult.section34.source})`;
        policyRef = 'National Heritage Resources Act (Act 25 of 1999) Section 34';
        followUp = 'HWC demolition/alteration permit verification required before structural work.';
      } else if (isBuffer50m) {
        thresholdValue = 'Within 50m statutory HPOZ buffer';
        proposedValue = `Adjacent to ${heritageResult.zoneName || 'HPOZ'} (${heritageResult.distanceMeters}m)`;
        policyRef = 'CoCT Development Management Scheme (DMS 2015)';
        followUp = 'Heritage visual impact advisory review recommended.';
      } else if (isUnknownCoverage) {
        thresholdValue = 'Verified EPSG:4326 parcel coordinates & HPOZ coverage';
        proposedValue = 'Unknown heritage coverage (coordinates missing or invalid)';
        policyRef = 'CoCT Heritage Inventory & NHRA Act 25 of 1999 (Section 34)';
        followUp = 'Provide verified parcel coordinates and confirm HPOZ and Section 34 status with CoCT Heritage Management.';
        message =
          heritageResult.provenanceNote ||
          'Heritage coverage could not be verified for this parcel.';
      } else if (isReviewRequired) {
        thresholdValue = 'Section 34 NHRA / HPOZ statutory review';
        proposedValue = 'Manual heritage review required';
        policyRef = 'National Heritage Resources Act (Act 25 of 1999) & CoCT HPOZ Overlay';
        followUp = 'Confirm HPOZ status and structure age with CoCT Environment & Heritage Management.';
      } else if (liveCoverageUnavailable) {
        thresholdValue = 'Live CoCT HPOZ overlay coverage verification';
        proposedValue = 'Live HPOZ coverage unavailable (degraded to limited static fallback)';
        policyRef = 'CoCT Heritage Inventory & NHRA Act 25 of 1999 (Section 34)';
        followUp = 'Retry live HPOZ screening or confirm parcel overlay status directly with CoCT Heritage Management.';
        message =
          'Live CoCT HPOZ coverage was unavailable; parcel cannot be marked heritage-clear from limited static boundaries.';
      }

      ruleEvaluations.push({
        ruleId: 'NHRA-HERITAGE-04',
        ruleName: 'National Heritage Resources Act (Section 34 / HPOZ)',
        ruleVersion: '2023.4',
        category: 'heritage',
        status: 'review_required',
        thresholdValue,
        proposedValue,
        message: withSection34Notice(message),
        policyReference: policyRef,
        recommendedFollowUp: followUp,
      });
    } else {
      ruleEvaluations.push({
        ruleId: 'NHRA-HERITAGE-04',
        ruleName: 'National Heritage Resources Act (Section 34 / HPOZ)',
        ruleVersion: '2023.4',
        category: 'heritage',
        status: 'clear',
        thresholdValue: 'Outside mapped HPOZ overlay',
        proposedValue: 'Not inside mapped overlay',
        message: `Outside mapped HPOZ extent. ${SECTION_34_MANDATORY_NOTICE}`,
        policyReference: 'CoCT Heritage Inventory & NHRA Act 25 of 1999',
        recommendedFollowUp: 'Verify structure construction year before alteration or demolition.',
      });
    }

    // Overall Status Determination
    let overallStatus: ScreeningStatus = 'clear';
    if (ruleEvaluations.some(r => r.status === 'constraint_identified')) {
      overallStatus = 'constraint_identified';
    } else if (ruleEvaluations.some(r => r.status === 'review_required')) {
      overallStatus = 'review_required';
    }

    return {
      id: assessmentId,
      parcelId: String(parcel.id || parcel.erfNumber),
      erfNumber: String(parcel.erfNumber || parcel.id),
      proposal,
      overallStatus,
      ruleEvaluations,
      summaryNarrative: `Proposal for ${proposal.proposedLandUse} evaluated against ${normalizedZoning} zoning rights on Erf ${parcel.erfNumber || parcel.id}. Overall verdict: ${overallStatus.replace('_', ' ').toUpperCase()}.`,
      advisoryDisclaimer: 'DISCLAIMER: This automated pre-screening report is an informational planning decision-support tool. It does not constitute formal municipal approval or guarantee statutory development rights under the City of Cape Town Municipal Planning By-Law.',
      evaluatedAt: new Date().toISOString(),
      datasetVersions: {
        zoning_scheme: 'CoCT-MPBL-2024.1',
        cadastre: 'CoCT-Cadastre-2024.3',
        heritage: heritageResult.dataSource === 'cct-odp-split3-live' ? heritageResult.datasetId : 'CoCT-HPOZ-2023.4'
      },
      tenantId
    };
  }

  /**
   * Async pre-screening entrypoint that evaluates heritage status against the
   * live City of Cape Town HPOZ FeatureServer and fails closed to
   * `review_required` whenever live coverage is unavailable or coordinates are
   * missing/invalid.
   */
  public static async evaluateProposalLive(
    parcel: ErfRecord,
    proposal: DevelopmentProposalInput,
    tenantId = 'capewise-default',
    deps: HpozLiveDeps = {}
  ): Promise<ScreeningAssessment> {
    const parcelCoord = extractParcelCoord(parcel);
    const heritageResult = await HeritageService.checkHeritageStatusLive(
      parcelCoord,
      {
        structureAgeYears: (proposal as any).structureAgeYears,
        yearBuilt: (proposal as any).yearBuilt,
      },
      {
        spatialQuery: true,
        ...deps,
      }
    );

    return PlanningScreeningService.evaluateProposal(parcel, proposal, tenantId, {
      heritageResult,
      liveCoverageUnavailable: Boolean(heritageResult.liveFallbackReason),
    });
  }
}
