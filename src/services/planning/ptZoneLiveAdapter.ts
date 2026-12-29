/**
 * ============================================================
 * FILE: src/services/planning/ptZoneLiveAdapter.ts
 * PURPOSE:
 *   Pure-TypeScript live City of Cape Town Public Transport Areas (PT1/PT2)
 *   spatial lookup adapter with bounded TTL caching, EPSG:4326 coordinate
 *   validation, and fail-closed unknown-coverage fallback.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [longitude, latitude] and reject [0, 0] before lookup
 *   - Query live CoCT Public Transport Areas ArcGIS FeatureServer with timeout
 *     and response byte-size guards
 *   - Cache normalized Polygon/MultiPolygon features in memory with bounded TTL
 *   - Resolve Standard, PT1, PT2, or fail-closed unknown coverage without ever
 *     assuming PT2 zero-parking relief on upstream failure
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS spatial domain adapter consumed by SsruComplianceService,
 *   planningWorkspaceRoutes.ts, and Studio 12. Must remain free of Express,
 *   Firebase, and browser DOM imports.
 *
 * KEY ELEMENTS:
 *   - COCT_PT_ZONES_URL
 *   - PtZoneClassification, PtZoneLookupResult, PtZoneLiveDeps
 *   - parseLivePtZoneGeoJson(), evaluatePtZoneAgainstFeatures()
 *   - fetchLivePtZoneFeatures(), evaluatePtZoneLive(), clearLivePtZoneCache()
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon, @turf/helpers
 *   - ../../utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input:  [longitude, latitude] | { lat, lng }, optional PtZoneLiveDeps
 *   Output: PtZoneLookupResult with zone, coverageStatus, provenance, and fallback reason
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for CoCT SSRU & Micro-Developer Fast-Track Studio.
 *
 * AI AGENT NOTES:
 *   - Coordinate order is strictly [longitude, latitude] (EPSG:4326).
 *   - Missing or unreachable PT1/PT2 overlay data MUST fail closed to 'unknown'
 *     and never assume zero-parking PT2 relief.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { multiPolygon, point, polygon } from '@turf/helpers';
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';

export const COCT_PT_ZONES_URL =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/11/query';

export const LIVE_PT_DATASET_ID = 'coct-pt-areas-live';

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 4_000_000;
const CACHE_TTL_MS = 15 * 60 * 1000;

export type PtZoneClassification = 'Standard' | 'PT1' | 'PT2' | 'unknown';
export type PtCoverageStatus = 'verified' | 'unknown';
export type PtZoneDataSource = 'coct-pt-areas-live' | 'unavailable';

export interface NormalizedPtZoneProperties {
  zoneId: string;
  ptZone: 'PT1' | 'PT2';
  zoneLabel: string;
  areaName: string | null;
  gazetteReference: string | null;
}

export type NormalizedPtZoneFeature = Feature<Polygon | MultiPolygon, NormalizedPtZoneProperties>;

export interface PtZoneLookupResult {
  zone: PtZoneClassification;
  coverageStatus: PtCoverageStatus;
  parkingWaiverVerified: boolean;
  zoneId: string | null;
  zoneLabel: string | null;
  areaName: string | null;
  gazetteReference: string | null;
  dataSource: PtZoneDataSource;
  datasetId: string;
  retrievedAt: string;
  provenanceNote: string;
  liveFallbackReason: string | null;
}

export interface PtZoneLiveDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  endpoint?: string;
  bypassCache?: boolean;
}

interface PtZoneCacheEntry {
  features: NormalizedPtZoneFeature[];
  fetchedAtMs: number;
  retrievedAtIso: string;
}

let ptZoneCache: PtZoneCacheEntry | null = null;

export function clearLivePtZoneCache(): void {
  ptZoneCache = null;
}

function cleanStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function normalizePtZoneClass(raw: unknown): 'PT1' | 'PT2' | null {
  const s = cleanStr(raw)?.toUpperCase();
  if (!s) return null;
  if (s === 'PT2' || s.includes('PT 2') || s.includes('PT-2') || s.includes('PT2')) {
    return 'PT2';
  }
  if (s === 'PT1' || s.includes('PT 1') || s.includes('PT-1') || s.includes('PT1')) {
    return 'PT1';
  }
  return null;
}

function isValidRing(ring: Position[]): boolean {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  for (const pt of ring) {
    if (!Array.isArray(pt) || pt.length < 2) return false;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
    if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
    if (Math.abs(lng) < 1e-4 && Math.abs(lat) < 1e-4) return false;
  }
  return true;
}

function isValidGeometry(geom: unknown): geom is Polygon | MultiPolygon {
  if (!geom || typeof geom !== 'object') return false;
  const g = geom as { type?: string; coordinates?: unknown };
  if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
    return g.coordinates.length > 0 && g.coordinates.every((r) => isValidRing(r as Position[]));
  }
  if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
    return (
      g.coordinates.length > 0 &&
      g.coordinates.every(
        (poly) =>
          Array.isArray(poly) &&
          poly.length > 0 &&
          poly.every((r) => isValidRing(r as Position[]))
      )
    );
  }
  return false;
}

export function parseLivePtZoneGeoJson(raw: unknown): NormalizedPtZoneFeature[] {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid Public Transport Area GeoJSON payload');
  }
  const fc = raw as FeatureCollection;
  if (!Array.isArray(fc.features)) {
    throw new Error('Public Transport Area GeoJSON payload missing features array');
  }

  const out: NormalizedPtZoneFeature[] = [];
  for (let i = 0; i < fc.features.length; i++) {
    const f = fc.features[i];
    if (!f || !isValidGeometry(f.geometry)) continue;
    const p = (f.properties ?? {}) as Record<string, unknown>;

    const ptZone =
      normalizePtZoneClass(p.PT_ZONE) ??
      normalizePtZoneClass(p.PT_AREA) ??
      normalizePtZoneClass(p.ZONE) ??
      normalizePtZoneClass(p.TYPE) ??
      normalizePtZoneClass(p.NAME);
    if (!ptZone) continue;

    const objectId = cleanStr(p.OBJECTID) ?? String(i + 1);
    const areaName =
      cleanStr(p.AREA_NAME) ??
      cleanStr(p.CORRIDOR) ??
      cleanStr(p.NAME) ??
      null;
    const gazetteReference =
      cleanStr(p.GZT_NMBR) ??
      cleanStr(p.GAZETTE) ??
      'CoCT DMS 2015 Public Transport Areas Overlay';

    out.push({
      type: 'Feature',
      id: `coct-pt-${ptZone.toLowerCase()}-${objectId}`,
      properties: {
        zoneId: `coct-pt-${ptZone.toLowerCase()}-${objectId}`,
        ptZone,
        zoneLabel:
          ptZone === 'PT2'
            ? 'PT2 — Zero Minimum Off-Street Parking Zone'
            : 'PT1 — Reduced Off-Street Parking Zone',
        areaName,
        gazetteReference,
      },
      geometry: f.geometry,
    });
  }

  return out;
}

function pointInsideFeature(
  evalPt: ReturnType<typeof point>,
  geom: Polygon | MultiPolygon
): boolean {
  if (geom.type === 'Polygon') {
    return booleanPointInPolygon(evalPt, polygon(geom.coordinates));
  }
  return booleanPointInPolygon(evalPt, multiPolygon(geom.coordinates));
}

function buildUnknownResult(
  retrievedAt: string,
  reason: string,
  provenanceNote: string
): PtZoneLookupResult {
  return {
    zone: 'unknown',
    coverageStatus: 'unknown',
    parkingWaiverVerified: false,
    zoneId: null,
    zoneLabel: 'Unverified — Standard Parking Assumed (Fail-Closed)',
    areaName: null,
    gazetteReference: null,
    dataSource: 'unavailable',
    datasetId: LIVE_PT_DATASET_ID,
    retrievedAt,
    provenanceNote,
    liveFallbackReason: reason,
  };
}

export function evaluatePtZoneAgainstFeatures(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  features: NormalizedPtZoneFeature[],
  retrievedAt: string
): PtZoneLookupResult {
  const coords = extractValidLngLat(lngLat, NULL_ISLAND_EPSILON_1E4);
  if (!coords) {
    return buildUnknownResult(
      retrievedAt,
      'Invalid or uninitialized [0, 0] EPSG:4326 coordinates',
      'Coordinates are outside valid EPSG:4326 bounds or uninitialized [0, 0]. PT1/PT2 parking relief cannot be verified; Standard parking requirements apply until verified.'
    );
  }

  if (features.length === 0) {
    return buildUnknownResult(
      retrievedAt,
      'No valid PT1/PT2 overlay polygons loaded',
      'CoCT Public Transport Area overlay polygons are unavailable. Failing closed to unknown coverage — do not assume PT2 parking relief.'
    );
  }

  try {
    const evalPt = point(coords);

    // Check PT2 first in case of overlapping corridor buffers, then PT1
    let matchedPt1: NormalizedPtZoneFeature | null = null;
    for (const feature of features) {
      if (pointInsideFeature(evalPt, feature.geometry)) {
        if (feature.properties.ptZone === 'PT2') {
          return {
            zone: 'PT2',
            coverageStatus: 'verified',
            parkingWaiverVerified: true,
            zoneId: feature.properties.zoneId,
            zoneLabel: feature.properties.zoneLabel,
            areaName: feature.properties.areaName,
            gazetteReference: feature.properties.gazetteReference,
            dataSource: 'coct-pt-areas-live',
            datasetId: LIVE_PT_DATASET_ID,
            retrievedAt,
            provenanceNote: `Verified inside CoCT PT2 Public Transport Area${feature.properties.areaName ? ` (${feature.properties.areaName})` : ''}. Zero minimum off-street parking waiver applies under DMS Table 13, subject to City of Cape Town plan approval.`,
            liveFallbackReason: null,
          };
        }
        if (!matchedPt1) {
          matchedPt1 = feature;
        }
      }
    }

    if (matchedPt1) {
      return {
        zone: 'PT1',
        coverageStatus: 'verified',
        parkingWaiverVerified: true,
        zoneId: matchedPt1.properties.zoneId,
        zoneLabel: matchedPt1.properties.zoneLabel,
        areaName: matchedPt1.properties.areaName,
        gazetteReference: matchedPt1.properties.gazetteReference,
        dataSource: 'coct-pt-areas-live',
        datasetId: LIVE_PT_DATASET_ID,
        retrievedAt,
        provenanceNote: `Verified inside CoCT PT1 Public Transport Area${matchedPt1.properties.areaName ? ` (${matchedPt1.properties.areaName})` : ''}. Reduced off-street parking ratios apply under DMS Table 13, subject to City of Cape Town confirmation.`,
        liveFallbackReason: null,
      };
    }

    return {
      zone: 'Standard',
      coverageStatus: 'verified',
      parkingWaiverVerified: true,
      zoneId: null,
      zoneLabel: 'Standard Parking Area (Outside PT1/PT2)',
      areaName: null,
      gazetteReference: 'CoCT DMS 2015 Table 13 Standard Parking Schedule',
      dataSource: 'coct-pt-areas-live',
      datasetId: LIVE_PT_DATASET_ID,
      retrievedAt,
      provenanceNote:
        'Verified outside mapped CoCT PT1 and PT2 Public Transport Areas. Standard DMS Table 13 off-street parking ratios apply unless a formal Section 42(b) parking departure is approved.',
      liveFallbackReason: null,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return buildUnknownResult(
      retrievedAt,
      reason,
      'PT1/PT2 spatial evaluation encountered a geometry error and failed closed to unknown coverage.'
    );
  }
}

export async function fetchLivePtZoneFeatures(
  deps: PtZoneLiveDeps = {}
): Promise<{ features: NormalizedPtZoneFeature[]; retrievedAt: string }> {
  const nowFn = deps.now ?? (() => new Date());
  const nowDate = nowFn();
  const nowMs = nowDate.getTime();

  if (
    !deps.bypassCache &&
    !deps.endpoint &&
    ptZoneCache &&
    nowMs - ptZoneCache.fetchedAtMs < CACHE_TTL_MS
  ) {
    return { features: ptZoneCache.features, retrievedAt: ptZoneCache.retrievedAtIso };
  }

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is not available for live PT1/PT2 query');
  }

  const baseUrl = deps.endpoint ?? COCT_PT_ZONES_URL;
  const params = new URLSearchParams({
    where: '1=1',
    outFields: '*',
    returnGeometry: 'true',
    outSR: '4326',
    geometryPrecision: '6',
    f: 'geojson',
  });

  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const res = await fetchImpl(`${baseUrl}?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/geo+json, application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    throw new Error(`CoCT PT1/PT2 live upstream HTTP ${res.status}`);
  }

  const rawText = await res.text();
  if (rawText.length > MAX_RESPONSE_BYTES) {
    throw new Error('CoCT PT1/PT2 live response exceeded size budget');
  }

  const parsed = JSON.parse(rawText);
  const features = parseLivePtZoneGeoJson(parsed);
  if (features.length === 0) {
    throw new Error('CoCT PT1/PT2 live endpoint returned zero valid polygons');
  }

  const retrievedAt = nowDate.toISOString();
  if (!deps.endpoint) {
    ptZoneCache = {
      features,
      fetchedAtMs: nowMs,
      retrievedAtIso: retrievedAt,
    };
  }

  return { features, retrievedAt };
}

export async function evaluatePtZoneLive(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  deps: PtZoneLiveDeps = {}
): Promise<PtZoneLookupResult> {
  const nowFn = deps.now ?? (() => new Date());
  const nowIso = nowFn().toISOString();

  // Strictly reject invalid or [0, 0] coordinates BEFORE any network call
  const coords = extractValidLngLat(lngLat, NULL_ISLAND_EPSILON_1E4);
  if (!coords) {
    return buildUnknownResult(
      nowIso,
      'Invalid or uninitialized [0, 0] EPSG:4326 coordinates',
      'Coordinates are outside valid EPSG:4326 bounds or uninitialized [0, 0]. Spatial PT1/PT2 lookup was skipped; Standard parking requirements apply until verified.'
    );
  }

  try {
    const { features, retrievedAt } = await fetchLivePtZoneFeatures(deps);
    return evaluatePtZoneAgainstFeatures(coords, features, retrievedAt);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return buildUnknownResult(
      nowIso,
      reason,
      'Live CoCT Public Transport Area (PT1/PT2) overlay is unreachable. Failed closed to unknown coverage — parking waivers are unverified and Standard parking is assumed unless manually tested.'
    );
  }
}
