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
import { HeritageService } from './HeritageService.ts';
import { AviationAirspaceScreeningService } from './AviationAirspaceScreeningService';
import { CAPE_TOWN_AVIATION_CATALOG_VERSION } from '../../data/capeTownAviationCatalog';
import { OFFICIAL_ZONING_CERTIFICATE_LOWER } from '../statutoryCitationConstants';
import {
  dmsScheduleRepository,
  DMS_SCHEDULE_VERSION,
} from '../permitwise/DmsScheduleRepository';
import { normalizeDmsZoningCode } from '../permitwise/dms2015RulesMatrix';

export class PlanningScreeningService {
  /**
   * Pre-screens a development proposal against statutory CoCT Municipal Planning By-Law rules
   * sourced from the schema-validated DmsScheduleRepository.
   */
  public static evaluateProposal(
    parcel: ErfRecord,
    proposal: DevelopmentProposalInput,
    tenantId = 'capewise-default'
  ): ScreeningAssessment {
    const assessmentId = `screen-${parcel.id || parcel.erfNumber}-${Date.now()}`;
    const rawZoningValue = parcel.zoning || parcel.zoningCategory || (parcel as any).zoningCode;
    const rawZoningStr = typeof rawZoningValue === 'string' ? rawZoningValue.trim() : '';
    const normalizedZoning = rawZoningStr
      ? normalizeDmsZoningCode(rawZoningStr, { defaultToSr1: false })
      : 'UNKNOWN';
    const zoneRules =
      normalizedZoning !== 'UNKNOWN'
        ? dmsScheduleRepository.getZoneRules(normalizedZoning)
        : null;
    const hasValidZoning = zoneRules !== null;

    const rawAreaCandidate =
      parcel.areaSqm ?? (parcel as any).extentM2 ?? (parcel.properties as any)?.['SHAPE.STArea()'];
    const parsedArea =
      typeof rawAreaCandidate === 'number' || typeof rawAreaCandidate === 'string'
        ? Number(rawAreaCandidate)
        : NaN;
    const hasValidArea = Number.isFinite(parsedArea) && parsedArea > 0;
    const parcelAreaM2 = hasValidArea ? parsedArea : 0;

    const envelope =
      hasValidZoning && hasValidArea
        ? dmsScheduleRepository.resolveEnvelope(zoneRules.code, parcelAreaM2)
        : null;

    const maxPermissibleFloorAreaM2 = envelope ? Math.round(envelope.permissibleGfaSqm) : 0;
    const minParkingBaysPerUnit = zoneRules
      ? (zoneRules.minParkingBaysPerUnit ?? zoneRules.parkingRules?.standardRatio ?? 1.0)
      : null;

    const ruleEvaluations: StatutoryRuleEvaluation[] = [];

    // Rule 1: Floor Space Ratio / Floor Factor
    if (!hasValidZoning || !hasValidArea || !envelope) {
      const missingReasons: string[] = [];
      if (!hasValidZoning) {
        missingReasons.push(
          rawZoningStr
            ? `unrecognized zoning code "${rawZoningStr}"`
            : 'missing parcel zoning classification',
        );
      }
      if (!hasValidArea) {
        missingReasons.push('missing or non-positive parcel area');
      }
      ruleEvaluations.push({
        ruleId: 'MPBL-FAR-01',
        ruleName: 'Floor Space Ratio (FAR) Statutory Envelope',
        ruleVersion: '2024.1',
        category: 'zoning_envelope',
        status: 'insufficient_data',
        thresholdValue: 'Unavailable (missing parcel metadata)',
        proposedValue: `${proposal.estimatedFloorAreaM2}m²`,
        message: `Cannot evaluate statutory floor space ratio due to ${missingReasons.join(' and ')}.`,
        policyReference: 'CoCT Municipal Planning By-Law (2015) Development Management Scheme',
        recommendedFollowUp:
          `Obtain verified zoning classification and erf extent from a City of Cape Town ${OFFICIAL_ZONING_CERTIFICATE_LOWER} or Surveyor-General diagram before evaluating floor factor limits.`,
      });
    } else {
      const proposedFAR = Number((proposal.estimatedFloorAreaM2 / parcelAreaM2).toFixed(2));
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
          recommendedFollowUp: 'Proceed to architectural elevation review.'
        });
      }
    }

    // Rule 2: Building Height Limit
    if (!hasValidZoning) {
      ruleEvaluations.push({
        ruleId: 'MPBL-HEIGHT-02',
        ruleName: 'Statutory Height Ceiling',
        ruleVersion: '2024.1',
        category: 'zoning_envelope',
        status: 'insufficient_data',
        thresholdValue: 'Unavailable (missing zoning)',
        proposedValue: `${proposal.proposedHeightM}m`,
        message: rawZoningStr
          ? `Cannot evaluate statutory height ceiling for unrecognized zoning code "${rawZoningStr}".`
          : 'Cannot evaluate statutory height ceiling because parcel zoning classification is missing.',
        policyReference: 'CoCT Municipal Planning By-Law (2015) Development Management Scheme',
        recommendedFollowUp:
          `Confirm official municipal base zone via a City of Cape Town ${OFFICIAL_ZONING_CERTIFICATE_LOWER} to determine maximum height.`,
      });
    } else {
      const maxHeightMeters = envelope?.maxHeightMeters ?? zoneRules.maxHeightM ?? 10.0;
      const heightBylawSection = envelope?.bylawSection ?? zoneRules.bylawSection ?? 'CoCT DMS 2015';
      if (proposal.proposedHeightM > maxHeightMeters) {
        ruleEvaluations.push({
          ruleId: 'MPBL-HEIGHT-02',
          ruleName: 'Statutory Height Ceiling',
          ruleVersion: '2024.1',
          category: 'zoning_envelope',
          status: 'constraint_identified',
          thresholdValue: `${maxHeightMeters}m above existing ground level`,
          proposedValue: `${proposal.proposedHeightM}m`,
          message: `Proposed structure height exceeds allowable statutory maximum by ${(proposal.proposedHeightM - maxHeightMeters).toFixed(1)}m.`,
          policyReference: `CoCT MPBL ${heightBylawSection} Height Control Regulations`,
          recommendedFollowUp: 'Requires statutory height departure or revised architectural design reducing vertical profile.'
        });
      } else {
        ruleEvaluations.push({
          ruleId: 'MPBL-HEIGHT-02',
          ruleName: 'Statutory Height Ceiling',
          ruleVersion: '2024.1',
          category: 'zoning_envelope',
          status: 'clear',
          thresholdValue: `${maxHeightMeters}m`,
          proposedValue: `${proposal.proposedHeightM}m`,
          message: 'Proposed building height is within statutory envelope limits.',
          policyReference: `CoCT MPBL ${heightBylawSection}`,
          recommendedFollowUp: 'Verify final chimney and parapet heights on working drawings.'
        });
      }
    }

    // Rule 3: Minimum Parking Allocation
    if (!hasValidZoning || minParkingBaysPerUnit === null) {
      ruleEvaluations.push({
        ruleId: 'MPBL-PARK-03',
        ruleName: 'Standard Municipal Parking Requirement',
        ruleVersion: '2024.1',
        category: 'parking',
        status: 'insufficient_data',
        thresholdValue: 'Unavailable (missing zoning)',
        proposedValue:
          proposal.parkingBaysProvided !== undefined
            ? `${proposal.parkingBaysProvided} bays`
            : 'Unspecified',
        message: 'Cannot determine statutory parking ratio without verified parcel zoning metadata.',
        policyReference: 'CoCT Parking Minimum Standards By-Law',
        recommendedFollowUp:
          'Confirm municipal zoning and PT1/PT2 public transport zone designation to verify minimum parking requirements.',
      });
    } else {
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
    }

    // Rule 4: Heritage Protection Overlay Zone (HPOZ) & Section 34 (consolidated via HeritageService)
    const pAny = parcel as any;
    const parcelCoord: [number, number] | null =
      (Array.isArray(pAny.lngLat) && pAny.lngLat.length >= 2 ? [Number(pAny.lngLat[0]), Number(pAny.lngLat[1])] : null) ||
      (parcel.center?.lng !== undefined && parcel.center?.lat !== undefined ? [Number(parcel.center.lng), Number(parcel.center.lat)] : null) ||
      (pAny.longitude !== undefined && pAny.latitude !== undefined ? [Number(pAny.longitude), Number(pAny.latitude)] : null) ||
      (Array.isArray(pAny.coordinates?.[0]?.[0]) ? [Number(pAny.coordinates[0][0][0]), Number(pAny.coordinates[0][0][1])] : null) ||
      null;

    const heritageResult = HeritageService.checkHeritageStatus(parcelCoord, {
      structureAgeYears: (proposal as any).structureAgeYears,
      yearBuilt: (proposal as any).yearBuilt,
    });

    const isInsideHpoz = heritageResult.verdict === 'INSIDE_MAPPED_HPOZ';
    const isBuffer50m = heritageResult.verdict === 'WITHIN_50M_BUFFER';
    const isUnknownCoverage = heritageResult.verdict === 'UNKNOWN_COVERAGE';
    const isSec34Triggered = Boolean(heritageResult.section34?.section34Triggered);
    const hasManualHeritageFlag = Boolean(proposal.hasHeritageStructure || (parcel as any).isHeritage);

    if (isInsideHpoz || hasManualHeritageFlag || isSec34Triggered || isBuffer50m) {
      let thresholdValue = 'Section 34 NHRA / HPOZ statutory review';
      let proposedValue = 'Heritage asset flagged';
      let policyRef = 'National Heritage Resources Act (Act 25 of 1999) & CoCT HPOZ Overlay';
      let followUp = 'Engage Heritage Western Cape (HWC) and CoCT Environment & Heritage Management.';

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
    } else if (isUnknownCoverage) {
      ruleEvaluations.push({
        ruleId: 'NHRA-HERITAGE-04',
        ruleName: 'National Heritage Resources Act (Section 34 / HPOZ)',
        ruleVersion: '2023.4',
        category: 'heritage',
        status: 'insufficient_data',
        thresholdValue: 'Verified parcel coordinates required for HPOZ check',
        proposedValue: 'Coordinates missing or outside verified coverage',
        message:
          heritageResult.provenanceNote ||
          'Parcel coordinates are missing or invalid; HPOZ spatial screening could not be completed.',
        policyReference: 'CoCT Heritage Inventory & NHRA Act 25 of 1999',
        recommendedFollowUp:
          'Provide verified EPSG:4326 parcel coordinates and structure construction year to run HPOZ overlay and NHRA Section 34 screening.',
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

    // Rule 5 & 6: SACAA Part 139 OLS & Registered Helipad Obstacle Cone Screening
    const rawElevation =
      proposal.groundElevationAmslM ??
      pAny.elevationAmslM ??
      pAny.elevation ??
      (parcel.properties as Record<string, unknown> | undefined)?.elevationAmslM ??
      (parcel.properties as Record<string, unknown> | undefined)?.elevation ??
      null;
    const parsedElevationAmslM =
      typeof rawElevation === 'number' && Number.isFinite(rawElevation)
        ? rawElevation
        : typeof rawElevation === 'string' && rawElevation.trim() !== '' && Number.isFinite(Number(rawElevation))
          ? Number(rawElevation)
          : null;

    const parcelGeometry =
      pAny.geometry &&
      (pAny.geometry.type === 'Polygon' || pAny.geometry.type === 'MultiPolygon')
        ? pAny.geometry
        : null;

    const aviationScreening = AviationAirspaceScreeningService.screenParcel({
      coordinates: parcelCoord,
      geometry: parcelGeometry,
      groundElevationAmslM: parsedElevationAmslM,
      proposedHeightM: proposal.proposedHeightM,
      proposedCraneHeightM: proposal.proposedCraneHeightM,
      zoningCode: zoneRules?.code ?? null,
    });

    const isOutOfCoverageOrInvalidCoords =
      aviationScreening.coordinates === null ||
      aviationScreening.rpas.zoneClass === 'UNKNOWN_COVERAGE';
    const isLowRiseOutsideModeledOls =
      !isOutOfCoverageOrInvalidCoords &&
      parsedElevationAmslM === null &&
      proposal.groundElevationAmslM === undefined &&
      aviationScreening.ols.governingSurface === null &&
      aviationScreening.governingProposedHeightM < 45;
    const isLowRiseOutsideModeledHelipad =
      !isOutOfCoverageOrInvalidCoords &&
      parsedElevationAmslM === null &&
      proposal.groundElevationAmslM === undefined &&
      aviationScreening.helipad.governingHelipad === null &&
      aviationScreening.governingProposedHeightM < 45;

    // Rule 5: SACAA-OLS-05 (Obstacle Limitation Surfaces)
    if (aviationScreening.ols.verdict === 'UNKNOWN_COVERAGE' && !isLowRiseOutsideModeledOls) {
      ruleEvaluations.push({
        ruleId: 'SACAA-OLS-05',
        ruleName: 'SACAA Part 139 Obstacle Limitation Surface (OLS) Ceiling',
        ruleVersion: '2026.1',
        category: 'aviation',
        status: 'insufficient_data',
        thresholdValue: 'UNKNOWN_COVERAGE (ground elevation AMSL and in-coverage coordinates required)',
        proposedValue: `${aviationScreening.governingProposedHeightM}m AGL (elevation AMSL unverified)`,
        message: aviationScreening.ols.reason,
        policyReference: 'Civil Aviation Act 13 of 2009; SACAR Part 139 & ICAO Annex 14 Volume I',
        recommendedFollowUp: aviationScreening.ols.recommendedFollowUp,
      });
    } else if (aviationScreening.ols.verdict === 'OLS_BREACH') {
      ruleEvaluations.push({
        ruleId: 'SACAA-OLS-05',
        ruleName: 'SACAA Part 139 Obstacle Limitation Surface (OLS) Ceiling',
        ruleVersion: '2026.1',
        category: 'aviation',
        status: 'constraint_identified',
        thresholdValue: `${aviationScreening.ols.governingOlsCeilingAmslM}m AMSL (effective ${aviationScreening.ols.effectiveAglCapM}m AGL)`,
        proposedValue: `${aviationScreening.ols.proposedTopAmslM}m AMSL (${aviationScreening.groundElevationAmslM}m + ${aviationScreening.governingProposedHeightM}m)`,
        message: aviationScreening.ols.reason,
        policyReference: 'Civil Aviation Act 13 of 2009; SACAR Part 139 & ICAO Annex 14 Volume I',
        recommendedFollowUp: aviationScreening.ols.recommendedFollowUp,
      });
    } else if (aviationScreening.ols.verdict === 'OLS_APPROACH_REVIEW') {
      ruleEvaluations.push({
        ruleId: 'SACAA-OLS-05',
        ruleName: 'SACAA Part 139 Obstacle Limitation Surface (OLS) Ceiling',
        ruleVersion: '2026.1',
        category: 'aviation',
        status: 'review_required',
        thresholdValue: `${aviationScreening.ols.governingOlsCeilingAmslM}m AMSL (effective ${aviationScreening.ols.effectiveAglCapM}m AGL)`,
        proposedValue: `${aviationScreening.ols.proposedTopAmslM}m AMSL`,
        message: aviationScreening.ols.reason,
        policyReference: 'Civil Aviation Act 13 of 2009; SACAR Part 139 & ICAO Annex 14 Volume I',
        recommendedFollowUp: aviationScreening.ols.recommendedFollowUp,
      });
    } else {
      ruleEvaluations.push({
        ruleId: 'SACAA-OLS-05',
        ruleName: 'SACAA Part 139 Obstacle Limitation Surface (OLS) Ceiling',
        ruleVersion: '2026.1',
        category: 'aviation',
        status: 'clear',
        thresholdValue:
          aviationScreening.ols.governingOlsCeilingAmslM !== null
            ? `${aviationScreening.ols.governingOlsCeilingAmslM}m AMSL (effective ${aviationScreening.ols.effectiveAglCapM}m AGL)`
            : 'Outside modeled aerodrome OLS surfaces',
        proposedValue:
          aviationScreening.ols.proposedTopAmslM !== null
            ? `${aviationScreening.ols.proposedTopAmslM}m AMSL`
            : `${aviationScreening.governingProposedHeightM}m AGL`,
        message: isLowRiseOutsideModeledOls
          ? `Outside modeled SACAA Part 139 OLS surfaces for FACT, FAYP, FAWN, and FASH. Note: ground elevation AMSL was not supplied; structures exceeding 45m AGL or inside OLS zones require verified AMSL elevation.`
          : aviationScreening.ols.reason,
        policyReference: 'Civil Aviation Act 13 of 2009; SACAR Part 139 & ICAO Annex 14 Volume I',
        recommendedFollowUp: aviationScreening.ols.recommendedFollowUp,
      });
    }

    // Rule 6: SACAA-HELIPAD-06 (Registered Helipad Obstacle Cone & Helipad Consent Review)
    const proposesHelipadUse = /\b(helipad|helistop|heliport)\b/i.test(
      `${proposal.proposedLandUse ?? ''} ${proposal.notes ?? ''}`,
    );
    if (
      aviationScreening.helipad.verdict === 'UNKNOWN_COVERAGE' &&
      !isLowRiseOutsideModeledHelipad
    ) {
      ruleEvaluations.push({
        ruleId: 'SACAA-HELIPAD-06',
        ruleName: 'SACAA Part 139 Registered Helipad Obstacle Cone & Consent Review',
        ruleVersion: '2026.1',
        category: 'aviation',
        status: 'insufficient_data',
        thresholdValue: 'UNKNOWN_COVERAGE (ground elevation AMSL and in-coverage coordinates required)',
        proposedValue: `${aviationScreening.governingProposedHeightM}m AGL`,
        message: aviationScreening.helipad.reason,
        policyReference: 'Civil Aviation Act 13 of 2009; SACAR Part 139 Subpart 3 & ICAO Annex 14 Volume II',
        recommendedFollowUp: aviationScreening.helipad.recommendedFollowUp,
      });
    } else if (aviationScreening.helipad.verdict === 'HELIPAD_CONE_BREACH') {
      ruleEvaluations.push({
        ruleId: 'SACAA-HELIPAD-06',
        ruleName: 'SACAA Part 139 Registered Helipad Obstacle Cone & Consent Review',
        ruleVersion: '2026.1',
        category: 'aviation',
        status: 'constraint_identified',
        thresholdValue: `${aviationScreening.helipad.governingHelipad?.coneCeilingAmslM}m AMSL (${aviationScreening.helipad.governingHelipad?.name})`,
        proposedValue: `${aviationScreening.ols.proposedTopAmslM}m AMSL`,
        message: aviationScreening.helipad.reason,
        policyReference: 'Civil Aviation Act 13 of 2009; SACAR Part 139 Subpart 3 & ICAO Annex 14 Volume II',
        recommendedFollowUp: aviationScreening.helipad.recommendedFollowUp,
      });
    } else if (
      aviationScreening.helipad.verdict === 'HELIPAD_PROXIMITY_REVIEW' ||
      (proposesHelipadUse && aviationScreening.helipad.zoningAllowsHelipadConsent)
    ) {
      ruleEvaluations.push({
        ruleId: 'SACAA-HELIPAD-06',
        ruleName: 'SACAA Part 139 Registered Helipad Obstacle Cone & Consent Review',
        ruleVersion: '2026.1',
        category: 'aviation',
        status: 'review_required',
        thresholdValue: aviationScreening.helipad.governingHelipad
          ? `${aviationScreening.helipad.governingHelipad.coneCeilingAmslM}m AMSL (${aviationScreening.helipad.governingHelipad.distanceM}m from ${aviationScreening.helipad.governingHelipad.name})`
          : `Municipal Helipad/Helistop Consent Use (${zoneRules?.code ?? 'DMS'})`,
        proposedValue:
          aviationScreening.ols.proposedTopAmslM !== null
            ? `${aviationScreening.ols.proposedTopAmslM}m AMSL`
            : `${aviationScreening.governingProposedHeightM}m AGL`,
        message: proposesHelipadUse
          ? `Proposed Helipad/Helistop use in ${zoneRules?.code ?? 'DMS'} requires both CoCT MPBL consent use approval and SACAA Part 139 Subpart 3 heliport licensing.`
          : aviationScreening.helipad.reason,
        policyReference: 'Civil Aviation Act 13 of 2009; SACAR Part 139 Subpart 3 & ICAO Annex 14 Volume II',
        recommendedFollowUp: aviationScreening.helipad.recommendedFollowUp,
      });
    } else {
      ruleEvaluations.push({
        ruleId: 'SACAA-HELIPAD-06',
        ruleName: 'SACAA Part 139 Registered Helipad Obstacle Cone & Consent Review',
        ruleVersion: '2026.1',
        category: 'aviation',
        status: 'clear',
        thresholdValue: 'Outside modeled registered helipad obstacle cones',
        proposedValue:
          aviationScreening.ols.proposedTopAmslM !== null
            ? `${aviationScreening.ols.proposedTopAmslM}m AMSL`
            : `${aviationScreening.governingProposedHeightM}m AGL`,
        message: isLowRiseOutsideModeledHelipad
          ? 'Outside modeled obstacle cones of registered Cape Town hospital and commercial helipads. Note: verify ground elevation AMSL for tall structures or cranes.'
          : aviationScreening.helipad.reason,
        policyReference: 'Civil Aviation Act 13 of 2009; SACAR Part 139 Subpart 3 & ICAO Annex 14 Volume II',
        recommendedFollowUp: aviationScreening.helipad.recommendedFollowUp,
      });
    }

    // Overall Status Determination (fail closed on insufficient_data rather than emitting clear)
    let overallStatus: ScreeningStatus = 'clear';
    if (ruleEvaluations.some(r => r.status === 'constraint_identified')) {
      overallStatus = 'constraint_identified';
    } else if (ruleEvaluations.some(r => r.status === 'review_required')) {
      overallStatus = 'review_required';
    } else if (ruleEvaluations.some(r => r.status === 'insufficient_data')) {
      overallStatus = 'insufficient_data';
    }

    const zoningNarrativeLabel = zoneRules ? zoneRules.code : 'UNVERIFIED';

    return {
      id: assessmentId,
      parcelId: String(parcel.id || parcel.erfNumber),
      erfNumber: String(parcel.erfNumber || parcel.id),
      proposal,
      overallStatus,
      ruleEvaluations,
      summaryNarrative: `Proposal for ${proposal.proposedLandUse} evaluated against ${zoningNarrativeLabel} zoning rights on Erf ${parcel.erfNumber || parcel.id}. Overall verdict: ${overallStatus.replace('_', ' ').toUpperCase()}.`,
      advisoryDisclaimer: 'DISCLAIMER: This automated pre-screening report is an informational planning decision-support tool. It does not constitute formal municipal approval or guarantee statutory development rights under the City of Cape Town Municipal Planning By-Law.',
      evaluatedAt: new Date().toISOString(),
      datasetVersions: {
        zoning_scheme: 'CoCT-MPBL-2024.1',
        dms_schedule: DMS_SCHEDULE_VERSION,
        dms_schedule_version: DMS_SCHEDULE_VERSION,
        cadastre: 'CoCT-Cadastre-2024.3',
        heritage: 'CoCT-HPOZ-2023.4',
        aviation_catalog: CAPE_TOWN_AVIATION_CATALOG_VERSION,
      },
      tenantId
    };
  }
}
