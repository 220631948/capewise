/**
 * ============================================================
 * FILE: src/server/routes/processGeojsonRoute.ts
 * PURPOSE:
 *   Authenticated Express route handler for POST /api/process-geojson.
 *   Updates imported GeoJSON layer processing metadata in Firestore,
 *   invalidates cached vector tiles for the written layerId, and enqueues
 *   a coalesced `tile_recompute` job when tenant parcel collections
 *   (`erfs` or `property_data`) are affected.
 *
 * RESPONSIBILITIES:
 *   - Enforce strict tenant isolation from verified req.auth.identity
 *   - Persist processed status, featureCount, and timestamp on
 *     `imported_geojson/{layerId}`
 *   - Call `invalidateLayerTileCache` for the written `layerId` after
 *     persistence completes
 *   - Enqueue a coalesced `tile_recompute` job when tenant parcel
 *     collections are modified
 *
 * ARCHITECTURE ROLE:
 *   Mounted inline in server.ts behind `requireAuth()`. Extracted for
 *   deterministic integration testing without booting the full server.
 *
 * KEY ELEMENTS:
 *   - ProcessGeojsonRouteDeps
 *   - createProcessGeojsonHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler, Response)
 *   - ../authGuard (AuthedRequest)
 *   - ../http/tileCache (invalidateLayerTileCache)
 *   - ../../backend/tenantOverlayWorker (enqueueTileRecomputeJob, FirestoreDbLike)
 *   - ../../types/tenantOverlay (isValidTenantId)
 *
 * DATA FLOW:
 *   Input: authenticated POST { layerId, geojson, tenantId?, collection?, targetCollection? }
 *   Output: JSON { success, message, cacheInvalidated, overlayRecomputeQueued }
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extracted from server.ts and wired to `invalidateLayerTileCache`
 *     and `enqueueTileRecomputeJob`.
 *
 * AI AGENT NOTES:
 *   - Never log or store storage credentials or SAS URLs in `_jobs`.
 *   - Preserve strict tenant isolation for non-super_admin callers.
 * ============================================================
 */

import type { RequestHandler, Response } from 'express';
import type { AuthedRequest } from '../authGuard';
import { invalidateLayerTileCache } from '../http/tileCache';
import {
  enqueueTileRecomputeJob,
  type FirestoreDbLike,
} from '../../backend/tenantOverlayWorker';
import { isValidTenantId } from '../../types/tenantOverlay';

const TENANT_PARCEL_COLLECTIONS = new Set(['erfs', 'property_data']);

export interface ProcessGeojsonRouteDeps {
  getDb: () => FirestoreDbLike | null | undefined;
  getAdminApp: () => unknown;
  tileCache: Record<string, unknown>;
  serverTimestamp: () => unknown;
  invalidateLayerCache?: (
    tileCache: Record<string, unknown>,
    layerIds: readonly string[],
  ) => number;
  enqueueRecompute?: (
    db: FirestoreDbLike,
    tenantId: string,
    options?: { reason?: string },
  ) => Promise<{ jobId: string; tenantId: string; coalesced?: boolean }>;
  sendSafeError?: (res: Response, err: unknown) => void;
  logger?: Pick<Console, 'log' | 'warn' | 'error'>;
}

export function createProcessGeojsonHandler(
  deps: ProcessGeojsonRouteDeps,
): RequestHandler {
  const invalidateCache = deps.invalidateLayerCache ?? invalidateLayerTileCache;
  const enqueueRecompute = deps.enqueueRecompute ?? enqueueTileRecomputeJob;
  const logger = deps.logger ?? console;

  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      res.status(500).json({ error: 'Firebase Admin not initialized' });
      return;
    }

    const body = (req.body as Record<string, unknown> | undefined) ?? {};
    const layerId = typeof body.layerId === 'string' ? body.layerId.trim() : '';
    const geojson = body.geojson as { features?: unknown[] } | undefined;
    const tenantId = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';

    if (!layerId || !geojson) {
      res.status(400).json({ error: 'Missing required fields' });
      return;
    }

    try {
      const { isSuperAdmin: isSuper, tenantId: callerTenantId } = (req as AuthedRequest).auth.identity;

      if (!isSuper) {
        if (!tenantId) {
          res.status(400).json({
            error: 'tenantId is required for this operation',
            code: 'TENANT_ID_REQUIRED',
          });
          return;
        }
        if (callerTenantId !== tenantId) {
          res.status(403).json({
            error: 'Forbidden: Cannot process GeoJSON for a different tenant',
          });
          return;
        }
      }

      const layerRef = db.collection('imported_geojson').doc(layerId);
      const layerSnap = await layerRef.get();
      const layerData = layerSnap.exists === false ? undefined : layerSnap.data();
      if (layerSnap.exists !== false && layerData) {
        if (!isSuper && layerData.tenantId && layerData.tenantId !== callerTenantId) {
          res.status(403).json({
            error: 'Forbidden: Cannot process GeoJSON for another tenant',
          });
          return;
        }
      }

      logger.log(`Processing GeoJSON for layer ${layerId}...`);
      const featureCount = Array.isArray(geojson.features) ? geojson.features.length : 0;

      await layerRef.update({
        status: 'processed',
        featureCount,
        processedAt: deps.serverTimestamp(),
      });

      invalidateCache(deps.tileCache, [layerId]);

      const rawTargetCollection =
        typeof body.targetCollection === 'string'
          ? body.targetCollection.trim()
          : typeof body.collection === 'string'
            ? body.collection.trim()
            : typeof layerData?.targetCollection === 'string'
              ? layerData.targetCollection.trim()
              : '';

      const effectiveTenantId =
        tenantId ||
        (typeof layerData?.tenantId === 'string' ? layerData.tenantId.trim() : '') ||
        callerTenantId ||
        '';

      let overlayRecomputeQueued = false;
      if (
        TENANT_PARCEL_COLLECTIONS.has(rawTargetCollection) &&
        isValidTenantId(effectiveTenantId)
      ) {
        try {
          await enqueueRecompute(db, effectiveTenantId, {
            reason: `process_geojson:${rawTargetCollection}:${layerId}`,
          });
          overlayRecomputeQueued = true;
        } catch (queueErr: unknown) {
          const message = queueErr instanceof Error ? queueErr.message : String(queueErr);
          logger.warn('[ProcessGeojson] Failed to enqueue tile_recompute job:', message);
        }
      }

      res.json({
        success: true,
        message: `Successfully processed ${featureCount} features.`,
        overlayRecomputeQueued,
      });
    } catch (err: unknown) {
      logger.error('GEOJSON_PROCESS_ERROR', err);
      if (deps.sendSafeError) {
        deps.sendSafeError(res, err);
      } else {
        res.status(500).json({ error: 'Failed to process GeoJSON' });
      }
    }
  };
}
