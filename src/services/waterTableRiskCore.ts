/**
 * ============================================================
 * FILE: src/services/waterTableRiskCore.ts
 * PURPOSE:
 *   Pure, Turf-free, MapLibre-free Cape Flats catchment, seasonal water-table
 *   depth, and provincial Western Cape screening evaluator. Separated from
 *   src/services/riskService.ts so public screener routes (such as
 *   /water-resilience) can evaluate catchment and water-table risk without
 *   statically pulling EnvironmentalHazardService or @turf/* into their
 *   lazy chunks.
 *
 * RESPONSIBILITIES:
 *   - Export canonical CAPE_FLATS_LOW_LYING_SUBURBS list and
 *     isCapeFlatsLowLyingCatchment() helper
 *   - Evaluate flood-risk tier, water-table depth estimate, statutory
 *     warnings, and engineering recommendations from catchment context and
 *     an optional pre-computed EnvironmentalHazardResult
 *   - Fail closed to 'Unverified' / 'UNKNOWN' whenever no pre-computed
 *     spatial hazard assessment or explicit flood flag is supplied
 *
 * ARCHITECTURE ROLE:
 *   Pure analytical utility consumed by src/services/riskService.ts (which
 *   supplies live EnvironmentalHazardService coordinate evaluation) and by
 *   Turf-free public screeners such as src/services/waterResilienceScreenerService.ts.
 *
 * KEY ELEMENTS:
 *   - CAPE_FLATS_LOW_LYING_SUBURBS
 *   - isCapeFlatsLowLyingCatchment()
 *   - FloodAndWaterTableRiskOptions / FloodAndWaterTableRiskResult
 *   - evaluateFloodAndWaterTableRiskCore()
 *
 * DEPENDENCIES:
 *   - ../types/environmentalHazard (type-only: EnvironmentalHazardResult,
 *     EnvironmentalHazardVerdict)
 *
 * DATA FLOW:
 *   Input:  suburbOrAddress, elevationM, floodHazardArea, coordinates,
 *           FloodAndWaterTableRiskOptions (including optional hazardAssessment)
 *   Output: FloodAndWaterTableRiskResult
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from src/services/riskService.ts to keep
 *     WaterResilienceScreenerPage free of static vendor-turf imports.
 *
 * AI AGENT NOTES:
 *   - Never import EnvironmentalHazardService, @turf/*, or maplibre-gl here.
 *   - Keep fail-closed semantics: absent hazardAssessment resolves to
 *     verdict 'UNKNOWN' and floodRiskTier 'Unverified' (never 'Low').
 * ============================================================
 */

import type {
  EnvironmentalHazardResult,
  EnvironmentalHazardVerdict,
} from '../types/environmentalHazard';

/**
 * Verified low-lying stormwater retention basin catchments across the Cape Flats
 * subject to seasonal shallow water tables and winter pooling.
 */
export const CAPE_FLATS_LOW_LYING_SUBURBS = [
  'cafda',
  'retreat',
  'lotus river',
  'grassy park',
  'wetton',
  'philippi',
  'lavender hill',
  'strandfontein',
  'pelican park',
  'mitchells plain',
  'delft',
  'gugulethu',
  'nyanga',
] as const;

const CAPE_FLATS_LOW_LYING_REGEX = new RegExp(CAPE_FLATS_LOW_LYING_SUBURBS.join('|'), 'i');
const CAPE_TOWN_RETREAT_CAFDA_REGEX = /cape town|retreat|cafda/i;

const KEYSER_BASIN_REGEX = /retreat|cafda|lotus river|grassy park/i;
const AQUIFER_BASIN_REGEX = /philippi|pelican park|strandfontein/i;
const KUILS_CORRIDOR_REGEX = /delft|gugulethu|nyanga|mitchells plain/i;
const SALT_RIVER_BASIN_REGEX = /woodstock|salt river|maitland/i;

const CACHE_LIMIT = 500;
const isLowLyingCache = new Map<string, boolean>();
const floodRiskEvalCache = new Map<string, FloodAndWaterTableRiskResult>();

/**
 * Unified evaluator for low-lying stormwater catchment hazard detection.
 * Evaluates flood hazard flag, recognized low-lying Cape Flats catchment names,
 * and elevation thresholds (<= 12m AMSL within the Cape Town basin).
 */
export function isCapeFlatsLowLyingCatchment(
  suburbOrAddress?: string | null,
  elevationM?: number | null,
  floodHazardArea?: boolean | null
): boolean {
  if (floodHazardArea === true) return true;

  const key = `${suburbOrAddress ?? ''}|${elevationM ?? ''}|${floodHazardArea ? 1 : 0}`;
  const cached = isLowLyingCache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  let result = false;
  const rawStr = suburbOrAddress || '';

  if (rawStr) {
    result = CAPE_FLATS_LOW_LYING_REGEX.test(rawStr);
  }

  if (!result) {
    const isLowElev = typeof elevationM === 'number' && !isNaN(elevationM) && elevationM <= 12;
    if (isLowElev && rawStr) {
      result = CAPE_TOWN_RETREAT_CAFDA_REGEX.test(rawStr);
    }
  }

  if (isLowLyingCache.size >= CACHE_LIMIT) {
    isLowLyingCache.clear();
  }
  isLowLyingCache.set(key, result);

  return result;
}

export interface FloodAndWaterTableRiskOptions {
  isProvincialFarm?: boolean;
  municipality?: string | null;
  district?: string | null;
  /** Optional pre-computed canonical verdict from EnvironmentalHazardService */
  hazardAssessment?: EnvironmentalHazardResult | null;
}

export interface FloodAndWaterTableRiskResult {
  isFloodHazardArea: boolean;
  isLowLyingCatchment: boolean;
  isProvincialScreening: boolean;
  catchmentJurisdiction: 'coct_metro' | 'western_cape_provincial';
  waterTableDepthEstimate: '< 1.5m (Shallow)' | '1.5m - 3.0m (Moderate)' | '> 3.0m (Deep)' | 'Unverified (Provincial)';
  waterTableDepthM: number | null;
  floodRiskTier: 'Critical' | 'High' | 'Moderate' | 'Low' | 'Unverified';
  hazardVerdict?: EnvironmentalHazardVerdict;
  catchmentName: string;
  hasStatutoryWarning: boolean;
  statutoryWarning: string | null;
  hasWaterTableAlert: boolean;
  waterTableAlert: string | null;
  recommendations: string[];
}

export function isProvincialScreeningRequest(options?: FloodAndWaterTableRiskOptions): boolean {
  const municipality = (options?.municipality ?? '').trim();
  const district = (options?.district ?? '').trim();
  const isNonCoctMunicipality =
    (municipality.length > 0 && !/city of cape town|cape town metro/i.test(municipality)) ||
    (district.length > 0 && !/city of cape town|cape town metro/i.test(district));
  return Boolean(options?.isProvincialFarm || isNonCoctMunicipality);
}

/**
 * Pure, Turf-free evaluator for flood hazard line intersection, Cape Flats
 * stormwater catchment vulnerability, seasonal shallow water table depth, and
 * provincial Western Cape catchment screening.
 *
 * When `options.hazardAssessment` is omitted, spatial floodline screening fails
 * closed to `hazardVerdict: 'UNKNOWN'` and `floodRiskTier: 'Unverified'`.
 */
export function evaluateFloodAndWaterTableRiskCore(
  suburbOrAddress?: string | null,
  elevationM?: number | null,
  floodHazardArea?: boolean | null,
  coordinates?: [number, number] | null,
  options?: FloodAndWaterTableRiskOptions
): FloodAndWaterTableRiskResult {
  const municipality = (options?.municipality ?? '').trim();
  const district = (options?.district ?? '').trim();
  const isProvincial = isProvincialScreeningRequest(options);
  const precomputedHazard = options?.hazardAssessment ?? null;

  const coordKey =
    Array.isArray(coordinates) && coordinates.length >= 2
      ? `${coordinates[0]},${coordinates[1]}`
      : 'none';
  const key = `${suburbOrAddress ?? ''}|${elevationM ?? ''}|${floodHazardArea ? 1 : 0}|${isProvincial ? 1 : 0}|${municipality}|${district}|${coordKey}`;

  if (!precomputedHazard) {
    const cached = floodRiskEvalCache.get(key);
    if (cached) {
      return {
        ...cached,
        recommendations: [...cached.recommendations],
      };
    }
  }

  const explicitFloodFlag = floodHazardArea === true;

  if (isProvincial) {
    const regionLabel = municipality || district || (suburbOrAddress ?? '').trim() || 'Western Cape';
    const result: FloodAndWaterTableRiskResult = {
      isFloodHazardArea: explicitFloodFlag,
      isLowLyingCatchment: false,
      isProvincialScreening: true,
      catchmentJurisdiction: 'western_cape_provincial',
      waterTableDepthEstimate: 'Unverified (Provincial)',
      waterTableDepthM: null,
      floodRiskTier: explicitFloodFlag ? 'Critical' : 'Unverified',
      hazardVerdict: explicitFloodFlag ? 'HAZARD_INTERSECTS' : 'UNKNOWN',
      catchmentName: `${regionLabel} Provincial Catchment (Screening Required)`,
      hasStatutoryWarning: true,
      statutoryWarning: explicitFloodFlag
        ? 'Parcel intersects a mapped flood hazard zone outside the City of Cape Town metro. Obtain a 1:100-year floodline determination and NWA Section 21(c)/(i) watercourse authorisation before development.'
        : 'Parcel lies outside the Cape Flats aquifer and City of Cape Town urban catchment model. Provincial floodplain, riparian buffer, and groundwater depth require site-specific DWS / Catchment Management Agency screening.',
      hasWaterTableAlert: false,
      waterTableAlert: null,
      recommendations: [
        'Confirm 1:50 and 1:100-year floodlines with the local municipality and Catchment Management Agency (Breede-Olifants or Berg-Olifants CMA).',
        'Verify groundwater depth, borehole yield, and aquifer sustainability with a registered hydrogeologist and DWS WARMS records.',
        'Confirm National Water Act 36 of 1998 Section 21(c) and Section 21(i) authorisation before constructing dams, weirs, crossings, or structures near watercourses.',
      ],
    };

    if (!precomputedHazard) {
      if (floodRiskEvalCache.size >= CACHE_LIMIT) {
        floodRiskEvalCache.clear();
      }
      floodRiskEvalCache.set(key, result);
    }
    return result;
  }

  const assessedVerdict: EnvironmentalHazardVerdict = precomputedHazard?.verdict ?? 'UNKNOWN';
  const hazardVerdict: EnvironmentalHazardVerdict = explicitFloodFlag
    ? 'HAZARD_INTERSECTS'
    : assessedVerdict;
  const isFloodHazardArea =
    explicitFloodFlag || assessedVerdict === 'HAZARD_INTERSECTS';
  const isBufferProximity =
    !isFloodHazardArea && assessedVerdict === 'BUFFER_PROXIMITY';
  const isUnverified =
    !isFloodHazardArea && assessedVerdict === 'UNKNOWN';

  const isLowLying = isCapeFlatsLowLyingCatchment(suburbOrAddress, elevationM, isFloodHazardArea);

  const s = suburbOrAddress || '';
  let catchmentName = 'General Cape Town Catchment';
  if (KEYSER_BASIN_REGEX.test(s)) {
    catchmentName = 'Keysers River & Sand River Stormwater Basin';
  } else if (AQUIFER_BASIN_REGEX.test(s)) {
    catchmentName = 'Cape Flats Aquifer & Lotus River Basin';
  } else if (KUILS_CORRIDOR_REGEX.test(s)) {
    catchmentName = 'Kuils River & Mitchells Plain Stormwater Corridor';
  } else if (SALT_RIVER_BASIN_REGEX.test(s)) {
    catchmentName = 'Salt River & Table Bay Low-Lying Basin';
  } else if (isLowLying) {
    catchmentName = 'Cape Flats Stormwater Detention Basin';
  }

  let waterTableDepthEstimate: '< 1.5m (Shallow)' | '1.5m - 3.0m (Moderate)' | '> 3.0m (Deep)' = '> 3.0m (Deep)';
  let waterTableDepthM = 4.5;
  if (isFloodHazardArea || isLowLying) {
    waterTableDepthEstimate = '< 1.5m (Shallow)';
    waterTableDepthM = 1.2;
  } else if (typeof elevationM === 'number' && !isNaN(elevationM) && elevationM <= 25) {
    waterTableDepthEstimate = '1.5m - 3.0m (Moderate)';
    waterTableDepthM = 2.4;
  }

  let floodRiskTier: 'Critical' | 'High' | 'Moderate' | 'Low' | 'Unverified' = 'Low';
  if (isFloodHazardArea) {
    floodRiskTier = 'Critical';
  } else if (isUnverified) {
    floodRiskTier = 'Unverified';
  } else if (isLowLying && typeof elevationM === 'number' && !isNaN(elevationM) && elevationM <= 8) {
    floodRiskTier = 'High';
  } else if (isBufferProximity || isLowLying) {
    floodRiskTier = 'Moderate';
  }

  let statutoryWarning: string | null = null;
  if (isFloodHazardArea) {
    const primary = precomputedHazard?.primaryHazard;
    if (primary && (primary.category === 'COASTAL_SETBACK' || primary.category === 'HIGH_WATER_MARK')) {
      statutoryWarning = `Statutory Coastal Hazard Zone (${primary.watercourseOrReach}): ${precomputedHazard?.statutoryNotice ?? ''}`;
    } else {
      statutoryWarning = 'Statutory 1:50 / 1:100-Year Flood Plain: Parcel intersects designated municipal flood line corridors. Finished Floor Level (FFL) certification and engineering stormwater attenuation mandatory prior to building plan submission.';
    }
  } else if (isUnverified) {
    statutoryWarning = 'Environmental floodline screening is unverified because parcel coordinates or spatial hazard data are unavailable. Manual civil engineering floodline verification is required before development.';
  } else if (isBufferProximity) {
    statutoryWarning = precomputedHazard?.statutoryNotice ?? null;
  } else if (isLowLying) {
    statutoryWarning = 'Low-Lying Stormwater Detention Basin: Property sits within a vulnerable Cape Flats catchment with seasonal stormwater pooling risk under City of Cape Town Stormwater By-Law.';
  }

  let waterTableAlert: string | null = null;
  if (isLowLying || isFloodHazardArea) {
    waterTableAlert = 'Shallow Groundwater Alert: Seasonal water table estimated < 1.5m below ground level. Requires subsurface damp-proofing, tanking membranes, and stormwater detention servitudes.';
  }

  const recommendations: string[] = [];
  if (isFloodHazardArea || isLowLying) {
    recommendations.push('Establish minimum Finished Floor Level (FFL) at least 150mm above highest adjacent finished road curb or 1:50-year flood level.');
    recommendations.push('Conduct site geotechnical groundwater percolation testing and seasonal water-table logging prior to substructure design.');
    recommendations.push('Submit a comprehensive Stormwater Management Plan (SWMP) compliant with CoCT Catchment, Stormwater and River Management guidelines.');
  } else if (isUnverified) {
    recommendations.push('Confirm valid parcel coordinates and obtain a registered civil engineering floodline verification against promulgated CoCT 1:50 and 1:100-year datasets.');
    recommendations.push('Verify local stormwater attenuation and minimum Finished Floor Level (FFL) requirements prior to building plan submission.');
  } else if (isBufferProximity) {
    recommendations.push('Apply heightened stormwater attenuation controls and confirm minimum floor level freeboard under CoCT Stormwater Policy 21142.');
    recommendations.push('Confirm parcel boundary offset from the adjacent promulgated hazard zone via registered land survey.');
  } else {
    recommendations.push('Standard municipal stormwater connection applicable; no mapped 1:50/1:100-year floodline intersection detected in current CoCT dataset (site-specific civil verification still advised).');
  }

  const result: FloodAndWaterTableRiskResult = {
    isFloodHazardArea,
    isLowLyingCatchment: isLowLying,
    isProvincialScreening: false,
    catchmentJurisdiction: 'coct_metro',
    waterTableDepthEstimate,
    waterTableDepthM,
    floodRiskTier,
    hazardVerdict,
    catchmentName,
    hasStatutoryWarning: Boolean(statutoryWarning),
    statutoryWarning,
    hasWaterTableAlert: Boolean(waterTableAlert),
    waterTableAlert,
    recommendations,
  };

  if (!precomputedHazard) {
    if (floodRiskEvalCache.size >= CACHE_LIMIT) {
      floodRiskEvalCache.clear();
    }
    floodRiskEvalCache.set(key, result);
  }

  return result;
}
