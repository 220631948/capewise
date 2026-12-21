/**
 * ============================================================
 * FILE: server/middleware/geometrySanitizer.ts
 * PURPOSE:
 *   Server-side geometry validation middleware for CapeWise spatial APIs.
 *   Enforces strict EPSG:4326 WGS84 bounds, Null-Island [0,0] rejection,
 *   linear ring closure, and structural topology integrity on incoming
 *   GeoJSON bodies.
 *
 * RESPONSIBILITIES:
 *   - Validate GeoJSON primitives (Point, Polygon, MultiPolygon, LineString, Feature, FeatureCollection).
 *   - Enforce coordinate bounds: Longitude [-180, 180], Latitude [-90, 90].
 *   - Reject Null Island [0,0] anywhere in coordinate hierarchies.
 *   - Ensure linear rings have at least 4 coordinates and first === last coordinate.
 *   - Return structured 400 Bad Request diagnostics with machine-readable error codes.
 *
 * ARCHITECTURE ROLE:
 *   Express middleware mounted before spatial computation, buffer, drawing,
 *   and parcel mutation endpoints in server.ts.
 *
 * KEY ELEMENTS:
 *   - validateGeometry(geometry): { valid: boolean; code?: string; message?: string }
 *   - geometrySanitizerMiddleware: Express middleware function
 * ============================================================
 */

import type { Request, Response, NextFunction } from 'express';

export interface GeometryValidationResult {
  valid: boolean;
  code?:
    | 'NULL_ISLAND'
    | 'OUT_OF_BOUNDS'
    | 'RING_NOT_CLOSED'
    | 'INSUFFICIENT_VERTICES'
    | 'INVALID_GEOMETRY_TYPE'
    | 'MALFORMED_COORDINATES';
  message?: string;
  culprit?: [number, number];
}

/**
 * Checks a single [lng, lat] coordinate tuple.
 */
function checkCoordinate(coord: any): GeometryValidationResult {
  if (
    !Array.isArray(coord) ||
    coord.length < 2 ||
    typeof coord[0] !== 'number' ||
    typeof coord[1] !== 'number' ||
    isNaN(coord[0]) ||
    isNaN(coord[1])
  ) {
    return {
      valid: false,
      code: 'MALFORMED_COORDINATES',
      message: 'Coordinate must be an array of two numeric values [longitude, latitude].',
    };
  }

  const [lng, lat] = coord;

  // Null Island rejection
  if (Math.abs(lng) < 1e-7 && Math.abs(lat) < 1e-7) {
    return {
      valid: false,
      code: 'NULL_ISLAND',
      message: 'Null Island [0,0] coordinates are strictly forbidden in CapeWise.',
      culprit: [lng, lat],
    };
  }

  // WGS84 range rejection
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    return {
      valid: false,
      code: 'OUT_OF_BOUNDS',
      message: `Coordinate [${lng}, ${lat}] exceeds valid WGS84 range (lng [-180, 180], lat [-90, 90]).`,
      culprit: [lng, lat],
    };
  }

  return { valid: true };
}

/**
 * Validates a linear ring (for Polygon exterior or interior rings).
 */
function validateLinearRing(ring: any): GeometryValidationResult {
  if (!Array.isArray(ring) || ring.length < 4) {
    return {
      valid: false,
      code: 'INSUFFICIENT_VERTICES',
      message: 'Linear ring must contain at least 4 coordinate positions.',
    };
  }

  for (const pos of ring) {
    const res = checkCoordinate(pos);
    if (!res.valid) return res;
  }

  // Ring closure: first and last coordinate must be equivalent
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.abs(first[0] - last[0]) > 1e-8 || Math.abs(first[1] - last[1]) > 1e-8) {
    return {
      valid: false,
      code: 'RING_NOT_CLOSED',
      message: 'Linear ring must be closed: the first and last positions must be identical.',
      culprit: last,
    };
  }

  return { valid: true };
}

/**
 * Validates any GeoJSON geometry object or feature recursively.
 */
export function validateGeometry(geom: any): GeometryValidationResult {
  if (!geom || typeof geom !== 'object') {
    return { valid: false, code: 'INVALID_GEOMETRY_TYPE', message: 'Geometry must be an object.' };
  }

  // Handle Feature wrapper
  if (geom.type === 'Feature') {
    return validateGeometry(geom.geometry);
  }

  // Handle FeatureCollection wrapper
  if (geom.type === 'FeatureCollection') {
    if (!Array.isArray(geom.features)) {
      return {
        valid: false,
        code: 'INVALID_GEOMETRY_TYPE',
        message: 'FeatureCollection features must be an array.',
      };
    }
    for (const f of geom.features) {
      const res = validateGeometry(f);
      if (!res.valid) return res;
    }
    return { valid: true };
  }

  const type = geom.type;
  const coords = geom.coordinates;

  switch (type) {
    case 'Point': {
      return checkCoordinate(coords);
    }
    case 'MultiPoint':
    case 'LineString': {
      if (!Array.isArray(coords) || coords.length === 0) {
        return {
          valid: false,
          code: 'INSUFFICIENT_VERTICES',
          message: `${type} requires non-empty coordinates.`,
        };
      }
      for (const pt of coords) {
        const res = checkCoordinate(pt);
        if (!res.valid) return res;
      }
      return { valid: true };
    }
    case 'MultiLineString': {
      if (!Array.isArray(coords) || coords.length === 0) {
        return {
          valid: false,
          code: 'INSUFFICIENT_VERTICES',
          message: 'MultiLineString requires non-empty lines.',
        };
      }
      for (const line of coords) {
        for (const pt of line) {
          const res = checkCoordinate(pt);
          if (!res.valid) return res;
        }
      }
      return { valid: true };
    }
    case 'Polygon': {
      if (!Array.isArray(coords) || coords.length === 0) {
        return {
          valid: false,
          code: 'INSUFFICIENT_VERTICES',
          message: 'Polygon requires at least one ring.',
        };
      }
      for (const ring of coords) {
        const res = validateLinearRing(ring);
        if (!res.valid) return res;
      }
      return { valid: true };
    }
    case 'MultiPolygon': {
      if (!Array.isArray(coords) || coords.length === 0) {
        return {
          valid: false,
          code: 'INSUFFICIENT_VERTICES',
          message: 'MultiPolygon requires at least one polygon.',
        };
      }
      for (const poly of coords) {
        for (const ring of poly) {
          const res = validateLinearRing(ring);
          if (!res.valid) return res;
        }
      }
      return { valid: true };
    }
    case 'GeometryCollection': {
      if (!Array.isArray(geom.geometries)) {
        return {
          valid: false,
          code: 'INVALID_GEOMETRY_TYPE',
          message: 'GeometryCollection geometries must be an array.',
        };
      }
      for (const g of geom.geometries) {
        const res = validateGeometry(g);
        if (!res.valid) return res;
      }
      return { valid: true };
    }
    default:
      return {
        valid: false,
        code: 'INVALID_GEOMETRY_TYPE',
        message: `Unsupported or unknown GeoJSON geometry type: ${String(type)}`,
      };
  }
}

/**
 * Express middleware to validate req.body.geometry, req.body.feature, or req.body when GeoJSON.
 */
export function geometrySanitizerMiddleware(req: Request, res: Response, next: NextFunction): void {
  const target = req.body?.geometry || req.body?.feature || (req.body?.type ? req.body : null);
  if (!target) {
    // No geometry payload in request body; pass through
    return next();
  }

  const result = validateGeometry(target);
  if (!result.valid) {
    res.status(400).json({
      error: 'Invalid spatial geometry payload',
      code: result.code,
      message: result.message,
      culprit: result.culprit,
    });
    return;
  }

  next();
}
