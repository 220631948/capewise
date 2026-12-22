/**
 * ============================================================
 * FILE: src/server/routes/importRoutes.ts
 * PURPOSE:
 *   Bulk CSV import and CoCT cadastre enrichment routes for
 *   parcel/property records. Accepts pre-parsed CSV rows and an
 *   optional column mapping from the client, resolves street
 *   addresses, erf + suburb pairs, WGS84 coordinates, and legacy
 *   WKT/GeoJSON geometries against live CoCT FeatureServers with
 *   bounded concurrency, persists matched parcels to the Firestore
 *   `imported_geojson` collection scoped to the caller's tenant,
 *   and exposes tenant-scoped job progress polling.
 *
 * RESPONSIBILITIES:
 *   - POST /api/import/csv: validate request, enrich/validate rows
 *     (rejecting Null Island [0,0] and invalid geometries), persist
 *     matched parcels to /imported_geojson with ownerId + tenantId.
 *   - GET /api/import/:jobId/status: tenant-scoped poll for live
 *     batch progress (matched, ambiguous, failed counts + per-row results).
 *   - Zod request validation; structured JSON error contract.
 *   - Enforce 500-row and 100-field-per-row payload bounds.
 *
 * ARCHITECTURE ROLE:
 *   Backend boundary for the bulk CSV import feature. All auth,
 *   tenant derivation, geocoding, and CoCT cadastre enrichment
 *   happen server-side.
 *
 * KEY ELEMENTS:
 *   - createImportRouter(deps): factory returning an express Router.
 *   - ImportRouteDependencies: getDb + adminApp + optional enrichmentDeps.
 *   - In-memory tenant-scoped job store keyed by jobId.
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response)
 *   - zod (z) for request validation
 *   - firebase-admin/firestore (FieldValue)
 *   - ../services/csvEnrichmentService.ts (bounded-concurrency enrichment)
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated POST body { rows, columnMapping?, async? }
 *   Output: { jobId, status, rowCount, processedRows, matchedCount,
 *     ambiguousCount, failedCount, errorRows, enrichedRows, resultLayerId }
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Added interactive columnMapping support, live CoCT
 *     cadastre + zoning enrichment for street addresses, erf + suburb,
 *     and WGS84 lat/lng coordinates, async job execution for live
 *     progress polling, tenant-scoped status checks, and chunked
 *     Firestore batch persistence compatible with useImportedGeoJsonLayers.
 *   - 2026-11-06: New file. CSV import MVP behind requireAuth().
 *
 * AI AGENT NOTES:
 *   - Never accept caller-supplied tenantId/ownerId; derive from
 *     verified identity (req.auth.identity).
 *   - Reject Null Island [0,0] and out-of-range coordinates before write.
 *   - Never fabricate municipal valuations or fall back to demo fixtures.
 * ============================================================
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { FieldValue } from 'firebase-admin/firestore';
import {
  enrichCsvBatch,
  type CsvEnrichmentDeps,
  type CsvRowRecord,
  type EnrichedRowResult,
  type ImportColumnMapping,
} from '../services/csvEnrichmentService.ts';

const MAX_ROWS_PER_IMPORT = 500;
const FIRESTORE_BATCH_LIMIT = 400;
const JOB_TTL_MS = 30 * 60 * 1000; // 30 minutes

interface ImportErrorRow {
  row: number;
  field: string | null;
  reason: string;
  status?: 'failed' | 'ambiguous';
}

interface ImportJob {
  jobId: string;
  ownerId: string;
  tenantId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  rowCount: number;
  processedRows: number;
  matchedCount: number;
  ambiguousCount: number;
  failedCount: number;
  errorRows: ImportErrorRow[];
  enrichedRows: EnrichedRowResult[];
  resultLayerId: string | null;
  warning: string | null;
  createdAt: number;
  updatedAt: number;
}

const importJobs = new Map<string, ImportJob>();

// Cleanup stale jobs periodically.
setInterval(
  () => {
    const now = Date.now();
    for (const [jobId, job] of importJobs.entries()) {
      if (now - job.updatedAt > JOB_TTL_MS) importJobs.delete(jobId);
    }
  },
  5 * 60 * 1000
).unref();

export interface ImportRouteDependencies {
  getDb: () => import('firebase-admin/firestore').Firestore | null;
  adminApp: { auth: () => { verifyIdToken: (token: string) => Promise<unknown> } };
  enrichmentDeps?: CsvEnrichmentDeps;
}

const columnMappingSchema = z
  .object({
    streetAddress: z.string().max(120).optional(),
    erfNumber: z.string().max(120).optional(),
    suburb: z.string().max(120).optional(),
    latitude: z.string().max(120).optional(),
    longitude: z.string().max(120).optional(),
    wkt: z.string().max(120).optional(),
    geojson: z.string().max(120).optional(),
  })
  .optional();

function buildFeatureFromEnrichedRow(result: EnrichedRowResult): GeoJSON.Feature | null {
  if (result.status !== 'matched' || !result.geometry) return null;

  const props: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(result.originalRow)) {
    const lower = k.toLowerCase();
    if (
      lower === 'wkt' ||
      lower === 'geojson' ||
      lower === 'geometry' ||
      lower === 'geom' ||
      lower === 'geometry_wkt' ||
      lower === 'wkt_geometry'
    ) {
      continue;
    }
    props[k] = v;
  }

  props.erfNumber = result.erfNumber ?? `row-${result.row}`;
  if (result.address) props.address = result.address;
  if (result.suburb) props.suburb = result.suburb;
  if (result.zoningCode) props.zoningCode = result.zoningCode;
  if (result.zoningDescription) props.zoningDescription = result.zoningDescription;
  if (result.extentM2 != null) props.extentM2 = result.extentM2;
  if (result.valuationZar != null) props.valuationZar = result.valuationZar;
  if (result.lng != null) props.longitude = result.lng;
  if (result.lat != null) props.latitude = result.lat;
  props.provenance = result.provenance;
  props.verificationStatus = result.verificationStatus;
  props.retrievedAt = result.retrievedAt;

  return {
    type: 'Feature',
    id: String(props.erfNumber),
    geometry: result.geometry,
    properties: props,
  };
}

function serializeJob(job: ImportJob) {
  return {
    jobId: job.jobId,
    status: job.status,
    rowCount: job.rowCount,
    processedRows: job.processedRows,
    matchedCount: job.matchedCount,
    ambiguousCount: job.ambiguousCount,
    failedCount: job.failedCount,
    errorRows: job.errorRows,
    enrichedRows: job.enrichedRows,
    resultLayerId: job.resultLayerId,
    ...(job.warning ? { warning: job.warning } : {}),
  };
}

export function createImportRouter(deps: ImportRouteDependencies): Router {
  const router = Router();

  const csvSchema = z.object({
    rows: z
      .array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])))
      .min(1)
      .max(MAX_ROWS_PER_IMPORT),
    columnMapping: columnMappingSchema,
    async: z.boolean().optional(),
  });

  async function executeImportJob(
    job: ImportJob,
    rows: CsvRowRecord[],
    columnMapping: ImportColumnMapping | undefined
  ): Promise<void> {
    // ---- Phase 1: enrich & validate every row with bounded concurrency ----
    const enrichedResults = await enrichCsvBatch(
      rows,
      columnMapping,
      deps.enrichmentDeps,
      (res) => {
        job.processedRows += 1;
        if (res.status === 'matched') {
          job.matchedCount += 1;
        } else if (res.status === 'ambiguous') {
          job.ambiguousCount += 1;
          job.errorRows.push({
            row: res.row,
            field: res.field,
            reason: res.reason || 'Ambiguous cadastre match',
            status: 'ambiguous',
          });
        } else {
          job.failedCount += 1;
          job.errorRows.push({
            row: res.row,
            field: res.field,
            reason: res.reason || 'Validation or enrichment failed',
            status: 'failed',
          });
        }
        job.updatedAt = Date.now();
      }
    );

    // Sort errorRows by row number for deterministic reporting
    job.errorRows.sort((a, b) => a.row - b.row);
    job.enrichedRows = enrichedResults;

    const validFeatures = enrichedResults
      .map(buildFeatureFromEnrichedRow)
      .filter((f): f is GeoJSON.Feature => f !== null);

    // ---- Phase 2: persist matched parcels (tenant-scoped Firestore layer) ----
    const db = deps.getDb();
    if (!deps.adminApp || !db) {
      job.status = job.errorRows.length > 0 && validFeatures.length === 0 ? 'failed' : 'completed';
      job.warning = 'Persistence unavailable; rows validated and enriched but not written.';
      job.updatedAt = Date.now();
      return;
    }

    const layerId = `import-layer-${job.jobId}`;
    if (validFeatures.length > 0) {
      const layerDocRef = db.collection('imported_geojson').doc(layerId);
      for (let start = 0; start < validFeatures.length; start += FIRESTORE_BATCH_LIMIT) {
        const slice = validFeatures.slice(start, start + FIRESTORE_BATCH_LIMIT);
        const batch = db.batch();
        slice.forEach((f, offset) => {
          const idx = start + offset;
          batch.set(layerDocRef.collection('features').doc(`f-${idx}`), {
            id: `f-${idx}`,
            type: f.type,
            geometry: f.geometry,
            properties: f.properties ?? {},
            feature: f,
            createdAt: FieldValue.serverTimestamp(),
          });
        });
        await batch.commit();
      }

      // Parent doc last so live snapshot listeners never read a partial layer.
      await layerDocRef.set({
        id: layerId,
        ownerId: job.ownerId,
        tenantId: job.tenantId,
        title: `CSV import ${new Date().toISOString().slice(0, 10)}`,
        description: `Imported ${validFeatures.length} matched parcel(s) from CSV`,
        source: 'csv-import',
        jobId: job.jobId,
        featureCount: validFeatures.length,
        status: 'processed',
        featuresReady: true,
        featuresVersion: 1,
        featuresUpdatedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      job.resultLayerId = layerId;
    }

    job.status = job.errorRows.length > 0 && validFeatures.length === 0 ? 'failed' : 'completed';
    job.updatedAt = Date.now();
  }

  // POST /api/import/csv — validate, enrich, and persist matched parcels.
  router.post('/api/import/csv', async (req: Request, res: Response) => {
    const parse = csvSchema.safeParse(req.body ?? {});
    if (!parse.success) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid import request',
          details: parse.error.issues,
        },
      });
    }

    const authContext = (
      req as Request & { auth?: { identity?: { uid: string; tenantId?: string } } }
    ).auth;
    const identity = authContext?.identity;
    if (!identity?.uid) {
      return res.status(401).json({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Verified user identity is required for CSV imports',
        },
      });
    }

    const callerUid = identity.uid;
    const callerTenantId = identity.tenantId || callerUid;

    const { rows, columnMapping, async: runAsync } = parse.data;
    const jobId = `import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const job: ImportJob = {
      jobId,
      ownerId: callerUid,
      tenantId: callerTenantId,
      status: 'running',
      rowCount: rows.length,
      processedRows: 0,
      matchedCount: 0,
      ambiguousCount: 0,
      failedCount: 0,
      errorRows: [],
      enrichedRows: [],
      resultLayerId: null,
      warning: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    importJobs.set(jobId, job);

    if (runAsync) {
      void executeImportJob(job, rows, columnMapping).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : 'Import failed';
        job.status = 'failed';
        job.warning = message;
        job.updatedAt = Date.now();
        console.error('[IMPORT_CSV] Async job failed:', message);
      });
      return res.status(202).json(serializeJob(job));
    }

    try {
      await executeImportJob(job, rows, columnMapping);
      return res.json(serializeJob(job));
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Import failed';
      job.status = 'failed';
      job.updatedAt = Date.now();
      console.error('[IMPORT_CSV] Fatal:', message);
      return res.status(500).json({
        error: { code: 'IMPORT_FAILED', message: 'Import failed', details: message },
      });
    }
  });

  // GET /api/import/:jobId/status — tenant-scoped poll for import progress.
  router.get('/api/import/:jobId/status', async (req: Request, res: Response) => {
    const authContext = (
      req as Request & { auth?: { identity?: { uid: string; tenantId?: string } } }
    ).auth;
    const identity = authContext?.identity;
    if (!identity?.uid) {
      return res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Verified user identity is required' },
      });
    }

    const { jobId } = req.params;
    const normalizedId = Array.isArray(jobId) ? jobId[0] : jobId;
    const job = importJobs.get(normalizedId);
    const callerTenantId = identity.tenantId || identity.uid;
    if (!job || (job.ownerId !== identity.uid && job.tenantId !== callerTenantId)) {
      return res
        .status(404)
        .json({ error: { code: 'NOT_FOUND', message: 'Import job not found' } });
    }
    return res.json(serializeJob(job));
  });

  return router;
}
