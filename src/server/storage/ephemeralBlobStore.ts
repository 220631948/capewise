/**
 * ============================================================
 * FILE: src/server/storage/ephemeralBlobStore.ts
 * PURPOSE:
 *   Externalizes ephemeral GIS staging payloads and fallback tile GeoJSON
 *   snapshots from V8 heap memory into Azure Blob Storage using the existing
 *   `@azure/storage-blob` SDK, with deterministic bounded in-memory fallbacks
 *   for local development and unit tests.
 *
 * RESPONSIBILITIES:
 *   - Resolve server-only Azure Blob Storage configuration from environment
 *     without logging or exposing connection strings.
 *   - Enforce tenant-scoped blob path prefixes (`staged-gis-uploads/{tenantId}/{uploadId}.json`
 *     and `tile-fallback-snapshots/{cacheKey}.geojson.json`) and strict
 *     path-segment sanitization to prevent path traversal or cross-tenant reads.
 *   - Verify ownership and explicit TTL expiry on read, deleting expired or
 *     committed blobs via `deleteIfExists()`.
 *   - Provide a bounded LRU in-memory fallback store with entry/byte caps and
 *     an `.unref()` periodic sweep timer when Azure Blob Storage is unconfigured.
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side storage adapter consumed by `importRoutes.ts` (staged
 *   GIS uploads) and `propertiesTileFallbackRoute.ts` (tile GeoJSON snapshots).
 *
 * KEY ELEMENTS:
 *   - AzureBlobStorageSdkLike
 *   - StagedGisUploadRecord, StagedGisUploadStore
 *   - TileSnapshotBlobStore
 *   - createAzureStagedGisUploadStore, createBoundedMemoryStagedGisUploadStore
 *   - createAzureTileSnapshotBlobStore, resolveAzureStorageConfig
 *
 * DEPENDENCIES:
 *   - @azure/storage-blob (lazy dynamic import)
 *   - ../services/gisUploadService (GIS upload payload types)
 *
 * DATA FLOW:
 *   Input: Tenant-scoped staged GIS uploads or GeoJSON FeatureCollections
 *   Output: Persisted JSON blobs in Azure Blob Storage or bounded memory LRU
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to offload staged GIS uploads and tile fallback
 *     snapshots from V8 heap memory to Azure Blob Storage with bounded local
 *     fallback.
 *
 * AI AGENT NOTES:
 *   - Never log `AZURE_STORAGE_CONNECTION_STRING` or SAS credentials.
 *   - Always call `.unref()` on periodic sweep timers.
 *   - Configure Azure Blob lifecycle management rules on the `staged-gis-uploads/`
 *     and `tile-fallback-snapshots/` prefixes in production as defense in depth
 *     alongside explicit read-time TTL enforcement.
 * ============================================================
 */

import type {
  GisCrsInfo,
  GisInvalidFeature,
  NormalizedGisFeature,
  SupportedGisFormat,
} from '../services/gisUploadService.ts';

export const DEFAULT_STAGED_UPLOAD_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_STAGED_FALLBACK_MAX_ENTRIES = 16;
export const DEFAULT_STAGED_FALLBACK_MAX_BYTES = 32 * 1024 * 1024; // 32 MiB
export const DEFAULT_STAGED_SWEEP_INTERVAL_MS = 60 * 1000; // 1 minute
export const DEFAULT_TILE_SNAPSHOT_TTL_MS = 15 * 60 * 1000; // 15 minutes

export interface AzureBlockBlobClientLike {
  uploadData: (
    data: Buffer,
    options?: {
      blobHTTPHeaders?: {
        blobContentType?: string;
        blobCacheControl?: string;
      };
      metadata?: Record<string, string>;
    },
  ) => Promise<unknown>;
  exists: () => Promise<boolean>;
  downloadToBuffer: () => Promise<Buffer>;
  deleteIfExists: () => Promise<unknown>;
}

export interface AzureContainerClientLike {
  getBlockBlobClient: (blobPath: string) => AzureBlockBlobClientLike;
}

export interface AzureBlobStorageSdkLike {
  BlobServiceClient: {
    fromConnectionString: (connectionString: string) => {
      getContainerClient: (container: string) => AzureContainerClientLike;
    };
  };
}

export interface AzureStorageConfig {
  connectionString: string;
  container: string;
}

export interface StagedGisUploadRecord {
  uploadId: string;
  ownerId: string;
  tenantId: string;
  fileName: string;
  format: SupportedGisFormat;
  crs: GisCrsInfo;
  totalFeatureCount: number;
  features: NormalizedGisFeature[];
  invalidFeatures: GisInvalidFeature[];
  createdAt: number;
  expiresAt?: number;
}

export interface StagedGisUploadStore {
  readonly mode: 'azure-blob' | 'memory-fallback';
  put: (record: StagedGisUploadRecord) => Promise<void>;
  take: (tenantId: string, uploadId: string) => Promise<StagedGisUploadRecord | null>;
  delete: (tenantId: string, uploadId: string) => Promise<void>;
  stop?: () => void;
}

export interface TileSnapshotBlobStore {
  readonly mode: 'azure-blob';
  getSnapshot: (cacheKey: string) => Promise<GeoJSON.FeatureCollection | null>;
  putSnapshot: (cacheKey: string, snapshot: GeoJSON.FeatureCollection) => Promise<void>;
}

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9_.:-]{1,128}$/;

function sanitizePathSegment(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..' || trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) {
    throw new Error(`Invalid ${label} for blob storage path`);
  }
  const normalized = trimmed.replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 128);
  if (!SAFE_SEGMENT_RE.test(normalized)) {
    throw new Error(`Invalid ${label} for blob storage path`);
  }
  return normalized;
}

export function buildStagedGisBlobPath(tenantId: string, uploadId: string): string {
  const safeTenant = sanitizePathSegment(tenantId, 'tenantId');
  const safeUpload = sanitizePathSegment(uploadId, 'uploadId');
  return `staged-gis-uploads/${safeTenant}/${safeUpload}.json`;
}

export function buildTileSnapshotBlobPath(cacheKey: string): string {
  const safeKey = sanitizePathSegment(cacheKey, 'cacheKey');
  return `tile-fallback-snapshots/${safeKey}.geojson.json`;
}

export function resolveAzureStorageConfig(
  env: Record<string, string | undefined> = process.env,
): AzureStorageConfig | null {
  const connectionString = (env.AZURE_STORAGE_CONNECTION_STRING || '').trim();
  if (!connectionString) return null;
  const container = (env.AZURE_STORAGE_CONTAINER || 'app-uploads').trim() || 'app-uploads';
  return { connectionString, container };
}

function createCachedContainerClientGetter(config: {
  connectionString: string;
  container: string;
  loadSdk?: () => Promise<AzureBlobStorageSdkLike>;
}): () => Promise<AzureContainerClientLike> {
  let containerClientPromise: Promise<AzureContainerClientLike> | null = null;

  return () => {
    if (!containerClientPromise) {
      const loadSdk =
        config.loadSdk ??
        (() => import('@azure/storage-blob') as unknown as Promise<AzureBlobStorageSdkLike>);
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
}

export function createAzureStagedGisUploadStore(config: {
  connectionString: string;
  container: string;
  ttlMs?: number;
  now?: () => number;
  loadSdk?: () => Promise<AzureBlobStorageSdkLike>;
}): StagedGisUploadStore {
  const ttlMs = config.ttlMs ?? DEFAULT_STAGED_UPLOAD_TTL_MS;
  const now = config.now ?? (() => Date.now());
  const getContainerClient = createCachedContainerClientGetter(config);

  return {
    mode: 'azure-blob',

    async put(record: StagedGisUploadRecord): Promise<void> {
      const blobPath = buildStagedGisBlobPath(record.tenantId, record.uploadId);
      const containerClient = await getContainerClient();
      const blockBlobClient = containerClient.getBlockBlobClient(blobPath);
      const expiresAt = record.expiresAt ?? record.createdAt + ttlMs;
      const payload: StagedGisUploadRecord = {
        ...record,
        expiresAt,
      };
      const buffer = Buffer.from(JSON.stringify(payload), 'utf8');

      await blockBlobClient.uploadData(buffer, {
        blobHTTPHeaders: {
          blobContentType: 'application/json',
          blobCacheControl: 'private, no-store',
        },
        metadata: {
          tenantid: sanitizePathSegment(record.tenantId, 'tenantId'),
          ownerid: sanitizePathSegment(record.ownerId, 'ownerId'),
          uploadid: sanitizePathSegment(record.uploadId, 'uploadId'),
          expiresat: String(expiresAt),
        },
      });
    },

    async take(tenantId: string, uploadId: string): Promise<StagedGisUploadRecord | null> {
      let blobPath: string;
      try {
        blobPath = buildStagedGisBlobPath(tenantId, uploadId);
      } catch {
        return null;
      }

      const containerClient = await getContainerClient();
      const blockBlobClient = containerClient.getBlockBlobClient(blobPath);

      const exists = await blockBlobClient.exists();
      if (!exists) return null;

      let parsed: StagedGisUploadRecord;
      try {
        const buffer = await blockBlobClient.downloadToBuffer();
        parsed = JSON.parse(buffer.toString('utf8')) as StagedGisUploadRecord;
      } catch {
        await blockBlobClient.deleteIfExists().catch(() => {});
        return null;
      }

      // Always verify tenant and uploadId ownership before consuming or deleting.
      if (!parsed || parsed.tenantId !== tenantId || parsed.uploadId !== uploadId) {
        return null;
      }

      const expiresAt =
        typeof parsed.expiresAt === 'number' && Number.isFinite(parsed.expiresAt)
          ? parsed.expiresAt
          : parsed.createdAt + ttlMs;

      // Consume (delete) blob on both expiry and successful commit.
      await blockBlobClient.deleteIfExists().catch(() => {});

      if (now() > expiresAt) {
        return null;
      }

      return parsed;
    },

    async delete(tenantId: string, uploadId: string): Promise<void> {
      let blobPath: string;
      try {
        blobPath = buildStagedGisBlobPath(tenantId, uploadId);
      } catch {
        return;
      }
      const containerClient = await getContainerClient();
      const blockBlobClient = containerClient.getBlockBlobClient(blobPath);
      await blockBlobClient.deleteIfExists();
    },
  };
}

interface BoundedStagedEntry {
  record: StagedGisUploadRecord;
  byteLength: number;
  expiresAt: number;
}

export function createBoundedMemoryStagedGisUploadStore(options: {
  maxEntries?: number;
  maxTotalBytes?: number;
  ttlMs?: number;
  sweepIntervalMs?: number;
  now?: () => number;
} = {}): StagedGisUploadStore & { size: () => number; bytes: () => number; sweepExpired: () => number } {
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_STAGED_FALLBACK_MAX_ENTRIES);
  const maxTotalBytes = Math.max(1024, options.maxTotalBytes ?? DEFAULT_STAGED_FALLBACK_MAX_BYTES);
  const ttlMs = options.ttlMs ?? DEFAULT_STAGED_UPLOAD_TTL_MS;
  const sweepIntervalMs = options.sweepIntervalMs ?? DEFAULT_STAGED_SWEEP_INTERVAL_MS;
  const now = options.now ?? (() => Date.now());

  const entries = new Map<string, BoundedStagedEntry>();
  let totalBytes = 0;

  const keyFor = (tenantId: string, uploadId: string): string => `${tenantId}:${uploadId}`;

  const removeKey = (key: string): boolean => {
    const existing = entries.get(key);
    if (!existing) return false;
    entries.delete(key);
    totalBytes = Math.max(0, totalBytes - existing.byteLength);
    return true;
  };

  const sweepExpired = (): number => {
    const currentNow = now();
    let evicted = 0;
    for (const [key, entry] of entries.entries()) {
      if (currentNow > entry.expiresAt) {
        removeKey(key);
        evicted += 1;
      }
    }
    return evicted;
  };

  const sweepTimer = setInterval(() => {
    sweepExpired();
  }, sweepIntervalMs);
  if (typeof sweepTimer.unref === 'function') {
    sweepTimer.unref();
  }

  return {
    mode: 'memory-fallback',

    size: () => entries.size,
    bytes: () => totalBytes,
    sweepExpired,

    async put(record: StagedGisUploadRecord): Promise<void> {
      sweepExpired();

      const key = keyFor(record.tenantId, record.uploadId);
      removeKey(key);

      const byteLength = Buffer.byteLength(JSON.stringify(record), 'utf8');
      if (byteLength > maxTotalBytes) {
        throw new Error(
          `Staged GIS upload (${byteLength} bytes) exceeds local fallback memory cap (${maxTotalBytes} bytes). Configure AZURE_STORAGE_CONNECTION_STRING for external staging.`,
        );
      }

      while (entries.size >= maxEntries || totalBytes + byteLength > maxTotalBytes) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) break;
        removeKey(oldestKey);
      }

      const expiresAt = record.expiresAt ?? record.createdAt + ttlMs;
      entries.set(key, {
        record: { ...record, expiresAt },
        byteLength,
        expiresAt,
      });
      totalBytes += byteLength;
    },

    async take(tenantId: string, uploadId: string): Promise<StagedGisUploadRecord | null> {
      const key = keyFor(tenantId, uploadId);
      const entry = entries.get(key);
      if (!entry) return null;

      removeKey(key);

      if (entry.record.tenantId !== tenantId || entry.record.uploadId !== uploadId) {
        return null;
      }
      if (now() > entry.expiresAt) {
        return null;
      }
      return entry.record;
    },

    async delete(tenantId: string, uploadId: string): Promise<void> {
      removeKey(keyFor(tenantId, uploadId));
    },

    stop(): void {
      clearInterval(sweepTimer);
    },
  };
}

interface StoredTileSnapshotPayload {
  createdAt: number;
  expiresAt: number;
  geojson: GeoJSON.FeatureCollection;
}

export function createAzureTileSnapshotBlobStore(config: {
  connectionString: string;
  container: string;
  ttlMs?: number;
  now?: () => number;
  loadSdk?: () => Promise<AzureBlobStorageSdkLike>;
}): TileSnapshotBlobStore {
  const ttlMs = config.ttlMs ?? DEFAULT_TILE_SNAPSHOT_TTL_MS;
  const now = config.now ?? (() => Date.now());
  const getContainerClient = createCachedContainerClientGetter(config);

  return {
    mode: 'azure-blob',

    async getSnapshot(cacheKey: string): Promise<GeoJSON.FeatureCollection | null> {
      let blobPath: string;
      try {
        blobPath = buildTileSnapshotBlobPath(cacheKey);
      } catch {
        return null;
      }

      const containerClient = await getContainerClient();
      const blockBlobClient = containerClient.getBlockBlobClient(blobPath);

      const exists = await blockBlobClient.exists();
      if (!exists) return null;

      let parsed: StoredTileSnapshotPayload;
      try {
        const buffer = await blockBlobClient.downloadToBuffer();
        parsed = JSON.parse(buffer.toString('utf8')) as StoredTileSnapshotPayload;
      } catch {
        await blockBlobClient.deleteIfExists().catch(() => {});
        return null;
      }

      if (
        !parsed ||
        typeof parsed.expiresAt !== 'number' ||
        now() > parsed.expiresAt ||
        parsed.geojson?.type !== 'FeatureCollection' ||
        !Array.isArray(parsed.geojson.features)
      ) {
        await blockBlobClient.deleteIfExists().catch(() => {});
        return null;
      }

      return parsed.geojson;
    },

    async putSnapshot(cacheKey: string, snapshot: GeoJSON.FeatureCollection): Promise<void> {
      const blobPath = buildTileSnapshotBlobPath(cacheKey);
      const containerClient = await getContainerClient();
      const blockBlobClient = containerClient.getBlockBlobClient(blobPath);
      const currentNow = now();
      const expiresAt = currentNow + ttlMs;
      const payload: StoredTileSnapshotPayload = {
        createdAt: currentNow,
        expiresAt,
        geojson: snapshot,
      };
      const buffer = Buffer.from(JSON.stringify(payload), 'utf8');

      await blockBlobClient.uploadData(buffer, {
        blobHTTPHeaders: {
          blobContentType: 'application/json',
          blobCacheControl: 'private, no-store',
        },
        metadata: {
          cachekey: sanitizePathSegment(cacheKey, 'cacheKey'),
          expiresat: String(expiresAt),
        },
      });
    },
  };
}
