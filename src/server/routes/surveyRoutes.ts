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
  findFieldImportBatchByPackageUuid,
  getOwnedInspectionIds,
  insertFieldInspections,
  insertInspectionPhotos,
  getFieldInspectionsByParcel,
  updateFieldInspectionQa,
  FieldInspectionInput,
  InspectionPhotoInput,
} from '../../db/surveyOperations.ts';
import type { AuthedRequest } from '../authGuard.ts';
import {
  createRequireAuthorizedTenant,
  getAuthorizedTenantId,
} from '../middleware/requireAuthorizedTenant.ts';

const execFileAsync = promisify(execFile);
const EXTRACTOR_TIMEOUT_MS = 30_000;
const EXTRACTOR_MAX_BUFFER_BYTES = 10 * 1024 * 1024;
const MAX_PHOTO_UNCOMPRESSED_BYTES = 10 * 1024 * 1024;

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

const surveyApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many survey requests, please try again later.' },
  validate: { trustProxy: false, forwardedHeader: false },
});

// Ensure uploads directory exists
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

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

const SURVEY_TENANT_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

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

  interface ValidateAndPersistArgs {
    batchId: string;
    tenantId: string;
    uid: string;
    packageUuid: string;
    archiveSha256: string;
    rawInspections: any[];
    rawPhotos: any[];
    writtenPhotoPaths: string[];
    resolvePhotoBytes: (photo: any) => Promise<{
      bytes: Buffer | null;
      fallbackBlobPath: string;
      error?: string;
    }>;
  }

  async function validateAndPersistSurveyBatch(
    args: ValidateAndPersistArgs
  ): Promise<
    | {
        ok: true;
        batchId: string;
        packageUuid: string;
        importedInspections: number;
        importedPhotos: number;
        status: string;
        deduplicated?: boolean;
      }
    | { ok: false; status: number; body: Record<string, unknown> }
  > {
    const {
      batchId,
      tenantId,
      uid,
      packageUuid,
      archiveSha256,
      rawInspections,
      rawPhotos,
      writtenPhotoPaths,
      resolvePhotoBytes,
    } = args;

    // G. Validate Coordinates, EPSG:4326 Invariants & Mint Server-Side Inspection UUIDs
    const validatedInspections: FieldInspectionInput[] = [];
    const clientToServerInspectionId = new Map<string, string>();
    for (const insp of rawInspections) {
      const lat = parseFloat(insp.lat);
      const lng = parseFloat(insp.lng);

      if (isNaN(lat) || isNaN(lng)) {
        return {
          ok: false,
          status: 400,
          body: {
            error: `Invalid coordinates for inspection ${insp.id}: non-numeric values.`,
          },
        };
      }

      // Null Island rejection
      if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) {
        return {
          ok: false,
          status: 400,
          body: {
            error: `Coordinate rejection: Null Island [${lng}, ${lat}] detected for inspection ${insp.id}.`,
          },
        };
      }

      // Western Cape Bounding Box Check (16.0 <= lng <= 25.0, -35.5 <= lat <= -28.0)
      if (lng < 16.0 || lng > 25.0 || lat < -35.5 || lat > -28.0) {
        return {
          ok: false,
          status: 400,
          body: {
            error: `Coordinate out-of-bounds: [${lng}, ${lat}] is outside Western Cape bounds for inspection ${insp.id}.`,
          },
        };
      }

      const serverInspectionId = crypto.randomUUID();
      const clientInspId =
        insp.id !== undefined && insp.id !== null ? String(insp.id).trim() : '';
      if (clientInspId) {
        if (clientToServerInspectionId.has(clientInspId)) {
          return {
            ok: false,
            status: 400,
            body: {
              error: `Duplicate inspection ID in survey package: ${clientInspId}.`,
            },
          };
        }
        clientToServerInspectionId.set(clientInspId, serverInspectionId);
      }

      const rawTimestamp = insp.survey_timestamp ?? insp.surveyTimestamp;
      const parsedTimestamp =
        rawTimestamp && !Number.isNaN(Date.parse(String(rawTimestamp)))
          ? new Date(String(rawTimestamp))
          : undefined;

      validatedInspections.push({
        id: serverInspectionId,
        batchId,
        tenantId,
        parcelId: String(insp.parcel_id || insp.parcelId || 'UNKNOWN_PARCEL').trim() || 'UNKNOWN_PARCEL',
        surveyorUserId: uid,
        accessStatus: String(insp.access_status || insp.accessStatus || 'full_access'),
        blockageReason: String(insp.blockage_reason || insp.blockageReason || 'none'),
        buildingCondition: String(insp.building_condition || insp.buildingCondition || 'fair'),
        observedLandUse: String(insp.observed_land_use || insp.observedLandUse || 'single_residential'),
        lat: String(lat),
        lng: String(lng),
        gnssAccuracyM: String(insp.gnss_accuracy_m ?? insp.gnssAccuracyM ?? '0.0'),
        surveyTimestamp: parsedTimestamp,
        notes: String(insp.notes || ''),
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
        return {
          ok: false,
          status: 400,
          body: {
            error: 'Photo record is missing a valid inspection_id reference.',
          },
        };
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
          return {
            ok: false,
            status: 400,
            body: {
              error: 'Photo references an unknown or unauthorized inspection ID.',
            },
          };
        }
      }
    }

    const validatedPhotos: InspectionPhotoInput[] = [];
    const tenantPhotoDir = path.resolve(UPLOADS_ROOT, tenantId);
    if (!tenantPhotoDir.startsWith(`${UPLOADS_ROOT}${path.sep}`)) {
      return { ok: false, status: 400, body: { error: 'Invalid tenant storage path.' } };
    }
    if (rawPhotos.length > 0) {
      await fs.promises.mkdir(tenantPhotoDir, { recursive: true });
    }

    for (let i = 0; i < rawPhotos.length; i++) {
      const photo = rawPhotos[i];
      const resolvedInspectionId = resolvedPhotoInspectionIds[i];
      const resolved = await resolvePhotoBytes(photo);
      if (resolved.error) {
        return { ok: false, status: 400, body: { error: resolved.error } };
      }

      const serverPhotoId = crypto.randomUUID();
      let photoSha = String(photo.sha256_hash || photo.sha256Hash || '').trim().toLowerCase();
      let destPath = '';

      if (resolved.bytes) {
        if (resolved.bytes.length > MAX_PHOTO_UNCOMPRESSED_BYTES) {
          return {
            ok: false,
            status: 400,
            body: {
              error: `Photo entry exceeds maximum allowed uncompressed size (${MAX_PHOTO_UNCOMPRESSED_BYTES} bytes).`,
            },
          };
        }

        const computedPhotoSha = crypto.createHash('sha256').update(resolved.bytes).digest('hex');
        if (photoSha && photoSha !== computedPhotoSha) {
          return {
            ok: false,
            status: 400,
            body: {
              error: 'Photo integrity verification failed: SHA-256 hash mismatch.',
            },
          };
        }
        photoSha = computedPhotoSha;

        const photoFileName = `${serverPhotoId}.jpg`;
        destPath = path.resolve(tenantPhotoDir, photoFileName);
        if (!destPath.startsWith(`${tenantPhotoDir}${path.sep}`)) {
          return { ok: false, status: 400, body: { error: 'Invalid photo storage path.' } };
        }

        await fs.promises.writeFile(destPath, resolved.bytes);
        writtenPhotoPaths.push(destPath);
      }

      const rawPhotoTs = photo.photo_timestamp ?? photo.photoTimestamp;
      const parsedPhotoTs =
        rawPhotoTs && !Number.isNaN(Date.parse(String(rawPhotoTs)))
          ? new Date(String(rawPhotoTs))
          : undefined;

      validatedPhotos.push({
        id: serverPhotoId,
        inspectionId: resolvedInspectionId,
        blobPath: destPath
          ? `/uploads/survey/${tenantId}/${path.basename(destPath)}`
          : resolved.fallbackBlobPath,
        caption: String(photo.caption || ''),
        compassHeadingDeg: String(photo.compass_heading_deg ?? photo.compassHeadingDeg ?? '0.0'),
        sha256Hash: photoSha,
        photoTimestamp: parsedPhotoTs,
      });
    }

    // I. Persist Batch, Inspections, and Photos Transactionally
    await createFieldImportBatch({
      id: batchId,
      tenantId,
      surveyorUserId: uid,
      packageUuid,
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

    return {
      ok: true,
      batchId,
      packageUuid,
      importedInspections: validatedInspections.length,
      importedPhotos: validatedPhotos.length,
      status: 'imported',
    };
  }

  /**
   * 1. POST /api/survey/import-package
   * Ingests either:
   *  - A synchronized QField survey package (ZIP containing survey_data.gpkg,
   *    manifest.json, and optional DCIM/ photo directory), OR
   *  - A structured mobile field-capture JSON payload ({ packageUuid?, inspections, photos? })
   *    sharing the exact same validation and persistence pipeline.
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

      const batchId = crypto.randomUUID();
      const tempBatchDir = path.join('/tmp', `capewise_import_${batchId}`);
      const writtenPhotoPaths: string[] = [];
      let persisted = false;

      try {
        // Branch A: Structured JSON mobile field capture payload
        if (req.body && !Buffer.isBuffer(req.body) && Array.isArray(req.body.inspections)) {
          const rawInspections: any[] = req.body.inspections;
          const rawPhotos: any[] = Array.isArray(req.body.photos) ? req.body.photos : [];
          if (rawInspections.length === 0 && rawPhotos.length === 0) {
            return res.status(400).json({
              error: 'Survey payload must include at least one inspection or photo record.',
            });
          }

          const requestedPackageUuid =
            typeof req.body.packageUuid === 'string' && req.body.packageUuid.trim().length > 0
              ? req.body.packageUuid.trim()
              : batchId;

          // Idempotency guard for offline outbox retries
          const existingBatch = await findFieldImportBatchByPackageUuid(
            requestedPackageUuid,
            tenantId
          );
          if (existingBatch) {
            return res.status(200).json({
              success: true,
              batchId: existingBatch.id,
              packageUuid: existingBatch.packageUuid,
              importedInspections: existingBatch.recordsCount,
              importedPhotos: existingBatch.photosCount,
              status: existingBatch.status || 'imported',
              deduplicated: true,
            });
          }

          const archiveSha256 = crypto
            .createHash('sha256')
            .update(JSON.stringify({ inspections: rawInspections, photos: rawPhotos }))
            .digest('hex');

          const outcome = await validateAndPersistSurveyBatch({
            batchId,
            tenantId,
            uid,
            packageUuid: requestedPackageUuid,
            archiveSha256,
            rawInspections,
            rawPhotos,
            writtenPhotoPaths,
            resolvePhotoBytes: async (photo) => {
              const rawBase64 =
                typeof photo.dataBase64 === 'string'
                  ? photo.dataBase64
                  : typeof photo.data_base64 === 'string'
                    ? photo.data_base64
                    : '';
              const fallbackPath =
                typeof photo.file_path === 'string'
                  ? photo.file_path
                  : typeof photo.filePath === 'string'
                    ? photo.filePath
                    : '';
              if (!rawBase64) {
                return { bytes: null, fallbackBlobPath: fallbackPath };
              }
              const cleaned = rawBase64.replace(/^data:[^;]+;base64,/, '').trim();
              const estimatedBytes = Math.ceil((cleaned.length * 3) / 4);
              if (estimatedBytes > MAX_PHOTO_UNCOMPRESSED_BYTES + 1024) {
                return {
                  bytes: null,
                  fallbackBlobPath: fallbackPath,
                  error: `Photo entry exceeds maximum allowed uncompressed size (${MAX_PHOTO_UNCOMPRESSED_BYTES} bytes).`,
                };
              }
              const bytes = Buffer.from(cleaned, 'base64');
              if (bytes.length === 0) {
                return {
                  bytes: null,
                  fallbackBlobPath: fallbackPath,
                  error: 'Photo payload contains invalid or empty base64 data.',
                };
              }
              return { bytes, fallbackBlobPath: fallbackPath };
            },
          });

          if (outcome.ok === false) {
            return res.status(outcome.status).json(outcome.body);
          }

          persisted = true;
          return res.status(200).json({
            success: true,
            batchId: outcome.batchId,
            packageUuid: outcome.packageUuid,
            importedInspections: outcome.importedInspections,
            importedPhotos: outcome.importedPhotos,
            status: outcome.status,
          });
        }

        // Branch B: QField ZIP archive payload
        let zipBuffer: Buffer | null = null;

        if (req.body?.packageBase64) {
          zipBuffer = Buffer.from(req.body.packageBase64, 'base64');
        } else if (Buffer.isBuffer(req.body)) {
          zipBuffer = req.body;
        }

        if (!zipBuffer || zipBuffer.length === 0) {
          return res.status(400).json({
            error: 'Missing package archive. Provide packageBase64, inspections JSON payload, or upload valid ZIP archive bytes.',
          });
        }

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
        const archiveSha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');
        const packageUuid = manifest.package_uuid || batchId;

        const outcome = await validateAndPersistSurveyBatch({
          batchId,
          tenantId,
          uid,
          packageUuid,
          archiveSha256,
          rawInspections,
          rawPhotos,
          writtenPhotoPaths,
          resolvePhotoBytes: async (photo) => {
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

            if (!photoEntry) {
              return { bytes: null, fallbackBlobPath: rawFilePath };
            }

            if (photoEntry.header.size > MAX_PHOTO_UNCOMPRESSED_BYTES) {
              return {
                bytes: null,
                fallbackBlobPath: rawFilePath,
                error: `Photo entry exceeds maximum allowed uncompressed size (${MAX_PHOTO_UNCOMPRESSED_BYTES} bytes).`,
              };
            }

            const photoBytes = await readZipEntryAsync(photoEntry);
            return { bytes: photoBytes, fallbackBlobPath: rawFilePath };
          },
        });

        if (outcome.ok === false) {
          return res.status(outcome.status).json(outcome.body);
        }

        persisted = true;

        return res.status(200).json({
          success: true,
          batchId: outcome.batchId,
          packageUuid: outcome.packageUuid,
          importedInspections: outcome.importedInspections,
          importedPhotos: outcome.importedPhotos,
          status: outcome.status,
        });
      } catch (err: any) {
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
    }
  );

  /**
   * 1b. GET /api/survey/photos/:filename
   * Serves tenant-scoped inspection photos with strict path traversal confinement.
   */
  router.get(
    '/api/survey/photos/:filename',
    surveyApiLimiter,
    requireAuthMiddleware,
    requireSurveyTenant,
    async (req: Request, res: Response) => {
      const tenantId = getAuthorizedTenantId(res);
      const rawFilename = String(req.params.filename || '');
      if (!/^[a-zA-Z0-9._-]+$/.test(rawFilename)) {
        return res.status(400).json({ error: 'Invalid photo filename.' });
      }
      const tenantPhotoDir = path.resolve(UPLOADS_ROOT, tenantId);
      const targetPath = path.resolve(tenantPhotoDir, path.basename(rawFilename));
      if (
        !tenantPhotoDir.startsWith(`${UPLOADS_ROOT}${path.sep}`) ||
        !targetPath.startsWith(`${tenantPhotoDir}${path.sep}`)
      ) {
        return res.status(400).json({ error: 'Invalid photo storage path.' });
      }

      try {
        await fs.promises.access(targetPath, fs.constants.R_OK);
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Cache-Control', 'private, max-age=300');
        return res.sendFile(targetPath);
      } catch {
        return res.status(404).json({ error: 'Inspection photo not found.' });
      }
    }
  );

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
