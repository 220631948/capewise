/**
 * ============================================================
 * FILE: functions/src/tenantOverlayJob.ts
 * PURPOSE:
 *   Event-driven Firebase Cloud Functions v2 pipeline for tenant
 *   property overlay rebuilds (`_jobs/{jobId}` `tile_recompute`) and
 *   scheduled stale-lease recovery.
 *
 * RESPONSIBILITIES:
 *   - Listen to `_jobs/{jobId}` creation via `onDocumentCreated`
 *   - Acquire a transactional per-tenant lease at
 *     `tenants/{tenantId}/tile_artifacts/overlay_lock` with
 *     `ownerExecutionId` and `leaseUntil` so concurrent triggers for
 *     the same tenant coalesce safely with zero duplicate uploads
 *   - Extract tenant-scoped `property_data` and `erfs` features using
 *     field projection and cursor pagination, validating EPSG:4326
 *     geometries and rejecting `[0, 0]` Null Island
 *   - Upload versioned GeoJSON artifacts to tenant-confined Azure Blob
 *     Storage paths (`tenants/{tenantId}/overlays/properties-{version}.geojson`)
 *     using Firebase Secret Manager (`AZURE_STORAGE_CONNECTION_STRING`)
 *   - Persist credential-free `TenantOverlayManifest` under
 *     `tenants/{tenantId}/tile_artifacts/properties_overlay`
 *   - Reap expired `processing` `_jobs` leases on a schedule using the
 *     `_jobs (type, status, leaseUntil)` composite index, requeuing
 *     recoverable jobs and reporting exhausted jobs to Sentry
 *
 * ARCHITECTURE ROLE:
 *   Replaces the legacy in-process Express polling loop so heavy
 *   GeoJSON overlay builds scale independently from HTTP web servers.
 *   Re-exported from `functions/src/index.ts` for deployment.
 *
 * KEY ELEMENTS:
 *   - AZURE_STORAGE_CONNECTION_STRING (Firebase Secret Manager secret)
 *   - extractTenantOverlayFeatures
 *   - buildAndPublishTenantOverlay
 *   - handleTileRecomputeJobCreated
 *   - onTileRecomputeJobCreated (`onDocumentCreated('_jobs/{jobId}')`)
 *   - reapExpiredTileRecomputeJobs
 *   - reapStaleTileRecomputeJobs (`onSchedule('every 5 minutes')`)
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - firebase-functions/v2/firestore (`onDocumentCreated`)
 *   - firebase-functions/v2/scheduler (`onSchedule`)
 *   - firebase-functions/params (`defineSecret`)
 *   - @azure/storage-blob (`BlobServiceClient`)
 *   - ./admin (`getAdminDb`)
 *   - ./sentry (`captureFunctionsException`, `flushFunctionsSentry`, `scrubFunctionsText`)
 *
 * DATA FLOW:
 *   Input: `_jobs/{jobId}` `tile_recompute` document creation or 5-minute schedule tick
 *   Output: Versioned GeoJSON in Azure Blob Storage, updated Firestore manifest & job status
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial Cloud Functions v2 implementation offloading
 *     overlay rebuilds from `server.ts`.
 *
 * AI AGENT NOTES:
 *   - Never import from root `src/`; `functions/` builds independently.
 *   - Never log or persist `AZURE_STORAGE_CONNECTION_STRING` or SAS tokens.
 *   - Never write `undefined` fields to Firestore payloads; use explicit `null`.
 * ============================================================
 */
import crypto from 'node:crypto';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret } from 'firebase-functions/params';
import { BlobServiceClient } from '@azure/storage-blob';
import { getAdminDb } from './admin';
import {
  captureFunctionsException,
  flushFunctionsSentry,
  scrubFunctionsText,
  type FunctionsCaptureContext,
} from './sentry';

export const AZURE_STORAGE_CONNECTION_STRING = defineSecret('AZURE_STORAGE_CONNECTION_STRING');

export const TENANT_OVERLAY_SCHEMA_VERSION = '1.0.0' as const;
export const TENANT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const TENANT_OVERLAY_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const OVERLAY_LOCK_DOC_ID = 'overlay_lock';
export const OVERLAY_MANIFEST_DOC_ID = 'properties_overlay';

export const DEFAULT_OVERLAY_PAGE_SIZE = 500;
export const DEFAULT_LEASE_DURATION_MS = 10 * 60 * 1000; // 10 minutes (> 540s function timeout)
export const DEFAULT_MAX_JOB_ATTEMPTS = 3;
export const DEFAULT_REAPER_MAX_JOBS = 50;
const MAX_COALESCE_PASSES = 3;
const FIRESTORE_BATCH_LIMIT = 500;
const DEFAULT_AZURE_CONTAINER = 'app-uploads';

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

export interface GeoJsonPointGeometry {
  type: 'Point';
  coordinates: [number, number];
}

export interface GeoJsonPolygonGeometry {
  type: 'Polygon';
  coordinates: number[][][];
}

export interface GeoJsonFeature {
  type: 'Feature';
  geometry: GeoJsonPointGeometry | GeoJsonPolygonGeometry;
  properties: Record<string, unknown>;
}

export interface GeoJsonFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJsonFeature[];
}

export interface TenantOverlayManifest {
  schemaVersion: typeof TENANT_OVERLAY_SCHEMA_VERSION;
  tenantId: string;
  version: string;
  blobPath: string;
  sha256: string;
  bytes: number;
  featureCount: number;
  builtAt: string;
  crs: 'EPSG:4326';
}

export interface TenantOverlayLockDoc {
  tenantId: string;
  ownerExecutionId: string | null;
  jobId: string | null;
  leaseUntil: string | null;
  acquiredAt: string | null;
  releasedAt: string | null;
  updatedAt: string;
  coalescedPending: boolean;
}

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

export interface FirestoreDocRefLike {
  id?: string;
  get: () => Promise<FirestoreDocLike>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
  update: (data: Record<string, unknown>) => Promise<unknown>;
}

export interface FirestoreCollectionLike extends FirestoreQueryLike {
  doc: (id: string) => FirestoreDocRefLike;
  add: (data: Record<string, unknown>) => Promise<{ id: string }>;
}

export interface FirestoreWriteBatchLike {
  update: (ref: NonNullable<FirestoreDocLike['ref']>, data: Record<string, unknown>) => unknown;
  commit: () => Promise<unknown>;
}

export interface FirestoreTransactionLike {
  get: (ref: FirestoreDocRefLike) => Promise<FirestoreDocLike>;
  set: (
    ref: FirestoreDocRefLike,
    data: Record<string, unknown>,
    options?: { merge?: boolean },
  ) => unknown;
  update?: (ref: FirestoreDocRefLike, data: Record<string, unknown>) => unknown;
}

export interface FirestoreDbLike {
  collection: (path: string) => FirestoreCollectionLike;
  batch?: () => FirestoreWriteBatchLike;
  runTransaction: <T>(
    updateFunction: (tx: FirestoreTransactionLike) => Promise<T>,
  ) => Promise<T>;
}

export interface TenantOverlayBlobStore {
  upload: (blobPath: string, payload: Buffer, contentType: string) => Promise<void>;
}

export interface OverlayJobDeps {
  db: FirestoreDbLike;
  blobStore?: TenantOverlayBlobStore;
  now?: () => Date;
  logger?: Pick<Console, 'info' | 'warn' | 'error'>;
  captureException?: (err: unknown, context?: FunctionsCaptureContext) => void;
  flushSentry?: (timeoutMs?: number) => Promise<boolean>;
  pageSize?: number;
  leaseDurationMs?: number;
  maxAttempts?: number;
}

export interface HandleTileRecomputeJobInput {
  jobId: string;
  jobData: Record<string, unknown> | undefined;
  executionId: string;
}

export interface HandleTileRecomputeJobResult {
  status: 'ignored' | 'coalesced' | 'completed' | 'failed';
  tenantId: string | null;
  completedJobs: number;
  passes: number;
  version: string | null;
  error: string | null;
}

export interface ReapExpiredJobsResult {
  scanned: number;
  requeued: number;
  exhausted: number;
  locksReleased: number;
}

export function isValidTenantId(value: unknown): value is string {
  return typeof value === 'string' && TENANT_ID_PATTERN.test(value) && !value.includes('..');
}

export function isValidOverlayVersion(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    TENANT_OVERLAY_VERSION_PATTERN.test(value) &&
    !value.includes('..')
  );
}

export function buildTenantOverlayBlobPath(tenantId: string, version: string): string {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId for overlay blob path.');
  }
  if (!isValidOverlayVersion(version)) {
    throw new Error('Invalid version for overlay blob path.');
  }
  return `tenants/${tenantId}/overlays/properties-${version}.geojson`;
}

export function assertTenantOverlayBlobPath(tenantId: string, blobPath: unknown): string {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }
  if (typeof blobPath !== 'string' || !blobPath) {
    throw new Error('Invalid blobPath.');
  }
  const clean = blobPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const requiredPrefix = `tenants/${tenantId}/overlays/`;
  if (
    clean.includes('..') ||
    clean.includes('?') ||
    clean.includes('#') ||
    !clean.startsWith(requiredPrefix) ||
    !clean.endsWith('.geojson') ||
    clean.length > 512
  ) {
    throw new Error('Forbidden tenant overlay blob path.');
  }
  const fileName = clean.slice(requiredPrefix.length);
  if (
    fileName.includes('/') ||
    !/^properties-[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.geojson$/.test(fileName)
  ) {
    throw new Error('Forbidden tenant overlay blob path.');
  }
  return clean;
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

function isLeaseActive(leaseUntil: unknown, nowMs: number): boolean {
  if (typeof leaseUntil !== 'string' || !leaseUntil) return false;
  const parsed = Date.parse(leaseUntil);
  return Number.isFinite(parsed) && parsed > nowMs;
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
 * Extract tenant-scoped `property_data` and `erfs` features from Firestore.
 * Uses server-side `where('tenantId', '==', tenantId)` filters, field projection,
 * and cursor pagination, double-checking every document's tenantId before
 * emitting EPSG:4326 GeoJSON features.
 */
export async function extractTenantOverlayFeatures(
  db: FirestoreDbLike,
  tenantId: string,
  options: { pageSize?: number } = {},
): Promise<GeoJsonFeatureCollection> {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }

  const rawPageSize = options.pageSize ?? DEFAULT_OVERLAY_PAGE_SIZE;
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.floor(rawPageSize)
      : DEFAULT_OVERLAY_PAGE_SIZE;

  const features: GeoJsonFeature[] = [];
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
        valuation:
          typeof valuationObj?.estimatedValue === 'number' ? valuationObj.estimatedValue : 0,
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

  features.sort((a, b) => {
    const aId = String(a.properties.id ?? '');
    const bId = String(b.properties.id ?? '');
    return aId.localeCompare(bId);
  });

  return {
    type: 'FeatureCollection',
    features,
  };
}

/**
 * Create a cached Azure Blob Storage uploader backed by the Firebase Secret
 * Manager `AZURE_STORAGE_CONNECTION_STRING` value.
 */
export function createAzureBlobStore(config: {
  connectionString: string;
  container: string;
}): TenantOverlayBlobStore {
  let containerClient: ReturnType<BlobServiceClient['getContainerClient']> | null = null;

  const getContainerClient = () => {
    if (!containerClient) {
      const service = BlobServiceClient.fromConnectionString(config.connectionString);
      containerClient = service.getContainerClient(config.container);
    }
    return containerClient;
  };

  return {
    async upload(blobPath: string, payload: Buffer, contentType: string): Promise<void> {
      const client = getContainerClient();
      const blockBlobClient = client.getBlockBlobClient(blobPath);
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
 * Build a tenant overlay artifact from tenant-scoped Firestore queries,
 * upload it to tenant-isolated Azure Blob Storage, and persist the manifest.
 */
export async function buildAndPublishTenantOverlay(
  deps: {
    db: FirestoreDbLike;
    blobStore: TenantOverlayBlobStore;
    now?: () => Date;
    pageSize?: number;
  },
  tenantId: string,
): Promise<{ manifest: TenantOverlayManifest; geojson: GeoJsonFeatureCollection }> {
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
    .doc(OVERLAY_MANIFEST_DOC_ID)
    .set(manifest as unknown as Record<string, unknown>, { merge: false });

  return { manifest, geojson };
}

async function commitJobUpdates(
  db: FirestoreDbLike,
  updates: Array<{ ref: NonNullable<FirestoreDocLike['ref']>; patch: Record<string, unknown> }>,
): Promise<void> {
  if (updates.length === 0) return;

  if (typeof db.batch === 'function') {
    for (let i = 0; i < updates.length; i += FIRESTORE_BATCH_LIMIT) {
      const chunk = updates.slice(i, i + FIRESTORE_BATCH_LIMIT);
      const batch = db.batch();
      for (const entry of chunk) {
        batch.update(entry.ref, entry.patch);
      }
      await batch.commit();
    }
    return;
  }

  await Promise.all(updates.map((entry) => entry.ref.update(entry.patch)));
}

function getLockRef(db: FirestoreDbLike, tenantId: string): FirestoreDocRefLike {
  return db.collection(`tenants/${tenantId}/tile_artifacts`).doc(OVERLAY_LOCK_DOC_ID);
}

/**
 * Transactionally acquire `tenants/{tenantId}/tile_artifacts/overlay_lock`.
 * If another execution holds an unexpired lease, marks `coalescedPending: true`
 * on the lock document so the active owner performs a follow-up sweep before
 * releasing, avoiding duplicate concurrent uploads.
 */
async function acquireTenantOverlayLock(
  db: FirestoreDbLike,
  tenantId: string,
  jobId: string,
  executionId: string,
  now: Date,
  leaseDurationMs: number,
): Promise<{ acquired: boolean; leaseUntil: string }> {
  const lockRef = getLockRef(db, tenantId);
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const leaseUntil = new Date(nowMs + leaseDurationMs).toISOString();

  return db.runTransaction(async (tx) => {
    const lockSnap = await tx.get(lockRef);
    const existing = lockSnap.exists === false ? undefined : lockSnap.data();

    if (
      existing &&
      typeof existing.ownerExecutionId === 'string' &&
      existing.ownerExecutionId !== '' &&
      existing.ownerExecutionId !== executionId &&
      isLeaseActive(existing.leaseUntil, nowMs)
    ) {
      const coalescedPayload: TenantOverlayLockDoc = {
        tenantId,
        ownerExecutionId: existing.ownerExecutionId,
        jobId: typeof existing.jobId === 'string' ? existing.jobId : null,
        leaseUntil: typeof existing.leaseUntil === 'string' ? existing.leaseUntil : null,
        acquiredAt: typeof existing.acquiredAt === 'string' ? existing.acquiredAt : null,
        releasedAt: null,
        updatedAt: nowIso,
        coalescedPending: true,
      };
      tx.set(lockRef, coalescedPayload as unknown as Record<string, unknown>, { merge: true });
      return { acquired: false, leaseUntil: coalescedPayload.leaseUntil ?? leaseUntil };
    }

    const acquiredPayload: TenantOverlayLockDoc = {
      tenantId,
      ownerExecutionId: executionId,
      jobId,
      leaseUntil,
      acquiredAt: nowIso,
      releasedAt: null,
      updatedAt: nowIso,
      coalescedPending: false,
    };
    tx.set(lockRef, acquiredPayload as unknown as Record<string, unknown>, { merge: false });
    return { acquired: true, leaseUntil };
  });
}

/**
 * Transactionally inspect `overlay_lock` at the end of a build pass.
 * If another trigger set `coalescedPending: true` while we were building and
 * we still have remaining passes, extend the lease and return `shouldContinue: true`.
 * Otherwise release the lock (only if we still own it).
 */
async function releaseOrContinueTenantOverlayLock(
  db: FirestoreDbLike,
  tenantId: string,
  executionId: string,
  now: Date,
  leaseDurationMs: number,
  allowContinue: boolean,
): Promise<{ shouldContinue: boolean; leaseUntil: string }> {
  const lockRef = getLockRef(db, tenantId);
  const nowIso = now.toISOString();
  const nextLeaseUntil = new Date(now.getTime() + leaseDurationMs).toISOString();

  return db.runTransaction(async (tx) => {
    const lockSnap = await tx.get(lockRef);
    const existing = lockSnap.exists === false ? undefined : lockSnap.data();
    if (!existing || existing.ownerExecutionId !== executionId) {
      return { shouldContinue: false, leaseUntil: nextLeaseUntil };
    }

    if (allowContinue && existing.coalescedPending === true) {
      const extended: TenantOverlayLockDoc = {
        tenantId,
        ownerExecutionId: executionId,
        jobId: typeof existing.jobId === 'string' ? existing.jobId : null,
        leaseUntil: nextLeaseUntil,
        acquiredAt: typeof existing.acquiredAt === 'string' ? existing.acquiredAt : nowIso,
        releasedAt: null,
        updatedAt: nowIso,
        coalescedPending: false,
      };
      tx.set(lockRef, extended as unknown as Record<string, unknown>, { merge: false });
      return { shouldContinue: true, leaseUntil: nextLeaseUntil };
    }

    const released: TenantOverlayLockDoc = {
      tenantId,
      ownerExecutionId: null,
      jobId: null,
      leaseUntil: null,
      acquiredAt: typeof existing.acquiredAt === 'string' ? existing.acquiredAt : null,
      releasedAt: nowIso,
      updatedAt: nowIso,
      coalescedPending: false,
    };
    tx.set(lockRef, released as unknown as Record<string, unknown>, { merge: false });
    return { shouldContinue: false, leaseUntil: nextLeaseUntil };
  });
}

async function forceReleaseOwnedLock(
  db: FirestoreDbLike,
  tenantId: string,
  executionId: string,
  now: Date,
): Promise<void> {
  const lockRef = getLockRef(db, tenantId);
  const nowIso = now.toISOString();
  await db.runTransaction(async (tx) => {
    const lockSnap = await tx.get(lockRef);
    const existing = lockSnap.exists === false ? undefined : lockSnap.data();
    if (!existing || existing.ownerExecutionId !== executionId) {
      return;
    }
    const released: TenantOverlayLockDoc = {
      tenantId,
      ownerExecutionId: null,
      jobId: null,
      leaseUntil: null,
      acquiredAt: typeof existing.acquiredAt === 'string' ? existing.acquiredAt : null,
      releasedAt: nowIso,
      updatedAt: nowIso,
      coalescedPending: false,
    };
    tx.set(lockRef, released as unknown as Record<string, unknown>, { merge: false });
  });
}

/**
 * Core testable handler for `_jobs/{jobId}` creation events.
 */
export async function handleTileRecomputeJobCreated(
  input: HandleTileRecomputeJobInput,
  deps: OverlayJobDeps,
): Promise<HandleTileRecomputeJobResult> {
  const { jobId, jobData, executionId } = input;
  const nowFn = deps.now ?? (() => new Date());
  const logger = deps.logger ?? console;
  const captureException = deps.captureException ?? captureFunctionsException;
  const flushSentry = deps.flushSentry ?? flushFunctionsSentry;
  const leaseDurationMs = deps.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;

  if (!jobData || jobData.type !== 'tile_recompute') {
    return {
      status: 'ignored',
      tenantId: null,
      completedJobs: 0,
      passes: 0,
      version: null,
      error: null,
    };
  }

  if (jobData.status && jobData.status !== 'pending') {
    return {
      status: 'ignored',
      tenantId: typeof jobData.tenantId === 'string' ? jobData.tenantId : null,
      completedJobs: 0,
      passes: 0,
      version: null,
      error: null,
    };
  }

  const tenantId = jobData.tenantId;
  if (!isValidTenantId(tenantId)) {
    const message = 'Invalid or missing tenantId on tile_recompute job.';
    const failedAt = nowFn().toISOString();
    try {
      await deps.db.collection('_jobs').doc(jobId).update({
        status: 'failed',
        error: message,
        ownerExecutionId: null,
        leaseUntil: null,
        updatedAt: failedAt,
      });
    } catch (updateErr: unknown) {
      logger.warn(
        '[TenantOverlayJob] Failed to mark invalid job failed:',
        scrubFunctionsText(updateErr instanceof Error ? updateErr.message : String(updateErr)),
      );
    }
    captureException(new Error(message), {
      tags: { component: 'tenantOverlayJob', jobId },
    });
    await flushSentry();
    return {
      status: 'failed',
      tenantId: null,
      completedJobs: 0,
      passes: 0,
      version: null,
      error: message,
    };
  }

  if (!deps.blobStore) {
    const message = 'Azure Blob Storage is not configured for tenant overlay builds.';
    const failedAt = nowFn().toISOString();
    try {
      await deps.db.collection('_jobs').doc(jobId).update({
        status: 'failed',
        error: message,
        ownerExecutionId: null,
        leaseUntil: null,
        updatedAt: failedAt,
      });
    } catch {
      // Ignore secondary update error
    }
    captureException(new Error(message), {
      tags: { component: 'tenantOverlayJob', tenantId, jobId, executionId },
    });
    await flushSentry();
    return {
      status: 'failed',
      tenantId,
      completedJobs: 0,
      passes: 0,
      version: null,
      error: message,
    };
  }

  let lockAcquired = false;
  let currentLeaseUntil = '';

  try {
    const lockResult = await acquireTenantOverlayLock(
      deps.db,
      tenantId,
      jobId,
      executionId,
      nowFn(),
      leaseDurationMs,
    );
    lockAcquired = lockResult.acquired;
    currentLeaseUntil = lockResult.leaseUntil;
  } catch (lockErr: unknown) {
    const scrubbedMessage = scrubFunctionsText(
      lockErr instanceof Error ? lockErr.message : 'Failed to acquire tenant overlay lock.',
    );
    logger.error(
      `[TenantOverlayJob] Lock acquisition failed for tenant ${tenantId}:`,
      scrubbedMessage,
    );
    captureException(lockErr, {
      tags: { component: 'tenantOverlayJob', stage: 'acquire_lock', tenantId, jobId, executionId },
    });
    await flushSentry();
    return {
      status: 'failed',
      tenantId,
      completedJobs: 0,
      passes: 0,
      version: null,
      error: scrubbedMessage,
    };
  }

  if (!lockAcquired) {
    return {
      status: 'coalesced',
      tenantId,
      completedJobs: 0,
      passes: 0,
      version: null,
      error: null,
    };
  }

  let totalCompletedJobs = 0;
  let passes = 0;
  let lastVersion: string | null = null;
  let claimedJobs: Array<{ id: string; ref: NonNullable<FirestoreDocLike['ref']>; attempts: number }> = [];

  try {
    while (passes < MAX_COALESCE_PASSES) {
      const pendingSnap = await deps.db
        .collection('_jobs')
        .where('type', '==', 'tile_recompute')
        .where('tenantId', '==', tenantId)
        .where('status', '==', 'pending')
        .limit(100)
        .get();

      const pendingDocs = toDocs(pendingSnap);
      const jobMap = new Map<
        string,
        { id: string; ref: NonNullable<FirestoreDocLike['ref']>; attempts: number }
      >();

      for (const doc of pendingDocs) {
        const data = doc.data();
        const rawAttempts = typeof data?.attempts === 'number' && Number.isFinite(data.attempts)
          ? data.attempts
          : 0;
        const ref = doc.ref ?? deps.db.collection('_jobs').doc(doc.id);
        jobMap.set(doc.id, { id: doc.id, ref, attempts: rawAttempts });
      }

      if (passes === 0 && !jobMap.has(jobId)) {
        const rawAttempts =
          typeof jobData.attempts === 'number' && Number.isFinite(jobData.attempts)
            ? jobData.attempts
            : 0;
        jobMap.set(jobId, {
          id: jobId,
          ref: deps.db.collection('_jobs').doc(jobId),
          attempts: rawAttempts,
        });
      }

      claimedJobs = Array.from(jobMap.values());
      if (claimedJobs.length === 0) {
        const lockDecision = await releaseOrContinueTenantOverlayLock(
          deps.db,
          tenantId,
          executionId,
          nowFn(),
          leaseDurationMs,
          false,
        );
        lockAcquired = lockDecision.shouldContinue;
        break;
      }

      const startedAt = nowFn().toISOString();
      await commitJobUpdates(
        deps.db,
        claimedJobs.map((job) => ({
          ref: job.ref,
          patch: {
            status: 'processing',
            ownerExecutionId: executionId,
            leaseUntil: currentLeaseUntil,
            attempts: job.attempts + 1,
            updatedAt: startedAt,
          },
        })),
      );

      const { manifest } = await buildAndPublishTenantOverlay(
        {
          db: deps.db,
          blobStore: deps.blobStore,
          now: nowFn,
          pageSize: deps.pageSize,
        },
        tenantId,
      );

      const completedAt = nowFn().toISOString();
      await commitJobUpdates(
        deps.db,
        claimedJobs.map((job) => ({
          ref: job.ref,
          patch: {
            status: 'completed',
            version: manifest.version,
            artifactPath: manifest.blobPath,
            ownerExecutionId: null,
            leaseUntil: null,
            error: null,
            updatedAt: completedAt,
            completedAt,
          },
        })),
      );

      totalCompletedJobs += claimedJobs.length;
      lastVersion = manifest.version;
      passes += 1;
      claimedJobs = [];

      const lockDecision = await releaseOrContinueTenantOverlayLock(
        deps.db,
        tenantId,
        executionId,
        nowFn(),
        leaseDurationMs,
        passes < MAX_COALESCE_PASSES,
      );

      if (!lockDecision.shouldContinue) {
        lockAcquired = false;
        break;
      }
      currentLeaseUntil = lockDecision.leaseUntil;
    }

    return {
      status: 'completed',
      tenantId,
      completedJobs: totalCompletedJobs,
      passes,
      version: lastVersion,
      error: null,
    };
  } catch (err: unknown) {
    const scrubbedMessage = scrubFunctionsText(
      err instanceof Error ? err.message : 'Tenant overlay build failed.',
    );
    logger.error(`[TenantOverlayJob] Build failed for tenant ${tenantId}:`, scrubbedMessage);

    const failedAt = nowFn().toISOString();
    const jobsToFail =
      claimedJobs.length > 0
        ? claimedJobs
        : [{ id: jobId, ref: deps.db.collection('_jobs').doc(jobId), attempts: 0 }];

    try {
      await commitJobUpdates(
        deps.db,
        jobsToFail.map((job) => ({
          ref: job.ref,
          patch: {
            status: 'failed',
            error: scrubbedMessage,
            ownerExecutionId: null,
            leaseUntil: null,
            updatedAt: failedAt,
          },
        })),
      );
    } catch (updateErr: unknown) {
      logger.warn(
        `[TenantOverlayJob] Failed to mark jobs failed for tenant ${tenantId}:`,
        scrubFunctionsText(updateErr instanceof Error ? updateErr.message : String(updateErr)),
      );
    }

    captureException(err, {
      tags: { component: 'tenantOverlayJob', stage: 'build_publish', tenantId, jobId, executionId },
      extra: { failedJobCount: jobsToFail.length },
    });
    await flushSentry();

    return {
      status: 'failed',
      tenantId,
      completedJobs: totalCompletedJobs,
      passes,
      version: lastVersion,
      error: scrubbedMessage,
    };
  } finally {
    if (lockAcquired) {
      try {
        await forceReleaseOwnedLock(deps.db, tenantId, executionId, nowFn());
      } catch (releaseErr: unknown) {
        logger.warn(
          `[TenantOverlayJob] Failed to release lock for tenant ${tenantId}:`,
          scrubFunctionsText(releaseErr instanceof Error ? releaseErr.message : String(releaseErr)),
        );
        captureException(releaseErr, {
          tags: { component: 'tenantOverlayJob', stage: 'release_lock', tenantId, jobId, executionId },
        });
        await flushSentry();
      }
    }
  }
}

/**
 * Release an expired per-tenant `overlay_lock` transactionally without
 * clobbering a freshly acquired active lease.
 */
async function releaseExpiredTenantLock(
  db: FirestoreDbLike,
  tenantId: string,
  now: Date,
): Promise<boolean> {
  const lockRef = getLockRef(db, tenantId);
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  return db.runTransaction(async (tx) => {
    const lockSnap = await tx.get(lockRef);
    const existing = lockSnap.exists === false ? undefined : lockSnap.data();
    if (!existing || !existing.ownerExecutionId) {
      return false;
    }
    if (isLeaseActive(existing.leaseUntil, nowMs)) {
      return false;
    }
    const released: TenantOverlayLockDoc = {
      tenantId,
      ownerExecutionId: null,
      jobId: null,
      leaseUntil: null,
      acquiredAt: typeof existing.acquiredAt === 'string' ? existing.acquiredAt : null,
      releasedAt: nowIso,
      updatedAt: nowIso,
      coalescedPending: false,
    };
    tx.set(lockRef, released as unknown as Record<string, unknown>, { merge: false });
    return true;
  });
}

/**
 * Core testable scheduled reaper for expired `processing` `_jobs` leases.
 * Queries `_jobs` using the `(type, status, leaseUntil)` composite index,
 * releases expired per-tenant locks, requeues recoverable jobs by creating a
 * fresh `pending` `_jobs` doc (triggering `onDocumentCreated`), and reports
 * exhausted jobs to Sentry.
 */
export async function reapExpiredTileRecomputeJobs(
  deps: Pick<
    OverlayJobDeps,
    'db' | 'now' | 'logger' | 'captureException' | 'flushSentry' | 'maxAttempts'
  >,
  options: { maxJobs?: number } = {},
): Promise<ReapExpiredJobsResult> {
  const nowFn = deps.now ?? (() => new Date());
  const logger = deps.logger ?? console;
  const captureException = deps.captureException ?? captureFunctionsException;
  const flushSentry = deps.flushSentry ?? flushFunctionsSentry;
  const maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_JOB_ATTEMPTS;
  const maxJobs = options.maxJobs ?? DEFAULT_REAPER_MAX_JOBS;

  const now = nowFn();
  const nowIso = now.toISOString();

  let query = deps.db
    .collection('_jobs')
    .where('type', '==', 'tile_recompute')
    .where('status', '==', 'processing')
    .where('leaseUntil', '<=', nowIso);

  if (typeof query.orderBy === 'function') {
    query = query.orderBy('leaseUntil', 'asc');
  }

  const snap = await query.limit(maxJobs).get();
  const staleDocs = toDocs(snap);

  let requeued = 0;
  let exhausted = 0;
  let locksReleased = 0;
  const releasedTenants = new Set<string>();
  let reportedToSentry = false;

  for (const doc of staleDocs) {
    const data = doc.data() ?? {};
    const tenantId = data.tenantId;
    const attempts =
      typeof data.attempts === 'number' && Number.isFinite(data.attempts) && data.attempts > 0
        ? Math.floor(data.attempts)
        : 1;
    const docRef = doc.ref ?? deps.db.collection('_jobs').doc(doc.id);

    if (isValidTenantId(tenantId) && !releasedTenants.has(tenantId)) {
      releasedTenants.add(tenantId);
      try {
        const didRelease = await releaseExpiredTenantLock(deps.db, tenantId, now);
        if (didRelease) {
          locksReleased += 1;
        }
      } catch (lockErr: unknown) {
        logger.warn(
          `[TenantOverlayReaper] Failed releasing expired lock for tenant ${tenantId}:`,
          scrubFunctionsText(lockErr instanceof Error ? lockErr.message : String(lockErr)),
        );
      }
    }

    if (isValidTenantId(tenantId) && attempts < maxAttempts) {
      const created = await deps.db.collection('_jobs').add({
        type: 'tile_recompute',
        tenantId,
        affectedPoint: data.affectedPoint ?? null,
        reason: typeof data.reason === 'string' ? data.reason : 'reaper_retry',
        status: 'pending',
        attempts,
        requeuedFromJobId: doc.id,
        createdAt: nowIso,
      });

      await docRef.update({
        status: 'failed',
        error: `Lease expired; requeued as ${created.id}.`,
        requeuedJobId: created.id,
        ownerExecutionId: null,
        leaseUntil: null,
        updatedAt: nowIso,
      });
      requeued += 1;
    } else {
      const errorMessage = isValidTenantId(tenantId)
        ? `Tile recompute job ${doc.id} exhausted ${attempts}/${maxAttempts} attempts after lease expiration.`
        : `Tile recompute job ${doc.id} expired with invalid tenantId.`;

      await docRef.update({
        status: 'failed',
        error: errorMessage,
        ownerExecutionId: null,
        leaseUntil: null,
        updatedAt: nowIso,
      });
      exhausted += 1;

      captureException(new Error(errorMessage), {
        tags: {
          component: 'tenantOverlayReaper',
          tenantId: isValidTenantId(tenantId) ? tenantId : 'invalid',
          jobId: doc.id,
          attempts: String(attempts),
        },
      });
      reportedToSentry = true;
    }
  }

  if (reportedToSentry) {
    await flushSentry();
  }

  return {
    scanned: staleDocs.length,
    requeued,
    exhausted,
    locksReleased,
  };
}

let cachedDefaultBlobStore: TenantOverlayBlobStore | null = null;

function getDefaultBlobStore(): TenantOverlayBlobStore | undefined {
  const connectionString = AZURE_STORAGE_CONNECTION_STRING.value().trim();
  if (!connectionString) {
    return undefined;
  }
  const container = (process.env.AZURE_STORAGE_CONTAINER || DEFAULT_AZURE_CONTAINER).trim()
    || DEFAULT_AZURE_CONTAINER;
  if (!cachedDefaultBlobStore) {
    cachedDefaultBlobStore = createAzureBlobStore({ connectionString, container });
  }
  return cachedDefaultBlobStore;
}

/**
 * Firestore trigger listening to `_jobs/{jobId}` creation for `tile_recompute`
 * jobs. Runs with 1 GiB memory and a 540s timeout to handle large tenant
 * `property_data` and `erfs` collections without truncation.
 */
export const onTileRecomputeJobCreated = onDocumentCreated(
  {
    document: '_jobs/{jobId}',
    memory: '1GiB',
    timeoutSeconds: 540,
    secrets: [AZURE_STORAGE_CONNECTION_STRING],
  },
  async (event) => {
    const snapshot = event.data;
    if (!snapshot) return;

    const jobId = event.params.jobId;
    const jobData = snapshot.data() as Record<string, unknown> | undefined;
    const executionId = event.id || crypto.randomUUID();

    await handleTileRecomputeJobCreated(
      { jobId, jobData, executionId },
      {
        db: getAdminDb() as unknown as FirestoreDbLike,
        blobStore: getDefaultBlobStore(),
      },
    );
  },
);

/**
 * Scheduled Cloud Function reaper scanning `_jobs` every 5 minutes for expired
 * `processing` leases using the `_jobs (type, status, leaseUntil)` index.
 */
export const reapStaleTileRecomputeJobs = onSchedule(
  {
    schedule: 'every 5 minutes',
    memory: '512MiB',
    timeoutSeconds: 120,
  },
  async () => {
    await reapExpiredTileRecomputeJobs({
      db: getAdminDb() as unknown as FirestoreDbLike,
    });
  },
);
