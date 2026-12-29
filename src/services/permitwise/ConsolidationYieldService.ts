/**
 * ============================================================
 * FILE: src/services/permitwise/ConsolidationYieldService.ts
 * PURPOSE:
 *   Authoritative consolidation yield and unutilized bulk delta engine
 *   for PBI-031 / FEAT-PERM-003.
 *
 * RESPONSIBILITIES:
 *   - Resolve as-is baseline yields across individual cadastral parcels
 *   - Calculate consolidated site envelope under DMS 2015 Item 21 tiered area caps
 *   - Dissolve internal common boundary setbacks and compute footprint expansion (Item 22)
 *   - Compute unutilized zoning headroom (Permissible GFA - Built GFA) with fail-closed provenance
 *   - Evaluate context-aware 1,000m² rezoning opportunity ladder (GR2, GR4, MU1, GB1)
 *   - Attach statutory Development Charges advisory citing MPBL Item 139
 * ============================================================
 */

import { getDmsZoningRules } from './dms2015RulesMatrix';
import { evaluateAssembly } from './CadastralAssemblyService';
import {
  CoctDevelopmentChargesService,
  COCT_DC_STATUTORY_DISCLAIMER,
  DEFAULT_DC_FINANCIAL_YEAR,
} from '../planning/CoctDevelopmentChargesService';
import type {
  ConsolidationYieldRequest,
  ConsolidationYieldResult,
  BaselineParcelYield,
  RezoningOpportunityOption,
  DevelopmentChargesAdvisory,
  BuiltBulkProvenance,
} from '../../types/consolidationYield';

interface DmsSr1EnvelopeBand {
  minArea: number;
  maxArea: number;
  maxFloorSpaceSqm: number | ((area: number) => number);
  coveragePct: number;
  maxHeightM: number;
  streetSetbackM: number;
  commonSetbackM: number;
}

const SR1_BANDS: DmsSr1EnvelopeBand[] = [
  {
    minArea: 0,
    maxArea: 200,
    maxFloorSpaceSqm: (a) => a * 1.0,
    coveragePct: 80,
    maxHeightM: 10.0,
    streetSetbackM: 1.5,
    commonSetbackM: 0.0,
  },
  {
    minArea: 200,
    maxArea: 350,
    maxFloorSpaceSqm: (a) => a * 1.0,
    coveragePct: 75,
    maxHeightM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 0.0,
  },
  {
    minArea: 350,
    maxArea: 500,
    maxFloorSpaceSqm: 350,
    coveragePct: 65,
    maxHeightM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 1.5,
  },
  {
    minArea: 500,
    maxArea: 650,
    maxFloorSpaceSqm: 450,
    coveragePct: 60,
    maxHeightM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 1.5,
  },
  {
    minArea: 650,
    maxArea: 1000,
    maxFloorSpaceSqm: 500,
    coveragePct: 50,
    maxHeightM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
  },
  {
    minArea: 1000,
    maxArea: 2000,
    maxFloorSpaceSqm: (a) => Math.min(a * 1.0, 1500),
    coveragePct: 50,
    maxHeightM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
  },
  {
    minArea: 2000,
    maxArea: Number.POSITIVE_INFINITY,
    maxFloorSpaceSqm: 1500,
    coveragePct: 40,
    maxHeightM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
  },
];

export function resolveSr1Envelope(areaSqm: number) {
  const roundedArea = Math.max(1, areaSqm);
  const band = SR1_BANDS.find((b) => roundedArea > b.minArea && roundedArea <= b.maxArea) ?? SR1_BANDS[SR1_BANDS.length - 1];
  const permissibleGfaSqm = typeof band.maxFloorSpaceSqm === 'function'
    ? band.maxFloorSpaceSqm(roundedArea)
    : band.maxFloorSpaceSqm;
  const maxCoverageSqm = Math.round(roundedArea * (band.coveragePct / 100) * 100) / 100;
  const floorFactor = Math.round((permissibleGfaSqm / roundedArea) * 100) / 100;

  return {
    permissibleGfaSqm: Math.round(permissibleGfaSqm * 100) / 100,
    floorFactor,
    coverageRatio: band.coveragePct / 100,
    maxCoverageSqm,
    maxHeightMeters: band.maxHeightM,
    streetSetbackM: band.streetSetbackM,
    commonSetbackM: band.commonSetbackM,
  };
}

export function resolveZoneEnvelope(zoningCode: string, areaSqm: number) {
  const normZone = zoningCode?.trim().toUpperCase() || 'SR1';
  if (normZone === 'SR1') {
    return resolveSr1Envelope(areaSqm);
  }

  const rules = getDmsZoningRules(normZone);
  const floorFactor = rules.maxFloorFactor ?? 1.0;
  const coverageRatio = (rules.maxCoveragePct ?? 50) / 100;
  const permissibleGfaSqm = Math.round(areaSqm * floorFactor * 100) / 100;
  const maxCoverageSqm = Math.round(areaSqm * coverageRatio * 100) / 100;

  return {
    permissibleGfaSqm,
    floorFactor,
    coverageRatio,
    maxCoverageSqm,
    maxHeightMeters: rules.maxHeightM ?? 10.0,
    streetSetbackM: rules.streetSetbackM ?? 3.5,
    commonSetbackM: rules.commonSetbackM ?? 3.0,
  };
}

export class ConsolidationYieldService {
  /**
   * Main evaluation entry point for multi-parcel consolidation yield.
   */
  static evaluateYield(request: ConsolidationYieldRequest): ConsolidationYieldResult {
    const evaluatedAt = new Date().toISOString();
    let parcels = request.parcels ?? [];
    let assemblyEval = request.assemblyEvaluation;

    // If assemblyEvaluation is supplied but no parcels, extract from assembly
    if (assemblyEval && (!parcels || parcels.length === 0)) {
      const assemblyWithParcels = assemblyEval as typeof assemblyEval & {
        parcels?: typeof parcels;
      };
      parcels = assemblyWithParcels.parcels ?? [];
    }

    if (!parcels || parcels.length < 2) {
      return {
        ok: false,
        code: 'INSUFFICIENT_PARCELS_FOR_ASSEMBLY',
        message: 'Consolidation yield requires at least 2 cadastral parcels for evaluation.',
        evaluatedAt,
        totalParcels: parcels?.length ?? 0,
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

    // Run spatial contiguity evaluation if not provided
    if (!assemblyEval) {
      assemblyEval = evaluateAssembly({ parcels });
    }

    const isContiguous = assemblyEval.isContiguous;
    const internalCommonBoundaryMeters = assemblyEval.internalCommonBoundaryLengthMeters ?? 0;

    // 1. Resolve individual baseline parcels
    const baselineParcels: BaselineParcelYield[] = parcels.map((parcel, idx) => {
      const areaSqm = parcel.areaSqm > 0 ? parcel.areaSqm : 500;
      const zoningCode = parcel.zoningCode?.trim().toUpperCase() || 'SR1';
      const envelope = resolveZoneEnvelope(zoningCode, areaSqm);

      let estimatedBuiltGfa = 0;
      let provenance: BuiltBulkProvenance = 'PROVENANCE_ASSUMED_VACANT';

      // Check if user override or building polygon footprint exists
      const parcelWithBuilt = parcel as typeof parcel & {
        builtFloorSpaceSqm?: number;
        buildingFootprintSqm?: number;
        storeys?: number;
      };
      if (typeof parcelWithBuilt.builtFloorSpaceSqm === 'number') {
        estimatedBuiltGfa = parcelWithBuilt.builtFloorSpaceSqm;
        provenance = 'PROVENANCE_USER_OVERRIDE';
      } else if (typeof parcelWithBuilt.buildingFootprintSqm === 'number') {
        const storeys = parcelWithBuilt.storeys ?? 1;
        estimatedBuiltGfa = parcelWithBuilt.buildingFootprintSqm * storeys;
        provenance = 'PROVENANCE_GIS_POLYGON';
      }

      const unutilizedHeadroom = Math.max(0, envelope.permissibleGfaSqm - estimatedBuiltGfa);

      return {
        sg26: parcel.sg26,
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

    // 3. Compute Consolidated Envelope
    let consolidatedPermissibleGfa = 0;
    let consolidatedMaxCoverageSqm = 0;
    let consolidatedMaxHeightMeters = 10.0;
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
      // Split-zoned assemblage: compute area-weighted sub-envelope sum
      for (const p of baselineParcels) {
        const sliceEnvelope = resolveZoneEnvelope(p.zoningCode, p.areaSqm);
        consolidatedPermissibleGfa += sliceEnvelope.permissibleGfaSqm;
        consolidatedMaxCoverageSqm += sliceEnvelope.maxCoverageSqm;
      }
      consolidatedPermissibleGfa = Math.round(consolidatedPermissibleGfa * 100) / 100;
      consolidatedMaxCoverageSqm = Math.round(consolidatedMaxCoverageSqm * 100) / 100;
      consolidatedMaxUnits = totalBaselineUnits;
    }

    // Footprint expansion from dissolved internal common setbacks (DMS Item 22)
    // Internal boundary setback sterilizes ~1.5m - 3.0m on each side.
    // Dissolving common boundary length × typical setback width (e.g. 1.5m each side = 3.0m width)
    const dissolvedSetbackWidthMeters = 3.0;
    const buildableFootprintExpansionSqm = Math.round(internalCommonBoundaryMeters * dissolvedSetbackWidthMeters * 100) / 100;

    const effectiveFloorFactor = Math.round((consolidatedPermissibleGfa / totalBaselineArea) * 100) / 100;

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

    // 6. Development Charges Advisory (MPBL Item 139) with canonical six-service estimate
    const developmentCharges = this.buildDevelopmentChargesAdvisory(
      gfaLiftSqm,
      dwellingUnitLift,
      primaryZoningCode,
      totalBaselineArea,
    );

    return {
      ok: true,
      evaluatedAt,
      totalParcels: parcels.length,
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

    const candidates: Array<{
      zoneCode: string;
      zoneTitle: string;
      category: 'GENERAL_RESIDENTIAL' | 'MIXED_USE' | 'COMMERCIAL';
      floorFactor: number;
      maxHeightMeters: number;
      requiredApplicationType: string;
    }> = [
      {
        zoneCode: 'GR2',
        zoneTitle: 'General Residential 2 (Townhouses & Low-Rise Flats)',
        category: 'GENERAL_RESIDENTIAL',
        floorFactor: 1.0,
        maxHeightMeters: 15.0,
        requiredApplicationType: 'Section 42(a) Rezoning to GR2',
      },
      {
        zoneCode: 'GR4',
        zoneTitle: 'General Residential 4 (High-Density Multi-Storey Apartments)',
        category: 'GENERAL_RESIDENTIAL',
        floorFactor: 1.5,
        maxHeightMeters: 24.0,
        requiredApplicationType: 'Section 42(a) Rezoning to GR4',
      },
      {
        zoneCode: 'MU1',
        zoneTitle: 'Mixed Use 1 (Ground Floor Retail + Residential Above)',
        category: 'MIXED_USE',
        floorFactor: 1.5,
        maxHeightMeters: 15.0,
        requiredApplicationType: 'Section 42(a) Rezoning to MU1',
      },
      {
        zoneCode: 'GB1',
        zoneTitle: 'General Business 1 (Commercial Offices & Commercial Hub)',
        category: 'COMMERCIAL',
        floorFactor: 1.5,
        maxHeightMeters: 15.0,
        requiredApplicationType: 'Section 42(a) Rezoning to GB1',
      },
    ];

    return candidates.map((cand) => {
      const potentialGfaSqm = Math.round(siteAreaSqm * cand.floorFactor * 100) / 100;
      const incrementalGfaSqm = Math.max(0, Math.round((potentialGfaSqm - currentConsolidatedGfa) * 100) / 100);

      return {
        zoneCode: cand.zoneCode,
        zoneTitle: cand.zoneTitle,
        category: cand.category,
        potentialGfaSqm,
        incrementalGfaSqm,
        maxHeightMeters: cand.maxHeightMeters,
        typicalFloorFactor: cand.floorFactor,
        requiredApplicationType: cand.requiredApplicationType,
        thresholdMet: isAbove1000,
      };
    });
  }

  private static buildDevelopmentChargesAdvisory(
    gfaLiftSqm: number,
    dwellingUnitLift: number,
    primaryZoningCode = 'SR1',
    consolidatedAreaSqm = 0,
  ): DevelopmentChargesAdvisory {
    const netAdditionalGfaSqm = Math.max(0, gfaLiftSqm);
    const netAdditionalDwellingUnits = Math.max(0, dwellingUnitLift);
    const isTriggered = netAdditionalGfaSqm > 0 || netAdditionalDwellingUnits > 0;

    const normalizedZone = String(primaryZoningCode || 'SR1').toUpperCase().trim();
    const isCommercialZone =
      normalizedZone.startsWith('GB') ||
      normalizedZone.startsWith('LB') ||
      normalizedZone.startsWith('MU');
    const isIndustrialZone = normalizedZone.startsWith('GI') || normalizedZone.startsWith('LI');

    // Feed net additional yield directly into the canonical six-service CoCT DC engine.
    // When consolidation lifts residential GFA without changing statutory unit count
    // (e.g., two SR1 erven lifting permissible floor space by +300 m²), model equivalent
    // residential intensification (100 m² per dwelling equivalent) or non-residential GLA.
    const proposedResidentialUnits =
      !isCommercialZone && !isIndustrialZone
        ? netAdditionalDwellingUnits > 0
          ? netAdditionalDwellingUnits
          : netAdditionalGfaSqm > 0
          ? Math.max(1, Math.round((netAdditionalGfaSqm / 150) * 10) / 10)
          : 0
        : netAdditionalDwellingUnits;

    const residentialCategory = normalizedZone.startsWith('GR')
      ? normalizedZone.includes('4') || normalizedZone.includes('5') || normalizedZone.includes('6')
        ? 'flats'
        : 'general_residential'
      : 'single_residential';

    const estimate = CoctDevelopmentChargesService.calculate({
      financialYear: DEFAULT_DC_FINANCIAL_YEAR,
      zoningCode: normalizedZone,
      erfAreaM2: consolidatedAreaSqm > 0 ? consolidatedAreaSqm : undefined,
      proposed: {
        residential:
          proposedResidentialUnits > 0
            ? { [residentialCategory]: proposedResidentialUnits }
            : undefined,
        nonResidentialGlaM2:
          isCommercialZone && netAdditionalGfaSqm > 0
            ? { office: netAdditionalGfaSqm }
            : isIndustrialZone && netAdditionalGfaSqm > 0
            ? { industrial: netAdditionalGfaSqm }
            : undefined,
      },
    });

    return {
      applicable: isTriggered,
      noticeCode: isTriggered ? 'DEVELOPMENT_CHARGES_APPLICABLE' : 'NO_ADDITIONAL_DC_TRIGGERED',
      statutoryReference: 'City of Cape Town Municipal Planning By-Law Item 139',
      assessmentBasis: {
        netAdditionalGfaSqm,
        netAdditionalDwellingUnits,
        engineeringSectors: [
          'ROADS_TRANSPORT_INFRASTRUCTURE',
          'STORMWATER_MANAGEMENT',
          'BULK_POTABLE_WATER',
          'SEWERAGE_CONVEYANCE_AND_TREATMENT',
          'SOLID_WASTE_MANAGEMENT',
          'PUBLIC_TRANSPORT_COMMUNITY_FACILITIES',
        ],
      },
      estimate,
      disclaimer: COCT_DC_STATUTORY_DISCLAIMER,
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

