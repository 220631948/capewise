/**
 * ============================================================
 * FILE: src/server/routes/processGeojsonRoute.ts
 * PURPOSE:
 *   Express handler factory for `POST /api/process-geojson`. Enforces
 *   strict tenant isolation on `imported_geojson/{layerId}` updates and
 *   immediately invalidates in-memory vector tile cache entries for the
 *   updated `layerId` after Firestore persistence succeeds.
 *
 * RESPONSIBILITIES:
 *   - Validate required `layerId` and `geojson` fields
 *   - Enforce tenant isolation for non-super-admin callers on both the
 *     request payload and the existing Firestore layer document
 *   - Persist processed status, featureCount, and processedAt timestamp
 *   - Immediately call `invalidateLayerTileCache` for `[layerId]` after
 *     Firestore persistence succeeds
 *
 * ARCHITECTURE ROLE:
 *   Mounted by `server.ts` behind `requireAuth()` on `POST /api/process-geojson`
 *   so GeoJSON layer updates never leave stale vector tiles in `tileCache`.
 *
 * KEY ELEMENTS:
 *   - ProcessGeojsonRouteDependencies
 *   - createProcessGeojsonHandler
 *
 * DEPENDENCIES:
 *   - express (Request, Response)
 *   - ../authGuard.ts (AuthedRequest)
 *   - ../http/tileCache.ts (invalidateLayerTileCache)
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated POST body `{ layerId, geojson, tenantId }`
 *   Output: `{ success: true, message }` + invalidated `tileCache` entries
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extracted from `server.ts` to add immediate
 *     `invalidateLayerTileCache` invalidation and enable direct integration
 *     testing.
 *
 * AI AGENT NOTES:
 *   - Never invalidate `tileCache` before Firestore persistence succeeds or
 *     on authorization failures.
 * ============================================================
 */

import type { Request, Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { invalidateLayerTileCache } from '../http/tileCache.ts';

export interface ProcessGeojsonLayerDocRefLike {
  get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  update: (data: Record<string, unknown>) => Promise<unknown>;
}

export interface ProcessGeojsonDbLike {
  collection: (name: string) => {
    doc: (id: string) => ProcessGeojsonLayerDocRefLike;
  };
}

export interface ProcessGeojsonRouteDependencies {
  getDb: () => ProcessGeojsonDbLike | null;
  tileCache: Record<string, unknown>;
  serverTimestamp: () => unknown;
  crossTenantLayerError?: string;
  sendSafeError?: (res: Response, err: unknown) => void;
}

export function createProcessGeojsonHandler(deps: ProcessGeojsonRouteDependencies) {
  const crossTenantLayerError =
    deps.crossTenantLayerError ?? 'Forbidden: Cannot process GeoJSON for another tenant';

  return async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { layerId, geojson, tenantId } = (req.body ?? {}) as {
      layerId?: unknown;
      geojson?: { features?: unknown[] };
      tenantId?: unknown;
    };

    if (typeof layerId !== 'string' || !layerId.trim() || !geojson) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const normalizedLayerId = layerId.trim();

    try {
      // Bearer verify + identity resolution handled by requireAuth (Phase 2).
      const { isSuperAdmin: isSuper, tenantId: callerTenantId } = (req as AuthedRequest).auth.identity;

      // Require explicit tenantId for non-super callers to prevent cross-tenant mutation
      if (!isSuper) {
        if (!tenantId) {
          return res.status(400).json({
            error: 'tenantId is required for this operation',
            code: 'TENANT_ID_REQUIRED',
          });
        }
        if (callerTenantId !== tenantId) {
          return res.status(403).json({
            error: 'Forbidden: Cannot process GeoJSON for a different tenant',
          });
        }
      }

      const layerRef = db.collection('imported_geojson').doc(normalizedLayerId);
      const layerSnap = await layerRef.get();
      if (layerSnap.exists) {
        const layerData = layerSnap.data();
        if (!isSuper && layerData?.tenantId && layerData.tenantId !== callerTenantId) {
          return res.status(403).json({ error: crossTenantLayerError });
        }
      }

      console.log(`Processing GeoJSON for layer ${normalizedLayerId}...`);
      const featureCount = Array.isArray(geojson.features) ? geojson.features.length : 0;

      await layerRef.update({
        status: 'processed',
        featureCount,
        processedAt: deps.serverTimestamp(),
      });

      invalidateLayerTileCache(deps.tileCache, [normalizedLayerId]);

      return res.json({
        success: true,
        message: `Successfully processed ${featureCount} features.`,
      });
    } catch (err) {
      console.error('GEOJSON_PROCESS_ERROR', err);
      if (deps.sendSafeError) {
        deps.sendSafeError(res, err);
        return;
      }
      return res.status(500).json({ error: 'Failed to process GeoJSON layer.' });
    }
  };
}
