/**
 * ============================================================
 * FILE: src/server/routes/surveyRoutes.ts
 * PURPOSE:
 *   Express API routes for QField offline survey package ingestion,
 *   integrity verification, POPIA EXIF sanitization, inspection history,
 *   and QA review approval with immutable evidence ledger minting.
 *
 * RESPONSIBILITIES:
 *   - POST /api/survey/import-package: Authenticated package ingestion
 *     with async SHA-256 validation, bounded-concurrency photo processing,
 *     SQLite schema extraction, magic-byte + EXIF-stripping photo sanitization,
 *     tenant-scoped Azure Blob Storage upload, and ACID insertion
 *   - GET /api/survey/inspections/:parcelId: Parcel inspection history
 *   - POST /api/survey/inspections/:id/qa-review: QA approval state machine
 *   - DELETE /api/survey/inspections/:id: Admin-gated POPIA erasure of database rows
 *     first, followed by Azure blobs, legacy local photo files, and immutable AuditLogService event recording
 *   - cleanupExpiredSurveyPhotos(): POPIA retention cleanup for expired survey photos
 *     (deletes storage objects before database rows and reports storage errors to Sentry)
 *
 * ARCHITECTURE ROLE:
 *   Backend boundary for QField offline surveying (Option A / Phase 3).
 *   Enforces three-role RBAC, POPIA compliance, and EPSG:4326 invariants.
 *
 * KEY ELEMENTS:
 *   - createSurveyRouter(requireAuthMiddleware, requireRoleMiddleware, options)
 *   - cleanupExpiredSurveyPhotos(options)
 *   - Package integrity verification (SHA-256)
 *   - Magic-byte validation + EXIF/GPS-stripping JPEG re-encoding (surveyPhotoSanitizer)
 *   - Tenant-scoped Azure Blob Storage upload, rollback, and deletion (surveyPhotoBlobStore)
 *   - Coordinate bounds verification (Western Cape / EPSG:4326)
 *   - Additive evidence minting upon QA approval
 *
 * DEPENDENCIES:
 *   - express, express-rate-limit, adm-zip, crypto, child_process (async execFile), fs.promises, path, util
 *   - ../../db/surveyOperations (persistSurveyImportPackage, listExpiredInspectionPhotos, deleteInspectionPhotosByIds, deleteFieldInspection, etc.)
 *   - ../http/sendSafeError (sendSafeError)
 *   - ../sentry (captureServerException)
 *   - ../survey/surveyPhotoSanitizer (sanitizeSurveyPhoto, SurveyPhotoValidationError)
 *   - ../survey/surveyPhotoBlobStore (SurveyPhotoBlobStore, AzureSurveyPhotoBlobStore, InMemorySurveyPhotoBlobStore)
 *   - ../../services/audit/AuditLogService (AuditLogService, InMemoryAuditLogStore)
 *   - ../authGuard (AuthedRequest)
 *
 * AI AGENT NOTES:
 *   - Invariant: Reject Null Island coordinates ([0,0]).
 *   - Invariant: Preserve tenant isolation via tenantId scoping.
 *   - Invariant: Base cadastral data is NEVER modified by QA approval.
 * ============================================================
 */

import { Router, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import AdmZip from 'adm-zip';
import {
  createFieldImportBatch,
  deleteFieldInspection,
  deleteInspectionPhotosByIds,
  getFieldInspectionById,
  getFieldInspectionsByParcel,
  getInspectionPhotosByInspectionId,
  getOwnedInspectionIds,
  insertFieldInspections,
  insertInspectionPhotos,
  listExpiredInspectionPhotos,
  persistSurveyImportPackage,
  updateFieldInspectionQa,
  FieldInspectionInput,
  InspectionPhotoInput,
} from '../../db/surveyOperations.ts';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { captureServerException } from '../sentry.ts';
import {
  createRequireAuthorizedTenant,
  getAuthorizedTenantId,
} from '../middleware/requireAuthorizedTenant.ts';
import {
  DEFAULT_MAX_PHOTO_UNCOMPRESSED_BYTES,
  sanitizeSurveyPhoto,
  SurveyPhotoValidationError,
} from '../survey/surveyPhotoSanitizer.ts';
import {
  AzureSurveyPhotoBlobStore,
  InMemorySurveyPhotoBlobStore,
  type SurveyPhotoBlobStore,
} from '../survey/surveyPhotoBlobStore.ts';
import {
  AuditLogService,
  InMemoryAuditLogStore,
} from '../../services/audit/AuditLogService.ts';

const execFileAsync = promisify(execFile);
const EXTRACTOR_TIMEOUT_MS = 30_000;
const EXTRACTOR_MAX_BUFFER_BYTES = 10 * 1024 * 1024;
const MAX_PHOTO_UNCOMPRESSED_BYTES = DEFAULT_MAX_PHOTO_UNCOMPRESSED_BYTES;
const DEFAULT_SURVEY_PHOTO_RETENTION_DAYS = 90;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const PHOTO_PROCESSING_CONCURRENCY = 4;

const ROOT_DIR = process.cwd();
const UPLOADS_ROOT = path.resolve(ROOT_DIR, 'uploads', 'survey');
const EXTRACTOR_SCRIPT = path.join(ROOT_DIR, 'scripts', 'field', 'extract_survey_gpkg.py');

const surveyImportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many survey import requests, please try again later.' },
});

const surveyApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many survey requests, please try again later.' },
});

function readZipEntryAsync(entry: AdmZip.IZipEntry): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      entry.getDataAsync((data, err) => {
        if (err) {
          const errorObj: unknown = err;
          reject(errorObj instanceof Error ? errorObj : new Error(String(err)));
          return;
        }
        if (!Buffer.isBuffer(data) || data.length === 0) {
          reject(new Error(`Failed to decompress ZIP entry: ${entry.entryName}`));
          return;
        }
        resolve(data);
      });
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function sha256HexAsync(data: Buffer): Promise<string> {
  const digest = await crypto.webcrypto.subtle.digest('SHA-256', data);
  return Buffer.from(digest).toString('hex');
}

const SURVEY_TENANT_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const SURVEY_BLOB_PREFIX = '/uploads/survey/';

/**
 * Resolve a persisted survey photo blobPath to an absolute local filesystem path
 * strictly contained within uploadsRoot/tenantId. Returns null if the path is
 * invalid, outside the tenant directory, or escapes UPLOADS_ROOT.
 */
function resolveContainedSurveyPhotoPath(
  blobPath: string,
  tenantId: string,
  uploadsRoot: string = UPLOADS_ROOT
): string | null {
  if (!blobPath || !tenantId || !SURVEY_TENANT_ID_PATTERN.test(tenantId)) {
    return null;
  }

  const normalizedUploadsRoot = path.resolve(uploadsRoot);
  const tenantPhotoDir = path.resolve(normalizedUploadsRoot, tenantId);
  if (!tenantPhotoDir.startsWith(`${normalizedUploadsRoot}${path.sep}`)) {
    return null;
  }

  if (!blobPath.startsWith(SURVEY_BLOB_PREFIX)) {
    return null;
  }

  const relativeUnderSurvey = blobPath.slice(SURVEY_BLOB_PREFIX.length);
  if (!relativeUnderSurvey || relativeUnderSurvey.includes('\0')) {
    return null;
  }

  const resolvedPhotoPath = path.resolve(normalizedUploadsRoot, relativeUnderSurvey);
  if (
    !resolvedPhotoPath.startsWith(`${normalizedUploadsRoot}${path.sep}`) ||
    !resolvedPhotoPath.startsWith(`${tenantPhotoDir}${path.sep}`)
  ) {
    return null;
  }

  return resolvedPhotoPath;
}

export interface SurveyPhotoRetentionOptions {
  retentionDays?: number;
  tenantId?: string;
  now?: Date;
  uploadsRoot?: string;
  photoBlobStore?: SurveyPhotoBlobStore | null;
  isProduction?: boolean;
  captureException?: (err: unknown) => unknown;
}

export interface SurveyPhotoRetentionResult {
  cutoffDate: Date;
  deletedDbRecords: number;
  removedBlobs: string[];
  removedFiles: string[];
  skippedPaths: string[];
}

function resolveConfiguredRetentionDays(overrideDays?: number): number {
  if (typeof overrideDays === 'number' && Number.isFinite(overrideDays) && overrideDays > 0) {
    return overrideDays;
  }
  const envRaw = process.env.SURVEY_PHOTO_RETENTION_DAYS;
  if (envRaw) {
    const parsed = Number.parseInt(envRaw, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return DEFAULT_SURVEY_PHOTO_RETENTION_DAYS;
}

/**
 * POPIA Section 14 retention cleanup helper: removes expired inspection_photos
 * records and unlinks local photo files under uploads/survey/${tenantId} older
 * than the configured retention window, enforcing UPLOADS_ROOT containment.
 */
export async function cleanupExpiredSurveyPhotos(
  options: SurveyPhotoRetentionOptions = {}
): Promise<SurveyPhotoRetentionResult> {
  const retentionDays = resolveConfiguredRetentionDays(options.retentionDays);
  const now = options.now ?? new Date();
  const cutoffDate = new Date(now.getTime() - retentionDays * MS_PER_DAY);
  const uploadsRoot = path.resolve(options.uploadsRoot ?? UPLOADS_ROOT);

  if (options.tenantId && !SURVEY_TENANT_ID_PATTERN.test(options.tenantId)) {
    throw new Error('Invalid tenantId format for retention cleanup.');
  }

  const removedBlobs: string[] = [];
  const removedFilesSet = new Set<string>();
  const skippedPaths: string[] = [];
  const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';
  const photoBlobStore: SurveyPhotoBlobStore | null =
    options.photoBlobStore !== undefined
      ? options.photoBlobStore
      : resolveDefaultPhotoBlobStore(isProduction);
  const reportException = options.captureException ?? captureServerException;

  // 1. List expired DB photo records, delete backing Azure blobs or legacy local files first,
  //    and only remove DB rows whose storage objects were successfully purged.
  const expiredDbRecords = await listExpiredInspectionPhotos(cutoffDate, options.tenantId);
  const purgedPhotoIds: string[] = [];

  for (const record of expiredDbRecords) {
    const azureTenantPrefix = `tenants/${record.tenantId}/survey/`;
    if (record.blobPath.startsWith(azureTenantPrefix)) {
      if (!photoBlobStore) {
        // Keep DB row intact when storage is unavailable so a later run can purge the blob.
        skippedPaths.push(record.blobPath);
        continue;
      }
      try {
        await photoBlobStore.deletePhoto(record.tenantId, record.blobPath);
        removedBlobs.push(record.blobPath);
        purgedPhotoIds.push(record.id);
      } catch (err: unknown) {
        console.error('[SURVEY-RETENTION] Failed to delete expired survey photo blob:', record.blobPath, err);
        try {
          reportException(err);
        } catch {
          // Telemetry must never break retention cleanup.
        }
        skippedPaths.push(record.blobPath);
      }
      continue;
    }

    const resolvedPath = resolveContainedSurveyPhotoPath(
      record.blobPath,
      record.tenantId,
      uploadsRoot
    );
    if (!resolvedPath) {
      skippedPaths.push(record.blobPath);
      continue;
    }
    try {
      const stat = await fs.promises.lstat(resolvedPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        skippedPaths.push(record.blobPath);
        continue;
      }
      await fs.promises.rm(resolvedPath, { force: true });
      removedFilesSet.add(resolvedPath);
      purgedPhotoIds.push(record.id);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        purgedPhotoIds.push(record.id);
      } else {
        console.error('[SURVEY-RETENTION] Failed to delete expired local survey photo:', resolvedPath, err);
        try {
          reportException(err);
        } catch {
          // Telemetry must never break retention cleanup.
        }
        skippedPaths.push(record.blobPath);
      }
    }
  }

  const deletedDbRecords =
    purgedPhotoIds.length > 0 ? await deleteInspectionPhotosByIds(purgedPhotoIds) : 0;

  // 2. Sweep local tenant directories under uploadsRoot for expired files on disk
  const tenantIdsToScan: string[] = [];
  if (options.tenantId) {
    tenantIdsToScan.push(options.tenantId);
  } else if (fs.existsSync(uploadsRoot)) {
    const rootEntries = await fs.promises.readdir(uploadsRoot, { withFileTypes: true });
    for (const entry of rootEntries) {
      if (entry.isDirectory() && !entry.isSymbolicLink() && SURVEY_TENANT_ID_PATTERN.test(entry.name)) {
        tenantIdsToScan.push(entry.name);
      }
    }
  }

  const cutoffMs = cutoffDate.getTime();
  for (const tenantId of tenantIdsToScan) {
    const tenantDir = path.resolve(uploadsRoot, tenantId);
    if (!tenantDir.startsWith(`${uploadsRoot}${path.sep}`)) {
      continue;
    }

    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(tenantDir, { withFileTypes: true });
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        continue;
      }
      throw err;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isFile()) {
        continue;
      }
      const candidatePath = path.resolve(tenantDir, entry.name);
      if (
        !candidatePath.startsWith(`${uploadsRoot}${path.sep}`) ||
        !candidatePath.startsWith(`${tenantDir}${path.sep}`)
      ) {
        skippedPaths.push(entry.name);
        continue;
      }
      if (removedFilesSet.has(candidatePath)) {
        continue;
      }

      try {
        const stat = await fs.promises.lstat(candidatePath);
        if (stat.isSymbolicLink() || !stat.isFile()) {
          continue;
        }
        if (stat.mtimeMs < cutoffMs) {
          await fs.promises.rm(candidatePath, { force: true });
          removedFilesSet.add(candidatePath);
        }
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'ENOENT') {
          skippedPaths.push(candidatePath);
        }
      }
    }
  }

  return {
    cutoffDate,
    deletedDbRecords,
    removedBlobs,
    removedFiles: [...removedFilesSet],
    skippedPaths,
  };
}

const requireSurveyTenant = createRequireAuthorizedTenant({
  extractRequestedTenant: (req) => {
    const headerTenant = req.headers['x-tenant-id'];
    if (typeof headerTenant === 'string' && headerTenant.length > 0) {
      return headerTenant;
    }
    return req.body?.tenantId;
  },
  validator: (value) => SURVEY_TENANT_ID_PATTERN.test(value),
  superAdminFallbackTenantId: 'tenant_capewise_demo',
  trimClaimTenant: false,
  trimRequestedTenant: false,
  validateRequestedBeforeCrossTenant: false,
  formatError: (failure) => {
    switch (failure.reason) {
      case 'unauthenticated':
        return { status: 401, body: { error: 'Authentication required' } };
      case 'missing_tenant':
        return { status: 403, body: { error: 'Requester has no tenant affiliation' } };
      case 'cross_tenant':
        return { status: 403, body: { error: 'Requester identity does not match requested tenant' } };
      case 'invalid_tenant':
        return { status: 400, body: { error: 'Invalid tenantId format' } };
    }
  },
});

export interface SurveyDbOperations {
  createFieldImportBatch: typeof createFieldImportBatch;
  getOwnedInspectionIds: typeof getOwnedInspectionIds;
  insertFieldInspections: typeof insertFieldInspections;
  insertInspectionPhotos: typeof insertInspectionPhotos;
  persistSurveyImportPackage: typeof persistSurveyImportPackage;
  getFieldInspectionsByParcel: typeof getFieldInspectionsByParcel;
  updateFieldInspectionQa: typeof updateFieldInspectionQa;
  getFieldInspectionById: typeof getFieldInspectionById;
  getInspectionPhotosByInspectionId: typeof getInspectionPhotosByInspectionId;
  deleteFieldInspection: typeof deleteFieldInspection;
}

export interface SurveyRouterOptions {
  extractorScript?: string;
  photoBlobStore?: SurveyPhotoBlobStore | null;
  auditLogService?: AuditLogService;
  getAuditLogService?: () => AuditLogService;
  isProduction?: boolean;
  dbOperations?: Partial<SurveyDbOperations>;
  captureException?: (err: unknown) => unknown;
}

function resolveDefaultPhotoBlobStore(isProduction: boolean): SurveyPhotoBlobStore | null {
  const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING || '';
  if (connectionString) {
    const container = process.env.AZURE_STORAGE_CONTAINER || 'app-uploads';
    const account = process.env.AZURE_STORAGE_ACCOUNT || undefined;
    return new AzureSurveyPhotoBlobStore({ connectionString, container, account });
  }
  if (isProduction) {
    // Fail closed in production when Azure Blob Storage is not configured.
    return null;
  }
  return new InMemorySurveyPhotoBlobStore();
}

export function createSurveyRouter(
  requireAuthMiddleware: any,
  requireRoleMiddleware: (roles: string[]) => any,
  options?: SurveyRouterOptions
): Router {
  const router = Router();
  const extractorScript = options?.extractorScript ?? EXTRACTOR_SCRIPT;
  const isProduction = options?.isProduction ?? process.env.NODE_ENV === 'production';
  const photoBlobStore: SurveyPhotoBlobStore | null =
    options?.photoBlobStore !== undefined
      ? options.photoBlobStore
      : resolveDefaultPhotoBlobStore(isProduction);

  const reportException = options?.captureException ?? captureServerException;

  const hasLegacyWriteOverride = Boolean(
    options?.dbOperations &&
      !options.dbOperations.persistSurveyImportPackage &&
      (options.dbOperations.createFieldImportBatch ||
        options.dbOperations.insertFieldInspections ||
        options.dbOperations.insertInspectionPhotos)
  );

  const dbOps: SurveyDbOperations = {
    createFieldImportBatch,
    getOwnedInspectionIds,
    insertFieldInspections,
    insertInspectionPhotos,
    persistSurveyImportPackage,
    getFieldInspectionsByParcel,
    updateFieldInspectionQa,
    getFieldInspectionById,
    getInspectionPhotosByInspectionId,
    deleteFieldInspection,
    ...options?.dbOperations,
  };

  if (hasLegacyWriteOverride) {
    dbOps.persistSurveyImportPackage = async ({ batch, inspections, photos }) => {
      await dbOps.createFieldImportBatch(batch);
      const insertedInspections =
        inspections.length > 0 ? await dbOps.insertFieldInspections(inspections) : 0;
      const insertedPhotos =
        photos.length > 0 ? await dbOps.insertInspectionPhotos(photos, batch.tenantId) : 0;
      return { batch, insertedInspections, insertedPhotos };
    };
  }

  let fallbackAuditService: AuditLogService | null = null;
  const resolveAuditLogService = (): AuditLogService => {
    if (options?.auditLogService) {
      return options.auditLogService;
    }
    if (options?.getAuditLogService) {
      return options.getAuditLogService();
    }
    if (!fallbackAuditService) {
      const salt = process.env.AUDIT_IP_SALT || (isProduction ? undefined : 'dev-survey-audit-salt');
      fallbackAuditService = new AuditLogService(new InMemoryAuditLogStore(), salt);
    }
    return fallbackAuditService;
  };

  /**
   * 1. POST /api/survey/import-package
   * Ingests a synchronized QField survey package (ZIP containing survey_data.gpkg,
   * manifest.json, and optional DCIM/ photo directory).
   */
  router.post(
    '/api/survey/import-package',
    surveyImportLimiter,
    requireAuthMiddleware,
    requireSurveyTenant,
    async (req: Request, res: Response) => {
      const tenantId = getAuthorizedTenantId(res);

    const authedReq = req as unknown as AuthedRequest;
    const uid = authedReq.auth?.decodedToken?.uid || 'anonymous_surveyor';

    let zipBuffer: Buffer | null = null;

    if (req.body?.packageBase64) {
      zipBuffer = Buffer.from(req.body.packageBase64, 'base64');
    } else if (Buffer.isBuffer(req.body)) {
      zipBuffer = req.body;
    }

    if (!zipBuffer || zipBuffer.length === 0) {
      return res.status(400).json({
        error: 'Missing package archive. Provide packageBase64 or upload valid ZIP archive bytes.',
      });
    }

    const batchId = crypto.randomUUID();
    const tempBatchDir = path.join('/tmp', `capewise_import_${batchId}`);
    const uploadedBlobPaths: string[] = [];
    let persisted = false;

    try {
      await fs.promises.mkdir(tempBatchDir, { recursive: true });

      // A. Unpack ZIP archive in memory
      let zip: AdmZip;
      try {
        zip = new AdmZip(zipBuffer);
      } catch (err: any) {
        return res.status(400).json({ error: `Corrupt ZIP archive: ${err.message}` });
      }

      // B. Locate and parse manifest.json
      const manifestEntry = zip.getEntry('manifest.json') || zip.getEntry('field_pilot/manifest.json');
      if (!manifestEntry) {
        return res.status(400).json({
          error: 'Package validation error: missing manifest.json in archive root.',
        });
      }

      const manifestContent = (await readZipEntryAsync(manifestEntry)).toString('utf8');
      let manifest: any;
      try {
        manifest = JSON.parse(manifestContent);
      } catch (err: any) {
        return res.status(400).json({ error: `Malformed manifest.json: ${err.message}` });
      }

      // C. Locate survey_data.gpkg
      const gpkgEntry = zip.getEntry('survey_data.gpkg') || zip.getEntry('field_pilot/survey_data.gpkg');
      if (!gpkgEntry) {
        return res.status(400).json({
          error: 'Package validation error: missing survey_data.gpkg in archive.',
        });
      }

      const gpkgData = await readZipEntryAsync(gpkgEntry);

      // D. Verify SHA-256 Checksum against manifest
      const computedGpkgSha = await sha256HexAsync(gpkgData);
      const expectedGpkgSha = manifest.checksums?.['survey_data.gpkg'];

      if (expectedGpkgSha && expectedGpkgSha !== computedGpkgSha) {
        return res.status(400).json({
          error: 'Package integrity verification failed: SHA-256 checksum mismatch for survey_data.gpkg.',
          expected: expectedGpkgSha,
          actual: computedGpkgSha,
        });
      }

      // E. Write GeoPackage to temp directory for inspection
      const tempGpkgPath = path.join(tempBatchDir, 'survey_data.gpkg');
      await fs.promises.writeFile(tempGpkgPath, gpkgData);

      // F. Run Python extractor to safely inspect SQLite / OGR layers
      const { stdout: extractOutput } = await execFileAsync(
        'python3',
        [extractorScript, tempGpkgPath],
        {
          encoding: 'utf8',
          timeout: EXTRACTOR_TIMEOUT_MS,
          maxBuffer: EXTRACTOR_MAX_BUFFER_BYTES,
        }
      );

      const parsedGpkg = JSON.parse(extractOutput);
      if (parsedGpkg.error) {
        return res.status(400).json({ error: `Failed to extract GeoPackage: ${parsedGpkg.error}` });
      }

      const rawInspections: any[] = parsedGpkg.inspections || [];
      const rawPhotos: any[] = parsedGpkg.photos || [];

      // G. Validate Coordinates, EPSG:4326 Invariants & Mint Server-Side Inspection UUIDs
      const validatedInspections: FieldInspectionInput[] = [];
      const clientToServerInspectionId = new Map<string, string>();
      for (const insp of rawInspections) {
        const lat = parseFloat(insp.lat);
        const lng = parseFloat(insp.lng);

        if (isNaN(lat) || isNaN(lng)) {
          return res.status(400).json({
            error: `Invalid coordinates for inspection ${insp.id}: non-numeric values.`,
          });
        }

        // Null Island rejection
        if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) {
          return res.status(400).json({
            error: `Coordinate rejection: Null Island [${lng}, ${lat}] detected for inspection ${insp.id}.`,
          });
        }

        // Western Cape Bounding Box Check (16.0 <= lng <= 25.0, -35.5 <= lat <= -28.0)
        if (lng < 16.0 || lng > 25.0 || lat < -35.5 || lat > -28.0) {
          return res.status(400).json({
            error: `Coordinate out-of-bounds: [${lng}, ${lat}] is outside Western Cape bounds for inspection ${insp.id}.`,
          });
        }

        const serverInspectionId = crypto.randomUUID();
        const clientInspId =
          insp.id !== undefined && insp.id !== null ? String(insp.id).trim() : '';
        if (clientInspId) {
          if (clientToServerInspectionId.has(clientInspId)) {
            return res.status(400).json({
              error: `Duplicate inspection ID in survey package: ${clientInspId}.`,
            });
          }
          clientToServerInspectionId.set(clientInspId, serverInspectionId);
        }

        validatedInspections.push({
          id: serverInspectionId,
          batchId,
          tenantId,
          parcelId: insp.parcel_id || insp.parcelId || 'UNKNOWN_PARCEL',
          surveyorUserId: uid,
          accessStatus: insp.access_status || insp.accessStatus || 'full_access',
          blockageReason: insp.blockage_reason || insp.blockageReason || 'none',
          buildingCondition: insp.building_condition || insp.buildingCondition || 'fair',
          observedLandUse: insp.observed_land_use || insp.observedLandUse || 'single_residential',
          lat: String(lat),
          lng: String(lng),
          gnssAccuracyM: insp.gnss_accuracy_m || insp.gnssAccuracyM || '0.0',
          notes: insp.notes || '',
          qaStatus: 'pending_review',
        });
      }

      // H. Validate Photo Inspection Ownership & Process Photos (POPIA compliance)
      const resolvedPhotoInspectionIds: string[] = [];
      const externalInspectionIds = new Set<string>();
      for (const photo of rawPhotos) {
        const rawInspId = photo.inspection_id ?? photo.inspectionId;
        const clientPhotoInspId =
          rawInspId !== undefined && rawInspId !== null ? String(rawInspId).trim() : '';
        if (!clientPhotoInspId) {
          return res.status(400).json({
            error: 'Photo record is missing a valid inspection_id reference.',
          });
        }
        const remappedId = clientToServerInspectionId.get(clientPhotoInspId);
        if (remappedId) {
          resolvedPhotoInspectionIds.push(remappedId);
        } else {
          resolvedPhotoInspectionIds.push(clientPhotoInspId);
          externalInspectionIds.add(clientPhotoInspId);
        }
      }

      if (externalInspectionIds.size > 0) {
        const ownedExternalIds = await dbOps.getOwnedInspectionIds(
          [...externalInspectionIds],
          tenantId
        );
        for (const extId of externalInspectionIds) {
          if (!ownedExternalIds.has(extId)) {
            return res.status(400).json({
              error: 'Photo references an unknown or unauthorized inspection ID.',
            });
          }
        }
      }

      interface PreparedPhotoJob {
        index: number;
        photo: Record<string, unknown>;
        resolvedInspectionId: string;
        rawFilePath: string;
        photoEntry: AdmZip.IZipEntry | null;
        serverPhotoId: string;
      }

      interface PreparedPhotoUpload {
        serverPhotoId: string;
        resolvedInspectionId: string;
        rawFilePath: string;
        caption: string;
        compassHeadingDeg: string;
        sanitizedBuffer: Buffer | null;
        sha256Hash: string;
      }

      // First pass: pre-validate photo ZIP entry header sizes upfront before
      // starting concurrent decompression, EXIF sanitization, or blob uploads.
      const photoJobs: PreparedPhotoJob[] = [];
      for (let i = 0; i < rawPhotos.length; i++) {
        const photo = rawPhotos[i];
        const resolvedInspectionId = resolvedPhotoInspectionIds[i];
        const rawFilePath =
          typeof photo.file_path === 'string'
            ? photo.file_path
            : typeof photo.filePath === 'string'
              ? photo.filePath
              : '';

        let photoEntry: AdmZip.IZipEntry | null = null;
        if (rawFilePath) {
          photoEntry =
            zip.getEntry(rawFilePath) ||
            zip.getEntry(`DCIM/${path.basename(rawFilePath)}`) ||
            zip.getEntry(`field_pilot/DCIM/${path.basename(rawFilePath)}`);
        }

        if (photoEntry) {
          if (photoEntry.header.size === 0) {
            return res.status(400).json({
              error: 'Photo entry is empty and cannot be imported.',
            });
          }
          if (photoEntry.header.size > MAX_PHOTO_UNCOMPRESSED_BYTES) {
            return res.status(400).json({
              error: `Photo entry exceeds maximum allowed uncompressed size (${MAX_PHOTO_UNCOMPRESSED_BYTES} bytes).`,
            });
          }
        }

        photoJobs.push({
          index: i,
          photo,
          resolvedInspectionId,
          rawFilePath,
          photoEntry,
          serverPhotoId: crypto.randomUUID(),
        });
      }

      // Start hashing the full archive off the event loop before photo processing begins
      const archiveSha256Promise = sha256HexAsync(zipBuffer);
      archiveSha256Promise.catch(() => undefined);

      // Second pass: decompress, enforce post-decompression size cap, validate magic bytes,
      // and strip EXIF/GPS metadata concurrently with a bounded worker pool before uploading
      // any blobs to Azure Blob Storage.
      const preparedPhotos: PreparedPhotoUpload[] = new Array(photoJobs.length);
      let requiresBlobUpload = false;
      let nextPhotoIndex = 0;
      let firstFailure:
        | { kind: 'client'; status: number; body: Record<string, unknown> }
        | { kind: 'server'; error: unknown }
        | null = null;

      const sanitizeWorkerCount = Math.min(PHOTO_PROCESSING_CONCURRENCY, photoJobs.length);
      const sanitizeWorkers = Array.from({ length: sanitizeWorkerCount }, async () => {
        while (firstFailure === null) {
          const currentIndex = nextPhotoIndex++;
          if (currentIndex >= photoJobs.length) {
            break;
          }

          const item = photoJobs[currentIndex];
          try {
            let photoSha =
              typeof item.photo.sha256_hash === 'string' ? item.photo.sha256_hash : '';
            let sanitizedBuffer: Buffer | null = null;

            if (item.photoEntry) {
              const photoBytes = await readZipEntryAsync(item.photoEntry);
              if (photoBytes.length > MAX_PHOTO_UNCOMPRESSED_BYTES) {
                if (firstFailure === null) {
                  firstFailure = {
                    kind: 'client',
                    status: 400,
                    body: {
                      error: `Photo entry exceeds maximum allowed uncompressed size (${MAX_PHOTO_UNCOMPRESSED_BYTES} bytes).`,
                    },
                  };
                }
                break;
              }

              if (firstFailure !== null) {
                break;
              }

              try {
                const sanitized = await sanitizeSurveyPhoto(
                  photoBytes,
                  MAX_PHOTO_UNCOMPRESSED_BYTES
                );
                sanitizedBuffer = sanitized.buffer;
                photoSha = sanitized.sha256Hash;
                requiresBlobUpload = true;
              } catch (sanitizeErr: unknown) {
                if (sanitizeErr instanceof SurveyPhotoValidationError) {
                  if (firstFailure === null) {
                    firstFailure = {
                      kind: 'client',
                      status: 400,
                      body: { error: sanitizeErr.message },
                    };
                  }
                  break;
                }
                throw sanitizeErr;
              }
            }

            const caption = typeof item.photo.caption === 'string' ? item.photo.caption : '';
            const heading =
              item.photo.compass_heading_deg ?? item.photo.compassHeadingDeg ?? '0.0';

            preparedPhotos[item.index] = {
              serverPhotoId: item.serverPhotoId,
              resolvedInspectionId: item.resolvedInspectionId,
              rawFilePath: item.rawFilePath,
              caption,
              compassHeadingDeg: String(heading || '0.0'),
              sanitizedBuffer,
              sha256Hash: photoSha,
            };
          } catch (workerErr) {
            if (firstFailure === null) {
              firstFailure = { kind: 'server', error: workerErr };
            }
            break;
          }
        }
      });

      await Promise.allSettled(sanitizeWorkers);

      if (firstFailure !== null) {
        if (firstFailure.kind === 'client') {
          return res.status(firstFailure.status).json(firstFailure.body);
        }
        throw firstFailure.error;
      }

      if (requiresBlobUpload && !photoBlobStore) {
        return res.status(503).json({
          error: 'Survey photo Azure Blob Storage is not configured on this server.',
        });
      }

      // Third pass: upload sanitized photos to tenant-scoped Azure Blob Storage with
      // bounded concurrency while preserving deterministic insertion order and race-free rollback.
      const validatedPhotos: InspectionPhotoInput[] = new Array(preparedPhotos.length);
      let nextUploadIndex = 0;
      let hasUploadError = false;
      let firstUploadError: unknown = null;

      const uploadWorkerCount = Math.min(PHOTO_PROCESSING_CONCURRENCY, preparedPhotos.length);
      const uploadWorkers = Array.from({ length: uploadWorkerCount }, async () => {
        while (!hasUploadError) {
          const currentIndex = nextUploadIndex++;
          if (currentIndex >= preparedPhotos.length) {
            break;
          }

          const prepared = preparedPhotos[currentIndex];
          try {
            let blobPath = prepared.rawFilePath;
            if (prepared.sanitizedBuffer && photoBlobStore) {
              blobPath = await photoBlobStore.uploadPhoto(
                tenantId,
                prepared.serverPhotoId,
                prepared.sanitizedBuffer,
                {
                  sha256Hash: prepared.sha256Hash,
                  inspectionId: prepared.resolvedInspectionId,
                }
              );
              uploadedBlobPaths.push(blobPath);
            }

            validatedPhotos[currentIndex] = {
              id: prepared.serverPhotoId,
              inspectionId: prepared.resolvedInspectionId,
              blobPath,
              caption: prepared.caption,
              compassHeadingDeg: prepared.compassHeadingDeg,
              sha256Hash: prepared.sha256Hash,
            };
          } catch (uploadErr) {
            if (!hasUploadError) {
              hasUploadError = true;
              firstUploadError = uploadErr;
            }
            break;
          }
        }
      });

      await Promise.allSettled(uploadWorkers);

      if (hasUploadError) {
        throw firstUploadError;
      }

      // I. Persist Batch, Inspections, and Photos Transactionally
      const archiveSha256 = await archiveSha256Promise;

      await dbOps.persistSurveyImportPackage({
        batch: {
          id: batchId,
          tenantId,
          surveyorUserId: uid,
          packageUuid: manifest.package_uuid || batchId,
          archiveSha256,
          recordsCount: validatedInspections.length,
          photosCount: validatedPhotos.length,
          status: 'imported',
        },
        inspections: validatedInspections,
        photos: validatedPhotos,
      });

      persisted = true;

      return res.status(200).json({
        success: true,
        batchId,
        packageUuid: manifest.package_uuid || batchId,
        importedInspections: validatedInspections.length,
        importedPhotos: validatedPhotos.length,
        status: 'imported',
      });
    } catch (err: unknown) {
      return sendSafeError(res, err, {
        code: 'SURVEY_IMPORT_FAILED',
        message: 'Survey package ingestion failed.',
        captureException: reportException,
      });
    } finally {
      // Roll back any uploaded Azure blobs if the request failed before persistence completed
      if (!persisted && uploadedBlobPaths.length > 0 && photoBlobStore) {
        await Promise.allSettled(
          uploadedBlobPaths.map((blobPath) => photoBlobStore.deletePhoto(tenantId, blobPath))
        );
      }
      // Clean up temporary files
      try {
        await fs.promises.rm(tempBatchDir, { recursive: true, force: true });
      } catch (cleanErr) {
        console.warn('[SURVEY-API] Failed to clean temp dir:', cleanErr);
      }
    }
  });

  /**
   * 2. GET /api/survey/inspections/:parcelId
   * Retrieves inspection history and ground-truth observations for an Erf.
   */
  router.get(
    '/api/survey/inspections/:parcelId',
    surveyApiLimiter,
    requireAuthMiddleware,
    requireSurveyTenant,
    async (req: Request, res: Response) => {
      const tenantId = getAuthorizedTenantId(res);
    const parcelId = String(req.params.parcelId);

    try {
      const inspections = await dbOps.getFieldInspectionsByParcel(parcelId, tenantId);
      return res.json({
        parcelId,
        tenantId,
        count: inspections.length,
        inspections,
      });
    } catch (err: unknown) {
      return sendSafeError(res, err, {
        code: 'SURVEY_INSPECTIONS_FETCH_FAILED',
        message: 'Failed to fetch survey inspections.',
        captureException: reportException,
      });
    }
  });

  /**
   * 3. POST /api/survey/inspections/:id/qa-review
   * QA Approval Gate: Approves/rejects field inspection.
   * On approval, mints an immutable VerifiedEvidenceItem in CapeWise's evidence store.
   */
  router.post(
    '/api/survey/inspections/:id/qa-review',
    surveyApiLimiter,
    requireAuthMiddleware,
    requireRoleMiddleware(['tenant_admin', 'super_admin']),
    requireSurveyTenant,
    async (req: Request, res: Response) => {
      const tenantId = getAuthorizedTenantId(res);

      const authedReq = req as unknown as AuthedRequest;
      const reviewerUid = authedReq.auth?.decodedToken?.uid || 'qa_reviewer';
      const id = String(req.params.id);
      const { qaStatus, qaNotes } = req.body;

      if (!['approved', 'rejected'].includes(qaStatus)) {
        return res.status(400).json({
          error: "Invalid qaStatus. Must be 'approved' or 'rejected'.",
        });
      }

      try {
        const result = await dbOps.updateFieldInspectionQa(
          id,
          tenantId,
          qaStatus as 'approved' | 'rejected',
          reviewerUid,
          qaNotes
        );

        if (!result.success) {
          return res.status(404).json({ error: result.error });
        }

        return res.json({
          success: true,
          inspectionId: id,
          qaStatus,
          evidenceId: result.evidenceId,
          reviewedBy: reviewerUid,
        });
      } catch (err: unknown) {
        return sendSafeError(res, err, {
          code: 'SURVEY_QA_REVIEW_FAILED',
          message: 'Survey QA review failed.',
          captureException: reportException,
        });
      }
    }
  );

  /**
   * 4. DELETE /api/survey/inspections/:id
   * POPIA Erasure Endpoint: Permanently deletes a field inspection, its
   * associated Azure Blob photos, and records an immutable tenant audit entry.
   */
  router.delete(
    '/api/survey/inspections/:id',
    surveyApiLimiter,
    requireAuthMiddleware,
    requireRoleMiddleware(['tenant_admin', 'super_admin']),
    requireSurveyTenant,
    async (req: Request, res: Response) => {
      const tenantId = getAuthorizedTenantId(res);
      const authedReq = req as unknown as AuthedRequest;
      const actorUid = authedReq.auth?.decodedToken?.uid || authedReq.auth?.identity?.uid || 'admin';
      const actorEmail = authedReq.auth?.decodedToken?.email;
      const actorRole = authedReq.auth?.identity?.role || 'tenant_admin';
      const id = String(req.params.id);

      try {
        const existing = await dbOps.getFieldInspectionById(id);
        if (!existing) {
          return res.status(404).json({ error: `Inspection ${id} not found.` });
        }
        if (existing.tenantId !== tenantId) {
          return res.status(403).json({
            error: 'Forbidden: inspection does not belong to the authorized tenant.',
          });
        }

        const photos = await dbOps.getInspectionPhotosByInspectionId(id, tenantId);
        const tenantPrefix = `tenants/${tenantId}/survey/`;
        const azurePhotoBlobs = photos.filter((p) => p.blobPath.startsWith(tenantPrefix));

        if (azurePhotoBlobs.length > 0 && !photoBlobStore) {
          return res.status(503).json({
            error: 'Survey photo Azure Blob Storage is not configured on this server.',
          });
        }

        const deleteResult = await dbOps.deleteFieldInspection(id, tenantId);
        if (!deleteResult.deleted) {
          return res.status(404).json({ error: `Inspection ${id} not found.` });
        }

        const deletedBlobPaths: string[] = [];
        if (photoBlobStore) {
          for (const photo of azurePhotoBlobs) {
            try {
              await photoBlobStore.deletePhoto(tenantId, photo.blobPath);
              deletedBlobPaths.push(photo.blobPath);
            } catch (blobErr: unknown) {
              console.error(
                '[SURVEY-API] Failed to delete survey photo blob after DB deletion:',
                photo.blobPath,
                blobErr
              );
              try {
                reportException(blobErr);
              } catch {
                // Telemetry must never break the deletion path.
              }
            }
          }
        }

        // Also safely unlink any legacy local photo files stored under uploads/survey/${tenantId}
        const legacyLocalPhotos = photos.filter((p) => p.blobPath.startsWith(SURVEY_BLOB_PREFIX));
        if (legacyLocalPhotos.length > 0) {
          await Promise.allSettled(
            legacyLocalPhotos.map(async (photo) => {
              const resolvedPhotoPath = resolveContainedSurveyPhotoPath(photo.blobPath, tenantId);
              if (!resolvedPhotoPath) {
                return;
              }
              try {
                const stat = await fs.promises.lstat(resolvedPhotoPath);
                if (stat.isSymbolicLink() || !stat.isFile()) {
                  return;
                }
                await fs.promises.rm(resolvedPhotoPath, { force: true });
              } catch (unlinkErr: unknown) {
                const code = (unlinkErr as NodeJS.ErrnoException)?.code;
                if (code !== 'ENOENT') {
                  console.warn('[SURVEY-API] Failed to remove legacy survey photo file:', unlinkErr);
                }
              }
            })
          );
        }

        const auditEntry = await resolveAuditLogService().logEvent({
          tenantId,
          action: 'survey.inspection.delete',
          actor: {
            uid: actorUid,
            email: typeof actorEmail === 'string' ? actorEmail : undefined,
            role: actorRole,
            rawIp: req.ip ?? null,
            userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
          },
          resourceType: 'field_inspection',
          resourceId: id,
          outcome: 'success',
          metadata: {
            parcelId: existing.parcelId,
            batchId: existing.batchId,
            deletedPhotoCount: photos.length,
            deletedBlobPaths,
          },
        });

        return res.status(200).json({
          success: true,
          inspectionId: id,
          deletedPhotosCount: photos.length,
          deletedBlobPaths,
          auditLogId: auditEntry.id,
        });
      } catch (err: unknown) {
        return sendSafeError(res, err, {
          code: 'SURVEY_INSPECTION_DELETE_FAILED',
          message: 'Survey inspection deletion failed.',
          captureException: reportException,
        });
      }
    }
  );

  return router;
}
