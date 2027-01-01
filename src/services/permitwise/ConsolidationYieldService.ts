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
 *   - Support both raw parcel payloads and pre-evaluated AssemblyEvaluationResult payloads
 *   - Compute geodesic polygon area via @turf/area when areaSqm is omitted/zero and fail closed when neither is present
 *   - Calculate consolidated site envelope under DMS 2015 Item 21/22 via DmsScheduleRepository
 *   - Dissolve internal common boundary setbacks using actual adjoining zone commonSetbackM values
 *   - Compute accurate split-zoned height ceilings across participating zone envelopes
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
 *   - ./dms2015RulesMatrix (normalizeDmsZoningCode, resolveSr1Envelope, resolveZoneEnvelope)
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
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import {
  dmsScheduleRepository,
  DMS_SCHEDULE_VERSION,
  type DmsZoneCategory,
} from './DmsScheduleRepository';
import {
  normalizeDmsZoningCode,
  resolveSr1Envelope,
  resolveZoneEnvelope,
} from './dms2015RulesMatrix';
import { evaluateAssembly } from './CadastralAssemblyService';
import { OFFICIAL_ZONING_CERTIFICATE_LOWER } from '../statutoryCitationConstants';
import type {
  AssemblyEvaluationResult,
  AssemblyParcelSummary,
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

export { resolveSr1Envelope, resolveZoneEnvelope };

type YieldParcelInput = (CadastralParcelInput | AssemblyParcelSummary) & {
  geometry?: Feature<Polygon | MultiPolygon>;
  builtFloorSpaceSqm?: number;
  buildingFootprintSqm?: number;
  storeys?: number;
};

function isResidentialYieldCategory(category: DmsZoneCategory | undefined): boolean {
  return category === 'RESIDENTIAL' || category === 'MIXED_USE';
}

function isValidPolygonGeometry(geometry: unknown): geometry is Feature<Polygon | MultiPolygon> {
  if (!geometry || typeof geometry !== 'object') return false;
  const g = geometry as Feature;
  if (g.type !== 'Feature' || !g.geometry || typeof g.geometry !== 'object') return false;
  const geomType = g.geometry.type;
  if (geomType !== 'Polygon' && geomType !== 'MultiPolygon') return false;
  const rings =
    geomType === 'Polygon'
      ? (g.geometry as Polygon).coordinates
      : (g.geometry as MultiPolygon).coordinates.flat();
  return Array.isArray(rings) && rings.length > 0 && rings.every((ring) => Array.isArray(ring) && ring.length >= 4);
}

/**
 * Resolves a parcel's area in m² from explicit `areaSqm` or geodesically via `@turf/area`.
 * Returns `null` when both area and valid geometry are absent (fail-closed).
 */
function resolveParcelAreaSqm(parcel: YieldParcelInput): number | null {
  if (typeof parcel.areaSqm === 'number' && Number.isFinite(parcel.areaSqm) && parcel.areaSqm > 0) {
    return Math.round(parcel.areaSqm * 100) / 100;
  }
  if (isValidPolygonGeometry(parcel.geometry)) {
    const geodesicSqm = area(parcel.geometry);
    if (Number.isFinite(geodesicSqm) && geodesicSqm > 0) {
      return Math.round(geodesicSqm * 100) / 100;
    }
  }
  return null;
}

/**
 * Extracts normalized parcels from an `AssemblyEvaluationResult` when the caller
 * supplies `assemblyEvaluation` without a top-level `parcels` array.
 * Prefers `assemblyEval.parcels`, falling back to `primaryCluster.zoningBreakdown`.
 */
function extractParcelsFromAssemblyEvaluation(
  assemblyEval: AssemblyEvaluationResult,
): YieldParcelInput[] {
  // 1. Prefer normalized parcel summaries retained on AssemblyEvaluationResult
  if (Array.isArray(assemblyEval.parcels) && assemblyEval.parcels.length >= 2) {
    return assemblyEval.parcels;
  }

  // 2. Fallback: reconstruct baseline slices from primaryCluster.zoningBreakdown (or clusters)
  const primary = assemblyEval.primaryCluster ?? assemblyEval.clusters?.[0] ?? null;
  if (!primary) return [];

  const breakdown = primary.zoningBreakdown ?? [];
  const sg26s = primary.parcelSg26s ?? [];
  const submittedCount = Math.max(
    assemblyEval.totalParcelsSubmitted ?? 0,
    sg26s.length,
    breakdown.length,
  );

  if (submittedCount < 2 || breakdown.length === 0) {
    return [];
  }

  // Uniform zoning across N >= 2 parcels in primaryCluster: distribute total area across each parcel
  if (breakdown.length === 1) {
    const slice = breakdown[0];
    const totalArea = slice.areaSqm > 0 ? slice.areaSqm : primary.totalAreaSqm;
    if (!(totalArea > 0)) return [];
    const perParcelArea = Math.round((totalArea / submittedCount) * 100) / 100;
    return Array.from({ length: submittedCount }, (_, idx) => ({
      sg26: sg26s[idx] ?? `${primary.clusterId}-P${idx + 1}`,
      erfNumber: sg26s[idx]?.slice(-4) ?? `Erf ${idx + 1}`,
      allotmentArea: '',
      zoningCode: slice.zoningCode,
      areaSqm: perParcelArea,
    }));
  }

  // Split zoning: one normalized slice per zoning entry in breakdown
  return breakdown.map((slice, idx) => ({
    sg26: sg26s[idx] ?? `${primary.clusterId}-${slice.zoningCode}-${idx + 1}`,
    erfNumber: sg26s[idx]?.slice(-4) ?? `Zone ${slice.zoningCode}`,
    allotmentArea: '',
    zoningCode: slice.zoningCode,
    areaSqm: slice.areaSqm,
  }));
}

function createFailureResult(
  code: string,
  message: string,
  evaluatedAt: string,
  totalParcels: number,
): ConsolidationYieldResult {
  return {
    ok: false,
    code,
    message,
    dmsScheduleVersion: DMS_SCHEDULE_VERSION,
    evaluatedAt,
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

export class ConsolidationYieldService {
  /**
   * Main evaluation entry point for multi-parcel consolidation yield.
   */
  static evaluateYield(request: ConsolidationYieldRequest): ConsolidationYieldResult {
    const evaluatedAt = new Date().toISOString();
    let parcels: YieldParcelInput[] = request.parcels ?? [];
    let assemblyEval = request.assemblyEvaluation;

    // If assemblyEvaluation is supplied without raw parcels, extract normalized summaries or zoning breakdown slices
    if (assemblyEval && parcels.length === 0) {
      parcels = extractParcelsFromAssemblyEvaluation(assemblyEval);
    }

    if (!parcels || parcels.length < 2) {
      return createFailureResult(
        'INSUFFICIENT_PARCELS_FOR_ASSEMBLY',
        'Consolidation yield requires at least 2 cadastral parcels for evaluation.',
        evaluatedAt,
        parcels?.length ?? 0,
      );
    }

    // Validate parcel areas (computing geodesic area via @turf/area if areaSqm is missing/zero)
    const resolvedAreas: number[] = [];
    for (let idx = 0; idx < parcels.length; idx++) {
      const resolvedArea = resolveParcelAreaSqm(parcels[idx]);
      if (resolvedArea === null) {
        const label = parcels[idx].sg26 || parcels[idx].erfNumber || `index ${idx}`;
        return createFailureResult(
          'INVALID_PARCEL_AREA',
          `Parcel ${label} is missing a positive areaSqm and valid GeoJSON polygon geometry.`,
          evaluatedAt,
          parcels.length,
        );
      }
      resolvedAreas.push(resolvedArea);
    }

    // Run spatial contiguity evaluation if not provided
    if (!assemblyEval) {
      const hasGeometries = parcels.every((p) => isValidPolygonGeometry(p.geometry));
      if (hasGeometries) {
        assemblyEval = evaluateAssembly({ parcels: parcels as CadastralParcelInput[] });
      }
    }

    const isContiguous = assemblyEval?.isContiguous ?? false;
    const internalCommonBoundaryMeters = assemblyEval?.internalCommonBoundaryLengthMeters ?? 0;

    // 1. Resolve individual baseline parcels
    const commonSetbackBySg26 = new Map<string, number>();
    const commonSetbackByZone = new Map<string, number>();
    const baselineCommonSetbacks: number[] = [];
    const unmappedZoningCodes = new Set<string>();
    let missingZoningCount = 0;

    const baselineParcels: BaselineParcelYield[] = parcels.map((parcel, idx) => {
      const areaSqm = resolvedAreas[idx];
      const rawZoningCode = typeof parcel.zoningCode === 'string' ? parcel.zoningCode.trim() : '';
      const envelope = resolveZoneEnvelope(rawZoningCode, areaSqm);
      const zoningCode = normalizeDmsZoningCode(rawZoningCode, { defaultToSr1: true });

      if (envelope.resolutionStatus === 'UNMAPPED_FALLBACK') {
        unmappedZoningCodes.add(rawZoningCode.toUpperCase());
      } else if (envelope.resolutionStatus === 'MISSING_INPUT') {
        missingZoningCount += 1;
      }

      const zoneCategory =
        envelope.resolutionStatus === 'EXACT'
          ? dmsScheduleRepository.getZoneRules(zoningCode)?.category
          : undefined;
      const allowsResidentialDwellings =
        envelope.resolutionStatus === 'EXACT' && isResidentialYieldCategory(zoneCategory);

      const sg26Key = (parcel.sg26 || '').trim().toUpperCase();
      if (sg26Key) commonSetbackBySg26.set(sg26Key, envelope.commonSetbackM);
      commonSetbackByZone.set(zoningCode, envelope.commonSetbackM);
      baselineCommonSetbacks.push(envelope.commonSetbackM);

      let estimatedBuiltGfa = 0;
      let provenance: BuiltBulkProvenance = 'PROVENANCE_ASSUMED_VACANT';

      // Check if user override or building polygon footprint exists
      if (typeof parcel.builtFloorSpaceSqm === 'number') {
        estimatedBuiltGfa = parcel.builtFloorSpaceSqm;
        provenance = 'PROVENANCE_USER_OVERRIDE';
      } else if (typeof parcel.buildingFootprintSqm === 'number') {
        const storeys = parcel.storeys ?? 1;
        estimatedBuiltGfa = parcel.buildingFootprintSqm * storeys;
        provenance = 'PROVENANCE_GIS_POLYGON';
      }

      const unutilizedHeadroom = Math.max(0, envelope.permissibleGfaSqm - estimatedBuiltGfa);

      return {
        sg26: parcel.sg26 || `PARCEL-${idx + 1}`,
        erfNumber: parcel.erfNumber || `Erf ${idx + 1}`,
        areaSqm,
        zoningCode,
        zoningResolutionStatus: envelope.resolutionStatus,
        permissibleGfaSqm: envelope.permissibleGfaSqm,
        floorFactor: envelope.floorFactor,
        maxCoverageSqm: envelope.maxCoverageSqm,
        coverageRatio: envelope.coverageRatio,
        maxHeightMeters: envelope.maxHeightMeters,
        maxDwellingUnits: allowsResidentialDwellings
          ? (zoningCode.startsWith('SR') ? 2 : 4)
          : 0,
        estimatedBuiltGfaSqm: estimatedBuiltGfa,
        unutilizedHeadroomSqm: unutilizedHeadroom,
        provenance,
      };
    });

    const totalBaselineArea = baselineParcels.reduce((acc, p) => acc + p.areaSqm, 0);
    const totalBaselinePermissibleGfa = baselineParcels.reduce((acc, p) => acc + p.permissibleGfaSqm, 0);
    const totalBaselineBuiltGfa = baselineParcels.reduce((acc, p) => acc + p.estimatedBuiltGfaSqm, 0);
    const totalBaselineUnits = baselineParcels.reduce((acc, p) => acc + p.maxDwellingUnits, 0);

    // 2. Evaluate split-zoning vs uniform zoning
    const uniqueZonings = Array.from(new Set(baselineParcels.map((p) => p.zoningCode)));
    const isSplitZoned = uniqueZonings.length > 1;
    const primaryZoningCode = uniqueZonings[0] || 'SR1';
    const allBaselineExact = baselineParcels.every((p) => p.zoningResolutionStatus === 'EXACT');

    // 3. Compute Consolidated Envelope
    let consolidatedPermissibleGfa = 0;
    let consolidatedMaxCoverageSqm: number | null = 0;
    let consolidatedMaxHeightMeters = 0;
    let consolidatedMaxUnits: number;

    if (!isSplitZoned) {
      // Uniform zoning: evaluate consolidated extent as a single statutory erf
      const unifiedEnvelope = resolveZoneEnvelope(
        allBaselineExact ? primaryZoningCode : (unmappedZoningCodes.size > 0 ? primaryZoningCode : ''),
        totalBaselineArea,
      );
      consolidatedPermissibleGfa = unifiedEnvelope.permissibleGfaSqm;
      consolidatedMaxCoverageSqm = unifiedEnvelope.maxCoverageSqm;
      consolidatedMaxHeightMeters = unifiedEnvelope.maxHeightMeters;
      const primaryCategory =
        allBaselineExact && unifiedEnvelope.resolutionStatus === 'EXACT'
          ? dmsScheduleRepository.getZoneRules(primaryZoningCode)?.category
          : undefined;
      // Gate residential dwelling yields strictly to residential/mixed-use zones
      consolidatedMaxUnits =
        allBaselineExact &&
        unifiedEnvelope.resolutionStatus === 'EXACT' &&
        isResidentialYieldCategory(primaryCategory)
          ? (primaryZoningCode.startsWith('SR')
            ? (totalBaselineArea >= 1000 ? 3 : 2)
            : Math.floor(totalBaselineArea / 100))
          : 0;
    } else {
      // Split-zoned assemblage: compute area-weighted sub-envelope sum and participating max height
      let splitCoverageSum = 0;
      let splitHasUnlimitedCoverage = false;
      for (const p of baselineParcels) {
        const sliceEnvelope = resolveZoneEnvelope(p.zoningCode, p.areaSqm);
        consolidatedPermissibleGfa += sliceEnvelope.permissibleGfaSqm;
        if (sliceEnvelope.maxCoverageSqm === null) {
          splitHasUnlimitedCoverage = true;
        } else {
          splitCoverageSum += sliceEnvelope.maxCoverageSqm;
        }
        consolidatedMaxHeightMeters = Math.max(
          consolidatedMaxHeightMeters,
          sliceEnvelope.maxHeightMeters,
        );
      }
      consolidatedPermissibleGfa = Math.round(consolidatedPermissibleGfa * 100) / 100;
      consolidatedMaxCoverageSqm = splitHasUnlimitedCoverage
        ? null
        : Math.round(splitCoverageSum * 100) / 100;
      consolidatedMaxUnits = totalBaselineUnits;
    }

    // Footprint expansion from dissolved internal common setbacks (DMS Item 22)
    // Uses actual commonSetbackM values of the adjoining zones so zero-setback zones produce 0 m² expansion.
    let buildableFootprintExpansionSqm = 0;
    if (internalCommonBoundaryMeters > 0) {
      if (assemblyEval && Array.isArray(assemblyEval.adjoiningPairs) && assemblyEval.adjoiningPairs.length > 0) {
        let totalExpansion = 0;
        for (const pair of assemblyEval.adjoiningPairs) {
          const setbackA =
            commonSetbackBySg26.get(pair.sg26A.trim().toUpperCase()) ??
            commonSetbackByZone.get(normalizeDmsZoningCode(pair.zoningCodeA, { defaultToSr1: true })) ??
            resolveZoneEnvelope(pair.zoningCodeA, totalBaselineArea / parcels.length).commonSetbackM;
          const setbackB =
            commonSetbackBySg26.get(pair.sg26B.trim().toUpperCase()) ??
            commonSetbackByZone.get(normalizeDmsZoningCode(pair.zoningCodeB, { defaultToSr1: true })) ??
            resolveZoneEnvelope(pair.zoningCodeB, totalBaselineArea / parcels.length).commonSetbackM;
          totalExpansion += pair.sharedLengthMeters * (setbackA + setbackB);
        }
        buildableFootprintExpansionSqm = Math.round(totalExpansion * 100) / 100;
      } else {
        const dissolvedSetbackWidthMeters =
          baselineCommonSetbacks.length === 2
            ? baselineCommonSetbacks[0] + baselineCommonSetbacks[1]
            : (baselineCommonSetbacks.reduce((acc, s) => acc + s, 0) / baselineCommonSetbacks.length) * 2;
        buildableFootprintExpansionSqm =
          Math.round(internalCommonBoundaryMeters * dissolvedSetbackWidthMeters * 100) / 100;
      }
    }

    const effectiveFloorFactor = totalBaselineArea > 0
      ? Math.round((consolidatedPermissibleGfa / totalBaselineArea) * 100) / 100
      : 0;

    // 4. Compute Net Lift
    const gfaLiftSqm = Math.round((consolidatedPermissibleGfa - totalBaselinePermissibleGfa) * 100) / 100;
    const gfaLiftPercent = totalBaselinePermissibleGfa > 0
      ? Math.round((gfaLiftSqm / totalBaselinePermissibleGfa) * 10000) / 100
      : 0;

    const baselineCoverageSqm = baselineParcels.reduce(
      (acc, p) => acc + (p.maxCoverageSqm ?? p.areaSqm),
      0,
    );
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
    if (unmappedZoningCodes.size > 0) {
      advisories.push(
        `UNMAPPED_ZONING_FALLBACK: Unrecognized zoning code(s) (${Array.from(unmappedZoningCodes).join(', ')}) are not mapped in the CoCT DMS 2015 schedule. Indicative fallback envelope parameters were applied for estimation only and do not represent verified statutory entitlements; confirm zoning via a City of Cape Town ${OFFICIAL_ZONING_CERTIFICATE_LOWER}.`,
      );
    }
    if (missingZoningCount > 0) {
      advisories.push(
        `UNMAPPED_ZONING_FALLBACK: Missing zoning metadata on ${missingZoningCount} parcel(s). Indicative fallback envelope parameters were applied for estimation only and do not represent verified statutory entitlements; supply verified municipal zoning codes before relying on yield outputs.`,
      );
    }

    // 5. Context-Aware 1,000m² Rezoning Opportunity Ladder
    const rezoningLadder = this.buildRezoningLadder(totalBaselineArea, consolidatedPermissibleGfa);

    // 6. Development Charges Advisory (MPBL Item 139)
    const developmentCharges = this.buildDevelopmentChargesAdvisory(gfaLiftSqm, dwellingUnitLift);

    return {
      ok: true,
      dmsScheduleVersion: DMS_SCHEDULE_VERSION,
      evaluatedAt,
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
