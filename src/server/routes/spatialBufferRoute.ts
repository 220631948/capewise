/**
 * ============================================================
 * FILE: src/server/routes/spatialBufferRoute.ts
 * PURPOSE:
 *   Extracted Express handler and EPSG:4326 coordinate/provenance helpers for
 *   `POST /api/spatial/buffer`. Enables direct unit and HTTP integration
 *   testing of the metric geodesic buffer API without mounting the full
 *   `server.ts` monolith.
 *
 * RESPONSIBILITIES:
 *   - Validate `[lng, lat]` EPSG:4326 coordinates and reject Null Island `[0, 0]`
 *   - Enforce metric buffer radius bounds (`0 < radiusMeters <= 50000`) with HTTP 400
 *   - Delegate geodesic polygon construction to `getBufferPolygon`
 *   - Return canonical GeoJSON `Feature<Polygon>`, CRS (`EPSG:4326`), tenantId,
 *     and spatial provenance metadata
 *
 * ARCHITECTURE ROLE:
 *   Mounted by `server.ts` behind `planningLimiter` and
 *   `requireAuth({ structuredErrors: true })` on `POST /api/spatial/buffer`.
 *
 * KEY ELEMENTS:
 *   - assertSpatialCoord(coord, label): EPSG:4326 + Null-Island validator
 *   - createSpatialProvenance(): canonical provenance payload builder
 *   - createSpatialBufferHandler(deps): Express RequestHandler factory
 *
 * DEPENDENCIES:
 *   - express (RequestHandler types)
 *   - ../../services/spatialAnalysisBus.ts (getBufferPolygon)
 *
 * DATA FLOW:
 *   Input:  Authenticated Express request `{ center: [lng, lat], radiusMeters, steps? }`
 *   Output: HTTP 200 JSON `{ feature, center, radiusMeters, crs: 'EPSG:4326', tenantId, provenance }`
 *           or HTTP 400/500 structured error `{ error, code }`
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from `server.ts` for executable HTTP integration
 *     testing of geodesic WGS84 metric buffering.
 *
 * AI AGENT NOTES:
 *   - Never mount this handler on a public route without `requireAuth()`.
 *   - Keep EPSG:4326 `[lng, lat]` interchange and Null-Island `[0, 0]` rejection intact.
 * ============================================================
 */

import type { Request, Response } from 'express';
import { getBufferPolygon } from '../../services/spatialAnalysisBus.ts';

export interface SpatialProvenance {
  source: string;
  provider: string;
  retrievedAt: string;
  crs: 'EPSG:4326';
  confidence: number;
  limitation: string;
}

export function createSpatialProvenance(): SpatialProvenance {
  return {
    source: 'capewise-spatial-engine',
    provider: 'capewise',
    retrievedAt: new Date().toISOString(),
    crs: 'EPSG:4326',
    confidence: 1.0,
    limitation:
      'Deterministic Turf.js geodesic WGS84 buffer/intersection/distance in EPSG:4326. Results are advisory, not statutory.',
  };
}

export function assertSpatialCoord(coord: unknown, label: string): [number, number] {
  if (!Array.isArray(coord) || coord.length !== 2) {
    const err: Error & { status?: number; code?: string } = new Error(
      `${label} must be a [longitude, latitude] pair`
    );
    err.status = 400;
    err.code = 'INVALID_COORDINATES';
    throw err;
  }
  const [lng, lat] = coord as [number, number];
  if (
    typeof lng !== 'number' ||
    typeof lat !== 'number' ||
    !Number.isFinite(lng) ||
    !Number.isFinite(lat)
  ) {
    const err: Error & { status?: number; code?: string } = new Error(
      `${label} must contain finite numbers`
    );
    err.status = 400;
    err.code = 'INVALID_COORDINATES';
    throw err;
  }
  if (Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001) {
    const err: Error & { status?: number; code?: string } = new Error(
      `Null-Island [0,0] rejected for ${label}`
    );
    err.status = 400;
    err.code = 'NULL_ISLAND_REJECTED';
    throw err;
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    const err: Error & { status?: number; code?: string } = new Error(
      `${label} [${lng}, ${lat}] violates EPSG:4326 bounds`
    );
    err.status = 400;
    err.code = 'OUT_OF_BOUNDS';
    throw err;
  }
  return [lng, lat];
}

export interface SpatialBufferHandlerDeps {
  spatialProvenance?: () => SpatialProvenance;
  safeErrorMessage?: (err: unknown, opts: { status: number; message: string }) => string;
}

const defaultSafeErrorMessage = (
  err: unknown,
  opts: { status: number; message: string }
): string => {
  if (opts.status >= 400 && opts.status < 500 && err instanceof Error) {
    return err.message;
  }
  return opts.message;
};

export function createSpatialBufferHandler(deps: SpatialBufferHandlerDeps = {}) {
  const provenanceFn = deps.spatialProvenance ?? createSpatialProvenance;
  const formatError = deps.safeErrorMessage ?? defaultSafeErrorMessage;

  return async (req: Request, res: Response) => {
    try {
      const auth = (req as Request & { auth?: { identity?: { tenantId?: string | null } } }).auth;
      const callerTenant = auth?.identity?.tenantId || null;
      const { center, radiusMeters, steps } = (req.body || {}) as {
        center?: unknown;
        radiusMeters?: unknown;
        steps?: unknown;
      };
      const [lng, lat] = assertSpatialCoord(center, 'center');
      if (typeof radiusMeters !== 'number' || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
        return res
          .status(400)
          .json({ error: 'radiusMeters must be > 0', code: 'INVALID_RADIUS' });
      }
      if (radiusMeters > 50000) {
        return res
          .status(400)
          .json({ error: 'radiusMeters must be <= 50000 (50 km)', code: 'RADIUS_TOO_LARGE' });
      }
      const resolvedSteps = steps === undefined ? 64 : steps;
      if (
        typeof resolvedSteps !== 'number' ||
        !Number.isInteger(resolvedSteps) ||
        resolvedSteps < 4 ||
        resolvedSteps > 512
      ) {
        return res
          .status(400)
          .json({ error: 'steps must be an integer between 4 and 512', code: 'INVALID_STEPS' });
      }
      const bufferFeature = getBufferPolygon([lng, lat], radiusMeters, {
        steps: resolvedSteps,
        units: 'meters',
      });
      if (!bufferFeature) {
        return res
          .status(500)
          .json({ error: 'Buffer generation failed', code: 'BUFFER_FAILED' });
      }
      return res.json({
        feature: bufferFeature,
        center: [lng, lat],
        radiusMeters,
        crs: 'EPSG:4326',
        tenantId: callerTenant,
        provenance: provenanceFn(),
      });
    } catch (err) {
      const typedErr = err as Error & { status?: number; code?: string };
      const status = typedErr.status || 500;
      return res.status(status).json({
        error: formatError(err, { status, message: 'Buffer failed' }),
        code: typedErr.code || 'BUFFER_ERROR',
      });
    }
  };
}
