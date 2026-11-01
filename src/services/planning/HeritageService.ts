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
 *   - 2026-11-01 (PBI-013 Phase 1): Refactored to output canonical tri-state verdict model
 *     (INSIDE_MAPPED_HPOZ, WITHIN_50M_BUFFER, OUTSIDE_MAPPED_EXTENT), Section 34 NHRA user-entered
 *     construction year evaluation (source: 'user-entered'), and mounted Express route handler.
 *
 * AI AGENT NOTES:
 *   - Coordinate order is strictly [longitude, latitude] (WGS84).
 *   - Never throws on invalid or uninitialized coordinates.
 *   - Never claims a parcel is "Clear" of heritage constraints — Section 34 applies province-wide.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { point, polygon } from '@turf/helpers';
import type { FeatureCollection, Polygon } from 'geojson';
import {
  COCT_HERITAGE_BOUNDARIES,
  HeritageZoneFeature,
  HeritageZoneProperties,
} from '@/data/coctHeritageBoundaries';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';

export type HeritageVerdict =
  | 'INSIDE_MAPPED_HPOZ'
  | 'WITHIN_50M_BUFFER'
  | 'OUTSIDE_MAPPED_EXTENT'
  | 'UNKNOWN_COVERAGE'
  | 'REVIEW_REQUIRED';

export interface StructureAgeEvaluation {
  yearBuilt: number | null;
  ageYears: number | null;
  isStructureAge60Plus: boolean | null;
  source: 'user-entered' | 'unverified' | 'official';
  section34Triggered: boolean;
  advisoryNotice: string;
}

export interface HeritageCheckOptions {
  yearBuilt?: number | null;
  structureAgeYears?: number | null;
  source?: 'user-entered' | 'unverified' | 'official';
}

export type HeritageVerdict =
  | 'INSIDE_MAPPED_HPOZ'
  | 'WITHIN_50M_BUFFER'
  | 'OUTSIDE_MAPPED_EXTENT'
  | 'UNKNOWN_COVERAGE'
  | 'REVIEW_REQUIRED';

export interface StructureAgeEvaluation {
  yearBuilt: number | null;
  ageYears: number | null;
  isStructureAge60Plus: boolean | null;
  source: 'user-entered' | 'unverified' | 'official';
  section34Triggered: boolean;
  advisoryNotice: string;
}

export interface HeritageCheckOptions {
  yearBuilt?: number | null;
  structureAgeYears?: number | null;
  source?: 'user-entered' | 'unverified' | 'official';
}

export interface HeritageStatusResult {
  /** Canonical tri-state verdict model (QDR-083) */
  verdict: HeritageVerdict;
  /** Legacy status for backwards compatibility: 'inside' | 'buffer_50m' | 'clear' | 'unknown' */
  status: 'inside' | 'buffer_50m' | 'clear' | 'unknown';
  zoneId: string | null;
  zoneName: string | null;
  grade: string | null;
  protectionTier: 'National' | 'Provincial' | 'Local' | null;
  permitRequired: boolean;
  advisoryReview: boolean;
  distanceMeters: number;
  provenanceNote: string;
  proclamationGazette: string | null;
  /** Section 34 NHRA general 60-year structure protection evaluation */
  section34: StructureAgeEvaluation;
  /** Convenience fields for downstream consumers */
  isStructureAge60Plus: boolean | null;
  structureAgeYears: number | null;
  datasetId: string;
  datasetVersionDate: string;
  retrievedAt: string;
}

export class HeritageService {
  public static readonly DATASET_ID = 'cct-heritage-overlay-v1';
  public static readonly DATASET_VERSION_DATE = '2025-06-30';

  /**
   * Evaluates Section 34 NHRA structure age criteria based on user-entered year or age.
   */
  public static evaluateSection34(options?: HeritageCheckOptions): StructureAgeEvaluation {
    const currentYear = new Date().getFullYear();
    let yearBuilt: number | null = null;
    let ageYears: number | null = null;
    let isStructureAge60Plus: boolean | null = null;
    let source: 'user-entered' | 'unverified' | 'official' = 'unverified';
    let section34Triggered = false;
    let advisoryNotice: string;

    const rawYear =
      options?.yearBuilt !== undefined && options.yearBuilt !== null && Number.isFinite(options.yearBuilt)
        ? Math.floor(Number(options.yearBuilt))
        : null;

    const rawAge =
      options?.structureAgeYears !== undefined &&
      options.structureAgeYears !== null &&
      Number.isFinite(options.structureAgeYears)
        ? Math.floor(Number(options.structureAgeYears))
        : null;

    if (rawYear !== null && rawYear > 0 && rawYear <= currentYear) {
      yearBuilt = rawYear;
      ageYears = Math.max(0, currentYear - yearBuilt);
      isStructureAge60Plus = ageYears >= 60;
      source = options?.source || 'user-entered';
      section34Triggered = isStructureAge60Plus;
      if (isStructureAge60Plus) {
        advisoryNotice = `Section 34 NHRA Review Prompt: Structure built in ${yearBuilt} (age ${ageYears} years, >= 60 years) flags potential permit requirement from Heritage Western Cape (HWC) prior to alteration or demolition, regardless of overlay membership. Review prompt only — not an official permit determination.`;
      } else {
        advisoryNotice = `Section 34 NHRA Review Prompt: Structure built in ${yearBuilt} (age ${ageYears} years, < 60 years) is below statutory 60-year threshold. General Section 34 review prompt not triggered.`;
      }
    } else if (rawAge !== null && rawAge >= 0 && rawAge <= 400) {
      ageYears = rawAge;
      yearBuilt = currentYear - ageYears;
      isStructureAge60Plus = ageYears >= 60;
      source = options?.source || 'user-entered';
      section34Triggered = isStructureAge60Plus;
      if (isStructureAge60Plus) {
        advisoryNotice = `Section 34 NHRA Review Prompt: Structure age of ${ageYears} years (>= 60 years) flags potential permit requirement from Heritage Western Cape (HWC) prior to alteration or demolition, regardless of overlay membership. Review prompt only — not an official permit determination.`;
      } else {
        advisoryNotice = `Section 34 NHRA Review Prompt: Structure age of ${ageYears} years (< 60 years) is below statutory 60-year threshold. General Section 34 review prompt not triggered.`;
      }
    } else {
      advisoryNotice =
        'Section 34 NHRA Advisory: Structure age unverified. Under Section 34(1) of the National Heritage Resources Act (Act 25 of 1999), any structure older than 60 years requires an HWC permit before alteration or demolition. Cadastral registration date must not be substituted for construction year.';
    }

    return {
      yearBuilt,
      ageYears,
      isStructureAge60Plus,
      source,
      section34Triggered,
      advisoryNotice,
    };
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
    const retrievedAt = new Date().toISOString();
    const section34 = HeritageService.evaluateSection34(options);

    let lng: number | null = null;
    let lat: number | null = null;

    if (Array.isArray(lngLat) && lngLat.length >= 2) {
      lng = Number(lngLat[0]);
      lat = Number(lngLat[1]);
    } else if (
      typeof lngLat === 'object' &&
      lngLat !== null &&
      'lng' in lngLat &&
      'lat' in lngLat
    ) {
      lng = Number((lngLat as { lng: number; lat: number }).lng);
      lat = Number((lngLat as { lng: number; lat: number }).lat);
    }

    // Guard against invalid coordinates and Null Island [0, 0]
    if (
      lng === null ||
      lat === null ||
      !Number.isFinite(lng) ||
      !Number.isFinite(lat) ||
      lng < -180 ||
      lng > 180 ||
      lat < -90 ||
      lat > 90 ||
      (Math.abs(lng) < 1e-4 && Math.abs(lat) < 1e-4)
    ) {
      return {
        verdict: 'UNKNOWN_COVERAGE',
        status: 'unknown',
        zoneId: null,
        zoneName: null,
        grade: null,
        protectionTier: null,
        permitRequired: false,
        advisoryReview: false,
        distanceMeters: -1,
        provenanceNote:
          'Coordinates outside valid EPSG:4326 bounds or uninitialized [0, 0]. Heritage status could not be evaluated.',
        proclamationGazette: null,
        section34,
        isStructureAge60Plus: section34.isStructureAge60Plus,
        structureAgeYears: section34.ageYears,
        datasetId: HeritageService.DATASET_ID,
        datasetVersionDate: HeritageService.DATASET_VERSION_DATE,
        retrievedAt,
      };
    }

    try {
      const evalPt = point([lng, lat]);

      // 1. Exact inclusion check via booleanPointInPolygon
      for (const feature of COCT_HERITAGE_BOUNDARIES.features) {
        const poly = polygon(feature.geometry.coordinates);
        if (booleanPointInPolygon(evalPt, poly)) {
          return {
            verdict: 'INSIDE_MAPPED_HPOZ',
            status: 'inside',
            zoneId: feature.properties.zoneId,
            zoneName: feature.properties.zoneName,
            grade: feature.properties.grading,
            protectionTier: feature.properties.protectionTier,
            permitRequired: true,
            advisoryReview: true,
            distanceMeters: 0,
            provenanceNote: `Promulgated HPOZ precinct (${feature.properties.proclamationGazette}). NHRA Section 34 and CoCT MPBL heritage approval procedures apply. Advisory review only — not an official permit determination.`,
            proclamationGazette: feature.properties.proclamationGazette,
            section34,
            isStructureAge60Plus: section34.isStructureAge60Plus,
            structureAgeYears: section34.ageYears,
            datasetId: HeritageService.DATASET_ID,
            datasetVersionDate: HeritageService.DATASET_VERSION_DATE,
            retrievedAt,
          };
        }
      }

      // 2. Minimum geodesic distance check to nearest HPOZ boundary
      let minDistanceMeters = Infinity;
      let nearestFeature: HeritageZoneFeature = COCT_HERITAGE_BOUNDARIES.features[0];

      if (COCT_HERITAGE_BOUNDARIES.features.length === 0) {
        return {
          verdict: 'OUTSIDE_MAPPED_EXTENT',
          status: 'clear',
          zoneId: null,
          zoneName: null,
          grade: null,
          protectionTier: null,
          permitRequired: false,
          advisoryReview: false,
          distanceMeters: -1,
          provenanceNote:
            'No promulgated HPOZ overlay polygons present in current dataset. Outside mapped HPOZ does not mean heritage-clear — general Section 34 NHRA 60-year structure rule applies province-wide.',
          proclamationGazette: null,
          section34,
          isStructureAge60Plus: section34.isStructureAge60Plus,
          structureAgeYears: section34.ageYears,
          datasetId: HeritageService.DATASET_ID,
          datasetVersionDate: HeritageService.DATASET_VERSION_DATE,
          retrievedAt,
        };
      }

      for (const feature of COCT_HERITAGE_BOUNDARIES.features) {
        const poly = polygon(feature.geometry.coordinates);
        const d = pointToPolygonDistance(evalPt, poly, { units: 'meters' });
        // Non-positive distance indicates point is interior or directly on boundary edge/vertex
        if (d <= 0) {
          return {
            verdict: 'INSIDE_MAPPED_HPOZ',
            status: 'inside',
            zoneId: feature.properties.zoneId,
            zoneName: feature.properties.zoneName,
            grade: feature.properties.grading,
            protectionTier: feature.properties.protectionTier,
            permitRequired: true,
            advisoryReview: true,
            distanceMeters: 0,
            provenanceNote: `Promulgated HPOZ precinct (${feature.properties.proclamationGazette}). NHRA Section 34 and CoCT MPBL heritage approval procedures apply. Advisory review only — not an official permit determination.`,
            proclamationGazette: feature.properties.proclamationGazette,
            section34,
            isStructureAge60Plus: section34.isStructureAge60Plus,
            structureAgeYears: section34.ageYears,
            datasetId: HeritageService.DATASET_ID,
            datasetVersionDate: HeritageService.DATASET_VERSION_DATE,
            retrievedAt,
          };
        }
        if (d < minDistanceMeters) {
          minDistanceMeters = d;
          nearestFeature = feature;
        }
      }

      const roundedDistance = Math.round(minDistanceMeters);

      // 3. Proximity buffer evaluation (50m statutory review zone)
      if (roundedDistance <= 50) {
        return {
          verdict: 'WITHIN_50M_BUFFER',
          status: 'buffer_50m',
          zoneId: nearestFeature.properties.zoneId,
          zoneName: nearestFeature.properties.zoneName,
          grade: nearestFeature.properties.grading,
          protectionTier: nearestFeature.properties.protectionTier,
          permitRequired: false,
          advisoryReview: true,
          distanceMeters: Math.max(1, roundedDistance),
          provenanceNote: `Within 50m statutory buffer of ${nearestFeature.properties.zoneName} (${nearestFeature.properties.proclamationGazette}). Heritage visual impact assessment advisory review applies.`,
          proclamationGazette: nearestFeature.properties.proclamationGazette,
          section34,
          isStructureAge60Plus: section34.isStructureAge60Plus,
          structureAgeYears: section34.ageYears,
          datasetId: HeritageService.DATASET_ID,
          datasetVersionDate: HeritageService.DATASET_VERSION_DATE,
          retrievedAt,
        };
      }

      // 4. Outside all HPOZ zones and buffers
      return {
        verdict: 'OUTSIDE_MAPPED_EXTENT',
        status: 'clear',
        zoneId: null,
        zoneName: null,
        grade: null,
        protectionTier: null,
        permitRequired: false,
        advisoryReview: false,
        distanceMeters: Math.max(51, roundedDistance),
        provenanceNote:
          'Property is beyond 50m buffer of any promulgated CoCT HPOZ precinct. Note: Outside mapped HPOZ does not mean heritage-clear — general Section 34 NHRA 60-year structure rule applies province-wide.',
        proclamationGazette: null,
        section34,
        isStructureAge60Plus: section34.isStructureAge60Plus,
        structureAgeYears: section34.ageYears,
        datasetId: HeritageService.DATASET_ID,
        datasetVersionDate: HeritageService.DATASET_VERSION_DATE,
        retrievedAt,
      };
    } catch {
      return {
        verdict: 'UNKNOWN_COVERAGE',
        status: 'unknown',
        zoneId: null,
        zoneName: null,
        grade: null,
        protectionTier: null,
        permitRequired: false,
        advisoryReview: false,
        distanceMeters: -1,
        provenanceNote: 'Heritage spatial evaluation error degraded gracefully.',
        proclamationGazette: null,
        section34,
        isStructureAge60Plus: section34.isStructureAge60Plus,
        structureAgeYears: section34.ageYears,
        datasetId: HeritageService.DATASET_ID,
        datasetVersionDate: HeritageService.DATASET_VERSION_DATE,
        retrievedAt,
      };
    }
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

  const assessment = HeritageService.checkHeritageStatus([lng, lat], {
    yearBuilt: Number.isFinite(yearBuilt) ? yearBuilt : undefined,
    structureAgeYears: Number.isFinite(structureAgeYears) ? structureAgeYears : undefined,
    source: yearBuilt !== undefined ? 'user-entered' : undefined,
  });

  res.status(200).json({
    success: true,
    timestamp: new Date().toISOString(),
    parcelId: rawId || null,
    data: assessment,
    assessment,
  });
}
