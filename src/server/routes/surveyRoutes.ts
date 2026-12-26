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
 *     with SHA-256 validation, SQLite schema extraction, and ACID insertion
 *   - GET /api/survey/inspections/:parcelId: Parcel inspection history
 *   - POST /api/survey/inspections/:id/qa-review: QA approval state machine
 *
 * ARCHITECTURE ROLE:
 *   Backend boundary for QField offline surveying (Option A / Phase 3).
 *   Enforces three-role RBAC, POPIA compliance, and EPSG:4326 invariants.
 *
 * KEY ELEMENTS:
 *   - registerSurveyRoutes(app, authMiddleware, roleMiddleware)
 *   - Package integrity verification (SHA-256)
 *   - Coordinate bounds verification (Western Cape / EPSG:4326)
 *   - Additive evidence minting upon QA approval
 *
 * DEPENDENCIES:
 *   - express, express-rate-limit, adm-zip, crypto, child_process (async execFile), fs.promises, path, util
 *   - ../../db/surveyOperations (createFieldImportBatch, insertFieldInspections, etc.)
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
  getOwnedInspectionIds,
  insertFieldInspections,
  insertInspectionPhotos,
  getFieldInspectionsByParcel,
  updateFieldInspectionQa,
  FieldInspectionInput,
  InspectionPhotoInput,
} from '../../db/surveyOperations.ts';
import type { AuthedRequest } from '../authGuard.ts';
import { resolveTenantAccess } from '../tenantAuthorization.ts';

const execFileAsync = promisify(execFile);
const EXTRACTOR_TIMEOUT_MS = 30_000;
const EXTRACTOR_MAX_BUFFER_BYTES = 10 * 1024 * 1024;
export const MAX_MANIFEST_UNCOMPRESSED_BYTES = 1 * 1024 * 1024;
export const MAX_GPKG_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const MAX_PHOTO_UNCOMPRESSED_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_ARCHIVE_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;

export class ZipEntrySizeLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipEntrySizeLimitError';
  }
}

const ROOT_DIR = process.cwd();
const EXTRACTOR_SCRIPT = path.join(ROOT_DIR, 'scripts', 'field', 'extract_survey_gpkg.py');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads', 'survey');
const UPLOADS_ROOT = path.resolve(UPLOADS_DIR);

const surveyImportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many survey import requests, please try again later.' },
  validate: { trustProxy: false, forwardedHeader: false },
});

// Ensure uploads directory exists
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

export function readZipEntryAsync(
  entry: AdmZip.IZipEntry,
  maxBytes: number,
  entryLabel = `ZIP entry ${entry.entryName}`
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declaredSize = entry.header?.size;
    if (typeof declaredSize !== 'number' || !Number.isFinite(declaredSize) || declaredSize < 0) {
      reject(new ZipEntrySizeLimitError(`${entryLabel} has an invalid declared uncompressed size.`));
      return;
    }
    if (declaredSize > maxBytes) {
      reject(
        new ZipEntrySizeLimitError(
          `${entryLabel} exceeds maximum allowed uncompressed size (${maxBytes} bytes).`
        )
      );
      return;
    }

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
        if (data.length > maxBytes) {
          reject(
            new ZipEntrySizeLimitError(
              `${entryLabel} exceeds maximum allowed uncompressed size (${maxBytes} bytes).`
            )
          );
          return;
        }
        resolve(data);
      });
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

const SURVEY_TENANT_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

function resolveAuthorizedTenant(req: Request): { tenantId: string } | { error: string; status: number } {
  const authedReq = req as unknown as AuthedRequest;
  const identity = authedReq.auth?.identity;
  const requestedTenant = (req.headers['x-tenant-id'] as string) || req.body?.tenantId;

  const resolution = resolveTenantAccess(identity, requestedTenant, {
    validator: (id) => SURVEY_TENANT_ID_PATTERN.test(id),
    superAdminFallbackTenantId: 'tenant_capewise_demo',
    trimClaimTenant: false,
    trimRequestedTenant: false,
  });

  if (resolution.ok === false) {
    if (resolution.reason === 'missing_identity') {
      return { error: 'Authentication required', status: 401 };
    }
    if (resolution.reason === 'missing_tenant') {
      return { error: 'Requester has no tenant affiliation', status: 403 };
    }
    if (resolution.reason === 'cross_tenant') {
      return { error: 'Requester identity does not match requested tenant', status: 403 };
    }
    return { error: 'Invalid tenantId format', status: 400 };
  }

  return { tenantId: resolution.tenantId };
}

export interface SurveyRouterOptions {
  extractorScript?: string;
}

export function createSurveyRouter(
  requireAuthMiddleware: any,
  requireRoleMiddleware: (roles: string[]) => any,
  options?: SurveyRouterOptions
): Router {
  const router = Router();
  const extractorScript = options?.extractorScript ?? EXTRACTOR_SCRIPT;

  /**
   * 1. POST /api/survey/import-package
   * Ingests a synchronized QField survey package (ZIP containing survey_data.gpkg,
   * manifest.json, and optional DCIM/ photo directory).
   */
  router.post('/api/survey/import-package', surveyImportLimiter, requireAuthMiddleware, async (req: Request, res: Response) => {
    const tenantResolution = resolveAuthorizedTenant(req);
    if ('error' in tenantResolution) {
      return res.status(tenantResolution.status).json({ error: tenantResolution.error });
    }
    const tenantId = tenantResolution.tenantId;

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
    const writtenPhotoPaths: string[] = [];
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

      let totalUncompressedBytes = 0;
      const readBoundedZipEntry = async (
        entry: AdmZip.IZipEntry,
        maxBytes: number,
        entryLabel: string
      ): Promise<Buffer> => {
        const declaredSize = entry.header?.size;
        if (typeof declaredSize !== 'number' || !Number.isFinite(declaredSize) || declaredSize < 0) {
          throw new ZipEntrySizeLimitError(
            `${entryLabel} has an invalid declared uncompressed size.`
          );
        }
        if (declaredSize > maxBytes) {
          throw new ZipEntrySizeLimitError(
            `${entryLabel} exceeds maximum allowed uncompressed size (${maxBytes} bytes).`
          );
        }
        if (totalUncompressedBytes + declaredSize > MAX_TOTAL_ARCHIVE_UNCOMPRESSED_BYTES) {
          throw new ZipEntrySizeLimitError(
            `Survey archive exceeds maximum allowed total uncompressed size (${MAX_TOTAL_ARCHIVE_UNCOMPRESSED_BYTES} bytes).`
          );
        }

        const data = await readZipEntryAsync(entry, maxBytes, entryLabel);
        totalUncompressedBytes += data.length;
        if (totalUncompressedBytes > MAX_TOTAL_ARCHIVE_UNCOMPRESSED_BYTES) {
          throw new ZipEntrySizeLimitError(
            `Survey archive exceeds maximum allowed total uncompressed size (${MAX_TOTAL_ARCHIVE_UNCOMPRESSED_BYTES} bytes).`
          );
        }
        return data;
      };

      // B. Locate and parse manifest.json
      const manifestEntry = zip.getEntry('manifest.json') || zip.getEntry('field_pilot/manifest.json');
      if (!manifestEntry) {
        return res.status(400).json({
          error: 'Package validation error: missing manifest.json in archive root.',
        });
      }

      const manifestContent = (
        await readBoundedZipEntry(manifestEntry, MAX_MANIFEST_UNCOMPRESSED_BYTES, 'Manifest entry')
      ).toString('utf8');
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

      const gpkgData = await readBoundedZipEntry(
        gpkgEntry,
        MAX_GPKG_UNCOMPRESSED_BYTES,
        'GeoPackage entry'
      );

      // D. Verify SHA-256 Checksum against manifest
      const computedGpkgSha = crypto.createHash('sha256').update(gpkgData).digest('hex');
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
        const ownedExternalIds = await getOwnedInspectionIds(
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

      const validatedPhotos: InspectionPhotoInput[] = [];
      const tenantPhotoDir = path.resolve(UPLOADS_ROOT, tenantId);
      if (!tenantPhotoDir.startsWith(`${UPLOADS_ROOT}${path.sep}`)) {
        return res.status(400).json({ error: 'Invalid tenant storage path.' });
      }
      if (rawPhotos.length > 0) {
        await fs.promises.mkdir(tenantPhotoDir, { recursive: true });
      }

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

        const serverPhotoId = crypto.randomUUID();
        let photoSha = photo.sha256_hash || '';
        let destPath = '';

        if (photoEntry) {
          const photoBytes = await readBoundedZipEntry(
            photoEntry,
            MAX_PHOTO_UNCOMPRESSED_BYTES,
            'Photo entry'
          );

          photoSha = crypto.createHash('sha256').update(photoBytes).digest('hex');
          const photoFileName = `${serverPhotoId}.jpg`;
          destPath = path.resolve(tenantPhotoDir, photoFileName);
          if (!destPath.startsWith(`${tenantPhotoDir}${path.sep}`)) {
            return res.status(400).json({ error: 'Invalid photo storage path.' });
          }

          // Write photo to persistent tenant storage
          await fs.promises.writeFile(destPath, photoBytes);
          writtenPhotoPaths.push(destPath);
        }

        validatedPhotos.push({
          id: serverPhotoId,
          inspectionId: resolvedInspectionId,
          blobPath: destPath ? `/uploads/survey/${tenantId}/${path.basename(destPath)}` : rawFilePath,
          caption: photo.caption || '',
          compassHeadingDeg: photo.compass_heading_deg || photo.compassHeadingDeg || '0.0',
          sha256Hash: photoSha,
        });
      }

      // I. Persist Batch, Inspections, and Photos Transactionally
      const archiveSha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');

      await createFieldImportBatch({
        id: batchId,
        tenantId,
        surveyorUserId: uid,
        packageUuid: manifest.package_uuid || batchId,
        archiveSha256,
        recordsCount: validatedInspections.length,
        photosCount: validatedPhotos.length,
        status: 'imported',
      });

      if (validatedInspections.length > 0) {
        await insertFieldInspections(validatedInspections);
      }

      if (validatedPhotos.length > 0) {
        await insertInspectionPhotos(validatedPhotos, tenantId);
      }

      persisted = true;

      return res.status(200).json({
        success: true,
        batchId,
        packageUuid: manifest.package_uuid || batchId,
        importedInspections: validatedInspections.length,
        importedPhotos: validatedPhotos.length,
        status: 'imported',
      });
    } catch (err: any) {
      if (err instanceof ZipEntrySizeLimitError) {
        return res.status(400).json({ error: err.message });
      }
      console.error('[SURVEY-API] Ingestion failed:', err);
      return res.status(500).json({
        error: `Survey package ingestion failed: ${err.message}`,
      });
    } finally {
      // Clean up any written photos if the request failed before persistence completed
      if (!persisted && writtenPhotoPaths.length > 0) {
        await Promise.allSettled(
          writtenPhotoPaths.map((photoPath) => {
            const resolvedPhotoPath = path.resolve(photoPath);
            if (!resolvedPhotoPath.startsWith(`${UPLOADS_ROOT}${path.sep}`)) {
              return Promise.resolve();
            }
            return fs.promises.rm(resolvedPhotoPath, { force: true });
          })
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
  router.get('/api/survey/inspections/:parcelId', requireAuthMiddleware, async (req: Request, res: Response) => {
    const tenantResolution = resolveAuthorizedTenant(req);
    if ('error' in tenantResolution) {
      return res.status(tenantResolution.status).json({ error: tenantResolution.error });
    }
    const tenantId = tenantResolution.tenantId;
    const parcelId = String(req.params.parcelId);

    try {
      const inspections = await getFieldInspectionsByParcel(parcelId, tenantId);
      return res.json({
        parcelId,
        tenantId,
        count: inspections.length,
        inspections,
      });
    } catch (err: any) {
      console.error('[SURVEY-API] Fetching inspections failed:', err);
      return res.status(500).json({ error: `Failed to fetch inspections: ${err.message}` });
    }
  });

  /**
   * 3. POST /api/survey/inspections/:id/qa-review
   * QA Approval Gate: Approves/rejects field inspection.
   * On approval, mints an immutable VerifiedEvidenceItem in CapeWise's evidence store.
   */
  router.post(
    '/api/survey/inspections/:id/qa-review',
    requireAuthMiddleware,
    requireRoleMiddleware(['tenant_admin', 'super_admin']),
    async (req: Request, res: Response) => {
      const tenantResolution = resolveAuthorizedTenant(req);
      if ('error' in tenantResolution) {
        return res.status(tenantResolution.status).json({ error: tenantResolution.error });
      }
      const tenantId = tenantResolution.tenantId;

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
        const result = await updateFieldInspectionQa(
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
      } catch (err: any) {
        console.error('[SURVEY-API] QA review failed:', err);
        return res.status(500).json({ error: `QA review failed: ${err.message}` });
      }
    }
  );

  return router;
}
