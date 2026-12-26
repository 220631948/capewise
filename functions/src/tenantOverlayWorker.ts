/**
 * ============================================================
 * FILE: functions/src/tenantOverlayWorker.ts
 * PURPOSE:
 *   Isolated, event-driven Firebase Cloud Function (`onDocumentCreated` on
 *   `_jobs/{jobId}`) that rebuilds tenant property GeoJSON overlay artifacts
 *   without impacting Express API memory or latency.
 *
 * RESPONSIBILITIES:
 *   - Trigger immediately on `_jobs/{jobId}` creation for `tile_recompute`
 *     jobs with `status === 'pending'` (zero reads for unrelated jobs)
 *   - Enforce atomic per-tenant lease locks under
 *     `tenants/{tenantId}/tile_artifacts/properties_overlay_lease` with TTL
 *     recovery so concurrent burst jobs coalesce into a single rebuild
 *   - Query `property_data` and `erfs` with `.select(...)` field projection
 *     and `__name__` cursor pagination (bounded per-page memory)
 *   - Validate EPSG:4326 positions, reject Null Island `[0, 0]`, and enforce
 *     strict `tenants/{tenantId}/overlays/` path confinement
 *   - Stream deterministic GeoJSON feature chunks through incremental SHA-256
 *     into Azure `BlockBlobClient.uploadStream` using a module-scoped
 *     `ContainerClient`
 *   - Commit `_jobs` status transitions (`processing`, `completed`, `failed`)
 *     via chunked Firestore `WriteBatch` operations
 *   - Cap maximum function concurrency (`maxInstances: 10`, `concurrency: 1`)
 *
 * ARCHITECTURE ROLE:
 *   Replaces the in-process 30-second Express polling loop in `server.ts`.
 *   Re-exported from `functions/src/index.ts` for deployment.
 *
 * KEY ELEMENTS:
 *   - onTileRecomputeJobCreated — `onDocumentCreated` trigger on `_jobs/{jobId}`
 *   - handleTileRecomputeJobCreated — testable event handler with injectable deps
 *   - createAzureOverlayBlobStore — module-scoped `ContainerClient` + `uploadStream`
 *   - acquireTenantOverlayLease / releaseTenantOverlayLease
 *   - streamTenantOverlayFeatures / buildAndPublishTenantOverlay
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/firestore (`onDocumentCreated`)
 *   - firebase-functions/params (`defineSecret`)
 *   - firebase-admin/firestore (`Firestore`)
 *   - @azure/storage-blob (`BlobServiceClient`)
 *   - node:crypto, node:stream
 *   - ./admin (`getAdminDb`)
 *
 * DATA FLOW:
 *   Input: `_jobs/{jobId}` Firestore document creation event
 *   Output: Versioned GeoJSON blob in Azure Blob Storage + credential-free
 *     `TenantOverlayManifest` in `tenants/{tenantId}/tile_artifacts/properties_overlay`
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to offload tenant overlay rebuilds from Express
 *     into an isolated event-driven streaming Cloud Function.
 *
 * AI AGENT NOTES:
 *   - Self-contained within `functions/src/` (`functions/` is an independent
 *     npm package; do not import from `../../src/`).
 *   - Use modular subpath imports only (`firebase-functions/v2/firestore`,
 *     `firebase-functions/params`, `firebase-admin/firestore`).
 *   - Never log or persist AZURE_STORAGE_CONNECTION_STRING or SAS tokens.
 * ============================================================
 */

import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { defineSecret } from 'firebase-functions/params';
import type { Firestore } from 'firebase-admin/firestore';
import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob';
import { getAdminDb } from './admin';

export const TENANT_OVERLAY_SCHEMA_VERSION = '1.0.0' as const;
export const TENANT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const TENANT_OVERLAY_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const DOCUMENT_ID_FIELD = '__name__' as const;
export const TENANT_OVERLAY_LEASE_DOC_ID = 'properties_overlay_lease' as const;
export const DEFAULT_PAGE_SIZE = 250;
export const DEFAULT_LEASE_TTL_MS = 5 * 60 * 1000;
export const FIRESTORE_BATCH_WRITE_LIMIT = 500;
export const MAX_WORKER_INSTANCES = 10;
const DEFAULT_UPLOAD_BUFFER_SIZE_BYTES = 4 * 1024 * 1024;
const DEFAULT_UPLOAD_MAX_CONCURRENCY = 4;
const DEFAULT_AZURE_CONTAINER = 'app-uploads';

export const PROPERTY_DATA_OVERLAY_SELECT_FIELDS = [
  'tenantId',
  'erfNumber',
  'valuation.estimatedValue',
  'risk.totalScore',
  'propertyType',
  'coordinates',
  'location',
] as const;

export const ERFS_OVERLAY_SELECT_FIELDS = [
  'tenantId',
  'erfNumber',
  'valuationZar',
  'propertyType',
  'allotmentArea',
  'coordinates',
] as const;

const azureStorageConnectionString = defineSecret('AZURE_STORAGE_CONNECTION_STRING');

export interface OverlayGeoJsonFeature {
  type: 'Feature';
  geometry:
    | { type: 'Polygon'; coordinates: number[][][] }
    | { type: 'Point'; coordinates: [number, number] };
  properties: Record<string, string | number>;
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

export interface WorkerDocRefLike {
  get: () => Promise<WorkerDocLike>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
  update: (data: Record<string, unknown>) => Promise<unknown>;
  delete?: () => Promise<unknown>;
}

export interface WorkerDocLike {
  id: string;
  exists?: boolean;
  data: () => Record<string, unknown> | undefined;
  ref?: Pick<WorkerDocRefLike, 'update'> & Partial<WorkerDocRefLike>;
}

export interface WorkerSnapshotLike {
  docs: WorkerDocLike[];
}

export interface WorkerQueryLike {
  where: (field: string, op: string, value: unknown) => WorkerQueryLike;
  select?: (...fields: string[]) => WorkerQueryLike;
  orderBy?: (field: string, direction?: 'asc' | 'desc') => WorkerQueryLike;
  startAfter?: (...values: unknown[]) => WorkerQueryLike;
  limit: (count: number) => WorkerQueryLike;
  get: () => Promise<WorkerSnapshotLike>;
}

export interface WorkerWriteBatchLike {
  update: (ref: NonNullable<WorkerDocLike['ref']>, data: Record<string, unknown>) => unknown;
  commit: () => Promise<unknown>;
}

export interface WorkerTransactionLike {
  get: (ref: WorkerDocRefLike) => Promise<WorkerDocLike>;
  set: (
    ref: WorkerDocRefLike,
    data: Record<string, unknown>,
    options?: { merge?: boolean },
  ) => unknown;
  delete?: (ref: WorkerDocRefLike) => unknown;
}

export interface WorkerCollectionLike extends WorkerQueryLike {
  doc: (id: string) => WorkerDocRefLike;
}

export interface WorkerDbLike {
  collection: (path: string) => WorkerCollectionLike;
  batch?: () => WorkerWriteBatchLike;
  runTransaction?: <T>(fn: (tx: WorkerTransactionLike) => Promise<T>) => Promise<T>;
}

export interface OverlayBlobStore {
  uploadStream: (blobPath: string, stream: Readable, contentType: string) => Promise<void>;
}

export interface IsolatedOverlayWorkerDeps {
  db: WorkerDbLike;
  blobStore: OverlayBlobStore;
  now?: () => Date;
  logger?: Pick<Console, 'info' | 'warn' | 'error'>;
  pageSize?: number;
  leaseTtlMs?: number;
  workerId?: string;
}

export interface HandleJobCreatedResult {
  status: 'completed' | 'coalesced' | 'failed' | 'ignored';
  tenantId?: string;
  completedJobs: number;
  failedJobs: number;
  manifest?: TenantOverlayManifest;
  error?: string;
}

const containerClientCache = new Map<string, ContainerClient>();

/** Clear module-scoped ContainerClient cache (for tests). */
export function clearContainerClientCache(): void {
  containerClientCache.clear();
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

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function compareFeatures(a: OverlayGeoJsonFeature, b: OverlayGeoJsonFeature): number {
  const idCmp = compareStrings(String(a.properties.id ?? ''), String(b.properties.id ?? ''));
  if (idCmp !== 0) return idCmp;
  return compareStrings(
    String(a.properties.sourceCollection ?? ''),
    String(b.properties.sourceCollection ?? ''),
  );
}

function mapPropertyDoc(doc: WorkerDocLike, tenantId: string): OverlayGeoJsonFeature | null {
  const data = doc.data();
  if (!data || data.tenantId !== tenantId) return null;

  const valuationObj = data.valuation as Record<string, unknown> | undefined;
  const riskObj = data.risk as Record<string, unknown> | undefined;
  const baseProps: Record<string, string | number> = {
    id: doc.id,
    sourceCollection: 'property_data',
    erfNumber: typeof data.erfNumber === 'string' ? data.erfNumber : '',
    valuation: typeof valuationObj?.estimatedValue === 'number' ? valuationObj.estimatedValue : 0,
    riskScore: typeof riskObj?.totalScore === 'number' ? riskObj.totalScore : 0,
    propertyType: typeof data.propertyType === 'string' ? data.propertyType : '',
    tenantId,
  };

  if (isValidPolygonCoordinates(data.coordinates)) {
    return {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: data.coordinates },
      properties: baseProps,
    };
  }

  const loc = data.location as Record<string, unknown> | undefined;
  if (loc && isValidLonLatPosition([loc.lng, loc.lat])) {
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [loc.lng as number, loc.lat as number] },
      properties: baseProps,
    };
  }

  return null;
}

function mapErfDoc(doc: WorkerDocLike, tenantId: string): OverlayGeoJsonFeature | null {
  const data = doc.data();
  if (!data || data.tenantId !== tenantId) return null;
  if (!isValidPolygonCoordinates(data.coordinates)) return null;

  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: data.coordinates },
    properties: {
      id: doc.id,
      sourceCollection: 'erfs',
      erfNumber: typeof data.erfNumber === 'string' ? data.erfNumber : '',
      valuation: typeof data.valuationZar === 'number' ? data.valuationZar : 0,
      propertyType: typeof data.propertyType === 'string' ? data.propertyType : '',
      suburb: typeof data.allotmentArea === 'string' ? data.allotmentArea : '',
      tenantId,
    },
  };
}

async function* iterateProjectedCollection(
  db: WorkerDbLike,
  collectionName: 'property_data' | 'erfs',
  tenantId: string,
  selectFields: readonly string[],
  mapper: (doc: WorkerDocLike, tenantId: string) => OverlayGeoJsonFeature | null,
  pageSize: number,
): AsyncGenerator<OverlayGeoJsonFeature, void, void> {
  const clampedPageSize = Math.max(1, Math.min(1000, Math.floor(pageSize)));
  const seenIds = new Set<string>();
  let cursor: WorkerDocLike | null = null;

  while (true) {
    let query: WorkerQueryLike = db
      .collection(collectionName)
      .where('tenantId', '==', tenantId);

    const supportsOrderBy = typeof query.orderBy === 'function';
    const supportsStartAfter = typeof query.startAfter === 'function';

    if (typeof query.select === 'function') {
      query = query.select(...selectFields);
    }
    if (supportsOrderBy) {
      query = query.orderBy!(DOCUMENT_ID_FIELD, 'asc');
    }
    if (cursor && supportsStartAfter) {
      query = query.startAfter!(cursor);
    }
    if (supportsStartAfter) {
      query = query.limit(clampedPageSize);
    }

    const snap = await query.get();
    const docs = snap.docs;
    if (docs.length === 0) break;

    const pageFeatures: OverlayGeoJsonFeature[] = [];
    for (const doc of docs) {
      if (seenIds.has(doc.id)) continue;
      const feature = mapper(doc, tenantId);
      if (feature) {
        seenIds.add(doc.id);
        pageFeatures.push(feature);
      }
    }

    if (!supportsOrderBy) {
      pageFeatures.sort(compareFeatures);
    }

    for (const feature of pageFeatures) {
      yield feature;
    }

    if (!supportsStartAfter || docs.length < clampedPageSize) {
      break;
    }
    cursor = docs[docs.length - 1];
  }
}

export async function* streamTenantOverlayFeatures(
  db: WorkerDbLike,
  tenantId: string,
  options: { pageSize?: number } = {},
): AsyncGenerator<OverlayGeoJsonFeature, void, void> {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }

  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const propIter = iterateProjectedCollection(
    db,
    'property_data',
    tenantId,
    PROPERTY_DATA_OVERLAY_SELECT_FIELDS,
    mapPropertyDoc,
    pageSize,
  );
  const erfIter = iterateProjectedCollection(
    db,
    'erfs',
    tenantId,
    ERFS_OVERLAY_SELECT_FIELDS,
    mapErfDoc,
    pageSize,
  );

  let propNext = await propIter.next();
  let erfNext = await erfIter.next();

  while (!propNext.done || !erfNext.done) {
    if (propNext.done) {
      if (!erfNext.done) {
        yield erfNext.value;
        erfNext = await erfIter.next();
      }
      continue;
    }
    if (erfNext.done) {
      yield propNext.value;
      propNext = await propIter.next();
      continue;
    }

    if (compareFeatures(propNext.value, erfNext.value) <= 0) {
      yield propNext.value;
      propNext = await propIter.next();
    } else {
      yield erfNext.value;
      erfNext = await erfIter.next();
    }
  }
}

function createGeoJsonStream(features: AsyncIterable<OverlayGeoJsonFeature>): {
  stream: Readable;
  stats: Promise<{ sha256: string; bytes: number; featureCount: number }>;
} {
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  let featureCount = 0;

  let resolveStats!: (s: { sha256: string; bytes: number; featureCount: number }) => void;
  let rejectStats!: (err: unknown) => void;
  const stats = new Promise<{ sha256: string; bytes: number; featureCount: number }>(
    (resolve, reject) => {
      resolveStats = resolve;
      rejectStats = reject;
    },
  );

  async function* generateChunks(): AsyncGenerator<Buffer, void, void> {
    try {
      const header = Buffer.from('{"type":"FeatureCollection","features":[', 'utf8');
      hash.update(header);
      bytes += header.byteLength;
      yield header;

      for await (const feature of features) {
        const prefix = featureCount > 0 ? ',' : '';
        const chunk = Buffer.from(`${prefix}${JSON.stringify(feature)}`, 'utf8');
        hash.update(chunk);
        bytes += chunk.byteLength;
        featureCount += 1;
        yield chunk;
      }

      const footer = Buffer.from(']}', 'utf8');
      hash.update(footer);
      bytes += footer.byteLength;
      yield footer;

      resolveStats({ sha256: hash.digest('hex'), bytes, featureCount });
    } catch (err) {
      rejectStats(err);
      throw err;
    }
  }

  return { stream: Readable.from(generateChunks()), stats };
}

export async function buildAndPublishTenantOverlay(
  deps: IsolatedOverlayWorkerDeps,
  tenantId: string,
): Promise<{ manifest: TenantOverlayManifest }> {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }

  const now = deps.now ? deps.now() : new Date();
  const builtAt = now.toISOString();
  const timestampCompact = builtAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const version = `v${timestampCompact}-${crypto.randomBytes(4).toString('hex')}`;
  const blobPath = assertTenantOverlayBlobPath(
    tenantId,
    buildTenantOverlayBlobPath(tenantId, version),
  );

  const featureStream = streamTenantOverlayFeatures(deps.db, tenantId, {
    pageSize: deps.pageSize,
  });
  const { stream, stats } = createGeoJsonStream(featureStream);
  stats.catch(() => undefined);

  await deps.blobStore.uploadStream(blobPath, stream, 'application/geo+json');
  const { sha256, bytes, featureCount } = await stats;

  const manifest: TenantOverlayManifest = {
    schemaVersion: TENANT_OVERLAY_SCHEMA_VERSION,
    tenantId,
    version,
    blobPath,
    sha256,
    bytes,
    featureCount,
    builtAt,
    crs: 'EPSG:4326',
  };

  await deps.db
    .collection(`tenants/${tenantId}/tile_artifacts`)
    .doc('properties_overlay')
    .set(manifest as unknown as Record<string, unknown>, { merge: false });

  return { manifest };
}

export async function acquireTenantOverlayLease(
  db: WorkerDbLike,
  tenantId: string,
  options: { ownerId: string; now: Date; leaseTtlMs?: number },
): Promise<{ acquired: boolean; ownerId: string; expiresAt: string }> {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }
  const leaseTtlMs = Math.max(5_000, options.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS);
  const nowMs = options.now.getTime();
  const expiresAtMs = nowMs + leaseTtlMs;
  const expiresAt = new Date(expiresAtMs).toISOString();
  const leaseRef = db
    .collection(`tenants/${tenantId}/tile_artifacts`)
    .doc(TENANT_OVERLAY_LEASE_DOC_ID);

  const leasePayload: Record<string, unknown> = {
    tenantId,
    ownerId: options.ownerId,
    acquiredAt: options.now.toISOString(),
    expiresAt,
    expiresAtMs,
    status: 'active',
  };

  const hasConflict = (existing: Record<string, unknown> | undefined): string | null => {
    if (!existing) return null;
    const existingOwner = typeof existing.ownerId === 'string' ? existing.ownerId : '';
    const existingExpiresMs =
      typeof existing.expiresAtMs === 'number'
        ? existing.expiresAtMs
        : typeof existing.expiresAt === 'string'
          ? Date.parse(existing.expiresAt)
          : 0;
    if (
      existing.status === 'active' &&
      existingOwner &&
      existingOwner !== options.ownerId &&
      Number.isFinite(existingExpiresMs) &&
      existingExpiresMs > nowMs
    ) {
      return typeof existing.expiresAt === 'string'
        ? existing.expiresAt
        : new Date(existingExpiresMs).toISOString();
    }
    return null;
  };

  if (typeof db.runTransaction === 'function') {
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(leaseRef);
      const existing = snap.exists === false ? undefined : snap.data();
      const conflictExpires = hasConflict(existing);
      if (conflictExpires) {
        return { acquired: false, ownerId: options.ownerId, expiresAt: conflictExpires };
      }
      tx.set(leaseRef, leasePayload, { merge: false });
      return { acquired: true, ownerId: options.ownerId, expiresAt };
    });
  }

  const snap = await leaseRef.get();
  const existing = snap.exists === false ? undefined : snap.data();
  const conflictExpires = hasConflict(existing);
  if (conflictExpires) {
    return { acquired: false, ownerId: options.ownerId, expiresAt: conflictExpires };
  }
  await leaseRef.set(leasePayload, { merge: false });
  return { acquired: true, ownerId: options.ownerId, expiresAt };
}

export async function releaseTenantOverlayLease(
  db: WorkerDbLike,
  tenantId: string,
  ownerId: string,
): Promise<void> {
  if (!isValidTenantId(tenantId)) return;
  const leaseRef = db
    .collection(`tenants/${tenantId}/tile_artifacts`)
    .doc(TENANT_OVERLAY_LEASE_DOC_ID);

  if (typeof db.runTransaction === 'function') {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(leaseRef);
      const existing = snap.exists === false ? undefined : snap.data();
      if (!existing || existing.ownerId !== ownerId) return;
      if (typeof tx.delete === 'function') {
        tx.delete(leaseRef);
      } else {
        tx.set(
          leaseRef,
          { tenantId, ownerId, status: 'released', expiresAtMs: 0, expiresAt: new Date(0).toISOString() },
          { merge: false },
        );
      }
    });
    return;
  }

  const snap = await leaseRef.get();
  const existing = snap.exists === false ? undefined : snap.data();
  if (!existing || existing.ownerId !== ownerId) return;
  if (typeof leaseRef.delete === 'function') {
    await leaseRef.delete();
  } else {
    await leaseRef.set(
      { tenantId, ownerId, status: 'released', expiresAtMs: 0, expiresAt: new Date(0).toISOString() },
      { merge: false },
    );
  }
}

async function commitJobUpdates(
  db: WorkerDbLike,
  jobs: WorkerDocLike[],
  patch: Record<string, unknown>,
): Promise<void> {
  const refs = jobs
    .map((job) => job.ref)
    .filter((ref): ref is NonNullable<WorkerDocLike['ref']> => Boolean(ref));
  if (refs.length === 0) return;

  for (let i = 0; i < refs.length; i += FIRESTORE_BATCH_WRITE_LIMIT) {
    const chunk = refs.slice(i, i + FIRESTORE_BATCH_WRITE_LIMIT);
    if (typeof db.batch === 'function') {
      const batch = db.batch();
      for (const ref of chunk) {
        batch.update(ref, patch);
      }
      await batch.commit();
    } else {
      await Promise.all(chunk.map((ref) => ref.update(patch)));
    }
  }
}

export function createAzureOverlayBlobStore(config: {
  connectionString: string;
  container?: string;
  uploadBufferSizeBytes?: number;
  uploadMaxConcurrency?: number;
  clientFactory?: (connectionString: string, container: string) => ContainerClient;
}): OverlayBlobStore {
  const container = config.container || DEFAULT_AZURE_CONTAINER;
  const bufferSize = config.uploadBufferSizeBytes ?? DEFAULT_UPLOAD_BUFFER_SIZE_BYTES;
  const maxConcurrency = config.uploadMaxConcurrency ?? DEFAULT_UPLOAD_MAX_CONCURRENCY;

  const getContainerClient = (): ContainerClient => {
    const key = crypto
      .createHash('sha256')
      .update(config.connectionString)
      .update('\0')
      .update(container)
      .digest('hex');
    let client = containerClientCache.get(key);
    if (!client) {
      client = config.clientFactory
        ? config.clientFactory(config.connectionString, container)
        : BlobServiceClient.fromConnectionString(config.connectionString).getContainerClient(
            container,
          );
      containerClientCache.set(key, client);
    }
    return client;
  };

  return {
    async uploadStream(blobPath: string, stream: Readable, contentType: string): Promise<void> {
      const blockBlobClient = getContainerClient().getBlockBlobClient(blobPath);
      await blockBlobClient.uploadStream(stream, bufferSize, maxConcurrency, {
        blobHTTPHeaders: {
          blobContentType: contentType,
          blobCacheControl: 'private, max-age=300',
        },
      });
    },
  };
}

/**
 * Testable event handler for `_jobs/{jobId}` document creation.
 */
export async function handleTileRecomputeJobCreated(
  job: WorkerDocLike,
  deps: IsolatedOverlayWorkerDeps,
  options: { maxJobsPerPass?: number; maxFollowUpPasses?: number } = {},
): Promise<HandleJobCreatedResult> {
  const data = job.data();
  if (!data || data.type !== 'tile_recompute' || data.status !== 'pending') {
    return { status: 'ignored', completedJobs: 0, failedJobs: 0 };
  }

  const logger = deps.logger ?? console;
  const nowFn = deps.now ?? (() => new Date());
  const tenantId = data.tenantId;

  if (!isValidTenantId(tenantId)) {
    await commitJobUpdates(deps.db, [job], {
      status: 'failed',
      error: 'Invalid or missing tenantId on tile_recompute job.',
      updatedAt: nowFn().toISOString(),
    });
    return {
      status: 'failed',
      completedJobs: 0,
      failedJobs: 1,
      error: 'Invalid or missing tenantId on tile_recompute job.',
    };
  }

  const ownerId = deps.workerId ?? `fn-${job.id}-${crypto.randomUUID()}`;
  const lease = await acquireTenantOverlayLease(deps.db, tenantId, {
    ownerId,
    now: nowFn(),
    leaseTtlMs: deps.leaseTtlMs,
  });

  if (!lease.acquired) {
    return { status: 'coalesced', tenantId, completedJobs: 0, failedJobs: 0 };
  }

  const maxJobsPerPass = Math.max(1, options.maxJobsPerPass ?? FIRESTORE_BATCH_WRITE_LIMIT);
  const maxPasses = 1 + Math.max(0, options.maxFollowUpPasses ?? 1);
  let totalCompleted = 0;
  let lastManifest: TenantOverlayManifest | undefined;

  try {
    for (let pass = 0; pass < maxPasses; pass += 1) {
      const snap = await deps.db
        .collection('_jobs')
        .where('type', '==', 'tile_recompute')
        .where('tenantId', '==', tenantId)
        .where('status', '==', 'pending')
        .limit(maxJobsPerPass)
        .get();

      const jobsById = new Map<string, WorkerDocLike>();
      for (const doc of snap.docs) {
        jobsById.set(doc.id, doc);
      }
      if (pass === 0 && !jobsById.has(job.id)) {
        jobsById.set(job.id, job);
      }

      const claimedJobs = Array.from(jobsById.values());
      if (claimedJobs.length === 0) break;

      await commitJobUpdates(deps.db, claimedJobs, {
        status: 'processing',
        leaseOwnerId: ownerId,
        updatedAt: nowFn().toISOString(),
      });

      try {
        const { manifest } = await buildAndPublishTenantOverlay(deps, tenantId);
        lastManifest = manifest;
        const completedAt = nowFn().toISOString();
        await commitJobUpdates(deps.db, claimedJobs, {
          status: 'completed',
          version: manifest.version,
          artifactPath: manifest.blobPath,
          updatedAt: completedAt,
          completedAt,
        });
        totalCompleted += claimedJobs.length;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Tenant overlay build failed.';
        logger.error(`[TenantOverlayFunction] Failed for tenant ${tenantId}:`, message);
        await commitJobUpdates(deps.db, claimedJobs, {
          status: 'failed',
          error: message,
          updatedAt: nowFn().toISOString(),
        });
        return {
          status: 'failed',
          tenantId,
          completedJobs: totalCompleted,
          failedJobs: claimedJobs.length,
          error: message,
        };
      }
    }

    return {
      status: 'completed',
      tenantId,
      completedJobs: totalCompleted,
      failedJobs: 0,
      manifest: lastManifest,
    };
  } finally {
    try {
      await releaseTenantOverlayLease(deps.db, tenantId, ownerId);
    } catch (releaseErr: unknown) {
      const msg = releaseErr instanceof Error ? releaseErr.message : String(releaseErr);
      logger.warn(`[TenantOverlayFunction] Failed to release lease for tenant ${tenantId}:`, msg);
    }
  }
}

export const onTileRecomputeJobCreated = onDocumentCreated(
  {
    document: '_jobs/{jobId}',
    maxInstances: MAX_WORKER_INSTANCES,
    concurrency: 1,
    memory: '512MiB',
    timeoutSeconds: 300,
    secrets: [azureStorageConnectionString],
  },
  async (event) => {
    const snap = event.data;
    if (!snap) return;

    const raw = snap.data() as Record<string, unknown> | undefined;
    if (!raw || raw.type !== 'tile_recompute' || raw.status !== 'pending') {
      return;
    }

    const connectionString =
      azureStorageConnectionString.value() || process.env.AZURE_STORAGE_CONNECTION_STRING || '';
    if (!connectionString) {
      console.error('[TenantOverlayFunction] AZURE_STORAGE_CONNECTION_STRING is not configured.');
      await snap.ref.update({
        status: 'failed',
        error: 'Azure Blob Storage is not configured in overlay worker.',
        updatedAt: new Date().toISOString(),
      });
      return;
    }

    const db = getAdminDb() as unknown as Firestore & WorkerDbLike;
    const blobStore = createAzureOverlayBlobStore({
      connectionString,
      container: process.env.AZURE_STORAGE_CONTAINER || DEFAULT_AZURE_CONTAINER,
    });

    await handleTileRecomputeJobCreated(
      {
        id: snap.id,
        exists: snap.exists,
        data: () => raw,
        ref: snap.ref as unknown as WorkerDocRefLike,
      },
      { db, blobStore },
    );
  },
);
