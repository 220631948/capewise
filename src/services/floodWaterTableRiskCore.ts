/**
 * ============================================================
 * FILE: src/services/floodWaterTableRiskCore.ts
 * PURPOSE:
 *   Pure, Turf-free, MapLibre-free flood and Cape Flats water-table risk
 *   evaluation core shared by both the full spatial riskService (which
 *   resolves coordinates via EnvironmentalHazardService) and public
 *   acquisition screeners (such as waterResilienceScreenerService) that
 *   must preserve public lazy chunk boundaries without importing @turf/*.
 *
 * RESPONSIBILITIES:
 *   - Export canonical CAPE_FLATS_LOW_LYING_SUBURBS and
 *     isCapeFlatsLowLyingCatchment() helper with bounded memoization.
 *   - Export FloodAndWaterTableRiskOptions and FloodAndWaterTableRiskResult.
 *   - Compute deterministic flood risk tier, seasonal shallow water-table
 *     depth, statutory warnings, and engineering recommendations from
 *     suburb/address, elevation, explicit flood flag, provincial scope,
 *     and an optional pre-computed EnvironmentalHazardResult.
 *   - Fail closed to 'Unverified' / 'UNKNOWN' when neither an explicit
 *     flood flag nor a spatial hazard assessment is supplied.
 *
 * ARCHITECTURE ROLE:
 *   Pure analytical utility consumed by src/services/riskService.ts and
 *   src/services/waterResilienceScreenerService.ts. Zero I/O, zero DOM APIs,
 *   zero @turf/* or MapLibre imports.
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
 *   Input:  suburbOrAddress, elevationM, floodHazardArea, options
 *           (including optional pre-computed hazardAssessment)
 *   Output: FloodAndWaterTableRiskResult
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted Turf-free flood/water-table core from
 *     src/services/riskService.ts so WaterResilienceScreenerPage stays
 *     decoupled from EnvironmentalHazardService / vendor-turf.
 *
 * AI AGENT NOTES:
 *   - Never import @turf/*, EnvironmentalHazardService, or maplibre-gl here;
 *     only type-only imports from ../types/environmentalHazard are permitted.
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
  'nyanga'
] as const;

// Pre-compiled static RegExp patterns for O(1) multi-keyword string matching.
// Eliminates repetitive .toLowerCase() string allocations and Array.some(s.includes()) iterations.
const CAPE_FLATS_LOW_LYING_REGEX = new RegExp(CAPE_FLATS_LOW_LYING_SUBURBS.join('|'), 'i');
const CAPE_TOWN_RETREAT_CAFDA_REGEX = /cape town|retreat|cafda/i;

const KEYSER_BASIN_REGEX = /retreat|cafda|lotus river|grassy park/i;
const AQUIFER_BASIN_REGEX = /philippi|pelican park|strandfontein/i;
const KUILS_CORRIDOR_REGEX = /delft|gugulethu|nyanga|mitchells plain/i;
const SALT_RIVER_BASIN_REGEX = /woodstock|salt river|maitland/i;

// Bounded Map lookup cache for O(1) memoized resolution during search autocomplete,
// high-frequency map feature mousemove hover frames, and detail drawer re-renders.
const CACHE_LIMIT = 500;
const isLowLyingCache = new Map<string, boolean>();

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
  // Fast-path early return for explicit flood hazard flag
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

/**
 * Pure, Turf-free core evaluator for flood hazard line intersection, Cape Flats
 * stormwater catchment vulnerability, seasonal shallow water table depth, and
 * provincial Western Cape catchment screening.
 */
export function evaluateFloodAndWaterTableRiskCore(
  suburbOrAddress?: string | null,
  elevationM?: number | null,
  floodHazardArea?: boolean | null,
  options?: FloodAndWaterTableRiskOptions
): FloodAndWaterTableRiskResult {
  const municipality = (options?.municipality ?? '').trim();
  const district = (options?.district ?? '').trim();
  const isNonCoctMunicipality =
    (municipality.length > 0 && !/city of cape town|cape town metro/i.test(municipality)) ||
    (district.length > 0 && !/city of cape town|cape town metro/i.test(district));
  const isProvincial = Boolean(options?.isProvincialFarm || isNonCoctMunicipality);
  const explicitFloodFlag = floodHazardArea === true;

  if (isProvincial) {
    const regionLabel = municipality || district || (suburbOrAddress ?? '').trim() || 'Western Cape';
    return {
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
  }

  const hazardAssessment = options?.hazardAssessment ?? null;
  const hazardVerdict: EnvironmentalHazardVerdict = explicitFloodFlag
    ? 'HAZARD_INTERSECTS'
    : (hazardAssessment?.verdict ?? 'UNKNOWN');
  const isFloodHazardArea =
    explicitFloodFlag || hazardAssessment?.verdict === 'HAZARD_INTERSECTS';
  const isBufferProximity =
    !isFloodHazardArea && hazardAssessment?.verdict === 'BUFFER_PROXIMITY';
  const isUnverified =
    !isFloodHazardArea && hazardVerdict === 'UNKNOWN';

  const isLowLying = isCapeFlatsLowLyingCatchment(suburbOrAddress, elevationM, isFloodHazardArea);

  // Suburb check for specific catchment branding using pre-compiled regex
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

  // Water table estimate
  let waterTableDepthEstimate: '< 1.5m (Shallow)' | '1.5m - 3.0m (Moderate)' | '> 3.0m (Deep)' = '> 3.0m (Deep)';
  let waterTableDepthM = 4.5;
  if (isFloodHazardArea || isLowLying) {
    waterTableDepthEstimate = '< 1.5m (Shallow)';
    waterTableDepthM = 1.2;
  } else if (typeof elevationM === 'number' && !isNaN(elevationM) && elevationM <= 25) {
    waterTableDepthEstimate = '1.5m - 3.0m (Moderate)';
    waterTableDepthM = 2.4;
  }

  // Flood risk tier (fail-closed to Unverified when coordinates are missing or verdict is UNKNOWN)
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

  // Warnings and alerts
  let statutoryWarning: string | null = null;
  if (isFloodHazardArea) {
    const primary = hazardAssessment?.primaryHazard;
    if (primary && (primary.category === 'COASTAL_SETBACK' || primary.category === 'HIGH_WATER_MARK')) {
      statutoryWarning = `Statutory Coastal Hazard Zone (${primary.watercourseOrReach}): ${hazardAssessment?.statutoryNotice ?? ''}`;
    } else {
      statutoryWarning = 'Statutory 1:50 / 1:100-Year Flood Plain: Parcel intersects designated municipal flood line corridors. Finished Floor Level (FFL) certification and engineering stormwater attenuation mandatory prior to building plan submission.';
    }
  } else if (isUnverified) {
    statutoryWarning = 'Environmental floodline screening is unverified because parcel coordinates or spatial hazard data are unavailable. Manual civil engineering floodline verification is required before development.';
  } else if (isBufferProximity) {
    statutoryWarning = hazardAssessment?.statutoryNotice ?? null;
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

  return {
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
}
