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
import { DatasetAdapterService } from './DatasetAdapterService';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import type { WcgBoundaryProximityResult } from '@/services/spatial/wcgSpatialBoundaryClient';
import { evaluateNvffaFirebreakObligations } from '@/services/environmental/nvffaFirebreakEvaluator';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';

export interface ClimateResilienceAssessmentOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => Date;
  coastalBoundaryEvaluator?: (coords: [number, number]) => Promise<WcgBoundaryProximityResult>;
  wuiBoundaryEvaluator?: (coords: [number, number]) => Promise<WcgBoundaryProximityResult>;
  /**
   * When true, skips live WCG spatial boundary HTTP queries and fails closed
   * to UNKNOWN_COVERAGE (used for unauthenticated guest sessions so passive
   * tab switches never fire live boundary fetches).
   */
  skipLiveBoundaryQueries?: boolean;
}

const NEM_ICMA_CITATION =
  'National Environmental Management: Integrated Coastal Management Act (Act 24 of 2008), Section 15';

function makeInvalidCoordinateBoundary(
  layer: 'coastal_management_line' | 'biodiversity_network',
  queriedAt: string,
  unavailableReason = 'invalid_coordinates',
): WcgBoundaryProximityResult {
  return {
    layer,
    status: 'unavailable',
    coverageStatus: 'UNKNOWN_COVERAGE',
    distanceMeters: null,
    intersects: false,
    nearestFeatureName: null,
    featureCount: 0,
    searchRadiusMeters: layer === 'coastal_management_line' ? 5_000 : 3_000,
    queriedAt,
    endpoint:
      unavailableReason === 'invalid_coordinates'
        ? 'none://invalid-coordinates'
        : 'none://deferred-live-query',
    source: 'Western Cape Government Spatial Data Warehouse',
    unavailableReason,
  };
}

import { DROUGHT_WATER_STRESS_GUIDANCE } from '@/services/waterTableRiskCore';
export { DROUGHT_WATER_STRESS_GUIDANCE };

export class ClimateResilienceService {
  /**
   * Conducts a multi-hazard climate risk assessment for a specific parcel.
   */
  public static async assessParcelResilience(
    parcel: ErfRecord,
    options: ClimateResilienceAssessmentOptions = {},
  ): Promise<ParcelClimateResilienceProfile> {
    const now = options.now?.() ?? new Date();
    const evaluatedAt = now.toISOString();
    const rawCenter = parcel.center as { lng?: number; lat?: number } | [number, number] | undefined;
    const rawLng = Array.isArray(rawCenter) ? rawCenter[0] : rawCenter?.lng;
    const rawLat = Array.isArray(rawCenter) ? rawCenter[1] : rawCenter?.lat;

    let coords: [number, number] | null = null;
    if (typeof rawLng === 'number' && typeof rawLat === 'number') {
      DatasetAdapterService.validateCoordinates([rawLng, rawLat]);
      if (!isValidLngLat(rawLng, rawLat, NULL_ISLAND_EPSILON_1E4)) {
        throw new Error('Coordinates must be valid EPSG:4326 [longitude, latitude] values.');
      }
      coords = [rawLng, rawLat];
    }

    const erfNumber = String(parcel.erfNumber || parcel.id);
    const suburb = parcel.suburb || parcel.allotmentArea || 'Cape Town Metro';

    const queryTimeoutMs = options.timeoutMs ?? 2_500;
    const shouldSkipLive = Boolean(options.skipLiveBoundaryQueries);
    const wcgClientPromise =
      coords && !shouldSkipLive && (!options.coastalBoundaryEvaluator || !options.wuiBoundaryEvaluator)
        ? import('@/services/spatial/wcgSpatialBoundaryClient')
        : null;

    const coastalQuery = coords
      ? options.coastalBoundaryEvaluator
        ? options.coastalBoundaryEvaluator(coords)
        : shouldSkipLive
          ? Promise.resolve(
              makeInvalidCoordinateBoundary('coastal_management_line', evaluatedAt, 'guest_session_deferred'),
            )
          : wcgClientPromise!.then(({ queryWcgCoastalManagementLine }) =>
              queryWcgCoastalManagementLine(coords, {
                fetchImpl: options.fetchImpl,
                timeoutMs: queryTimeoutMs,
                nowMs: now.getTime(),
              }),
            )
      : Promise.resolve(makeInvalidCoordinateBoundary('coastal_management_line', evaluatedAt));

    const wuiQuery = coords
      ? options.wuiBoundaryEvaluator
        ? options.wuiBoundaryEvaluator(coords)
        : shouldSkipLive
          ? Promise.resolve(
              makeInvalidCoordinateBoundary('biodiversity_network', evaluatedAt, 'guest_session_deferred'),
            )
          : wcgClientPromise!.then(({ queryWcgBiodiversityNetwork }) =>
              queryWcgBiodiversityNetwork(coords, {
                fetchImpl: options.fetchImpl,
                timeoutMs: queryTimeoutMs,
                nowMs: now.getTime(),
              }),
            )
      : Promise.resolve(makeInvalidCoordinateBoundary('biodiversity_network', evaluatedAt));

    // Concurrently evaluate statutory riverine/coastal polygons and live WCG spatial boundaries
    const [hazardAssessment, coastalLine, wuiBoundary] = await Promise.all([
      EnvironmentalHazardService.evaluateCoordinateAsync(coords),
      coastalQuery,
      wuiQuery,
    ]);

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
        coverageStatus: 'AVAILABLE',
        unavailableReason: null,
        statutoryCitation: `${primaryRiverine.citation.statute} (${primaryRiverine.citation.section})`,
        provenanceSource: hazardAssessment.datasetProvenance?.source ?? 'CoCT Environmental Hazards',
        provenanceTimestamp: hazardAssessment.evaluatedAt,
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
        coverageStatus: 'AVAILABLE',
        unavailableReason: null,
        statutoryCitation: `${primaryRiverine.citation.statute} (${primaryRiverine.citation.section})`,
        provenanceSource: hazardAssessment.datasetProvenance?.source ?? 'CoCT Environmental Hazards',
        provenanceTimestamp: hazardAssessment.evaluatedAt,
      });
    } else if (hazardAssessment.verdict === 'UNKNOWN') {
      hazards.push({
        hazard: 'riverine_flood',
        exposureRating: 'Moderate',
        vulnerabilityScore: 60,
        returnPeriodYears: 100,
        regulatoryConstraintNote:
          'UNKNOWN_COVERAGE: Statutory riverine floodline screening unverified (missing coordinates or spatial database unavailable). Manual civil engineering verification required.',
        mitigationRequirement:
          'Verify parcel coordinates and obtain a registered civil engineering floodline determination before development.',
        coverageStatus: 'UNKNOWN_COVERAGE',
        unavailableReason: hazardAssessment.datasetProvenance?.fallbackReason ?? 'spatial_database_unavailable',
        statutoryCitation: 'National Water Act (Act 36 of 1998), Section 144',
        provenanceSource: hazardAssessment.datasetProvenance?.source ?? 'CoCT Environmental Hazards',
        provenanceTimestamp: hazardAssessment.evaluatedAt,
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
        coverageStatus: 'AVAILABLE',
        unavailableReason: null,
        statutoryCitation: 'National Water Act (Act 36 of 1998), Section 144',
        provenanceSource: hazardAssessment.datasetProvenance?.source ?? 'CoCT Environmental Hazards',
        provenanceTimestamp: hazardAssessment.evaluatedAt,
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
      coverageStatus: hazardAssessment.verdict === 'UNKNOWN' ? 'UNKNOWN_COVERAGE' : 'AVAILABLE',
      unavailableReason: hazardAssessment.verdict === 'UNKNOWN' ? 'floodline_unverified' : null,
      statutoryCitation: 'CoCT Management of Urban Stormwater Impacts Policy (Policy 21142)',
      provenanceSource: hazardAssessment.datasetProvenance?.source ?? 'CoCT Environmental Hazards',
      provenanceTimestamp: hazardAssessment.evaluatedAt,
    });

    // 3. Coastal Storm Surge & Setback Exposure (live WCG Coastal Management Line + EnvironmentalHazardService)
    if (hazardAssessment.verdict === 'HAZARD_INTERSECTS' && primaryCoastal) {
      const isAcute25Yr = primaryCoastal.hazardType === 'coastal_setback_25yr';
      const liveDistNote =
        coastalLine.status === 'available' && coastalLine.distanceMeters !== null
          ? ` Live WCG Coastal Management Line distance: ${coastalLine.distanceMeters}m.`
          : '';
      hazards.push({
        hazard: 'coastal_storm_surge',
        exposureRating: isAcute25Yr ? 'Critical' : 'Severe',
        vulnerabilityScore: isAcute25Yr ? 95 : 85,
        bufferDistanceM: coastalLine.status === 'available' && coastalLine.distanceMeters !== null ? coastalLine.distanceMeters : 0,
        returnPeriodYears: primaryCoastal.recurrenceIntervalYears ?? 100,
        regulatoryConstraintNote: `${primaryCoastal.watercourseOrReach}: ${primaryCoastal.citation.statute} (${primaryCoastal.citation.section}).${liveDistNote}`,
        mitigationRequirement: isAcute25Yr
          ? 'Permanent building footprint expansion seaward of the 25-year coastal risk line is prohibited under CoCT Coastal Management By-Law 2020 and NEM:ICMA Section 15.'
          : 'Coastal protection engineering assessment and NEM:ICMA Section 15 / NEMA environmental authorization required prior to development.',
        coverageStatus: 'AVAILABLE',
        unavailableReason: null,
        statutoryCitation: `${primaryCoastal.citation.statute} (${primaryCoastal.citation.section}); ${NEM_ICMA_CITATION}`,
        provenanceSource:
          coastalLine.status === 'available'
            ? `${coastalLine.source} + CoCT Environmental Hazards`
            : hazardAssessment.datasetProvenance?.source ?? 'CoCT Environmental Hazards',
        provenanceTimestamp: coastalLine.status === 'available' ? coastalLine.queriedAt : hazardAssessment.evaluatedAt,
      });
    } else if (coastalLine.status === 'available' && coastalLine.distanceMeters !== null) {
      const distM = coastalLine.distanceMeters;
      const isSeawardOrIntersect = coastalLine.intersects || distM === 0;
      const isWithin100m = distM <= 100;
      const isWithin500m = distM <= 500;
      const exposureRating: HazardRiskFactor['exposureRating'] = isSeawardOrIntersect
        ? 'Critical'
        : isWithin100m
          ? 'Severe'
          : isWithin500m
            ? 'Moderate'
            : 'Low';
      const vulnerabilityScore = isSeawardOrIntersect ? 95 : isWithin100m ? 80 : isWithin500m ? 50 : 20;
      hazards.push({
        hazard: 'coastal_storm_surge',
        exposureRating,
        vulnerabilityScore,
        bufferDistanceM: distM,
        returnPeriodYears: isSeawardOrIntersect ? 25 : 100,
        regulatoryConstraintNote: isSeawardOrIntersect
          ? `Intersects WCG Coastal Management Line (${coastalLine.nearestFeatureName ?? 'CoCT Coastal Management Line'}): ${NEM_ICMA_CITATION} seaward setback controls apply.`
          : isWithin100m
            ? `Within ${distM}m of WCG Coastal Management Line (${coastalLine.nearestFeatureName ?? 'CoCT Coastal Management Line'}): ${NEM_ICMA_CITATION} 100m Coastal Protection Zone controls apply.`
            : `Measured ${distM}m from WCG Coastal Management Line (${coastalLine.nearestFeatureName ?? 'CoCT Coastal Management Line'}). Advisory screening under ${NEM_ICMA_CITATION}; site-specific coastal engineering verification still applies.`,
        mitigationRequirement: isSeawardOrIntersect || isWithin100m
          ? 'Obtain coastal engineering wave run-up assessment and NEM:ICMA Section 15 / CoCT Coastal Management By-Law 2020 setback confirmation before construction.'
          : 'Confirm localized storm-surge drainage and marine corrosion specifications if near tidal reaches.',
        coverageStatus: 'AVAILABLE',
        unavailableReason: null,
        statutoryCitation: NEM_ICMA_CITATION,
        provenanceSource: coastalLine.source,
        provenanceTimestamp: coastalLine.queriedAt,
      });
    } else if (hazardAssessment.verdict === 'BUFFER_PROXIMITY' && primaryCoastal) {
      hazards.push({
        hazard: 'coastal_storm_surge',
        exposureRating: 'Severe',
        vulnerabilityScore: 75,
        bufferDistanceM: primaryCoastal.distanceMeters,
        returnPeriodYears: primaryCoastal.recurrenceIntervalYears ?? 100,
        regulatoryConstraintNote: `Within ${primaryCoastal.distanceMeters}m metric buffer of ${primaryCoastal.watercourseOrReach} (${primaryCoastal.citation.statute}). Live WCG Coastal Management Line unavailable (${coastalLine.unavailableReason ?? 'upstream_error'}).`,
        mitigationRequirement:
          'Verify coastal setback line alignment, wave run-up freeboard, and marine corrosion structural specifications under NEM:ICMA Section 15.',
        coverageStatus: 'AVAILABLE',
        unavailableReason: coastalLine.unavailableReason,
        statutoryCitation: `${primaryCoastal.citation.statute}; ${NEM_ICMA_CITATION}`,
        provenanceSource: hazardAssessment.datasetProvenance?.source ?? 'CoCT Environmental Hazards',
        provenanceTimestamp: hazardAssessment.evaluatedAt,
      });
    } else {
      // Fail-closed UNKNOWN_COVERAGE when live WCG Coastal Management Line geometry is unavailable
      const reason = coastalLine.unavailableReason ?? 'coastal_geometry_unavailable';
      hazards.push({
        hazard: 'coastal_storm_surge',
        exposureRating: 'Moderate',
        vulnerabilityScore: 55,
        returnPeriodYears: 100,
        regulatoryConstraintNote: `UNKNOWN_COVERAGE: Live WCG Coastal Management Line geometry unavailable (${reason}). Under ${NEM_ICMA_CITATION}, unmapped areas cannot be treated as coastal-safe; manual coastal setback verification is required.`,
        mitigationRequirement:
          'Verify parcel position relative to promulgated CoCT Coastal Risk Lines, WCG Coastal Management Line, and High-Water Mark before design or underwriting.',
        coverageStatus: 'UNKNOWN_COVERAGE',
        unavailableReason: reason,
        statutoryCitation: NEM_ICMA_CITATION,
        provenanceSource: coastalLine.source,
        provenanceTimestamp: coastalLine.queriedAt,
      });
    }

    // 4. Wildfire & Wildland-Urban Interface (WUI) via live WCG Biodiversity Network + NVFFA Act 101 of 1998
    const nvffa = evaluateNvffaFirebreakObligations({
      wuiDistanceMeters: wuiBoundary.distanceMeters,
      wuiBoundaryStatus: wuiBoundary.status,
    });

    if (wuiBoundary.status === 'available' && wuiBoundary.distanceMeters !== null) {
      const wuiDistM = wuiBoundary.distanceMeters;
      const exposureRating: HazardRiskFactor['exposureRating'] =
        wuiDistM <= 100 ? 'Critical' : wuiDistM <= 300 ? 'Severe' : wuiDistM <= 750 ? 'Moderate' : 'Low';
      const vulnerabilityScore =
        wuiDistM <= 100 ? 90 : wuiDistM <= 300 ? 75 : wuiDistM <= 750 ? 50 : 25;
      hazards.push({
        hazard: 'wildland_fire_wui',
        exposureRating,
        vulnerabilityScore,
        bufferDistanceM: wuiDistM,
        regulatoryConstraintNote: `Measured ${wuiDistM}m from WCG Biodiversity Network conservation interface (${wuiBoundary.nearestFeatureName ?? 'Conservation Boundary'}). ${nvffa.statutoryCitation} (${nvffa.status}).`,
        mitigationRequirement: nvffa.obligations[0] ?? 'Confirm statutory firebreak obligations and FPA membership under Act 101 of 1998.',
        coverageStatus: 'AVAILABLE',
        unavailableReason: null,
        statutoryCitation: nvffa.statutoryCitation,
        provenanceSource: wuiBoundary.source,
        provenanceTimestamp: wuiBoundary.queriedAt,
      });
    } else {
      const reason = wuiBoundary.unavailableReason ?? 'wui_geometry_unavailable';
      hazards.push({
        hazard: 'wildland_fire_wui',
        exposureRating: 'Moderate',
        vulnerabilityScore: 55,
        regulatoryConstraintNote: `UNKNOWN_COVERAGE: Live WCG Biodiversity Network conservation interface unavailable (${reason}). Cannot confirm WUI distance; verify ${nvffa.statutoryCitation} firebreak obligations manually.`,
        mitigationRequirement:
          'Verify WUI boundary adjacency against Cape Peninsula or Winelands Fire Protection Association maps and confirm Section 12 firebreak duties.',
        coverageStatus: 'UNKNOWN_COVERAGE',
        unavailableReason: reason,
        statutoryCitation: nvffa.statutoryCitation,
        provenanceSource: wuiBoundary.source,
        provenanceTimestamp: wuiBoundary.queriedAt,
      });
    }

    // 5. Urban Heat Island & Microclimate Stress
    hazards.push({
      hazard: 'urban_heat_island',
      exposureRating: 'Moderate',
      vulnerabilityScore: 45,
      regulatoryConstraintNote: 'CoCT Climate Change Strategy (2021) Urban Greening Directive.',
      mitigationRequirement: 'Mandatory minimum 1 indigenous shade tree per 150m² unbuilt site area.',
      coverageStatus: 'AVAILABLE',
      unavailableReason: null,
      statutoryCitation: 'CoCT Climate Change Strategy (2021)',
      provenanceSource: 'CoCT-MSDF-2023.2',
      provenanceTimestamp: evaluatedAt,
    });

    // 6. Drought & Bulk Water Stress
    hazards.push({
      ...DROUGHT_WATER_STRESS_GUIDANCE,
      coverageStatus: 'AVAILABLE',
      unavailableReason: null,
      statutoryCitation: 'CoCT Water Strategy (2019)',
      provenanceSource: 'CoCT-WaterStrategy-2019',
      provenanceTimestamp: evaluatedAt,
    });

    // Compute Composite Score (0-100, where 100 is critical risk).
    // Severe or Critical statutory flood, coastal, or live WUI intersections escalate
    // the composite score via peak-weighted blending so High Risk (55+) and Critical
    // Exposure (75+) trigger accurately rather than being diluted by non-peak hazards.
    const avgScore = Math.round(hazards.reduce((acc, h) => acc + h.vulnerabilityScore, 0) / hazards.length);
    const maxHazardScore = Math.max(...hazards.map((h) => h.vulnerabilityScore));
    const hasCriticalPeakHazard = hazards.some(
      (h) =>
        (h.hazard === 'riverine_flood' ||
          h.hazard === 'coastal_storm_surge' ||
          h.hazard === 'wildland_fire_wui') &&
        h.coverageStatus !== 'UNKNOWN_COVERAGE' &&
        h.exposureRating === 'Critical'
    );
    const hasSeverePeakHazard = hazards.some(
      (h) =>
        (h.hazard === 'riverine_flood' ||
          h.hazard === 'coastal_storm_surge' ||
          h.hazard === 'wildland_fire_wui') &&
        h.coverageStatus !== 'UNKNOWN_COVERAGE' &&
        h.exposureRating === 'Severe'
    );

    let compositeScore = avgScore;
    if (hasCriticalPeakHazard) {
      compositeScore = Math.min(100, Math.max(avgScore, Math.round(avgScore * 0.35 + maxHazardScore * 0.65), 75));
    } else if (hasSeverePeakHazard) {
      compositeScore = Math.min(100, Math.max(avgScore, Math.round(avgScore * 0.45 + maxHazardScore * 0.55), 58));
    }

    let resilienceRating: 'Resilient' | 'Moderate Risk' | 'High Risk' | 'Critical Exposure' = 'Resilient';
    if (compositeScore >= 75) resilienceRating = 'Critical Exposure';
    else if (compositeScore >= 55) resilienceRating = 'High Risk';
    else if (compositeScore >= 35) resilienceRating = 'Moderate Risk';

    const emergencyEvacuationRouteAccess =
      compositeScore >= 75 ? 'Vulnerable' : compositeScore >= 55 ? 'Constrained' : 'Optimal';

    const hasUnknownCoverage = hazards.some((h) => h.coverageStatus === 'UNKNOWN_COVERAGE');

    return {
      id: `clim-${now.getTime()}`,
      parcelId: String(parcel.id || parcel.erfNumber),
      erfNumber,
      suburb,
      coordinates: coords ?? [0, 0],
      compositeClimateRiskScore: compositeScore,
      resilienceRating,
      hazards,
      emergencyEvacuationRouteAccess,
      evaluatedAt,
      hasUnknownCoverage,
      coastalManagementLine: {
        status: coastalLine.status,
        coverageStatus: coastalLine.coverageStatus,
        distanceMeters: coastalLine.distanceMeters,
        intersects: coastalLine.intersects,
        nearestFeatureName: coastalLine.nearestFeatureName,
        queriedAt: coastalLine.queriedAt,
        source: coastalLine.source,
        unavailableReason: coastalLine.unavailableReason,
      },
      wuiBoundary: {
        status: wuiBoundary.status,
        coverageStatus: wuiBoundary.coverageStatus,
        distanceMeters: wuiBoundary.distanceMeters,
        intersects: wuiBoundary.intersects,
        nearestFeatureName: wuiBoundary.nearestFeatureName,
        queriedAt: wuiBoundary.queriedAt,
        source: wuiBoundary.source,
        unavailableReason: wuiBoundary.unavailableReason,
      },
      nvffaObligations: {
        status: nvffa.status,
        firebreakPreparationRequired: nvffa.firebreakPreparationRequired,
        fpaMembershipAdvisory: nvffa.fpaMembershipAdvisory,
        defensibleSpaceRequiredMeters: nvffa.defensibleSpaceRequiredMeters,
        statutoryCitation: nvffa.statutoryCitation,
        obligations: nvffa.obligations,
        advisoryNotice: nvffa.advisoryNotice,
      },
      sourceDatasetVersions: {
        flood_risk: 'CoCT-Catchment-2024.1',
        environmental_hazards:
          hazardAssessment.datasetProvenance?.datasetVersion ?? 'CoCT-EnvironmentalHazards-Seed-2024.1',
        coastal_management_line:
          coastalLine.status === 'available'
            ? 'WCG-SpatialDataWarehouse-CoCT_Management_Boundaries-0'
            : 'WCG-CoastalManagementLine-UNAVAILABLE',
        fire_index:
          wuiBoundary.status === 'available'
            ? 'WCG-SpatialDataWarehouse-Conservation-8'
            : 'WCG-BiodiversityNetwork-UNAVAILABLE',
        climate_strategy: 'CoCT-MSDF-2023.2',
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
