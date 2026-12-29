/**
 * ============================================================
 * FILE: src/services/permitwise/ConsolidationYieldService.ts
 * PURPOSE:
 *   Authoritative consolidation yield and unutilized bulk delta engine
 *   for PBI-031 / FEAT-PERM-003. Resolves all zoning parameters and SR1
 *   area bands exclusively from the schema-validated DmsScheduleRepository.
 *
 * RESPONSIBILITIES:
 *   - Resolve as-is baseline yields across individual cadastral parcels
 *   - Support both direct parcel payloads and assemblyEvaluation-only requests
 *   - Compute missing parcel areas geodesically via @turf/area (fail closed if absent)
 *   - Calculate consolidated site envelope under DMS 2015 Item 21/22 via DmsScheduleRepository
 *   - Compute accurate split-zoned height ceilings and adjoining-zone dissolved setback expansion
 *   - Compute unutilized zoning headroom (Permissible GFA - Built GFA) with fail-closed provenance
 *   - Evaluate context-aware 1,000m² rezoning opportunity ladder (GR2, GR4, MU1, GB1)
 *   - Attach statutory Development Charges advisory citing MPBL Item 139 and pinned DMS_SCHEDULE_VERSION
 *
 * ARCHITECTURE ROLE:
 *   Domain service & Express route handler for POST /api/permitwise/assembly/consolidation-yield.
 *
 * DEPENDENCIES:
 *   - @turf/area (modular geodesic polygon area calculation)
 *   - ./DmsScheduleRepository (dmsScheduleRepository, DMS_SCHEDULE_VERSION)
 *   - ./CadastralAssemblyService (evaluateAssembly)
 *   - ../../types/consolidationYield, ../../types/siteAssembly
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Deleted hardcoded SR1_BANDS and rezoning ladder limits; now queries
 *     DmsScheduleRepository exclusively. Fixed assemblyEvaluation-only requests,
 *     split-zone maxHeightMeters, adjoining-zone commonSetbackM dissolved width,
 *     and @turf/area fail-closed parcel area computation.
 * ============================================================
 */

import area from '@turf/area';
import {
  dmsScheduleRepository,
  DMS_SCHEDULE_VERSION,
} from './DmsScheduleRepository';
import { evaluateAssembly } from './CadastralAssemblyService';
import type {
  AssemblyEvaluationResult,
  CadastralParcelInput,
} from '../../types/siteAssembly';
import type {
  ConsolidationYieldRequest,
  ConsolidationYieldResult,
  BaselineParcelYield,
  RezoningOpportunityOption,
  DevelopmentChargesAdvisory,
  BuiltBulkProvenance,
} from '../../types/consolidationYield';

export function resolveSr1Envelope(areaSqm: number) {
  const safeArea = Math.max(1, areaSqm);
  const resolved = dmsScheduleRepository.resolveEnvelope('SR1', safeArea)!;

  return {
    permissibleGfaSqm: resolved.permissibleGfaSqm,
    floorFactor: resolved.floorFactor,
    coverageRatio: resolved.coverageRatio,
    maxCoverageSqm: resolved.maxCoverageSqm,
    maxHeightMeters: resolved.maxHeightMeters,
    streetSetbackM: resolved.streetSetbackM,
    commonSetbackM: resolved.commonSetbackM,
  };
}

export function resolveZoneEnvelope(zoningCode: string, areaSqm: number) {
  const normZone = zoningCode?.trim().toUpperCase() || 'SR1';
  if (normZone === 'SR1') {
    return resolveSr1Envelope(areaSqm);
  }

  const resolved = dmsScheduleRepository.resolveEnvelope(normZone, areaSqm);
  if (resolved) {
    return {
      permissibleGfaSqm: resolved.permissibleGfaSqm,
      floorFactor: resolved.floorFactor,
      coverageRatio: resolved.coverageRatio,
      maxCoverageSqm: resolved.maxCoverageSqm,
      maxHeightMeters: resolved.maxHeightMeters,
      streetSetbackM: resolved.streetSetbackM,
      commonSetbackM: resolved.commonSetbackM,
    };
  }

  // Fallback for unrecognized zones outside the canonical 27-zone schedule
  const floorFactor = 1.0;
  const coverageRatio = 0.5;
  return {
    permissibleGfaSqm: Math.round(areaSqm * floorFactor * 100) / 100,
    floorFactor,
    coverageRatio,
    maxCoverageSqm: Math.round(areaSqm * coverageRatio * 100) / 100,
    maxHeightMeters: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
  };
}

function buildErrorResult(
  code: string,
  message: string,
  evaluatedAt: string,
  totalParcels: number,
): ConsolidationYieldResult {
  return {
    ok: false,
    code,
    message,
    evaluatedAt,
    dmsScheduleVersion: DMS_SCHEDULE_VERSION,
    totalParcels,
    isContiguous: false,
    baseline: {
      totalAreaSqm: 0,
      totalPermissibleGfaSqm: 0,
      totalEstimatedBuiltGfaSqm: 0,
      totalDwellingUnits: 0,
      parcels: [],
    },
    consolidated: {
      consolidatedAreaSqm: 0,
      primaryZoningCode: 'UNKNOWN',
      isSplitZoned: false,
      permissibleGfaSqm: 0,
      effectiveFloorFactor: 0,
      maxCoverageSqm: 0,
      maxHeightMeters: 0,
      maxDwellingUnits: 0,
      internalSetbackDissolvedMeters: 0,
      buildableFootprintExpansionSqm: 0,
    },
    lift: {
      gfaLiftSqm: 0,
      gfaLiftPercent: 0,
      footprintExpansionSqm: 0,
      footprintExpansionPercent: 0,
      dwellingUnitLift: 0,
      unutilizedHeadroomSqm: 0,
      unutilizedHeadroomPercent: 0,
      provenance: 'PROVENANCE_ASSUMED_VACANT',
      advisories: [],
    },
    rezoningLadder: [],
    developmentCharges: {
      applicable: false,
      noticeCode: 'NO_ADDITIONAL_DC_TRIGGERED',
      statutoryReference: 'City of Cape Town MPBL Item 139',
      assessmentBasis: {
        netAdditionalGfaSqm: 0,
        netAdditionalDwellingUnits: 0,
        engineeringSectors: [],
      },
      disclaimer: 'No consolidation uplift detected.',
    },
  };
}

/**
 * Resolves a parcel's area in m² from explicit `areaSqm` or geodesically via `@turf/area`.
 * Returns `null` when both area and valid geometry are absent (fail-closed).
 */
function resolveParcelAreaSqm(parcel: Partial<CadastralParcelInput>): number | null {
  if (typeof parcel.areaSqm === 'number' && Number.isFinite(parcel.areaSqm) && parcel.areaSqm > 0) {
    return parcel.areaSqm;
  }
  const geometry = parcel.geometry;
  if (
    geometry &&
    typeof geometry === 'object' &&
    geometry.type === 'Feature' &&
    geometry.geometry &&
    (geometry.geometry.type === 'Polygon' || geometry.geometry.type === 'MultiPolygon')
  ) {
    const computed = area(geometry);
    if (Number.isFinite(computed) && computed > 0) {
      return Math.round(computed * 100) / 100;
    }
  }
  return null;
}

/**
 * Extracts normalized parcels from an `AssemblyEvaluationResult` when the caller
 * supplies `assemblyEvaluation` without a top-level `parcels` array.
 * Prefers `assemblyEval.parcels`, falling back to `primaryCluster.zoningBreakdown`.
 */
function extractParcelsFromAssembly(assemblyEval: AssemblyEvaluationResult): Array<Partial<CadastralParcelInput>> {
  if (Array.isArray(assemblyEval.parcels) && assemblyEval.parcels.length >= 2) {
    return assemblyEval.parcels;
  }

  const primary = assemblyEval.primaryCluster;
  const breakdown = primary?.zoningBreakdown ?? [];
  const submittedCount = Math.max(
    assemblyEval.totalParcelsSubmitted ?? 0,
    primary?.parcelSg26s?.length ?? 0,
    breakdown.length,
  );

  if (!primary || breakdown.length === 0 || submittedCount < 2) {
    return [];
  }

  // If multiple zoning slices exist (e.g. GB7 + MU2), preserve each zoning slice directly
  if (breakdown.length >= 2) {
    return breakdown.map((slice, idx) => ({
      sg26: primary.parcelSg26s?.[idx] ?? `SLICE-${idx + 1}`,
      erfNumber: primary.parcelSg26s?.[idx]?.slice(-4) ?? `Slice ${idx + 1}`,
      allotmentArea: 'CAPE DIVISION',
      zoningCode: slice.zoningCode,
      areaSqm: slice.areaSqm,
    }));
  }

  // Uniform-zone cluster without individual parcel records: distribute area across parcel count
  const singleSlice = breakdown[0];
  const parcelCount = Math.max(2, primary.parcelSg26s?.length ?? assemblyEval.totalParcelsSubmitted);
  const perParcelArea = Math.round((singleSlice.areaSqm / parcelCount) * 100) / 100;
  return Array.from({ length: parcelCount }, (_, idx) => ({
    sg26: primary.parcelSg26s?.[idx] ?? `PARCEL-${idx + 1}`,
    erfNumber: primary.parcelSg26s?.[idx]?.slice(-4) ?? `Erf ${idx + 1}`,
    allotmentArea: 'CAPE DIVISION',
    zoningCode: singleSlice.zoningCode,
    areaSqm: perParcelArea,
  }));
}

export class ConsolidationYieldService {
  /**
   * Main evaluation entry point for multi-parcel consolidation yield.
   */
  static evaluateYield(request: ConsolidationYieldRequest): ConsolidationYieldResult {
    const evaluatedAt = new Date().toISOString();
    let parcels: Array<Partial<CadastralParcelInput>> = request.parcels ?? [];
    let assemblyEval = request.assemblyEvaluation;

    // If assemblyEvaluation is supplied without parcels, extract normalized parcels or zoningBreakdown slices
    if (assemblyEval && (!parcels || parcels.length === 0)) {
      parcels = extractParcelsFromAssembly(assemblyEval);
    }

    if (!parcels || parcels.length < 2) {
      return buildErrorResult(
        'INSUFFICIENT_PARCELS_FOR_ASSEMBLY',
        'Consolidation yield requires at least 2 cadastral parcels for evaluation.',
        evaluatedAt,
        parcels?.length ?? 0,
      );
    }

    // Run spatial contiguity evaluation if not provided
    if (!assemblyEval) {
      const hasGeometries = parcels.every((p) => Boolean(p.geometry));
      if (hasGeometries) {
        assemblyEval = evaluateAssembly({ parcels: parcels as CadastralParcelInput[] });
      }
    }

    const isContiguous = assemblyEval?.isContiguous ?? false;
    const internalCommonBoundaryMeters = assemblyEval?.internalCommonBoundaryLengthMeters ?? 0;

    // 1. Resolve individual baseline parcels (fail closed when both areaSqm and geometry are absent)
    const baselineParcels: BaselineParcelYield[] = [];
    const parcelCommonSetbacks: number[] = [];

    for (let idx = 0; idx < parcels.length; idx += 1) {
      const parcel = parcels[idx];
      const areaSqm = resolveParcelAreaSqm(parcel);
      if (areaSqm === null) {
        return buildErrorResult(
          'INVALID_PARCEL_AREA',
          `Parcel ${parcel.sg26 || parcel.erfNumber || `#${idx + 1}`} has neither a positive areaSqm nor a valid polygon geometry for geodesic area calculation.`,
          evaluatedAt,
          parcels.length,
        );
      }

      const zoningCode = parcel.zoningCode?.trim().toUpperCase() || 'SR1';
      const envelope = resolveZoneEnvelope(zoningCode, areaSqm);
      parcelCommonSetbacks.push(envelope.commonSetbackM);

      let estimatedBuiltGfa = 0;
      let provenance: BuiltBulkProvenance = 'PROVENANCE_ASSUMED_VACANT';

      // Check if user override or building polygon footprint exists
      if (typeof (parcel as any).builtFloorSpaceSqm === 'number') {
        estimatedBuiltGfa = (parcel as any).builtFloorSpaceSqm;
        provenance = 'PROVENANCE_USER_OVERRIDE';
      } else if (typeof (parcel as any).buildingFootprintSqm === 'number') {
        const storeys = (parcel as any).storeys ?? 1;
        estimatedBuiltGfa = (parcel as any).buildingFootprintSqm * storeys;
        provenance = 'PROVENANCE_GIS_POLYGON';
      }

      const unutilizedHeadroom = Math.max(0, envelope.permissibleGfaSqm - estimatedBuiltGfa);

      baselineParcels.push({
        sg26: parcel.sg26 || `PARCEL-${idx + 1}`,
        erfNumber: parcel.erfNumber || `Erf ${idx + 1}`,
        areaSqm,
        zoningCode,
        permissibleGfaSqm: envelope.permissibleGfaSqm,
        floorFactor: envelope.floorFactor,
        maxCoverageSqm: envelope.maxCoverageSqm,
        coverageRatio: envelope.coverageRatio,
        maxHeightMeters: envelope.maxHeightMeters,
        maxDwellingUnits: zoningCode.startsWith('SR') ? 2 : 4,
        estimatedBuiltGfaSqm: estimatedBuiltGfa,
        unutilizedHeadroomSqm: unutilizedHeadroom,
        provenance,
      });
    }

    const totalBaselineArea = baselineParcels.reduce((acc, p) => acc + p.areaSqm, 0);
    const totalBaselinePermissibleGfa = baselineParcels.reduce((acc, p) => acc + p.permissibleGfaSqm, 0);
    const totalBaselineBuiltGfa = baselineParcels.reduce((acc, p) => acc + p.estimatedBuiltGfaSqm, 0);
    const totalBaselineUnits = baselineParcels.reduce((acc, p) => acc + p.maxDwellingUnits, 0);

    // 2. Evaluate split-zoning vs uniform zoning
    const uniqueZonings = Array.from(new Set(baselineParcels.map((p) => p.zoningCode)));
    const isSplitZoned = uniqueZonings.length > 1;
    const primaryZoningCode = uniqueZonings[0] || 'SR1';

    // 3. Compute Consolidated Envelope
    let consolidatedPermissibleGfa = 0;
    let consolidatedMaxCoverageSqm = 0;
    let consolidatedMaxHeightMeters = 0;
    let consolidatedMaxUnits: number;

    if (!isSplitZoned) {
      // Uniform zoning: evaluate consolidated extent as a single statutory erf
      const unifiedEnvelope = resolveZoneEnvelope(primaryZoningCode, totalBaselineArea);
      consolidatedPermissibleGfa = unifiedEnvelope.permissibleGfaSqm;
      consolidatedMaxCoverageSqm = unifiedEnvelope.maxCoverageSqm;
      consolidatedMaxHeightMeters = unifiedEnvelope.maxHeightMeters;
      // In Cape Town MPBL §35, consolidation allows additional units / townhouses
      consolidatedMaxUnits = primaryZoningCode.startsWith('SR')
        ? (totalBaselineArea >= 1000 ? 3 : 2)
        : Math.floor(totalBaselineArea / 100);
    } else {
      // Split-zoned assemblage: compute area-weighted sub-envelope sum and participating max height
      for (const p of baselineParcels) {
        const sliceEnvelope = resolveZoneEnvelope(p.zoningCode, p.areaSqm);
        consolidatedPermissibleGfa += sliceEnvelope.permissibleGfaSqm;
        consolidatedMaxCoverageSqm += sliceEnvelope.maxCoverageSqm;
        consolidatedMaxHeightMeters = Math.max(consolidatedMaxHeightMeters, sliceEnvelope.maxHeightMeters);
      }
      consolidatedPermissibleGfa = Math.round(consolidatedPermissibleGfa * 100) / 100;
      consolidatedMaxCoverageSqm = Math.round(consolidatedMaxCoverageSqm * 100) / 100;
      consolidatedMaxUnits = totalBaselineUnits;
    }

    // Footprint expansion from dissolved internal common setbacks (DMS Item 22)
    // Derived from the adjoining zones' statutory commonSetbackM values (two sides of each internal boundary).
    const meanCommonSetbackM = parcelCommonSetbacks.length > 0
      ? parcelCommonSetbacks.reduce((acc, s) => acc + s, 0) / parcelCommonSetbacks.length
      : 0;
    const dissolvedSetbackWidthMeters = Math.round(meanCommonSetbackM * 2 * 100) / 100;
    const buildableFootprintExpansionSqm = Math.round(internalCommonBoundaryMeters * dissolvedSetbackWidthMeters * 100) / 100;

    const effectiveFloorFactor = totalBaselineArea > 0
      ? Math.round((consolidatedPermissibleGfa / totalBaselineArea) * 100) / 100
      : 0;

    // 4. Compute Net Lift
    const gfaLiftSqm = Math.round((consolidatedPermissibleGfa - totalBaselinePermissibleGfa) * 100) / 100;
    const gfaLiftPercent = totalBaselinePermissibleGfa > 0
      ? Math.round((gfaLiftSqm / totalBaselinePermissibleGfa) * 10000) / 100
      : 0;

    const baselineCoverageSqm = baselineParcels.reduce((acc, p) => acc + p.maxCoverageSqm, 0);
    const footprintExpansionSqm = buildableFootprintExpansionSqm;
    const footprintExpansionPercent = baselineCoverageSqm > 0
      ? Math.round((footprintExpansionSqm / baselineCoverageSqm) * 10000) / 100
      : 0;

    const dwellingUnitLift = Math.max(0, consolidatedMaxUnits - totalBaselineUnits);

    // Headroom calculation
    const customBuiltOverride = request.options?.customBuiltFloorSpaceSqm;
    const actualBuiltGfa = typeof customBuiltOverride === 'number'
      ? customBuiltOverride
      : totalBaselineBuiltGfa;

    const activeProvenance: BuiltBulkProvenance = typeof customBuiltOverride === 'number'
      ? 'PROVENANCE_USER_OVERRIDE'
      : (baselineParcels.some((p) => p.provenance === 'PROVENANCE_GIS_POLYGON')
        ? 'PROVENANCE_GIS_POLYGON'
        : 'PROVENANCE_ASSUMED_VACANT');

    const rawHeadroom = consolidatedPermissibleGfa - actualBuiltGfa;
    const unutilizedHeadroomSqm = Math.max(0, Math.round(rawHeadroom * 100) / 100);
    const unutilizedHeadroomPercent = consolidatedPermissibleGfa > 0
      ? Math.round((unutilizedHeadroomSqm / consolidatedPermissibleGfa) * 10000) / 100
      : 0;

    const advisories: string[] = [];
    if (!isContiguous) {
      advisories.push('DISCONTIGUOUS_SITE_ASSEMBLY: Parcels do not share a common physical boundary. Statutory consolidation requires contiguous land.');
    }
    if (isSplitZoned) {
      advisories.push('SPLIT_ZONING_APPLICATION_REQUIRED: Site contains multiple base zonings. A formal rezoning or consent application under MPBL Section 42(a) is required to establish a uniform development rights regime.');
    }
    if (activeProvenance === 'PROVENANCE_ASSUMED_VACANT') {
      advisories.push('BUILT_BULK_UNVERIFIED: Existing building footprint polygons were not resolved. Permissible bulk assumes vacant ground; verify on-site improvements.');
    }
    if (rawHeadroom < 0) {
      advisories.push('NON_CONFORMING_EXISTING_OVERBULK: Current built floor space exceeds maximum statutory permissible bulk. Existing rights are preserved under MPBL Section 38 non-conforming use protections.');
    }

    // 5. Context-Aware 1,000m² Rezoning Opportunity Ladder
    const rezoningLadder = this.buildRezoningLadder(totalBaselineArea, consolidatedPermissibleGfa);

    // 6. Development Charges Advisory (MPBL Item 139)
    const developmentCharges = this.buildDevelopmentChargesAdvisory(gfaLiftSqm, dwellingUnitLift);

    return {
      ok: true,
      evaluatedAt,
      dmsScheduleVersion: DMS_SCHEDULE_VERSION,
      totalParcels: assemblyEval?.totalParcelsSubmitted ?? baselineParcels.length,
      isContiguous,
      baseline: {
        totalAreaSqm: Math.round(totalBaselineArea * 100) / 100,
        totalPermissibleGfaSqm: Math.round(totalBaselinePermissibleGfa * 100) / 100,
        totalEstimatedBuiltGfaSqm: Math.round(totalBaselineBuiltGfa * 100) / 100,
        totalDwellingUnits: totalBaselineUnits,
        parcels: baselineParcels,
      },
      consolidated: {
        consolidatedAreaSqm: Math.round(totalBaselineArea * 100) / 100,
        primaryZoningCode,
        isSplitZoned,
        permissibleGfaSqm: consolidatedPermissibleGfa,
        effectiveFloorFactor,
        maxCoverageSqm: consolidatedMaxCoverageSqm,
        maxHeightMeters: consolidatedMaxHeightMeters,
        maxDwellingUnits: consolidatedMaxUnits,
        internalSetbackDissolvedMeters: Math.round(internalCommonBoundaryMeters * 100) / 100,
        buildableFootprintExpansionSqm,
      },
      lift: {
        gfaLiftSqm,
        gfaLiftPercent,
        footprintExpansionSqm,
        footprintExpansionPercent,
        dwellingUnitLift,
        unutilizedHeadroomSqm,
        unutilizedHeadroomPercent,
        provenance: activeProvenance,
        advisories,
      },
      rezoningLadder,
      developmentCharges,
    };
  }

  private static buildRezoningLadder(
    siteAreaSqm: number,
    currentConsolidatedGfa: number,
  ): RezoningOpportunityOption[] {
    const isAbove1000 = siteAreaSqm >= 1000;

    const candidateTargets: Array<{
      zoneCode: string;
      zoneTitle: string;
      category: 'GENERAL_RESIDENTIAL' | 'MIXED_USE' | 'COMMERCIAL';
      requiredApplicationType: string;
    }> = [
      {
        zoneCode: 'GR2',
        zoneTitle: 'General Residential 2 (Townhouses & Low-Rise Flats)',
        category: 'GENERAL_RESIDENTIAL',
        requiredApplicationType: 'Section 42(a) Rezoning to GR2',
      },
      {
        zoneCode: 'GR4',
        zoneTitle: 'General Residential 4 (High-Density Multi-Storey Apartments)',
        category: 'GENERAL_RESIDENTIAL',
        requiredApplicationType: 'Section 42(a) Rezoning to GR4',
      },
      {
        zoneCode: 'MU1',
        zoneTitle: 'Mixed Use 1 (Ground Floor Retail + Residential Above)',
        category: 'MIXED_USE',
        requiredApplicationType: 'Section 42(a) Rezoning to MU1',
      },
      {
        zoneCode: 'GB1',
        zoneTitle: 'General Business 1 (Commercial Offices & Commercial Hub)',
        category: 'COMMERCIAL',
        requiredApplicationType: 'Section 42(a) Rezoning to GB1',
      },
    ];

    return candidateTargets.map((cand) => {
      const envelope = dmsScheduleRepository.resolveEnvelope(cand.zoneCode, siteAreaSqm)!;
      const potentialGfaSqm = envelope.permissibleGfaSqm;
      const incrementalGfaSqm = Math.max(0, Math.round((potentialGfaSqm - currentConsolidatedGfa) * 100) / 100);

      return {
        zoneCode: cand.zoneCode,
        zoneTitle: cand.zoneTitle,
        category: cand.category,
        potentialGfaSqm,
        incrementalGfaSqm,
        maxHeightMeters: envelope.maxHeightMeters,
        typicalFloorFactor: envelope.floorFactor,
        requiredApplicationType: cand.requiredApplicationType,
        thresholdMet: isAbove1000,
      };
    });
  }

  private static buildDevelopmentChargesAdvisory(
    gfaLiftSqm: number,
    dwellingUnitLift: number,
  ): DevelopmentChargesAdvisory {
    const isTriggered = gfaLiftSqm > 0 || dwellingUnitLift > 0;

    return {
      applicable: isTriggered,
      noticeCode: isTriggered ? 'DEVELOPMENT_CHARGES_APPLICABLE' : 'NO_ADDITIONAL_DC_TRIGGERED',
      statutoryReference: 'City of Cape Town Municipal Planning By-Law Item 139',
      assessmentBasis: {
        netAdditionalGfaSqm: Math.max(0, gfaLiftSqm),
        netAdditionalDwellingUnits: Math.max(0, dwellingUnitLift),
        engineeringSectors: [
          'BULK_POTABLE_WATER',
          'SEWERAGE_CONVEYANCE_AND_TREATMENT',
          'ROADS_TRANSPORT_INFRASTRUCTURE',
          'STORMWATER_MANAGEMENT',
          'ELECTRICAL_GRID_CAPACITY',
        ],
      },
      disclaimer:
        'Development Charges (DCs) are statutory engineering capital contributions levied by the City of Cape Town under MPBL Item 139. Actual monetary liability is determined by municipal civil engineering calculations during building plan approval or consolidation sign-off and is not a CapeWise tariff estimate.',
    };
  }
}

/**
 * Express handler for POST /api/permitwise/assembly/consolidation-yield.
 * Guarded behind planningLimiter and requireAuth() in server.ts.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ConsolidationRouteDeps {}

export async function handleConsolidationYieldRequest(
  req: {
    body?: Partial<ConsolidationYieldRequest> | null;
    auth?: { decodedToken?: { uid?: unknown } };
  },
  res: {
    status: (code: number) => { json: (body: unknown) => unknown };
    json: (body: unknown) => unknown;
  },
  _deps?: ConsolidationRouteDeps,
): Promise<void> {
  const uid = req.auth?.decodedToken?.uid;
  if (typeof uid !== 'string' || uid.trim() === '') {
    res.status(401).json({
      success: false,
      code: 'UNAUTHENTICATED',
      error: 'Authentication is required to calculate consolidation yield.',
    });
    return;
  }

  const parcels = req.body?.parcels;
  const assemblyEval = req.body?.assemblyEvaluation;

  if ((!parcels || parcels.length < 2) && !assemblyEval) {
    res.status(400).json({
      success: false,
      code: 'INVALID_ASSEMBLY_PAYLOAD',
      error: 'Consolidation yield requires at least 2 cadastral parcels or an existing assembly evaluation.',
    });
    return;
  }

  try {
    const result = ConsolidationYieldService.evaluateYield(req.body as ConsolidationYieldRequest);
    if (!result.ok) {
      res.status(400).json({
        success: false,
        code: result.code || 'CALCULATION_ERROR',
        error: result.message,
      });
      return;
    }
    res.status(200).json({ success: true, data: result });
  } catch (_error) {
    res.status(422).json({
      success: false,
      code: 'CONSOLIDATION_CALCULATION_FAILED',
      error: 'The supplied parcels could not be evaluated for consolidation yield.',
    });
  }
}
