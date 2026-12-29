/**
 * ============================================================
 * FILE: src/server/services/gisStagingStore.ts
 * PURPOSE:
 *   Durable object-storage and Firestore staging store for multi-step
 *   GIS uploads (/api/import/gis/preview -> /api/import/gis/enrich).
 *   Replaces process-local staging Maps so uploads up to 25 MB survive
 *   instance restarts and horizontal scaling with strict tenant isolation
 *   and automated TTL cleanup.
 *
 * RESPONSIBILITIES:
 *   - Build tenant-isolated object storage paths under
 *     `gis-staging/{tenantId}/{uploadId}.json.gz` with path-traversal guards.
 *   - Persist compressed normalized GIS upload payloads to Azure Blob Storage
 *     (via @azure/storage-blob when AZURE_STORAGE_CONNECTION_STRING is set)
 *     or a local durable disk store in development.
 *   - Track staging metadata and Firestore TTL (`expireAt`) timestamps in
 *     the server-only `gis_staged_uploads` collection.
 *   - Enforce tenant isolation and expiry on consume, and delete staged
 *     artifacts immediately after consumption.
 *   - Sweep expired staged blobs and Firestore metadata records on a TTL
 *     cleanup cadence.
 *
 * ARCHITECTURE ROLE:
 *   Server-side staging persistence layer consumed by
 *   `src/server/routes/importRoutes.ts`.
 *
 * KEY ELEMENTS:
 *   - GisStagingBlobStore (interface for Azure Blob, disk, or test double)
 *   - AzureGisStagingBlobStore (@azure/storage-blob implementation)
 *   - LocalDiskGisStagingBlobStore (dev fallback surviving router restarts)
 *   - GisStagingStore (coordinates object storage + Firestore metadata + TTL)
 *   - buildStagedGisBlobPath(tenantId, uploadId)
 *
 * DEPENDENCIES:
 *   - node:fs/promises, node:os, node:path, node:zlib
 *   - @azure/storage-blob (loaded dynamically)
 *   - firebase-admin/firestore (Timestamp)
 *   - ./gisUploadService.ts (GisCrsInfo, GisInvalidFeature, NormalizedGisFeature, SupportedGisFormat)
 *
 * DATA FLOW:
 *   Input: Normalized GIS preview payload + verified tenantId/ownerId
 *   Output: Gzipped JSON blob in object storage + Firestore metadata doc with TTL
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to unify GIS staging onto durable object storage
 *     and Firestore metadata with automated TTL cleanup.
 *
 * AI AGENT NOTES:
 *   - Never log or expose AZURE_STORAGE_CONNECTION_STRING.
 *   - Never accept caller-supplied tenantId or blobPath; always derive from
 *     verified req.auth.identity.
 * ============================================================
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import type {
  GisCrsInfo,
  GisInvalidFeature,
  NormalizedGisFeature,
  SupportedGisFormat,
} from './gisUploadService.ts';

export const GIS_STAGING_COLLECTION = 'gis_staged_uploads';
export const GIS_STAGING_BLOB_PREFIX = 'gis-staging/';
export const DEFAULT_STAGED_UPLOAD_TTL_MS = 15 * 60 * 1000; // 15 minutes

export interface StagedGisUploadMetadata {
  uploadId: string;
  ownerId: string;
  tenantId: string;
  fileName: string;
  format: SupportedGisFormat;
  crs: GisCrsInfo;
  totalFeatureCount: number;
  validFeatureCount: number;
  blobPath: string;
  status: 'staged' | 'consumed';
  createdAt: number;
  expiresAt: number;
}

export interface StagedGisUploadPayload extends StagedGisUploadMetadata {
  features: NormalizedGisFeature[];
  invalidFeatures: GisInvalidFeature[];
}

export interface StageGisUploadInput {
  uploadId: string;
  ownerId: string;
  tenantId: string;
  fileName: string;
  format: SupportedGisFormat;
  crs: GisCrsInfo;
  totalFeatureCount: number;
  validFeatureCount: number;
  features: NormalizedGisFeature[];
  invalidFeatures: GisInvalidFeature[];
  createdAt?: number;
}

export interface GisStagingBlobStore {
  putStagedPayload(blobPath: string, payload: Buffer, metadata?: Record<string, string>): Promise<void>;
  getStagedPayload(blobPath: string): Promise<Buffer | null>;
  deleteStagedPayload(blobPath: string): Promise<void>;
  deleteExpiredBlobs?(prefix: string, nowMs: number): Promise<number>;
}

export interface AzureGisStagingConfig {
  connectionString: string;
  container: string;
}

function sanitizeStorageSegment(raw: string, label: string): string {
  const trimmed = String(raw ?? '').trim();
  if (
    !trimmed ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0')
  ) {
    throw new Error(`Invalid ${label} for staged GIS storage path.`);
  }
  const safe = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!safe) {
    throw new Error(`Invalid ${label} for staged GIS storage path.`);
  }
  return safe;
}

/**
 * Build a strictly tenant-isolated object storage path for a staged GIS upload.
 */
export function buildStagedGisBlobPath(tenantId: string, uploadId: string): string {
  const safeTenant = sanitizeStorageSegment(tenantId, 'tenantId');
  const safeUpload = sanitizeStorageSegment(uploadId, 'uploadId');
  return `${GIS_STAGING_BLOB_PREFIX}${safeTenant}/${safeUpload}.json.gz`;
}

export function isBlobPathOwnedByTenant(blobPath: string, tenantId: string): boolean {
  try {
    const safeTenant = sanitizeStorageSegment(tenantId, 'tenantId');
    const normalized = blobPath.replace(/\\/g, '/');
    if (normalized.includes('..') || normalized.startsWith('/')) return false;
    return normalized.startsWith(`${GIS_STAGING_BLOB_PREFIX}${safeTenant}/`);
  } catch {
    return false;
  }
}

export class AzureGisStagingBlobStore implements GisStagingBlobStore {
  constructor(private readonly config: AzureGisStagingConfig) {}

  private async getContainerClient() {
    const sdk = await import('@azure/storage-blob');
    const service = sdk.BlobServiceClient.fromConnectionString(this.config.connectionString);
    return service.getContainerClient(this.config.container);
  }

  async putStagedPayload(
    blobPath: string,
    payload: Buffer,
    metadata?: Record<string, string>,
  ): Promise<void> {
    const containerClient = await this.getContainerClient();
    const blockBlobClient = containerClient.getBlockBlobClient(blobPath);
    await blockBlobClient.uploadData(payload, {
      blobHTTPHeaders: {
        blobContentType: 'application/json',
        blobContentEncoding: 'gzip',
        blobCacheControl: 'private, no-store',
      },
      ...(metadata ? { metadata } : {}),
    });
  }

  async getStagedPayload(blobPath: string): Promise<Buffer | null> {
    const containerClient = await this.getContainerClient();
    const blockBlobClient = containerClient.getBlockBlobClient(blobPath);
    const exists = await blockBlobClient.exists();
    if (!exists) return null;
    return blockBlobClient.downloadToBuffer();
  }

  async deleteStagedPayload(blobPath: string): Promise<void> {
    const containerClient = await this.getContainerClient();
    const blockBlobClient = containerClient.getBlockBlobClient(blobPath);
    await blockBlobClient.deleteIfExists();
  }

  async deleteExpiredBlobs(prefix: string, nowMs: number): Promise<number> {
    const containerClient = await this.getContainerClient();
    let deleted = 0;
    for await (const blob of containerClient.listBlobsFlat({ prefix, includeMetadata: true })) {
      const metaExpiry = Number(blob.metadata?.expiresat);
      const createdMs = blob.properties.createdOn?.getTime();
      const expiresAt = Number.isFinite(metaExpiry)
        ? metaExpiry
        : createdMs !== undefined
          ? createdMs + DEFAULT_STAGED_UPLOAD_TTL_MS
          : null;
      if (expiresAt !== null && expiresAt <= nowMs) {
        await containerClient.getBlockBlobClient(blob.name).deleteIfExists();
        deleted += 1;
      }
    }
    return deleted;
  }
}

export class LocalDiskGisStagingBlobStore implements GisStagingBlobStore {
  private readonly baseDir: string;

  constructor(baseDir?: string) {
    this.baseDir = path.resolve(baseDir ?? path.join(os.tmpdir(), 'capewise-gis-staging'));
  }

  private resolveSafePath(blobPath: string): string {
    const normalized = blobPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
      throw new Error('Invalid staged blob path.');
    }
    const fullPath = path.resolve(this.baseDir, normalized);
    if (!fullPath.startsWith(`${this.baseDir}${path.sep}`) && fullPath !== this.baseDir) {
      throw new Error('Staged blob path escapes staging directory.');
    }
    return fullPath;
  }

  async putStagedPayload(
    blobPath: string,
    payload: Buffer,
    metadata?: Record<string, string>,
  ): Promise<void> {
    const fullPath = this.resolveSafePath(blobPath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, payload);
    if (metadata) {
      await fs.writeFile(`${fullPath}.meta.json`, JSON.stringify(metadata), 'utf8');
    }
  }

  async getStagedPayload(blobPath: string): Promise<Buffer | null> {
    const fullPath = this.resolveSafePath(blobPath);
    try {
      return await fs.readFile(fullPath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
      throw err;
    }
  }

  async deleteStagedPayload(blobPath: string): Promise<void> {
    const fullPath = this.resolveSafePath(blobPath);
    await fs.rm(fullPath, { force: true });
    await fs.rm(`${fullPath}.meta.json`, { force: true });
  }

  async deleteExpiredBlobs(prefix: string, nowMs: number): Promise<number> {
    const rootDir = this.resolveSafePath(prefix);
    let deleted = 0;

    const walk = async (dir: string): Promise<void> => {
      let entries: import('node:fs').Dirent[];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return;
        throw err;
      }

      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
          continue;
        }
        if (!entry.name.endsWith('.json.gz')) continue;

        let expiresAt: number | null = null;
        try {
          const metaRaw = await fs.readFile(`${full}.meta.json`, 'utf8');
          const meta = JSON.parse(metaRaw) as { expiresat?: string };
          const parsed = Number(meta.expiresat);
          if (Number.isFinite(parsed)) expiresAt = parsed;
        } catch {
          const stat = await fs.stat(full).catch(() => null);
          if (stat) expiresAt = stat.mtimeMs + DEFAULT_STAGED_UPLOAD_TTL_MS;
        }

        if (expiresAt !== null && expiresAt <= nowMs) {
          await fs.rm(full, { force: true });
          await fs.rm(`${full}.meta.json`, { force: true });
          deleted += 1;
        }
      }
    };

    await walk(rootDir);
    return deleted;
  }
}

export function createDefaultGisStagingBlobStore(): GisStagingBlobStore {
  const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING?.trim() || '';
  if (connectionString) {
    const container = process.env.AZURE_STORAGE_CONTAINER?.trim() || 'app-uploads';
    return new AzureGisStagingBlobStore({ connectionString, container });
  }
  return new LocalDiskGisStagingBlobStore();
}

export interface GisStagingStoreOptions {
  blobStore: GisStagingBlobStore;
  getDb: () => Firestore | null;
  hasPersistence: () => boolean;
  ttlMs?: number;
}

export class GisStagingStore {
  private readonly blobStore: GisStagingBlobStore;
  private readonly getDb: () => Firestore | null;
  private readonly hasPersistence: () => boolean;
  private readonly ttlMs: number;

  constructor(options: GisStagingStoreOptions) {
    this.blobStore = options.blobStore;
    this.getDb = options.getDb;
    this.hasPersistence = options.hasPersistence;
    this.ttlMs = options.ttlMs ?? DEFAULT_STAGED_UPLOAD_TTL_MS;
  }

  async stageUpload(input: StageGisUploadInput): Promise<StagedGisUploadMetadata> {
    const createdAt = input.createdAt ?? Date.now();
    const expiresAt = createdAt + this.ttlMs;
    const blobPath = buildStagedGisBlobPath(input.tenantId, input.uploadId);

    const metadata: StagedGisUploadMetadata = {
      uploadId: input.uploadId,
      ownerId: input.ownerId,
      tenantId: input.tenantId,
      fileName: input.fileName,
      format: input.format,
      crs: input.crs,
      totalFeatureCount: input.totalFeatureCount,
      validFeatureCount: input.validFeatureCount,
      blobPath,
      status: 'staged',
      createdAt,
      expiresAt,
    };

    const fullPayload: StagedGisUploadPayload = {
      ...metadata,
      features: input.features,
      invalidFeatures: input.invalidFeatures,
    };

    const compressed = gzipSync(Buffer.from(JSON.stringify(fullPayload), 'utf8'));
    await this.blobStore.putStagedPayload(blobPath, compressed, {
      tenantid: sanitizeStorageSegment(input.tenantId, 'tenantId'),
      uploadid: sanitizeStorageSegment(input.uploadId, 'uploadId'),
      expiresat: String(expiresAt),
    });

    const db = this.getDb();
    if (this.hasPersistence() && db) {
      try {
        const docRef = db.collection(GIS_STAGING_COLLECTION).doc(input.uploadId);
        if (typeof docRef.set === 'function') {
          await docRef.set({
            ...metadata,
            expireAt: Timestamp.fromMillis(expiresAt),
          });
        }
      } catch (err: unknown) {
        // Roll back staged blob if metadata write fails to avoid orphaned objects.
        await this.blobStore.deleteStagedPayload(blobPath).catch(() => undefined);
        throw err;
      }
    }

    return metadata;
  }

  async consumeStagedUpload(
    uploadId: string,
    callerTenantId: string,
    nowMs = Date.now(),
  ): Promise<StagedGisUploadPayload | null> {
    const db = this.getDb();
    const canQueryMetadata =
      this.hasPersistence() &&
      db !== null &&
      typeof db.collection(GIS_STAGING_COLLECTION).doc(uploadId).get === 'function';

    let targetBlobPath: string | null = null;
    let docRefToCleanup: ReturnType<ReturnType<Firestore['collection']>['doc']> | null = null;

    if (canQueryMetadata && db) {
      const docRef = db.collection(GIS_STAGING_COLLECTION).doc(uploadId);
      const snap = await docRef.get();
      if (!snap.exists) {
        return null;
      }
      const data = (snap.data() ?? {}) as Partial<StagedGisUploadMetadata>;
      if (typeof data.tenantId !== 'string' || data.tenantId !== callerTenantId) {
        return null;
      }
      if (data.status !== 'staged') {
        return null;
      }
      if (typeof data.blobPath !== 'string' || !isBlobPathOwnedByTenant(data.blobPath, callerTenantId)) {
        return null;
      }
      if (typeof data.expiresAt === 'number' && data.expiresAt <= nowMs) {
        await this.blobStore.deleteStagedPayload(data.blobPath).catch(() => undefined);
        if (typeof docRef.delete === 'function') {
          await docRef.delete().catch(() => undefined);
        }
        return null;
      }
      targetBlobPath = data.blobPath;
      docRefToCleanup = docRef;
    } else {
      targetBlobPath = buildStagedGisBlobPath(callerTenantId, uploadId);
    }

    const compressed = await this.blobStore.getStagedPayload(targetBlobPath);
    if (!compressed) {
      if (docRefToCleanup && typeof docRefToCleanup.delete === 'function') {
        await docRefToCleanup.delete().catch(() => undefined);
      }
      return null;
    }

    let parsed: StagedGisUploadPayload;
    try {
      const jsonText = gunzipSync(compressed).toString('utf8');
      parsed = JSON.parse(jsonText) as StagedGisUploadPayload;
    } catch {
      await this.blobStore.deleteStagedPayload(targetBlobPath).catch(() => undefined);
      if (docRefToCleanup && typeof docRefToCleanup.delete === 'function') {
        await docRefToCleanup.delete().catch(() => undefined);
      }
      return null;
    }

    // Consume and clean up object storage + Firestore metadata immediately.
    await this.blobStore.deleteStagedPayload(targetBlobPath).catch(() => undefined);
    if (docRefToCleanup) {
      if (typeof docRefToCleanup.delete === 'function') {
        await docRefToCleanup.delete().catch(() => undefined);
      } else if (typeof docRefToCleanup.set === 'function') {
        await docRefToCleanup
          .set({ status: 'consumed', consumedAt: nowMs }, { merge: true })
          .catch(() => undefined);
      }
    }

    if (parsed.tenantId !== callerTenantId) {
      return null;
    }
    if (typeof parsed.expiresAt === 'number' && parsed.expiresAt <= nowMs) {
      return null;
    }

    return parsed;
  }

  async cleanupExpiredStagedUploads(
    nowMs = Date.now(),
  ): Promise<{ deletedBlobs: number; deletedMetadataDocs: number }> {
    let deletedBlobs = 0;
    let deletedMetadataDocs = 0;

    const db = this.getDb();
    if (this.hasPersistence() && db) {
      const colRef = db.collection(GIS_STAGING_COLLECTION);
      if (typeof colRef.where === 'function') {
        try {
          const snap = await colRef.where('expiresAt', '<=', nowMs).limit(100).get();
          for (const docSnap of snap.docs) {
            const data = (docSnap.data() ?? {}) as Partial<StagedGisUploadMetadata>;
            if (typeof data.blobPath === 'string' && data.blobPath.startsWith(GIS_STAGING_BLOB_PREFIX)) {
              await this.blobStore.deleteStagedPayload(data.blobPath).catch(() => undefined);
              deletedBlobs += 1;
            }
            const docRef = colRef.doc(docSnap.id);
            if (typeof docRef.delete === 'function') {
              await docRef.delete().catch(() => undefined);
              deletedMetadataDocs += 1;
            }
          }
        } catch (err: unknown) {
          console.warn(
            '[GIS_STAGING_TTL] Firestore expiry sweep skipped:',
            err instanceof Error ? err.message : 'unknown',
          );
        }
      }
    }

    if (typeof this.blobStore.deleteExpiredBlobs === 'function') {
      try {
        deletedBlobs += await this.blobStore.deleteExpiredBlobs(GIS_STAGING_BLOB_PREFIX, nowMs);
      } catch (err: unknown) {
        console.warn(
          '[GIS_STAGING_TTL] Blob storage expiry sweep skipped:',
          err instanceof Error ? err.message : 'unknown',
        );
      }
    }

    return { deletedBlobs, deletedMetadataDocs };
  }
}
