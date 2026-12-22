/**
 * ============================================================
 * FILE: src/server/routes/importRoutes.ts
 * PURPOSE:
 *   CSV import MVP for parcel/property records. Accepts pre-parsed
 *   CSV rows from the client (File API + client-side CSV parsing,
 *   no new dependency), validates each row server-side, persists
 *   valid parcels to the Firestore `imported_geojson` collection
 *   scoped to the caller's tenant, and returns a job id for status
 *   polling.
 *
 * RESPONSIBILITIES:
 *   - POST /api/import/csv: validate rows, reject invalid geometries
 *     (WKT/GeoJSON) and null-island [0,0] coordinates, persist valid
 *     parcels to /imported_geojson with ownerId + tenantId.
 *   - GET /api/import/:jobId/status: poll import job progress/result.
 *   - Zod request validation; structured JSON error contract.
 *   - Server-side rate limiting (mounted in server.ts).
 *   - Row caps and field validation to bound payload size.
 *
 * ARCHITECTURE ROLE:
 *   Backend boundary for the CSV import feature. All auth/tenant
 *   checks happen server-side; the client never touches Firestore
 *   directly for import writes.
 *
 * KEY ELEMENTS:
 *   - createImportRouter(deps): factory returning an express Router.
 *   - ImportRouteDependencies: getDb + adminApp injected from startServer.
 *   - Zod schemas for /api/import/csv body.
 *   - In-memory job store (Map) keyed by jobId; persists results to
 *     /imported_geojson and a lightweight job record.
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response)
 *   - zod (z) for request validation
 *   - firebase-admin/firestore (FieldValue)
 *   - @turf/helpers (point, polygon) for geometry validation
 *   - @turf/boolean-valid for geometry validity (optional)
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated POST body { rows: [{ erfNumber, ... }] }
 *   Output: { jobId, status, rowCount, errorRows, resultLayerId }; 400/401/429/500 JSON errors.
 *
 * CHANGE NOTES:
 *   - 2026-11-06: New file. CSV import MVP behind requireAuth().
 *   - Geometry validation uses @turf helpers; null-island [0,0] rejected.
 *   - Writes to /imported_geojson (tenant-scoped, ownerId enforced).
 *   - Max 500 rows per import; 100 fields max per row.
 *
 * AI AGENT NOTES:
 *   - Never accept caller-supplied tenantId/ownerId; derive from
 *     verified identity (req.auth.identity).
 *   - Reject null-island and out-of-range coordinates before write.
 *   - Job results are stored in-memory only (MVP); for production
 *     consider a /jobs collection entry so status survives restarts.
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { FieldValue } from 'firebase-admin/firestore';
import { point } from '@turf/helpers';
import { SpatialComputationService } from '../../services/SpatialComputationService.ts';

const MAX_ROWS_PER_IMPORT = 500;
const MAX_FIELDS_PER_ROW = 100;
const JOB_TTL_MS = 30 * 60 * 1000; // 30 minutes

interface ImportJob {
  jobId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  rowCount: number;
  processedRows: number;
  errorRows: Array<{ row: number; field: string | null; reason: string }>;
  resultLayerId: string | null;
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

const isNullIsland = ([lng, lat]: [number, number]): boolean => lng === 0 && lat === 0;

const isValidLngLat = ([lng, lat]: [number, number]): boolean =>
  Number.isFinite(lng) &&
  Number.isFinite(lat) &&
  !Number.isNaN(lng) &&
  !Number.isNaN(lat) &&
  lng >= -180 &&
  lng <= 180 &&
  lat >= -90 &&
  lat <= 90 &&
  !isNullIsland([lng, lat]);

/** Minimal WKT point parser: "POINT (lng lat)" or "POINT(lat lng)" handled as lng-first. */
const parseWktPoint = (wkt: string): { lng: number; lat: number } | null => {
  const m = wkt.trim().match(/^POINT\s*\(\s*([-\d.]+)\s+([-\d.]+)\s*\)$/i);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  // WKT convention is (lng lat) for our boundary; accept either order if one is clearly lat.
  if (isValidLngLat([a, b])) return { lng: a, lat: b };
  if (isValidLngLat([b, a])) return { lng: b, lat: a };
  return null;
};

const parseGeoJSONGeometry = (raw: string): GeoJSON.Geometry | null => {
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.type && parsed?.coordinates) return parsed as GeoJSON.Geometry;
  } catch {
    // not JSON
  }
  return null;
};

export interface ImportRouteDependencies {
  getDb: () => import('firebase-admin/firestore').Firestore | null;
  adminApp: { auth: () => { verifyIdToken: (token: string) => Promise<any> } };
}

export function createImportRouter(deps: ImportRouteDependencies): Router {
  const router = Router();

  const csvSchema = z.object({
    rows: z
      .array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])))
      .min(1)
      .max(MAX_ROWS_PER_IMPORT),
  });

  // POST /api/import/csv — validate rows and persist valid parcels.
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

    const { identity } = (req as any).auth;
    const callerUid = identity.uid;
    const callerTenantId = identity.tenantId;

    const { rows } = parse.data;
    const jobId = `import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const job: ImportJob = {
      jobId,
      status: 'running',
      rowCount: rows.length,
      processedRows: 0,
      errorRows: [],
      resultLayerId: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    importJobs.set(jobId, job);

    // ---- Phase 1: validate every row (no Firestore needed) ----
    const validParcels: Array<{
      id: string;
      geojson: GeoJSON.FeatureCollection;
      ownerId: string;
      tenantId: string;
    }> = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowNum = i + 1;
      const objKeys = Object.keys(row);
      if (objKeys.length > MAX_FIELDS_PER_ROW) {
        job.errorRows.push({
          row: rowNum,
          field: null,
          reason: `Too many fields (max ${MAX_FIELDS_PER_ROW})`,
        });
        job.processedRows++;
        continue;
      }

      const erfNumber = String(
        row.erfNumber || row.erf_no || row.ERF_NUMBER || row.id || ''
      ).trim();
      if (!erfNumber) {
        job.errorRows.push({ row: rowNum, field: 'erfNumber', reason: 'Missing erfNumber / id' });
        job.processedRows++;
        continue;
      }

      let geometry: GeoJSON.Geometry | null;
      const wktRaw = row.wkt || row.geometry_wkt || row.wkt_geometry;
      const geojsonRaw = row.geojson || row.geometry || row.geom;
      if (wktRaw && typeof wktRaw === 'string') {
        const pt = parseWktPoint(wktRaw);
        if (!pt) {
          job.errorRows.push({
            row: rowNum,
            field: 'wkt',
            reason: 'Invalid WKT point; expected POINT(lng lat)',
          });
          job.processedRows++;
          continue;
        }
        if (!isValidLngLat([pt.lng, pt.lat])) {
          job.errorRows.push({
            row: rowNum,
            field: 'wkt',
            reason: 'Coordinate out of range or null-island [0,0]',
          });
          job.processedRows++;
          continue;
        }
        geometry = point([pt.lng, pt.lat]).geometry;
      } else if (geojsonRaw && typeof geojsonRaw === 'string') {
        const geom = parseGeoJSONGeometry(geojsonRaw);
        if (!geom) {
          job.errorRows.push({ row: rowNum, field: 'geojson', reason: 'Invalid GeoJSON geometry' });
          job.processedRows++;
          continue;
        }
        // Validate coordinate ranges recursively.
        let bad = false;
        if ((geom as any).coordinates) {
          coordEach(geom, (coord) => {
            if (!isValidLngLat(coord as [number, number])) bad = true;
          });
        }
        if (bad) {
          job.errorRows.push({
            row: rowNum,
            field: 'geojson',
            reason: 'Coordinate out of range or null-island [0,0]',
          });
          job.processedRows++;
          continue;
        }
        geometry = geom;
      } else {
        job.errorRows.push({
          row: rowNum,
          field: 'geometry',
          reason: 'Missing wkt or geojson geometry field',
        });
        job.processedRows++;
        continue;
      }

      // Turf validity check via SpatialComputationService.
      const topo = SpatialComputationService.validateGeometry(geometry);
      if (!topo.isValid) {
        job.errorRows.push({
          row: rowNum,
          field: 'geometry',
          reason: topo.errorReason || 'Invalid geometry (self-intersecting or malformed)',
        });
        job.processedRows++;
        continue;
      }

      const props: Record<string, unknown> = {};
      for (const k of objKeys) {
        if (
          k === 'wkt' ||
          k === 'geojson' ||
          k === 'geometry' ||
          k === 'geom' ||
          k === 'geometry_wkt'
        )
          continue;
        props[k] = row[k];
      }
      props.erfNumber = erfNumber;

      validParcels.push({
        id: `import-${erfNumber}-${rowNum}`,
        geojson: {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', id: erfNumber, geometry, properties: props }],
        },
        ownerId: callerUid,
        tenantId: callerTenantId || callerUid,
      });

      job.processedRows++;
      job.updatedAt = Date.now();
    }

    // ---- Phase 2: persist valid parcels (needs Firestore) ----
    const db = deps.getDb();
    if (!deps.adminApp || !db) {
      // Persistence unavailable, but validation is complete. Return results
      // without a resultLayerId so clients can still surface error rows.
      job.status = job.errorRows.length > 0 && validParcels.length === 0 ? 'failed' : 'completed';
      job.updatedAt = Date.now();
      return res.json({
        jobId,
        status: job.status,
        rowCount: job.rowCount,
        processedRows: job.processedRows,
        errorRows: job.errorRows,
        resultLayerId: null,
        warning: 'Persistence unavailable; rows validated but not written.',
      });
    }

    try {
      const layerId = `import-layer-${jobId}`;
      if (validParcels.length > 0) {
        const allFeatures = validParcels.flatMap((p) => p.geojson.features);
        const layerDocRef = db.collection('imported_geojson').doc(layerId);

        // Write all feature subcollection documents before creating the parent
        // layer document so live snapshot listeners never read a partial layer.
        const BATCH_LIMIT = 450;
        for (let offset = 0; offset < allFeatures.length; offset += BATCH_LIMIT) {
          const chunk = allFeatures.slice(offset, offset + BATCH_LIMIT);
          const batch = db.batch();
          chunk.forEach((f, localIdx) => {
            const idx = offset + localIdx;
            batch.set(layerDocRef.collection('features').doc(`f-${idx}`), {
              id: `f-${idx}`,
              feature: f,
              createdAt: FieldValue.serverTimestamp(),
            });
          });
          await batch.commit();
        }

        await layerDocRef.set({
          id: layerId,
          ownerId: callerUid,
          tenantId: callerTenantId || callerUid,
          title: `CSV import ${new Date().toISOString().slice(0, 10)}`,
          description: `Imported ${validParcels.length} parcel(s) from CSV`,
          source: 'csv-import',
          jobId,
          featureCount: allFeatures.length,
          status: 'processed',
          featuresReady: true,
          featuresVersion: 1,
          featuresUpdatedAt: FieldValue.serverTimestamp(),
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        job.resultLayerId = layerId;
      }

      job.status = job.errorRows.length > 0 && validParcels.length === 0 ? 'failed' : 'completed';
      job.updatedAt = Date.now();

      return res.json({
        jobId,
        status: job.status,
        rowCount: job.rowCount,
        errorRows: job.errorRows,
        resultLayerId: job.resultLayerId,
      });
    } catch (err: any) {
      job.status = 'failed';
      job.updatedAt = Date.now();
      console.error('[IMPORT_CSV] Fatal:', err.message);
      return res.status(500).json({
        error: { code: 'IMPORT_FAILED', message: 'Import failed', details: err.message },
      });
    }
  });

  // GET /api/import/:jobId/status — poll import progress.
  router.get('/api/import/:jobId/status', async (req: Request, res: Response) => {
    const { jobId } = req.params;
    const job = importJobs.get(Array.isArray(jobId) ? jobId[0] : jobId);
    if (!job) {
      return res
        .status(404)
        .json({ error: { code: 'NOT_FOUND', message: 'Import job not found' } });
    }
    return res.json({
      jobId,
      status: job.status,
      rowCount: job.rowCount,
      processedRows: job.processedRows,
      errorRows: job.errorRows,
      resultLayerId: job.resultLayerId,
    });
  });

  return router;
}

/** Walk every coordinate in a geometry and apply a predicate (returns true to mark bad). */
function coordEach(geom: any, fn: (coord: number[]) => void): void {
  const type = geom?.type;
  const coords = geom?.coordinates;
  if (!coords) return;
  const walk = (c: any) => {
    if (Array.isArray(c) && typeof c[0] === 'number') fn(c);
    else if (Array.isArray(c)) c.forEach(walk);
  };
  walk(coords);
}
