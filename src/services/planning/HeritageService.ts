/**
 * ============================================================
 * FILE: src/services/planning/HeritageService.ts
 * PURPOSE:
 *   Domain spatial evaluation service for City of Cape Town Heritage Protection
 *   Overlay Zones (HPOZ) under the National Heritage Resources Act (Act 25 of 1999)
 *   Section 34 and the City of Cape Town Municipal Planning By-Law (MPBL).
 *
 * RESPONSIBILITIES:
 *   - Evaluate EPSG:4326 parcel coordinates against promulgated CoCT HPOZ polygons
 *   - Determine canonical tri-state verdict model:
 *     'INSIDE_MAPPED_HPOZ' | 'WITHIN_50M_BUFFER' | 'OUTSIDE_MAPPED_EXTENT'
 *     (with backward-compatible 'inside' | 'buffer_50m' | 'clear' | 'unknown' legacyStatus)
 *   - Evaluate Section 34 NHRA 60-year structure demolition protection with
 *     user-entered construction year fallback (source: 'user-entered')
 *   - Enforce non-negotiable safe-harbor notices (Outside mapped HPOZ is not heritage-clear)
 *   - Safely handle null, uninitialized, or Null Island [0, 0] coordinates with 'UNKNOWN_COVERAGE'
 *   - Provide GeoJSON accessor utilities for mapping and export pipelines
 *   - Expose Express route handler handleHeritageRequest for GET /api/planning/heritage/:parcelId
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by RightDetailDrawer, PropertyOverviewCard,
 *   DevelopmentRightsCard, MapLayerRegistry, server.ts planning routes,
 *   and Dossier/Planning Due Diligence modules.
 *
 * KEY ELEMENTS:
 *   - HeritageVerdict (type)
 *   - StructureAgeEvaluation (interface)
 *   - HeritageStatusResult (interface)
 *   - HeritageCheckOptions (interface)
 *   - HeritageService.checkHeritageStatus(lngLat, options?)
 *   - HeritageService.evaluateHeritage(lngLat, options?)
 *   - HeritageService.getHeritageBoundariesGeoJson()
 *   - HeritageService.getAllHeritageZones()
 *   - handleHeritageRequest(req, res, deps?)
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon
 *   - @turf/point-to-polygon-distance
 *   - @turf/helpers
 *   - @/data/coctHeritageBoundaries
 *
 * DATA FLOW:
 *   Input:
 *     Parcel coordinates [lng, lat] or { lat, lng } in EPSG:4326
 *     Optional HeritageCheckOptions (yearBuilt, structureAgeYears, source)
 *   Output:
 *     HeritageStatusResult (verdict, status, zoneName, grade, permitRequired, advisoryReview, section34)
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Initial creation for Planning Scheme & Heritage Spatial Register Package (Task 1).
 *   - 2026-12-06 (Beyond Limits Cycle 2): Extracted pure spatial evaluator & live ODP_SPLIT_3
 *     (DATA-022) HPOZ adapter into hpozLiveAdapter.ts; added checkHeritageStatusLive()
 *     with TTL caching and fail-soft fallback to static promulgated boundaries.
 *
 * AI AGENT NOTES:
 *   - Coordinate order is strictly [longitude, latitude] (WGS84).
 *   - Never throws on invalid or uninitialized coordinates.
 *   - Never claims a parcel is "Clear" of heritage constraints — Section 34 applies province-wide.
 * ============================================================
 */

import type { FeatureCollection, Polygon } from 'geojson';
import {
  COCT_HERITAGE_BOUNDARIES,
  HeritageZoneFeature,
  HeritageZoneProperties,
} from '@/data/coctHeritageBoundaries';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
import {
  STATIC_HERITAGE_DATASET_ID,
  STATIC_HERITAGE_DATASET_VERSION_DATE,
  evaluateHeritageAgainstFeatures,
  evaluateHeritageLive,
  evaluateSection34 as evaluateSection34Shared,
  normalizeStaticHpozFeatures,
  type HeritageCheckOptions,
  type HeritageDataSource,
  type HeritageStatusResult,
  type HeritageVerdict,
  type HpozLiveDeps,
  type StructureAgeEvaluation,
} from './hpozLiveAdapter';
import {
  evaluateErfHeritageGradingLive,
  type CoctHeritageGrade,
  type ErfHeritageGradingResult,
  type ErfHeritageGradingStatus,
  type HeritageInventoryDeps,
} from './heritageInventoryAdapter';

export type {
  CoctHeritageGrade,
  ErfHeritageGradingResult,
  ErfHeritageGradingStatus,
  HeritageCheckOptions,
  HeritageDataSource,
  HeritageInventoryDeps,
  HeritageStatusResult,
  HeritageVerdict,
  HpozLiveDeps,
  StructureAgeEvaluation,
};

export class HeritageService {
  public static readonly DATASET_ID = STATIC_HERITAGE_DATASET_ID;
  public static readonly DATASET_VERSION_DATE = STATIC_HERITAGE_DATASET_VERSION_DATE;

  /**
   * Evaluates Section 34 NHRA structure age criteria based on user-entered year or age.
   */
  public static evaluateSection34(options?: HeritageCheckOptions): StructureAgeEvaluation {
    return evaluateSection34Shared(options);
  }

  /**
   * Evaluates whether a given [longitude, latitude] coordinate or { lat, lng } object
   * is within a promulgated City of Cape Town Heritage Protection Overlay Zone (HPOZ),
   * within a 50m visual advisory buffer, or outside the mapped extent.
   *
   * Enforces EPSG:4326, guards against Null Island [0, 0], and never throws on bad inputs.
   */
  public static checkHeritageStatus(
    lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
    options?: HeritageCheckOptions
  ): HeritageStatusResult {
    const nowDate = new Date();
    return evaluateHeritageAgainstFeatures(
      lngLat,
      normalizeStaticHpozFeatures(),
      options,
      {
        datasetId: HeritageService.DATASET_ID,
        datasetVersionDate: HeritageService.DATASET_VERSION_DATE,
        retrievedAt: nowDate.toISOString(),
        dataSource: 'cct-hpoz-static-seed',
      },
      nowDate
    );
  }

  /**
   * Async live evaluation against CoCT ODP_SPLIT_3 / FeatureServer / 3 (DATA-022)
   * and individual-erf Heritage Inventory Grading ODP_SPLIT_3 / FeatureServer / 2 (DATA-031)
   * with bounded TTL cache and honest fallback to static promulgated boundaries / unavailable grading.
   */
  public static async checkHeritageStatusLive(
    lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
    options?: HeritageCheckOptions,
    deps?: HpozLiveDeps & { inventoryDeps?: HeritageInventoryDeps }
  ): Promise<HeritageStatusResult> {
    const [hpozResult, erfGrading] = await Promise.all([
      evaluateHeritageLive(lngLat, options, deps),
      evaluateErfHeritageGradingLive(lngLat, {
        fetchImpl: deps?.inventoryDeps?.fetchImpl ?? deps?.fetchImpl,
        now: deps?.inventoryDeps?.now ?? deps?.now,
        timeoutMs: deps?.inventoryDeps?.timeoutMs ?? deps?.timeoutMs,
        endpoint: deps?.inventoryDeps?.endpoint,
        bypassCache: deps?.inventoryDeps?.bypassCache ?? deps?.bypassCache,
      }),
    ]);

    return {
      ...hpozResult,
      erfGrading,
    };
  }

  /**
   * Async live evaluation of individual-erf CoCT Heritage Inventory Grading
   * (Grade I, II, IIIA, IIIB, IIIC) from ODP_SPLIT_3 / FeatureServer / 2 (DATA-031).
   */
  public static async checkErfGradingLive(
    lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
    deps?: HeritageInventoryDeps
  ): Promise<ErfHeritageGradingResult> {
    return evaluateErfHeritageGradingLive(lngLat, deps);
  }

  /**
   * Alias for checkHeritageStatus providing semantic alignment with evaluation APIs.
   */
  public static evaluateHeritage(
    lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
    options?: HeritageCheckOptions
  ): HeritageStatusResult {
    return HeritageService.checkHeritageStatus(lngLat, options);
  }

  /**
   * Returns the complete Promulgated CoCT Heritage Boundaries GeoJSON FeatureCollection.
   */
  public static getHeritageBoundariesGeoJson(): FeatureCollection<Polygon, HeritageZoneProperties> {
    return COCT_HERITAGE_BOUNDARIES;
  }

  /**
   * Returns an array of all promulgated HPOZ features.
   */
  public static getAllHeritageZones(): HeritageZoneFeature[] {
    return COCT_HERITAGE_BOUNDARIES.features;
  }
}

/**
 * Dependency injection interface for testing handleHeritageRequest.
 */
export interface HeritageRouteDeps {
  parcelsStore?: Array<{
    id: string;
    erfNumber?: string;
    center?: { lng: number; lat: number };
    centroidLng?: number;
    centroidLat?: number;
    lngLat?: [number, number];
    properties?: Record<string, any>;
  }>;
  verifyToken?: (token: string) => Promise<{ uid: string; [key: string]: any }>;
  fetchImpl?: typeof fetch;
  live?: boolean;
}

const PLANNING_ID_RE = /^[A-Za-z0-9][A-Za-z0-9\-_:.]{0,127}$/;

/**
 * Canonical Express Route Handler for GET /api/planning/heritage/:parcelId (and /api/planning/heritage)
 */
export async function handleHeritageRequest(
  req: {
    params?: { parcelId?: string; id?: string };
    query?: {
      parcelId?: string;
      id?: string;
      lng?: string | number;
      lat?: string | number;
      yearBuilt?: string | number;
      structureAgeYears?: string | number;
    };
    headers?: Record<string, string | string[] | undefined>;
    user?: any;
    auth?: any;
  },
  res: {
    status: (code: number) => any;
    json: (data: any) => any;
  },
  deps?: HeritageRouteDeps
): Promise<void> {
  // 1. Authentication Check (fail-closed)
  const authHeader = String(req.headers?.authorization || req.headers?.Authorization || '');
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';

  const middlewareUid =
    (typeof req.user?.uid === 'string' && req.user.uid.trim()) ||
    (typeof req.user?.id === 'string' && req.user.id.trim()) ||
    (typeof req.auth?.decodedToken?.uid === 'string' && req.auth.decodedToken.uid.trim()) ||
    (typeof req.auth?.identity?.uid === 'string' && req.auth.identity.uid.trim()) ||
    null;

  let authenticated = Boolean(middlewareUid);

  if (!authenticated) {
    if (deps?.verifyToken) {
      if (!bearerToken) {
        res.status(401).json({
          success: false,
          error: 'Authentication required: Bearer token missing',
          code: 'UNAUTHENTICATED',
        });
        return;
      }
      try {
        const verified = await deps.verifyToken(bearerToken);
        if (!verified || !verified.uid || typeof verified.uid !== 'string' || !verified.uid.trim()) {
          res.status(401).json({
            success: false,
            error: 'Authentication failed: Invalid identity token',
            code: 'UNAUTHENTICATED',
          });
          return;
        }
        authenticated = true;
      } catch {
        res.status(401).json({
          success: false,
          error: 'Authentication failed: Invalid token',
          code: 'UNAUTHENTICATED',
        });
        return;
      }
    } else {
      res.status(401).json({
        success: false,
        error: 'Authentication required: Bearer token missing or unverified',
        code: 'UNAUTHENTICATED',
      });
      return;
    }
  }

  // 2. Resolve Parcel ID and Coordinates
  const rawParam = req.params?.parcelId || req.params?.id;
  const rawId = Array.isArray(rawParam)
    ? String(rawParam[0] || '')
    : String(rawParam || req.query?.parcelId || req.query?.id || '');

  let lng: number | null = null;
  let lat: number | null = null;

  if (rawId) {
    if (!PLANNING_ID_RE.test(rawId)) {
      res.status(400).json({
        success: false,
        error: 'Invalid parcel id format',
        code: 'INVALID_ID',
      });
      return;
    }

    const store = deps?.parcelsStore || (global as any).CADASTRE_PARCELS_STORE || CADASTRE_PARCELS_STORE || [];
    const cleanId = rawId
      .toLowerCase()
      .trim()
      .replace(/^erf\s*/, '')
      .replace(/^mock-/, '')
      .replace(/^wcgp-/, '');

    const parcel = store.find(
      (p: any) =>
        p.id === rawId ||
        p.erfNumber === rawId ||
        p.erfNumber === cleanId ||
        (typeof p.id === 'string' && p.id.endsWith(cleanId))
    );

    if (parcel) {
      lng =
        parcel.center?.lng ??
        parcel.centroidLng ??
        (Array.isArray(parcel.lngLat) ? parcel.lngLat[0] : null);
      lat =
        parcel.center?.lat ??
        parcel.centroidLat ??
        (Array.isArray(parcel.lngLat) ? parcel.lngLat[1] : null);
    } else if (req.query?.lng === undefined || req.query?.lat === undefined) {
      res.status(404).json({
        success: false,
        error: `Parcel '${rawId}' not found in cadastre store`,
        code: 'PARCEL_NOT_FOUND',
      });
      return;
    }
  }

  // Allow explicit coordinates override in query
  if (req.query?.lng !== undefined && req.query?.lat !== undefined) {
    const qLng = Number(req.query.lng);
    const qLat = Number(req.query.lat);
    if (Number.isFinite(qLng) && Number.isFinite(qLat)) {
      lng = qLng;
      lat = qLat;
    }
  }

  if (lng === null || lat === null) {
    res.status(400).json({
      success: false,
      error: 'Valid parcelId or coordinates [lng, lat] required',
      code: 'MISSING_COORDINATES',
    });
    return;
  }

  // 3. Section 34 options
  const yearBuiltVal = req.query?.yearBuilt;
  const structureAgeVal = req.query?.structureAgeYears;
  const yearBuilt =
    yearBuiltVal !== undefined && yearBuiltVal !== null && yearBuiltVal !== ''
      ? Number(yearBuiltVal)
      : undefined;
  const structureAgeYears =
    structureAgeVal !== undefined && structureAgeVal !== null && structureAgeVal !== ''
      ? Number(structureAgeVal)
      : undefined;

  const heritageOptions: HeritageCheckOptions = {
    yearBuilt: Number.isFinite(yearBuilt) ? yearBuilt : undefined,
    structureAgeYears: Number.isFinite(structureAgeYears) ? structureAgeYears : undefined,
    source: yearBuilt !== undefined ? 'user-entered' : undefined,
  };

  const assessment =
    deps?.live === false
      ? HeritageService.checkHeritageStatus([lng, lat], heritageOptions)
      : await HeritageService.checkHeritageStatusLive([lng, lat], heritageOptions, {
          fetchImpl: deps?.fetchImpl,
          timeoutMs: 12_000,
        });

  res.status(200).json({
    success: true,
    timestamp: new Date().toISOString(),
    parcelId: rawId || null,
    data: assessment,
    assessment,
  });
}
