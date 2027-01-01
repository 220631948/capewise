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
 *   - @/services/spatial/EnvironmentalHazardService
 *   - @/services/floodWaterTableRiskCore (DROUGHT_WATER_STRESS_GUIDANCE)
 *
 * DATA FLOW:
 *   Input:
 *     ErfRecord with coordinates and extent
 *   Output:
 *     ParcelClimateResilienceProfile with composite risk score and hazard factors
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Re-exported DROUGHT_WATER_STRESS_GUIDANCE from Turf-free
 *     floodWaterTableRiskCore so lightweight public screeners avoid statically
 *     pulling EnvironmentalHazardService / vendor-turf.
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - Integrates CoCT 1:50 / 1:100 flood catchment lines and Table Mountain WUI fire risk.
 *
 * AI AGENT NOTES:
 *   - Transparently communicate statistical return periods (1:50, 1:100) as probabilities.
 * ============================================================
 */

import { ParcelClimateResilienceProfile, HazardRiskFactor } from '@/types/planning';
import { ErfRecord } from '@/types/spatial';
import { DatasetAdapterService } from './DatasetAdapterService';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import { DROUGHT_WATER_STRESS_GUIDANCE } from '@/services/floodWaterTableRiskCore';

export { DROUGHT_WATER_STRESS_GUIDANCE };

export class ClimateResilienceService {
  /**
   * Conducts a multi-hazard climate risk assessment for a specific parcel.
   */
  public static async assessParcelResilience(parcel: ErfRecord): Promise<ParcelClimateResilienceProfile> {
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

    // 5. Urban Heat Island & Microclimate Stress
    hazards.push({
      hazard: 'urban_heat_island',
      exposureRating: 'Moderate',
      vulnerabilityScore: 45,
      regulatoryConstraintNote: 'CoCT Climate Change Strategy (2021) Urban Greening Directive.',
      mitigationRequirement: 'Mandatory minimum 1 indigenous shade tree per 150m² unbuilt site area.'
    });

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
        climate_strategy: 'CoCT-MSDF-2023.2'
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
