/**
 * ============================================================
 * FILE: src/backend/tenantOverlayWorker.ts
 * PURPOSE:
 *   Asynchronous background worker extending the `_jobs` `tile_recompute`
 *   architecture. Queries tenant-scoped `property_data` and `erfs` records
 *   from Firestore using field projection and cursor pagination, validates
 *   EPSG:4326 geometries (rejecting Null Island), streams deterministic
 *   GeoJSON artifacts through an incremental SHA-256 digest directly to
 *   tenant-isolated Azure Blob Storage paths, enforces per-tenant leases,
 *   and commits `_jobs` transitions via Firestore `WriteBatch`.
 *
 * RESPONSIBILITIES:
 *   - Query Firestore with strict tenantId filters, `.select(...)` field
 *     projection, and `__name__` cursor pagination (bounded per-page memory)
 *   - Validate [lng, lat] EPSG:4326 bounds and reject [0, 0] Null Island
 *   - Stream deterministic GeoJSON overlay artifacts with incremental SHA-256
 *   - Upload artifacts via `BlockBlobClient.uploadStream` reusing a cached
 *     Azure `ContainerClient`
 *   - Enforce atomic per-tenant lease locks with TTL expiry recovery
 *   - Process `_jobs` `tile_recompute` queue entries with bounded tenant
 *     concurrency and chunked `WriteBatch` status transitions
 *   - Persist credential-free TenantOverlayManifest under
 *     tenants/{tenantId}/tile_artifacts/properties_overlay
 *
 * ARCHITECTURE ROLE:
 *   Shared worker core used by the isolated Firebase Cloud Function
 *   (`functions/src/tenantOverlayWorker.ts`) and opt-in local dev fallback.
 *   Express `server.ts` no longer runs in-process polling by default.
 *
 * KEY ELEMENTS:
 *   - PROPERTY_DATA_OVERLAY_SELECT_FIELDS, ERFS_OVERLAY_SELECT_FIELDS
 *   - streamTenantOverlayFeatures, extractTenantOverlayFeatures
 *   - createGeoJsonFeatureCollectionStream
 *   - buildAndPublishTenantOverlay
 *   - acquireTenantOverlayLease, releaseTenantOverlayLease
 *   - commitJobUpdates, processTenantOverlayJob, processPendingTileRecomputeJobs
 *   - createAzureTenantOverlayBlobStore
 *   - shouldStartInProcessTenantOverlayWorker, startTenantOverlayWorker
 *
 * DEPENDENCIES:
 *   - node:crypto (incremental SHA-256 digest & lease/version nonces)
 *   - node:stream (Readable streaming GeoJSON chunks)
 *   - @azure/storage-blob (dynamic import with module-scoped ContainerClient)
 *   - ../types/tenantOverlay (contracts & blob path confinement)
 *
 * DATA FLOW:
 *   Input: `_jobs` tile_recompute queue + projected paginated tenant collections
 *   Output: Streamed Azure Blob artifact + Firestore TenantOverlayManifest
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Replaced unbounded collection scans and full-buffer uploads
 *     with `.select(...)` projection, `__name__` cursor pagination, two-way
 *     streaming merge, incremental SHA-256 + `uploadStream`, reused
 *     `ContainerClient`, per-tenant lease locks, `WriteBatch` job transitions,
 *     and default-off in-process polling in Express `server.ts`.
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
import { Readable } from 'node:stream';
import {
  TENANT_OVERLAY_SCHEMA_VERSION,
  assertTenantOverlayBlobPath,
  buildTenantOverlayBlobPath,
  isValidTenantId,
  type TenantOverlayManifest,
} from '../types/tenantOverlay';

export const DOCUMENT_ID_FIELD = '__name__' as const;
export const TENANT_OVERLAY_LEASE_DOC_ID = 'properties_overlay_lease' as const;
export const DEFAULT_TENANT_OVERLAY_PAGE_SIZE = 250;
export const DEFAULT_TENANT_OVERLAY_LEASE_TTL_MS = 5 * 60 * 1000;
export const FIRESTORE_BATCH_WRITE_LIMIT = 500;
const DEFAULT_UPLOAD_BUFFER_SIZE_BYTES = 4 * 1024 * 1024;
const DEFAULT_UPLOAD_MAX_CONCURRENCY = 4;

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

export interface FirestoreDocRefLike {
  get: () => Promise<FirestoreDocLike>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
  update: (data: Record<string, unknown>) => Promise<unknown>;
  delete?: () => Promise<unknown>;
}

export interface FirestoreDocLike {
  id: string;
  data: () => Record<string, unknown> | undefined;
  exists?: boolean;
  ref?: Pick<FirestoreDocRefLike, 'update'> & Partial<FirestoreDocRefLike>;
}

export interface FirestoreSnapshotLike {
  docs: FirestoreDocLike[];
  forEach?: (cb: (doc: FirestoreDocLike) => void) => void;
}

export interface FirestoreQueryLike {
  where: (field: string, op: string, value: unknown) => FirestoreQueryLike;
  select?: (...fields: string[]) => FirestoreQueryLike;
  orderBy?: (field: string, direction?: 'asc' | 'desc') => FirestoreQueryLike;
  startAfter?: (...fieldValues: unknown[]) => FirestoreQueryLike;
  limit: (count: number) => FirestoreQueryLike;
  get: () => Promise<FirestoreSnapshotLike>;
}

export interface FirestoreWriteBatchLike {
  update: (ref: NonNullable<FirestoreDocLike['ref']>, data: Record<string, unknown>) => unknown;
  set?: (
    ref: FirestoreDocRefLike,
    data: Record<string, unknown>,
    options?: { merge?: boolean },
  ) => unknown;
  delete?: (ref: FirestoreDocRefLike) => unknown;
  commit: () => Promise<unknown>;
}

export interface FirestoreTransactionLike {
  get: (ref: FirestoreDocRefLike) => Promise<FirestoreDocLike>;
  set: (
    ref: FirestoreDocRefLike,
    data: Record<string, unknown>,
    options?: { merge?: boolean },
  ) => unknown;
  delete?: (ref: FirestoreDocRefLike) => unknown;
}

export interface FirestoreCollectionLike extends FirestoreQueryLike {
  doc: (id: string) => FirestoreDocRefLike;
  add: (data: Record<string, unknown>) => Promise<{ id: string }>;
}

export interface FirestoreDbLike {
  collection: (path: string) => FirestoreCollectionLike;
  batch?: () => FirestoreWriteBatchLike;
  runTransaction?: <T>(updateFunction: (tx: FirestoreTransactionLike) => Promise<T>) => Promise<T>;
}

export interface TenantOverlayBlobStore {
  upload?: (blobPath: string, payload: Buffer, contentType: string) => Promise<void>;
  uploadStream?: (blobPath: string, stream: Readable, contentType: string) => Promise<void>;
}

export interface TenantOverlayWorkerDeps {
  db: FirestoreDbLike;
  blobStore: TenantOverlayBlobStore;
  now?: () => Date;
  logger?: Pick<Console, 'info' | 'warn' | 'error'>;
  pageSize?: number;
  leaseTtlMs?: number;
  workerId?: string;
}

export interface ExtractTenantOverlayOptions {
  pageSize?: number;
}

export interface ProcessJobsOptions {
  maxJobs?: number;
  maxConcurrentTenants?: number;
}

export interface AzureBlockBlobClientLike {
  uploadStream?: (
    stream: Readable,
    bufferSize?: number,
    maxConcurrency?: number,
    options?: {
      blobHTTPHeaders?: {
        blobContentType?: string;
        blobCacheControl?: string;
      };
    },
  ) => Promise<unknown>;
  uploadData?: (
    data: Buffer,
    options?: {
      blobHTTPHeaders?: {
        blobContentType?: string;
        blobCacheControl?: string;
      };
    },
  ) => Promise<unknown>;
}

export interface AzureContainerClientLike {
  getBlockBlobClient: (blobPath: string) => AzureBlockBlobClientLike;
}

export interface AzureStorageBlobModuleLike {
  BlobServiceClient: {
    fromConnectionString: (connectionString: string) => {
      getContainerClient: (container: string) => AzureContainerClientLike;
    };
  };
}

export const DEFAULT_OVERLAY_PAGE_SIZE = 500;
export const DEFAULT_MAX_CONCURRENT_TENANTS = 3;
const MAX_CONCURRENT_TENANTS_CAP = 10;

export const PROPERTY_DATA_OVERLAY_FIELDS = PROPERTY_DATA_OVERLAY_SELECT_FIELDS;
export const ERFS_OVERLAY_FIELDS = ERFS_OVERLAY_SELECT_FIELDS;

export interface TenantOverlayBuildResult {
  manifest: TenantOverlayManifest;
  geojson?: GeoJSON.FeatureCollection;
}

export interface TenantOverlayLease {
  tenantId: string;
  ownerId: string;
  acquiredAt: string;
  expiresAt: string;
  expiresAtMs: number;
  status: 'active';
}

export type LeaseAcquireResult =
  | { acquired: true; ownerId: string; expiresAt: string }
  | { acquired: false; existingOwnerId: string; expiresAt: string };

export interface ProcessJobsResult {
  processedTenants: string[];
  completedJobs: number;
  failedJobs: number;
  coalescedTenants?: string[];
}

export interface ProcessTenantJobResult {
  status: 'completed' | 'coalesced' | 'failed' | 'ignored';
  tenantId?: string;
  completedJobs: number;
  failedJobs: number;
  manifest?: TenantOverlayManifest;
  error?: string;
}

const azureContainerClientCache = new Map<string, Promise<AzureContainerClientLike>>();

/** Clear cached module-scoped Azure ContainerClients (used by tests). */
export function clearAzureContainerClientCache(): void {
  azureContainerClientCache.clear();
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

function compareStringsDeterministic(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function compareFeaturesDeterministic(a: GeoJSON.Feature, b: GeoJSON.Feature): number {
  const aId = String(a.properties?.id ?? '');
  const bId = String(b.properties?.id ?? '');
  const idCmp = compareStringsDeterministic(aId, bId);
  if (idCmp !== 0) return idCmp;
  const aSrc = String(a.properties?.sourceCollection ?? '');
  const bSrc = String(b.properties?.sourceCollection ?? '');
  return compareStringsDeterministic(aSrc, bSrc);
}

function mapPropertyDocToFeature(doc: FirestoreDocLike, tenantId: string): GeoJSON.Feature | null {
  const data = doc.data();
  if (!data || data.tenantId !== tenantId) return null;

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
    return {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: data.coordinates,
      },
      properties: baseProps,
    };
  }

  const loc = data.location as Record<string, unknown> | undefined;
  if (loc && isValidLonLatPosition([loc.lng, loc.lat])) {
    return {
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [loc.lng as number, loc.lat as number],
      },
      properties: baseProps,
    };
  }

  return null;
}

function mapErfDocToFeature(doc: FirestoreDocLike, tenantId: string): GeoJSON.Feature | null {
  const data = doc.data();
  if (!data || data.tenantId !== tenantId) return null;
  if (!isValidPolygonCoordinates(data.coordinates)) return null;

  return {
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
  };
}

async function* iterateProjectedCollectionFeatures(
  db: FirestoreDbLike,
  collectionName: 'property_data' | 'erfs',
  tenantId: string,
  selectFields: readonly string[],
  mapper: (doc: FirestoreDocLike, tenantId: string) => GeoJSON.Feature | null,
  pageSize: number,
): AsyncGenerator<GeoJSON.Feature, void, void> {
  const clampedPageSize = Math.max(1, Math.min(1000, Math.floor(pageSize)));
  const seenIds = new Set<string>();
  let cursor: FirestoreDocLike | null = null;

  while (true) {
    let query: FirestoreQueryLike = db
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
    const docs = toDocs(snap);
    if (docs.length === 0) {
      break;
    }

    const pageFeatures: GeoJSON.Feature[] = [];
    for (const doc of docs) {
      if (seenIds.has(doc.id)) continue;
      const feature = mapper(doc, tenantId);
      if (feature) {
        seenIds.add(doc.id);
        pageFeatures.push(feature);
      }
    }

    if (!supportsOrderBy) {
      pageFeatures.sort(compareFeaturesDeterministic);
    }

    for (const feature of pageFeatures) {
      yield feature;
    }

    if (!supportsStartAfter || docs.length < clampedPageSize) {
      break;
    }
    const lastDoc = docs[docs.length - 1];
    if (!lastDoc || (cursor !== null && lastDoc.id === cursor.id)) {
      break;
    }
    cursor = lastDoc;
  }
}

/**
 * Stream tenant-scoped property_data and erfs features in deterministic `id`
 * order using projected, cursor-paginated two-way merge so peak memory stays
 * proportional to one Firestore page per collection.
 */
export async function* streamTenantOverlayFeatures(
  db: FirestoreDbLike,
  tenantId: string,
  options: ExtractTenantOverlayOptions = {},
): AsyncGenerator<GeoJSON.Feature, void, void> {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }

  const rawPageSize = options.pageSize ?? DEFAULT_TENANT_OVERLAY_PAGE_SIZE;
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.floor(rawPageSize)
      : DEFAULT_TENANT_OVERLAY_PAGE_SIZE;
  const propIter = iterateProjectedCollectionFeatures(
    db,
    'property_data',
    tenantId,
    PROPERTY_DATA_OVERLAY_SELECT_FIELDS,
    mapPropertyDocToFeature,
    pageSize,
  );
  const erfIter = iterateProjectedCollectionFeatures(
    db,
    'erfs',
    tenantId,
    ERFS_OVERLAY_SELECT_FIELDS,
    mapErfDocToFeature,
    pageSize,
  );

  const nextOrNull = async (
    iter: AsyncGenerator<GeoJSON.Feature, void, void>,
  ): Promise<GeoJSON.Feature | null> => {
    const res = await iter.next();
    return res.done ? null : (res.value as GeoJSON.Feature);
  };

  let propNext = await nextOrNull(propIter);
  let erfNext = await nextOrNull(erfIter);

  while (propNext !== null || erfNext !== null) {
    if (propNext === null) {
      yield erfNext!;
      erfNext = await nextOrNull(erfIter);
      continue;
    }
    if (erfNext === null) {
      yield propNext;
      propNext = await nextOrNull(propIter);
      continue;
    }

    if (compareFeaturesDeterministic(propNext, erfNext) <= 0) {
      yield propNext;
      propNext = await nextOrNull(propIter);
    } else {
      yield erfNext;
      erfNext = await nextOrNull(erfIter);
    }
  }
}

/**
 * Extract tenant-scoped property_data and erfs features from Firestore.
 * Uses projected, cursor-paginated queries and double-checks every document's
 * tenantId before emitting EPSG:4326 GeoJSON features in deterministic order.
 */
export async function extractTenantOverlayFeatures(
  db: FirestoreDbLike,
  tenantId: string,
  options: ExtractTenantOverlayOptions = {},
): Promise<GeoJSON.FeatureCollection> {
  const features: GeoJSON.Feature[] = [];
  for await (const feature of streamTenantOverlayFeatures(db, tenantId, options)) {
    features.push(feature);
  }
  return {
    type: 'FeatureCollection',
    features,
  };
}

export interface StreamedGeoJsonStats {
  sha256: string;
  bytes: number;
  featureCount: number;
}

/**
 * Create a Node.js Readable stream that incrementally serializes a GeoJSON
 * FeatureCollection while computing its exact SHA-256 digest, byte length,
 * and feature count without buffering the entire payload in memory.
 */
export function createGeoJsonFeatureCollectionStream(
  features: AsyncIterable<GeoJSON.Feature>,
): { stream: Readable; stats: Promise<StreamedGeoJsonStats> } {
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  let featureCount = 0;

  let resolveStats!: (stats: StreamedGeoJsonStats) => void;
  let rejectStats!: (err: unknown) => void;
  const stats = new Promise<StreamedGeoJsonStats>((resolve, reject) => {
    resolveStats = resolve;
    rejectStats = reject;
  });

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

      resolveStats({
        sha256: hash.digest('hex'),
        bytes,
        featureCount,
      });
    } catch (err) {
      rejectStats(err);
      throw err;
    }
  }

  const stream = Readable.from(generateChunks());
  return { stream, stats };
}

async function collectStreamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * Build a tenant overlay artifact from projected, cursor-paginated Firestore
 * queries, stream it through an incremental SHA-256 hash into tenant-isolated
 * Azure Blob Storage, and persist the credential-free manifest.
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
  const timestampCompact = builtAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const versionNonce = crypto.randomBytes(4).toString('hex');
  const version = `v${timestampCompact}-${versionNonce}`;
  const blobPath = assertTenantOverlayBlobPath(
    tenantId,
    buildTenantOverlayBlobPath(tenantId, version),
  );

  const featureStream = streamTenantOverlayFeatures(deps.db, tenantId, {
    pageSize: deps.pageSize,
  });
  const { stream, stats } = createGeoJsonFeatureCollectionStream(featureStream);
  // Prevent unhandled rejection if upload fails before stats is awaited.
  stats.catch(() => undefined);

  if (typeof deps.blobStore.uploadStream === 'function') {
    await deps.blobStore.uploadStream(blobPath, stream, 'application/geo+json');
  } else if (typeof deps.blobStore.upload === 'function') {
    const payload = await collectStreamToBuffer(stream);
    await deps.blobStore.upload(blobPath, payload, 'application/geo+json');
  } else {
    throw new Error('TenantOverlayBlobStore must implement uploadStream or upload.');
  }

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

/**
 * Atomically acquire a per-tenant rebuild lease under
 * `tenants/{tenantId}/tile_artifacts/properties_overlay_lease`.
 * Expired leases (from crashed workers) are reclaimed automatically.
 */
export async function acquireTenantOverlayLease(
  db: FirestoreDbLike,
  tenantId: string,
  options: { ownerId: string; now: Date; leaseTtlMs?: number },
): Promise<LeaseAcquireResult> {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }
  const leaseTtlMs = Math.max(5_000, options.leaseTtlMs ?? DEFAULT_TENANT_OVERLAY_LEASE_TTL_MS);
  const nowMs = options.now.getTime();
  const acquiredAt = options.now.toISOString();
  const expiresAtMs = nowMs + leaseTtlMs;
  const expiresAt = new Date(expiresAtMs).toISOString();
  const leaseRef = db.collection(`tenants/${tenantId}/tile_artifacts`).doc(TENANT_OVERLAY_LEASE_DOC_ID);

  const newLease: TenantOverlayLease = {
    tenantId,
    ownerId: options.ownerId,
    acquiredAt,
    expiresAt,
    expiresAtMs,
    status: 'active',
  };

  const evaluateLease = (existing: Record<string, unknown> | undefined): LeaseAcquireResult | null => {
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
      return {
        acquired: false,
        existingOwnerId: existingOwner,
        expiresAt:
          typeof existing.expiresAt === 'string'
            ? existing.expiresAt
            : new Date(existingExpiresMs).toISOString(),
      };
    }
    return null;
  };

  if (typeof db.runTransaction === 'function') {
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(leaseRef);
      const existing = snap.exists === false ? undefined : snap.data();
      const conflict = evaluateLease(existing);
      if (conflict) return conflict;
      tx.set(leaseRef, newLease as unknown as Record<string, unknown>, { merge: false });
      return { acquired: true, ownerId: options.ownerId, expiresAt };
    });
  }

  const snap = await leaseRef.get();
  const existing = snap.exists === false ? undefined : snap.data();
  const conflict = evaluateLease(existing);
  if (conflict) return conflict;
  await leaseRef.set(newLease as unknown as Record<string, unknown>, { merge: false });
  return { acquired: true, ownerId: options.ownerId, expiresAt };
}

/**
 * Release a per-tenant rebuild lease if still owned by `ownerId`.
 */
export async function releaseTenantOverlayLease(
  db: FirestoreDbLike,
  tenantId: string,
  ownerId: string,
): Promise<void> {
  if (!isValidTenantId(tenantId)) return;
  const leaseRef = db.collection(`tenants/${tenantId}/tile_artifacts`).doc(TENANT_OVERLAY_LEASE_DOC_ID);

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

export interface JobUpdateEntry {
  ref: NonNullable<FirestoreDocLike['ref']>;
  patch: Record<string, unknown>;
}

/**
 * Commit `_jobs` status transitions in chunked Firestore `WriteBatch` commits
 * (up to 500 writes per batch). Falls back to parallel updates only for minimal
 * test doubles that omit `db.batch()`.
 */
export async function commitJobUpdates(
  db: FirestoreDbLike,
  updates: JobUpdateEntry[],
): Promise<void> {
  if (updates.length === 0) return;

  for (let i = 0; i < updates.length; i += FIRESTORE_BATCH_WRITE_LIMIT) {
    const chunk = updates.slice(i, i + FIRESTORE_BATCH_WRITE_LIMIT);
    if (typeof db.batch === 'function') {
      const batch = db.batch();
      for (const entry of chunk) {
        batch.update(entry.ref, entry.patch);
      }
      await batch.commit();
    } else {
      await Promise.all(chunk.map((entry) => entry.ref.update(entry.patch)));
    }
  }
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

async function fetchPendingTenantJobs(
  db: FirestoreDbLike,
  tenantId: string,
  maxJobs: number,
): Promise<FirestoreDocLike[]> {
  const snap = await db
    .collection('_jobs')
    .where('type', '==', 'tile_recompute')
    .where('tenantId', '==', tenantId)
    .where('status', '==', 'pending')
    .limit(maxJobs)
    .get();
  return toDocs(snap);
}

function collectJobUpdateEntries(
  jobs: FirestoreDocLike[],
  patch: Record<string, unknown>,
): JobUpdateEntry[] {
  const entries: JobUpdateEntry[] = [];
  for (const job of jobs) {
    if (job.ref) {
      entries.push({ ref: job.ref, patch });
    }
  }
  return entries;
}

/**
 * Event-driven single-tenant rebuild processor invoked on `_jobs/{jobId}`
 * creation. Acquires a per-tenant lease, coalesces all pending `_jobs` for
 * the tenant, runs the streaming rebuild, commits status transitions via
 * `WriteBatch`, and checks for late-arriving burst jobs before releasing.
 */
export async function processTenantOverlayJob(
  deps: TenantOverlayWorkerDeps,
  triggerJob: FirestoreDocLike,
  options: { maxJobsPerPass?: number; maxFollowUpPasses?: number } = {},
): Promise<ProcessTenantJobResult> {
  const data = triggerJob.data();
  if (!data || data.type !== 'tile_recompute' || data.status !== 'pending') {
    return { status: 'ignored', completedJobs: 0, failedJobs: 0 };
  }

  const logger = deps.logger ?? console;
  const nowFn = deps.now ?? (() => new Date());
  const tenantId = data.tenantId;

  if (!isValidTenantId(tenantId)) {
    if (triggerJob.ref) {
      await commitJobUpdates(deps.db, [
        {
          ref: triggerJob.ref,
          patch: {
            status: 'failed',
            error: 'Invalid or missing tenantId on tile_recompute job.',
            updatedAt: nowFn().toISOString(),
          },
        },
      ]);
    }
    return {
      status: 'failed',
      completedJobs: 0,
      failedJobs: 1,
      error: 'Invalid or missing tenantId on tile_recompute job.',
    };
  }

  const ownerId = deps.workerId ?? `worker-${triggerJob.id}-${crypto.randomUUID()}`;
  const lease = await acquireTenantOverlayLease(deps.db, tenantId, {
    ownerId,
    now: nowFn(),
    leaseTtlMs: deps.leaseTtlMs,
  });

  if (!lease.acquired) {
    return {
      status: 'coalesced',
      tenantId,
      completedJobs: 0,
      failedJobs: 0,
    };
  }

  const maxJobsPerPass = Math.max(1, options.maxJobsPerPass ?? FIRESTORE_BATCH_WRITE_LIMIT);
  const maxPasses = 1 + Math.max(0, options.maxFollowUpPasses ?? 1);
  let totalCompleted = 0;
  let lastManifest: TenantOverlayManifest | undefined;

  try {
    for (let pass = 0; pass < maxPasses; pass += 1) {
      const pendingJobs = await fetchPendingTenantJobs(deps.db, tenantId, maxJobsPerPass);
      const jobsById = new Map<string, FirestoreDocLike>();
      for (const job of pendingJobs) {
        jobsById.set(job.id, job);
      }
      if (pass === 0 && !jobsById.has(triggerJob.id)) {
        jobsById.set(triggerJob.id, triggerJob);
      }

      const claimedJobs = Array.from(jobsById.values());
      if (claimedJobs.length === 0) {
        break;
      }

      const startedAt = nowFn().toISOString();
      await commitJobUpdates(
        deps.db,
        collectJobUpdateEntries(claimedJobs, {
          status: 'processing',
          leaseOwnerId: ownerId,
          updatedAt: startedAt,
        }),
      );

      try {
        const { manifest } = await buildAndPublishTenantOverlay(deps, tenantId);
        lastManifest = manifest;
        const completedAt = nowFn().toISOString();
        await commitJobUpdates(
          deps.db,
          collectJobUpdateEntries(claimedJobs, {
            status: 'completed',
            version: manifest.version,
            artifactPath: manifest.blobPath,
            updatedAt: completedAt,
            completedAt,
          }),
        );
        totalCompleted += claimedJobs.length;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Tenant overlay build failed.';
        logger.error(`[TenantOverlayWorker] Failed for tenant ${tenantId}:`, message);
        const failedAt = nowFn().toISOString();
        await commitJobUpdates(
          deps.db,
          collectJobUpdateEntries(claimedJobs, {
            status: 'failed',
            error: message,
            updatedAt: failedAt,
          }),
        );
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
      logger.warn(`[TenantOverlayWorker] Failed to release lease for tenant ${tenantId}:`, msg);
    }
  }
}

/**
 * Poll pending `_jobs` entries of type `tile_recompute`, deduplicate by tenantId,
 * enforce per-tenant leases, rebuild and publish each tenant's static overlay
 * artifact with bounded concurrency, and commit job state transitions via
 * Firestore `WriteBatch`.
 */
export async function processPendingTileRecomputeJobs(
  deps: TenantOverlayWorkerDeps,
  options: ProcessJobsOptions = {},
): Promise<ProcessJobsResult> {
  const maxJobs = options.maxJobs ?? 25;
  const rawConcurrency = options.maxConcurrentTenants ?? DEFAULT_MAX_CONCURRENT_TENANTS;
  const maxConcurrentTenants =
    Number.isFinite(rawConcurrency) && rawConcurrency >= 1
      ? Math.min(MAX_CONCURRENT_TENANTS_CAP, Math.floor(rawConcurrency))
      : DEFAULT_MAX_CONCURRENT_TENANTS;
  const logger = deps.logger ?? console;
  const nowFn = deps.now ?? (() => new Date());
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

  if (invalidJobs.length > 0) {
    failedJobs += invalidJobs.length;
    await commitJobUpdates(
      deps.db,
      collectJobUpdateEntries(invalidJobs, {
        status: 'failed',
        error: 'Invalid or missing tenantId on tile_recompute job.',
        updatedAt: nowFn().toISOString(),
      }),
    );
  }

  const processTenantJobs = async (
    tenantId: string,
    tenantJobs: FirestoreDocLike[],
  ): Promise<void> => {
    const ownerId = deps.workerId ?? `poller-${tenantId}-${crypto.randomUUID()}`;
    const lease = await acquireTenantOverlayLease(deps.db, tenantId, {
      ownerId,
      now: nowFn(),
      leaseTtlMs: deps.leaseTtlMs,
    });
    if (!lease.acquired) {
      return;
    }

    try {
      const startedAt = nowFn().toISOString();
      await commitJobUpdates(
        deps.db,
        collectJobUpdateEntries(tenantJobs, {
          status: 'processing',
          leaseOwnerId: ownerId,
          updatedAt: startedAt,
        }),
      );

      try {
        const { manifest } = await buildAndPublishTenantOverlay(deps, tenantId);
        const completedAt = nowFn().toISOString();
        await commitJobUpdates(
          deps.db,
          collectJobUpdateEntries(tenantJobs, {
            status: 'completed',
            version: manifest.version,
            artifactPath: manifest.blobPath,
            updatedAt: completedAt,
            completedAt,
          }),
        );
        processedTenants.push(tenantId);
        completedJobs += tenantJobs.length;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Tenant overlay build failed.';
        logger.error(`[TenantOverlayWorker] Failed for tenant ${tenantId}:`, message);
        const failedAt = nowFn().toISOString();
        try {
          await commitJobUpdates(
            deps.db,
            collectJobUpdateEntries(tenantJobs, {
              status: 'failed',
              error: message,
              updatedAt: failedAt,
            }),
          );
        } catch (updateErr: unknown) {
          const updateMsg = updateErr instanceof Error ? updateErr.message : String(updateErr);
          logger.warn(
            `[TenantOverlayWorker] Failed to mark jobs failed for tenant ${tenantId}:`,
            updateMsg,
          );
        }
        failedJobs += tenantJobs.length;
      }
    } finally {
      try {
        await releaseTenantOverlayLease(deps.db, tenantId, ownerId);
      } catch (releaseErr: unknown) {
        const msg = releaseErr instanceof Error ? releaseErr.message : String(releaseErr);
        logger.warn(`[TenantOverlayWorker] Failed to release lease for tenant ${tenantId}:`, msg);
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

function getAzureClientCacheKey(connectionString: string, container: string): string {
  return crypto
    .createHash('sha256')
    .update(connectionString)
    .update('\0')
    .update(container)
    .digest('hex');
}

async function getOrCreateAzureContainerClient(config: {
  connectionString: string;
  container: string;
  loadSdk?: () => Promise<AzureStorageBlobModuleLike>;
}): Promise<AzureContainerClientLike> {
  const cacheKey = getAzureClientCacheKey(config.connectionString, config.container);
  let pending = azureContainerClientCache.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const sdk = config.loadSdk
        ? await config.loadSdk()
        : ((await import('@azure/storage-blob')) as unknown as AzureStorageBlobModuleLike);
      const service = sdk.BlobServiceClient.fromConnectionString(config.connectionString);
      return service.getContainerClient(config.container);
    })();
    pending.catch(() => {
      azureContainerClientCache.delete(cacheKey);
    });
    azureContainerClientCache.set(cacheKey, pending);
  }
  return pending;
}

/**
 * Create an Azure Blob Storage streaming uploader backed by
 * AZURE_STORAGE_CONNECTION_STRING that reuses a cached ContainerClient
 * and uploads via `BlockBlobClient.uploadStream` (or `uploadData` when
 * called with a Buffer or a minimal SDK double).
 */
export function createAzureTenantOverlayBlobStore(config: {
  connectionString: string;
  container: string;
  uploadBufferSizeBytes?: number;
  uploadMaxConcurrency?: number;
  loadSdk?: () => Promise<AzureStorageBlobModuleLike>;
}): TenantOverlayBlobStore {
  const bufferSize = config.uploadBufferSizeBytes ?? DEFAULT_UPLOAD_BUFFER_SIZE_BYTES;
  const maxConcurrency = config.uploadMaxConcurrency ?? DEFAULT_UPLOAD_MAX_CONCURRENCY;
  let customSdkClientPromise: Promise<AzureContainerClientLike> | null = null;

  const getContainerClient = (): Promise<AzureContainerClientLike> => {
    if (!config.loadSdk) {
      return getOrCreateAzureContainerClient(config);
    }
    if (!customSdkClientPromise) {
      customSdkClientPromise = config
        .loadSdk()
        .then((sdk) => {
          const service = sdk.BlobServiceClient.fromConnectionString(config.connectionString);
          return service.getContainerClient(config.container);
        })
        .catch((err: unknown) => {
          customSdkClientPromise = null;
          throw err;
        });
    }
    return customSdkClientPromise;
  };

  const uploadStream = async (
    blobPath: string,
    stream: Readable,
    contentType: string,
  ): Promise<void> => {
    const containerClient = await getContainerClient();
    const blockBlobClient = containerClient.getBlockBlobClient(blobPath);
    const blobHTTPHeaders = {
      blobContentType: contentType,
      blobCacheControl: 'private, max-age=300',
    };
    if (typeof blockBlobClient.uploadStream === 'function') {
      await blockBlobClient.uploadStream(stream, bufferSize, maxConcurrency, {
        blobHTTPHeaders,
      });
      return;
    }
    if (typeof blockBlobClient.uploadData === 'function') {
      const payload = await collectStreamToBuffer(stream);
      await blockBlobClient.uploadData(payload, { blobHTTPHeaders });
      return;
    }
    throw new Error('Azure BlockBlobClient must implement uploadStream or uploadData.');
  };

  return {
    uploadStream,
    async upload(blobPath: string, payload: Buffer, contentType: string): Promise<void> {
      const containerClient = await getContainerClient();
      const blockBlobClient = containerClient.getBlockBlobClient(blobPath);
      const blobHTTPHeaders = {
        blobContentType: contentType,
        blobCacheControl: 'private, max-age=300',
      };
      if (typeof blockBlobClient.uploadData === 'function') {
        await blockBlobClient.uploadData(payload, { blobHTTPHeaders });
        return;
      }
      if (typeof blockBlobClient.uploadStream === 'function') {
        await blockBlobClient.uploadStream(Readable.from([payload]), bufferSize, maxConcurrency, {
          blobHTTPHeaders,
        });
        return;
      }
      throw new Error('Azure BlockBlobClient must implement uploadData or uploadStream.');
    },
  };
}

/**
 * Decide whether the Express server should start the legacy in-process polling
 * worker. Defaults to `false` because overlay rebuilds are offloaded to the
 * isolated Firebase Cloud Function (`onTileRecomputeJobCreated`).
 */
export function shouldStartInProcessTenantOverlayWorker(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.TENANT_OVERLAY_WORKER_ENABLED === 'false') {
    return false;
  }
  if (env.TENANT_OVERLAY_ISOLATED_WORKER === 'true') {
    return false;
  }
  return env.TENANT_OVERLAY_IN_PROCESS_WORKER === 'true';
}

/**
 * Start a non-blocking periodic worker polling `_jobs` for `tile_recompute` tasks.
 * Disabled by default unless explicitly opted in via `options.enabled` or
 * `TENANT_OVERLAY_IN_PROCESS_WORKER=true`.
 */
export function startTenantOverlayWorker(
  deps: TenantOverlayWorkerDeps,
  options: {
    intervalMs?: number;
    enabled?: boolean;
    maxJobs?: number;
    maxConcurrentTenants?: number;
  } = {},
): { stop: () => void } {
  const enabled = options.enabled ?? shouldStartInProcessTenantOverlayWorker();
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
      await processPendingTileRecomputeJobs(deps, {
        maxJobs: options.maxJobs,
        maxConcurrentTenants: options.maxConcurrentTenants,
      });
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
