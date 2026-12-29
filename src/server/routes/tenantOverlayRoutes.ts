/**
 * ============================================================
 * FILE: src/server/routes/tenantOverlayRoutes.ts
 * PURPOSE:
 *   Authenticated Express route handlers for pre-built tenant property
 *   overlays stored in Azure Blob Storage:
 *   - GET  /api/tiles/tenant-overlay/descriptor
 *   - POST /api/tiles/tenant-overlay/rebuild
 *   - POST /api/recompute-tiles
 *
 * RESPONSIBILITIES:
 *   - Enforce strict tenant isolation from verified req.auth.identity
 *   - Reject cross-tenant access attempts with HTTP 403
 *   - Validate manifest blobPath confinement to tenants/{tenantId}/overlays/
 *   - Mint short-lived (15-minute) read-only Azure Blob SAS URLs
 *   - Serve descriptors with Cache-Control: private, no-store
 *   - Lazily enqueue rate-limited `_jobs` `tile_recompute` tasks when a
 *     tenant overlay manifest is missing (404) or stale relative to the
 *     tenant's latest modification timestamp, without blocking the response
 *   - Queue asynchronous `_jobs` `tile_recompute` tasks without blocking
 *
 * ARCHITECTURE ROLE:
 *   Mounted inline in server.ts behind azureStorageLimiter + requireAuth()
 *   (and adminWriteLimiter + requireAuth() for /api/recompute-tiles).
 *   Separates private tenant overlays from the public PMTiles cadastral base
 *   layer so public descriptors never contain SAS tokens or tenant IDs.
 *
 * KEY ELEMENTS:
 *   - TenantOverlayRoutesDeps
 *   - DEFAULT_DESCRIPTOR_REBUILD_COOLDOWN_MS
 *   - createTenantOverlayDescriptorHandler
 *   - createTenantOverlayRebuildHandler
 *   - createRecomputeTilesHandler
 *   - mintAzureTenantOverlayReadSas
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - @azure/storage-blob (dynamic import for SAS minting)
 *   - ../authGuard (AuthedRequest, RequesterIdentity)
 *   - ../../types/tenantOverlay (contracts & path confinement)
 *   - ../../backend/tenantOverlayWorker (enqueueTileRecomputeJob)
 *
 * DATA FLOW:
 *   Input: authenticated request with verified identity (tenantId, isSuperAdmin)
 *   Output: short-lived TenantOverlayDescriptor JSON (200) or 403/404/503
 *
 * AI AGENT NOTES:
 *   - Never widen the tenants/{tenantId}/overlays/ prefix.
 *   - Never log or return AZURE_STORAGE_CONNECTION_STRING.
 *   - Authentication != authorization: always verify tenant ownership here.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { AuthedRequest, RequesterIdentity } from '../authGuard';
import { resolveTenantAccess } from '../tenantAuthorization';
import {
  TENANT_OVERLAY_SCHEMA_VERSION,
  assertTenantOverlayBlobPath,
  isValidTenantId,
  type TenantOverlayDescriptor,
  type TenantOverlayManifest,
} from '../../types/tenantOverlay';
import {
  TENANT_OVERLAY_STATE_DOC_ID,
  enqueueTileRecomputeJob,
  type FirestoreDbLike,
  type FirestoreDocLike,
} from '../../backend/tenantOverlayWorker';

export const DEFAULT_DESCRIPTOR_REBUILD_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_TRACKED_TENANTS = 1000;

export interface AzureTenantStorageConfig {
  connectionString: string;
  account: string;
  container: string;
}

export interface MintedTenantOverlaySas {
  artifactUrl: string;
  expiresOn: string;
}

export interface TenantOverlayRoutesDeps {
  getDb: () => FirestoreDbLike | null | undefined;
  getAzureStorageConfig: () => AzureTenantStorageConfig | null;
  mintReadSas?: (
    cfg: AzureTenantStorageConfig,
    blobPath: string,
    now: Date,
  ) => Promise<MintedTenantOverlaySas>;
  now?: () => Date;
  logger?: Pick<Console, 'warn' | 'error'>;
  /** Per-tenant cooldown window (ms) for lazy descriptor-triggered rebuilds. Defaults to 60s. */
  rebuildCooldownMs?: number;
  /** Optional hook to resolve the latest tenant parcel/overlay modification timestamp. */
  getLatestTenantModificationAt?: (
    db: FirestoreDbLike,
    tenantId: string,
  ) => Promise<Date | string | number | null>;
}

type TenantResolution =
  | { ok: true; tenantId: string }
  | { ok: false; status: number; code: string; message: string };

/**
 * Resolve and authorize the target tenantId from verified identity claims.
 * Non-super_admin callers are strictly confined to their own identity.tenantId.
 */
export function resolveAuthorizedTenantId(
  identity: RequesterIdentity,
  requestedTenantId: unknown,
): TenantResolution {
  const resolution = resolveTenantAccess(identity, requestedTenantId, {
    validator: isValidTenantId,
    trimClaimTenant: false,
    trimRequestedTenant: true,
    validateRequestedBeforeCrossTenant: true,
  });

  if (resolution.ok === false) {
    if (resolution.reason === 'invalid_requested_tenant') {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_TENANT_ID',
        message: 'Requested workspace identifier is invalid.',
      };
    }
    if (resolution.reason === 'cross_tenant') {
      return {
        ok: false,
        status: 403,
        code: 'TENANT_FORBIDDEN',
        message: 'Access denied for requested tenant overlay.',
      };
    }
    return {
      ok: false,
      status: 403,
      code: 'TENANT_REQUIRED',
      message: 'A tenant context is required to access tenant overlays.',
    };
  }

  return { ok: true, tenantId: resolution.tenantId };
}

/**
 * Default short-lived (15-minute) read-only Azure Blob SAS minter for a single
 * validated tenant overlay blob path.
 */
export async function mintAzureTenantOverlayReadSas(
  cfg: AzureTenantStorageConfig,
  blobPath: string,
  now: Date,
): Promise<MintedTenantOverlaySas> {
  const sdk = await import('@azure/storage-blob');
  const service = sdk.BlobServiceClient.fromConnectionString(cfg.connectionString);
  const credential = service.credential;
  if (!(credential instanceof sdk.StorageSharedKeyCredential)) {
    throw new Error('Azure credential type unsupported for SAS minting.');
  }
  const startsOn = new Date(now.getTime() - 5 * 60 * 1000);
  const expiresOn = new Date(now.getTime() + 15 * 60 * 1000);
  const permissions = sdk.BlobSASPermissions.parse('r');
  const sas = sdk.generateBlobSASQueryParameters(
    {
      containerName: cfg.container,
      blobName: blobPath,
      permissions,
      startsOn,
      expiresOn,
    },
    credential,
  ).toString();
  const blobUrl = `https://${cfg.account}.blob.core.windows.net/${cfg.container}/${blobPath}`;
  return {
    artifactUrl: `${blobUrl}?${sas}`,
    expiresOn: expiresOn.toISOString(),
  };
}

function toEpochMillis(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  if (value && typeof value === 'object') {
    const record = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
    };
    if (typeof record.toMillis === 'function') {
      const ms = record.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof record.toDate === 'function') {
      const ms = record.toDate().getTime();
      return Number.isNaN(ms) ? null : ms;
    }
    if (typeof record.seconds === 'number' && Number.isFinite(record.seconds)) {
      return record.seconds * 1000;
    }
    if (typeof record._seconds === 'number' && Number.isFinite(record._seconds)) {
      return record._seconds * 1000;
    }
  }
  return null;
}

function extractDocs(snap: { docs: FirestoreDocLike[]; forEach?: (cb: (doc: FirestoreDocLike) => void) => void }): FirestoreDocLike[] {
  if (Array.isArray(snap.docs)) return snap.docs;
  const collected: FirestoreDocLike[] = [];
  snap.forEach?.((doc) => collected.push(doc));
  return collected;
}

async function queryLatestCollectionUpdateMs(
  db: FirestoreDbLike,
  collectionName: 'property_data' | 'erfs',
  tenantId: string,
): Promise<number | null> {
  try {
    let query = db.collection(collectionName).where('tenantId', '==', tenantId);
    if (typeof query.orderBy === 'function') {
      query = query.orderBy('updatedAt', 'desc').limit(1);
    } else {
      query = query.limit(50);
    }
    const snap = await query.get();
    let maxMs: number | null = null;
    for (const doc of extractDocs(snap)) {
      const data = doc.data();
      if (!data || data.tenantId !== tenantId) continue;
      const candidate =
        toEpochMillis(data.updatedAt) ??
        toEpochMillis(data.modifiedAt) ??
        toEpochMillis(data.createdAt);
      if (candidate !== null && (maxMs === null || candidate > maxMs)) {
        maxMs = candidate;
      }
    }
    return maxMs;
  } catch {
    // Missing composite index or transient query failure must never fail descriptor reads.
    return null;
  }
}

async function resolveDefaultLatestTenantModificationMs(
  db: FirestoreDbLike,
  tenantId: string,
): Promise<number | null> {
  let latestMs: number | null = null;
  const consider = (candidate: number | null) => {
    if (candidate !== null && (latestMs === null || candidate > latestMs)) {
      latestMs = candidate;
    }
  };

  try {
    const stateDoc = await db
      .collection(`tenants/${tenantId}/tile_artifacts`)
      .doc(TENANT_OVERLAY_STATE_DOC_ID)
      .get();
    const stateData = stateDoc.data();
    if (stateData && stateDoc.exists !== false && (!stateData.tenantId || stateData.tenantId === tenantId)) {
      consider(toEpochMillis(stateData.dirtyAt) ?? toEpochMillis(stateData.updatedAt));
    }
  } catch {
    // Ignore missing/unreadable state doc.
  }

  const [propertyUpdateMs, erfUpdateMs] = await Promise.all([
    queryLatestCollectionUpdateMs(db, 'property_data', tenantId),
    queryLatestCollectionUpdateMs(db, 'erfs', tenantId),
  ]);
  consider(propertyUpdateMs);
  consider(erfUpdateMs);

  return latestMs;
}

/**
 * GET /api/tiles/tenant-overlay/descriptor
 * Returns a short-lived authorized descriptor for the caller's tenant overlay.
 * When the manifest is missing (404) or stale relative to the tenant's latest
 * modification timestamp, lazily enqueues a rate-limited `tile_recompute` job
 * without blocking on the background build.
 */
export function createTenantOverlayDescriptorHandler(
  deps: TenantOverlayRoutesDeps,
): RequestHandler {
  const mintReadSas = deps.mintReadSas ?? mintAzureTenantOverlayReadSas;
  const logger = deps.logger ?? console;
  const cooldownMs =
    typeof deps.rebuildCooldownMs === 'number' &&
    Number.isFinite(deps.rebuildCooldownMs) &&
    deps.rebuildCooldownMs >= 0
      ? deps.rebuildCooldownMs
      : DEFAULT_DESCRIPTOR_REBUILD_COOLDOWN_MS;
  const lastEnqueueByTenant = new Map<string, number>();

  const pruneCooldownMap = (nowMs: number) => {
    if (lastEnqueueByTenant.size <= MAX_COOLDOWN_TRACKED_TENANTS) return;
    for (const [key, ts] of lastEnqueueByTenant.entries()) {
      if (nowMs - ts >= cooldownMs) {
        lastEnqueueByTenant.delete(key);
      }
    }
  };

  const tryEnqueueLazyRebuild = async (
    db: FirestoreDbLike,
    tenantId: string,
    reason: string,
    nowMs: number,
  ): Promise<boolean> => {
    pruneCooldownMap(nowMs);
    const lastEnqueuedAt = lastEnqueueByTenant.get(tenantId);
    if (lastEnqueuedAt !== undefined && nowMs - lastEnqueuedAt < cooldownMs) {
      return false;
    }

    // Stamp before awaiting to deduplicate concurrent burst requests for the same tenant.
    lastEnqueueByTenant.set(tenantId, nowMs);
    try {
      await enqueueTileRecomputeJob(db, tenantId, { reason });
      return true;
    } catch (enqueueErr: unknown) {
      if (lastEnqueueByTenant.get(tenantId) === nowMs) {
        lastEnqueueByTenant.delete(tenantId);
      }
      const message = enqueueErr instanceof Error ? enqueueErr.message : String(enqueueErr);
      logger.warn(`[TenantOverlay] Lazy rebuild enqueue failed for tenant ${tenantId}:`, message);
      return false;
    }
  };

  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');

    const db = deps.getDb();
    if (!db) {
      res.status(503).json({
        code: 'STORAGE_UNAVAILABLE',
        message: 'Overlay metadata service is not initialized.',
      });
      return;
    }

    const { identity } = (req as AuthedRequest).auth;
    const resolution = resolveAuthorizedTenantId(identity, req.query?.tenantId);
    if ('code' in resolution) {
      res.status(resolution.status).json({
        code: resolution.code,
        message: resolution.message,
      });
      return;
    }

    const cfg = deps.getAzureStorageConfig();
    if (!cfg) {
      res.status(503).json({
        code: 'AZURE_STORAGE_UNCONFIGURED',
        message: 'Azure Blob Storage is not configured on this server.',
      });
      return;
    }

    const tenantId = resolution.tenantId;
    const now = deps.now ? deps.now() : new Date();
    const nowMs = now.getTime();

    try {
      const manifestDoc = await db
        .collection(`tenants/${tenantId}/tile_artifacts`)
        .doc('properties_overlay')
        .get();

      const raw = manifestDoc.data();
      if (!raw || manifestDoc.exists === false) {
        const rebuildQueued = await tryEnqueueLazyRebuild(
          db,
          tenantId,
          'descriptor_missing_manifest',
          nowMs,
        );
        res.status(404).json({
          code: 'TENANT_OVERLAY_NOT_FOUND',
          message: 'No pre-built tenant overlay artifact is available yet.',
          rebuildQueued,
        });
        return;
      }

      const manifest = raw as unknown as TenantOverlayManifest;
      if (manifest.tenantId !== tenantId) {
        res.status(403).json({
          code: 'TENANT_FORBIDDEN',
          message: 'Overlay manifest does not match caller tenant.',
        });
        return;
      }

      let safeBlobPath: string;
      try {
        safeBlobPath = assertTenantOverlayBlobPath(tenantId, manifest.blobPath);
      } catch {
        res.status(403).json({
          code: 'TENANT_FORBIDDEN',
          message: 'Overlay artifact path violates tenant isolation boundary.',
        });
        return;
      }

      // Check staleness relative to the tenant's latest property/overlay modification timestamp.
      const builtAtMs = toEpochMillis(manifest.builtAt);
      if (builtAtMs !== null) {
        let latestModMs: number | null = null;
        try {
          const latestRaw = deps.getLatestTenantModificationAt
            ? await deps.getLatestTenantModificationAt(db, tenantId)
            : await resolveDefaultLatestTenantModificationMs(db, tenantId);
          latestModMs = toEpochMillis(latestRaw);
        } catch (staleErr: unknown) {
          const staleMsg = staleErr instanceof Error ? staleErr.message : String(staleErr);
          logger.warn(`[TenantOverlay] Staleness check failed for tenant ${tenantId}:`, staleMsg);
        }

        if (latestModMs !== null && latestModMs > builtAtMs) {
          await tryEnqueueLazyRebuild(db, tenantId, 'descriptor_stale_manifest', nowMs);
        }
      }

      const { artifactUrl, expiresOn } = await mintReadSas(cfg, safeBlobPath, now);

      const descriptor: TenantOverlayDescriptor = {
        schemaVersion: TENANT_OVERLAY_SCHEMA_VERSION,
        tenantId,
        version: manifest.version,
        artifactUrl,
        expiresOn,
        sha256: manifest.sha256,
        featureCount: manifest.featureCount,
        builtAt: manifest.builtAt,
        crs: 'EPSG:4326',
        consistencyModel: 'eventual',
      };

      res.status(200).json(descriptor);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to serve tenant overlay descriptor.';
      logger.error('[TenantOverlay] Descriptor request failed:', message);
      res.status(500).json({
        code: 'TENANT_OVERLAY_ERROR',
        message: 'Failed to resolve tenant overlay descriptor.',
      });
    }
  };
}

/**
 * POST /api/tiles/tenant-overlay/rebuild
 * Enqueues an asynchronous `_jobs` `tile_recompute` task for the caller's tenant.
 */
export function createTenantOverlayRebuildHandler(
  deps: Pick<TenantOverlayRoutesDeps, 'getDb' | 'logger'>,
): RequestHandler {
  const logger = deps.logger ?? console;

  return async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({
        code: 'STORAGE_UNAVAILABLE',
        message: 'Overlay job queue is not initialized.',
      });
      return;
    }

    const { identity } = (req as AuthedRequest).auth;
    const requestedTenant = (req.body as Record<string, unknown> | undefined)?.tenantId;
    const resolution = resolveAuthorizedTenantId(identity, requestedTenant);
    if ('code' in resolution) {
      res.status(resolution.status).json({
        code: resolution.code,
        message: resolution.message,
      });
      return;
    }

    try {
      const queued = await enqueueTileRecomputeJob(db, resolution.tenantId, {
        reason: 'api_rebuild_request',
      });
      res.status(202).json({
        jobId: queued.jobId,
        tenantId: queued.tenantId,
        status: 'pending',
        consistencyModel: 'eventual',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to queue rebuild.';
      logger.error('[TenantOverlay] Failed to queue rebuild job:', message);
      res.status(500).json({
        code: 'TENANT_OVERLAY_QUEUE_ERROR',
        message: 'Failed to enqueue tenant overlay rebuild.',
      });
    }
  };
}

/**
 * POST /api/recompute-tiles
 * Enqueues an asynchronous `_jobs` `tile_recompute` task for the authorized tenant.
 * Replaces the legacy simulated `setTimeout` stub with real job queuing.
 */
export function createRecomputeTilesHandler(
  deps: Pick<TenantOverlayRoutesDeps, 'getDb' | 'logger'>,
): RequestHandler {
  const logger = deps.logger ?? console;

  return async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({
        error: 'Overlay job queue is not initialized.',
        code: 'STORAGE_UNAVAILABLE',
        message: 'Overlay job queue is not initialized.',
      });
      return;
    }

    const { identity } = (req as AuthedRequest).auth;
    const body = (req.body as Record<string, unknown> | undefined) ?? {};
    const requestedTenant = body.tenantId;
    const resolution = resolveAuthorizedTenantId(identity, requestedTenant);
    if ('code' in resolution) {
      res.status(resolution.status).json({
        error: resolution.message,
        code: resolution.code,
        message: resolution.message,
      });
      return;
    }

    const rawCollection = typeof body.dataCollection === 'string' ? body.dataCollection.trim() : '';
    const sanitizedCollection = rawCollection.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 64);
    const reason = sanitizedCollection
      ? `recompute_tiles:${sanitizedCollection}`
      : 'recompute_tiles';

    try {
      const queued = await enqueueTileRecomputeJob(db, resolution.tenantId, { reason });
      res.status(202).json({
        success: true,
        jobId: queued.jobId,
        tenantId: queued.tenantId,
        status: 'pending',
        consistencyModel: 'eventual',
        message: 'Tile recomputation queued for background processing.',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to queue tile recomputation.';
      logger.error('[TenantOverlay] Failed to queue tile recompute job:', message);
      res.status(500).json({
        error: 'Failed to enqueue tile recomputation job.',
        code: 'TENANT_OVERLAY_QUEUE_ERROR',
        message: 'Failed to enqueue tile recomputation job.',
      });
    }
  };
}
