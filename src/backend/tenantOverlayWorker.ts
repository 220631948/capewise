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
 *   - Query Firestore with strict tenantId filters, field projection, and
 *     cursor pagination (never full-document unbounded scans)
 *   - Validate [lng, lat] EPSG:4326 bounds and reject [0, 0] Null Island
 *   - Build deterministic GeoJSON overlay artifacts with SHA-256 digests
 *   - Upload artifacts to tenants/{tenantId}/overlays/properties-{version}.geojson
 *     using a cached Azure Blob ContainerClient
 *   - Persist credential-free TenantOverlayManifest under
 *     tenants/{tenantId}/tile_artifacts/properties_overlay
 *   - Poll, deduplicate, and process `_jobs` `tile_recompute` queue entries
 *     with bounded tenant concurrency and batched Firestore status writes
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
  select?: (...fields: string[]) => FirestoreQueryLike;
  orderBy?: (field: string, directionStr?: 'asc' | 'desc') => FirestoreQueryLike;
  startAfter?: (...fieldValues: unknown[]) => FirestoreQueryLike;
  limit: (count: number) => FirestoreQueryLike;
  get: () => Promise<FirestoreSnapshotLike>;
}

export interface FirestoreWriteBatchLike {
  update: (ref: NonNullable<FirestoreDocLike['ref']>, data: Record<string, unknown>) => unknown;
  commit: () => Promise<unknown>;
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

export interface FirestoreTransactionLike {
  get: (ref: FirestoreDocRefLike) => Promise<FirestoreDocLike>;
  update: (ref: FirestoreDocRefLike, data: Record<string, unknown>) => unknown;
}

export interface FirestoreDbLike {
  collection: (path: string) => FirestoreCollectionLike;
  batch?: () => FirestoreWriteBatchLike;
  runTransaction?: <T>(
    updateFunction: (transaction: FirestoreTransactionLike) => Promise<T>,
  ) => Promise<T>;
}

export interface TenantOverlayBlobStore {
  upload: (blobPath: string, payload: Buffer, contentType: string) => Promise<void>;
}

export interface TenantOverlayErrorContext {
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

export type TenantOverlayErrorReporter = (
  error: unknown,
  context?: TenantOverlayErrorContext,
) => void;

export interface TenantOverlayWorkerDeps {
  db: FirestoreDbLike;
  blobStore: TenantOverlayBlobStore;
  now?: () => Date;
  logger?: Pick<Console, 'info' | 'warn' | 'error'>;
  pageSize?: number;
  captureException?: TenantOverlayErrorReporter;
  workerId?: string;
  leaseDurationMs?: number;
  leaseRenewIntervalMs?: number;
  maxAttempts?: number;
}

export interface TenantOverlayWorkerHandle {
  stop: (timeoutMs?: number) => Promise<void>;
}

export interface ExtractTenantOverlayOptions {
  pageSize?: number;
}

export interface ProcessJobsOptions {
  maxJobs?: number;
  maxConcurrentTenants?: number;
  workerId?: string;
  leaseDurationMs?: number;
  leaseRenewIntervalMs?: number;
  maxAttempts?: number;
}

export interface RecoverStaleJobsOptions {
  maxJobs?: number;
  maxAttempts?: number;
  workerId?: string;
}

export interface RecoverStaleJobsResult {
  requeuedJobs: number;
  failedJobs: number;
}

export interface AzureStorageBlobModuleLike {
  BlobServiceClient: {
    fromConnectionString: (connectionString: string) => {
      getContainerClient: (container: string) => {
        getBlockBlobClient: (blobPath: string) => {
          uploadData: (
            data: Buffer,
            options?: {
              blobHTTPHeaders?: {
                blobContentType?: string;
                blobCacheControl?: string;
              };
            },
          ) => Promise<unknown>;
        };
      };
    };
  };
}

export const DEFAULT_OVERLAY_PAGE_SIZE = 500;
export const DEFAULT_MAX_CONCURRENT_TENANTS = 3;
export const DEFAULT_JOB_LEASE_MS = 120_000;
export const DEFAULT_MAX_JOB_ATTEMPTS = 3;
export const DEFAULT_WORKER_SHUTDOWN_TIMEOUT_MS = 10_000;
const MAX_CONCURRENT_TENANTS_CAP = 10;
const FIRESTORE_BATCH_LIMIT = 500;

export const PROPERTY_DATA_OVERLAY_FIELDS = [
  'tenantId',
  'erfNumber',
  'valuation.estimatedValue',
  'risk.totalScore',
  'propertyType',
  'coordinates',
  'location',
] as const;

export const ERFS_OVERLAY_FIELDS = [
  'tenantId',
  'erfNumber',
  'valuationZar',
  'propertyType',
  'allotmentArea',
  'coordinates',
] as const;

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

async function forEachTenantCollectionDoc(
  db: FirestoreDbLike,
  collectionName: string,
  tenantId: string,
  selectFields: readonly string[],
  pageSize: number,
  onDoc: (doc: FirestoreDocLike) => void,
): Promise<void> {
  let baseQuery = db.collection(collectionName).where('tenantId', '==', tenantId);
  if (typeof baseQuery.select === 'function') {
    baseQuery = baseQuery.select(...selectFields);
  }

  const supportsCursorPagination =
    typeof baseQuery.orderBy === 'function' && typeof baseQuery.startAfter === 'function';

  if (!supportsCursorPagination) {
    const snap = await baseQuery.get();
    for (const doc of toDocs(snap)) {
      onDoc(doc);
    }
    return;
  }

  const orderedQuery = baseQuery.orderBy!('__name__');
  let cursor: FirestoreDocLike | undefined;

  while (true) {
    let pageQuery = orderedQuery;
    if (cursor !== undefined) {
      pageQuery = pageQuery.startAfter!(cursor);
    }
    const snap = await pageQuery.limit(pageSize).get();
    const docs = toDocs(snap);

    for (const doc of docs) {
      onDoc(doc);
    }

    if (docs.length < pageSize) {
      break;
    }

    const lastDoc = docs[docs.length - 1];
    if (!lastDoc || (cursor !== undefined && lastDoc.id === cursor.id)) {
      break;
    }
    cursor = lastDoc;
  }
}

/**
 * Extract tenant-scoped property_data and erfs features from Firestore.
 * Uses server-side `where('tenantId', '==', tenantId)` filters, field projection,
 * and cursor pagination ordered by document ID when supported by the client,
 * double-checking every document's tenantId before emitting EPSG:4326 GeoJSON features.
 */
export async function extractTenantOverlayFeatures(
  db: FirestoreDbLike,
  tenantId: string,
  options: ExtractTenantOverlayOptions = {},
): Promise<GeoJSON.FeatureCollection> {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }

  const rawPageSize = options.pageSize ?? DEFAULT_OVERLAY_PAGE_SIZE;
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.floor(rawPageSize)
      : DEFAULT_OVERLAY_PAGE_SIZE;

  const features: GeoJSON.Feature[] = [];
  const seenKeys = new Set<string>();

  await forEachTenantCollectionDoc(
    db,
    'property_data',
    tenantId,
    PROPERTY_DATA_OVERLAY_FIELDS,
    pageSize,
    (doc) => {
      const data = doc.data();
      if (!data || data.tenantId !== tenantId) return;
      const dedupeKey = `property_data:${doc.id}`;
      if (seenKeys.has(dedupeKey)) return;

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
    },
  );

  await forEachTenantCollectionDoc(
    db,
    'erfs',
    tenantId,
    ERFS_OVERLAY_FIELDS,
    pageSize,
    (doc) => {
      const data = doc.data();
      if (!data || data.tenantId !== tenantId) return;
      const dedupeKey = `erfs:${doc.id}`;
      if (seenKeys.has(dedupeKey)) return;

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
    },
  );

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
  const geojson = await extractTenantOverlayFeatures(deps.db, tenantId, {
    pageSize: deps.pageSize,
  });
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

function createWorkerId(explicitWorkerId?: string): string {
  if (typeof explicitWorkerId === 'string' && explicitWorkerId.trim().length > 0) {
    return explicitWorkerId.trim();
  }
  return `overlay-worker-${process.pid}-${crypto.randomUUID()}`;
}

function getPositiveInt(value: number | undefined, fallback: number, min = 1): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= min) {
    return Math.floor(value);
  }
  return fallback;
}

function reportWorkerError(
  deps: Pick<TenantOverlayWorkerDeps, 'captureException'>,
  error: unknown,
  tags: Record<string, string>,
  extra?: Record<string, unknown>,
): void {
  if (typeof deps.captureException !== 'function') return;
  try {
    deps.captureException(error, {
      tags: {
        component: 'tenant_overlay_worker',
        ...tags,
      },
      extra,
    });
  } catch {
    // Telemetry must never crash background job execution.
  }
}

async function commitJobUpdates(
  db: FirestoreDbLike,
  updates: Array<{ doc: FirestoreDocLike; patch: Record<string, unknown> }>,
): Promise<void> {
  const validUpdates = updates.filter((entry) => Boolean(entry.doc.ref));
  if (validUpdates.length === 0) return;

  if (typeof db.batch === 'function') {
    for (let i = 0; i < validUpdates.length; i += FIRESTORE_BATCH_LIMIT) {
      const chunk = validUpdates.slice(i, i + FIRESTORE_BATCH_LIMIT);
      const batch = db.batch();
      for (const entry of chunk) {
        batch.update(entry.doc.ref!, entry.patch);
      }
      await batch.commit();
    }
    return;
  }

  await Promise.all(
    validUpdates.map((entry) => entry.doc.ref!.update(entry.patch)),
  );
}

/**
 * Recover `processing` `tile_recompute` jobs whose `leaseUntil` has expired.
 * Jobs below `maxAttempts` are requeued to `pending`; exhausted jobs are marked `failed`.
 */
export async function recoverStaleTileRecomputeJobs(
  deps: Pick<TenantOverlayWorkerDeps, 'db' | 'now' | 'logger' | 'captureException' | 'maxAttempts' | 'workerId'>,
  options: RecoverStaleJobsOptions = {},
): Promise<RecoverStaleJobsResult> {
  const maxJobs = getPositiveInt(options.maxJobs, 25);
  const maxAttempts = getPositiveInt(options.maxAttempts ?? deps.maxAttempts, DEFAULT_MAX_JOB_ATTEMPTS);
  const nowDate = deps.now ? deps.now() : new Date();
  const nowIso = nowDate.toISOString();
  const logger = deps.logger ?? console;
  const workerId = options.workerId ?? deps.workerId ?? 'stale-lease-reaper';

  const staleSnap = await deps.db
    .collection('_jobs')
    .where('type', '==', 'tile_recompute')
    .where('status', '==', 'processing')
    .where('leaseUntil', '<=', nowIso)
    .limit(maxJobs)
    .get();

  const staleDocs = toDocs(staleSnap).filter((doc) => {
    const data = doc.data();
    return (
      data?.type === 'tile_recompute' &&
      data?.status === 'processing' &&
      typeof data.leaseUntil === 'string' &&
      data.leaseUntil <= nowIso
    );
  });

  if (staleDocs.length === 0) {
    return { requeuedJobs: 0, failedJobs: 0 };
  }

  let requeuedJobs = 0;
  let failedJobs = 0;

  if (typeof deps.db.runTransaction === 'function') {
    const jobsCollection = deps.db.collection('_jobs');
    for (const staleDoc of staleDocs) {
      const jobRef = jobsCollection.doc(staleDoc.id);
      try {
        const outcome = await deps.db.runTransaction(async (tx) => {
          const currentSnap = await tx.get(jobRef);
          const currentData = currentSnap.data();
          if (
            currentSnap.exists === false ||
            !currentData ||
            currentData.status !== 'processing' ||
            typeof currentData.leaseUntil !== 'string' ||
            currentData.leaseUntil > nowIso
          ) {
            return 'skipped' as const;
          }

          const attempts =
            typeof currentData.attemptCount === 'number' && Number.isFinite(currentData.attemptCount)
              ? currentData.attemptCount
              : 1;

          if (attempts < maxAttempts) {
            tx.update(jobRef, {
              status: 'pending',
              workerId: null,
              leaseUntil: null,
              updatedAt: nowIso,
              lastError: 'Worker lease expired before completion; requeued.',
            });
            return 'requeued' as const;
          }

          tx.update(jobRef, {
            status: 'failed',
            workerId: null,
            leaseUntil: null,
            error: `Job exceeded maximum retry attempts (${maxAttempts}) after lease expiration.`,
            updatedAt: nowIso,
          });
          return 'failed' as const;
        });

        if (outcome === 'requeued') requeuedJobs += 1;
        else if (outcome === 'failed') failedJobs += 1;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        logger.warn(`[TenantOverlayWorker] Failed to recover stale job ${staleDoc.id}:`, message);
        reportWorkerError(deps, err, { operation: 'recover_stale_leases', workerId }, { jobId: staleDoc.id });
      }
    }

    return { requeuedJobs, failedJobs };
  }

  const updates: Array<{ doc: FirestoreDocLike; patch: Record<string, unknown> }> = [];
  for (const staleDoc of staleDocs) {
    const data = staleDoc.data();
    const attempts =
      typeof data?.attemptCount === 'number' && Number.isFinite(data.attemptCount)
        ? data.attemptCount
        : 1;

    if (attempts < maxAttempts) {
      requeuedJobs += 1;
      updates.push({
        doc: staleDoc,
        patch: {
          status: 'pending',
          workerId: null,
          leaseUntil: null,
          updatedAt: nowIso,
          lastError: 'Worker lease expired before completion; requeued.',
        },
      });
    } else {
      failedJobs += 1;
      updates.push({
        doc: staleDoc,
        patch: {
          status: 'failed',
          workerId: null,
          leaseUntil: null,
          error: `Job exceeded maximum retry attempts (${maxAttempts}) after lease expiration.`,
          updatedAt: nowIso,
        },
      });
    }
  }

  try {
    await commitJobUpdates(deps.db, updates);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn('[TenantOverlayWorker] Failed to commit stale lease recovery updates:', message);
    reportWorkerError(
      deps,
      err,
      { operation: 'recover_stale_leases', workerId },
      { jobIds: staleDocs.map((d) => d.id) },
    );
    return { requeuedJobs: 0, failedJobs: 0 };
  }

  return { requeuedJobs, failedJobs };
}

async function claimTenantJobs(
  deps: TenantOverlayWorkerDeps,
  tenantJobs: FirestoreDocLike[],
  workerId: string,
  leaseDurationMs: number,
): Promise<FirestoreDocLike[]> {
  const nowDate = deps.now ? deps.now() : new Date();
  const startedAt = nowDate.toISOString();
  const leaseUntil = new Date(nowDate.getTime() + leaseDurationMs).toISOString();

  if (typeof deps.db.runTransaction === 'function') {
    const jobsCollection = deps.db.collection('_jobs');
    return deps.db.runTransaction(async (tx) => {
      const refs = tenantJobs.map((job) => jobsCollection.doc(job.id));
      const snapshots = await Promise.all(refs.map((ref) => tx.get(ref)));
      const claimed: FirestoreDocLike[] = [];

      for (let i = 0; i < tenantJobs.length; i += 1) {
        const snap = snapshots[i];
        const data = snap.data();
        if (snap.exists === false || !data || data.status !== 'pending') {
          continue;
        }
        const prevAttempts =
          typeof data.attemptCount === 'number' && Number.isFinite(data.attemptCount)
            ? data.attemptCount
            : 0;
        tx.update(refs[i], {
          status: 'processing',
          workerId,
          leaseUntil,
          attemptCount: prevAttempts + 1,
          updatedAt: startedAt,
        });
        claimed.push(tenantJobs[i]);
      }

      return claimed;
    });
  }

  await commitJobUpdates(
    deps.db,
    tenantJobs.map((job) => {
      const data = job.data();
      const prevAttempts =
        typeof data?.attemptCount === 'number' && Number.isFinite(data.attemptCount)
          ? data.attemptCount
          : 0;
      return {
        doc: job,
        patch: {
          status: 'processing',
          workerId,
          leaseUntil,
          attemptCount: prevAttempts + 1,
          updatedAt: startedAt,
        },
      };
    }),
  );

  return tenantJobs;
}

async function renewTenantJobLeases(
  deps: TenantOverlayWorkerDeps,
  claimedJobs: FirestoreDocLike[],
  workerId: string,
  leaseDurationMs: number,
): Promise<number> {
  if (claimedJobs.length === 0) return 0;
  const nowDate = deps.now ? deps.now() : new Date();
  const renewedAt = nowDate.toISOString();
  const leaseUntil = new Date(nowDate.getTime() + leaseDurationMs).toISOString();

  if (typeof deps.db.runTransaction === 'function') {
    const jobsCollection = deps.db.collection('_jobs');
    return deps.db.runTransaction(async (tx) => {
      const refs = claimedJobs.map((job) => jobsCollection.doc(job.id));
      const snapshots = await Promise.all(refs.map((ref) => tx.get(ref)));
      let renewed = 0;

      for (let i = 0; i < claimedJobs.length; i += 1) {
        const snap = snapshots[i];
        const data = snap.data();
        if (
          snap.exists === false ||
          !data ||
          data.status !== 'processing' ||
          data.workerId !== workerId
        ) {
          continue;
        }
        tx.update(refs[i], {
          leaseUntil,
          updatedAt: renewedAt,
        });
        renewed += 1;
      }

      return renewed;
    });
  }

  await commitJobUpdates(
    deps.db,
    claimedJobs.map((job) => ({
      doc: job,
      patch: {
        leaseUntil,
        updatedAt: renewedAt,
      },
    })),
  );
  return claimedJobs.length;
}

async function finalizeTenantJobs(
  deps: TenantOverlayWorkerDeps,
  claimedJobs: FirestoreDocLike[],
  workerId: string,
  patch: Record<string, unknown>,
): Promise<number> {
  if (claimedJobs.length === 0) return 0;

  if (typeof deps.db.runTransaction === 'function') {
    const jobsCollection = deps.db.collection('_jobs');
    return deps.db.runTransaction(async (tx) => {
      const refs = claimedJobs.map((job) => jobsCollection.doc(job.id));
      const snapshots = await Promise.all(refs.map((ref) => tx.get(ref)));
      let updatedCount = 0;

      for (let i = 0; i < claimedJobs.length; i += 1) {
        const snap = snapshots[i];
        const data = snap.data();
        if (
          snap.exists === false ||
          !data ||
          data.status !== 'processing' ||
          data.workerId !== workerId
        ) {
          continue;
        }
        tx.update(refs[i], patch);
        updatedCount += 1;
      }

      return updatedCount;
    });
  }

  await commitJobUpdates(
    deps.db,
    claimedJobs.map((job) => ({
      doc: job,
      patch,
    })),
  );
  return claimedJobs.length;
}

/**
 * Poll pending `_jobs` entries of type `tile_recompute`, recover expired leases,
 * deduplicate by tenantId, atomically claim jobs with worker leases, rebuild and
 * publish each tenant's static overlay artifact with bounded concurrency, and
 * verify workerId ownership before finalizing job states.
 */
export async function processPendingTileRecomputeJobs(
  deps: TenantOverlayWorkerDeps,
  options: ProcessJobsOptions = {},
): Promise<ProcessJobsResult> {
  const maxJobs = getPositiveInt(options.maxJobs, 25);
  const rawConcurrency = options.maxConcurrentTenants ?? DEFAULT_MAX_CONCURRENT_TENANTS;
  const maxConcurrentTenants =
    Number.isFinite(rawConcurrency) && rawConcurrency >= 1
      ? Math.min(MAX_CONCURRENT_TENANTS_CAP, Math.floor(rawConcurrency))
      : DEFAULT_MAX_CONCURRENT_TENANTS;
  const workerId = createWorkerId(options.workerId ?? deps.workerId);
  const leaseDurationMs = getPositiveInt(
    options.leaseDurationMs ?? deps.leaseDurationMs,
    DEFAULT_JOB_LEASE_MS,
    20,
  );
  const leaseRenewIntervalMs = getPositiveInt(
    options.leaseRenewIntervalMs ?? deps.leaseRenewIntervalMs,
    Math.max(10, Math.floor(leaseDurationMs / 2)),
    10,
  );
  const maxAttempts = getPositiveInt(
    options.maxAttempts ?? deps.maxAttempts,
    DEFAULT_MAX_JOB_ATTEMPTS,
  );
  const logger = deps.logger ?? console;

  let failedJobs = 0;

  // Recover expired processing leases before polling pending jobs so requeued work can be claimed.
  try {
    const recovery = await recoverStaleTileRecomputeJobs(deps, {
      maxJobs,
      maxAttempts,
      workerId,
    });
    failedJobs += recovery.failedJobs;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn('[TenantOverlayWorker] Stale lease recovery pass failed:', message);
    reportWorkerError(deps, err, { operation: 'recover_stale_leases', workerId });
  }

  const snap = await deps.db
    .collection('_jobs')
    .where('type', '==', 'tile_recompute')
    .where('status', '==', 'pending')
    .limit(maxJobs)
    .get();

  const docs = toDocs(snap);
  if (docs.length === 0) {
    return { processedTenants: [], completedJobs: 0, failedJobs };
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
  const processedTenants: string[] = [];

  if (invalidJobs.length > 0) {
    failedJobs += invalidJobs.length;
    const failedAt = (deps.now ? deps.now() : new Date()).toISOString();
    try {
      await commitJobUpdates(
        deps.db,
        invalidJobs.map((invalidDoc) => ({
          doc: invalidDoc,
          patch: {
            status: 'failed',
            error: 'Invalid or missing tenantId on tile_recompute job.',
            updatedAt: failedAt,
          },
        })),
      );
    } catch (updateErr: unknown) {
      const updateMsg = updateErr instanceof Error ? updateErr.message : String(updateErr);
      logger.warn('[TenantOverlayWorker] Failed to mark invalid jobs failed:', updateMsg);
      reportWorkerError(
        deps,
        updateErr,
        { operation: 'mark_invalid_jobs_failed', workerId },
        { jobIds: invalidJobs.map((d) => d.id) },
      );
    }
  }

  const processTenantJobs = async (
    tenantId: string,
    tenantJobs: FirestoreDocLike[],
  ): Promise<void> => {
    let claimedJobs: FirestoreDocLike[] = [];
    try {
      claimedJobs = await claimTenantJobs(deps, tenantJobs, workerId, leaseDurationMs);
    } catch (claimErr: unknown) {
      const message = claimErr instanceof Error ? claimErr.message : String(claimErr);
      logger.error(`[TenantOverlayWorker] Failed to claim jobs for tenant ${tenantId}:`, message);
      reportWorkerError(
        deps,
        claimErr,
        { operation: 'claim_jobs', tenantId, workerId },
        { jobIds: tenantJobs.map((j) => j.id) },
      );
      return;
    }

    if (claimedJobs.length === 0) {
      return;
    }

    let inFlightRenewal: Promise<void> | null = null;
    const renewTimer = setInterval(() => {
      if (inFlightRenewal) return;
      inFlightRenewal = renewTenantJobLeases(deps, claimedJobs, workerId, leaseDurationMs)
        .then(() => undefined)
        .catch((renewErr: unknown) => {
          const renewMsg = renewErr instanceof Error ? renewErr.message : String(renewErr);
          logger.warn(
            `[TenantOverlayWorker] Failed to renew lease for tenant ${tenantId}:`,
            renewMsg,
          );
          reportWorkerError(
            deps,
            renewErr,
            { operation: 'renew_lease', tenantId, workerId },
            { jobIds: claimedJobs.map((j) => j.id) },
          );
        })
        .finally(() => {
          inFlightRenewal = null;
        });
    }, leaseRenewIntervalMs);
    if (typeof renewTimer.unref === 'function') {
      renewTimer.unref();
    }

    const stopLeaseRenewal = async (): Promise<void> => {
      clearInterval(renewTimer);
      if (inFlightRenewal) {
        await inFlightRenewal;
      }
    };

    try {
      const { manifest } = await buildAndPublishTenantOverlay(deps, tenantId);
      await stopLeaseRenewal();

      const completedAt = (deps.now ? deps.now() : new Date()).toISOString();
      try {
        const finalizedCount = await finalizeTenantJobs(deps, claimedJobs, workerId, {
          status: 'completed',
          version: manifest.version,
          artifactPath: manifest.blobPath,
          leaseUntil: null,
          updatedAt: completedAt,
          completedAt,
        });
        if (finalizedCount > 0) {
          processedTenants.push(tenantId);
          completedJobs += finalizedCount;
        } else {
          logger.warn(
            `[TenantOverlayWorker] Lost lease ownership before completing jobs for tenant ${tenantId} (worker ${workerId}).`,
          );
        }
      } catch (completeErr: unknown) {
        const completeMsg = completeErr instanceof Error ? completeErr.message : String(completeErr);
        logger.warn(
          `[TenantOverlayWorker] Failed to mark jobs completed for tenant ${tenantId}:`,
          completeMsg,
        );
        reportWorkerError(
          deps,
          completeErr,
          { operation: 'mark_jobs_completed', tenantId, workerId },
          { jobIds: claimedJobs.map((j) => j.id) },
        );
      }
    } catch (err: unknown) {
      await stopLeaseRenewal();
      const message = err instanceof Error ? err.message : 'Tenant overlay build failed.';
      logger.error(`[TenantOverlayWorker] Failed for tenant ${tenantId}:`, message);
      reportWorkerError(
        deps,
        err,
        { operation: 'build_overlay', tenantId, workerId },
        { jobIds: claimedJobs.map((j) => j.id) },
      );

      const failedAt = (deps.now ? deps.now() : new Date()).toISOString();
      try {
        const finalizedFailedCount = await finalizeTenantJobs(deps, claimedJobs, workerId, {
          status: 'failed',
          error: message,
          leaseUntil: null,
          updatedAt: failedAt,
        });
        failedJobs += finalizedFailedCount;
      } catch (updateErr: unknown) {
        const updateMsg = updateErr instanceof Error ? updateErr.message : String(updateErr);
        logger.warn(
          `[TenantOverlayWorker] Failed to mark jobs failed for tenant ${tenantId}:`,
          updateMsg,
        );
        reportWorkerError(
          deps,
          updateErr,
          { operation: 'mark_jobs_failed', tenantId, workerId },
          { jobIds: claimedJobs.map((j) => j.id) },
        );
        failedJobs += claimedJobs.length;
      }
    }
  };

  const tenantEntries = Array.from(jobsByTenant.entries());
  const workerCount = Math.min(maxConcurrentTenants, tenantEntries.length);
  let nextIndex = 0;

  const runWorker = async (): Promise<void> => {
    while (true) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      if (currentIndex >= tenantEntries.length) {
        return;
      }
      const [tenantId, tenantJobs] = tenantEntries[currentIndex];
      await processTenantJobs(tenantId, tenantJobs);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  return { processedTenants, completedJobs, failedJobs };
}

/**
 * Create an Azure Blob Storage uploader backed by AZURE_STORAGE_CONNECTION_STRING.
 * Imports `@azure/storage-blob` and constructs the BlobServiceClient and
 * ContainerClient once per store instance and reuses them across uploads.
 */
export function createAzureTenantOverlayBlobStore(config: {
  connectionString: string;
  container: string;
  loadSdk?: () => Promise<AzureStorageBlobModuleLike>;
}): TenantOverlayBlobStore {
  type ContainerClientLike = ReturnType<
    ReturnType<AzureStorageBlobModuleLike['BlobServiceClient']['fromConnectionString']>['getContainerClient']
  >;
  let containerClientPromise: Promise<ContainerClientLike> | null = null;

  const getContainerClient = (): Promise<ContainerClientLike> => {
    if (!containerClientPromise) {
      const loadSdk = config.loadSdk ?? (() => import('@azure/storage-blob'));
      containerClientPromise = loadSdk()
        .then((sdk) => {
          const service = sdk.BlobServiceClient.fromConnectionString(config.connectionString);
          return service.getContainerClient(config.container);
        })
        .catch((err: unknown) => {
          containerClientPromise = null;
          throw err;
        });
    }
    return containerClientPromise;
  };

  return {
    async upload(blobPath: string, payload: Buffer, contentType: string): Promise<void> {
      const containerClient = await getContainerClient();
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
 * Returns a `{ stop }` handle that halts future poll cycles and drains any active
 * tick within a bounded timeout. Timer is unref()'d so it never blocks shutdown.
 */
export function startTenantOverlayWorker(
  deps: TenantOverlayWorkerDeps,
  options: {
    intervalMs?: number;
    enabled?: boolean;
    maxJobs?: number;
    maxConcurrentTenants?: number;
    workerId?: string;
    leaseDurationMs?: number;
    leaseRenewIntervalMs?: number;
    maxAttempts?: number;
    shutdownTimeoutMs?: number;
    runImmediately?: boolean;
  } = {},
): TenantOverlayWorkerHandle {
  const enabled = options.enabled ?? process.env.TENANT_OVERLAY_WORKER_ENABLED !== 'false';
  if (!enabled) {
    return { stop: async () => undefined };
  }

  const intervalMs = Math.max(50, options.intervalMs ?? 30_000);
  const defaultShutdownTimeoutMs = getPositiveInt(
    options.shutdownTimeoutMs,
    DEFAULT_WORKER_SHUTDOWN_TIMEOUT_MS,
  );
  const workerId = createWorkerId(options.workerId ?? deps.workerId);
  const logger = deps.logger ?? console;
  let stopped = false;
  let activeTickPromise: Promise<void> | null = null;

  const tick = (): Promise<void> => {
    if (stopped || activeTickPromise !== null) {
      return activeTickPromise ?? Promise.resolve();
    }
    const run = (async () => {
      try {
        await processPendingTileRecomputeJobs(deps, {
          maxJobs: options.maxJobs,
          maxConcurrentTenants: options.maxConcurrentTenants,
          workerId,
          leaseDurationMs: options.leaseDurationMs,
          leaseRenewIntervalMs: options.leaseRenewIntervalMs,
          maxAttempts: options.maxAttempts,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        logger.warn('[TenantOverlayWorker] Poll cycle failed:', message);
        reportWorkerError(deps, err, { operation: 'poll_cycle', workerId });
      } finally {
        activeTickPromise = null;
      }
    })();
    activeTickPromise = run;
    return run;
  };

  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  if (options.runImmediately) {
    void tick();
  }

  return {
    stop: async (timeoutMs?: number): Promise<void> => {
      stopped = true;
      clearInterval(timer);
      const inFlight = activeTickPromise;
      if (!inFlight) {
        return;
      }
      const boundedTimeoutMs = getPositiveInt(timeoutMs, defaultShutdownTimeoutMs);
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<'timeout'>((resolve) => {
        timeoutHandle = setTimeout(() => resolve('timeout'), boundedTimeoutMs);
        if (typeof timeoutHandle.unref === 'function') {
          timeoutHandle.unref();
        }
      });

      const winner = await Promise.race([
        inFlight.then(() => 'drained' as const),
        timeoutPromise,
      ]);

      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
      }
      if (winner === 'timeout') {
        logger.warn(
          `[TenantOverlayWorker] Shutdown drain timed out after ${boundedTimeoutMs}ms (worker ${workerId}).`,
        );
      }
    },
  };
}
