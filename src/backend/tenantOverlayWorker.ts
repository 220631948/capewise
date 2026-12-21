/**
 * ============================================================
 * FILE: src/backend/tenantOverlayWorker.ts
 * PURPOSE:
 *   Asynchronous background worker extending the `_jobs` `tile_recompute`
 *   architecture. Queries tenant-scoped `property_data` and `erfs` records
 *   from Firestore, validates EPSG:4326 geometries (rejecting Null Island),
 *   uploads versioned static overlay artifacts to tenant-isolated Azure
 *   Blob Storage paths, and records credential-free manifests in Firestore.
 *
 * RESPONSIBILITIES:
 *   - Query Firestore with strict tenantId filters (never full scans)
 *   - Validate [lng, lat] EPSG:4326 bounds and reject [0, 0] Null Island
 *   - Build deterministic GeoJSON overlay artifacts with SHA-256 digests
 *   - Upload artifacts to tenants/{tenantId}/overlays/properties-{version}.geojson
 *   - Persist credential-free TenantOverlayManifest under
 *     tenants/{tenantId}/tile_artifacts/properties_overlay
 *   - Poll and deduplicate `_jobs` `tile_recompute` queue entries
 *
 * ARCHITECTURE ROLE:
 *   Decouples tenant property updates from map-rendering request paths so
 *   high-zoom map loads execute zero live Firestore reads and zero
 *   in-request geojson-vt builds.
 *
 * KEY ELEMENTS:
 *   - extractTenantOverlayFeatures
 *   - buildAndPublishTenantOverlay
 *   - enqueueTileRecomputeJob
 *   - processPendingTileRecomputeJobs
 *   - createAzureTenantOverlayBlobStore
 *   - startTenantOverlayWorker
 *
 * DEPENDENCIES:
 *   - node:crypto (SHA-256 digest)
 *   - @azure/storage-blob (dynamic import for Azure Blob upload)
 *   - ../types/tenantOverlay (contracts & blob path confinement)
 *
 * DATA FLOW:
 *   Input: `_jobs` tile_recompute queue + tenant Firestore collections
 *   Output: Azure Blob artifact + Firestore TenantOverlayManifest
 *
 * CHANGE NOTES:
 *   - Brief eventual consistency (seconds to minutes) applies between
 *     property writes and rebuilt tenant overlay artifacts.
 *   - Uses Azure Blob Storage (app-uploads container); Firebase Storage
 *     is not provisioned in production.
 *
 * AI AGENT NOTES:
 *   - Never log or persist AZURE_STORAGE_CONNECTION_STRING or SAS tokens.
 *   - Always enforce tenantId filtering both in Firestore queries and in
 *     result-row verification.
 * ============================================================
 */

import crypto from 'node:crypto';
import {
  TENANT_OVERLAY_SCHEMA_VERSION,
  assertTenantOverlayBlobPath,
  buildTenantOverlayBlobPath,
  isValidTenantId,
  type TenantOverlayManifest,
} from '../types/tenantOverlay';

export interface FirestoreDocLike {
  id: string;
  data: () => Record<string, unknown> | undefined;
  exists?: boolean;
  ref?: {
    update: (data: Record<string, unknown>) => Promise<unknown>;
  };
}

export interface FirestoreSnapshotLike {
  docs: FirestoreDocLike[];
  forEach?: (cb: (doc: FirestoreDocLike) => void) => void;
}

export interface FirestoreQueryLike {
  where: (field: string, op: string, value: unknown) => FirestoreQueryLike;
  limit: (count: number) => FirestoreQueryLike;
  get: () => Promise<FirestoreSnapshotLike>;
}

export interface FirestoreDocRefLike {
  get: () => Promise<FirestoreDocLike>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
  update: (data: Record<string, unknown>) => Promise<unknown>;
}

export interface FirestoreCollectionLike extends FirestoreQueryLike {
  doc: (id: string) => FirestoreDocRefLike;
  add: (data: Record<string, unknown>) => Promise<{ id: string }>;
}

export interface FirestoreDbLike {
  collection: (path: string) => FirestoreCollectionLike;
}

export interface TenantOverlayBlobStore {
  upload: (blobPath: string, payload: Buffer, contentType: string) => Promise<void>;
}

export interface TenantOverlayWorkerDeps {
  db: FirestoreDbLike;
  blobStore: TenantOverlayBlobStore;
  now?: () => Date;
  logger?: Pick<Console, 'info' | 'warn' | 'error'>;
}

export interface TenantOverlayBuildResult {
  manifest: TenantOverlayManifest;
  geojson: GeoJSON.FeatureCollection;
}

export interface ProcessJobsResult {
  processedTenants: string[];
  completedJobs: number;
  failedJobs: number;
}

/** Validate a single [lng, lat] EPSG:4326 position and reject Null Island [0, 0]. */
export function isValidLonLatPosition(pos: unknown): pos is [number, number] {
  if (!Array.isArray(pos) || pos.length < 2) return false;
  const lng = pos[0];
  const lat = pos[1];
  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  if (lng === 0 && lat === 0) return false;
  return true;
}

function isValidPolygonCoordinates(coords: unknown): coords is number[][][] {
  if (!Array.isArray(coords) || coords.length === 0) return false;
  for (const ring of coords) {
    if (!Array.isArray(ring) || ring.length < 4) return false;
    for (const pos of ring) {
      if (!isValidLonLatPosition(pos)) return false;
    }
  }
  return true;
}

function toDocs(snap: FirestoreSnapshotLike): FirestoreDocLike[] {
  if (Array.isArray(snap.docs)) return snap.docs;
  const collected: FirestoreDocLike[] = [];
  snap.forEach?.((doc) => collected.push(doc));
  return collected;
}

/**
 * Extract tenant-scoped property_data and erfs features from Firestore.
 * Uses server-side `where('tenantId', '==', tenantId)` filters and double-checks
 * every document's tenantId before emitting EPSG:4326 GeoJSON features.
 */
export async function extractTenantOverlayFeatures(
  db: FirestoreDbLike,
  tenantId: string,
): Promise<GeoJSON.FeatureCollection> {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }

  const [propertySnap, erfsSnap] = await Promise.all([
    db.collection('property_data').where('tenantId', '==', tenantId).get(),
    db.collection('erfs').where('tenantId', '==', tenantId).get(),
  ]);

  const features: GeoJSON.Feature[] = [];
  const seenKeys = new Set<string>();

  for (const doc of toDocs(propertySnap)) {
    const data = doc.data();
    if (!data || data.tenantId !== tenantId) continue;
    const dedupeKey = `property_data:${doc.id}`;
    if (seenKeys.has(dedupeKey)) continue;

    const valuationObj = data.valuation as Record<string, unknown> | undefined;
    const riskObj = data.risk as Record<string, unknown> | undefined;
    const baseProps = {
      id: doc.id,
      sourceCollection: 'property_data',
      erfNumber: typeof data.erfNumber === 'string' ? data.erfNumber : '',
      valuation: typeof valuationObj?.estimatedValue === 'number' ? valuationObj.estimatedValue : 0,
      riskScore: typeof riskObj?.totalScore === 'number' ? riskObj.totalScore : 0,
      propertyType: typeof data.propertyType === 'string' ? data.propertyType : '',
      tenantId,
    };

    if (isValidPolygonCoordinates(data.coordinates)) {
      seenKeys.add(dedupeKey);
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: data.coordinates,
        },
        properties: baseProps,
      });
    } else {
      const loc = data.location as Record<string, unknown> | undefined;
      if (loc && isValidLonLatPosition([loc.lng, loc.lat])) {
        seenKeys.add(dedupeKey);
        features.push({
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: [loc.lng as number, loc.lat as number],
          },
          properties: baseProps,
        });
      }
    }
  }

  for (const doc of toDocs(erfsSnap)) {
    const data = doc.data();
    if (!data || data.tenantId !== tenantId) continue;
    const dedupeKey = `erfs:${doc.id}`;
    if (seenKeys.has(dedupeKey)) continue;

    if (isValidPolygonCoordinates(data.coordinates)) {
      seenKeys.add(dedupeKey);
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: data.coordinates,
        },
        properties: {
          id: doc.id,
          sourceCollection: 'erfs',
          erfNumber: typeof data.erfNumber === 'string' ? data.erfNumber : '',
          valuation: typeof data.valuationZar === 'number' ? data.valuationZar : 0,
          propertyType: typeof data.propertyType === 'string' ? data.propertyType : '',
          suburb: typeof data.allotmentArea === 'string' ? data.allotmentArea : '',
          tenantId,
        },
      });
    }
  }

  // Deterministic feature ordering by id for reproducible SHA-256 digests
  features.sort((a, b) => {
    const aId = String(a.properties?.id ?? '');
    const bId = String(b.properties?.id ?? '');
    return aId.localeCompare(bId);
  });

  return {
    type: 'FeatureCollection',
    features,
  };
}

/**
 * Build a tenant overlay artifact from tenant-scoped Firestore queries,
 * upload it to tenant-isolated Azure Blob Storage, and persist the manifest.
 */
export async function buildAndPublishTenantOverlay(
  deps: TenantOverlayWorkerDeps,
  tenantId: string,
): Promise<TenantOverlayBuildResult> {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }

  const now = deps.now ? deps.now() : new Date();
  const builtAt = now.toISOString();
  const geojson = await extractTenantOverlayFeatures(deps.db, tenantId);
  const serialized = JSON.stringify(geojson);
  const payload = Buffer.from(serialized, 'utf8');
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex');

  const timestampCompact = builtAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const version = `v${timestampCompact}-${sha256.slice(0, 8)}`;
  const blobPath = assertTenantOverlayBlobPath(
    tenantId,
    buildTenantOverlayBlobPath(tenantId, version),
  );

  await deps.blobStore.upload(blobPath, payload, 'application/geo+json');

  const manifest: TenantOverlayManifest = {
    schemaVersion: TENANT_OVERLAY_SCHEMA_VERSION,
    tenantId,
    version,
    blobPath,
    sha256,
    bytes: payload.byteLength,
    featureCount: geojson.features.length,
    builtAt,
    crs: 'EPSG:4326',
  };

  await deps.db
    .collection(`tenants/${tenantId}/tile_artifacts`)
    .doc('properties_overlay')
    .set(manifest as unknown as Record<string, unknown>, { merge: false });

  return { manifest, geojson };
}

/**
 * Enqueue an asynchronous `_jobs` `tile_recompute` document for a tenant.
 */
export async function enqueueTileRecomputeJob(
  db: FirestoreDbLike,
  tenantId: string,
  options: { affectedPoint?: { lat: number; lng: number } | null; reason?: string } = {},
): Promise<{ jobId: string; tenantId: string }> {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }
  const ref = await db.collection('_jobs').add({
    type: 'tile_recompute',
    tenantId,
    affectedPoint: options.affectedPoint ?? null,
    reason: options.reason ?? 'property_update',
    status: 'pending',
    createdAt: new Date().toISOString(),
  });
  return { jobId: ref.id, tenantId };
}

/**
 * Poll pending `_jobs` entries of type `tile_recompute`, deduplicate by tenantId,
 * rebuild and publish each tenant's static overlay artifact, and update job states.
 */
export async function processPendingTileRecomputeJobs(
  deps: TenantOverlayWorkerDeps,
  options: { maxJobs?: number } = {},
): Promise<ProcessJobsResult> {
  const maxJobs = options.maxJobs ?? 25;
  const logger = deps.logger ?? console;
  const snap = await deps.db
    .collection('_jobs')
    .where('type', '==', 'tile_recompute')
    .where('status', '==', 'pending')
    .limit(maxJobs)
    .get();

  const docs = toDocs(snap);
  if (docs.length === 0) {
    return { processedTenants: [], completedJobs: 0, failedJobs: 0 };
  }

  // Group pending jobs by tenantId so burst writes trigger only one rebuild per tenant
  const jobsByTenant = new Map<string, FirestoreDocLike[]>();
  const invalidJobs: FirestoreDocLike[] = [];

  for (const doc of docs) {
    const data = doc.data();
    const tenantId = data?.tenantId;
    if (!isValidTenantId(tenantId)) {
      invalidJobs.push(doc);
      continue;
    }
    const list = jobsByTenant.get(tenantId) ?? [];
    list.push(doc);
    jobsByTenant.set(tenantId, list);
  }

  let completedJobs = 0;
  let failedJobs = 0;
  const processedTenants: string[] = [];

  for (const invalidDoc of invalidJobs) {
    failedJobs += 1;
    await invalidDoc.ref?.update({
      status: 'failed',
      error: 'Invalid or missing tenantId on tile_recompute job.',
      updatedAt: (deps.now ? deps.now() : new Date()).toISOString(),
    });
  }

  for (const [tenantId, tenantJobs] of jobsByTenant.entries()) {
    const startedAt = (deps.now ? deps.now() : new Date()).toISOString();
    await Promise.all(
      tenantJobs.map((job) =>
        job.ref?.update({
          status: 'processing',
          updatedAt: startedAt,
        }),
      ),
    );

    try {
      const { manifest } = await buildAndPublishTenantOverlay(deps, tenantId);
      const completedAt = (deps.now ? deps.now() : new Date()).toISOString();
      await Promise.all(
        tenantJobs.map((job) =>
          job.ref?.update({
            status: 'completed',
            version: manifest.version,
            artifactPath: manifest.blobPath,
            updatedAt: completedAt,
            completedAt,
          }),
        ),
      );
      processedTenants.push(tenantId);
      completedJobs += tenantJobs.length;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Tenant overlay build failed.';
      logger.error(`[TenantOverlayWorker] Failed for tenant ${tenantId}:`, message);
      const failedAt = (deps.now ? deps.now() : new Date()).toISOString();
      await Promise.all(
        tenantJobs.map((job) =>
          job.ref?.update({
            status: 'failed',
            error: message,
            updatedAt: failedAt,
          }),
        ),
      );
      failedJobs += tenantJobs.length;
    }
  }

  return { processedTenants, completedJobs, failedJobs };
}

/**
 * Create an Azure Blob Storage uploader backed by AZURE_STORAGE_CONNECTION_STRING.
 */
export function createAzureTenantOverlayBlobStore(config: {
  connectionString: string;
  container: string;
}): TenantOverlayBlobStore {
  return {
    async upload(blobPath: string, payload: Buffer, contentType: string): Promise<void> {
      const sdk = await import('@azure/storage-blob');
      const service = sdk.BlobServiceClient.fromConnectionString(config.connectionString);
      const containerClient = service.getContainerClient(config.container);
      const blockBlobClient = containerClient.getBlockBlobClient(blobPath);
      await blockBlobClient.uploadData(payload, {
        blobHTTPHeaders: {
          blobContentType: contentType,
          blobCacheControl: 'private, max-age=300',
        },
      });
    },
  };
}

/**
 * Start a non-blocking periodic worker polling `_jobs` for `tile_recompute` tasks.
 * Returns a stop() handle. Timer is unref()'d so it never blocks graceful shutdown.
 */
export function startTenantOverlayWorker(
  deps: TenantOverlayWorkerDeps,
  options: { intervalMs?: number; enabled?: boolean } = {},
): { stop: () => void } {
  const enabled = options.enabled ?? process.env.TENANT_OVERLAY_WORKER_ENABLED !== 'false';
  if (!enabled) {
    return { stop: () => undefined };
  }

  const intervalMs = Math.max(5_000, options.intervalMs ?? 30_000);
  const logger = deps.logger ?? console;
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processPendingTileRecomputeJobs(deps);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn('[TenantOverlayWorker] Poll cycle failed:', message);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    stop: () => clearInterval(timer),
  };
}
