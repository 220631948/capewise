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
 *   - @/services/permitwise/DmsScheduleRepository (getZoneRules, resolveEnvelope, normalizeDmsZoneCode)
 *   - @/services/planning/DevelopmentChargesService (DevelopmentChargesService, inferDcLandUseFromZoning)
 *   - @/services/SpatialComputationService (coctFY2025)
 *   - @/types/siteAssembly (AssembledParcel, BulkScenario, StatutoryFeasibilityReport)
 *
 * DATA FLOW:
 *   Input:
 *     Assembled parcels array, base and proposed zoning codes
 *   Output:
 *     Merged GeoJSON feature, calculated BulkScenario objects, MPBL Item 139 DC estimates,
 *     and AI or fail-closed offline review JSON
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Migrated bulk calculations directly to DmsScheduleRepository,
 *     auto-estimated CoCT FY 2025/26 MPBL Item 139 Development Charges in proforma defaults,
 *     and replaced fabricated offline fallback scores/approvals with fail-closed unverified notices.
 *   - Uses turf.union with featureCollection handling
 *   - 2026-09-16 perf: modular @turf/union + @turf/area + @turf/length replace
 *     the @turf/turf barrel (zero call-site changes).
 *
 * AI AGENT NOTES:
 *   - Delegate municipal property rates to SpatialComputationService.coctFY2025().
 *   - Never fabricate engineering approvals, numeric scores, or unverified MPBL citations offline.
 * ============================================================
 */

// Modular @turf imports (tree-shaken): same v7 functions the @turf/turf barrel
// re-exports; keeps the monolith out of the initial MapPage bundle (TBT).
import union from '@turf/union';
import area from '@turf/area';
import length from '@turf/length';
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import {
  getZoneRules,
  normalizeDmsZoneCode,
  resolveEnvelope,
  type DmsZoneRules,
} from '@/services/permitwise/DmsScheduleRepository';
import {
  DevelopmentChargesService,
  inferDcLandUseFromZoning,
} from '@/services/planning/DevelopmentChargesService';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import {
  assertValidLngLat,
  NULL_ISLAND_EPSILON_EXACT,
} from '@/utils/coordinateGuards';
import type { DevelopmentChargesEstimate } from '@/types/planning';
import type {
  AssembledParcel,
  BulkScenario,
  DevelopmentProformaInputs,
  DevelopmentProformaSummary,
  ScenarioComparison,
  StatutoryFeasibilityReport,
} from '@/types/siteAssembly';

export const DEFAULT_HARD_CONSTRUCTION_COST_PER_SQM_ZAR = 16500;
export const DEFAULT_PROFESSIONAL_FEES_PERCENT = 12;
export const DEFAULT_CONTINGENCY_PERCENT = 5;
export const DEFAULT_TARGET_PROFIT_ON_GDV_PERCENT = 20;

/**
 * Returns the Cape Town new-construction gross sales rate benchmark (ZAR/m²)
 * for a given CoCT zoning code (R32,000/m² Commercial, R28,500/m² otherwise).
 */
export function getDefaultSalesRatePerSqm(zoningCode: string): number {
  const rules = getZoneRules(zoningCode);
  return rules?.category === 'COMMERCIAL' ? 32000 : 28500;
}

function extractScenarioDcDemand(scenario: BulkScenario): {
  units: number;
  commercialGlaM2: number;
} {
  if (!scenario || scenario.zoningCode === 'NONE' || scenario.permissibleGlaSqm <= 0) {
    return { units: 0, commercialGlaM2: 0 };
  }

  const rules = getZoneRules(scenario.zoningCode);
  if (rules) {
    if (rules.category === 'MIXED_USE') {
      return {
        units: Math.round(scenario.estimatedResidentialUnits * 0.75),
        commercialGlaM2: Math.round(scenario.permissibleGlaSqm * 0.25),
      };
    }
    if (rules.category === 'RESIDENTIAL') {
      return {
        units: scenario.estimatedResidentialUnits,
        commercialGlaM2: 0,
      };
    }
    return {
      units: 0,
      commercialGlaM2: scenario.permissibleGlaSqm,
    };
  }

  // Blended multi-zone baseline: separate residential portion from non-residential GLA
  if (scenario.estimatedResidentialUnits > 0) {
    const impliedResGla = scenario.estimatedResidentialUnits * 85;
    return {
      units: scenario.estimatedResidentialUnits,
      commercialGlaM2: Math.max(0, Math.round(scenario.permissibleGlaSqm - impliedResGla)),
    };
  }

  return {
    units: 0,
    commercialGlaM2: scenario.permissibleGlaSqm,
  };
}

/**
 * Estimates indicative CoCT FY 2025/26 MPBL Item 139 Development Charges from the
 * net additional demand lift between As-Is and Proposed bulk scenarios.
 */
export function estimateAssemblyDevelopmentCharges(
  asIsScenario: BulkScenario,
  proposedScenario: BulkScenario,
): DevelopmentChargesEstimate {
  const landUseCategory = inferDcLandUseFromZoning(proposedScenario.zoningCode);
  const asIsDemand = extractScenarioDcDemand(asIsScenario);
  const proposedDemand = extractScenarioDcDemand(proposedScenario);

  if (landUseCategory === 'single_residential' || landUseCategory === 'general_residential') {
    return DevelopmentChargesService.estimate({
      landUseCategory,
      baselineUnits: asIsDemand.units,
      proposedUnits: proposedDemand.units,
      baselineCommercialFloorAreaM2: 0,
      proposedCommercialFloorAreaM2: 0,
    });
  }

  if (landUseCategory === 'mixed_use') {
    return DevelopmentChargesService.estimate({
      landUseCategory,
      baselineUnits: asIsDemand.units,
      proposedUnits: proposedDemand.units,
      baselineCommercialFloorAreaM2: asIsDemand.commercialGlaM2,
      proposedCommercialFloorAreaM2: proposedDemand.commercialGlaM2,
    });
  }

  return DevelopmentChargesService.estimate({
    landUseCategory,
    baselineUnits: 0,
    proposedUnits: 0,
    baselineCommercialFloorAreaM2: asIsDemand.commercialGlaM2,
    proposedCommercialFloorAreaM2: proposedDemand.commercialGlaM2,
  });
}

/**
 * Builds default proforma assumptions from the assembled parcels' municipal
 * valuations, proposed zoning benchmark sales rate, and indicative FY 2025/26
 * CoCT MPBL Item 139 Development Charges derived from net demand lift.
 */
export function createDefaultProformaInputs(
  parcels: ReadonlyArray<Pick<AssembledParcel, 'currentValuationZar'> & Partial<AssembledParcel>>,
  proposedZoningCode: string,
  scenarios?: {
    asIsScenario?: BulkScenario;
    proposedScenario?: BulkScenario;
  },
): DevelopmentProformaInputs {
  const landAcquisitionCostZar = Math.round(
    parcels.reduce(
      (sum, p) => sum + (Number.isFinite(p.currentValuationZar) ? Math.max(0, p.currentValuationZar) : 0),
      0,
    ),
  );

  let developmentChargesZar = 0;
  if (scenarios?.asIsScenario && scenarios?.proposedScenario) {
    developmentChargesZar = Math.round(
      estimateAssemblyDevelopmentCharges(scenarios.asIsScenario, scenarios.proposedScenario).netPayableZar,
    );
  } else if (parcels.length > 0) {
    const validAreaParcels = parcels.filter(
      (p): p is AssembledParcel =>
        typeof p.areaSqm === 'number' &&
        Number.isFinite(p.areaSqm) &&
        p.areaSqm > 0 &&
        typeof p.currentZoning === 'string',
    );
    if (validAreaParcels.length > 0) {
      const combinedAreaSqm = validAreaParcels.reduce((sum, p) => sum + p.areaSqm, 0);
      const asIsScenario = calculateBlendedAsIsBulk(validAreaParcels);
      const proposedScenario = calculateScenarioBulk(combinedAreaSqm, proposedZoningCode);
      developmentChargesZar = Math.round(
        estimateAssemblyDevelopmentCharges(asIsScenario, proposedScenario).netPayableZar,
      );
    }
  }

  return {
    landAcquisitionCostZar,
    hardConstructionCostPerSqmZar: DEFAULT_HARD_CONSTRUCTION_COST_PER_SQM_ZAR,
    professionalFeesPercent: DEFAULT_PROFESSIONAL_FEES_PERCENT,
    developmentChargesZar,
    contingencyPercent: DEFAULT_CONTINGENCY_PERCENT,
    salesRatePerSqmZar: getDefaultSalesRatePerSqm(proposedZoningCode),
  };
}

function clampNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

/**
 * Pure development proforma calculation engine.
 * Computes GDV, construction/fee/contingency/DC/land costs, net development profit,
 * profit on cost %, profit on GDV %, and residual land value (assuming a target
 * developer profit margin on GDV, defaulting to 20%).
 */
export function calculateDevelopmentProforma(
  permissibleGlaSqm: number,
  inputs: DevelopmentProformaInputs,
  targetProfitOnGdvPercent: number = DEFAULT_TARGET_PROFIT_ON_GDV_PERCENT,
): DevelopmentProformaSummary {
  const safeGla = clampNonNegative(permissibleGlaSqm);
  const landAcquisitionCostZar = Math.round(clampNonNegative(inputs.landAcquisitionCostZar));
  const hardConstructionCostPerSqmZar = clampNonNegative(inputs.hardConstructionCostPerSqmZar);
  const professionalFeesPercent = clampNonNegative(inputs.professionalFeesPercent);
  const developmentChargesZar = Math.round(clampNonNegative(inputs.developmentChargesZar));
  const contingencyPercent = clampNonNegative(inputs.contingencyPercent);
  const salesRatePerSqmZar = clampNonNegative(inputs.salesRatePerSqmZar);
  const safeTargetMargin = clampNonNegative(targetProfitOnGdvPercent);

  const grossDevelopmentValueZar = Math.round(safeGla * salesRatePerSqmZar);
  const hardConstructionCostZar = Math.round(safeGla * hardConstructionCostPerSqmZar);
  const professionalFeesZar = Math.round(hardConstructionCostZar * (professionalFeesPercent / 100));
  const contingencyZar = Math.round(hardConstructionCostZar * (contingencyPercent / 100));

  const nonLandDevelopmentCostZar =
    hardConstructionCostZar + professionalFeesZar + developmentChargesZar + contingencyZar;
  const totalDevelopmentCostZar = landAcquisitionCostZar + nonLandDevelopmentCostZar;
  const netDevelopmentProfitZar = grossDevelopmentValueZar - totalDevelopmentCostZar;

  const profitOnCostPercent =
    totalDevelopmentCostZar > 0
      ? Number(((netDevelopmentProfitZar / totalDevelopmentCostZar) * 100).toFixed(2))
      : 0;

  const profitOnGdvPercent =
    grossDevelopmentValueZar > 0
      ? Number(((netDevelopmentProfitZar / grossDevelopmentValueZar) * 100).toFixed(2))
      : 0;

  const targetDeveloperProfitZar = Math.round(grossDevelopmentValueZar * (safeTargetMargin / 100));
  const residualLandValueZar = Math.round(
    grossDevelopmentValueZar - nonLandDevelopmentCostZar - targetDeveloperProfitZar,
  );

  return {
    permissibleGlaSqm: Math.round(safeGla),
    grossDevelopmentValueZar,
    landAcquisitionCostZar,
    hardConstructionCostZar,
    professionalFeesZar,
    developmentChargesZar,
    contingencyZar,
    totalDevelopmentCostZar,
    netDevelopmentProfitZar,
    profitOnCostPercent,
    profitOnGdvPercent,
    residualLandValueZar,
  };
}

function validatePolygonRings(rings: unknown, label: string): void {
  if (!Array.isArray(rings) || rings.length === 0) {
    throw new Error(`${label} has empty polygon rings.`);
  }
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 4) {
      throw new Error(`${label} has an invalid linear ring.`);
    }
    for (const position of ring) {
      if (!Array.isArray(position) || position.length < 2) {
        throw new Error(`${label} contains a malformed coordinate pair.`);
      }
      assertValidLngLat([Number(position[0]), Number(position[1])], {
        tolerance: NULL_ISLAND_EPSILON_EXACT,
        requireTuple: true,
        messages: {
          nullIsland: () => `${label} rejected: Null-Island [0, 0] coordinate is not permitted.`,
          outOfBounds: (lng, lat) =>
            `${label} rejected: coordinate [${lng}, ${lat}] is outside EPSG:4326 bounds.`,
        },
      });
    }
  }
}

export function assertValidAssemblyFeature(
  feature: Feature<Polygon | MultiPolygon>,
  label: string,
): void {
  if (!feature || !feature.geometry) {
    throw new Error(`${label} is missing GeoJSON geometry.`);
  }
  const { type, coordinates } = feature.geometry;
  if (type === 'Polygon') {
    validatePolygonRings(coordinates, label);
    return;
  }
  if (type === 'MultiPolygon') {
    if (!Array.isArray(coordinates) || coordinates.length === 0) {
      throw new Error(`${label} has empty MultiPolygon coordinates.`);
    }
    for (const polygonRings of coordinates) {
      validatePolygonRings(polygonRings, label);
    }
    return;
  }
  throw new Error(`${label} has unsupported geometry type: ${String(type)}.`);
}

/**
 * Validates that every parcel geometry and optional merged geometry conforms to
 * EPSG:4326 [longitude, latitude] bounds and contains no [0, 0] coordinates.
 */
export function assertValidAssemblyGeometries(
  parcels: ReadonlyArray<Pick<AssembledParcel, 'erfNumber' | 'geometry'>>,
  mergedGeometry?: Feature<Polygon | MultiPolygon> | null,
): void {
  for (const parcel of parcels) {
    assertValidAssemblyFeature(parcel.geometry, `Parcel Erf ${parcel.erfNumber}`);
  }
  if (mergedGeometry) {
    assertValidAssemblyFeature(mergedGeometry, 'Merged assembly geometry');
  }
}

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
        const featureColl = {
          type: 'FeatureCollection' as const,
          features: [merged, parcels[i].geometry],
        };
        const nextUnion = union(featureColl as Parameters<typeof union>[0]);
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

function deriveAvgUnitSizeSqm(rules: DmsZoneRules): number {
  if (
    rules.code === 'GR4' ||
    rules.code === 'GR5' ||
    rules.code === 'GR6' ||
    rules.category === 'MIXED_USE'
  ) {
    return 65;
  }
  if (rules.code.startsWith('GR')) {
    return 85;
  }
  return 120;
}

function deriveParkingBaysFromDmsRules(
  rules: DmsZoneRules,
  isResidential: boolean,
  estimatedResidentialUnits: number,
  permissibleGlaSqm: number,
): number {
  const standardRatio = rules.parkingRules?.standardRatio ?? rules.minParkingBaysPerUnit ?? 0;
  if (!Number.isFinite(standardRatio) || standardRatio <= 0) {
    return 0;
  }
  if (isResidential) {
    return Math.ceil(estimatedResidentialUnits * standardRatio);
  }
  return Math.ceil((permissibleGlaSqm / 100) * standardRatio);
}

/**
 * Computes statutory As-Is bulk for multi-parcel assemblies with differing zoning classifications,
 * weighting permissible GFA by each constituent parcel extent and determining topological contiguity.
 */
export function calculateBlendedAsIsBulk(parcels: AssembledParcel[]): BulkScenario {
  if (!parcels || parcels.length === 0) {
    return {
      id: 'as-is-empty-baseline',
      name: 'No Assembled Parcels',
      zoningCode: 'NONE',
      zoningName: 'No Parcels Selected',
      far: 0,
      blendedFar: 0,
      isContiguous: false,
      maxHeightMeters: 0,
      maxCoveragePercent: 0,
      permissibleGlaSqm: 0,
      groundFloorFootprintSqm: 0,
      estimatedStoreys: 0,
      estimatedResidentialUnits: 0,
      requiredParkingBays: 0,
      estimatedGdvZar: 0,
      monthlyRatesZar: 0,
      primaryUses: [],
      setbacks: {
        street: 'N/A',
        side: 'N/A',
        rear: 'N/A',
      },
    };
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
  let totalResidentialUnits = 0;
  let totalRequiredParkingBays = 0;
  const primaryUsesSet = new Set<string>();

  for (const parcel of parcels) {
    const pBulk = calculateScenarioBulk(parcel.areaSqm, parcel.currentZoning);
    totalPermissibleGlaSqm += pBulk.permissibleGlaSqm;
    totalMaxCoverageSqm += pBulk.groundFloorFootprintSqm;
    weightedMaxHeight += pBulk.maxHeightMeters * ((parcel.areaSqm || 0) / Math.max(1, totalAreaSqm));
    totalGdvZar += pBulk.estimatedGdvZar;
    totalMonthlyRatesZar += pBulk.monthlyRatesZar;
    totalResidentialUnits += pBulk.estimatedResidentialUnits;
    totalRequiredParkingBays += pBulk.requiredParkingBays;
    pBulk.primaryUses.forEach(u => primaryUsesSet.add(u));
  }

  const blendedFar = totalAreaSqm > 0 ? Number((totalPermissibleGlaSqm / totalAreaSqm).toFixed(2)) : 0;
  const blendedCoveragePercent = totalAreaSqm > 0 ? Math.round((totalMaxCoverageSqm / totalAreaSqm) * 100) : 0;

  // Topological contiguity check: test whether merging geometries produces a unified single Polygon
  const { mergedGeometry } = mergeParcelGeometries(parcels);
  const isContiguous = mergedGeometry !== null && mergedGeometry.geometry.type === 'Polygon';

  const estimatedStoreys =
    totalPermissibleGlaSqm > 0
      ? Math.max(
          1,
          Math.min(
            Math.max(1, Math.floor(weightedMaxHeight / 3.2)),
            Math.ceil(totalPermissibleGlaSqm / Math.max(1, totalMaxCoverageSqm)),
          ),
        )
      : 0;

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
    estimatedResidentialUnits: totalResidentialUnits,
    requiredParkingBays: totalRequiredParkingBays,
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
 * Computes statutory bulk parameters for a given land area and zoning code
 * directly from the canonical 27-zone CoCT DMS 2015 `DmsScheduleRepository`.
 */
export function calculateScenarioBulk(
  combinedAreaSqm: number,
  zoningCode: string,
  overrides?: Partial<BulkScenario>
): BulkScenario {
  const safeArea = Number.isFinite(combinedAreaSqm) && combinedAreaSqm > 0 ? combinedAreaSqm : 0;
  const normalizedCode = normalizeDmsZoneCode(zoningCode);
  const rules = getZoneRules(normalizedCode);
  const envelope = resolveEnvelope(normalizedCode, safeArea);

  if (!rules || !envelope) {
    const far = overrides?.far ?? 0;
    const maxHeightMeters = overrides?.maxHeightMeters ?? 0;
    const maxCoveragePercent = overrides?.maxCoveragePercent ?? 0;
    const permissibleGlaSqm = Math.round(safeArea * far);
    const groundFloorFootprintSqm = Math.round(safeArea * (maxCoveragePercent / 100));
    const estimatedStoreys =
      permissibleGlaSqm > 0 && maxHeightMeters > 0
        ? Math.max(1, Math.min(Math.floor(maxHeightMeters / 3.2), Math.ceil(permissibleGlaSqm / Math.max(1, groundFloorFootprintSqm))))
        : 0;
    const ratePerSqm = getDefaultSalesRatePerSqm(normalizedCode);
    const estimatedGdvZar = Math.round(permissibleGlaSqm * ratePerSqm);
    const monthlyRatesZar =
      estimatedGdvZar > 0
        ? SpatialComputationService.coctFY2025(estimatedGdvZar, normalizedCode || 'UNVERIFIED').monthlyPropertyRatesZar
        : 0;

    return {
      id: overrides?.id || `scenario-${(normalizedCode || 'unverified').toLowerCase()}`,
      name: overrides?.name || `Unrecognized Zoning (${normalizedCode || 'UNVERIFIED'})`,
      zoningCode: normalizedCode || 'UNVERIFIED',
      zoningName: zoningCode || 'Unrecognized Zoning Code',
      far,
      maxHeightMeters,
      maxCoveragePercent,
      permissibleGlaSqm,
      groundFloorFootprintSqm,
      estimatedStoreys,
      estimatedResidentialUnits: 0,
      requiredParkingBays: 0,
      estimatedGdvZar,
      monthlyRatesZar,
      primaryUses: [],
      setbacks: {
        street: 'Unverified',
        side: 'Unverified',
        rear: 'Unverified',
      },
      ...overrides,
    };
  }

  const far = overrides?.far !== undefined ? overrides.far : envelope.floorFactor;
  const maxHeightMeters =
    overrides?.maxHeightMeters !== undefined ? overrides.maxHeightMeters : envelope.maxHeightMeters;
  const maxCoveragePercent =
    overrides?.maxCoveragePercent !== undefined
      ? overrides.maxCoveragePercent
      : (envelope.coveragePct ?? 100);

  // Use canonical SR1 band-aware GFA when FAR is not manually overridden
  const permissibleGlaSqm =
    overrides?.far !== undefined ? Math.round(safeArea * far) : Math.round(envelope.permissibleGfaSqm);
  const groundFloorFootprintSqm =
    overrides?.maxCoveragePercent !== undefined
      ? Math.round(safeArea * (maxCoveragePercent / 100))
      : Math.round(envelope.maxCoverageSqm ?? safeArea);

  // Floor count estimation (assuming ~3.2m floor-to-floor height)
  const estimatedStoreys =
    permissibleGlaSqm > 0
      ? Math.max(
          1,
          Math.min(
            Math.max(1, Math.floor(maxHeightMeters / 3.2)),
            Math.ceil(permissibleGlaSqm / Math.max(1, groundFloorFootprintSqm)),
          ),
        )
      : 0;

  // Residential density & DMS-derived parking ratios
  const isResidential = rules.category === 'RESIDENTIAL' || rules.category === 'MIXED_USE';
  const avgUnitSizeSqm = deriveAvgUnitSizeSqm(rules);
  const estimatedResidentialUnits =
    isResidential && permissibleGlaSqm > 0 ? Math.max(1, Math.floor(permissibleGlaSqm / avgUnitSizeSqm)) : 0;

  const requiredParkingBays = deriveParkingBaysFromDmsRules(
    rules,
    isResidential,
    estimatedResidentialUnits,
    permissibleGlaSqm,
  );

  // Economic estimation (Average Cape Town new construction GDV: R28,500/m² residential, R32,000/m² commercial)
  const ratePerSqm = getDefaultSalesRatePerSqm(rules.code);
  const estimatedGdvZar = Math.round(permissibleGlaSqm * ratePerSqm);

  // Statutory CoCT property rates calculation via canonical coctFY2025()
  const monthlyRatesZar =
    estimatedGdvZar > 0
      ? SpatialComputationService.coctFY2025(estimatedGdvZar, rules.code).monthlyPropertyRatesZar
      : 0;

  return {
    id: overrides?.id || `scenario-${rules.code.toLowerCase()}`,
    name: overrides?.name || (rules.code === 'SR1' ? 'Current As-Is Baseline' : `Proposed ${rules.code} Rezoning`),
    zoningCode: rules.code,
    zoningName: rules.name,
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
    primaryUses: rules.primaryUses.map((u) => u.useName),
    setbacks: {
      street: `${envelope.streetSetbackM.toFixed(1)}m`,
      side: `${envelope.commonSetbackM.toFixed(1)}m`,
      rear: `${envelope.rearSetbackM.toFixed(1)}m`,
    },
    ...overrides,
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
 * Generates a structured statutory planning feasibility review using Gemini AI.
 * Fails closed offline when the AI proxy is unavailable or returns an invalid payload,
 * emitting zero fabricated scores, zero invented infrastructure approvals, and only
 * verified deterministic CoCT DMS 2015 and FY 2025/26 MPBL Item 139 facts.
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
  const dcEstimate = estimateAssemblyDevelopmentCharges(asIs, proposed);

  // Fail-closed offline report: no fabricated scores, approvals, or space allocations
  const createOfflineFailClosedReport = (reason: string): StatutoryFeasibilityReport => {
    const dcAmountFormatted = Math.round(dcEstimate.netPayableZar).toLocaleString();
    const isRezoning = asIs.zoningCode !== proposed.zoningCode;

    return {
      overallFeasibilityScore: null,
      recommendationRating: 'UNVERIFIED_OFFLINE',
      summaryCommentary: `AI statutory feasibility review is currently unavailable (${reason}). Deterministic CoCT DMS 2015 summary for ${combinedArea.toLocaleString()} m² across Erven [${erfNumbers}] in ${suburb}: ${asIs.zoningCode} (${asIs.permissibleGlaSqm.toLocaleString()} m² GLA) to ${proposed.zoningCode} (${proposed.zoningName}, FAR ${proposed.far}, max height ${proposed.maxHeightMeters}m, ${proposed.permissibleGlaSqm.toLocaleString()} m² GLA, ${comparison.glaDeltaSqm >= 0 ? '+' : ''}${comparison.glaDeltaSqm.toLocaleString()} m² / ${comparison.glaPercentageLift >= 0 ? '+' : ''}${comparison.glaPercentageLift}% lift). Advisory FY 2025/26 CoCT MPBL Item 139 Development Charges estimate: R ${dcAmountFormatted} (excl. VAT). No AI feasibility score, traffic score, or engineering capacity approval has been generated.`,
      recommendedMix: [],
      statutoryHurdles: [
        {
          title: 'CoCT Municipal Planning By-Law Section 42(a) Rezoning Application',
          severity: isRezoning ? 'MEDIUM' : 'LOW',
          byLawReference: 'CoCT MPBL Section 42(a)',
          description: isRezoning
            ? `Rezoning from ${asIs.zoningCode} to ${proposed.zoningCode} requires a formal land-use application under CoCT MPBL Section 42(a). Site-specific merits and spatial policy alignment require manual town-planning verification while AI review is offline.`
            : `No base-zone change modeled (${proposed.zoningCode}). Confirm title deed restrictions and any departures manually.`,
          mitigationStrategy:
            'Request a formal pre-application consultation under CoCT MPBL Section 70 and verify title deed conditions with a conveyancer prior to lodgement.',
        },
        {
          title: 'Bulk Engineering Services & Development Charges (MPBL Item 139)',
          severity: dcEstimate.netPayableZar > 0 ? 'MEDIUM' : 'LOW',
          byLawReference: 'CoCT MPBL Item 139 (FY 2025/26 Tariff Schedule)',
          description: `Advisory FY 2025/26 Development Charges estimate is R ${dcAmountFormatted} (excl. VAT) across the six municipal engineering services on net additional demand. Final liability is formally assessed by City of Cape Town municipal civil engineers.`,
          mitigationStrategy:
            'Obtain written bulk water, sanitation, stormwater, and electrical capacity confirmation and formal MPBL Item 139 assessment from the City of Cape Town before committing to land acquisition.',
        },
        {
          title: 'Off-Street Parking & Access Verification (DMS Item 137)',
          severity: proposed.requiredParkingBays > 40 ? 'MEDIUM' : 'LOW',
          byLawReference: 'CoCT MPBL Schedule 3 (DMS) Item 137',
          description: `Deterministic standard-area DMS parking estimate is ${proposed.requiredParkingBays} bays. PT1/PT2 public transport overlay eligibility and traffic impact requirements must be verified manually.`,
          mitigationStrategy:
            'Verify applicable PT1/PT2 overlay status and off-street parking ratios under CoCT DMS Item 137 with a transport engineer.',
        },
      ],
      infrastructureImpact: {
        waterSewerCapacity:
          'Unverified — manual City of Cape Town Water & Sanitation reticulation capacity verification required.',
        electricalGridSupply:
          'Unverified — manual City of Cape Town / Eskom electrical substation capacity verification required.',
        trafficAndAccessScore: null,
      },
      projectedGdvZar: proposed.estimatedGdvZar,
      estimatedTimelineMonths: null,
      generatedAt: new Date().toISOString(),
      isOfflineFallback: true,
      aiUnavailableReason: reason,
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
- Advisory FY 2025/26 MPBL Item 139 Development Charges Estimate: R ${Math.round(dcEstimate.netPayableZar)} (excl. VAT).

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
      console.warn(`[SiteAssemblyService] Upstream Gemini proxy returned HTTP ${response.status}; failing closed offline.`);
      return createOfflineFailClosedReport(`HTTP ${response.status}`);
    }

    const data = await response.json();
    if (
      !data ||
      typeof data.overallFeasibilityScore !== 'number' ||
      !Number.isFinite(data.overallFeasibilityScore)
    ) {
      return createOfflineFailClosedReport('Empty or invalid AI response payload');
    }

    const trafficScore =
      typeof data.infrastructureImpact?.trafficAndAccessScore === 'number' &&
      Number.isFinite(data.infrastructureImpact.trafficAndAccessScore)
        ? data.infrastructureImpact.trafficAndAccessScore
        : null;

    return {
      overallFeasibilityScore: data.overallFeasibilityScore,
      recommendationRating: data.recommendationRating || 'CONDITIONAL_APPROVAL_LIKELY',
      summaryCommentary: data.summaryCommentary || '',
      recommendedMix: Array.isArray(data.recommendedMix) ? data.recommendedMix : [],
      statutoryHurdles: Array.isArray(data.statutoryHurdles) ? data.statutoryHurdles : [],
      infrastructureImpact: {
        waterSewerCapacity:
          data.infrastructureImpact?.waterSewerCapacity ||
          'Unverified — manual City of Cape Town Water & Sanitation verification required.',
        electricalGridSupply:
          data.infrastructureImpact?.electricalGridSupply ||
          'Unverified — manual City of Cape Town / Eskom substation capacity verification required.',
        trafficAndAccessScore: trafficScore,
      },
      projectedGdvZar: proposed.estimatedGdvZar,
      estimatedTimelineMonths:
        typeof data.estimatedTimelineMonths === 'number' && Number.isFinite(data.estimatedTimelineMonths)
          ? data.estimatedTimelineMonths
          : null,
      generatedAt: new Date().toISOString(),
      isOfflineFallback: false
    };
  } catch (err) {
    console.warn('[SiteAssemblyService] Network error during Gemini evaluation; failing closed offline:', err);
    return createOfflineFailClosedReport(
      err instanceof Error ? err.message : 'Network error contacting AI service',
    );
  }
}
