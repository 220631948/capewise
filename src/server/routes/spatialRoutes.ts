/**
 * ============================================================
 * FILE: src/server/routes/spatialRoutes.ts
 * PURPOSE:
 *   Express handler factories for synchronous spatial analysis endpoints
 *   (POST /api/spatial/buffer, POST /api/spatial/intersect, POST /api/spatial/distance)
 *   and asynchronous tenant-isolated spatial job endpoints
 *   (POST /api/spatial/jobs/buffer, POST /api/spatial/jobs/intersect,
 *   GET /api/spatial/jobs/:jobId).
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 coordinates and recursive GeoJSON geometries
 *   - Execute deterministic Turf.js v7 buffer, intersect, and distance operations
 *   - Enqueue and poll tenant-isolated async spatial jobs via SpatialJobService
 *   - Enforce strict cross-tenant isolation (404 on missing or other-tenant jobs)
 *   - Return structured JSON errors without swallowing Turf exceptions
 *
 * ARCHITECTURE ROLE:
 *   Backend route module mounted in server.ts alongside planningLimiter and
 *   requireAuth({ structuredErrors: true }). Handler factories accept optional
 *   SpatialJobServiceDeps so HTTP tests run offline with isolated in-memory stores.
 *
 * KEY ELEMENTS:
 *   - createSpatialBufferHandler()
 *   - createSpatialIntersectHandler()
 *   - createSpatialDistanceHandler()
 *   - createSpatialBufferJobHandler(deps?)
 *   - createSpatialIntersectJobHandler(deps?)
 *   - createSpatialJobStatusHandler(deps?)
 *
 * DEPENDENCIES:
 *   - express (Request, RequestHandler)
 *   - ../authGuard.ts (AuthedRequest type)
 *   - ../http/sendSafeError.ts (safeErrorMessage)
 *   - ../../services/spatial/spatialOperations.ts
 *   - ../../services/spatial/SpatialJobService.ts
 *
 * DATA FLOW:
 *   Input:
 *     Bearer-authenticated HTTP requests carrying EPSG:4326 coordinates,
 *     GeoJSON features, or spatial jobId path parameters.
 *   Output:
 *     200 JSON spatial results/job status, 202 JSON job handles with pollUrl,
 *     or structured 400/401/403/404/422/500 JSON errors.
 *
 * CHANGE NOTES:
 *   - Replaces PermitwiseJobService misuse on /api/spatial/jobs/* with
 *     SpatialJobService and dedicated polling at GET /api/spatial/jobs/:jobId.
 *   - Keeps requireAuth({ structuredErrors: true }) inline at registration in
 *     server.ts to preserve route-auth-parity contracts.
 *
 * AI AGENT NOTES:
 *   - Never drop requireAuth({ structuredErrors: true }) at registration in server.ts.
 *   - Never confirm cross-tenant job existence on GET /api/spatial/jobs/:jobId.
 * ============================================================
 */

import type { Request, RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { safeErrorMessage } from '../http/sendSafeError.ts';
import {
  SpatialValidationError,
  computeSpatialBuffer,
  computeSpatialDistance,
  computeSpatialIntersection,
  spatialProvenance,
} from '../../services/spatial/spatialOperations.ts';
import {
  SpatialJobService,
  type SpatialJobServiceDeps,
} from '../../services/spatial/SpatialJobService.ts';

function resolveVerifiedSpatialAuth(
  req: Request,
  options: { requireUserId?: boolean } = {}
):
  | { ok: true; tenantId: string; userId: string }
  | { ok: false; status: 401 | 403; error: string; code: 'UNAUTHENTICATED' | 'TENANT_REQUIRED' } {
  const auth = (req as Partial<AuthedRequest>).auth;
  if (!auth) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required',
      code: 'UNAUTHENTICATED',
    };
  }

  const identityUid = typeof auth.identity?.uid === 'string' ? auth.identity.uid.trim() : '';
  const tokenUid = typeof auth.decodedToken?.uid === 'string' ? auth.decodedToken.uid.trim() : '';
  const userId = identityUid || tokenUid;

  if (options.requireUserId && !userId) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required',
      code: 'UNAUTHENTICATED',
    };
  }

  const rawTenantId = auth.identity?.tenantId;
  const tenantId = typeof rawTenantId === 'string' ? rawTenantId.trim() : '';
  if (!tenantId) {
    return {
      ok: false,
      status: 403,
      error: 'Tenant context required',
      code: 'TENANT_REQUIRED',
    };
  }

  return { ok: true, tenantId, userId };
}

function extractErrorMeta(
  err: unknown,
  fallbackCode: string
): { status: number; code: string } {
  if (err instanceof SpatialValidationError) {
    return { status: err.status, code: err.code };
  }
  const errObj = err as { status?: number; code?: string } | null;
  const status = typeof errObj?.status === 'number' ? errObj.status : 500;
  const code = typeof errObj?.code === 'string' ? errObj.code : fallbackCode;
  return { status, code };
}

/** POST /api/spatial/buffer — compute a radial buffer polygon around a center point */
export function createSpatialBufferHandler(): RequestHandler {
  return async (req, res) => {
    try {
      const { identity } = (req as AuthedRequest).auth;
      const callerTenant = identity.tenantId || null;
      const { center, radiusMeters, steps } = (req.body ?? {}) as {
        center?: unknown;
        radiusMeters?: unknown;
        steps?: unknown;
      };
      const result = computeSpatialBuffer(center, radiusMeters, steps);
      res.json({
        feature: result.feature,
        center: result.center,
        radiusMeters: result.radiusMeters,
        crs: 'EPSG:4326',
        tenantId: callerTenant,
        provenance: spatialProvenance(),
      });
    } catch (err: unknown) {
      const { status, code } = extractErrorMeta(err, 'BUFFER_ERROR');
      res.status(status).json({
        error: safeErrorMessage(err, { status, message: 'Buffer failed' }),
        code,
      });
    }
  };
}

/** POST /api/spatial/intersect — true geometry intersection between two features */
export function createSpatialIntersectHandler(): RequestHandler {
  return async (req, res) => {
    try {
      const { identity } = (req as AuthedRequest).auth;
      const callerTenant = identity.tenantId || null;
      const { feature1, feature2 } = (req.body ?? {}) as {
        feature1?: unknown;
        feature2?: unknown;
      };
      const result = computeSpatialIntersection(feature1, feature2);
      res.json({
        intersects: result.intersects,
        feature: result.feature,
        crs: 'EPSG:4326',
        tenantId: callerTenant,
        provenance: spatialProvenance(),
      });
    } catch (err: unknown) {
      const { status, code } = extractErrorMeta(err, 'INTERSECT_ERROR');
      res.status(status).json({
        error: safeErrorMessage(err, { status, message: 'Intersect failed' }),
        code,
      });
    }
  };
}

/** POST /api/spatial/distance — distance between two [lng, lat] points in meters */
export function createSpatialDistanceHandler(): RequestHandler {
  return async (req, res) => {
    try {
      const { identity } = (req as AuthedRequest).auth;
      const callerTenant = identity.tenantId || null;
      const { point1, point2 } = (req.body ?? {}) as {
        point1?: unknown;
        point2?: unknown;
      };
      const result = computeSpatialDistance(point1, point2);
      res.json({
        point1: result.point1,
        point2: result.point2,
        distanceMeters: result.distanceMeters,
        distanceKilometers: result.distanceKilometers,
        crs: 'EPSG:4326',
        tenantId: callerTenant,
        provenance: spatialProvenance(),
      });
    } catch (err: unknown) {
      const { status, code } = extractErrorMeta(err, 'DISTANCE_ERROR');
      res.status(status).json({
        error: safeErrorMessage(err, { status, message: 'Distance failed' }),
        code,
      });
    }
  };
}

/** POST /api/spatial/jobs/buffer — enqueue async buffer job */
export function createSpatialBufferJobHandler(deps: SpatialJobServiceDeps = {}): RequestHandler {
  return async (req, res) => {
    try {
      const authResult = resolveVerifiedSpatialAuth(req, { requireUserId: true });
      if ('error' in authResult) {
        res.status(authResult.status).json({
          error: authResult.error,
          code: authResult.code,
        });
        return;
      }

      const { center, radiusMeters, steps, force } = (req.body ?? {}) as {
        center?: unknown;
        radiusMeters?: unknown;
        steps?: unknown;
        force?: unknown;
      };

      const result = await SpatialJobService.enqueueJob(
        {
          tenantId: authResult.tenantId,
          userId: authResult.userId,
          payload: {
            operation: 'buffer',
            center: center as [number, number],
            radiusMeters: radiusMeters as number,
            steps: steps as number | undefined,
          },
          force: Boolean(force || req.query.force === 'true'),
        },
        deps
      );

      res.status(202).json({
        ...result,
        crs: 'EPSG:4326',
        provenance: spatialProvenance(),
      });
    } catch (err: unknown) {
      const { status, code } = extractErrorMeta(err, 'JOB_ENQUEUE_ERROR');
      res.status(status).json({
        error: safeErrorMessage(err, { status, message: 'Buffer job enqueue failed' }),
        code,
      });
    }
  };
}

/** POST /api/spatial/jobs/intersect — enqueue async intersect job */
export function createSpatialIntersectJobHandler(deps: SpatialJobServiceDeps = {}): RequestHandler {
  return async (req, res) => {
    try {
      const authResult = resolveVerifiedSpatialAuth(req, { requireUserId: true });
      if ('error' in authResult) {
        res.status(authResult.status).json({
          error: authResult.error,
          code: authResult.code,
        });
        return;
      }

      const { feature1, feature2, force } = (req.body ?? {}) as {
        feature1?: unknown;
        feature2?: unknown;
        force?: unknown;
      };

      const result = await SpatialJobService.enqueueJob(
        {
          tenantId: authResult.tenantId,
          userId: authResult.userId,
          payload: {
            operation: 'intersect',
            feature1: feature1 as GeoJSON.Feature,
            feature2: feature2 as GeoJSON.Feature,
          },
          force: Boolean(force || req.query.force === 'true'),
        },
        deps
      );

      res.status(202).json({
        ...result,
        crs: 'EPSG:4326',
        provenance: spatialProvenance(),
      });
    } catch (err: unknown) {
      const { status, code } = extractErrorMeta(err, 'JOB_ENQUEUE_ERROR');
      res.status(status).json({
        error: safeErrorMessage(err, { status, message: 'Intersect job enqueue failed' }),
        code,
      });
    }
  };
}

/** GET /api/spatial/jobs/:jobId — poll tenant-isolated async spatial job status */
export function createSpatialJobStatusHandler(deps: SpatialJobServiceDeps = {}): RequestHandler {
  return async (req, res) => {
    try {
      const authResult = resolveVerifiedSpatialAuth(req);
      if ('error' in authResult) {
        res.status(authResult.status).json({
          error: authResult.error,
          code: authResult.code,
        });
        return;
      }

      const rawJobId = req.params.jobId;
      const jobId = (Array.isArray(rawJobId) ? rawJobId[0] : rawJobId)?.trim();
      if (!jobId) {
        res.status(400).json({
          error: 'Job ID parameter required',
          code: 'MISSING_JOB_ID',
        });
        return;
      }

      const job = await SpatialJobService.getJobStatus(jobId, authResult.tenantId, deps);
      if (!job) {
        res.status(404).json({
          error: 'Spatial job not found or access denied for this tenant',
          code: 'JOB_NOT_FOUND',
        });
        return;
      }

      if (job.status === 'RUNNING' || job.status === 'QUEUED') {
        res.setHeader('Retry-After', '2');
        res.status(200).json({
          jobId: job.jobId,
          operation: job.operation,
          status: job.status,
          currentStage: job.currentStage,
          stageProgressPercent: job.stageProgressPercent,
          startedAt: job.startedAt,
          retryAfterSeconds: 2,
        });
        return;
      }

      res.status(200).json({
        jobId: job.jobId,
        operation: job.operation,
        status: job.status,
        currentStage: job.currentStage,
        stageProgressPercent: job.stageProgressPercent,
        completedAt: job.completedAt,
        executionDurationMs: job.executionDurationMs,
        result: job.result,
        error: job.error,
      });
    } catch (err: unknown) {
      const { status, code } = extractErrorMeta(err, 'JOB_STATUS_ERROR');
      res.status(status).json({
        error: safeErrorMessage(err, { status, message: 'Failed to fetch spatial job status' }),
        code,
      });
    }
  };
}
