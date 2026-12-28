/**
 * ============================================================
 * FILE: src/data/wardDemographics.ts
 * PURPOSE:
 *   Full 116-ward City of Cape Town electoral ward demographics and
 *   EPSG:4326 point-in-polygon spatial lookup derived from Statistics
 *   South Africa (StatsSA) Census 2022. Distinguishes verified ward
 *   resolutions ('stats-sa-census-ward') from metropolitan benchmark
 *   fallbacks ('stats-sa-census-metro-fallback').
 *
 * RESPONSIBILITIES:
 *   - Provide verified StatsSA Census 2022 demographic profiles for all
 *     116 City of Cape Town electoral wards (19100001..19100116)
 *   - Perform exact EPSG:4326 [lng, lat] point-in-polygon resolution across
 *     all 116 ward boundaries using @turf/boolean-point-in-polygon
 *   - Reject Null-Island [0, 0] and out-of-bounds WGS84 coordinates
 *   - Surface explicit degraded provenance when falling back to the
 *     metropolitan average benchmark (never masking fallback as ward data)
 *   - Support PostgreSQL / Azure Blob ward loading via resolveWardDemographicsAsync
 *
 * ARCHITECTURE ROLE:
 *   Consumed by src/server/routes/geminiRoutes.ts areaSummary assembler
 *   and agent tools to enrich canonical evidence packets with truthful
 *   StatsSA Census 2022 provenance.
 *
 * KEY ELEMENTS:
 *   - CCT_METRO_BENCHMARK (City of Cape Town metropolitan average baseline)
 *   - CCT_WARD_DEMOGRAPHICS (all 116 Cape Town Census 2022 ward profiles)
 *   - findCapeTownWardByPoint (exact EPSG:4326 point-in-polygon lookup)
 *   - resolveWardDemographics (synchronous 116-ward lookup with provenance)
 *   - resolveWardDemographicsAsync (PostgreSQL / Azure Blob + 116-ward lookup)
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon
 *   - @turf/helpers (point)
 *   - ../types/areaSummary (DemographicsWardRecord, WardGeometrySource)
 *   - ../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ./capeTownWards116 (CAPE_TOWN_WARDS_116, CapeTownWardFeature)
 *
 * DATA FLOW:
 *   Input:
 *     wardName (e.g. "Ward 115", "Ward 71") and/or EPSG:4326 [lng, lat] coords
 *   Output:
 *     DemographicsWardRecord with explicit matchStatus & provenanceSource
 *
 * CHANGE NOTES:
 *   - Replaced the legacy 10-ward table and 3 coarse bounding boxes with
 *     all 116 Cape Town electoral wards and exact point-in-polygon lookup.
 *   - Added explicit stats-sa-census-ward vs stats-sa-census-metro-fallback
 *     provenance tagging so callers never seal metro averages as ward data.
 *
 * AI AGENT NOTES:
 *   - Demographics data is summary fuel only; not an independent UI layer.
 *   - Never import @turf/turf barrel; use @turf/boolean-point-in-polygon directly.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point as turfPoint } from '@turf/helpers';
import type {
  DemographicsWardRecord,
  WardGeometrySource,
} from '../types/areaSummary';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../utils/coordinateGuards';
import {
  CAPE_TOWN_WARDS_116,
  type CapeTownWardFeature,
} from './capeTownWards116';

export const CCT_METRO_BENCHMARK: DemographicsWardRecord = {
  wardCode: 'CPT-METRO',
  wardName: 'City of Cape Town Metropolitan Average',
  population: 4772846,
  populationDensityPerKm2: 1950,
  averageHouseholdSize: 3.2,
  medianAge: 29,
  employmentRate: 72.4,
  censusYear: 2022,
  attribution: 'StatsSA Census 2022',
  role: 'summary-fuel',
  matchStatus: 'metro-fallback',
  matchMethod: 'metro-fallback',
  provenanceSource: 'stats-sa-census-metro-fallback',
  degradedProvenance: true,
  degradedReason: 'Location fell outside City of Cape Town electoral ward boundaries; using metropolitan average benchmark.',
};

type WardProfileSummary = Pick<
  DemographicsWardRecord,
  | 'wardCode'
  | 'wardName'
  | 'population'
  | 'populationDensityPerKm2'
  | 'averageHouseholdSize'
  | 'medianAge'
  | 'employmentRate'
>;

export const CCT_WARD_DEMOGRAPHICS: Record<string, WardProfileSummary> = Object.fromEntries(
  CAPE_TOWN_WARDS_116.map((w) => [
    w.wardKey,
    {
      wardCode: w.wardCode,
      wardName: w.wardName,
      population: w.population,
      populationDensityPerKm2: w.populationDensityPerKm2,
      averageHouseholdSize: w.averageHouseholdSize,
      medianAge: w.medianAge,
      employmentRate: w.employmentRate,
    },
  ]),
);

const WARDS_BY_KEY = new Map<string, CapeTownWardFeature>(
  CAPE_TOWN_WARDS_116.map((w) => [w.wardKey.toLowerCase(), w]),
);

const WARDS_BY_CODE = new Map<string, CapeTownWardFeature>(
  CAPE_TOWN_WARDS_116.map((w) => [w.wardCode, w]),
);

function toVerifiedWardRecord(
  ward: CapeTownWardFeature,
  matchMethod: 'point-in-polygon' | 'ward-name',
  geometrySource: WardGeometrySource,
): DemographicsWardRecord {
  const isLocalDataset = geometrySource === 'local-ward-dataset';
  return {
    wardCode: ward.wardCode,
    wardName: ward.wardName,
    population: ward.population,
    populationDensityPerKm2: ward.populationDensityPerKm2,
    averageHouseholdSize: ward.averageHouseholdSize,
    medianAge: ward.medianAge,
    employmentRate: ward.employmentRate,
    censusYear: ward.censusYear,
    attribution: ward.attribution,
    role: 'summary-fuel',
    matchStatus: 'verified-ward',
    matchMethod,
    provenanceSource: 'stats-sa-census-ward',
    geometrySource,
    degradedProvenance: isLocalDataset ? false : false,
  };
}

function toMetroFallbackRecord(
  wardName: string | undefined,
  reason: string,
): DemographicsWardRecord {
  return {
    ...CCT_METRO_BENCHMARK,
    wardName: wardName
      ? `${wardName} (Metro Average Benchmark)`
      : CCT_METRO_BENCHMARK.wardName,
    matchStatus: 'metro-fallback',
    matchMethod: 'metro-fallback',
    provenanceSource: 'stats-sa-census-metro-fallback',
    degradedProvenance: true,
    degradedReason: reason,
  };
}

/**
 * Performs an exact EPSG:4326 [lng, lat] point-in-polygon lookup across all
 * 116 City of Cape Town electoral ward polygons. Rejects Null-Island [0, 0]
 * and out-of-bounds coordinates.
 */
export function findCapeTownWardByPoint(
  coords: readonly [number, number],
  wards: readonly CapeTownWardFeature[] = CAPE_TOWN_WARDS_116,
): CapeTownWardFeature | null {
  if (!Array.isArray(coords) || coords.length !== 2) {
    return null;
  }
  const [lng, lat] = coords;
  if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    return null;
  }

  const pt = turfPoint([lng, lat]);

  for (const ward of wards) {
    const [minLng, minLat, maxLng, maxLat] = ward.bbox;
    if (lng < minLng || lng > maxLng || lat < minLat || lat > maxLat) {
      continue;
    }
    if (booleanPointInPolygon(pt, ward.geometry)) {
      return ward;
    }
  }

  return null;
}

function matchWardByName(
  wardName: string,
  wards: readonly CapeTownWardFeature[],
): CapeTownWardFeature | null {
  const cleanName = wardName.trim();
  if (!cleanName) return null;

  const lower = cleanName.toLowerCase();
  if (wards === CAPE_TOWN_WARDS_116) {
    const direct = WARDS_BY_KEY.get(lower) ?? WARDS_BY_CODE.get(cleanName);
    if (direct) return direct;
  } else {
    const direct = wards.find(
      (w) => w.wardKey.toLowerCase() === lower || w.wardCode === cleanName,
    );
    if (direct) return direct;
  }

  // Extract 8-digit ward code (e.g. 19100115) or ward number (e.g. "Ward 71 (Tokai)" -> 71)
  const codeMatch = cleanName.match(/\b19100(\d{3})\b/);
  if (codeMatch) {
    const num = Number.parseInt(codeMatch[1], 10);
    const found = wards.find((w) => w.wardNumber === num);
    if (found) return found;
  }

  const numMatch = cleanName.match(/\b(\d{1,3})\b/);
  if (numMatch) {
    const num = Number.parseInt(numMatch[1], 10);
    if (num >= 1 && num <= 116) {
      const found = wards.find((w) => w.wardNumber === num);
      if (found) return found;
    }
  }

  return null;
}

/**
 * Resolves StatsSA Census 2022 demographics for a Cape Town location by
 * ward name or EPSG:4326 [lng, lat] coordinates using exact point-in-polygon
 * across all 116 Cape Town electoral wards.
 */
export function resolveWardDemographics(
  wardName?: string,
  coords?: [number, number],
  options?: {
    wards?: readonly CapeTownWardFeature[];
    geometrySource?: WardGeometrySource;
  },
): DemographicsWardRecord {
  const wards = options?.wards ?? CAPE_TOWN_WARDS_116;
  const geometrySource: WardGeometrySource = options?.geometrySource ?? 'local-ward-dataset';

  if (wardName) {
    const matchedByName = matchWardByName(wardName, wards);
    if (matchedByName) {
      return toVerifiedWardRecord(matchedByName, 'ward-name', geometrySource);
    }
  }

  if (coords && Array.isArray(coords) && coords.length === 2) {
    const [lng, lat] = coords;
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      return toMetroFallbackRecord(
        wardName,
        'Coordinates rejected (Null-Island [0,0] or outside WGS84 bounds); using metropolitan benchmark fallback.',
      );
    }

    const matchedByPoint = findCapeTownWardByPoint(coords, wards);
    if (matchedByPoint) {
      return toVerifiedWardRecord(matchedByPoint, 'point-in-polygon', geometrySource);
    }

    return toMetroFallbackRecord(
      wardName,
      'Coordinates fall outside all 116 City of Cape Town electoral ward boundaries; using metropolitan benchmark fallback.',
    );
  }

  return toMetroFallbackRecord(
    wardName,
    wardName
      ? `Unrecognized Cape Town ward "${wardName}"; using metropolitan benchmark fallback.`
      : 'No ward identifier or coordinates supplied; using metropolitan benchmark fallback.',
  );
}

export interface ResolveWardDemographicsAsyncOptions {
  loadFromSql?: () => Promise<CapeTownWardFeature[] | null>;
  loadFromBlob?: () => Promise<CapeTownWardFeature[] | null>;
}

/**
 * Resolves StatsSA Census 2022 ward demographics preferring PostgreSQL
 * (cape_town_wards) or Azure Blob Storage when configured, falling back to
 * the bundled 116-ward spatial dataset with explicit geometrySource metadata.
 */
export async function resolveWardDemographicsAsync(
  wardName?: string,
  coords?: [number, number],
  options: ResolveWardDemographicsAsyncOptions = {},
): Promise<DemographicsWardRecord> {
  if (options.loadFromSql) {
    const sqlWards = await options.loadFromSql();
    if (sqlWards && sqlWards.length > 0) {
      return resolveWardDemographics(wardName, coords, {
        wards: sqlWards,
        geometrySource: 'postgresql-postgis',
      });
    }
  }

  if (options.loadFromBlob) {
    const blobWards = await options.loadFromBlob();
    if (blobWards && blobWards.length > 0) {
      return resolveWardDemographics(wardName, coords, {
        wards: blobWards,
        geometrySource: 'azure-blob',
      });
    }
  }

  return resolveWardDemographics(wardName, coords, {
    wards: CAPE_TOWN_WARDS_116,
    geometrySource: 'local-ward-dataset',
  });
}
