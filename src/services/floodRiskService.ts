/**
 * ============================================================
 * FILE: src/services/floodRiskService.ts
 * PURPOSE:
 *   Hydrological and coastal flood risk evaluation engine for Cape Town parcels.
 *   Evaluates 1:50-year and 1:100-year recurrence intervals, stormwater catchment
 *   ponding, and coastal storm surge scenarios.
 *
 * RESPONSIBILITIES:
 *   - Evaluate flood risk across distinct scenarios (1:50 year, 1:100 year, storm surge).
 *   - Strictly separate authoritative published CoCT floodline intersections from
 *     heuristic elevation models and simulation scenarios.
 *   - Account for digital elevation (DEM/LiDAR), distance to watercourse, and low-lying
 *     Cape Flats catchment characteristics.
 *   - Provide statutory advisory disclaimer: not a registered professional hydrologist
 *     flood certificate or CoCT engineering clearance.
 *
 * ARCHITECTURE ROLE:
 *   Core environmental risk service consumed by PlanningPage (Climate Resilience Studio),
 *   ParcelDetailPage, and deal dossiers.
 * ============================================================
 */

import { isCapeFlatsLowLyingCatchment } from '@/services/riskService';

export interface FloodScenarioEvaluation {
  scenario:
    | '1:50 Year Floodline'
    | '1:100 Year Floodline'
    | 'Storm Surge & Sea Level Rise'
    | 'Stormwater Ponding';
  riskTier: 'HIGH' | 'MODERATE' | 'LOW' | 'NEGLIGIBLE';
  inundationProbabilityAnnual: number; // e.g. 0.02 for 1:50, 0.01 for 1:100
  estimatedWaterDepthMeters?: number;
  sourceDataset: string;
  isAuthoritativeCadastralIntersection: boolean;
  notes: string;
}

export interface ParcelFloodRiskReport {
  coordinates: [number, number]; // [lon, lat] EPSG:4326
  elevationMetersAmsl: number | null;
  distanceToWatercourseMeters: number | null;
  distanceToCoastMeters: number | null;
  isLowLyingCatchment: boolean;
  overallFloodRiskTier: 'CRITICAL' | 'HIGH' | 'MODERATE' | 'LOW';
  scenarios: FloodScenarioEvaluation[];
  evaluatedAt: string;
  disclaimer: string;
}

export const FLOOD_STATUTORY_DISCLAIMER =
  'STATUTORY ADVISORY: Flood risk assessments are heuristic estimates derived from regional elevation models and published catchment maps. They do NOT constitute an authoritative statutory Flood Certificate under the National Water Act (Act 36 of 1998) or City of Cape Town Catchment Stormwater By-law. Statutory planning applications require site-specific certification by an accredited Pr.Eng hydrologist.';

export class FloodRiskService {
  /**
   * Evaluates comprehensive flood risk for a parcel.
   */
  public static evaluateParcelFloodRisk(params: {
    coordinates: [number, number];
    suburbOrAddress?: string;
    elevationMetersAmsl?: number | null;
    distanceToCoastMeters?: number | null;
    distanceToWatercourseMeters?: number | null;
    hasAuthoritativeIntersection100yr?: boolean;
    hasAuthoritativeIntersection50yr?: boolean;
  }): ParcelFloodRiskReport {
    const {
      coordinates,
      suburbOrAddress = '',
      elevationMetersAmsl = null,
      distanceToCoastMeters = null,
      distanceToWatercourseMeters = null,
      hasAuthoritativeIntersection100yr = false,
      hasAuthoritativeIntersection50yr = false,
    } = params;

    const isLowLying = isCapeFlatsLowLyingCatchment(
      suburbOrAddress,
      elevationMetersAmsl,
      hasAuthoritativeIntersection100yr
    );

    // 1:50 Scenario
    let risk50: FloodScenarioEvaluation['riskTier'] = 'LOW';
    if (hasAuthoritativeIntersection50yr) {
      risk50 = 'HIGH';
    } else if (
      elevationMetersAmsl !== null &&
      elevationMetersAmsl < 3.0 &&
      distanceToWatercourseMeters !== null &&
      distanceToWatercourseMeters < 100
    ) {
      risk50 = 'MODERATE';
    }

    // 1:100 Scenario
    let risk100: FloodScenarioEvaluation['riskTier'] = 'LOW';
    if (hasAuthoritativeIntersection100yr) {
      risk100 = 'HIGH';
    } else if (isLowLying && (elevationMetersAmsl === null || elevationMetersAmsl < 5.0)) {
      risk100 = 'MODERATE';
    }

    // Coastal Storm Surge Scenario
    let riskSurge: FloodScenarioEvaluation['riskTier'] = 'NEGLIGIBLE';
    if (distanceToCoastMeters !== null && distanceToCoastMeters < 500) {
      if (elevationMetersAmsl !== null && elevationMetersAmsl < 4.5) {
        riskSurge = 'HIGH';
      } else if (elevationMetersAmsl !== null && elevationMetersAmsl < 8.0) {
        riskSurge = 'MODERATE';
      }
    }

    // Ponding Scenario
    let riskPonding: FloodScenarioEvaluation['riskTier'] = 'LOW';
    if (isLowLying) {
      riskPonding = 'HIGH';
    } else if (elevationMetersAmsl !== null && elevationMetersAmsl < 10.0) {
      riskPonding = 'MODERATE';
    }

    const scenarios: FloodScenarioEvaluation[] = [
      {
        scenario: '1:50 Year Floodline',
        riskTier: risk50,
        inundationProbabilityAnnual: 0.02,
        isAuthoritativeCadastralIntersection: hasAuthoritativeIntersection50yr,
        sourceDataset: hasAuthoritativeIntersection50yr
          ? 'CoCT Published Stormwater Catchment Layer (Cadastral)'
          : 'CoCT DEM Heuristic Buffer Model',
        notes: hasAuthoritativeIntersection50yr
          ? 'Authoritative 1:50 year floodline boundary intersects erf polygon.'
          : 'Outside mapped 1:50 year high-velocity floodline corridor.',
      },
      {
        scenario: '1:100 Year Floodline',
        riskTier: risk100,
        inundationProbabilityAnnual: 0.01,
        isAuthoritativeCadastralIntersection: hasAuthoritativeIntersection100yr,
        sourceDataset: hasAuthoritativeIntersection100yr
          ? 'CoCT Published 100-Year Flood Risk Atlas'
          : 'CapeWise Regional Hydrology Model (10m DEM)',
        notes: hasAuthoritativeIntersection100yr
          ? 'Authoritative 1:100 year inundation zone intersects erf.'
          : 'Outside published regional 1:100 year floodway.',
      },
      {
        scenario: 'Storm Surge & Sea Level Rise',
        riskTier: riskSurge,
        inundationProbabilityAnnual: 0.05,
        isAuthoritativeCadastralIntersection: false,
        sourceDataset:
          'Western Cape Coastal Setback Line Atlas & CoCT Coastal Management Programme',
        notes:
          distanceToCoastMeters !== null && distanceToCoastMeters < 500
            ? `Within 500m coastal buffer (${distanceToCoastMeters.toFixed(0)}m). Wave runup risk modeled at elevation ${elevationMetersAmsl ?? 'unknown'}m.`
            : 'Inland location outside high-energy coastal wave runup zone.',
      },
      {
        scenario: 'Stormwater Ponding',
        riskTier: riskPonding,
        inundationProbabilityAnnual: 0.2,
        isAuthoritativeCadastralIntersection: false,
        sourceDataset: 'Cape Flats Aquifer Shallow Water Table & Catchment Morphology',
        notes: isLowLying
          ? 'Identified within high water table and low-gradient ponding catchment (Cape Flats).'
          : 'Adequate natural surface drainage gradient detected.',
      },
    ];

    let overallRisk: ParcelFloodRiskReport['overallFloodRiskTier'] = 'LOW';
    if (
      hasAuthoritativeIntersection50yr ||
      (hasAuthoritativeIntersection100yr && riskSurge === 'HIGH')
    ) {
      overallRisk = 'CRITICAL';
    } else if (
      hasAuthoritativeIntersection100yr ||
      riskSurge === 'HIGH' ||
      (risk100 === 'MODERATE' && riskPonding === 'HIGH')
    ) {
      overallRisk = 'HIGH';
    } else if (risk100 === 'MODERATE' || riskSurge === 'MODERATE' || riskPonding === 'HIGH') {
      overallRisk = 'MODERATE';
    }

    return {
      coordinates,
      elevationMetersAmsl,
      distanceToCoastMeters,
      distanceToWatercourseMeters,
      isLowLyingCatchment: isLowLying,
      overallFloodRiskTier: overallRisk,
      scenarios,
      evaluatedAt: new Date().toISOString(),
      disclaimer: FLOOD_STATUTORY_DISCLAIMER,
    };
  }
}
