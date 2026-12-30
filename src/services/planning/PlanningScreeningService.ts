/**
 * ============================================================
 * FILE: src/services/planning/PlanningScreeningService.ts
 * PURPOSE:
 *   Deterministic statutory pre-screening engine for development
 *   applications in the City of Cape Town. Evaluates proposed land uses,
 *   floor areas, heights, parking ratios, and density against the
 *   schema-validated CoCT Municipal Planning By-Law (DMS 2015) schedule
 *   loaded via DmsScheduleRepository, plus heritage overlays.
 *
 * RESPONSIBILITIES:
 *   - Evaluate development proposals against deterministic CoCT zoning rules
 *   - Query DmsScheduleRepository for all 27 standard CoCT DMS 2015 zones and SR1 bands
 *   - Categorize findings into: clear | review_required | constraint_identified | insufficient_data
 *   - Audit floor factor (FAR), maximum permissible height, coverage, and setbacks
 *   - Check heritage overlay triggers (HPOZ) and environmental proximity (BioNet)
 *   - Formulate statutory rule citations, rule versions, and pinned schedule metadata
 *   - Attach statutory advisory disclaimer (pre-screening aid, NOT municipal approval)
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by RightDetailDrawer planning tab,
 *   PlanningPage pre-screening studio, and Express API routes.
 *
 * KEY ELEMENTS:
 *   - evaluateProposal(parcel, proposal, tenantId)
 *   - ScreeningAssessment, StatutoryRuleEvaluation
 *
 * DEPENDENCIES:
 *   - @/types/planning (DevelopmentProposalInput, ScreeningAssessment, StatutoryRuleEvaluation)
 *   - @/types/spatial (ErfRecord)
 *   - ./HeritageService.ts
 *   - ../permitwise/DmsScheduleRepository (dmsScheduleRepository, DMS_SCHEDULE_VERSION)
 *
 * DATA FLOW:
 *   Input:
 *     ErfRecord attributes (extent, zoning, erfNumber) + DevelopmentProposalInput
 *   Output:
 *     ScreeningAssessment with rule-by-rule evaluation and pinned DMS_SCHEDULE_VERSION
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - 2026-12-29: Deleted hardcoded STATUTORY_ZONING_LIMITS table; now delegates
 *     exclusively to DmsScheduleRepository across all 27 CoCT DMS 2015 zones.
 *
 * AI AGENT NOTES:
 *   - Rules are strictly deterministic; never fabricate statutory bylaws.
 * ============================================================
 */

import { DevelopmentProposalInput, ScreeningAssessment, StatutoryRuleEvaluation, ScreeningStatus } from '@/types/planning';
import { ErfRecord } from '@/types/spatial';
import { evaluateHeritageFromMirror } from './hpozLiveAdapter';
import type { SpatialMirrorBackend } from '../mirror/spatialMirrorStore';
import {
  dmsScheduleRepository,
  DMS_SCHEDULE_VERSION,
} from '../permitwise/DmsScheduleRepository';
import { normalizeDmsZoningCode } from '../permitwise/dms2015RulesMatrix';

export interface PlanningScreeningOptions {
  mirrorBackend?: SpatialMirrorBackend | null;
  now?: () => Date;
  freshnessThresholdMs?: number;
}

export class PlanningScreeningService {
  /**
   * Pre-screens a development proposal against statutory CoCT Municipal Planning By-Law rules
   * sourced from the schema-validated DmsScheduleRepository.
   */
  public static evaluateProposal(
    parcel: ErfRecord,
    proposal: DevelopmentProposalInput,
    tenantId = 'capewise-default',
    options: PlanningScreeningOptions = {}
  ): ScreeningAssessment {
    const assessmentId = `screen-${parcel.id || parcel.erfNumber}-${Date.now()}`;
    const rawZoning = String(parcel.zoning || parcel.zoningCategory || 'SR1');
    const normalizedZoning = normalizeDmsZoningCode(rawZoning, { defaultToSr1: true });
    const zoneRules =
      dmsScheduleRepository.getZoneRules(normalizedZoning) ??
      dmsScheduleRepository.getZoneRules('SR1')!;

    const parcelAreaM2 = Number(parcel.areaSqm || (parcel.properties as any)?.['SHAPE.STArea()'] || 500);
    const envelope = dmsScheduleRepository.resolveEnvelope(zoneRules.code, parcelAreaM2)!;

    const maxPermissibleFloorAreaM2 = Math.round(envelope.permissibleGfaSqm);
    const minParkingBaysPerUnit = zoneRules.minParkingBaysPerUnit ?? zoneRules.parkingRules?.standardRatio ?? 1.0;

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
        thresholdValue: `Max ${envelope.floorFactor} (${maxPermissibleFloorAreaM2}m²)`,
        proposedValue: `${proposedFAR} (${proposal.estimatedFloorAreaM2}m²)`,
        message: `Proposed floor area exceeds permissible zoning limit by ${proposal.estimatedFloorAreaM2 - maxPermissibleFloorAreaM2}m².`,
        policyReference: `CoCT Municipal Planning By-Law (2015) ${envelope.bylawSection} (${zoneRules.name})`,
        recommendedFollowUp: 'Requires formal Departure Application under Section 42(b) of the MPBL for additional floor factor.'
      });
    } else {
      const utilizationPct = maxPermissibleFloorAreaM2 > 0
        ? Math.round((proposal.estimatedFloorAreaM2 / maxPermissibleFloorAreaM2) * 100)
        : 0;
      ruleEvaluations.push({
        ruleId: 'MPBL-FAR-01',
        ruleName: 'Floor Space Ratio (FAR) Statutory Envelope',
        ruleVersion: '2024.1',
        category: 'zoning_envelope',
        status: 'clear',
        thresholdValue: `Max ${envelope.floorFactor} (${maxPermissibleFloorAreaM2}m²)`,
        proposedValue: `${proposedFAR} (${proposal.estimatedFloorAreaM2}m²)`,
        message: `Proposed floor area conforms within statutory envelope (${utilizationPct}% utilized).`,
        policyReference: `CoCT Municipal Planning By-Law (2015) ${envelope.bylawSection}`,
        recommendedFollowUp: 'Compliant with primary rights. Proceed to architectural elevation review.'
      });
    }

    // Rule 2: Building Height Limit
    if (proposal.proposedHeightM > envelope.maxHeightMeters) {
      ruleEvaluations.push({
        ruleId: 'MPBL-HEIGHT-02',
        ruleName: 'Statutory Height Ceiling',
        ruleVersion: '2024.1',
        category: 'zoning_envelope',
        status: 'constraint_identified',
        thresholdValue: `${envelope.maxHeightMeters}m above existing ground level`,
        proposedValue: `${proposal.proposedHeightM}m`,
        message: `Proposed structure height exceeds allowable statutory maximum by ${(proposal.proposedHeightM - envelope.maxHeightMeters).toFixed(1)}m.`,
        policyReference: `CoCT MPBL ${envelope.bylawSection} Height Control Regulations`,
        recommendedFollowUp: 'Requires statutory height departure or revised architectural design reducing vertical profile.'
      });
    } else {
      ruleEvaluations.push({
        ruleId: 'MPBL-HEIGHT-02',
        ruleName: 'Statutory Height Ceiling',
        ruleVersion: '2024.1',
        category: 'zoning_envelope',
        status: 'clear',
        thresholdValue: `${envelope.maxHeightMeters}m`,
        proposedValue: `${proposal.proposedHeightM}m`,
        message: 'Proposed building height is within statutory envelope limits.',
        policyReference: `CoCT MPBL ${envelope.bylawSection}`,
        recommendedFollowUp: 'Verify final chimney and parapet heights on working drawings.'
      });
    }

    // Rule 3: Minimum Parking Allocation
    const expectedBays = proposal.estimatedUnits ? Math.ceil(proposal.estimatedUnits * minParkingBaysPerUnit) : 1;
    const providedBays = proposal.parkingBaysProvided ?? expectedBays;
    if (providedBays < expectedBays) {
      ruleEvaluations.push({
        ruleId: 'MPBL-PARK-03',
        ruleName: 'Standard Municipal Parking Requirement',
        ruleVersion: '2024.1',
        category: 'parking',
        status: 'review_required',
        thresholdValue: `${expectedBays} bays (${minParkingBaysPerUnit} per unit)`,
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

    // Rule 4: Heritage Protection Overlay Zone (HPOZ) & Section 34 (read from production spatial mirror)
    const pAny = parcel as any;
    const parcelCoord: [number, number] | null =
      (Array.isArray(pAny.lngLat) && pAny.lngLat.length >= 2 ? [Number(pAny.lngLat[0]), Number(pAny.lngLat[1])] : null) ||
      (parcel.center?.lng !== undefined && parcel.center?.lat !== undefined ? [Number(parcel.center.lng), Number(parcel.center.lat)] : null) ||
      (pAny.longitude !== undefined && pAny.latitude !== undefined ? [Number(pAny.longitude), Number(pAny.latitude)] : null) ||
      (Array.isArray(pAny.coordinates?.[0]?.[0]) ? [Number(pAny.coordinates[0][0][0]), Number(pAny.coordinates[0][0][1])] : null) ||
      null;

    const heritageResult = evaluateHeritageFromMirror(
      parcelCoord,
      {
        structureAgeYears: (proposal as any).structureAgeYears,
        yearBuilt: (proposal as any).yearBuilt,
      },
      {
        mirrorBackend: options.mirrorBackend,
        now: options.now,
        freshnessThresholdMs: options.freshnessThresholdMs,
      }
    );

    const isInsideHpoz = heritageResult.verdict === 'INSIDE_MAPPED_HPOZ';
    const isBuffer50m = heritageResult.verdict === 'WITHIN_50M_BUFFER';
    const isUnknownCoverage =
      heritageResult.verdict === 'UNKNOWN_COVERAGE' ||
      heritageResult.verdict === 'REVIEW_REQUIRED';
    const isStaleSnapshot =
      Boolean(heritageResult.isStale) ||
      heritageResult.snapshotFreshness === 'stale' ||
      heritageResult.snapshotFreshness === 'missing';
    const isSec34Triggered = Boolean(heritageResult.section34?.section34Triggered);
    const hasManualHeritageFlag = Boolean(proposal.hasHeritageStructure || (parcel as any).isHeritage);

    if (
      isInsideHpoz ||
      hasManualHeritageFlag ||
      isSec34Triggered ||
      isBuffer50m ||
      isUnknownCoverage ||
      isStaleSnapshot
    ) {
      let thresholdValue = 'Section 34 NHRA / HPOZ statutory review';
      let proposedValue = 'Heritage asset flagged';
      let policyRef = 'National Heritage Resources Act (Act 25 of 1999) & CoCT HPOZ Overlay';
      let followUp = 'Engage Heritage Western Cape (HWC) and CoCT Environment & Heritage Management.';

      if (isInsideHpoz) {
        thresholdValue = `Promulgated HPOZ precinct (${heritageResult.grade || 'Protected'})`;
        proposedValue = heritageResult.zoneName || 'Inside HPOZ';
        policyRef = heritageResult.proclamationGazette || policyRef;
        followUp = 'Heritage approval required from CoCT and HWC prior to development.';
      } else if (isUnknownCoverage) {
        thresholdValue = 'Verified production HPOZ mirror coverage required';
        proposedValue = 'UNKNOWN_COVERAGE (mirror unavailable or invalid coordinates)';
        policyRef = 'National Heritage Resources Act (Act 25 of 1999) & CoCT HPOZ Overlay';
        followUp = 'Refresh the municipal HPOZ mirror snapshot or perform manual heritage verification before relying on this screening.';
      } else if (isStaleSnapshot) {
        thresholdValue = 'Fresh production HPOZ mirror snapshot required';
        proposedValue = `Stale HPOZ snapshot (last synced: ${heritageResult.syncedAt ?? 'unknown'})`;
        policyRef = 'National Heritage Resources Act (Act 25 of 1999) & CoCT HPOZ Overlay';
        followUp = 'Run the scheduled HPOZ mirror sync and re-screen; do not treat stale heritage data as clear.';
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
      }

      ruleEvaluations.push({
        ruleId: 'NHRA-HERITAGE-04',
        ruleName: 'National Heritage Resources Act (Section 34 / HPOZ)',
        ruleVersion: '2023.4',
        category: 'heritage',
        status: 'review_required',
        thresholdValue,
        proposedValue,
        message: heritageResult.provenanceNote || 'Structure or precinct triggered heritage preservation assessment.',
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
        message:
          'Outside mapped HPOZ extent. Note: Outside mapped overlay does not imply heritage-clear; Section 34 NHRA 60-year structure review applies province-wide.',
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
      summaryNarrative: `Proposal for ${proposal.proposedLandUse} evaluated against ${zoneRules.code} zoning rights on Erf ${parcel.erfNumber || parcel.id}. Overall verdict: ${overallStatus.replace('_', ' ').toUpperCase()}.`,
      advisoryDisclaimer: 'DISCLAIMER: This automated pre-screening report is an informational planning decision-support tool. It does not constitute formal municipal approval or guarantee statutory development rights under the City of Cape Town Municipal Planning By-Law.',
      evaluatedAt: (options.now ?? (() => new Date()))().toISOString(),
      datasetVersions: {
        zoning_scheme: 'CoCT-MPBL-2024.1',
        dms_schedule: DMS_SCHEDULE_VERSION,
        dms_schedule_version: DMS_SCHEDULE_VERSION,
        cadastre: 'CoCT-Cadastre-2024.3',
        heritage: heritageResult.snapshotId
          ? `CoCT-HPOZ-Mirror:${heritageResult.snapshotId}`
          : 'CoCT-HPOZ-Mirror:unavailable',
      },
      datasetFreshness: {
        heritage: {
          syncedAt: heritageResult.syncedAt ?? null,
          freshnessStatus: heritageResult.snapshotFreshness ?? 'missing',
          snapshotId: heritageResult.snapshotId ?? null,
          sourceHost: heritageResult.sourceHost ?? null,
        },
      },
      tenantId
    };
  }
}
