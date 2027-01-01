/**
 * ============================================================
 * FILE: src/hooks/useCadastreComparables.ts
 * PURPOSE:
 *   Shared cadastre-backed comparable property discovery hook and pure
 *   scoring engine consumed by both the map inspection drawer
 *   (ValuationTab) and the parcel detail page (ComparableSalesPanel).
 *
 * RESPONSIBILITIES:
 *   - Query offline cadastre records via searchOfflineCadastre with
 *     immediate CORE_CAPE_TOWN_SEED_FIXTURES fallback so UI renders
 *     without blocking on remote network calls.
 *   - Hydrate remote spatial neighbors asynchronously from the CoCT
 *     Property FeatureServer when local candidates within the search
 *     radius are fewer than 5.
 *   - Score candidates (0-100) using zoning match (30), area delta (25),
 *     CoCT FY2025 municipal roll valuation consistency (25), and
 *     geodesic proximity (20).
 *   - Strictly reject Null Island coordinates ([0, 0] or |coord| < 0.0001)
 *     and keep all coordinates in EPSG:4326 [lng, lat] order.
 *   - Never fabricate Deeds Office sale prices, transfer dates, or
 *     synthetic street addresses for cadastre neighbors.
 *   - Delegate statutory CoCT FY2025 valuation matrix math to
 *     SpatialComputationService.coctFY2025 without duplicating tariffs.
 *   - Dispatch 'map:center-on-feature' when a user selects a comparable.
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for client-side comparable property discovery,
 *   scoring, filtering, and summary metrics across all valuation surfaces.
 *
 * KEY ELEMENTS:
 *   - useCadastreComparables (React hook)
 *   - scoreAndFilterComparables (pure scoring & filter engine)
 *   - isValidCapeTownCoord, extractParcelLngLat (EPSG:4326 & Null Island guards)
 *   - fetchCoctSpatialNeighbors (async FeatureServer spatial fallback)
 *   - dispatchCenterOnComparable (map:center-on-feature dispatcher)
 *
 * DEPENDENCIES:
 *   - @/services/offlineCadastreService (searchOfflineCadastre, hydrateLiveCadastreRecords)
 *   - @/services/spatialNeighborCoordinator (querySpatialNeighbors, resetSpatialNeighborCoordinator)
 *   - @/services/SpatialComputationService (SpatialComputationService.coctFY2025)
 *   - @/agent-core/tools/arcGisQuery (COCT_FEATURE_ENDPOINTS, queryFeatureServer)
 *   - @/types/confidence (DataConfidenceTier)
 *   - @/utils/coordinateGuards (Wgs84Bbox)
 *   - @/utils/haversine (EARTH_RADIUS_METERS, haversineMeters)
 *
 * DATA FLOW:
 *   Input:
 *     Subject parcel metadata (id, erfNumber, coordinates, areaSqm, zoning,
 *     suburb, municipalValuationZar) + filter options (radiusKm, remoteRadiusKm,
 *     zoningMatchOnly, dateWindowMonths).
 *   Output:
 *     Ranked CadastreComparable[], summary metrics (median ZAR/m²,
 *     distance-weighted benchmark, municipal roll variance %), provenance
 *     flags, and loading/hydration state.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Removed 2,000 m minimum remote clamp (preserving radii down
 *     to 250 m) and upgraded fetchCoctSpatialNeighbors to bounded concentric
 *     rings with resultOffset pagination, deterministic orderByFields,
 *     deduplication, Haversine distance sorting, AbortSignal propagation, and
 *     verified coverage bounds ({ neighbors, complete, completeUpToRadiusMeters }).
 *   - 2026-12-30: Switched fetchCoctSpatialNeighbors from @turf/buffer polygons
 *     to lightweight WGS84 bbox envelopes with AbortSignal propagation, delegated
 *     Phase 2 to spatialNeighborCoordinator (deduplication, ref-counted aborts,
 *     bounded LRU/TTL cache with wider-radius reuse), stabilized clamped
 *     remoteRadiusM and boolean needsRemoteFallback, debounced subsequent
 *     non-committed Phase 2 triggers, guarded IndexedDB hydration against
 *     superseded responses, added remoteRadiusKm decoupling, and parallelized
 *     Phase 1 suburb + Cape Town offline searches.
 *   - 2026-12-24: Initial creation unifying ComparableSalesFinder scoring,
 *     offlineCadastreService queries, and CoCT FeatureServer spatial fallback.
 *
 * AI AGENT NOTES:
 *   - All coordinates are strictly EPSG:4326 [lng, lat].
 *   - Never fabricate Deeds Office sale prices, transfer dates, or street addresses.
 *   - Keep CoCT FY2025 tariff math delegated to SpatialComputationService.coctFY2025.
 * ============================================================
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { computeGeodesicAreaSqm } from '../utils/geodesicArea';
import {
  searchOfflineCadastre,
  hydrateLiveCadastreRecords,
  OfflineCadastreRecordProvenance,
  type OfflineParcelMetadata,
  type CadastreSeedInput,
} from '@/services/offlineCadastreService';
import {
  querySpatialNeighbors,
  resetSpatialNeighborCoordinator,
} from '@/services/spatialNeighborCoordinator';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import {
  COCT_FEATURE_ENDPOINTS,
  queryFeatureServerWithMeta,
} from '@/agent-core/tools/arcGisQuery';
import { DataConfidenceTier } from '@/types/confidence';
import type { Wgs84Bbox } from '@/utils/coordinateGuards';
import { EARTH_RADIUS_METERS, haversineMeters } from '@/utils/haversine';

export { resetSpatialNeighborCoordinator };

export type ComparableSourceKind = 'offline_cadastre' | 'coct_featureserver' | 'external_sales';

export interface SubjectParcelInput {
  id?: string | number | null;
  objectId?: string | number | null;
  erfNumber?: string | number | null;
  coordinates?: [number, number] | null; // [lng, lat] EPSG:4326
  areaSqm?: number | null;
  zoning?: string | null;
  suburb?: string | null;
  municipalValuationZar?: number | null;
}

export interface ComparableCandidateInput {
  id: string;
  erfNumber: string;
  address: string | null;
  suburb: string | null;
  zoningCode: string | null;
  zoningDescription: string | null;
  areaSqm: number | null;
  valuationZar: number | null;
  lastSalePrice: number | null;
  transferDate: string | null;
  lng: number;
  lat: number;
  source: ComparableSourceKind;
}

export interface CadastreComparable {
  id: string;
  erfNumber: string;
  address: string | null;
  displayLabel: string;
  suburb: string | null;
  zoning: string;
  zoningCode: string | null;
  areaSqm: number | null;
  valuationZar: number | null;
  pricePerSqm: number | null;
  lastSalePrice: number | null;
  transferDate: string | null;
  distanceMeter: number;
  score: number;
  zoningMatch: boolean;
  zoningMatchStatus: 'Exact Match' | 'Close Match' | 'Different Zone';
  areaDeltaPercent: number | null;
  valVariancePercent: number | null;
  scoreBreakdown: {
    zoning: number;
    area: number;
    valuation: number;
    proximity: number;
  };
  valuationProvenance: {
    tier: DataConfidenceTier;
    source: string;
  };
  deedsProvenance: {
    tier: DataConfidenceTier;
    source: string;
  };
  source: ComparableSourceKind;
  lng: number;
  lat: number;
}

export interface ComparableFilterParams {
  radiusKm: number;
  zoningMatchOnly: boolean;
  dateWindowMonths?: number | null;
  maxResults?: number;
}

export interface ComparableSummaryMetrics {
  comparableCount: number;
  totalEvaluated: number;
  medianPricePerSqm: number | null;
  distanceWeightedEstimateZar: number | null;
  municipalValuationZar: number | null;
  municipalValuationVariancePct: number | null;
  confidenceScore: number;
  confidenceCategory: 'High' | 'Moderate' | 'Low';
}

export interface ScoreAndFilterResult {
  comparables: CadastreComparable[];
  summary: ComparableSummaryMetrics;
  hasVerifiedTransferDates: boolean;
  localWithinRadiusCount: number;
}

export interface UseCadastreComparablesParams {
  subject: SubjectParcelInput | null | undefined;
  radiusKm: number;
  /**
   * Optional committed radius (km) for Phase 2 remote FeatureServer queries.
   * When provided, live `radiusKm` changes update local scoring immediately
   * without triggering remote fetches until `remoteRadiusKm` commits.
   */
  remoteRadiusKm?: number;
  zoningMatchOnly: boolean;
  dateWindowMonths?: number | null;
  maxResults?: number;
  disabled?: boolean;
  enableRemoteFallback?: boolean;
  externalCandidates?: ComparableCandidateInput[] | null;
  /** Injectable hooks for deterministic unit tests */
  cadastreSearcher?: typeof searchOfflineCadastre;
  remoteFetcher?: typeof fetch;
}

export interface UseCadastreComparablesResult extends ScoreAndFilterResult {
  isLoadingOffline: boolean;
  isHydratingRemote: boolean;
  hasValidLocation: boolean;
  error: string | null;
}

const NULL_ISLAND_EPSILON = 0.0001;
const MIN_LOCAL_CANDIDATES_BEFORE_REMOTE = 5;
const REMOTE_FALLBACK_MIN_RADIUS_M = 250;
const REMOTE_FALLBACK_MAX_RADIUS_M = 5000;
export const COCT_SPATIAL_NEIGHBOR_MAX_FEATURES = 100;
export const REMOTE_FALLBACK_DEBOUNCE_MS = 250;
export const SPATIAL_INNER_RING_RADIUS_M = 500;
export const SPATIAL_PAGE_SIZE = COCT_SPATIAL_NEIGHBOR_MAX_FEATURES;
export const SPATIAL_MAX_REQUESTS = 3;
export const SPATIAL_ORDER_BY_FIELDS = 'SL_LAND_PRCL_KEY ASC';

export interface FetchCoctSpatialNeighborsResult {
  neighbors: ComparableCandidateInput[];
  complete: boolean;
  completeUpToRadiusMeters: number;
}

export type SpatialNeighborFetchResult = FetchCoctSpatialNeighborsResult;

/**
 * Validates that a coordinate pair is finite EPSG:4326 [lng, lat] and rejects
 * Null Island ([0, 0] or any component with absolute value below 0.0001).
 */
export function isValidCapeTownCoord(
  coords: [number, number] | null | undefined
): coords is [number, number] {
  if (!Array.isArray(coords) || coords.length < 2) return false;
  const [lng, lat] = coords;
  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (Math.abs(lng) < NULL_ISLAND_EPSILON || Math.abs(lat) < NULL_ISLAND_EPSILON) {
    return false;
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  return true;
}

/**
 * Extracts and validates [lng, lat] (EPSG:4326) from heterogeneous parcel objects.
 * Returns null if coordinates are missing or fall on Null Island.
 */
export function extractParcelLngLat(parcel: unknown): [number, number] | null {
  if (!parcel || typeof parcel !== 'object') return null;
  const p = parcel as Record<string, any>;

  let candidate: [number, number] | null = null;
  if (Array.isArray(p.coordinates) && p.coordinates.length >= 2) {
    candidate = [Number(p.coordinates[0]), Number(p.coordinates[1])];
  } else if (Array.isArray(p.center) && p.center.length >= 2) {
    candidate = [Number(p.center[0]), Number(p.center[1])];
  } else if (p.center && typeof p.center === 'object') {
    const lng = p.center.lng ?? p.center.lon;
    const lat = p.center.lat;
    if (typeof lng === 'number' && typeof lat === 'number') {
      candidate = [lng, lat];
    }
  } else if (typeof p.centroidLng === 'number' && typeof p.centroidLat === 'number') {
    candidate = [p.centroidLng, p.centroidLat];
  } else if (typeof p.longitude === 'number' && typeof p.latitude === 'number') {
    candidate = [p.longitude, p.latitude];
  }

  return isValidCapeTownCoord(candidate) ? candidate : null;
}

/**
 * Zero-allocation Haversine geodesic distance in meters matching Turf.js Earth radius (6,371,008.8m).
 */
export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  return Math.round(haversineMeters(lat1, lon1, lat2, lon2));
}

function extractZoningFamily(z: string): string {
  const match = z.toUpperCase().match(/\b(SR|GR|GB|MU|GI|CO|OS|TR|AG)\b/);
  if (match) return match[1];
  const codePrefix = z.toUpperCase().match(/\b(SR|GR|GB|MU|GI|CO|OS|TR|AG)\d/);
  if (codePrefix) return codePrefix[1];
  return z.toUpperCase().split(/[\s-]+/)[0] || '';
}

function normalizeIdentifier(raw: string | number | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase();
}

function stripCadastrePrefix(id: string): string {
  return id.replace(/^(cct|wcgp|erf)-/, '');
}

function offlineRecordToCandidate(rec: OfflineParcelMetadata): ComparableCandidateInput | null {
  if (rec.recordProvenance !== OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE) {
    return null;
  }
  if (!rec.center || !isValidCapeTownCoord([rec.center.lng, rec.center.lat])) {
    return null;
  }
  return {
    id: rec.id,
    erfNumber: rec.erfNumber,
    address: rec.address?.trim() || null,
    suburb: (rec.suburb || rec.allotmentArea)?.trim() || null,
    zoningCode: rec.zoningCode?.trim() || null,
    zoningDescription: rec.zoningDescription?.trim() || null,
    areaSqm: typeof rec.extentM2 === 'number' && rec.extentM2 > 0 ? rec.extentM2 : null,
    valuationZar: typeof rec.valuationZar === 'number' && rec.valuationZar > 0 ? rec.valuationZar : null,
    lastSalePrice: null,
    transferDate: null,
    lng: rec.center.lng,
    lat: rec.center.lat,
    source: 'offline_cadastre',
  };
}

function comparableNeighborToSeed(cand: ComparableCandidateInput, syncedAt: number): CadastreSeedInput | null {
  if (!isValidCapeTownCoord([cand.lng, cand.lat])) return null;
  const erfNumber = String(cand.erfNumber || '').trim();
  if (!erfNumber) return null;
  const suburb = (cand.suburb || 'Cape Town').trim() || 'Cape Town';
  const address = cand.address?.trim() || `Erf ${erfNumber}, ${suburb}`;
  return {
    id: cand.id,
    erfNumber,
    suburb,
    allotmentArea: suburb,
    municipality: 'City of Cape Town',
    address,
    zoningCode: cand.zoningCode?.trim() || 'Unspecified',
    zoningDescription: cand.zoningDescription?.trim() || undefined,
    valuationZar: typeof cand.valuationZar === 'number' && cand.valuationZar > 0 ? cand.valuationZar : undefined,
    extentM2: typeof cand.areaSqm === 'number' && cand.areaSqm > 0 ? cand.areaSqm : undefined,
    center: { lng: cand.lng, lat: cand.lat },
    recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
    syncedAt,
  };
}

function extractFeatureCenter(geometry: unknown): [number, number] | null {
  if (!geometry || typeof geometry !== 'object') return null;
  const g = geometry as { type?: string; coordinates?: any };
  if (g.type === 'Point' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
    const pt: [number, number] = [Number(g.coordinates[0]), Number(g.coordinates[1])];
    return isValidCapeTownCoord(pt) ? pt : null;
  }
  const ring =
    g.type === 'Polygon'
      ? g.coordinates?.[0]
      : g.type === 'MultiPolygon'
        ? g.coordinates?.[0]?.[0]
        : null;
  if (!Array.isArray(ring) || ring.length === 0) return null;

  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  for (const coord of ring) {
    if (Array.isArray(coord) && coord.length >= 2) {
      const lng = Number(coord[0]);
      const lat = Number(coord[1]);
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        sumLng += lng;
        sumLat += lat;
        count += 1;
      }
    }
  }
  if (count === 0) return null;
  const centroid: [number, number] = [sumLng / count, sumLat / count];
  return isValidCapeTownCoord(centroid) ? centroid : null;
}

/**
 * Computes an EPSG:4326 [minLng, minLat, maxLng, maxLat] bounding box enclosing
 * a circle of `radiusMeters` around `center` ([lng, lat]).
 */
export function computeRadiusBbox(
  center: [number, number],
  radiusMeters: number
): Wgs84Bbox {
  const [lng, lat] = center;
  const latDeltaDeg = (radiusMeters / EARTH_RADIUS_METERS) * (180 / Math.PI);
  const safeCosLat = Math.max(Math.abs(Math.cos((lat * Math.PI) / 180)), 1e-6);
  const lngDeltaDeg = latDeltaDeg / safeCosLat;

  const minLng = Math.max(-180, lng - lngDeltaDeg);
  const maxLng = Math.min(180, lng + lngDeltaDeg);
  const minLat = Math.max(-90, lat - latDeltaDeg);
  const maxLat = Math.min(90, lat + latDeltaDeg);

  return [minLng, minLat, maxLng, maxLat];
}

function createSpatialAbortError(reason?: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  if (typeof DOMException !== 'undefined') {
    return new DOMException('The operation was aborted.', 'AbortError');
  }
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

const COCT_SPATIAL_OUT_FIELDS = [
  'SL_LAND_PRCL_KEY',
  'SG26_CODE',
  'PRTY_NMBR',
  'ZONING',
  'STR_NAME',
  'ADR_NO',
  'ADR_NO_SFX',
  'OFC_SBRB_NAME',
  'LU_LGL_STS_DSCR',
  'Shape__Area',
];

/**
 * Queries the CoCT Property FeatureServer for spatial neighbors using bounded
 * concentric WGS84 bounding-box rings with resultOffset pagination and
 * deterministic ordering. Deduplicates parcels by key, sorts by Haversine
 * distance from `center`, and reports verified coverage bounds. Never
 * fabricates street addresses, sale prices, or transfer dates.
 */
export async function fetchCoctSpatialNeighbors(
  center: [number, number],
  radiusMeters: number,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<FetchCoctSpatialNeighborsResult> {
  if (!isValidCapeTownCoord(center)) {
    return { neighbors: [], complete: true, completeUpToRadiusMeters: 0 };
  }

  if (signal?.aborted) {
    throw createSpatialAbortError(signal.reason);
  }

  const boundedRadiusM = Math.min(
    REMOTE_FALLBACK_MAX_RADIUS_M,
    Math.max(REMOTE_FALLBACK_MIN_RADIUS_M, Math.round(radiusMeters))
  );
  const innerRadiusM = Math.min(boundedRadiusM, SPATIAL_INNER_RING_RADIUS_M);
  const ringRadii =
    innerRadiusM < boundedRadiusM
      ? [innerRadiusM, boundedRadiusM]
      : [boundedRadiusM];

  const dedupedByKey = new Map<string, ComparableCandidateInput>();
  let requestsUsed = 0;
  let completeUpToRadiusMeters = 0;
  let allRingsComplete = true;

  for (const ringRadiusM of ringRadii) {
    if (signal?.aborted) {
      throw createSpatialAbortError(signal.reason);
    }
    if (requestsUsed >= SPATIAL_MAX_REQUESTS) {
      allRingsComplete = false;
      break;
    }

    const bbox = computeRadiusBbox(center, ringRadiusM);
    let resultOffset = 0;
    let ringComplete = false;

    while (requestsUsed < SPATIAL_MAX_REQUESTS) {
      if (signal?.aborted) {
        throw createSpatialAbortError(signal.reason);
      }

      requestsUsed += 1;
      const { featureCollection, exceededTransferLimit } =
        await queryFeatureServerWithMeta(
          COCT_FEATURE_ENDPOINTS.parcels,
          {
            bbox,
            outFields: COCT_SPATIAL_OUT_FIELDS,
            maxFeatures: SPATIAL_PAGE_SIZE,
            resultOffset,
            orderByFields: SPATIAL_ORDER_BY_FIELDS,
            signal,
          },
          fetcher
        );

      const features = featureCollection.features;

      for (let i = 0; i < features.length; i++) {
        const f = features[i] as Record<string, any> | null;
        if (!f) continue;
        const props = (f.properties as Record<string, any> | undefined) ?? {};
        const coord = extractFeatureCenter(f.geometry);
        if (!coord) continue;

        const erfNumber = String(props.PRTY_NMBR ?? props.SG26_CODE ?? '').trim();
        if (!erfNumber) continue;

        const streetName = String(props.STR_NAME ?? '').trim();
        const adrNo = String(props.ADR_NO ?? '').trim();
        const adrSfx = String(props.ADR_NO_SFX ?? '').trim();
        const suburb = String(props.OFC_SBRB_NAME ?? '').trim() || null;

        // Never fabricate a street address: only assemble if upstream STR_NAME exists
        let address: string | null = null;
        if (streetName) {
          const streetPart = adrNo ? `${adrNo}${adrSfx} ${streetName}`.trim() : streetName;
          address = suburb ? `${streetPart}, ${suburb}` : streetPart;
        }

        const geodesicArea = computeGeodesicAreaSqm(f.geometry);
        const areaSqm = geodesicArea !== undefined ? Math.round(geodesicArea) : null;

        const key = String(props.SL_LAND_PRCL_KEY ?? props.SG26_CODE ?? erfNumber).trim();
        const candidateId = `cct-${key}`;
        if (dedupedByKey.has(candidateId)) continue;

        dedupedByKey.set(candidateId, {
          id: candidateId,
          erfNumber,
          address,
          suburb,
          zoningCode: props.ZONING ? String(props.ZONING).trim() : null,
          zoningDescription: props.LU_LGL_STS_DSCR ? String(props.LU_LGL_STS_DSCR).trim() : null,
          areaSqm,
          valuationZar: null, // CoCT Property FeatureServer carries no valuation columns
          lastSalePrice: null, // Deeds Office transfer feed not integrated
          transferDate: null,
          lng: coord[0],
          lat: coord[1],
          source: 'coct_featureserver',
        });
      }

      const pageTruncated =
        exceededTransferLimit || features.length >= SPATIAL_PAGE_SIZE;
      if (!pageTruncated || features.length === 0) {
        ringComplete = true;
        break;
      }

      resultOffset += features.length;
    }

    if (ringComplete) {
      completeUpToRadiusMeters = ringRadiusM;
    } else {
      allRingsComplete = false;
      break;
    }
  }

  const [centerLng, centerLat] = center;
  const neighbors = Array.from(dedupedByKey.values())
    .map((candidate) => ({
      candidate,
      distanceMeters: haversineMeters(centerLat, centerLng, candidate.lat, candidate.lng),
    }))
    .sort((a, b) => {
      if (a.distanceMeters !== b.distanceMeters) {
        return a.distanceMeters - b.distanceMeters;
      }
      return a.candidate.id.localeCompare(b.candidate.id);
    })
    .map((entry) => entry.candidate);

  return {
    neighbors,
    complete: allRingsComplete,
    completeUpToRadiusMeters,
  };
}

/**
 * Pure scoring, filtering, and summary engine for cadastre-backed comparables.
 */
export function scoreAndFilterComparables(
  subject: SubjectParcelInput | null | undefined,
  candidates: ComparableCandidateInput[],
  options: ComparableFilterParams
): ScoreAndFilterResult {
  const emptyResult = (municipalValuationZar: number | null): ScoreAndFilterResult => ({
    comparables: [],
    summary: {
      comparableCount: 0,
      totalEvaluated: 0,
      medianPricePerSqm: null,
      distanceWeightedEstimateZar: null,
      municipalValuationZar,
      municipalValuationVariancePct: null,
      confidenceScore: 0,
      confidenceCategory: 'Low',
    },
    hasVerifiedTransferDates: false,
    localWithinRadiusCount: 0,
  });

  const subjectVal =
    typeof subject?.municipalValuationZar === 'number' &&
    Number.isFinite(subject.municipalValuationZar) &&
    subject.municipalValuationZar > 0
      ? subject.municipalValuationZar
      : null;

  if (!subject || !isValidCapeTownCoord(subject.coordinates)) {
    return emptyResult(subjectVal);
  }

  const [subjectLng, subjectLat] = subject.coordinates;
  const subjectErf = normalizeIdentifier(subject.erfNumber);
  const rawSubjectId = normalizeIdentifier(subject.id ?? subject.objectId);
  const cleanSubjectId = stripCadastrePrefix(rawSubjectId);
  const baseZoning = String(subject.zoning || '').trim();
  const baseZoningLower = baseZoning.toLowerCase();
  const baseZoningUpper = baseZoning.toUpperCase();
  const baseFamily = baseZoning ? extractZoningFamily(baseZoning) : '';
  const baseArea =
    typeof subject.areaSqm === 'number' && Number.isFinite(subject.areaSqm) && subject.areaSqm > 0
      ? subject.areaSqm
      : null;

  const radiusMeters = Math.max(100, (options.radiusKm || 1) * 1000);
  const maxResults = options.maxResults ?? 10;

  // Deduplicate by normalized ID / ERF+coords and exclude subject parcel + Null Island
  const seenKeys = new Set<string>();
  interface PreparedCandidate {
    candidate: ComparableCandidateInput;
    distanceMeter: number;
  }
  const withinRadius: PreparedCandidate[] = [];
  let localWithinRadiusCount = 0;

  for (const cand of candidates) {
    if (!isValidCapeTownCoord([cand.lng, cand.lat])) continue;

    const candErf = normalizeIdentifier(cand.erfNumber);
    const candId = normalizeIdentifier(cand.id);
    const cleanCandId = stripCadastrePrefix(candId);

    const isSubject =
      (subjectErf !== '' && candErf !== '' && candErf === subjectErf) ||
      (rawSubjectId !== '' &&
        (candId === rawSubjectId ||
          (cleanSubjectId !== '' && cleanCandId === cleanSubjectId)));
    if (isSubject) continue;

    const dedupeKey = candErf
      ? `erf:${candErf}:${cand.suburb?.toLowerCase() ?? ''}`
      : `id:${candId}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const distanceMeter = haversineDistanceMeters(
      subjectLat,
      subjectLng,
      cand.lat,
      cand.lng
    );

    if (distanceMeter > radiusMeters) continue;

    if (cand.source === 'offline_cadastre') {
      localWithinRadiusCount += 1;
    }
    withinRadius.push({ candidate: cand, distanceMeter });
  }

  const hasVerifiedTransferDates = withinRadius.some(({ candidate }) => {
    if (!candidate.transferDate) return false;
    const ts = Date.parse(candidate.transferDate);
    return Number.isFinite(ts);
  });

  const now = new Date();
  const scored: CadastreComparable[] = [];

  for (const { candidate: cand, distanceMeter } of withinRadius) {
    const candZoning = (cand.zoningDescription || cand.zoningCode || 'Unspecified').trim();
    const candZoningLower = candZoning.toLowerCase();
    const candZoningUpper = candZoning.toUpperCase();
    const candFamily = extractZoningFamily(candZoning);

    // A. Zoning sub-score (Max 30)
    const isExactMatch =
      baseZoning !== '' &&
      (baseZoningLower === candZoningLower ||
        (cand.zoningCode != null &&
          cand.zoningCode.trim() !== '' &&
          (baseZoningUpper === cand.zoningCode.trim().toUpperCase() ||
            baseZoningUpper.includes(cand.zoningCode.trim().toUpperCase()) ||
            candZoningUpper.includes(baseZoningUpper))));

    const isSameFamily =
      !isExactMatch && baseFamily !== '' && candFamily !== '' && baseFamily === candFamily;

    let zoningScore = 5;
    let zoningMatchStatus: 'Exact Match' | 'Close Match' | 'Different Zone' = 'Different Zone';
    if (isExactMatch) {
      zoningScore = 30;
      zoningMatchStatus = 'Exact Match';
    } else if (isSameFamily) {
      zoningScore = 18;
      zoningMatchStatus = 'Close Match';
    }

    if (options.zoningMatchOnly && !isExactMatch) {
      continue;
    }

    // Optional date window filter — active ONLY when verified transfer dates exist
    if (
      hasVerifiedTransferDates &&
      typeof options.dateWindowMonths === 'number' &&
      options.dateWindowMonths > 0
    ) {
      if (!cand.transferDate) continue;
      const transferDt = new Date(cand.transferDate);
      if (Number.isNaN(transferDt.getTime())) continue;
      const monthsDiff =
        (now.getFullYear() - transferDt.getFullYear()) * 12 +
        (now.getMonth() - transferDt.getMonth());
      if (monthsDiff > options.dateWindowMonths) continue;
    }

    // B. Area delta sub-score (Max 25)
    let areaScore = 0;
    let areaDeltaPercent: number | null = null;
    if (baseArea && cand.areaSqm && cand.areaSqm > 0) {
      const pct = Math.abs(1 - cand.areaSqm / baseArea) * 100;
      areaDeltaPercent = parseFloat(pct.toFixed(1));
      if (pct <= 10) areaScore = 25;
      else if (pct <= 25) areaScore = 17;
      else if (pct <= 50) areaScore = 10;
      else areaScore = 2;
    }

    // C. Valuation sub-score (Max 25) via SpatialComputationService.coctFY2025
    let candidateValuation: number | null = null;
    if (typeof cand.valuationZar === 'number' && cand.valuationZar > 0) {
      candidateValuation = cand.valuationZar;
      try {
        const valMatrix = SpatialComputationService.coctFY2025(cand.valuationZar, candZoning);
        if (valMatrix && typeof valMatrix.valuationZar === 'number' && valMatrix.valuationZar > 0) {
          candidateValuation = valMatrix.valuationZar;
        }
      } catch {
        // Keep validated cadastre roll valuation if matrix computation throws
      }
    }

    let valScore = 0;
    let valVariancePercent: number | null = null;
    if (subjectVal && candidateValuation) {
      const pct = Math.abs(1 - candidateValuation / subjectVal) * 100;
      valVariancePercent = parseFloat(pct.toFixed(1));
      if (pct <= 15) valScore = 25;
      else if (pct <= 30) valScore = 18;
      else if (pct <= 50) valScore = 9;
      else valScore = 1;
    }

    // D. Geographic proximity sub-score (Max 20)
    let proximityScore = 0;
    if (distanceMeter <= 200) proximityScore = 20;
    else if (distanceMeter <= 500) proximityScore = 15;
    else if (distanceMeter <= 800) proximityScore = 8;
    else if (distanceMeter <= 1000) proximityScore = 4;
    else if (distanceMeter <= 2000) proximityScore = 2;

    const totalScore = Math.min(100, Math.max(0, zoningScore + areaScore + valScore + proximityScore));

    const effectiveValueForUnit =
      cand.lastSalePrice && cand.lastSalePrice > 0 ? cand.lastSalePrice : candidateValuation;
    const pricePerSqm =
      effectiveValueForUnit && cand.areaSqm && cand.areaSqm > 0
        ? Math.round(effectiveValueForUnit / cand.areaSqm)
        : null;

    const displayLabel =
      cand.address ||
      (cand.suburb ? `ERF ${cand.erfNumber}, ${cand.suburb}` : `ERF ${cand.erfNumber}`);

    const hasDeedsSale = typeof cand.lastSalePrice === 'number' && cand.lastSalePrice > 0;

    scored.push({
      id: cand.id,
      erfNumber: cand.erfNumber,
      address: cand.address,
      displayLabel,
      suburb: cand.suburb,
      zoning: candZoning,
      zoningCode: cand.zoningCode,
      areaSqm: cand.areaSqm,
      valuationZar: candidateValuation,
      pricePerSqm,
      lastSalePrice: hasDeedsSale ? cand.lastSalePrice : null,
      transferDate: cand.transferDate,
      distanceMeter,
      score: totalScore,
      zoningMatch: isExactMatch,
      zoningMatchStatus,
      areaDeltaPercent,
      valVariancePercent,
      scoreBreakdown: {
        zoning: zoningScore,
        area: areaScore,
        valuation: valScore,
        proximity: proximityScore,
      },
      valuationProvenance: candidateValuation
        ? {
            tier: DataConfidenceTier.COMPUTED,
            source: 'CoCT FY2025 General Valuation Roll',
          }
        : {
            tier: DataConfidenceTier.UNAVAILABLE,
            source: 'CoCT FeatureServer carries no valuation column',
          },
      deedsProvenance: hasDeedsSale
        ? {
            tier: DataConfidenceTier.VERIFIED,
            source: 'Verified transfer record',
          }
        : {
            tier: DataConfidenceTier.UNAVAILABLE,
            source: 'Deeds Office transfer feed not integrated',
          },
      source: cand.source,
      lng: cand.lng,
      lat: cand.lat,
    });
  }

  // Sort by score descending, then distance ascending for deterministic ties
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.distanceMeter - b.distanceMeter;
  });

  const ranked = scored.slice(0, maxResults);

  // Summary metrics across ranked comparables with valid ZAR/m²
  const pricedComps = ranked.filter(
    (c): c is CadastreComparable & { pricePerSqm: number } =>
      typeof c.pricePerSqm === 'number' && c.pricePerSqm > 0
  );

  let medianPricePerSqm: number | null = null;
  let distanceWeightedEstimateZar: number | null = null;
  let municipalValuationVariancePct: number | null = null;

  if (pricedComps.length > 0) {
    const sortedRates = pricedComps.map((c) => c.pricePerSqm).sort((a, b) => a - b);
    const mid = Math.floor(sortedRates.length / 2);
    medianPricePerSqm =
      sortedRates.length % 2 !== 0
        ? sortedRates[mid]
        : Math.round((sortedRates[mid - 1] + sortedRates[mid]) / 2);

    if (baseArea) {
      let weightedSum = 0;
      let weightTotal = 0;
      for (const comp of pricedComps) {
        const weight = 1 / (Math.max(comp.distanceMeter, 10) + 50);
        weightedSum += comp.pricePerSqm * weight;
        weightTotal += weight;
      }
      const weightedRate = weightTotal > 0 ? weightedSum / weightTotal : medianPricePerSqm;
      distanceWeightedEstimateZar = Math.round(weightedRate * baseArea);

      if (subjectVal && distanceWeightedEstimateZar > 0) {
        municipalValuationVariancePct = parseFloat(
          (((distanceWeightedEstimateZar - subjectVal) / subjectVal) * 100).toFixed(1)
        );
      }
    }
  }

  // Confidence scoring (0-100)
  const volumeScore = Math.min((ranked.length / 5) * 40, 40);
  const nearestDistance = ranked.length > 0 ? ranked[0].distanceMeter : Infinity;
  const distanceScore = nearestDistance <= 250 ? 30 : nearestDistance <= 500 ? 20 : ranked.length > 0 ? 10 : 0;
  const zoningConfidence = options.zoningMatchOnly ? 30 : pricedComps.length > 0 ? 15 : 5;
  const confidenceScore = ranked.length > 0 ? Math.round(volumeScore + distanceScore + zoningConfidence) : 0;
  const confidenceCategory: 'High' | 'Moderate' | 'Low' =
    confidenceScore >= 75 ? 'High' : confidenceScore >= 45 ? 'Moderate' : 'Low';

  return {
    comparables: ranked,
    summary: {
      comparableCount: ranked.length,
      totalEvaluated: withinRadius.length,
      medianPricePerSqm,
      distanceWeightedEstimateZar,
      municipalValuationZar: subjectVal,
      municipalValuationVariancePct,
      confidenceScore,
      confidenceCategory,
    },
    hasVerifiedTransferDates,
    localWithinRadiusCount,
  };
}

/**
 * Dispatches the canonical 'map:center-on-feature' CustomEvent so MapPage flies
 * to the selected comparable parcel (EPSG:4326 [lng, lat]).
 */
export function dispatchCenterOnComparable(comparable: Pick<
  CadastreComparable,
  'id' | 'erfNumber' | 'displayLabel' | 'lng' | 'lat'
>): boolean {
  if (typeof window === 'undefined') return false;
  if (!isValidCapeTownCoord([comparable.lng, comparable.lat])) return false;

  window.dispatchEvent(
    new CustomEvent('map:center-on-feature', {
      detail: {
        geometry: {
          type: 'Point',
          coordinates: [comparable.lng, comparable.lat],
        },
        center: [comparable.lng, comparable.lat],
        parcelId: comparable.id,
        erfNumber: comparable.erfNumber,
        address: comparable.displayLabel,
        zoom: 17,
        isComparableFlyTo: true,
      },
    })
  );
  return true;
}

/**
 * Shared React hook for cadastre-backed comparable property discovery.
 * Renders offline cadastre results immediately and hydrates CoCT FeatureServer
 * spatial neighbors asynchronously when fewer than 5 local candidates exist.
 */
export function useCadastreComparables({
  subject,
  radiusKm,
  remoteRadiusKm,
  zoningMatchOnly,
  dateWindowMonths = null,
  maxResults = 10,
  disabled = false,
  enableRemoteFallback = true,
  externalCandidates = null,
  cadastreSearcher = searchOfflineCadastre,
  remoteFetcher,
}: UseCadastreComparablesParams): UseCadastreComparablesResult {
  const validCoords = isValidCapeTownCoord(subject?.coordinates) ? subject!.coordinates : null;
  const lng = validCoords ? validCoords[0] : null;
  const lat = validCoords ? validCoords[1] : null;
  const suburbQuery = (subject?.suburb || 'Cape Town').trim();
  const effectiveRemoteRadiusKm = remoteRadiusKm ?? radiusKm;
  const remoteRadiusM = Math.min(
    REMOTE_FALLBACK_MAX_RADIUS_M,
    Math.max(REMOTE_FALLBACK_MIN_RADIUS_M, Math.round(effectiveRemoteRadiusKm * 1000))
  );

  const offlinePhaseKey =
    !disabled && !externalCandidates && lng !== null && lat !== null
      ? `${lng},${lat}:${suburbQuery}`
      : null;

  // Seed Phase 1 strictly from synced offline records (never static demo fixtures)
  const [offlineCandidates, setOfflineCandidates] = useState<ComparableCandidateInput[]>(() =>
    externalCandidates ? externalCandidates : []
  );
  const [remoteCandidates, setRemoteCandidates] = useState<ComparableCandidateInput[]>([]);
  const [isLoadingOffline, setIsLoadingOffline] = useState<boolean>(
    () => offlinePhaseKey !== null
  );
  const [offlineLoadedKey, setOfflineLoadedKey] = useState<string | null>(null);
  const [isHydratingRemote, setIsHydratingRemote] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const hasTriggeredRemoteRef = useRef<boolean>(false);

  // Sync externalCandidates if explicitly supplied
  useEffect(() => {
    if (externalCandidates) {
      setOfflineCandidates(externalCandidates);
      setRemoteCandidates([]);
    }
  }, [externalCandidates]);

  // Phase 1: Offline cadastre discovery (parallel local IndexedDB / memory lookups)
  useEffect(() => {
    if (disabled || externalCandidates || lng === null || lat === null) {
      if (lng === null || lat === null) {
        setRemoteCandidates([]);
      }
      setOfflineLoadedKey(null);
      setIsLoadingOffline(false);
      return;
    }

    let cancelled = false;
    setIsLoadingOffline(true);
    setError(null);

    const loadOffline = async () => {
      try {
        const searchOpts = {
          mapCenter: { lat, lng },
          limit: 50,
        };
        const shouldQueryBroader = suburbQuery.toLowerCase() !== 'cape town';
        const [found, broader] = shouldQueryBroader
          ? await Promise.all([
              cadastreSearcher(suburbQuery, searchOpts),
              cadastreSearcher('Cape Town', searchOpts),
            ])
          : [await cadastreSearcher(suburbQuery, searchOpts), [] as OfflineParcelMetadata[]];

        if (cancelled) return;

        const merged: ComparableCandidateInput[] = [];
        const seenIds = new Set<string>();

        const pushUnique = (item: ComparableCandidateInput | null) => {
          if (!item || seenIds.has(item.id)) return;
          seenIds.add(item.id);
          merged.push(item);
        };

        for (const rec of found) {
          pushUnique(offlineRecordToCandidate(rec));
        }

        for (const rec of broader) {
          pushUnique(offlineRecordToCandidate(rec));
        }

        if (!cancelled) {
          setOfflineCandidates(merged);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to query offline cadastre');
          setOfflineCandidates([]);
        }
      } finally {
        if (!cancelled) {
          setOfflineLoadedKey(offlinePhaseKey);
          setIsLoadingOffline(false);
        }
      }
    };

    void loadOffline();

    return () => {
      cancelled = true;
    };
  }, [disabled, externalCandidates, lng, lat, suburbQuery, cadastreSearcher, offlinePhaseKey]);

  // Evaluate offline candidates immediately to determine if remote fallback is needed
  const offlineResult = useMemo(
    () =>
      scoreAndFilterComparables(subject, offlineCandidates, {
        radiusKm,
        zoningMatchOnly,
        dateWindowMonths,
        maxResults,
      }),
    [subject, offlineCandidates, radiusKm, zoningMatchOnly, dateWindowMonths, maxResults]
  );

  // Evaluate local candidate coverage at the committed remote radius so live slider drags
  // do not re-trigger Phase 2 remote fetches before the radius is committed.
  const committedLocalWithinRadiusCount = useMemo(() => {
    if (effectiveRemoteRadiusKm === radiusKm) {
      return offlineResult.localWithinRadiusCount;
    }
    return scoreAndFilterComparables(subject, offlineCandidates, {
      radiusKm: effectiveRemoteRadiusKm,
      zoningMatchOnly,
      dateWindowMonths,
      maxResults,
    }).localWithinRadiusCount;
  }, [
    effectiveRemoteRadiusKm,
    radiusKm,
    offlineResult.localWithinRadiusCount,
    subject,
    offlineCandidates,
    zoningMatchOnly,
    dateWindowMonths,
    maxResults,
  ]);

  const needsRemoteFallback =
    committedLocalWithinRadiusCount < MIN_LOCAL_CANDIDATES_BEFORE_REMOTE;
  const hasExplicitRemoteRadius = remoteRadiusKm !== undefined;

  // Phase 2: Non-blocking asynchronous CoCT FeatureServer spatial neighbor fallback
  useEffect(() => {
    if (
      disabled ||
      !enableRemoteFallback ||
      externalCandidates ||
      lng === null ||
      lat === null ||
      isLoadingOffline ||
      offlinePhaseKey === null ||
      offlineLoadedKey !== offlinePhaseKey ||
      !needsRemoteFallback
    ) {
      setIsHydratingRemote(false);
      return;
    }

    const fetcherFn = remoteFetcher ?? (typeof fetch === 'function' ? fetch : undefined);
    if (!fetcherFn) return;

    const controller = new AbortController();
    let cancelled = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const hydrateRemote = async () => {
      if (cancelled || controller.signal.aborted) {
        return;
      }
      setIsHydratingRemote(true);
      try {
        const { neighbors, fromCache } = await querySpatialNeighbors({
          center: [lng, lat],
          radiusMeters: remoteRadiusM,
          signal: controller.signal,
          queryFn: (center, radiusMeters, signal) =>
            fetchCoctSpatialNeighbors(center, radiusMeters, fetcherFn, signal),
        });

        if (cancelled || controller.signal.aborted) {
          return;
        }

        if (!fromCache && neighbors.length > 0) {
          const syncedAt = Date.now();
          const seeds = neighbors
            .map((n) => comparableNeighborToSeed(n, syncedAt))
            .filter((s): s is CadastreSeedInput => s !== null);
          if (seeds.length > 0 && !cancelled && !controller.signal.aborted) {
            void hydrateLiveCadastreRecords(seeds, {
              shardKey: 'comparables-neighbors',
              suburb: suburbQuery,
              syncedAt,
            }).catch(() => {});
          }
        }

        if (!cancelled && !controller.signal.aborted) {
          setRemoteCandidates(neighbors);
        }
      } catch {
        // Non-blocking fallback: keep offline results visible if FeatureServer is unreachable or aborted
      } finally {
        if (!cancelled && !controller.signal.aborted) {
          setIsHydratingRemote(false);
        }
      }
    };

    if (!hasTriggeredRemoteRef.current || hasExplicitRemoteRadius) {
      hasTriggeredRemoteRef.current = true;
      void hydrateRemote();
    } else {
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void hydrateRemote();
      }, REMOTE_FALLBACK_DEBOUNCE_MS);
    }

    return () => {
      cancelled = true;
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
      }
      controller.abort();
    };
  }, [
    disabled,
    enableRemoteFallback,
    externalCandidates,
    lng,
    lat,
    remoteRadiusM,
    hasExplicitRemoteRadius,
    isLoadingOffline,
    offlinePhaseKey,
    offlineLoadedKey,
    needsRemoteFallback,
    remoteFetcher,
    suburbQuery,
  ]);

  // Merge offline + remote candidates and compute final scored results
  const combinedResult = useMemo(() => {
    if (remoteCandidates.length === 0) return offlineResult;
    return scoreAndFilterComparables(subject, [...offlineCandidates, ...remoteCandidates], {
      radiusKm,
      zoningMatchOnly,
      dateWindowMonths,
      maxResults,
    });
  }, [
    offlineResult,
    subject,
    offlineCandidates,
    remoteCandidates,
    radiusKm,
    zoningMatchOnly,
    dateWindowMonths,
    maxResults,
  ]);

  return {
    ...combinedResult,
    isLoadingOffline,
    isHydratingRemote,
    hasValidLocation: validCoords !== null,
    error,
  };
}
