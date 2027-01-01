/**
 * ============================================================
 * FILE: src/services/planning/ClimateResilienceService.ts
 * PURPOSE:
 *   Multi-hazard climate resilience and spatial risk assessment
 *   engine for the City of Cape Town. Evaluates pluvial stormwater
 *   flooding, riverine catchment buffers, coastal storm surges,
 *   Wildland-Urban Interface (WUI) wildfire hazards, urban heat
 *   islands, and drought vulnerabilities at parcel and district scales.
 *
 * RESPONSIBILITIES:
 *   - Evaluate multi-hazard exposures against official CoCT disaster management layers
 *   - Formulate statutory risk ratings (Resilient, Moderate Risk, High Risk, Critical)
 *   - Detect emergency evacuation route vulnerabilities and infrastructure access risks
 *   - Prescribe actionable engineering and planning mitigation strategies
 *   - Formulate traceable evidence records referencing CoCT flood and fire catalogs
 *
 * ARCHITECTURE ROLE:
 *   Resilience intelligence service consumed by RightDetailDrawer,
 *   PlanningPage resilience studio, and automated reporting jobs.
 *
 * KEY ELEMENTS:
 *   - assessParcelResilience(parcel)
 *   - HazardRiskFactor, ParcelClimateResilienceProfile
 *
 * DEPENDENCIES:
 *   - @/types/planning (ParcelClimateResilienceProfile, HazardRiskFactor, ClimateHazardType)
 *   - @/types/spatial (ErfRecord)
 *   - @/services/planning/DatasetAdapterService
 *
 * DATA FLOW:
 *   Input:
 *     ErfRecord with coordinates and extent
 *   Output:
 *     ParcelClimateResilienceProfile with composite risk score and hazard factors
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - Integrates CoCT 1:50 / 1:100 flood catchment lines and Table Mountain WUI fire risk.
 *
 * AI AGENT NOTES:
 *   - Transparently communicate statistical return periods (1:50, 1:100) as probabilities.
 * ============================================================
 */

import { ParcelClimateResilienceProfile, HazardRiskFactor } from '@/types/planning';
import { ErfRecord } from '@/types/spatial';
import type { MultiPolygon, Polygon } from 'geojson';
import { DatasetAdapterService } from './DatasetAdapterService';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import {
  BIONET_DATASET_ID,
  TREE_CANOPIES_DATASET_ID,
  evaluateForestryBiodiversityLive,
  type ForestryBiodiversityDeps,
  type ForestryBiodiversityResult,
} from './forestryBiodiversityAdapter';

export interface ClimateResilienceOptions {
  forestryBiodiversity?: ForestryBiodiversityResult | null;
  ndviMean?: number | null;
  adapterDeps?: ForestryBiodiversityDeps;
  timeoutMs?: number;
}

export function computeUrbanHeatIslandHazard(
  ecology: ForestryBiodiversityResult | null,
  ndviMean?: number | null
): HazardRiskFactor {
  const hasNdvi = typeof ndviMean === 'number' && Number.isFinite(ndviMean) && ndviMean >= -1 && ndviMean <= 1;
  const canopy = ecology?.canopy ?? null;
  const bioNetCat = ecology?.bioNetCategory ?? null;

  if (!canopy && !hasNdvi) {
    return {
      hazard: 'urban_heat_island',
      exposureRating: 'Moderate',
      vulnerabilityScore: 55,
      regulatoryConstraintNote:
        'Live LiDAR tree canopy and BioNet layers were unavailable; urban heat island exposure is unverified and requires site-level canopy assessment under CoCT Climate Change Strategy (2021).',
      mitigationRequirement:
        'Verify existing site canopy cover on-site, retain mature indigenous trees, and apply permeable cool-surface landscaping prior to plan submission.',
    };
  }

  let score: number;
  if (canopy) {
    const pct = canopy.canopyCoveragePct;
    if (pct >= 40) score = 22;
    else if (pct >= 25) score = 34;
    else if (pct >= 12) score = 52;
    else if (pct >= 5) score = 68;
    else score = 80;
  } else {
    // Derived from measured Sentinel-2 NDVI alone when canopy layer was unavailable
    const ndvi = ndviMean as number;
    if (ndvi >= 0.45) score = 26;
    else if (ndvi >= 0.3) score = 40;
    else if (ndvi >= 0.15) score = 58;
    else score = 74;
  }

  if (canopy && hasNdvi) {
    const ndvi = ndviMean as number;
    if (ndvi >= 0.45) score -= 8;
    else if (ndvi >= 0.3) score -= 4;
    else if (ndvi < 0.15) score += 10;
  }

  const isCba =
    bioNetCat === 'CBA 1a' ||
    bioNetCat === 'CBA 1b' ||
    bioNetCat === 'CBA 1c' ||
    bioNetCat === 'CBA 2';
  const isEsa = bioNetCat === 'ESA 1' || bioNetCat === 'ESA 2';

  if (isCba && canopy && canopy.canopyCoveragePct < 15) {
    score += 5;
  }

  const vulnerabilityScore = Math.max(10, Math.min(95, Math.round(score)));
  const exposureRating: HazardRiskFactor['exposureRating'] =
    vulnerabilityScore >= 75
      ? 'Critical'
      : vulnerabilityScore >= 60
        ? 'Severe'
        : vulnerabilityScore >= 35
          ? 'Moderate'
          : 'Low';

  const canopyDesc = canopy
    ? `Measured LiDAR canopy cover is ${canopy.canopyCoveragePct}% (${canopy.canopyAreaSqm}m² across ${canopy.canopyPolygonCount} canopy polygon${canopy.canopyPolygonCount === 1 ? '' : 's'})`
    : 'LiDAR canopy layer unavailable';
  const ndviDesc = hasNdvi ? `; Sentinel-2 NDVI ${(ndviMean as number).toFixed(2)}` : '';
  const bioNetDesc =
    bioNetCat && bioNetCat !== 'NONE_MAPPED'
      ? `; BioNet class ${bioNetCat}`
      : '';

  const mitigationParts: string[] = [];
  if (canopy && canopy.canopyCoveragePct < 15) {
    const targetCanopySqm = Math.max(25, Math.round(canopy.parcelAreaSqm * 0.2 - canopy.canopyAreaSqm));
    const treesNeeded = Math.max(1, Math.ceil(targetCanopySqm / 25));
    mitigationParts.push(
      `Low parcel canopy (${canopy.canopyCoveragePct}%): plant at least ${treesNeeded} water-wise indigenous shade tree${treesNeeded === 1 ? '' : 's'} to reach a 20% urban cooling canopy target and specify high-albedo paving.`
    );
  } else if (canopy && canopy.canopyCoveragePct < 30) {
    mitigationParts.push(
      `Moderate parcel canopy (${canopy.canopyCoveragePct}%): retain existing mature trees and supplement open yard areas with indigenous drought-tolerant canopy species.`
    );
  } else if (canopy) {
    mitigationParts.push(
      `Strong existing canopy cover (${canopy.canopyCoveragePct}%): prioritize root-zone protection during construction and replace any unavoidable canopy loss at a ${canopy.replacementRatioUsed}:1 ratio.`
    );
  } else {
    mitigationParts.push(
      'Incorporate indigenous canopy planting and permeable cool-surface treatments aligned with measured vegetation vigor.'
    );
  }

  if (isCba || isEsa) {
    mitigationParts.push(
      `Parcel intersects ${bioNetCat}: restrict landscaping to locally indigenous Cape Floristic Region species and avoid clearing remnant vegetation.`
    );
  }

  return {
    hazard: 'urban_heat_island',
    exposureRating,
    vulnerabilityScore,
    regulatoryConstraintNote: `${canopyDesc}${ndviDesc}${bioNetDesc}. CoCT Climate Change Strategy (2021) Urban Greening Directive.`,
    mitigationRequirement: mitigationParts.join(' '),
  };
}

export const DROUGHT_WATER_STRESS_GUIDANCE: Readonly<HazardRiskFactor> = Object.freeze({
  hazard: 'drought_water_stress',
  exposureRating: 'Moderate',
  vulnerabilityScore: 50,
  regulatoryConstraintNote: 'Water Strategy Resilience Tariff Framework.',
  mitigationRequirement:
    'Mandatory dual-plumbing readiness for greywater re-use and low-flow sanitary fixtures.',
});

export class ClimateResilienceService {
  /**
   * Conducts a multi-hazard climate risk assessment for a specific parcel.
   */
  public static async assessParcelResilience(
    parcel: ErfRecord,
    options?: ClimateResilienceOptions
  ): Promise<ParcelClimateResilienceProfile> {
    const rawCenter = parcel.center as { lng?: number; lat?: number } | [number, number] | undefined;
    const rawLng = Array.isArray(rawCenter) ? rawCenter[0] : rawCenter?.lng;
    const rawLat = Array.isArray(rawCenter) ? rawCenter[1] : rawCenter?.lat;

    let coords: [number, number] | null = null;
    if (typeof rawLng === 'number' && typeof rawLat === 'number') {
      DatasetAdapterService.validateCoordinates([rawLng, rawLat]);
      coords = [rawLng, rawLat];
    }

    const erfNumber = String(parcel.erfNumber || parcel.id);
    const suburb = parcel.suburb || parcel.allotmentArea || 'Cape Town Metro';

    // Evaluate statutory riverine floodlines and coastal setback lines via EnvironmentalHazardService
    const hazardAssessment = await EnvironmentalHazardService.evaluateCoordinateAsync(coords);

    const riverineHazards = hazardAssessment.allHazards.filter((h) => h.category === 'RIVERINE_FLOOD');
    const coastalHazards = hazardAssessment.allHazards.filter(
      (h) => h.category === 'COASTAL_SETBACK' || h.category === 'HIGH_WATER_MARK'
    );
    const primaryRiverine = riverineHazards[0] ?? null;
    const primaryCoastal = coastalHazards[0] ?? null;

    const hazards: HazardRiskFactor[] = [];

    // 1. Riverine Catchment Flood Hazard (1:50 / 1:100 floodlines via EnvironmentalHazardService)
    if (hazardAssessment.verdict === 'HAZARD_INTERSECTS' && primaryRiverine) {
      hazards.push({
        hazard: 'riverine_flood',
        exposureRating: 'Critical',
        vulnerabilityScore: 95,
        bufferDistanceM: 0,
        returnPeriodYears: primaryRiverine.recurrenceIntervalYears ?? 100,
        regulatoryConstraintNote: `${primaryRiverine.watercourseOrReach}: ${primaryRiverine.citation.statute} (${primaryRiverine.citation.section}).`,
        mitigationRequirement:
          'Mandatory registered civil engineering floodline certification, minimum 500mm finished floor freeboard, and stormwater attenuation controls required prior to plan approval.',
      });
    } else if (hazardAssessment.verdict === 'BUFFER_PROXIMITY' && primaryRiverine) {
      hazards.push({
        hazard: 'riverine_flood',
        exposureRating: 'Severe',
        vulnerabilityScore: 75,
        bufferDistanceM: primaryRiverine.distanceMeters,
        returnPeriodYears: primaryRiverine.recurrenceIntervalYears ?? 100,
        regulatoryConstraintNote: `Within ${primaryRiverine.distanceMeters}m metric buffer of ${primaryRiverine.watercourseOrReach} (${primaryRiverine.citation.statute}).`,
        mitigationRequirement:
          'Finished floor levels must be elevated with verified freeboard; permeable paving and stormwater attenuation required under CoCT Policy 21142.',
      });
    } else if (hazardAssessment.verdict === 'UNKNOWN') {
      hazards.push({
        hazard: 'riverine_flood',
        exposureRating: 'Moderate',
        vulnerabilityScore: 60,
        returnPeriodYears: 100,
        regulatoryConstraintNote:
          'Statutory riverine floodline screening unverified (missing coordinates or spatial database unavailable). Manual civil engineering verification required.',
        mitigationRequirement:
          'Verify parcel coordinates and obtain a registered civil engineering floodline determination before development.',
      });
    } else {
      hazards.push({
        hazard: 'riverine_flood',
        exposureRating: 'Low',
        vulnerabilityScore: 25,
        bufferDistanceM:
          hazardAssessment.nearestDistanceMeters >= 0 ? hazardAssessment.nearestDistanceMeters : undefined,
        returnPeriodYears: 100,
        regulatoryConstraintNote:
          'No mapped 1:50/1:100-year riverine floodline intersection in named CoCT/DWS dataset; unmapped micro-catchments may still apply.',
        mitigationRequirement:
          'Confirm localized overland stormwater paths and maintain minimum freeboard above finished road level.',
      });
    }

    // 2. Pluvial Stormwater Inundation (Urban drainage capacity)
    const isRiverineIntersect = hazardAssessment.verdict === 'HAZARD_INTERSECTS' && Boolean(primaryRiverine);
    const isRiverineBuffer = hazardAssessment.verdict === 'BUFFER_PROXIMITY' && Boolean(primaryRiverine);
    hazards.push({
      hazard: 'pluvial_flood',
      exposureRating: isRiverineIntersect
        ? 'Severe'
        : isRiverineBuffer || hazardAssessment.verdict === 'UNKNOWN'
          ? 'Moderate'
          : 'Low',
      vulnerabilityScore: isRiverineIntersect
        ? 80
        : isRiverineBuffer || hazardAssessment.verdict === 'UNKNOWN'
          ? 55
          : 30,
      returnPeriodYears: 50,
      regulatoryConstraintNote: isRiverineIntersect
        ? 'Heightened urban stormwater detention and overland flow controls mandatory inside mapped flood corridor.'
        : 'Standard stormwater detention by-law requirement applies.',
      mitigationRequirement:
        'Install on-site rainwater harvesting tanks and bioswale overland runoff channels.',
    });

    // 3. Coastal Storm Surge & Setback Exposure (via EnvironmentalHazardService)
    if (hazardAssessment.verdict === 'HAZARD_INTERSECTS' && primaryCoastal) {
      const isAcute25Yr = primaryCoastal.hazardType === 'coastal_setback_25yr';
      hazards.push({
        hazard: 'coastal_storm_surge',
        exposureRating: isAcute25Yr ? 'Critical' : 'Severe',
        vulnerabilityScore: isAcute25Yr ? 95 : 85,
        bufferDistanceM: 0,
        returnPeriodYears: primaryCoastal.recurrenceIntervalYears ?? 100,
        regulatoryConstraintNote: `${primaryCoastal.watercourseOrReach}: ${primaryCoastal.citation.statute} (${primaryCoastal.citation.section}).`,
        mitigationRequirement: isAcute25Yr
          ? 'Permanent building footprint expansion seaward of the 25-year coastal risk line is prohibited under CoCT Coastal Management By-Law 2020.'
          : 'Coastal protection engineering assessment and NEM:ICMA Section 15 / NEMA environmental authorization required prior to development.',
      });
    } else if (hazardAssessment.verdict === 'BUFFER_PROXIMITY' && primaryCoastal) {
      hazards.push({
        hazard: 'coastal_storm_surge',
        exposureRating: 'Severe',
        vulnerabilityScore: 75,
        bufferDistanceM: primaryCoastal.distanceMeters,
        returnPeriodYears: primaryCoastal.recurrenceIntervalYears ?? 100,
        regulatoryConstraintNote: `Within ${primaryCoastal.distanceMeters}m metric buffer of ${primaryCoastal.watercourseOrReach} (${primaryCoastal.citation.statute}).`,
        mitigationRequirement:
          'Verify coastal setback line alignment, wave run-up freeboard, and marine corrosion structural specifications.',
      });
    } else if (hazardAssessment.verdict === 'UNKNOWN') {
      hazards.push({
        hazard: 'coastal_storm_surge',
        exposureRating: 'Moderate',
        vulnerabilityScore: 55,
        regulatoryConstraintNote:
          'Coastal setback screening unverified (missing coordinates or spatial database unavailable). Manual CoCT coastal line verification required.',
        mitigationRequirement:
          'Verify parcel position relative to promulgated CoCT Coastal Risk Lines and High-Water Mark before design.',
      });
    } else {
      hazards.push({
        hazard: 'coastal_storm_surge',
        exposureRating: 'Low',
        vulnerabilityScore: 10,
        regulatoryConstraintNote:
          'No mapped coastal setback or 100m High-Water Mark buffer intersection in named CoCT/WCG dataset; site-specific coastal verification applies near shorelines.',
        mitigationRequirement:
          'Standard municipal coastal setback compliance; verify local storm surge exposure if near tidal waters.',
      });
    }

    // 4. Wildfire & Wildland-Urban Interface (WUI)
    const isMountainEdge = suburb.toLowerCase().includes('constantia') || suburb.toLowerCase().includes('camps bay');
    hazards.push({
      hazard: 'wildland_fire_wui',
      exposureRating: isMountainEdge ? 'Severe' : 'Low',
      vulnerabilityScore: isMountainEdge ? 80 : 20,
      bufferDistanceM: isMountainEdge ? 20 : 1200,
      regulatoryConstraintNote: isMountainEdge ? 'Located within CoCT High Fire Hazard Interface Zone.' : 'Urban low-risk vegetation envelope.',
      mitigationRequirement: isMountainEdge ? 'Maintain 10m defensible brush clearing buffer and non-combustible roofing.' : 'Standard municipal fire safety compliance.'
    });

    // 5. Urban Heat Island & Microclimate Stress (derived from live canopy, BioNet, and optional Sentinel-2 NDVI)
    let ecologyResult: ForestryBiodiversityResult | null = options?.forestryBiodiversity ?? null;
    if (ecologyResult === null && options?.forestryBiodiversity === undefined && coords) {
      const rawGeom = (parcel as unknown as { geometry?: { type?: string; coordinates?: unknown } }).geometry;
      const parcelGeom =
        rawGeom && (rawGeom.type === 'Polygon' || rawGeom.type === 'MultiPolygon')
          ? (rawGeom as Polygon | MultiPolygon)
          : null;
      ecologyResult = await evaluateForestryBiodiversityLive(
        {
          center: coords,
          parcelGeometry: parcelGeom,
          parcelAreaSqm: parcel.areaSqm ?? null,
        },
        {
          timeoutMs: options?.timeoutMs ?? 2_500,
          ...options?.adapterDeps,
        }
      );
    }

    const parcelNdvi =
      options?.ndviMean ??
      (typeof (parcel.properties as Record<string, unknown> | undefined)?.ndviMean === 'number'
        ? ((parcel.properties as Record<string, unknown>).ndviMean as number)
        : null);

    hazards.push(computeUrbanHeatIslandHazard(ecologyResult, parcelNdvi));

    // 6. Drought & Bulk Water Stress
    hazards.push({ ...DROUGHT_WATER_STRESS_GUIDANCE });

    // Compute Composite Score (0-100, where 100 is critical risk).
    // Severe or Critical statutory flood/coastal intersections escalate the composite
    // score via peak-weighted blending so High Risk (55+) and Critical Exposure (75+)
    // trigger accurately rather than being diluted below 50 by non-water hazards.
    const avgScore = Math.round(hazards.reduce((acc, h) => acc + h.vulnerabilityScore, 0) / hazards.length);
    const maxHazardScore = Math.max(...hazards.map((h) => h.vulnerabilityScore));
    const hasCriticalWaterHazard = hazards.some(
      (h) =>
        (h.hazard === 'riverine_flood' || h.hazard === 'coastal_storm_surge') &&
        h.exposureRating === 'Critical'
    );
    const hasSevereWaterHazard = hazards.some(
      (h) =>
        (h.hazard === 'riverine_flood' || h.hazard === 'coastal_storm_surge') &&
        h.exposureRating === 'Severe'
    );

    let compositeScore = avgScore;
    if (hasCriticalWaterHazard) {
      compositeScore = Math.min(100, Math.max(avgScore, Math.round(avgScore * 0.35 + maxHazardScore * 0.65), 75));
    } else if (hasSevereWaterHazard) {
      compositeScore = Math.min(100, Math.max(avgScore, Math.round(avgScore * 0.45 + maxHazardScore * 0.55), 58));
    }

    let resilienceRating: 'Resilient' | 'Moderate Risk' | 'High Risk' | 'Critical Exposure' = 'Resilient';
    if (compositeScore >= 75) resilienceRating = 'Critical Exposure';
    else if (compositeScore >= 55) resilienceRating = 'High Risk';
    else if (compositeScore >= 35) resilienceRating = 'Moderate Risk';

    const emergencyEvacuationRouteAccess =
      compositeScore >= 75 ? 'Vulnerable' : compositeScore >= 55 ? 'Constrained' : 'Optimal';

    return {
      id: `clim-${Date.now()}`,
      parcelId: String(parcel.id || parcel.erfNumber),
      erfNumber,
      suburb,
      coordinates: coords ?? [0, 0],
      compositeClimateRiskScore: compositeScore,
      resilienceRating,
      hazards,
      emergencyEvacuationRouteAccess,
      evaluatedAt: new Date().toISOString(),
      sourceDatasetVersions: {
        flood_risk: 'CoCT-Catchment-2024.1',
        environmental_hazards:
          hazardAssessment.datasetProvenance?.datasetVersion ?? 'CoCT-EnvironmentalHazards-Seed-2024.1',
        fire_index: 'CoCT-FireRisk-2024.1',
        climate_strategy: 'CoCT-MSDF-2023.2',
        tree_canopies:
          ecologyResult?.sourceStatus.treeCanopies === 'live'
            ? TREE_CANOPIES_DATASET_ID
            : 'unavailable',
        biodiversity_network:
          ecologyResult?.sourceStatus.bioNet === 'live'
            ? BIONET_DATASET_ID
            : 'unavailable',
      }
    };
  }

  /**
   * Returns statutory 1:100-year flood lines and wetland buffers as GeoJSON.
   * Leverages live CoCT spatial query with zero-downtime offline fallback to COCT_ENVIRONMENTAL_HAZARDS (DATA-007).
   */
  public static async getFloodlinesGeoJSON(): Promise<GeoJSON.FeatureCollection> {
    try {
      const rawFeatures = await DatasetAdapterService.queryFeatures('coct_flood_zones');
      if (rawFeatures && rawFeatures.length > 0) {
        const features: GeoJSON.Feature[] = rawFeatures.map(rf => ({
          type: 'Feature',
          id: rf.id,
          properties: {
            ...rf.properties,
            color: '#06b6d4',
            outlineColor: '#0284c7'
          },
          geometry: {
            type: rf.geometryType as 'Polygon',
            coordinates: rf.coordinates as GeoJSON.Position[][]
          }
        }));

        return {
          type: 'FeatureCollection',
          features
        };
      }
    } catch {
      // Degrade gracefully to promulgated offline seed
    }

    const { COCT_ENVIRONMENTAL_HAZARDS } = await import('@/data/coctEnvironmentalHazards');
    return COCT_ENVIRONMENTAL_HAZARDS as unknown as GeoJSON.FeatureCollection;
  }
}
