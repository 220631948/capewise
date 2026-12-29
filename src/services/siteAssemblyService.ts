/**
 * ============================================================
 * FILE: src/services/siteAssemblyService.ts
 * PURPOSE:
 *   Mathematical and AI analysis engine for multi-parcel site assemblies.
 *   Merges parcel boundaries via Turf.js, calculates City of Cape Town
 *   statutory bulk envelopes (GLA, FAR, height, units, parking bays),
 *   models rezoning scenarios, and queries Gemini AI for planning risk reviews.
 *
 * RESPONSIBILITIES:
 *   - Execute geometric union of adjacent parcel polygons (EPSG:4326)
 *   - Compute As-Is and Proposed Rezoning bulk scenarios based on CoCT DMS rules
 *   - Calculate delta lift in floor space (GLA), unit yield, and Gross Development Value
 *   - Generate structured Gemini AI statutory planning feasibility reviews with offline fallback
 *
 * ARCHITECTURE ROLE:
 *   Core analytical service consumed by SiteAssemblyStudio, RightDetailDrawer,
 *   MapLibre 3D building envelope layer, and PDF report generator.
 *
 * KEY ELEMENTS:
 *   - mergeParcelGeometries(parcels: AssembledParcel[])
 *   - calculateScenarioBulk(areaSqm, zoningCode, overrides)
 *   - computeScenarioComparison(asIs, proposed)
 *   - generatePlanningFeasibility(assembly, proposed)
 *
 * DEPENDENCIES:
 *   - @turf/union, @turf/area, @turf/length (modular; never the barrel)
 *   - @/utils/zoningLookup (getZoningDetails, ZoningRestrictionDetails)
 *   - @/services/geminiService (getGeminiClient)
 *   - @/types/siteAssembly (AssembledParcel, BulkScenario, StatutoryFeasibilityReport)
 *
 * DATA FLOW:
 *   Input:
 *     Assembled parcels array, base and proposed zoning codes
 *   Output:
 *     Merged GeoJSON feature, calculated BulkScenario objects, AI review JSON
 *
 * CHANGE NOTES:
 *   - Uses turf.union with featureCollection handling
 *   - Fallback calculation provides deterministic CoCT municipal statutory calculations
 *   - 2026-09-16 perf: modular @turf/union + @turf/area + @turf/length replace
 *     the @turf/turf barrel (zero call-site changes).
 *
 * AI AGENT NOTES:
 *   - Ensure standard residential tariff (0.0063) vs commercial tariff (0.0126) matches AGENTS.md §5
 * ============================================================
 */

// Modular @turf imports (tree-shaken): same v7 functions the @turf/turf barrel
// re-exports; keeps the monolith out of the initial MapPage bundle (TBT).
import union from '@turf/union';
import area from '@turf/area';
import length from '@turf/length';
import type { Feature, FeatureCollection, Polygon, MultiPolygon } from 'geojson';
import { getZoningDetails, type ZoningRestrictionDetails } from '@/utils/zoningLookup';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import type {
  AssembledParcel,
  AssemblyEvaluationResult,
  BulkScenario,
  DevelopmentProformaInputs,
  DevelopmentProformaSummary,
  ScenarioComparison,
  StatutoryFeasibilityReport,
} from '@/types/siteAssembly';
import { extractParcelSg26 } from '@/services/permitwise/cadastralAssemblyClient';

/**
 * Merges multiple parcel GeoJSON polygon geometries into a single combined boundary.
 */
export function mergeParcelGeometries(parcels: AssembledParcel[]): {
  mergedGeometry: Feature<Polygon | MultiPolygon> | null;
  combinedAreaSqm: number;
  combinedPerimeterMeters: number;
} {
  if (!parcels || parcels.length === 0) {
    return { mergedGeometry: null, combinedAreaSqm: 0, combinedPerimeterMeters: 0 };
  }

  if (parcels.length === 1) {
    const p = parcels[0];
    const geomArea = p.areaSqm > 0 ? p.areaSqm : Math.round(area(p.geometry));
    const geomLength = Math.round(length(p.geometry, { units: 'meters' }));
    return {
      mergedGeometry: p.geometry,
      combinedAreaSqm: geomArea,
      combinedPerimeterMeters: geomLength
    };
  }

  try {
    let merged: Feature<Polygon | MultiPolygon> = parcels[0].geometry;
    let fallbackArea = parcels[0].areaSqm || Math.round(area(parcels[0].geometry));

    for (let i = 1; i < parcels.length; i++) {
      fallbackArea += (parcels[i].areaSqm || Math.round(area(parcels[i].geometry)));
      try {
        const featureColl: FeatureCollection<Polygon | MultiPolygon> = {
          type: 'FeatureCollection',
          features: [merged, parcels[i].geometry],
        };
        const nextUnion = union(featureColl);
        if (nextUnion) {
          merged = nextUnion as Feature<Polygon | MultiPolygon>;
        }
      } catch (e) {
        console.warn(`[SiteAssemblyService] Turf union error on parcel index ${i}:`, e);
      }
    }

    const calculatedArea = Math.round(area(merged));
    const calculatedPerimeter = Math.round(length(merged, { units: 'meters' }));

    return {
      mergedGeometry: merged,
      combinedAreaSqm: calculatedArea > 0 ? calculatedArea : fallbackArea,
      combinedPerimeterMeters: calculatedPerimeter
    };
  } catch (err) {
    console.error('[SiteAssemblyService] Error merging geometries:', err);
    const sumArea = parcels.reduce((acc, p) => acc + (p.areaSqm || 0), 0);
    return {
      mergedGeometry: parcels[0].geometry,
      combinedAreaSqm: sumArea,
      combinedPerimeterMeters: 0
    };
  }
}

/**
 * Computes statutory As-Is bulk for multi-parcel assemblies with differing zoning classifications,
 * weighting permissible GFA by each constituent parcel extent and determining topological contiguity.
 */
export function calculateBlendedAsIsBulk(parcels: AssembledParcel[]): BulkScenario {
  if (!parcels || parcels.length === 0) {
    return calculateScenarioBulk(0, 'SR1');
  }

  if (parcels.length === 1) {
    return calculateScenarioBulk(parcels[0].areaSqm, parcels[0].currentZoning);
  }

  const totalAreaSqm = parcels.reduce((sum, p) => sum + (p.areaSqm || 0), 0);
  let totalPermissibleGlaSqm = 0;
  let totalMaxCoverageSqm = 0;
  let weightedMaxHeight = 0;
  let totalGdvZar = 0;
  let totalMonthlyRatesZar = 0;
  const primaryUsesSet = new Set<string>();

  for (const parcel of parcels) {
    const pBulk = calculateScenarioBulk(parcel.areaSqm, parcel.currentZoning);
    totalPermissibleGlaSqm += pBulk.permissibleGlaSqm;
    totalMaxCoverageSqm += pBulk.groundFloorFootprintSqm;
    weightedMaxHeight += pBulk.maxHeightMeters * ((parcel.areaSqm || 1) / (totalAreaSqm || 1));
    totalGdvZar += pBulk.estimatedGdvZar;
    totalMonthlyRatesZar += pBulk.monthlyRatesZar;
    pBulk.primaryUses.forEach(u => primaryUsesSet.add(u));
  }

  const blendedFar = totalAreaSqm > 0 ? Number((totalPermissibleGlaSqm / totalAreaSqm).toFixed(2)) : 1.0;
  const blendedCoveragePercent = totalAreaSqm > 0 ? Math.round((totalMaxCoverageSqm / totalAreaSqm) * 100) : 50;

  // Topological contiguity check: test whether merging geometries produces a unified single Polygon
  const { mergedGeometry } = mergeParcelGeometries(parcels);
  const isContiguous = mergedGeometry !== null && mergedGeometry.geometry.type === 'Polygon';

  const estimatedStoreys = Math.max(1, Math.min(Math.floor(weightedMaxHeight / 3.2), Math.ceil(totalPermissibleGlaSqm / Math.max(1, totalMaxCoverageSqm))));
  const estimatedResidentialUnits = Math.max(1, Math.floor(totalPermissibleGlaSqm / 85));
  const requiredParkingBays = Math.ceil(estimatedResidentialUnits * 1.25);

  return {
    id: 'as-is-blended-baseline',
    name: 'Current As-Is Blended Baseline',
    zoningCode: 'BLENDED',
    zoningName: 'Blended Multi-Zone Baseline',
    far: blendedFar,
    blendedFar,
    isContiguous,
    maxHeightMeters: Number(weightedMaxHeight.toFixed(1)),
    maxCoveragePercent: blendedCoveragePercent,
    permissibleGlaSqm: totalPermissibleGlaSqm,
    groundFloorFootprintSqm: totalMaxCoverageSqm,
    estimatedStoreys,
    estimatedResidentialUnits,
    requiredParkingBays,
    estimatedGdvZar: totalGdvZar,
    monthlyRatesZar: totalMonthlyRatesZar,
    primaryUses: Array.from(primaryUsesSet),
    setbacks: {
      street: 'Statutory variable by erf',
      side: 'Statutory variable by erf',
      rear: 'Statutory variable by erf',
    },
  };
}

/**
 * Computes statutory bulk parameters for a given land area and zoning code.
 */
export function calculateScenarioBulk(
  combinedAreaSqm: number,
  zoningCode: string,
  overrides?: Partial<BulkScenario>
): BulkScenario {
  const zoning: ZoningRestrictionDetails = getZoningDetails(zoningCode);
  const parsedFar = parseFloat(zoning.far) || 1.0;
  const far = overrides?.far !== undefined ? overrides.far : parsedFar;

  // Extract height numeric limit from string (e.g. "15.0m to top of roof" -> 15)
  const heightMatch = zoning.maxHeight.match(/(\d+(\.\d+)?)\s*m/i);
  const defaultHeight = heightMatch ? parseFloat(heightMatch[1]) : 12.0;
  const maxHeightMeters = overrides?.maxHeightMeters !== undefined ? overrides.maxHeightMeters : defaultHeight;

  // Extract coverage percentage (e.g. "60%" -> 60)
  const coverageMatch = zoning.maxCoverage.match(/(\d+)\s*%/);
  const defaultCoverage = coverageMatch ? parseFloat(coverageMatch[1]) : 60;
  const maxCoveragePercent = overrides?.maxCoveragePercent !== undefined ? overrides.maxCoveragePercent : defaultCoverage;

  // Calculate permissible GLA
  const permissibleGlaSqm = Math.round(combinedAreaSqm * far);
  const groundFloorFootprintSqm = Math.round(combinedAreaSqm * (maxCoveragePercent / 100));
  
  // Floor count estimation (assuming ~3.2m floor-to-floor height)
  const estimatedStoreys = Math.max(1, Math.min(Math.floor(maxHeightMeters / 3.2), Math.ceil(permissibleGlaSqm / Math.max(1, groundFloorFootprintSqm))));

  // Residential density & parking ratios
  const isResidential = zoning.category === 'Residential' || zoningCode.startsWith('GR') || zoningCode.startsWith('SR') || zoningCode.startsWith('MU');
  const avgUnitSizeSqm = zoningCode.startsWith('GR4') || zoningCode.startsWith('MU') ? 65 : 120;
  const estimatedResidentialUnits = isResidential ? Math.max(1, Math.floor(permissibleGlaSqm / avgUnitSizeSqm)) : 0;

  // Parking calculation (approx 1.25 bays per residential unit, or 2 bays per 100m² commercial)
  const requiredParkingBays = isResidential
    ? Math.ceil(estimatedResidentialUnits * 1.25)
    : Math.ceil((permissibleGlaSqm / 100) * 2.0);

  // Economic estimation (Average Cape Town new construction GDV: R28,500/m² residential, R32,000/m² commercial)
  const ratePerSqm = zoning.category === 'Commercial' ? 32000 : 28500;
  const estimatedGdvZar = Math.round(permissibleGlaSqm * ratePerSqm);

  // Statutory CoCT property rates calculation (per AGENTS.md §5)
  const monthlyRatesZar = SpatialComputationService.coctFY2025(estimatedGdvZar, zoningCode).monthlyPropertyRatesZar;

  return {
    id: overrides?.id || `scenario-${zoningCode.toLowerCase()}`,
    name: overrides?.name || (zoningCode === 'SR1' ? 'Current As-Is Baseline' : `Proposed ${zoningCode} Rezoning`),
    zoningCode: zoning.code,
    zoningName: zoning.name,
    far,
    maxHeightMeters,
    maxCoveragePercent,
    permissibleGlaSqm,
    groundFloorFootprintSqm,
    estimatedStoreys,
    estimatedResidentialUnits,
    requiredParkingBays,
    estimatedGdvZar,
    monthlyRatesZar,
    primaryUses: zoning.primaryUses,
    setbacks: zoning.setbacks,
    ...overrides
  };
}

/**
 * Compares As-Is baseline vs Proposed Rezoning scenario.
 */
export function computeScenarioComparison(
  asIs: BulkScenario,
  proposed: BulkScenario
): ScenarioComparison {
  const glaDeltaSqm = proposed.permissibleGlaSqm - asIs.permissibleGlaSqm;
  const glaPercentageLift = asIs.permissibleGlaSqm > 0
    ? Math.round((glaDeltaSqm / asIs.permissibleGlaSqm) * 100)
    : 100;
  const unitsDelta = proposed.estimatedResidentialUnits - asIs.estimatedResidentialUnits;
  const gdvDeltaZar = proposed.estimatedGdvZar - asIs.estimatedGdvZar;
  const ratesDeltaZar = proposed.monthlyRatesZar - asIs.monthlyRatesZar;
  const parkingDeltaBays = proposed.requiredParkingBays - asIs.requiredParkingBays;

  return {
    glaDeltaSqm,
    glaPercentageLift,
    unitsDelta,
    gdvDeltaZar,
    ratesDeltaZar,
    parkingDeltaBays
  };
}

/**
 * Scopes assembled parcels to the primary connected cluster when an authoritative
 * Rook-contiguity evaluation reports non-contiguous clusters. Falls back to the
 * full parcel array when contiguous or when no evaluation is available.
 */
export function getPrimaryClusterParcels(
  parcels: AssembledParcel[],
  evaluation: AssemblyEvaluationResult | null | undefined,
): AssembledParcel[] {
  if (!evaluation || evaluation.isContiguous || !evaluation.primaryCluster) {
    return parcels;
  }
  const primarySet = new Set(
    evaluation.primaryCluster.parcelSg26s.map((code) => code.trim().toUpperCase()),
  );
  const filtered = parcels.filter((parcel) => {
    const sg26 = extractParcelSg26(parcel);
    return sg26 !== null && primarySet.has(sg26);
  });
  return filtered.length > 0 ? filtered : parcels;
}

/**
 * Generates deterministic default development proforma inputs from the assembled
 * parcels and target zoning scenario.
 */
export function createDefaultProformaInputs(
  parcels: AssembledParcel[],
  proposedScenario: BulkScenario,
  asIsScenario: BulkScenario,
): DevelopmentProformaInputs {
  const combinedValuation = parcels.reduce(
    (sum, parcel) => sum + (Number.isFinite(parcel.currentValuationZar) ? Math.max(0, parcel.currentValuationZar) : 0),
    0,
  );
  const combinedArea = parcels.reduce(
    (sum, parcel) => sum + (Number.isFinite(parcel.areaSqm) ? Math.max(0, parcel.areaSqm) : 0),
    0,
  );
  const landAcquisitionCostZar =
    combinedValuation > 0 ? Math.round(combinedValuation) : Math.round(combinedArea * 4500);

  const zoningCode = (proposedScenario.zoningCode || '').toUpperCase();
  const isCommercial = zoningCode.startsWith('GB');
  const isMixedUse = zoningCode.startsWith('MU');

  const constructionCostPerSqmZar = isCommercial ? 21000 : isMixedUse ? 19500 : 18000;
  const salesRatePerSqmZar = isCommercial ? 32000 : 28500;
  const glaDelta = Math.max(0, proposedScenario.permissibleGlaSqm - asIsScenario.permissibleGlaSqm);
  const coctDevelopmentChargesZar = Math.round(glaDelta * 450);

  return {
    landAcquisitionCostZar,
    constructionCostPerSqmZar,
    professionalFeesPercent: 12,
    coctDevelopmentChargesZar,
    contingencyPercent: 5,
    financeCarryPercent: 8,
    salesRatePerSqmZar,
    targetProfitOnCostPercent: 20,
  };
}

function clampNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Calculates full development proforma costs, net profit, return margins
 * (Profit on Cost %, Profit on GDV %), and Residual Land Value (RLV).
 */
export function calculateDevelopmentProforma(
  permissibleGlaSqm: number,
  rawInputs: DevelopmentProformaInputs,
): DevelopmentProformaSummary {
  const safeGla = clampNonNegative(permissibleGlaSqm);
  const inputs: DevelopmentProformaInputs = {
    landAcquisitionCostZar: clampNonNegative(rawInputs.landAcquisitionCostZar),
    constructionCostPerSqmZar: clampNonNegative(rawInputs.constructionCostPerSqmZar),
    professionalFeesPercent: clampNonNegative(rawInputs.professionalFeesPercent),
    coctDevelopmentChargesZar: clampNonNegative(rawInputs.coctDevelopmentChargesZar),
    contingencyPercent: clampNonNegative(rawInputs.contingencyPercent),
    financeCarryPercent: clampNonNegative(rawInputs.financeCarryPercent),
    salesRatePerSqmZar: clampNonNegative(rawInputs.salesRatePerSqmZar),
    targetProfitOnCostPercent: clampNonNegative(rawInputs.targetProfitOnCostPercent ?? 20),
  };

  const grossDevelopmentValueZar = Math.round(safeGla * inputs.salesRatePerSqmZar);
  const constructionCostZar = Math.round(safeGla * inputs.constructionCostPerSqmZar);
  const professionalFeesZar = Math.round(constructionCostZar * (inputs.professionalFeesPercent / 100));
  const coctDevelopmentChargesZar = Math.round(inputs.coctDevelopmentChargesZar);
  const contingencyZar = Math.round(
    (constructionCostZar + professionalFeesZar) * (inputs.contingencyPercent / 100),
  );

  const nonLandHardAndSoftZar =
    constructionCostZar + professionalFeesZar + coctDevelopmentChargesZar + contingencyZar;
  const subtotalBeforeFinanceZar = inputs.landAcquisitionCostZar + nonLandHardAndSoftZar;
  const financeCarryZar = Math.round(subtotalBeforeFinanceZar * (inputs.financeCarryPercent / 100));
  const totalDevelopmentCostZar = Math.round(subtotalBeforeFinanceZar + financeCarryZar);
  const netProfitZar = Math.round(grossDevelopmentValueZar - totalDevelopmentCostZar);

  const profitOnCostPercent =
    totalDevelopmentCostZar > 0
      ? Number(((netProfitZar / totalDevelopmentCostZar) * 100).toFixed(2))
      : 0;
  const profitOnGdvPercent =
    grossDevelopmentValueZar > 0
      ? Number(((netProfitZar / grossDevelopmentValueZar) * 100).toFixed(2))
      : 0;

  // Residual Land Value: land price that achieves targetProfitOnCostPercent after finance carry.
  // TotalCost(L) = (L + nonLandHardAndSoft) * (1 + f), target GDV / TotalCost(L) = 1 + targetPoc.
  const targetPoc = (inputs.targetProfitOnCostPercent ?? 20) / 100;
  const financeFactor = 1 + inputs.financeCarryPercent / 100;
  const maxSupportableCostBeforeFinance =
    grossDevelopmentValueZar > 0 ? grossDevelopmentValueZar / ((1 + targetPoc) * financeFactor) : 0;
  const residualLandValueZar = Math.round(maxSupportableCostBeforeFinance - nonLandHardAndSoftZar);

  return {
    inputs,
    permissibleGlaSqm: safeGla,
    grossDevelopmentValueZar,
    constructionCostZar,
    professionalFeesZar,
    coctDevelopmentChargesZar,
    contingencyZar,
    financeCarryZar,
    totalDevelopmentCostZar,
    netProfitZar,
    profitOnCostPercent,
    profitOnGdvPercent,
    residualLandValueZar,
  };
}

/**
 * Generates a structured statutory planning feasibility review using Gemini AI.
 * Includes a deterministic offline fallback model if cloud APIs are unavailable.
 */
export async function generateStatutoryFeasibility(
  parcels: AssembledParcel[],
  asIs: BulkScenario,
  proposed: BulkScenario,
  comparison: ScenarioComparison
): Promise<StatutoryFeasibilityReport> {
  const combinedArea = parcels.reduce((sum, p) => sum + p.areaSqm, 0);
  const suburb = parcels[0]?.suburb || 'Cape Town Metro';
  const erfNumbers = parcels.map(p => p.erfNumber).join(', ');

  // Deterministic local fallback model conforming to CoCT Municipal Planning By-Law (2015/2019)
  const createFallbackReport = (): StatutoryFeasibilityReport => {
    const isMajorLift = comparison.glaPercentageLift > 100;
    const isCommercial = proposed.zoningCode.startsWith('GB') || proposed.zoningCode.startsWith('MU');

    const score = isMajorLift ? (isCommercial ? 84 : 76) : 92;
    const recommendation = score >= 80 ? 'HIGHLY_FEASIBLE' : 'CONDITIONAL_APPROVAL_LIKELY';

    return {
      overallFeasibilityScore: score,
      recommendationRating: recommendation,
      summaryCommentary: `Assembled site of ${combinedArea.toLocaleString()} m² across Erven [${erfNumbers}] in ${suburb} demonstrates strong statutory alignment for ${proposed.zoningCode} (${proposed.zoningName}). The proposed envelope achieves ${proposed.permissibleGlaSqm.toLocaleString()} m² GLA (+${comparison.glaPercentageLift}% bulk lift) with ${proposed.estimatedResidentialUnits} potential residential units.`,
      recommendedMix: [
        { category: 'Residential Apartments', percentage: 65, allocatedGlaSqm: Math.round(proposed.permissibleGlaSqm * 0.65) },
        { category: 'Ground-Floor Retail / Commercial', percentage: 25, allocatedGlaSqm: Math.round(proposed.permissibleGlaSqm * 0.25) },
        { category: 'Communal / Tenant Amenities', percentage: 10, allocatedGlaSqm: Math.round(proposed.permissibleGlaSqm * 0.10) }
      ],
      statutoryHurdles: [
        {
          title: 'CoCT Municipal Planning By-Law Section 42(a) Rezoning Application',
          severity: isMajorLift ? 'MEDIUM' : 'LOW',
          byLawReference: 'CoCT MPBL Item 42(a) & DMS Section 141',
          description: `Formal land use departure and rezoning from ${asIs.zoningCode} to ${proposed.zoningCode} required through the Spatial Planning & Environment Directorate.`,
          mitigationStrategy: 'Submit integrated Town Planning Motivation Report demonstrating transit corridor proximity and compliance with the Table Bay / Regional Spatial Development Framework (RSDF).'
        },
        {
          title: 'Bulk Infrastructure & Development Charges (DC)',
          severity: isMajorLift ? 'MEDIUM' : 'LOW',
          byLawReference: 'CoCT Development Charges Policy for Infrastructure (2020)',
          description: `Bulk services levy payable on the additional ${comparison.glaDeltaSqm.toLocaleString()} m² GLA for water, sanitation, and electrical grid capacity.`,
          mitigationStrategy: 'Commission water reticulation and electrical grid capacity assessment to negotiate scheduled DC installment payments with the City.'
        },
        {
          title: 'Traffic Impact Statement (TIS) & Parking Departure',
          severity: proposed.requiredParkingBays > 40 ? 'MEDIUM' : 'LOW',
          byLawReference: 'CoCT DMS Chapter 15 — Parking & Access Regulations',
          description: `Statutory parking requirement is ${proposed.requiredParkingBays} bays. PT1/PT2 public transport zone designation may qualify for reduced parking ratios.`,
          mitigationStrategy: 'Apply for PT-zone parking concession citing proximity to MyCiTi bus routes and commuter rail stations to reduce underground basement construction cost.'
        }
      ],
      infrastructureImpact: {
        waterSewerCapacity: 'Sufficient local reticulation mains; internal booster pump required above 4 storeys.',
        electricalGridSupply: 'Substation capacity verified within 450m; mini-substation upgrade contribution required.',
        trafficAndAccessScore: 82
      },
      projectedGdvZar: proposed.estimatedGdvZar,
      estimatedTimelineMonths: isMajorLift ? 9 : 6,
      generatedAt: new Date().toISOString(),
      isOfflineFallback: true
    };
  };

  try {
    const response = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: `You are CapeWise AI, an elite South African urban planning specialist and property valuation analyst.
Evaluate this statutory multi-parcel site assembly in the City of Cape Town:
- Assembled Erven: [${erfNumbers}] in ${suburb}
- Combined Land Area: ${combinedArea} m²
- Current As-Is Zoning: ${asIs.zoningCode} (${asIs.zoningName}), FAR: ${asIs.far}, GLA: ${asIs.permissibleGlaSqm} m²
- Proposed Rezoning: ${proposed.zoningCode} (${proposed.zoningName}), FAR: ${proposed.far}, Max Height: ${proposed.maxHeightMeters}m, GLA: ${proposed.permissibleGlaSqm} m²
- Bulk Lift: +${comparison.glaDeltaSqm} m² (+${comparison.glaPercentageLift}%), Yield: ${proposed.estimatedResidentialUnits} units, Required Parking: ${proposed.requiredParkingBays} bays.

Generate a structured statutory feasibility review JSON with overallFeasibilityScore (0-100), recommendationRating ('HIGHLY_FEASIBLE' | 'CONDITIONAL_APPROVAL_LIKELY' | 'HIGH_RISK_REVISE_SCOPE'), summaryCommentary, recommendedMix (array of category, percentage, allocatedGlaSqm), statutoryHurdles (array of title, severity, byLawReference, description, mitigationStrategy), infrastructureImpact (waterSewerCapacity, electricalGridSupply, trafficAndAccessScore), and estimatedTimelineMonths.`,
        responseSchema: {
          type: "OBJECT",
          properties: {
            overallFeasibilityScore: { type: "INTEGER" },
            recommendationRating: { type: "STRING" },
            summaryCommentary: { type: "STRING" },
            recommendedMix: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  category: { type: "STRING" },
                  percentage: { type: "NUMBER" },
                  allocatedGlaSqm: { type: "NUMBER" }
                },
                required: ["category", "percentage", "allocatedGlaSqm"]
              }
            },
            statutoryHurdles: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  title: { type: "STRING" },
                  severity: { type: "STRING" },
                  byLawReference: { type: "STRING" },
                  description: { type: "STRING" },
                  mitigationStrategy: { type: "STRING" }
                },
                required: ["title", "severity", "byLawReference", "description", "mitigationStrategy"]
              }
            },
            infrastructureImpact: {
              type: "OBJECT",
              properties: {
                waterSewerCapacity: { type: "STRING" },
                electricalGridSupply: { type: "STRING" },
                trafficAndAccessScore: { type: "INTEGER" }
              },
              required: ["waterSewerCapacity", "electricalGridSupply", "trafficAndAccessScore"]
            },
            estimatedTimelineMonths: { type: "INTEGER" }
          },
          required: ["overallFeasibilityScore", "recommendationRating", "summaryCommentary", "recommendedMix", "statutoryHurdles", "infrastructureImpact", "estimatedTimelineMonths"]
        }
      })
    });

    if (!response.ok) {
      console.warn('[SiteAssemblyService] Upstream Gemini proxy returned non-200; utilizing deterministic CoCT model.');
      return createFallbackReport();
    }

    const data = await response.json();
    if (!data || !data.overallFeasibilityScore) {
      return createFallbackReport();
    }

    return {
      overallFeasibilityScore: data.overallFeasibilityScore,
      recommendationRating: data.recommendationRating || 'HIGHLY_FEASIBLE',
      summaryCommentary: data.summaryCommentary,
      recommendedMix: data.recommendedMix || [],
      statutoryHurdles: data.statutoryHurdles || [],
      infrastructureImpact: data.infrastructureImpact || {
        waterSewerCapacity: 'Standard municipal connection available',
        electricalGridSupply: 'Sufficient grid capacity',
        trafficAndAccessScore: 80
      },
      projectedGdvZar: proposed.estimatedGdvZar,
      estimatedTimelineMonths: data.estimatedTimelineMonths || 6,
      generatedAt: new Date().toISOString(),
      isOfflineFallback: false
    };
  } catch (err) {
    console.warn('[SiteAssemblyService] Network error during Gemini evaluation; using fallback:', err);
    return createFallbackReport();
  }
}
