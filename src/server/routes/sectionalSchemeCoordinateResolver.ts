/**
 * ============================================================
 * FILE: src/server/routes/sectionalSchemeCoordinateResolver.ts
 * PURPOSE:
 *   Cadastre point-in-polygon coordinate resolver and Express handler for
 *   GET /api/schemes/by-coordinate. Resolves an EPSG:4326 [lng, lat] point
 *   to its containing parent erf and returns the caller tenant's persisted
 *   SectionalSchemeRecord.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat], reject [0, 0], and enforce Western Cape bounds.
 *   - Enforce strict tenant isolation: require authenticated tenantId and never
 *     return another tenant's scheme or the reserved 'system' seed to non-system callers.
 *   - Perform point-in-polygon containment against local cadastre polygons
 *     (wcg_provincial_cadastre_seed.json + CADASTRE_PARCELS_STORE) using
 *     @turf/boolean-point-in-polygon.
 *   - Fall back to live CoCT Property FeatureServer point-in-polygon query when
 *     no local polygon contains the coordinate.
 *   - Return HTTP 200 with the matching tenant scheme or HTTP 404 SCHEME_NOT_FOUND
 *     when no scheme exists for that parcel.
 *
 * ARCHITECTURE ROLE:
 *   Server route module mounted by server.ts at GET /api/schemes/by-coordinate
 *   and directly testable without booting the full HTTP server.
 *
 * KEY ELEMENTS:
 *   - resolveSchemeByCoordinate()
 *   - handleSchemeByCoordinateRequest()
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon, @turf/helpers
 *   - ../../db/sectionalTitleRepository
 *   - ../../source_connectors/cctOpenDataClient
 *   - ../../config/cctOpenDataConfig
 *   - ../../data/wcg_provincial_cadastre_seed.json
 *
 * DATA FLOW:
 *   Input:  { lng, lat }, authenticated tenantId, optional injected deps
 *   Output: HTTP 200 { scheme, parentErfId, coordinates, resolutionSource }
 *           or HTTP 404 SCHEME_NOT_FOUND / HTTP 400 / HTTP 403
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Implemented cadastre point-in-polygon scheme resolution to
 *     replace unconditional HTTP 404 SCHEME_RESOLVER_NOT_IMPLEMENTED; migrated
 *     lookup to PostgreSQL-backed ISectionalTitleRepository.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { multiPolygon, point, polygon } from '@turf/helpers';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { SectionalSchemeRecord } from '../../types/sectionalTitle.ts';
import {
  type ISectionalTitleRepository,
  sectionalTitleRepository,
} from '../../db/sectionalTitleRepository.ts';
import {
  CADASTRE_PARCELS_STORE,
  type CadastreParcelRecord,
} from '../../source_connectors/cctOpenDataClient.ts';
import { CCT_OPEN_DATA_CONFIG } from '../../config/cctOpenDataConfig.ts';
import wcgProvincialCadastreSeed from '../../data/wcg_provincial_cadastre_seed.json' with { type: 'json' };

const WC_MIN_LNG = 17.5;
const WC_MAX_LNG = 20.0;
const WC_MIN_LAT = -35.0;
const WC_MAX_LAT = -30.0;
const LIVE_CADASTRE_TIMEOUT_MS = 8_000;

export type CadastrePolygonFeature = Feature<Polygon | MultiPolygon, Record<string, unknown>>;

export interface SchemeCoordinateResolverDeps {
  repository?: Pick<ISectionalTitleRepository, 'getSchemeByParentErf'>;
  cadastreFeatures?: CadastrePolygonFeature[];
  parcelsStore?: CadastreParcelRecord[];
  fetchImpl?: typeof fetch;
  allowLiveCadastreFallback?: boolean;
  parcelsEndpoint?: string;
}

export interface SchemeCoordinateResolution {
  scheme: SectionalSchemeRecord | null;
  parentErfId: string | null;
  resolutionSource: 'local-cadastre-seed' | 'cadastre-parcels-store' | 'live-coct-cadastre' | 'none';
}

function extractCandidateKeys(props: Record<string, unknown> | null | undefined): string[] {
  if (!props || typeof props !== 'object') return [];
  const rawValues = [
    props.PRCL_KEY,
    props.prcl_key,
    props.SG26_CODE,
    props.sg26Code,
    props.SG21_CODE,
    props.sg21Code,
    props.parentErfId,
    props.id,
    props.ERF_NO,
    props.erfNumber,
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of rawValues) {
    if (val === null || val === undefined) continue;
    const text = String(val).trim();
    if (!text) continue;
    const upper = text.toUpperCase();
    if (!seen.has(upper)) {
      seen.add(upper);
      out.push(text);
    }
  }
  return out;
}

function getDefaultCadastreFeatures(): CadastrePolygonFeature[] {
  const fc = wcgProvincialCadastreSeed as unknown as FeatureCollection;
  if (!fc || !Array.isArray(fc.features)) return [];
  return fc.features.filter(
    (f): f is CadastrePolygonFeature =>
      Boolean(f?.geometry) &&
      (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon')
  );
}

function findMatchingKeysInFeatures(
  lng: number,
  lat: number,
  features: CadastrePolygonFeature[]
): string[] {
  const pt = point([lng, lat]);
  for (const feature of features) {
    try {
      const geom = feature.geometry;
      const contains =
        geom.type === 'Polygon'
          ? booleanPointInPolygon(pt, polygon(geom.coordinates))
          : booleanPointInPolygon(pt, multiPolygon(geom.coordinates));
      if (contains) {
        return extractCandidateKeys(feature.properties);
      }
    } catch {
      // Skip malformed polygon geometries
    }
  }
  return [];
}

function findMatchingKeysInParcelsStore(
  lng: number,
  lat: number,
  parcels: CadastreParcelRecord[]
): string[] {
  const pt = point([lng, lat]);
  for (const parcel of parcels) {
    if (!Array.isArray(parcel.coordinates) || parcel.coordinates.length === 0) continue;
    try {
      if (booleanPointInPolygon(pt, polygon(parcel.coordinates))) {
        return extractCandidateKeys({
          id: parcel.id,
          erfNumber: parcel.erfNumber,
        });
      }
    } catch {
      // Skip malformed parcel polygon
    }
  }
  return [];
}

async function queryLiveCoctCadastreKeys(
  lng: number,
  lat: number,
  deps: SchemeCoordinateResolverDeps
): Promise<string[]> {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') return [];

  const endpoint = `${deps.parcelsEndpoint ?? CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query`;
  const params = new URLSearchParams({
    geometry: `${lng},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'PRCL_KEY,SG26_CODE,SG21_CODE,ERF_NO,OBJECTID',
    returnGeometry: 'false',
    resultRecordCount: '5',
    f: 'json',
  });

  try {
    const response = await fetchImpl(`${endpoint}?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(LIVE_CADASTRE_TIMEOUT_MS),
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as {
      features?: Array<{ attributes?: Record<string, unknown> }>;
    };
    if (!Array.isArray(payload?.features) || payload.features.length === 0) {
      return [];
    }
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const feature of payload.features) {
      for (const key of extractCandidateKeys(feature.attributes)) {
        const upper = key.toUpperCase();
        if (!seen.has(upper)) {
          seen.add(upper);
          keys.push(key);
        }
      }
    }
    return keys;
  } catch {
    return [];
  }
}

async function lookupTenantSchemeByKeys(
  repository: Pick<ISectionalTitleRepository, 'getSchemeByParentErf'>,
  keys: string[],
  tenantId: string
): Promise<{ scheme: SectionalSchemeRecord; matchedKey: string } | null> {
  for (const key of keys) {
    const scheme = await repository.getSchemeByParentErf(key, tenantId);
    if (scheme && scheme.tenantId === tenantId) {
      return { scheme, matchedKey: key };
    }
  }
  return null;
}

/**
 * Resolve a coordinate [lng, lat] (EPSG:4326) to the caller tenant's persisted
 * sectional title scheme via cadastre point-in-polygon lookup.
 */
export async function resolveSchemeByCoordinate(
  lng: number,
  lat: number,
  tenantId: string,
  deps: SchemeCoordinateResolverDeps = {}
): Promise<SchemeCoordinateResolution> {
  const repository = deps.repository ?? sectionalTitleRepository;
  const cleanTenant = tenantId.trim();
  if (!cleanTenant) {
    return { scheme: null, parentErfId: null, resolutionSource: 'none' };
  }

  // 1. Local WCG provincial cadastre polygons
  const localFeatures = deps.cadastreFeatures ?? getDefaultCadastreFeatures();
  const seedKeys = findMatchingKeysInFeatures(lng, lat, localFeatures);
  if (seedKeys.length > 0) {
    const match = await lookupTenantSchemeByKeys(repository, seedKeys, cleanTenant);
    if (match) {
      return {
        scheme: match.scheme,
        parentErfId: match.matchedKey,
        resolutionSource: 'local-cadastre-seed',
      };
    }
  }

  // 2. Local CADASTRE_PARCELS_STORE polygons
  const parcels = deps.parcelsStore ?? CADASTRE_PARCELS_STORE;
  const parcelKeys = findMatchingKeysInParcelsStore(lng, lat, parcels);
  if (parcelKeys.length > 0) {
    const match = await lookupTenantSchemeByKeys(repository, parcelKeys, cleanTenant);
    if (match) {
      return {
        scheme: match.scheme,
        parentErfId: match.matchedKey,
        resolutionSource: 'cadastre-parcels-store',
      };
    }
  }

  // 3. Optional live CoCT Property FeatureServer point-in-polygon fallback
  if (deps.allowLiveCadastreFallback !== false) {
    const liveKeys = await queryLiveCoctCadastreKeys(lng, lat, deps);
    if (liveKeys.length > 0) {
      const match = await lookupTenantSchemeByKeys(repository, liveKeys, cleanTenant);
      if (match) {
        return {
          scheme: match.scheme,
          parentErfId: match.matchedKey,
          resolutionSource: 'live-coct-cadastre',
        };
      }
      return {
        scheme: null,
        parentErfId: liveKeys[0],
        resolutionSource: 'live-coct-cadastre',
      };
    }
  }

  const resolvedErf = seedKeys[0] ?? parcelKeys[0] ?? null;
  const source =
    seedKeys.length > 0
      ? 'local-cadastre-seed'
      : parcelKeys.length > 0
        ? 'cadastre-parcels-store'
        : 'none';

  return {
    scheme: null,
    parentErfId: resolvedErf,
    resolutionSource: source,
  };
}

export interface SchemeCoordinateResponseLike {
  status: (code: number) => SchemeCoordinateResponseLike;
  json: (data: unknown) => unknown;
}

/**
 * Express route handler for GET /api/schemes/by-coordinate.
 */
export async function handleSchemeByCoordinateRequest(
  req: {
    query?: { lng?: unknown; lat?: unknown };
    auth?: { identity?: { tenantId?: string; role?: string; isSuperAdmin?: boolean } };
  },
  res: SchemeCoordinateResponseLike,
  deps: SchemeCoordinateResolverDeps = {}
): Promise<unknown> {
  const lng = req.query?.lng;
  const lat = req.query?.lat;

  if (lng === undefined || lat === undefined || lng === '' || lat === '') {
    return res.status(400).json({
      error: 'Coordinates lng and lat are required',
      code: 'MISSING_COORDINATES',
    });
  }

  const numLng = Number(lng);
  const numLat = Number(lat);

  if (!Number.isFinite(numLng) || !Number.isFinite(numLat)) {
    return res.status(400).json({
      error: 'Coordinates lng and lat must be valid numbers',
      code: 'INVALID_COORDINATES',
    });
  }

  if (numLng === 0 && numLat === 0) {
    return res.status(400).json({
      error: 'Spatial operations cannot be anchored on origin [0,0]',
      code: 'NULL_ISLAND_REJECTED',
    });
  }

  if (
    numLng < WC_MIN_LNG ||
    numLng > WC_MAX_LNG ||
    numLat < WC_MIN_LAT ||
    numLat > WC_MAX_LAT
  ) {
    return res.status(400).json({
      error: 'Coordinates outside Western Cape bounds',
      code: 'OUT_OF_BOUNDS',
    });
  }

  const userTenant = String(req.auth?.identity?.tenantId ?? '').trim();
  if (!userTenant || userTenant === 'system') {
    return res.status(403).json({
      error: 'A valid tenant context is required for sectional scheme coordinate lookup',
      code: 'TENANT_REQUIRED',
    });
  }

  const resolution = await resolveSchemeByCoordinate(numLng, numLat, userTenant, deps);

  if (!resolution.scheme) {
    return res.status(404).json({
      error: 'No sectional title scheme found for the parcel at the specified coordinate',
      code: 'SCHEME_NOT_FOUND',
      coordinates: [numLng, numLat],
      parentErfId: resolution.parentErfId,
    });
  }

  return res.status(200).json({
    scheme: resolution.scheme,
    parentErfId: resolution.parentErfId,
    coordinates: [numLng, numLat],
    resolutionSource: resolution.resolutionSource,
  });
}
