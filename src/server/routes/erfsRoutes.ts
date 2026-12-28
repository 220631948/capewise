/**
 * ============================================================
 * FILE: src/server/routes/erfsRoutes.ts
 * PURPOSE:
 *   Authenticated Express route handlers for creating and updating
 *   `/erfs/{erfId}` documents through the canonical server write helper
 *   so every live ERF write carries deterministic zoom-13 `spatialBuckets`
 *   synchronously before committing to Firestore.
 *
 * RESPONSIBILITIES:
 *   - Fail closed with 500 when Firebase Admin or Firestore is unavailable
 *   - Enforce tenant isolation and prevent cross-tenant re-parenting using
 *     verified custom claims (`identity.tenantId`, `identity.isSuperAdmin`)
 *   - Compute and persist zoom-13 `spatialBuckets` synchronously via
 *     `writeSpatialIndexedDoc` and `updateSpatialIndexedDoc`
 *   - Reject missing or invalid geometry (including Null Island [0, 0]) with 400
 *   - Invalidate tile caches via `onMutated` so written parcels appear on
 *     the next vector tile request
 *
 * ARCHITECTURE ROLE:
 *   Mounted inline in `server.ts` on `POST /api/erfs` and
 *   `PATCH /api/erfs/:erfId` behind `requireAuth()`.
 *
 * KEY ELEMENTS:
 *   - ErfsRouteDependencies
 *   - createCreateErfHandler
 *   - createUpdateErfHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../authGuard.ts (AuthedRequest)
 *   - ../http/sendSafeError.ts
 *   - ../tiles/spatialBucketWriter.ts
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated JSON payload for ERF create/update
 *   Output: 201/200 JSON `{ id, data, spatialBuckets }` or 400/403/404/500 error
 *
 * CHANGE NOTES:
 *   - Strip caller-supplied `spatialBuckets` so the server always computes
 *     the authoritative bucket list from validated geometry.
 *   - Non-super-admins cannot modify legacy global ERFs (empty `tenantId`)
 *     or re-parent an ERF to another tenant.
 *
 * AI AGENT NOTES:
 *   - Keep `requireAuth()` at the route registration site in `server.ts`.
 *   - Never derive tenant authorization from request body or email claims.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  SpatialBucketWriteError,
  updateSpatialIndexedDoc,
  writeSpatialIndexedDoc,
  type SpatialWriteFirestoreLike,
} from '../tiles/spatialBucketWriter.ts';

export interface ErfsRouteDependencies {
  getDb: () => SpatialWriteFirestoreLike | null | undefined;
  getAdminApp: () => App | null;
  onMutated?: () => void;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** POST /api/erfs — create a tenant-scoped ERF with synchronous spatialBuckets. */
export function createCreateErfHandler(deps: ErfsRouteDependencies): RequestHandler {
  return async (req, res, _next) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Request body must be a JSON object.' });
    }

    const { identity, decodedToken } = (req as AuthedRequest).auth;
    const callerTenant = identity.tenantId || null;
    const requestedTenant =
      typeof req.body.tenantId === 'string' ? req.body.tenantId.trim() : undefined;

    if (!identity.isSuperAdmin) {
      if (!callerTenant) {
        return res.status(403).json({ error: 'Active tenant membership is required to create an ERF.' });
      }
      if (requestedTenant && requestedTenant !== callerTenant) {
        return res.status(403).json({ error: 'Cross-tenant ERF writes are not permitted.' });
      }
    }

    const docId =
      typeof req.body.id === 'string' && req.body.id.trim().length > 0
        ? req.body.id.trim()
        : undefined;

    if (docId && (docId.includes('/') || docId.length > 128)) {
      return res.status(400).json({ error: 'Invalid ERF document ID.' });
    }

    const { spatialBuckets: _ignoredBuckets, ...restBody } = req.body;
    const nowIso = new Date().toISOString();
    const payload: Record<string, unknown> = {
      ...restBody,
      tenantId: identity.isSuperAdmin ? (requestedTenant ?? callerTenant ?? '') : callerTenant,
      createdBy: decodedToken.uid,
      updatedBy: decodedToken.uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    try {
      const result = await writeSpatialIndexedDoc(db, 'erfs', docId, payload, {
        merge: false,
        requireBuckets: true,
        onWrite: deps.onMutated,
      });

      return res.status(201).json({
        id: result.id,
        spatialBuckets: result.spatialBuckets,
        data: result.data,
      });
    } catch (err: unknown) {
      if (err instanceof SpatialBucketWriteError && err.code === 'INVALID_GEOMETRY') {
        return res.status(400).json({ error: err.message });
      }
      return sendSafeError(res, err, { message: 'Failed to create ERF parcel.' });
    }
  };
}

/** PATCH /api/erfs/:erfId — update a tenant-scoped ERF and recompute spatialBuckets. */
export function createUpdateErfHandler(deps: ErfsRouteDependencies): RequestHandler {
  return async (req, res, _next) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const erfId = String(req.params.erfId ?? '').trim();
    if (!erfId || erfId.includes('/') || erfId.length > 128) {
      return res.status(400).json({ error: 'Invalid ERF document ID.' });
    }

    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Request body must be a JSON object.' });
    }

    const { identity, decodedToken } = (req as AuthedRequest).auth;
    const callerTenant = identity.tenantId || null;

    try {
      const existingSnap = await db.collection('erfs').doc(erfId).get();
      if (!existingSnap.exists) {
        return res.status(404).json({ error: 'ERF parcel not found.' });
      }

      const existingData = existingSnap.data() ?? {};
      const existingTenant = typeof existingData.tenantId === 'string' ? existingData.tenantId : '';

      if (!identity.isSuperAdmin) {
        if (!callerTenant || existingTenant !== callerTenant) {
          return res.status(403).json({ error: 'You do not have permission to update this ERF.' });
        }
        if (
          'tenantId' in req.body &&
          typeof req.body.tenantId === 'string' &&
          req.body.tenantId.trim() !== existingTenant
        ) {
          return res.status(403).json({ error: 'Cross-tenant ERF re-parenting is not permitted.' });
        }
      }

      const { spatialBuckets: _ignoredBuckets, id: _ignoredId, ...restPatch } = req.body;
      const patch: Record<string, unknown> = {
        ...restPatch,
        tenantId: identity.isSuperAdmin
          ? (typeof req.body.tenantId === 'string' ? req.body.tenantId.trim() : existingTenant)
          : existingTenant,
        updatedBy: decodedToken.uid,
        updatedAt: new Date().toISOString(),
      };

      const result = await updateSpatialIndexedDoc(db, 'erfs', erfId, patch, {
        requireBuckets: true,
        onWrite: deps.onMutated,
      });

      return res.status(200).json({
        id: result.id,
        spatialBuckets: result.spatialBuckets,
        data: result.data,
      });
    } catch (err: unknown) {
      if (err instanceof SpatialBucketWriteError) {
        if (err.code === 'DOCUMENT_NOT_FOUND') {
          return res.status(404).json({ error: err.message });
        }
        return res.status(400).json({ error: err.message });
      }
      return sendSafeError(res, err, { message: 'Failed to update ERF parcel.' });
    }
  };
}
