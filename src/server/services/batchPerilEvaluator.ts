/**
 * ============================================================
 * FILE: src/server/services/batchPerilEvaluator.ts
 * PURPOSE:
 *   Bounded-concurrency server-side batch multi-peril evaluator for
 *   bulk CSV portfolio screening. Evaluates flood hazard, coastal
 *   setback exposure, and NASA FIRMS wildfire proximity per matched
 *   parcel with strict fail-closed semantics.
 *
 * RESPONSIBILITIES:
 *   - Invoke flood and coastal scoring from src/services/riskService.ts
 *     (calculatePropertyRisk + evaluateFloodAndWaterTableRisk) when
 *     explicit source attributes are present.
 *   - Invoke NASA FIRMS wildfire proximity checks from
 *     src/services/environmental/wildfireRiskService.ts (queryWildfireRisk)
 *     with bounded concurrency and timeouts.
 *   - Fail closed as 'Unknown' or 'unavailable' with explicit reasons
 *     whenever flood status, coastal distance, or NASA FIRMS telemetry
 *     is missing, invalid, timed out, or fails upstream — never default
 *     missing data to low risk.
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject Null Island [0,0].
 *
 * ARCHITECTURE ROLE:
 *   Server-side domain service consumed by csvEnrichmentService.ts
 *   during bulk CSV portfolio enrichment. Dependencies are injectable
 *   for deterministic offline testing.
 *
 * KEY ELEMENTS:
 *   - BatchPerilInput, ParcelPerilExposure, BatchPerilEvaluatorDeps
 *   - evaluateParcelPerils(input, deps)
 *   - evaluateBatchPerils(inputs, deps)
 *
 * DEPENDENCIES:
 *   - ../../services/riskService.ts (calculatePropertyRisk, evaluateFloodAndWaterTableRisk)
 *   - ../../services/environmental/wildfireRiskService.ts (queryWildfireRisk)
 *   - ../../utils/coordinateGuards.ts (isValidLngLat)
 *
 * DATA FLOW:
 *   Input: Matched parcel coordinates + optional flood/coastal/elevation attributes
 *   Output: ParcelPerilExposure with per-peril tiers, explicit reasons, provenance, and safe-tier eligibility
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for batch CSV rates shock and peril bordereau.
 *
 * AI AGENT NOTES:
 *   - Never default missing flood, coastal, or wildfire telemetry to Low risk.
 *   - Unverified rows (any Unknown/unavailable peril) must set isSafeTierEligible = false.
 * ============================================================
 */

import {
  calculatePropertyRisk,
  evaluateFloodAndWaterTableRisk,
} from '../../services/riskService.ts';
import {
  queryWildfireRisk,
  type WildfireRiskDependencies,
} from '../../services/environmental/wildfireRiskService.ts';
import type { EnvironmentalRiskResult } from '../../types/environmentalRisk.ts';
import type { RiskBand } from '../../types/risk.ts';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '../../utils/coordinateGuards.ts';

export type PerilTier = RiskBand | 'Unknown';
export type WildfirePerilTier = 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME' | 'unavailable';

export interface ParcelPerilExposure {
  floodTier: PerilTier;
  floodScore: number | null;
  floodReason: string;
  coastalTier: PerilTier;
  coastalScore: number | null;
  coastalDistanceMeters: number | null;
  coastalReason: string;
  wildfireTier: WildfirePerilTier;
  wildfireScore: number | null;
  nearestFireDistanceMeters: number | null;
  activeFiresWithin10km: number | null;
  wildfireReason: string;
  overallPerilStatus: 'verified' | 'partial' | 'unverified';
  isSafeTierEligible: boolean;
  evaluatedAt: string;
}

export interface BatchPerilInput {
  parcelId: string;
  suburb?: string | null;
  address?: string | null;
  lng: number | null;
  lat: number | null;
  floodHazardArea?: boolean | null;
  distanceToCoastMeters?: number | null;
  elevationM?: number | null;
  zoningCompliance?: boolean | null;
  planningRestrictions?: string[];
}

export interface BatchPerilEvaluatorDeps {
  wildfireDeps?: WildfireRiskDependencies;
  queryWildfire?: (parcelId: string, coordinates: [number, number]) => Promise<EnvironmentalRiskResult>;
  maxConcurrency?: number;
  now?: () => Date;
}

export const DEFAULT_PERIL_CONCURRENCY = 8;
const DEFAULT_BATCH_WILDFIRE_TIMEOUT_MS = 2_500;

function mapWildfireResult(result: EnvironmentalRiskResult): {
  tier: WildfirePerilTier;
  score: number | null;
  nearestFireDistanceMeters: number | null;
  activeFiresWithin10km: number | null;
  reason: string;
} {
  if (result.dataAvailability === 'unavailable' || result.riskTier === 'UNAVAILABLE') {
    const reasonCode = result.unavailableReason ?? 'upstream_error';
    const reasonLabel =
      reasonCode === 'timeout'
        ? 'NASA FIRMS wildfire telemetry timed out'
        : reasonCode === 'invalid_response'
          ? 'NASA FIRMS wildfire response was invalid'
          : 'NASA FIRMS wildfire telemetry unavailable';
    return {
      tier: 'unavailable',
      score: null,
      nearestFireDistanceMeters: null,
      activeFiresWithin10km: null,
      reason: reasonLabel,
    };
  }

  return {
    tier: result.riskTier,
    score: result.wildfireRiskScore,
    nearestFireDistanceMeters: result.nearestFireDistanceMeters,
    activeFiresWithin10km: result.activeFiresWithin10km,
    reason:
      result.activeFiresWithin10km && result.activeFiresWithin10km > 0
        ? `${result.activeFiresWithin10km} active NASA FIRMS hotspot(s) within 10km`
        : 'Verified via NASA FIRMS (no active hotspots within 10km)',
  };
}

/**
 * Evaluates flood, coastal setback, and NASA FIRMS wildfire perils for a single parcel.
 * Strictly fails closed as 'Unknown' or 'unavailable' whenever upstream data is absent or fails.
 */
export async function evaluateParcelPerils(
  input: BatchPerilInput,
  deps: BatchPerilEvaluatorDeps = {},
): Promise<ParcelPerilExposure> {
  const evaluatedAt = (deps.now?.() ?? new Date()).toISOString();

  // ---- 1. Flood & Coastal Risk (delegated to riskService.ts when inputs exist; fail-closed otherwise) ----
  const hasExplicitFlood = typeof input.floodHazardArea === 'boolean';
  const hasExplicitCoastalDistance =
    typeof input.distanceToCoastMeters === 'number' &&
    Number.isFinite(input.distanceToCoastMeters) &&
    input.distanceToCoastMeters >= 0;

  let floodTier: PerilTier = 'Unknown';
  let floodScore: number | null = null;
  let floodReason = 'Flood hazard status unavailable on source record';

  let coastalTier: PerilTier = 'Unknown';
  let coastalScore: number | null = null;
  let coastalDistanceMeters: number | null = null;
  let coastalReason = 'Coastal setback distance unavailable';

  if (hasExplicitFlood || hasExplicitCoastalDistance) {
    const riskResult = calculatePropertyRisk(
      hasExplicitFlood ? Boolean(input.floodHazardArea) : false,
      hasExplicitCoastalDistance ? (input.distanceToCoastMeters as number) : null,
      input.zoningCompliance ?? null,
      input.planningRestrictions ?? [],
    );

    if (hasExplicitFlood) {
      const floodSub = riskResult.subScores.find((s) => s.category === 'Flood Risk');
      const waterTableEval = evaluateFloodAndWaterTableRisk(
        input.suburb ?? input.address ?? null,
        input.elevationM ?? null,
        input.floodHazardArea,
        input.lng != null && input.lat != null && isValidLngLat(input.lng, input.lat, NULL_ISLAND_EPSILON_1E4)
          ? [input.lng, input.lat]
          : null,
      );
      floodTier = waterTableEval.floodRiskTier;
      floodScore = floodSub?.score ?? null;
      floodReason = waterTableEval.statutoryWarning ?? floodSub?.factors[0] ?? 'Assessed against CoCT flood hazard attribute';
    }

    if (hasExplicitCoastalDistance) {
      const coastalSub = riskResult.subScores.find((s) => s.category === 'Hazard Exposure');
      coastalDistanceMeters = Math.round((input.distanceToCoastMeters as number) * 10) / 10;
      coastalTier = coastalSub?.label ?? 'Unknown';
      coastalScore = coastalSub?.score ?? null;
      coastalReason = coastalSub?.factors[0] ?? `Distance to coast: ${coastalDistanceMeters}m`;
    }
  }

  // ---- 2. NASA FIRMS Wildfire Proximity (fail-closed as 'unavailable' on missing coords or failure) ----
  let wildfireTier: WildfirePerilTier = 'unavailable';
  let wildfireScore: number | null = null;
  let nearestFireDistanceMeters: number | null = null;
  let activeFiresWithin10km: number | null = null;
  let wildfireReason = 'Valid EPSG:4326 parcel coordinates required for NASA FIRMS lookup';

  if (
    typeof input.lng === 'number' &&
    typeof input.lat === 'number' &&
    isValidLngLat(input.lng, input.lat, NULL_ISLAND_EPSILON_1E4)
  ) {
    const coords: [number, number] = [input.lng, input.lat];
    const parcelSg26 = input.parcelId.trim() || `parcel-${coords[0].toFixed(4)}-${coords[1].toFixed(4)}`;

    try {
      const wfResult = deps.queryWildfire
        ? await deps.queryWildfire(parcelSg26, coords)
        : await queryWildfireRisk(
            { parcelSg26, coordinates: coords },
            {
              timeoutMs: DEFAULT_BATCH_WILDFIRE_TIMEOUT_MS,
              ...deps.wildfireDeps,
            },
          );

      const mapped = mapWildfireResult(wfResult);
      wildfireTier = mapped.tier;
      wildfireScore = mapped.score;
      nearestFireDistanceMeters = mapped.nearestFireDistanceMeters;
      activeFiresWithin10km = mapped.activeFiresWithin10km;
      wildfireReason = mapped.reason;
    } catch {
      wildfireTier = 'unavailable';
      wildfireScore = null;
      nearestFireDistanceMeters = null;
      activeFiresWithin10km = null;
      wildfireReason = 'NASA FIRMS wildfire telemetry unavailable';
    }
  }

  // ---- 3. Aggregate verification status (exclude unverified rows from safe-tier totals) ----
  const verifiedCount =
    (floodTier !== 'Unknown' ? 1 : 0) +
    (coastalTier !== 'Unknown' ? 1 : 0) +
    (wildfireTier !== 'unavailable' ? 1 : 0);

  const overallPerilStatus: ParcelPerilExposure['overallPerilStatus'] =
    verifiedCount === 3 ? 'verified' : verifiedCount > 0 ? 'partial' : 'unverified';

  const isSafeTierEligible = overallPerilStatus === 'verified';

  return {
    floodTier,
    floodScore,
    floodReason,
    coastalTier,
    coastalScore,
    coastalDistanceMeters,
    coastalReason,
    wildfireTier,
    wildfireScore,
    nearestFireDistanceMeters,
    activeFiresWithin10km,
    wildfireReason,
    overallPerilStatus,
    isSafeTierEligible,
    evaluatedAt,
  };
}

/**
 * Evaluates perils across a batch of matched parcels with bounded concurrency,
 * preserving input order.
 */
export async function evaluateBatchPerils(
  inputs: BatchPerilInput[],
  deps: BatchPerilEvaluatorDeps = {},
): Promise<ParcelPerilExposure[]> {
  if (inputs.length === 0) return [];
  const maxConcurrency = Math.max(1, Math.min(16, deps.maxConcurrency ?? DEFAULT_PERIL_CONCURRENCY));
  const results: ParcelPerilExposure[] = new Array(inputs.length);
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < inputs.length) {
      const idx = cursor++;
      results[idx] = await evaluateParcelPerils(inputs[idx], deps);
    }
  };

  const workerCount = Math.min(maxConcurrency, inputs.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
