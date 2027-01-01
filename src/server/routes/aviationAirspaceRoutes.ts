/**
 * ============================================================
 * FILE: src/server/routes/aviationAirspaceRoutes.ts
 * PURPOSE:
 *   Authenticated Express route handler factory for Cape Town SACAA
 *   Part 139 OLS, registered helipad cone, and SACAA Part 101 RPAS
 *   parcel screening (`POST /api/planning/aviation/screen` and
 *   `GET /api/planning/parcel/:id/aviation-airspace`).
 *
 * RESPONSIBILITIES:
 *   - Validate parcel coordinates and optional GeoJSON Polygon/MultiPolygon
 *     geometry against EPSG:4326 bounds and origin [0, 0] rejection
 *   - Resolve parcel metadata from the cadastre store when a parcel ID is given
 *   - Parse optional ground elevation AMSL, building height, crane height, and zoning
 *   - Delegate to AviationAirspaceScreeningService.screenParcel()
 *   - Return deterministic screening verdicts alongside pinned catalog version metadata
 *
 * ARCHITECTURE ROLE:
 *   Mounted in server.ts behind `planningLimiter` and `requireAuth()`.
 *
 * KEY ELEMENTS:
 *   - createAviationAirspaceHandler()
 *   - AviationAirspaceRouteDependencies
 *   - validateGeoJsonPolygonGeometry()
 *
 * DEPENDENCIES:
 *   - express (Request, Response)
 *   - geojson (Polygon, MultiPolygon)
 *   - ../../data/capeTownAviationCatalog (CAPE_TOWN_AVIATION_CATALOG_METADATA)
 *   - ../../services/planning/AviationAirspaceScreeningService
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input:
 *     POST /api/planning/aviation/screen JSON body OR
 *     GET /api/planning/parcel/:id/aviation-airspace query params
 *   Output:
 *     { success: true, data: AviationAirspaceScreeningResult, catalog: ... }
 *     or structured 400/404 JSON error
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created authenticated Express endpoint for SACAA OLS/RPAS screening.
 *
 * AI AGENT NOTES:
 *   - Never bypass requireAuth() or rate limiting in server.ts.
 *   - Keep error responses free of internal jargon or stack traces.
 * ============================================================
 */

import type { Request, Response } from 'express';
import type { MultiPolygon, Polygon } from 'geojson';
import { CAPE_TOWN_AVIATION_CATALOG_METADATA } from '../../data/capeTownAviationCatalog';
import { AviationAirspaceScreeningService } from '../../services/planning/AviationAirspaceScreeningService';
import {
  extractValidLngLat,
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards';

export interface AviationParcelRecord {
  id: string;
  erfNumber?: string;
  zoning?: string;
  elevationAmslM?: number;
  elevation?: number;
  center?: { lng: number; lat: number } | [number, number];
  coordinates?: [number, number] | [number, number][][];
  geometry?: Polygon | MultiPolygon | null;
  properties?: Record<string, unknown>;
}

export interface AviationAirspaceRouteDependencies {
  resolveParcel?: (parcelId: string) => AviationParcelRecord | undefined;
  assertPlanningId?: (parcelId: string) => void;
}

function parseOptionalFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function parseOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isValidLinearRing(ring: unknown): ring is number[][] {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  for (const coord of ring) {
    if (!Array.isArray(coord) || coord.length < 2) return false;
    if (!isValidLngLat(coord[0], coord[1], NULL_ISLAND_EPSILON_1E4)) return false;
  }
  return true;
}

export interface GeometryValidationResult {
  valid: boolean;
  geometry: Polygon | MultiPolygon | null;
  error?: string;
}

/**
 * Validates that an optional GeoJSON geometry is a Polygon or MultiPolygon
 * with valid EPSG:4326 [lng, lat] rings outside origin [0, 0].
 */
export function validateGeoJsonPolygonGeometry(raw: unknown): GeometryValidationResult {
  if (raw === undefined || raw === null) {
    return { valid: true, geometry: null };
  }
  if (typeof raw !== 'object') {
    return {
      valid: false,
      geometry: null,
      error: 'Geometry must be a valid GeoJSON Polygon or MultiPolygon object.',
    };
  }
  const obj = raw as { type?: unknown; coordinates?: unknown };
  if (obj.type === 'Polygon') {
    if (!Array.isArray(obj.coordinates) || obj.coordinates.length === 0) {
      return {
        valid: false,
        geometry: null,
        error: 'GeoJSON Polygon must contain at least one linear ring.',
      };
    }
    for (const ring of obj.coordinates) {
      if (!isValidLinearRing(ring)) {
        return {
          valid: false,
          geometry: null,
          error: 'GeoJSON Polygon contains invalid EPSG:4326 [longitude, latitude] coordinates.',
        };
      }
    }
    return { valid: true, geometry: obj as Polygon };
  }
  if (obj.type === 'MultiPolygon') {
    if (!Array.isArray(obj.coordinates) || obj.coordinates.length === 0) {
      return {
        valid: false,
        geometry: null,
        error: 'GeoJSON MultiPolygon must contain at least one polygon.',
      };
    }
    for (const poly of obj.coordinates) {
      if (!Array.isArray(poly) || poly.length === 0) {
        return {
          valid: false,
          geometry: null,
          error: 'GeoJSON MultiPolygon contains an empty polygon entry.',
        };
      }
      for (const ring of poly) {
        if (!isValidLinearRing(ring)) {
          return {
            valid: false,
            geometry: null,
            error: 'GeoJSON MultiPolygon contains invalid EPSG:4326 [longitude, latitude] coordinates.',
          };
        }
      }
    }
    return { valid: true, geometry: obj as MultiPolygon };
  }
  return {
    valid: false,
    geometry: null,
    error: 'Only GeoJSON Polygon and MultiPolygon geometries are supported.',
  };
}

function computeRingCentroid(geometry: Polygon | MultiPolygon): [number, number] | null {
  const ring =
    geometry.type === 'Polygon'
      ? geometry.coordinates[0]
      : geometry.coordinates[0]?.[0];
  if (!ring || ring.length === 0) return null;

  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  for (const coord of ring) {
    if (Array.isArray(coord) && coord.length >= 2 && isValidLngLat(coord[0], coord[1], NULL_ISLAND_EPSILON_1E4)) {
      sumLng += coord[0];
      sumLat += coord[1];
      count += 1;
    }
  }
  if (count === 0) return null;
  return [sumLng / count, sumLat / count];
}

export function createAviationAirspaceHandler(deps: AviationAirspaceRouteDependencies = {}) {
  return (req: Request, res: Response): void => {
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const query = (req.query ?? {}) as Record<string, unknown>;

    const rawParcelId =
      parseOptionalString(req.params?.id) ??
      parseOptionalString(body.parcelId) ??
      parseOptionalString(query.parcelId);

    if (rawParcelId && deps.assertPlanningId) {
      try {
        deps.assertPlanningId(rawParcelId);
      } catch (err) {
        res.status(400).json({
          success: false,
          code: 'INVALID_PARCEL_ID',
          error: err instanceof Error ? err.message : 'Invalid parcel identifier.',
        });
        return;
      }
    }

    const parcel = rawParcelId && deps.resolveParcel ? deps.resolveParcel(rawParcelId) : undefined;

    // Validate optional GeoJSON geometry
    const rawGeometry = body.geometry ?? parcel?.geometry ?? null;
    const geomCheck = validateGeoJsonPolygonGeometry(rawGeometry);
    if (!geomCheck.valid) {
      res.status(400).json({
        success: false,
        code: 'INVALID_GEOMETRY',
        error: geomCheck.error,
      });
      return;
    }

    // Resolve coordinates from body, query, parcel record, or validated geometry centroid
    const bodyLng = parseOptionalFiniteNumber(body.lng ?? query.lng);
    const bodyLat = parseOptionalFiniteNumber(body.lat ?? query.lat);
    const hasExplicitLngLatPair =
      body.lng !== undefined ||
      body.lat !== undefined ||
      query.lng !== undefined ||
      query.lat !== undefined;

    let coordsCandidate: unknown = null;
    if (body.coordinates !== undefined) {
      coordsCandidate = body.coordinates;
    } else if (body.lngLat !== undefined) {
      coordsCandidate = body.lngLat;
    } else if (hasExplicitLngLatPair) {
      if (bodyLng === null || bodyLat === null) {
        res.status(400).json({
          success: false,
          code: 'INVALID_COORDINATES',
          error: 'Both lng and lat parameters must be valid finite numbers.',
        });
        return;
      }
      coordsCandidate = [bodyLng, bodyLat];
    } else if (parcel?.center) {
      coordsCandidate = parcel.center;
    } else if (
      Array.isArray(parcel?.coordinates) &&
      parcel.coordinates.length === 2 &&
      typeof parcel.coordinates[0] === 'number' &&
      typeof parcel.coordinates[1] === 'number'
    ) {
      coordsCandidate = [parcel.coordinates[0], parcel.coordinates[1]];
    } else if (geomCheck.geometry) {
      coordsCandidate = computeRingCentroid(geomCheck.geometry);
    }

    if (rawParcelId && !parcel && !coordsCandidate) {
      res.status(404).json({
        success: false,
        code: 'PARCEL_NOT_FOUND',
        error: 'Parcel not found and no valid coordinates were supplied.',
      });
      return;
    }

    const validCoords = extractValidLngLat(coordsCandidate, NULL_ISLAND_EPSILON_1E4);
    if (!validCoords) {
      res.status(400).json({
        success: false,
        code: 'INVALID_COORDINATES',
        error: 'Valid EPSG:4326 [longitude, latitude] coordinates are required.',
      });
      return;
    }

    const proposedHeightM = parseOptionalFiniteNumber(
      body.proposedHeightM ?? query.proposedHeightM ?? 0,
    );
    const proposedCraneHeightM = parseOptionalFiniteNumber(
      body.proposedCraneHeightM ?? query.proposedCraneHeightM ?? 0,
    );
    if (
      (proposedHeightM !== null && proposedHeightM < 0) ||
      (proposedCraneHeightM !== null && proposedCraneHeightM < 0)
    ) {
      res.status(400).json({
        success: false,
        code: 'INVALID_HEIGHT',
        error: 'Proposed building and crane heights must be non-negative numbers in meters.',
      });
      return;
    }

    const groundElevationAmslM = parseOptionalFiniteNumber(
      body.groundElevationAmslM ??
        query.groundElevationAmslM ??
        parcel?.elevationAmslM ??
        parcel?.elevation ??
        parcel?.properties?.elevationAmslM ??
        parcel?.properties?.elevation,
    );

    const zoningCode =
      parseOptionalString(body.zoningCode) ??
      parseOptionalString(query.zoning) ??
      parseOptionalString(parcel?.zoning) ??
      parseOptionalString(parcel?.properties?.zoning);

    const result = AviationAirspaceScreeningService.screenParcel({
      coordinates: validCoords,
      geometry: geomCheck.geometry,
      groundElevationAmslM,
      proposedHeightM: proposedHeightM ?? 0,
      proposedCraneHeightM: proposedCraneHeightM ?? 0,
      zoningCode,
    });

    res.status(200).json({
      success: true,
      parcelId: rawParcelId ?? null,
      catalog: CAPE_TOWN_AVIATION_CATALOG_METADATA,
      data: result,
    });
  };
}
