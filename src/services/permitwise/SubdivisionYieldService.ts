/**
 * ============================================================
 * FILE: src/services/permitwise/SubdivisionYieldService.ts
 * PURPOSE:
 *   Deterministic single-erf subdivision yield and compliance simulator
 *   under City of Cape Town DMS 2015 and MPBL 2015 s42(d).
 *
 * RESPONSIBILITIES:
 *   - Fail closed on missing/unsupported DMS 2015 zones or unrecognized subzones
 *     (never fabricate SR1 defaults)
 *   - Validate optional EPSG:4326 [longitude, latitude] coordinates and reject [0,0]
 *   - Model target portion counts, gross/net buildable areas, and panhandle strip deductions
 *   - Check minimum erf size, panhandle width (3m - 4m), and minimum street frontage rules
 *   - Flag residual building-line setback conflicts and coverage exceedances for existing structures
 *   - Surface missing overlay data warnings and MPBL s42(d) / s42(b) / s42(g) checklists
 *
 * ARCHITECTURE ROLE:
 *   Inverse single-erf counterpart to ConsolidationYieldService.ts. Consumed by
 *   SubdivisionYieldPanel.tsx, ConveyancerPackService.ts, and unit tests.
 *
 * KEY ELEMENTS:
 *   - SubdivisionYieldService.evaluateSubdivision(request)
 *   - SUBDIVISION_STATUTORY_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (getDmsZoningRules)
 *   - ./consentPrerequisiteChecklist (getChecklistForVerdict)
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *   - @/types/subdivisionYield
 *
 * DATA FLOW:
 *   Input: SubdivisionYieldRequest
 *   Output: SubdivisionYieldResult
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for single-erf subdivision yield & conveyancing workspace.
 * ============================================================
 */

import { getDmsZoningRules } from './dms2015RulesMatrix';
import { getChecklistForVerdict } from './consentPrerequisiteChecklist';
import { isValidLngLat, NULL_ISLAND_EPSILON_EXACT } from '@/utils/coordinateGuards';
import type {
  SubdivisionYieldRequest,
  SubdivisionYieldResult,
  SubdivisionPortionResult,
  SubdivisionWarning,
  RequiredMpblApplication,
} from '@/types/subdivisionYield';

export const SUBDIVISION_STATUTORY_DISCLAIMER =
  'Indicative statutory intelligence based on CoCT DMS 2015 and MPBL 2015 s42(d). Does not constitute a formal municipal zoning certificate, Surveyor-General diagram approval, or SACPLAN professional sign-off.';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export class SubdivisionYieldService {
  /**
   * Evaluates single-erf subdivision feasibility under CoCT DMS 2015.
   * Fails closed whenever zoning or subzone minimum erf size rules are missing.
   */
  static evaluateSubdivision(request: SubdivisionYieldRequest): SubdivisionYieldResult {
    const evaluatedAt = new Date().toISOString();
    const rawZone = typeof request.zoningCode === 'string' ? request.zoningCode.trim().toUpperCase() : '';
    const rawSubzone = typeof request.subzoneCode === 'string' ? request.subzoneCode.trim().toUpperCase() : '';
    const parentAreaSqm = Number.isFinite(request.erfAreaSqm) && request.erfAreaSqm > 0 ? round2(request.erfAreaSqm) : 0;
    const targetPortions = Math.max(2, Math.floor(Number.isFinite(request.targetPortions) ? request.targetPortions : 2));
    const accessType = request.accessType ?? 'DIRECT_STREET';
    const subdivisionChecklist = getChecklistForVerdict('SUBDIVISION_REQUIRED') ?? [];

    const warnings: SubdivisionWarning[] = [];
    const requiredApplications: RequiredMpblApplication[] = [];

    // 1. Validate optional EPSG:4326 [lng, lat] coordinates (reject Null Island [0,0])
    if (request.coordinates !== undefined) {
      const coords = request.coordinates;
      const isTuple = Array.isArray(coords) && coords.length === 2;
      if (!isTuple || !isValidLngLat(coords[0], coords[1], NULL_ISLAND_EPSILON_EXACT)) {
        warnings.push({
          code: 'INVALID_COORDINATES',
          severity: 'error',
          title: 'Invalid Spatial Coordinates',
          detail:
            'Parcel coordinates must be valid EPSG:4326 [longitude, latitude] values and cannot fall on [0, 0].',
        });
        return {
          ok: false,
          status: 'UNVERIFIED_FAIL_CLOSED',
          evaluatedAt,
          zoningCode: rawZone || 'UNVERIFIED',
          subzoneCode: rawSubzone || undefined,
          parentAreaSqm,
          targetPortions,
          maxCompliantPortions: 0,
          appliedRules: {
            minErfSizeSqm: null,
            panhandleMinWidthM: null,
            panhandleMaxWidthM: null,
            minStreetFrontageM: null,
            streetSetbackM: null,
            commonSetbackM: null,
            maxCoveragePct: null,
          },
          portions: [],
          warnings,
          requiredApplications: [],
          checklist: subdivisionChecklist,
          statutoryDisclaimer: SUBDIVISION_STATUTORY_DISCLAIMER,
        };
      }
    }

    // 2. Fail closed on missing or unsupported zoning (never fabricate SR1 defaults)
    const rules = rawZone ? getDmsZoningRules(rawZone) : null;
    if (
      !rules ||
      rules.category === 'OTHER' ||
      !rules.subdivisionAllowed ||
      typeof rules.minErfSizeSqm !== 'number'
    ) {
      warnings.push({
        code: 'UNVERIFIED_ZONE',
        severity: 'error',
        title: 'Unverified Zoning or Missing Subdivision Rules',
        detail:
          'This parcel lacks a supported DMS 2015 zoning designation with verified minimum erf size parameters. Perform a manual statutory zoning check before assuming subdivision eligibility.',
        statutoryReference: 'CoCT DMS 2015 / MPBL 2015 s42(d)',
      });
      return {
        ok: true,
        status: 'UNVERIFIED_FAIL_CLOSED',
        evaluatedAt,
        zoningCode: rawZone || 'UNVERIFIED',
        subzoneCode: rawSubzone || undefined,
        parentAreaSqm,
        targetPortions,
        maxCompliantPortions: 0,
        appliedRules: {
          minErfSizeSqm: null,
          panhandleMinWidthM: null,
          panhandleMaxWidthM: null,
          minStreetFrontageM: null,
          streetSetbackM: null,
          commonSetbackM: null,
          maxCoveragePct: null,
        },
        portions: [],
        warnings,
        requiredApplications: [],
        checklist: subdivisionChecklist,
        statutoryDisclaimer: SUBDIVISION_STATUTORY_DISCLAIMER,
      };
    }

    // 3. Resolve subzone minimum erf size (fail closed if an explicit subzone is unrecognized)
    let minErfSizeSqm = rules.minErfSizeSqm;
    if (rawSubzone) {
      const subzoneMap = rules.subzoneMinErfSizeSqm ?? {};
      if (typeof subzoneMap[rawSubzone] === 'number') {
        minErfSizeSqm = subzoneMap[rawSubzone];
      } else {
        warnings.push({
          code: 'MISSING_SUBZONE_MIN_ERF',
          severity: 'error',
          title: 'Unverified Subzone Minimum Erf Size',
          detail: `Subzone or overlay "${rawSubzone}" does not have a verified minimum erf size threshold in municipal rules. Complete a manual statutory check before proceeding.`,
          statutoryReference: 'CoCT DMS 2015 Subzone Schedule',
        });
        return {
          ok: true,
          status: 'UNVERIFIED_FAIL_CLOSED',
          evaluatedAt,
          zoningCode: rules.code,
          subzoneCode: rawSubzone,
          parentAreaSqm,
          targetPortions,
          maxCompliantPortions: 0,
          appliedRules: {
            minErfSizeSqm: null,
            panhandleMinWidthM: rules.panhandleMinWidthM ?? null,
            panhandleMaxWidthM: rules.panhandleMaxWidthM ?? null,
            minStreetFrontageM: rules.minStreetFrontageM ?? null,
            streetSetbackM: rules.streetSetbackM ?? null,
            commonSetbackM: rules.commonSetbackM ?? null,
            maxCoveragePct: rules.maxCoveragePct ?? null,
          },
          portions: [],
          warnings,
          requiredApplications: [],
          checklist: subdivisionChecklist,
          statutoryDisclaimer: SUBDIVISION_STATUTORY_DISCLAIMER,
        };
      }
    }

    const panhandleMinWidthM = rules.panhandleMinWidthM ?? 3.0;
    const panhandleMaxWidthM = rules.panhandleMaxWidthM ?? 4.0;
    const minStreetFrontageM = rules.minStreetFrontageM ?? 10.0;
    const streetSetbackM = rules.streetSetbackM ?? 3.5;
    const commonSetbackM = rules.commonSetbackM ?? 3.0;
    const maxCoveragePct = rules.maxCoveragePct ?? 50;

    // 4. Compute portion areas, panhandle strip deduction, and street frontage
    const panhandleWidthM =
      accessType === 'PANHANDLE'
        ? (typeof request.panhandleWidthM === 'number' && Number.isFinite(request.panhandleWidthM)
            ? round2(request.panhandleWidthM)
            : panhandleMinWidthM)
        : undefined;

    const estimatedErfDepthM = parentAreaSqm > 0 ? Math.sqrt(parentAreaSqm) : 0;
    const panhandleLengthM =
      accessType === 'PANHANDLE'
        ? (typeof request.panhandleLengthM === 'number' && Number.isFinite(request.panhandleLengthM) && request.panhandleLengthM > 0
            ? round2(request.panhandleLengthM)
            : round2(estimatedErfDepthM * 0.5))
        : 0;

    // Under CoCT DMS 2015, panhandle access leg area is excluded from the net buildable erf size
    const panhandleStripAreaSqm =
      accessType === 'PANHANDLE' && panhandleWidthM !== undefined
        ? round2(panhandleWidthM * panhandleLengthM)
        : 0;

    const totalFrontageM =
      typeof request.streetFrontageM === 'number' && Number.isFinite(request.streetFrontageM) && request.streetFrontageM > 0
        ? round2(request.streetFrontageM)
        : round2(estimatedErfDepthM);

    const panhandleWidthCompliant =
      accessType !== 'PANHANDLE' ||
      (panhandleWidthM !== undefined && panhandleWidthM >= panhandleMinWidthM);

    if (accessType === 'PANHANDLE' && panhandleWidthM !== undefined && panhandleWidthM < panhandleMinWidthM) {
      warnings.push({
        code: 'PANHANDLE_WIDTH_NON_COMPLIANT',
        severity: 'error',
        title: 'Panhandle Width Below DMS Minimum',
        detail: `Configured panhandle width (${panhandleWidthM} m) is below the ${rules.code} minimum of ${panhandleMinWidthM} m (standard statutory band ${panhandleMinWidthM}–${panhandleMaxWidthM} m).`,
        statutoryReference: 'CoCT DMS 2015 Item 140 / Panhandle Access',
      });
    }

    const grossPerPortionSqm = parentAreaSqm > 0 ? round2(parentAreaSqm / targetPortions) : 0;
    const portions: SubdivisionPortionResult[] = [];

    for (let i = 0; i < targetPortions; i++) {
      const isRearPanhandle = accessType === 'PANHANDLE' && i > 0;
      const portionAccess: 'DIRECT_STREET' | 'PANHANDLE' = isRearPanhandle ? 'PANHANDLE' : 'DIRECT_STREET';
      // Allocate panhandle deduction to the rear panhandle portion(s)
      const deductedSqm = isRearPanhandle
        ? round2(panhandleStripAreaSqm / Math.max(1, targetPortions - 1))
        : 0;
      const netBuildableAreaSqm = Math.max(0, round2(grossPerPortionSqm - deductedSqm));

      let portionFrontageM: number;
      if (accessType === 'PANHANDLE') {
        portionFrontageM = isRearPanhandle
          ? (panhandleWidthM ?? 0)
          : Math.max(0, round2(totalFrontageM - (panhandleWidthM ?? 0)));
      } else {
        portionFrontageM = round2(totalFrontageM / targetPortions);
      }

      const meetsMinErfSize = netBuildableAreaSqm >= minErfSizeSqm;
      const meetsAccessRule = isRearPanhandle ? panhandleWidthCompliant : true;
      const meetsFrontageRule = isRearPanhandle
        ? panhandleWidthCompliant
        : portionFrontageM >= minStreetFrontageM;

      portions.push({
        portionIndex: i + 1,
        label: i === 0 ? 'Remainder (Portion 1)' : `Portion ${i + 1}${isRearPanhandle ? ' (Panhandle)' : ''}`,
        grossAreaSqm: grossPerPortionSqm,
        netBuildableAreaSqm,
        panhandleDeductedSqm: deductedSqm,
        accessType: portionAccess,
        panhandleWidthM: isRearPanhandle ? panhandleWidthM : undefined,
        streetFrontageM: portionFrontageM,
        meetsMinErfSize,
        meetsAccessRule,
        meetsFrontageRule,
        requiredStreetSetbackM: streetSetbackM,
        requiredCommonSetbackM: commonSetbackM,
      });
    }

    // 5. Evaluate area, frontage, residual building-line, coverage, and overlay warnings
    const anyBelowMinErf = portions.some((p) => !p.meetsMinErfSize);
    if (anyBelowMinErf) {
      const smallestNet = Math.min(...portions.map((p) => p.netBuildableAreaSqm));
      warnings.push({
        code: 'BELOW_MIN_ERF_SIZE',
        severity: 'error',
        title: 'Resulting Portion Below Minimum Erf Size',
        detail: `Smallest resulting net buildable portion (${smallestNet} m²) is below the ${rawSubzone || rules.code} minimum erf size of ${minErfSizeSqm} m². Reduce portion count or apply for a statutory departure.`,
        statutoryReference: 'CoCT DMS 2015 Minimum Erf Size Schedule',
      });
    }

    const anyFrontageFail = portions.some((p) => p.accessType === 'DIRECT_STREET' && !p.meetsFrontageRule);
    if (anyFrontageFail) {
      warnings.push({
        code: 'STREET_FRONTAGE_NON_COMPLIANT',
        severity: 'warning',
        title: 'Street Frontage Below Zone Threshold',
        detail: `Resulting direct-street frontage is below the ${rules.code} threshold of ${minStreetFrontageM} m. Consider panhandle access (${panhandleMinWidthM}–${panhandleMaxWidthM} m) or a frontage departure.`,
        statutoryReference: 'CoCT DMS 2015 Street Frontage & Access',
      });
    }

    let triggersDeparture = false;
    if (
      typeof request.existingStructureDistanceToNewBoundaryM === 'number' &&
      Number.isFinite(request.existingStructureDistanceToNewBoundaryM) &&
      request.existingStructureDistanceToNewBoundaryM < commonSetbackM
    ) {
      triggersDeparture = true;
      warnings.push({
        code: 'RESIDUAL_BUILDING_LINE_CONFLICT',
        severity: 'warning',
        title: 'Residual Building-Line Setback Conflict',
        detail: `Existing structure is ${round2(request.existingStructureDistanceToNewBoundaryM)} m from the proposed internal boundary, encroaching into the ${commonSetbackM} m ${rules.code} common building line. A concurrent MPBL s42(b) regulation departure or demolition/alteration is required.`,
        statutoryReference: 'CoCT MPBL 2015 s42(b) / DMS Common Boundary Setback',
      });
    }

    const remainderArea = portions[0]?.netBuildableAreaSqm ?? 0;
    const maxRemainderCoverageSqm = round2(remainderArea * (maxCoveragePct / 100));
    if (
      typeof request.existingStructureFootprintSqm === 'number' &&
      Number.isFinite(request.existingStructureFootprintSqm) &&
      request.existingStructureFootprintSqm > maxRemainderCoverageSqm &&
      remainderArea > 0
    ) {
      triggersDeparture = true;
      warnings.push({
        code: 'EXISTING_COVERAGE_EXCEEDED',
        severity: 'warning',
        title: 'Existing Structure Exceeds Remainder Coverage',
        detail: `Existing footprint (${round2(request.existingStructureFootprintSqm)} m²) exceeds the ${maxCoveragePct}% maximum coverage (${maxRemainderCoverageSqm} m²) on the subdivided remainder erf (${remainderArea} m²).`,
        statutoryReference: 'CoCT MPBL 2015 s42(b) / DMS Coverage Parameter',
      });
    }

    if (request.overlayDataVerified === false) {
      warnings.push({
        code: 'MISSING_OVERLAY_DATA',
        severity: 'warning',
        title: 'Municipal Overlay Layers Unverified',
        detail:
          'Overlay zones (e.g. Heritage Protection, Scenic Drive, or Local Area minimum erf size overlays) were not verified from municipal feeds. Automatic subdivision clearance cannot be assumed.',
        statutoryReference: 'CoCT DMS 2015 Overlay Zones',
      });
    }

    if (request.hasRestrictiveSubdivisionClause) {
      warnings.push({
        code: 'RESTRICTIVE_CLAUSE_UNRESOLVED',
        severity: 'error',
        title: 'Restrictive Title-Deed Clause Prohibits Subdivision',
        detail:
          'An active title-deed restriction limits subdivision. A formal MPBL s42(g) removal/amendment application must accompany the subdivision submission.',
        statutoryReference: 'CoCT MPBL 2015 s42(g) & s48',
      });
    }

    // 6. Calculate max compliant portions (accounting for panhandle deduction when PANHANDLE mode is active)
    const usableAreaForMax = Math.max(0, parentAreaSqm - panhandleStripAreaSqm);
    const maxCompliantPortions = minErfSizeSqm > 0 ? Math.floor(usableAreaForMax / minErfSizeSqm) : 0;

    // 7. Compile required MPBL applications
    requiredApplications.push({
      code: 'MPBL_S42_D',
      label: 'MPBL s42(d) Subdivision Application',
      reason: `Formal subdivision of parent erf into ${targetPortions} portions.`,
    });

    if (triggersDeparture || anyBelowMinErf || anyFrontageFail || !panhandleWidthCompliant) {
      requiredApplications.push({
        code: 'MPBL_S42_B',
        label: 'MPBL s42(b) Permanent Departure',
        reason: 'Required to address non-compliant erf size, frontage, panhandle width, or residual building-line / coverage parameters.',
      });
    }

    if (request.hasRestrictiveSubdivisionClause) {
      requiredApplications.push({
        code: 'MPBL_S42_G',
        label: 'MPBL s42(g) Removal of Restrictive Title Conditions',
        reason: 'Required to remove or amend title-deed restrictions prohibiting subdivision.',
      });
    }

    // 8. Determine overall eligibility status
    const hasHardIneligibility =
      anyBelowMinErf || !panhandleWidthCompliant || Boolean(request.hasRestrictiveSubdivisionClause);
    const hasConditionalWarnings =
      anyFrontageFail || triggersDeparture || request.overlayDataVerified === false;

    const status = hasHardIneligibility
      ? 'INELIGIBLE'
      : hasConditionalWarnings
        ? 'CONDITIONAL_WARNINGS'
        : 'ELIGIBLE_INDICATIVE';

    return {
      ok: true,
      status,
      evaluatedAt,
      zoningCode: rules.code,
      subzoneCode: rawSubzone || undefined,
      parentAreaSqm,
      targetPortions,
      maxCompliantPortions,
      appliedRules: {
        minErfSizeSqm,
        panhandleMinWidthM,
        panhandleMaxWidthM,
        minStreetFrontageM,
        streetSetbackM,
        commonSetbackM,
        maxCoveragePct,
      },
      portions,
      warnings,
      requiredApplications,
      checklist: subdivisionChecklist,
      statutoryDisclaimer: SUBDIVISION_STATUTORY_DISCLAIMER,
    };
  }
}
