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
 *     matched parcels to /imported_geojson with ownerId + tenantId,
 *     and persist job metadata + chunked enrichedRows to /import_jobs.
 *   - GET /api/import/history: tenant-scoped list of past import jobs
 *     ordered by creation time descending.
 *   - GET /api/import/:jobId/status: tenant-scoped poll for live
 *     batch progress with Firestore fallback after restarts/TTL eviction.
 *     Supports `?view=summary` to return compact metadata with at most 1
 *     Firestore read (skipping the `rows` subcollection).
 *   - GET /api/import/:jobId/rows: tenant-scoped paginated row retrieval
 *     (`cursor`, `limit`, `status`) reading only required chunks.
 *   - GET /api/import/:jobId/export.csv: tenant-scoped streaming RFC4180
 *     UTF-8 BOM CSV export (`errorsOnly`) byte-equivalent to
 *     buildEnrichedImportCsvContent.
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
 *   - Per-router in-memory job cache backed by Firestore `import_jobs`
 *     (parent metadata + chunked `rows` subcollection).
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response)
 *   - zod (z) for request validation
 *   - firebase-admin/firestore (FieldValue)
 *   - ../services/csvEnrichmentService.ts (bounded-concurrency enrichment)
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated POST body { rows, columnMapping?, fileName?, async? }
 *   Output: { jobId, status, rowCount, processedRows, matchedCount,
 *     ambiguousCount, failedCount, errorRows, enrichedRows, resultLayerId,
 *     columnMapping, fileName, createdAt, updatedAt }
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added `?view=summary` to GET /api/import/:jobId/status
 *     (skipping Firestore `rows` subcollection reads on summary cache misses),
 *     cached terminal hydrated Firestore jobs in a per-router read-through
 *     cache, added paginated GET /api/import/:jobId/rows and streaming
 *     GET /api/import/:jobId/export.csv, and stripped unused
 *     geometry.coordinates from persisted/serialized enrichedRows while
 *     preserving full GeoJSON geometries in imported_geojson/{layerId}/features.
 *   - 2026-12-29: Replaced process-local stagedGisUploads and importJobs Maps with
 *     tenant-scoped Firestore collections (gis_staged_uploads with chunked payloads
 *     and import_jobs) with TTL expiration, fixed executeGisImportJob adminApp check,
 *     and linked /api/import/gis/normalize enrichment to update the existing overlay-* layer.
 *   - 2026-12-24: Persisted tenant-scoped import jobs in Firestore
 *     `import_jobs` with chunked `rows` subcollection, added
 *     GET /api/import/history, and added Firestore fallback to
 *     GET /api/import/:jobId/status.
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

import { once } from 'node:events';
import { Router, Request, Response, NextFunction } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import type { App } from 'firebase-admin/app';
import { FieldValue } from 'firebase-admin/firestore';
import {
  enrichCsvBatch,
  enrichGisFeaturesBatch,
  type CsvEnrichmentDeps,
  type CsvRowRecord,
  type EnrichedRowResult,
  type ImportColumnMapping,
} from '../services/csvEnrichmentService.ts';
import { toFirestoreTimestampMillis } from '../../lib/firestoreUtils.ts';
import {
  ENRICHED_IMPORT_CSV_BOM,
  formatEnrichedImportCsvDataRow,
  formatEnrichedImportCsvHeaderRow,
} from '../../utils/enrichedImportCsv.ts';
import {
  GisUploadValidationError,
  MAX_COMPRESSED_UPLOAD_BYTES,
  parseAndNormalizeGisUpload,
  type GisCrsInfo,
  type GisInvalidFeature,
  type NormalizedGisFeature,
  type SupportedGisFormat,
} from '../services/gisUploadService.ts';

const MAX_ROWS_PER_IMPORT = 500;
const FIRESTORE_BATCH_LIMIT = 400;
const IMPORT_JOB_ROWS_PER_CHUNK = 50;
const IMPORT_JOB_CHUNK_MAX_BYTES = 200_000;
const STAGED_UPLOAD_COLLECTION = 'gis_staged_uploads';
const STAGED_UPLOAD_FEATURES_PER_CHUNK = 100;
const STAGED_UPLOAD_CHUNK_MAX_BYTES = 200_000;
const MAX_PARENT_ERROR_ROWS = 500;
const DEFAULT_HISTORY_LIMIT = 20;
const MAX_HISTORY_LIMIT = 50;
const DEFAULT_ROWS_PAGE_LIMIT = 50;
const MAX_ROWS_PAGE_LIMIT = 200;
const JOB_TTL_MS = 30 * 60 * 1000; // 30 minutes
const STAGED_UPLOAD_TTL_MS = 15 * 60 * 1000; // 15 minutes

interface ImportErrorRow {
  row: number;
  field: string | null;
  reason: string;
  status?: 'failed' | 'ambiguous';
}

interface CompactGeometryMeta {
  type: GeoJSON.Geometry['type'];
}

type CompactEnrichedRow = Omit<EnrichedRowResult, 'geometry'> & {
  geometry: CompactGeometryMeta | null;
};

type RowStatusFilter = 'all' | 'matched' | 'ambiguous' | 'failed' | 'errors';

type RowsPageCursor =
  | { mode: 'memory'; index: number }
  | { mode: 'chunk'; chunkIndex: number; rowOffset: number };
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
  enrichedRows: CompactEnrichedRow[];
  originalHeaders: string[];
  rowChunkCount: number;
  resultLayerId: string | null;
  warning: string | null;
  columnMapping: ImportColumnMapping | null;
  fileName: string | null;
  createdAt: number;
  updatedAt: number;
  cachedAt?: number;
  expiresAtMs?: number | null;
}

export interface ImportRouteDependencies {
  getDb: () => import('firebase-admin/firestore').Firestore | null;
  getAdminApp: () => App | null;
  adminApp?: App | null;
  enrichmentDeps?: CsvEnrichmentDeps;
  gisUploadRateLimitMax?: number;
  stagedUploadTtlMs?: number;
  jobTtlMs?: number;
}

interface StagedGisUpload {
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

function normalizeColumnMapping(mapping: ImportColumnMapping | null | undefined): ImportColumnMapping | null {
  if (!mapping) return null;
  const cleaned: ImportColumnMapping = {};
  if (mapping.streetAddress) cleaned.streetAddress = mapping.streetAddress;
  if (mapping.erfNumber) cleaned.erfNumber = mapping.erfNumber;
  if (mapping.suburb) cleaned.suburb = mapping.suburb;
  if (mapping.latitude) cleaned.latitude = mapping.latitude;
  if (mapping.longitude) cleaned.longitude = mapping.longitude;
  if (mapping.wkt) cleaned.wkt = mapping.wkt;
  if (mapping.geojson) cleaned.geojson = mapping.geojson;
  return Object.keys(cleaned).length > 0 ? cleaned : null;
}

function compactEnrichedRow(row: EnrichedRowResult | CompactEnrichedRow): CompactEnrichedRow {
  return {
    ...row,
    geometry: row.geometry?.type ? { type: row.geometry.type } : null,
  };
}

function extractOriginalHeaders(rows: ReadonlyArray<{ originalRow?: Record<string, unknown> }>): string[] {
  for (const row of rows) {
    if (row.originalRow && typeof row.originalRow === 'object') {
      const keys = Object.keys(row.originalRow);
      if (keys.length > 0) return keys;
    }
  }
  return [];
}

function parseRowStatusFilter(raw: unknown): RowStatusFilter | null {
  if (raw === undefined || raw === null || raw === '') return 'all';
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === 'all' ||
    normalized === 'matched' ||
    normalized === 'ambiguous' ||
    normalized === 'failed' ||
    normalized === 'errors'
  ) {
    return normalized;
  }
  return null;
}

function matchesRowStatusFilter(row: { status: string }, filter: RowStatusFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'errors') return row.status === 'ambiguous' || row.status === 'failed';
  return row.status === filter;
}

function getTotalCountForFilter(
  job: Pick<ImportJob, 'rowCount' | 'matchedCount' | 'ambiguousCount' | 'failedCount'>,
  filter: RowStatusFilter,
): number {
  switch (filter) {
    case 'matched':
      return job.matchedCount;
    case 'ambiguous':
      return job.ambiguousCount;
    case 'failed':
      return job.failedCount;
    case 'errors':
      return job.ambiguousCount + job.failedCount;
    default:
      return job.rowCount;
  }
}

function encodeRowsCursor(cursor: RowsPageCursor): string {
  const payload =
    cursor.mode === 'memory'
      ? { m: cursor.index }
      : { c: cursor.chunkIndex, o: cursor.rowOffset };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeRowsCursor(raw: string): RowsPageCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (
      typeof parsed.c === 'number' &&
      Number.isInteger(parsed.c) &&
      parsed.c >= 0 &&
      typeof parsed.o === 'number' &&
      Number.isInteger(parsed.o) &&
      parsed.o >= 0
    ) {
      return { mode: 'chunk', chunkIndex: parsed.c, rowOffset: parsed.o };
    }
    if (typeof parsed.m === 'number' && Number.isInteger(parsed.m) && parsed.m >= 0) {
      return { mode: 'memory', index: parsed.m };
    }
    return null;
  } catch {
    return null;
  }
}

function parseChunkRows(chunkData: { rowsJson?: unknown; rows?: unknown } | undefined): CompactEnrichedRow[] {
  if (typeof chunkData?.rowsJson === 'string') {
    try {
      const parsed = JSON.parse(chunkData.rowsJson) as Array<EnrichedRowResult | CompactEnrichedRow>;
      return Array.isArray(parsed) ? parsed.map(compactEnrichedRow) : [];
    } catch {
      return [];
    }
  }
  if (Array.isArray(chunkData?.rows)) {
    return (chunkData.rows as Array<EnrichedRowResult | CompactEnrichedRow>).map(compactEnrichedRow);
  }
  return [];
}
function chunkJsonItems<T>(items: T[], maxItemsPerChunk: number, maxChunkBytes: number): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = 2; // "[]"

  for (const item of items) {
    const itemBytes = Buffer.byteLength(JSON.stringify(item), 'utf8') + 1;
    if (
      current.length > 0 &&
      (current.length >= maxItemsPerChunk || currentBytes + itemBytes > maxChunkBytes)
    ) {
      chunks.push(current);
      current = [];
      currentBytes = 2;
    }
    current.push(item);
    currentBytes += itemBytes;
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

function chunkEnrichedRows(rows: Array<EnrichedRowResult | CompactEnrichedRow>): CompactEnrichedRow[][] {
  return chunkJsonItems(rows.map(compactEnrichedRow), IMPORT_JOB_ROWS_PER_CHUNK, IMPORT_JOB_CHUNK_MAX_BYTES);
}

function buildFeatureFromEnrichedRow(result: EnrichedRowResult): GeoJSON.Feature | null {
  if (result.status !== 'matched' || !result.geometry) return null;

  const props: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(result.originalRow)) {
    const lower = k.toLowerCase();
    if (lower === 'wkt' || lower === 'geojson' || lower === 'geometry' || lower === 'geom' || lower === 'geometry_wkt' || lower === 'wkt_geometry') {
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
    columnMapping: job.columnMapping,
    fileName: job.fileName,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.warning ? { warning: job.warning } : {}),
  };
}

function serializeJobSummary(job: Pick<
  ImportJob,
  | 'jobId'
  | 'status'
  | 'rowCount'
  | 'processedRows'
  | 'matchedCount'
  | 'ambiguousCount'
  | 'failedCount'
  | 'resultLayerId'
  | 'columnMapping'
  | 'fileName'
  | 'warning'
  | 'createdAt'
  | 'updatedAt'
>) {
  return {
    jobId: job.jobId,
    status: job.status,
    rowCount: job.rowCount,
    processedRows: job.processedRows,
    matchedCount: job.matchedCount,
    ambiguousCount: job.ambiguousCount,
    failedCount: job.failedCount,
    resultLayerId: job.resultLayerId,
    fileName: job.fileName,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.columnMapping ? { columnMapping: job.columnMapping } : {}),
    ...(job.warning ? { warning: job.warning } : {}),
  };
}

function hydrateJobFromDoc(
  docId: string,
  data: Record<string, unknown>,
  enrichedRows: CompactEnrichedRow[],
): ImportJob {
  const statusRaw = typeof data.status === 'string' ? data.status : 'completed';
  const status: ImportJob['status'] =
    statusRaw === 'queued' || statusRaw === 'running' || statusRaw === 'completed' || statusRaw === 'failed'
      ? statusRaw
      : 'completed';
  const createdAt = toFirestoreTimestampMillis(data.createdAt, { allowString: true }) ?? 0;
  const updatedAt = toFirestoreTimestampMillis(data.updatedAt, { allowString: true }) ?? createdAt;
  const errorRows = Array.isArray(data.errorRows) ? (data.errorRows as ImportErrorRow[]) : [];
  const originalHeaders = Array.isArray(data.originalHeaders)
    ? data.originalHeaders.filter((h): h is string => typeof h === 'string')
    : extractOriginalHeaders(enrichedRows);
  const rowChunkCount =
    typeof data.rowChunkCount === 'number' && Number.isInteger(data.rowChunkCount) && data.rowChunkCount >= 0
      ? data.rowChunkCount
      : 0;

  return {
    jobId: typeof data.jobId === 'string' ? data.jobId : docId,
    ownerId: typeof data.ownerId === 'string' ? data.ownerId : '',
    tenantId: typeof data.tenantId === 'string' ? data.tenantId : '',
    status,
    rowCount: typeof data.rowCount === 'number' ? data.rowCount : enrichedRows.length,
    processedRows: typeof data.processedRows === 'number' ? data.processedRows : enrichedRows.length,
    matchedCount: typeof data.matchedCount === 'number' ? data.matchedCount : 0,
    ambiguousCount: typeof data.ambiguousCount === 'number' ? data.ambiguousCount : 0,
    failedCount: typeof data.failedCount === 'number' ? data.failedCount : 0,
    errorRows,
    enrichedRows,
    originalHeaders,
    rowChunkCount,
    resultLayerId: typeof data.resultLayerId === 'string' ? data.resultLayerId : null,
    warning: typeof data.warning === 'string' ? data.warning : null,
    columnMapping: normalizeColumnMapping(data.columnMapping as ImportColumnMapping | null | undefined),
    fileName: typeof data.fileName === 'string' ? data.fileName : null,
    createdAt,
    updatedAt,
  };
}

function extractExpiresAtMs(data: Record<string, unknown>): number | null {
  if (typeof data.expiresAtMs === 'number' && Number.isFinite(data.expiresAtMs)) {
    return data.expiresAtMs;
  }
  return toFirestoreTimestampMillis(data.expiresAt, { allowString: true });
}

async function persistStagedGisUploadToFirestore(
  db: import('firebase-admin/firestore').Firestore,
  staged: StagedGisUpload,
  ttlMs: number,
): Promise<void> {
  const uploadDocRef = db.collection(STAGED_UPLOAD_COLLECTION).doc(staged.uploadId);
  const expiresAtMs = staged.createdAt + ttlMs;
  const expiresAt = new Date(expiresAtMs);

  const featureChunks = chunkJsonItems(
    staged.features,
    STAGED_UPLOAD_FEATURES_PER_CHUNK,
    STAGED_UPLOAD_CHUNK_MAX_BYTES,
  );
  const invalidChunks = chunkJsonItems(
    staged.invalidFeatures,
    STAGED_UPLOAD_FEATURES_PER_CHUNK,
    STAGED_UPLOAD_CHUNK_MAX_BYTES,
  );

  type ChunkWrite = { docId: string; payload: Record<string, unknown> };
  const chunkWrites: ChunkWrite[] = [];

  featureChunks.forEach((chunkFeatures, chunkIndex) => {
    chunkWrites.push({
      docId: `feature-chunk-${chunkIndex}`,
      payload: {
        kind: 'features',
        chunkIndex,
        featureCount: chunkFeatures.length,
        ownerId: staged.ownerId,
        tenantId: staged.tenantId,
        featuresJson: JSON.stringify(chunkFeatures),
        createdAt: FieldValue.serverTimestamp(),
        expiresAt,
        expiresAtMs,
      },
    });
  });

  invalidChunks.forEach((chunkInvalid, chunkIndex) => {
    chunkWrites.push({
      docId: `invalid-chunk-${chunkIndex}`,
      payload: {
        kind: 'invalid',
        chunkIndex,
        invalidCount: chunkInvalid.length,
        ownerId: staged.ownerId,
        tenantId: staged.tenantId,
        invalidFeaturesJson: JSON.stringify(chunkInvalid),
        createdAt: FieldValue.serverTimestamp(),
        expiresAt,
        expiresAtMs,
      },
    });
  });

  // Write chunk subcollection documents first so readers never observe a partial staged upload.
  for (let start = 0; start < chunkWrites.length; start += FIRESTORE_BATCH_LIMIT) {
    const slice = chunkWrites.slice(start, start + FIRESTORE_BATCH_LIMIT);
    const batch = db.batch();
    for (const item of slice) {
      batch.set(uploadDocRef.collection('chunks').doc(item.docId), item.payload);
    }
    await batch.commit();
  }

  await uploadDocRef.set({
    uploadId: staged.uploadId,
    ownerId: staged.ownerId,
    tenantId: staged.tenantId,
    fileName: staged.fileName,
    format: staged.format,
    crs: staged.crs,
    totalFeatureCount: staged.totalFeatureCount,
    featureChunkCount: featureChunks.length,
    invalidChunkCount: invalidChunks.length,
    createdAt: staged.createdAt,
    expiresAt,
    expiresAtMs,
    createdAtServer: FieldValue.serverTimestamp(),
  });
}

async function deleteStagedGisUploadFromFirestore(
  db: import('firebase-admin/firestore').Firestore,
  uploadId: string,
  chunkIds?: string[],
): Promise<void> {
  try {
    const uploadDocRef = db.collection(STAGED_UPLOAD_COLLECTION).doc(uploadId);
    let idsToDelete = chunkIds;
    if (!idsToDelete) {
      const chunksCol = uploadDocRef.collection('chunks');
      if (typeof chunksCol.get === 'function') {
        const snap = await chunksCol.get();
        idsToDelete = snap.docs.map((d) => d.id);
      } else {
        idsToDelete = [];
      }
    }

    for (let start = 0; start < idsToDelete.length; start += FIRESTORE_BATCH_LIMIT) {
      const slice = idsToDelete.slice(start, start + FIRESTORE_BATCH_LIMIT);
      const batch = db.batch();
      if (typeof batch.delete === 'function') {
        for (const chunkId of slice) {
          batch.delete(uploadDocRef.collection('chunks').doc(chunkId));
        }
        await batch.commit();
      } else {
        for (const chunkId of slice) {
          const chunkRef = uploadDocRef.collection('chunks').doc(chunkId);
          if (typeof chunkRef.delete === 'function') {
            await chunkRef.delete();
          }
        }
      }
    }

    if (typeof uploadDocRef.delete === 'function') {
      await uploadDocRef.delete();
    }
  } catch (err: unknown) {
    console.warn(
      '[IMPORT_GIS_STAGING] Best-effort staged upload cleanup failed:',
      err instanceof Error ? err.message : 'unknown',
    );
  }
}

async function loadStagedGisUploadFromFirestore(
  db: import('firebase-admin/firestore').Firestore,
  uploadId: string,
  callerTenantId: string,
): Promise<{ staged: StagedGisUpload; chunkIds: string[] } | null> {
  const uploadDocRef = db.collection(STAGED_UPLOAD_COLLECTION).doc(uploadId);
  if (typeof uploadDocRef.get !== 'function') return null;
  const snap = await uploadDocRef.get();
  if (!snap.exists) return null;

  const data = (snap.data() ?? {}) as Record<string, unknown>;
  if (typeof data.tenantId !== 'string' || data.tenantId !== callerTenantId) {
    return null;
  }

  const expiresAtMs = extractExpiresAtMs(data);
  if (expiresAtMs !== null && expiresAtMs <= Date.now()) {
    await deleteStagedGisUploadFromFirestore(db, uploadId);
    return null;
  }

  const featureChunks: Array<{ index: number; items: NormalizedGisFeature[] }> = [];
  const invalidChunks: Array<{ index: number; items: GisInvalidFeature[] }> = [];
  const chunkIds: string[] = [];

  const chunksCol = uploadDocRef.collection('chunks');
  if (typeof chunksCol.get === 'function') {
    const chunksSnap = await chunksCol.get();
    for (const chunkDoc of chunksSnap.docs) {
      chunkIds.push(chunkDoc.id);
      const chunkData = (chunkDoc.data() ?? {}) as Record<string, unknown>;
      const chunkIndex = Number(chunkData.chunkIndex ?? 0);
      if (chunkData.kind === 'invalid' || typeof chunkData.invalidFeaturesJson === 'string') {
        if (typeof chunkData.invalidFeaturesJson === 'string') {
          try {
            const parsed = JSON.parse(chunkData.invalidFeaturesJson) as GisInvalidFeature[];
            if (Array.isArray(parsed)) invalidChunks.push({ index: chunkIndex, items: parsed });
          } catch {
            // Skip malformed chunk JSON
          }
        }
      } else if (typeof chunkData.featuresJson === 'string') {
        try {
          const parsed = JSON.parse(chunkData.featuresJson) as NormalizedGisFeature[];
          if (Array.isArray(parsed)) featureChunks.push({ index: chunkIndex, items: parsed });
        } catch {
          // Skip malformed chunk JSON
        }
      }
    }
  }

  featureChunks.sort((a, b) => a.index - b.index);
  invalidChunks.sort((a, b) => a.index - b.index);

  const features = featureChunks.flatMap((c) => c.items);
  const invalidFeatures = invalidChunks.flatMap((c) => c.items);
  const createdAt = toFirestoreTimestampMillis(data.createdAt, { allowString: true }) ?? 0;

  return {
    chunkIds,
    staged: {
      uploadId: typeof data.uploadId === 'string' ? data.uploadId : snap.id,
      ownerId: typeof data.ownerId === 'string' ? data.ownerId : '',
      tenantId: data.tenantId,
      fileName: typeof data.fileName === 'string' ? data.fileName : 'upload.geojson',
      format: (typeof data.format === 'string' ? data.format : 'geojson') as SupportedGisFormat,
      crs: (data.crs as GisCrsInfo) ?? {
        name: 'WGS 84 (EPSG:4326)',
        epsg: 'EPSG:4326',
        reprojected: false,
        southOriented: false,
      },
      totalFeatureCount:
        typeof data.totalFeatureCount === 'number'
          ? data.totalFeatureCount
          : features.length + invalidFeatures.length,
      features,
      invalidFeatures,
      createdAt,
    },
  };
}

async function persistImportJobToFirestore(
  db: import('firebase-admin/firestore').Firestore,
  job: ImportJob,
  ttlMs: number = JOB_TTL_MS,
): Promise<void> {
  const jobDocRef = db.collection('import_jobs').doc(job.jobId);
  const chunks = chunkEnrichedRows(job.enrichedRows);
  job.rowChunkCount = chunks.length;
  const expiresAtMs = job.updatedAt + ttlMs;
  const expiresAt = new Date(expiresAtMs);

  // Persist chunked rows subcollection first so readers never see a parent doc with missing chunks.
  for (let start = 0; start < chunks.length; start += FIRESTORE_BATCH_LIMIT) {
    const slice = chunks.slice(start, start + FIRESTORE_BATCH_LIMIT);
    const batch = db.batch();
    slice.forEach((chunkRows, offset) => {
      const chunkIndex = start + offset;
      batch.set(jobDocRef.collection('rows').doc(`chunk-${chunkIndex}`), {
        chunkIndex,
        rowCount: chunkRows.length,
        ownerId: job.ownerId,
        tenantId: job.tenantId,
        rowsJson: JSON.stringify(chunkRows),
        createdAt: FieldValue.serverTimestamp(),
        expiresAt,
        expiresAtMs,
      });
    });
    await batch.commit();
  }

  await jobDocRef.set({
    jobId: job.jobId,
    ownerId: job.ownerId,
    tenantId: job.tenantId,
    status: job.status,
    rowCount: job.rowCount,
    processedRows: job.processedRows,
    matchedCount: job.matchedCount,
    ambiguousCount: job.ambiguousCount,
    failedCount: job.failedCount,
    errorRows: job.errorRows.slice(0, MAX_PARENT_ERROR_ROWS),
    originalHeaders: job.originalHeaders,
    resultLayerId: job.resultLayerId ?? null,
    warning: job.warning ?? null,
    columnMapping: job.columnMapping ?? null,
    fileName: job.fileName ?? null,
    rowChunkCount: chunks.length,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    expiresAt,
    expiresAtMs,
    createdAtServer: FieldValue.serverTimestamp(),
    updatedAtServer: FieldValue.serverTimestamp(),
  });
}

async function loadImportJobFromFirestore(
  db: import('firebase-admin/firestore').Firestore,
  jobId: string,
  callerTenantId: string,
  options?: { includeRows?: boolean },
): Promise<ImportJob | null> {
  const includeRows = options?.includeRows !== false;
  const jobDocRef = db.collection('import_jobs').doc(jobId);
  if (typeof jobDocRef.get !== 'function') return null;
  const snap = await jobDocRef.get();
  if (!snap.exists) return null;
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  if (typeof data.tenantId !== 'string' || data.tenantId !== callerTenantId) {
    return null;
  }

  const expiresAtMs = extractExpiresAtMs(data);
  if (expiresAtMs !== null && expiresAtMs <= Date.now()) {
    return null;
  }

  const enrichedRows: CompactEnrichedRow[] = [];
  if (includeRows) {
    const rowsCol = jobDocRef.collection('rows');
    if (typeof rowsCol.get === 'function') {
      const rowsSnap = await rowsCol.get();
      const sortedDocs = [...rowsSnap.docs].sort((a, b) => {
        const idxA = Number((a.data()?.chunkIndex as number | undefined) ?? 0);
        const idxB = Number((b.data()?.chunkIndex as number | undefined) ?? 0);
        return idxA - idxB;
      });
      for (const chunkDoc of sortedDocs) {
        const chunkData = chunkDoc.data() as { rowsJson?: unknown; rows?: unknown } | undefined;
        enrichedRows.push(...parseChunkRows(chunkData));
      }
    }
  }

  const hydrated = hydrateJobFromDoc(snap.id, data, enrichedRows);
  if (expiresAtMs !== null) {
    hydrated.expiresAtMs = expiresAtMs;
  }
  return hydrated;
}

interface PaginatedRowsResult {
  jobId: string;
  status: RowStatusFilter;
  rows: CompactEnrichedRow[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
  limit: number;
}

function paginateInMemoryRows(
  job: ImportJob,
  statusFilter: RowStatusFilter,
  limit: number,
  cursor: RowsPageCursor | null,
): PaginatedRowsResult {
  const startIndex = cursor?.mode === 'memory' ? cursor.index : 0;
  const rows: CompactEnrichedRow[] = [];
  let nextCursor: string | null = null;
  let hasMore = false;

  for (let i = startIndex; i < job.enrichedRows.length; i++) {
    const row = job.enrichedRows[i];
    if (!matchesRowStatusFilter(row, statusFilter)) continue;
    if (rows.length < limit) {
      rows.push(compactEnrichedRow(row));
    } else {
      hasMore = true;
      nextCursor = encodeRowsCursor({ mode: 'memory', index: i });
      break;
    }
  }

  return {
    jobId: job.jobId,
    status: statusFilter,
    rows,
    nextCursor,
    hasMore,
    totalCount: getTotalCountForFilter(job, statusFilter),
    limit,
  };
}

async function readSingleChunkFromFirestore(
  rowsCol: import('firebase-admin/firestore').CollectionReference,
  chunkIndex: number,
): Promise<{ exists: boolean; rows: CompactEnrichedRow[] } | null> {
  if (typeof rowsCol.doc !== 'function') return null;
  const chunkRef = rowsCol.doc(`chunk-${chunkIndex}`);
  if (typeof chunkRef.get !== 'function') return null;
  const chunkSnap = await chunkRef.get();
  if (!chunkSnap.exists) return { exists: false, rows: [] };
  const chunkData = chunkSnap.data() as { rowsJson?: unknown; rows?: unknown } | undefined;
  return { exists: true, rows: parseChunkRows(chunkData) };
}

async function loadImportJobRowsPageFromFirestore(
  db: import('firebase-admin/firestore').Firestore,
  jobId: string,
  callerTenantId: string,
  statusFilter: RowStatusFilter,
  limit: number,
  cursor: RowsPageCursor | null,
): Promise<PaginatedRowsResult | null> {
  const job = await loadImportJobFromFirestore(db, jobId, callerTenantId, { includeRows: false });
  if (!job) return null;

  const jobDocRef = db.collection('import_jobs').doc(jobId);
  const rowsCol = jobDocRef.collection('rows');
  const totalCount = getTotalCountForFilter(job, statusFilter);

  // Fast check: if we can read individual chunks by ID, avoid full-subcollection scans.
  const canReadSingleChunk = typeof rowsCol.doc === 'function' && typeof rowsCol.doc('chunk-0').get === 'function';
  if (!canReadSingleChunk) {
    const fullJob = await loadImportJobFromFirestore(db, jobId, callerTenantId, { includeRows: true });
    if (!fullJob) return null;
    return paginateInMemoryRows(fullJob, statusFilter, limit, cursor);
  }

  const maxChunks = job.rowChunkCount > 0 ? job.rowChunkCount : Number.MAX_SAFE_INTEGER;
  const rows: CompactEnrichedRow[] = [];
  let nextCursor: string | null = null;
  let hasMore = false;

  let chunkIndex = cursor?.mode === 'chunk' ? cursor.chunkIndex : 0;
  let rowOffset = cursor?.mode === 'chunk' ? cursor.rowOffset : 0;
  let remainingGlobalSkip = cursor?.mode === 'memory' ? cursor.index : 0;

  while (chunkIndex < maxChunks) {
    const chunkRes = await readSingleChunkFromFirestore(rowsCol, chunkIndex);
    if (!chunkRes || !chunkRes.exists) break;

    const chunkRows = chunkRes.rows;
    if (remainingGlobalSkip > 0) {
      if (remainingGlobalSkip >= chunkRows.length) {
        remainingGlobalSkip -= chunkRows.length;
        chunkIndex += 1;
        continue;
      }
      rowOffset = remainingGlobalSkip;
      remainingGlobalSkip = 0;
    }

    for (let idx = rowOffset; idx < chunkRows.length; idx++) {
      const row = chunkRows[idx];
      if (!matchesRowStatusFilter(row, statusFilter)) continue;

      if (rows.length < limit) {
        rows.push(row);
        // For unfiltered 'all' queries with known chunk count, we can determine hasMore
        // without reading the next chunk when the page fills up exactly at a chunk boundary.
        if (rows.length === limit && statusFilter === 'all' && job.rowChunkCount > 0) {
          if (idx + 1 < chunkRows.length) {
            hasMore = true;
            nextCursor = encodeRowsCursor({ mode: 'chunk', chunkIndex, rowOffset: idx + 1 });
            return { jobId: job.jobId, status: statusFilter, rows, nextCursor, hasMore, totalCount, limit };
          }
          if (chunkIndex + 1 < job.rowChunkCount) {
            hasMore = true;
            nextCursor = encodeRowsCursor({ mode: 'chunk', chunkIndex: chunkIndex + 1, rowOffset: 0 });
            return { jobId: job.jobId, status: statusFilter, rows, nextCursor, hasMore, totalCount, limit };
          }
          return { jobId: job.jobId, status: statusFilter, rows, nextCursor: null, hasMore: false, totalCount, limit };
        }
      } else {
        hasMore = true;
        nextCursor = encodeRowsCursor({ mode: 'chunk', chunkIndex, rowOffset: idx });
        return { jobId: job.jobId, status: statusFilter, rows, nextCursor, hasMore, totalCount, limit };
      }
    }

    chunkIndex += 1;
    rowOffset = 0;
  }

  return {
    jobId: job.jobId,
    status: statusFilter,
    rows,
    nextCursor,
    hasMore,
    totalCount,
    limit,
  };
}

async function writeChunkToResponse(res: Response, chunk: string): Promise<void> {
  if (!res.write(chunk)) {
    await once(res, 'drain');
  }
}

export function createImportRouter(deps: ImportRouteDependencies): Router {
  const router = Router();
  const jobTtlMs = deps.jobTtlMs ?? JOB_TTL_MS;
  const stagedUploadTtlMs = deps.stagedUploadTtlMs ?? STAGED_UPLOAD_TTL_MS;
  const hasAdminApp = (): boolean => Boolean(deps.getAdminApp() || deps.adminApp);
  const getPersistenceDb = (): import('firebase-admin/firestore').Firestore | null => {
    if (!hasAdminApp()) return null;
    return deps.getDb();
  };

  // Per-tenant upload rate limit for GIS archive uploads (keyed strictly by verified tenant/user).
  const gisUploadTenantLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: deps.gisUploadRateLimitMax ?? 20,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
      const authContext = (req as Request & { auth?: { identity?: { uid: string; tenantId?: string } } }).auth;
      return authContext?.identity?.tenantId || authContext?.identity?.uid || 'anonymous';
    },
    message: {
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many GIS uploads for this workspace. Please wait a minute and try again.',
      },
    },
    validate: false,
  });

  const gisMulter = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_COMPRESSED_UPLOAD_BYTES,
      files: 1,
      fields: 10,
    },
  });

  const handleSingleGisUpload = (req: Request, res: Response, next: NextFunction): void => {
    gisMulter.single('file')(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof multer.MulterError) {
        const message =
          err.code === 'LIMIT_FILE_SIZE'
            ? `File exceeds the maximum upload size of ${Math.round(MAX_COMPRESSED_UPLOAD_BYTES / (1024 * 1024))} MB.`
            : `Upload rejected: ${err.message}`;
        res.status(400).json({
          error: {
            code: err.code === 'LIMIT_FILE_SIZE' ? 'UPLOAD_TOO_LARGE' : 'UPLOAD_ERROR',
            message,
          },
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'File upload failed';
      res.status(400).json({ error: { code: 'UPLOAD_ERROR', message } });
    });
  };

  function releaseUploadedBuffer(req: Request): void {
    const file = req.file;
    if (file && Buffer.isBuffer(file.buffer)) {
      file.buffer.fill(0);
    }
    req.file = undefined;
  }

  // Read-through cache strictly for terminal (completed/failed) fully hydrated Firestore jobs.
  const hydratedJobCache = new Map<string, ImportJob>();

  // Evict expired terminal job cache entries periodically.
  setInterval(() => {
    const now = Date.now();
    for (const [jobId, job] of hydratedJobCache.entries()) {
      const lastActiveAt = job.cachedAt ?? job.updatedAt;
      const ttlExpired = now - lastActiveAt > jobTtlMs;
      const docExpired = job.expiresAtMs !== undefined && job.expiresAtMs !== null && job.expiresAtMs <= now;
      if (ttlExpired || docExpired) hydratedJobCache.delete(jobId);
    }
  }, 5 * 60 * 1000).unref();
  const csvSchema = z.object({
    rows: z
      .array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])))
      .min(1)
      .max(MAX_ROWS_PER_IMPORT),
    columnMapping: columnMappingSchema,
    fileName: z.string().max(200).optional(),
    async: z.boolean().optional(),
  });

  async function executeImportJob(
    job: ImportJob,
    rows: CsvRowRecord[],
    columnMapping: ImportColumnMapping | undefined,
  ): Promise<void> {
    // ---- Phase 1: enrich & validate every row with bounded concurrency ----
    const enrichedResults = await enrichCsvBatch(rows, columnMapping, deps.enrichmentDeps, (res) => {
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
    });

    // Sort errorRows by row number for deterministic reporting
    job.errorRows.sort((a, b) => a.row - b.row);

    const validFeatures = enrichedResults
      .map(buildFeatureFromEnrichedRow)
      .filter((f): f is GeoJSON.Feature => f !== null);

    // Strip unused geometry.coordinates from persisted/serialized rows while keeping full
    // GeoJSON geometries in validFeatures for imported_geojson/{layerId}/features.
    job.originalHeaders = extractOriginalHeaders(enrichedResults);
    job.enrichedRows = enrichedResults.map(compactEnrichedRow);

    // ---- Phase 2: persist matched parcels (tenant-scoped Firestore layer) ----
    const db = getPersistenceDb();
    if (!db) {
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

    // ---- Phase 3: persist tenant-scoped import job record + chunked rows ----
    try {
      await persistImportJobToFirestore(db, job, jobTtlMs);
    } catch (persistErr: unknown) {
      console.error('[IMPORT_CSV] Failed to persist import job history:', persistErr instanceof Error ? persistErr.message : 'unknown');
    }
  }

  // POST /api/import/csv — validate, enrich, and persist matched parcels.
  router.post('/api/import/csv', async (req: Request, res: Response) => {
    const parse = csvSchema.safeParse(req.body ?? {});
    if (!parse.success) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid import request', details: parse.error.issues },
      });
    }

    const authContext = (req as Request & { auth?: { identity?: { uid: string; tenantId?: string } } }).auth;
    const identity = authContext?.identity;
    if (!identity?.uid) {
      return res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Verified user identity is required for CSV imports' },
      });
    }

    const callerUid = identity.uid;
    const callerTenantId = identity.tenantId || callerUid;

    const { rows, columnMapping, fileName, async: runAsync } = parse.data;
    const jobId = `import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const now = Date.now();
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
      originalHeaders: Object.keys(rows[0] ?? {}),
      rowChunkCount: 0,
      resultLayerId: null,
      warning: null,
      columnMapping: normalizeColumnMapping(columnMapping),
      fileName: fileName?.trim() ? fileName.trim() : null,
      createdAt: now,
      updatedAt: now,
    };

    const initialDb = getPersistenceDb();
    if (initialDb) {
      try {
        await persistImportJobToFirestore(initialDb, job, jobTtlMs);
      } catch (persistErr: unknown) {
        console.error('[IMPORT_CSV] Failed to persist initial job status:', persistErr instanceof Error ? persistErr.message : 'unknown');
      }
    }

    if (runAsync) {
      void executeImportJob(job, rows, columnMapping).catch(async (err: unknown) => {
        const message = err instanceof Error ? err.message : 'Import failed';
        job.status = 'failed';
        job.warning = 'Import failed unexpectedly.';
        job.updatedAt = Date.now();
        console.error('[IMPORT_CSV] Async job failed:', message);
        const failDb = getPersistenceDb();
        if (failDb) {
          try {
            await persistImportJobToFirestore(failDb, job, jobTtlMs);
          } catch {
            // Ignore secondary failure while recording job failure
          }
        }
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
      const failDb = getPersistenceDb();
      if (failDb) {
        try {
          await persistImportJobToFirestore(failDb, job, jobTtlMs);
        } catch {
          // Ignore secondary failure while recording job failure
        }
      }
      console.error('[IMPORT_CSV] Fatal:', message);
      return res.status(500).json({
        error: { code: 'IMPORT_FAILED', message: 'Import failed' },
      });
    }
  });

  const gisEnrichSchema = z.object({
    uploadId: z.string().min(1).max(120),
    columnMapping: columnMappingSchema,
    fileName: z.string().max(200).optional(),
    async: z.boolean().optional(),
  });

  async function persistLayerFeaturesChunked(
    db: import('firebase-admin/firestore').Firestore,
    layerId: string,
    features: GeoJSON.Feature[],
    metadata: {
      ownerId: string;
      tenantId: string;
      title: string;
      description: string;
      source: string;
      jobId: string | null;
      sourceFormat?: string;
      sourceCrs?: string;
      featuresVersion?: number;
      enrichmentStatus?: 'running' | 'completed' | 'failed';
    },
  ): Promise<void> {
    const layerDocRef = db.collection('imported_geojson').doc(layerId);
    for (let start = 0; start < features.length; start += FIRESTORE_BATCH_LIMIT) {
      const slice = features.slice(start, start + FIRESTORE_BATCH_LIMIT);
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
      name: metadata.title,
      ownerId: metadata.ownerId,
      tenantId: metadata.tenantId,
      title: metadata.title,
      description: metadata.description,
      source: metadata.source,
      jobId: metadata.jobId,
      ...(metadata.sourceFormat ? { sourceFormat: metadata.sourceFormat } : {}),
      ...(metadata.sourceCrs ? { sourceCrs: metadata.sourceCrs } : {}),
      ...(metadata.enrichmentStatus ? { enrichmentStatus: metadata.enrichmentStatus } : {}),
      featureCount: features.length,
      status: 'processed',
      featuresReady: true,
      featuresVersion: metadata.featuresVersion ?? 1,
      featuresUpdatedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  async function executeGisImportJob(
    job: ImportJob,
    staged: {
      fileName: string;
      format: SupportedGisFormat;
      crs: GisCrsInfo;
      features: NormalizedGisFeature[];
      invalidFeatures: GisInvalidFeature[];
    },
    columnMapping: ImportColumnMapping | undefined,
    options?: {
      targetLayerId?: string | null;
      layerTitle?: string;
    },
  ): Promise<void> {
    // Seed any pre-flight invalid features into the job error list
    for (const inv of staged.invalidFeatures) {
      job.processedRows += 1;
      job.failedCount += 1;
      job.errorRows.push({
        row: inv.index,
        field: 'geometry',
        reason: inv.reason,
        status: 'failed',
      });
    }

    const enrichedResults = await enrichGisFeaturesBatch(
      staged.features,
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
      },
    );

    job.errorRows.sort((a, b) => a.row - b.row);

    const validFeatures = enrichedResults
      .map(buildFeatureFromEnrichedRow)
      .filter((f): f is GeoJSON.Feature => f !== null);

    // Strip unused geometry.coordinates from persisted/serialized rows while keeping full
    // GeoJSON geometries in validFeatures for imported_geojson/{layerId}/features.
    job.originalHeaders = extractOriginalHeaders(enrichedResults);
    job.enrichedRows = enrichedResults.map(compactEnrichedRow);

    const db = getPersistenceDb();
    if (!db) {
      job.status = job.errorRows.length > 0 && validFeatures.length === 0 ? 'failed' : 'completed';
      job.warning = 'Persistence unavailable; GIS features validated and enriched but not written.';
      job.updatedAt = Date.now();
      return;
    }

    const layerId = options?.targetLayerId || `import-layer-${job.jobId}`;
    if (validFeatures.length > 0) {
      const baseTitle =
        options?.layerTitle ||
        staged.fileName.replace(/\.[^/.]+$/, '') ||
        `GIS import ${new Date().toISOString().slice(0, 10)}`;
      await persistLayerFeaturesChunked(db, layerId, validFeatures, {
        ownerId: job.ownerId,
        tenantId: job.tenantId,
        title: baseTitle,
        description: `Imported ${validFeatures.length} enriched parcel(s) from ${staged.format.toUpperCase()}${staged.crs.reprojected ? ` (reprojected from ${staged.crs.name})` : ''}`,
        source: options?.targetLayerId ? `overlay-${staged.format}` : `gis-import-${staged.format}`,
        jobId: job.jobId,
        sourceFormat: staged.format,
        sourceCrs: staged.crs.name,
        featuresVersion: options?.targetLayerId ? 2 : 1,
        enrichmentStatus: 'completed',
      });
      job.resultLayerId = layerId;
    } else if (options?.targetLayerId) {
      job.resultLayerId = options.targetLayerId;
    }

    job.status = job.errorRows.length > 0 && validFeatures.length === 0 ? 'failed' : 'completed';
    job.updatedAt = Date.now();

    try {
      await persistImportJobToFirestore(db, job, jobTtlMs);
    } catch (persistErr: unknown) {
      console.error('[IMPORT_GIS] Failed to persist import job history:', persistErr instanceof Error ? persistErr.message : 'unknown');
    }
  }

  // POST /api/import/gis/preview — parse, security-check, reproject, and stage GIS file in Firestore for optional attribute mapping.
  router.post(
    '/api/import/gis/preview',
    gisUploadTenantLimiter,
    handleSingleGisUpload,
    async (req: Request, res: Response) => {
      const authContext = (req as Request & { auth?: { identity?: { uid: string; tenantId?: string } } }).auth;
      const identity = authContext?.identity;
      if (!identity?.uid) {
        releaseUploadedBuffer(req);
        return res.status(401).json({
          error: { code: 'UNAUTHORIZED', message: 'Verified user identity is required for GIS uploads' },
        });
      }

      const file = req.file;
      if (!file || !Buffer.isBuffer(file.buffer)) {
        return res.status(400).json({
          error: {
            code: 'MISSING_FILE',
            message: 'No file uploaded. Attach a .geojson, .json, .kml, .kmz, or zipped Shapefile (.zip) in the "file" field.',
          },
        });
      }

      const db = getPersistenceDb();
      if (!db) {
        releaseUploadedBuffer(req);
        return res.status(503).json({
          error: {
            code: 'PERSISTENCE_UNAVAILABLE',
            message: 'Persistence unavailable; cannot stage GIS upload.',
          },
        });
      }

      const callerUid = identity.uid;
      const callerTenantId = identity.tenantId || callerUid;

      try {
        const parsed = await parseAndNormalizeGisUpload(file.buffer, file.originalname);
        const uploadId = `gis-upload-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        await persistStagedGisUploadToFirestore(
          db,
          {
            uploadId,
            ownerId: callerUid,
            tenantId: callerTenantId,
            fileName: parsed.fileName,
            format: parsed.format,
            crs: parsed.crs,
            totalFeatureCount: parsed.totalFeatureCount,
            features: parsed.features,
            invalidFeatures: parsed.invalidFeatures,
            createdAt: Date.now(),
          },
          stagedUploadTtlMs,
        );

        return res.json({
          uploadId,
          fileName: parsed.fileName,
          format: parsed.format,
          crs: parsed.crs,
          totalFeatureCount: parsed.totalFeatureCount,
          validFeatureCount: parsed.validFeatureCount,
          invalidFeatures: parsed.invalidFeatures.slice(0, 50),
          headers: parsed.headers,
          suggestedMapping: parsed.suggestedMapping,
          previewRows: parsed.previewRows,
          validationSummary: parsed.validationSummary,
        });
      } catch (err: unknown) {
        if (err instanceof GisUploadValidationError) {
          return res.status(err.statusCode).json({
            error: {
              code: err.code,
              message: err.message,
              ...(err.details ? { details: err.details } : {}),
            },
          });
        }
        const message = err instanceof Error ? err.message : 'GIS upload parsing failed';
        console.error('[IMPORT_GIS_PREVIEW] Fatal:', message);
        return res.status(500).json({
          error: { code: 'GIS_PARSE_FAILED', message: 'Failed to parse GIS upload' },
        });
      } finally {
        releaseUploadedBuffer(req);
      }
    },
  );

  // POST /api/import/gis/enrich — launch CoCT cadastre & zoning enrichment for a Firestore-staged GIS upload.
  router.post('/api/import/gis/enrich', gisUploadTenantLimiter, async (req: Request, res: Response) => {
    const parse = gisEnrichSchema.safeParse(req.body ?? {});
    if (!parse.success) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid GIS enrichment request', details: parse.error.issues },
      });
    }

    const authContext = (req as Request & { auth?: { identity?: { uid: string; tenantId?: string } } }).auth;
    const identity = authContext?.identity;
    if (!identity?.uid) {
      return res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Verified user identity is required for GIS enrichment' },
      });
    }

    const db = getPersistenceDb();
    if (!db) {
      return res.status(503).json({
        error: {
          code: 'PERSISTENCE_UNAVAILABLE',
          message: 'Persistence unavailable; cannot load staged GIS upload.',
        },
      });
    }

    const callerUid = identity.uid;
    const callerTenantId = identity.tenantId || callerUid;
    const { uploadId, columnMapping, fileName, async: runAsync } = parse.data;

    let loaded: { staged: StagedGisUpload; chunkIds: string[] } | null = null;
    try {
      loaded = await loadStagedGisUploadFromFirestore(db, uploadId, callerTenantId);
    } catch (err: unknown) {
      console.error('[IMPORT_GIS_ENRICH] Failed to load staged upload:', err instanceof Error ? err.message : 'unknown');
      return res.status(500).json({
        error: { code: 'INTERNAL_ERROR', message: 'Failed to load staged GIS upload' },
      });
    }

    if (!loaded) {
      return res.status(404).json({
        error: {
          code: 'UPLOAD_NOT_FOUND',
          message: 'Staged GIS upload not found or expired. Please re-upload the file.',
        },
      });
    }

    const { staged, chunkIds } = loaded;

    // Consume staged upload immediately to free storage and prevent duplicate runs.
    await deleteStagedGisUploadFromFirestore(db, uploadId, chunkIds);

    const jobId = `import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const now = Date.now();
    const effectiveFileName = fileName?.trim() || staged.fileName;
    const job: ImportJob = {
      jobId,
      ownerId: callerUid,
      tenantId: callerTenantId,
      status: 'running',
      rowCount: staged.totalFeatureCount,
      processedRows: 0,
      matchedCount: 0,
      ambiguousCount: 0,
      failedCount: 0,
      errorRows: [],
      enrichedRows: [],
      originalHeaders: [],
      rowChunkCount: 0,
      resultLayerId: null,
      warning: null,
      columnMapping: normalizeColumnMapping(columnMapping),
      fileName: effectiveFileName,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await persistImportJobToFirestore(db, job, jobTtlMs);
    } catch (persistErr: unknown) {
      console.error('[IMPORT_GIS_ENRICH] Failed to persist initial job status:', persistErr instanceof Error ? persistErr.message : 'unknown');
    }

    if (runAsync) {
      void executeGisImportJob(job, staged, columnMapping).catch(async (err: unknown) => {
        const message = err instanceof Error ? err.message : 'GIS enrichment failed';
        job.status = 'failed';
        job.warning = 'GIS enrichment failed unexpectedly.';
        job.updatedAt = Date.now();
        console.error('[IMPORT_GIS_ENRICH] Async job failed:', message);
        try {
          await persistImportJobToFirestore(db, job, jobTtlMs);
        } catch {
          // Ignore secondary failure while recording job failure
        }
      });
      return res.status(202).json(serializeJob(job));
    }

    try {
      await executeGisImportJob(job, staged, columnMapping);
      return res.json(serializeJob(job));
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'GIS enrichment failed';
      job.status = 'failed';
      job.updatedAt = Date.now();
      try {
        await persistImportJobToFirestore(db, job, jobTtlMs);
      } catch {
        // Ignore secondary failure while recording job failure
      }
      console.error('[IMPORT_GIS_ENRICH] Fatal:', message);
      return res.status(500).json({
        error: { code: 'IMPORT_FAILED', message: 'GIS enrichment failed' },
      });
    }
  });

  // POST /api/import/gis/normalize — shared map overlay normalizer with optional background CoCT enrichment.
  router.post(
    '/api/import/gis/normalize',
    gisUploadTenantLimiter,
    handleSingleGisUpload,
    async (req: Request, res: Response) => {
      const authContext = (req as Request & { auth?: { identity?: { uid: string; tenantId?: string } } }).auth;
      const identity = authContext?.identity;
      if (!identity?.uid) {
        releaseUploadedBuffer(req);
        return res.status(401).json({
          error: { code: 'UNAUTHORIZED', message: 'Verified user identity is required for layer uploads' },
        });
      }

      const file = req.file;
      if (!file || !Buffer.isBuffer(file.buffer)) {
        return res.status(400).json({
          error: {
            code: 'MISSING_FILE',
            message: 'No file uploaded. Attach a .geojson, .json, .kml, .kmz, or zipped Shapefile (.zip).',
          },
        });
      }

      const callerUid = identity.uid;
      const callerTenantId = identity.tenantId || callerUid;
      const requestedName =
        typeof req.body?.layerName === 'string' && req.body.layerName.trim()
          ? req.body.layerName.trim().slice(0, 160)
          : file.originalname.replace(/\.[^/.]+$/, '');
      const enrichWithCoct =
        req.body?.enrichWithCoct === true ||
        req.body?.enrichWithCoct === 'true' ||
        req.body?.enrichWithCoct === '1';

      try {
        const parsed = await parseAndNormalizeGisUpload(file.buffer, file.originalname);
        const geoFeatures: GeoJSON.Feature[] = parsed.features.map((f) => ({
          type: 'Feature',
          id: f.id ?? `f-${f.index}`,
          geometry: f.geometry,
          properties: f.properties,
        }));

        const db = getPersistenceDb();
        let layerId: string | null = null;
        let warning: string | null = null;
        const enrichmentJobId = enrichWithCoct
          ? `import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
          : null;

        if (db) {
          layerId = `overlay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          await persistLayerFeaturesChunked(db, layerId, geoFeatures, {
            ownerId: callerUid,
            tenantId: callerTenantId,
            title: requestedName,
            description: `Normalized ${geoFeatures.length} feature(s) from ${parsed.format.toUpperCase()}${parsed.crs.reprojected ? ` (reprojected from ${parsed.crs.name})` : ''}`,
            source: `overlay-${parsed.format}`,
            jobId: enrichmentJobId,
            sourceFormat: parsed.format,
            sourceCrs: parsed.crs.name,
            featuresVersion: 1,
            ...(enrichWithCoct ? { enrichmentStatus: 'running' as const } : {}),
          });
        } else {
          warning = 'Persistence unavailable; layer normalized and validated but not written.';
        }

        if (enrichWithCoct && enrichmentJobId) {
          const now = Date.now();
          const job: ImportJob = {
            jobId: enrichmentJobId,
            ownerId: callerUid,
            tenantId: callerTenantId,
            status: 'running',
            rowCount: parsed.totalFeatureCount,
            processedRows: 0,
            matchedCount: 0,
            ambiguousCount: 0,
            failedCount: 0,
            errorRows: [],
            enrichedRows: [],
            originalHeaders: [],
            rowChunkCount: 0,
            resultLayerId: layerId,
            warning: null,
            columnMapping: normalizeColumnMapping(parsed.suggestedMapping),
            fileName: parsed.fileName,
            createdAt: now,
            updatedAt: now,
          };

          if (db) {
            try {
              await persistImportJobToFirestore(db, job, jobTtlMs);
            } catch (persistErr: unknown) {
              console.error('[IMPORT_GIS_NORMALIZE] Failed to persist initial job status:', persistErr instanceof Error ? persistErr.message : 'unknown');
            }
          }

          void executeGisImportJob(
            job,
            {
              fileName: parsed.fileName,
              format: parsed.format,
              crs: parsed.crs,
              features: parsed.features,
              invalidFeatures: parsed.invalidFeatures,
            },
            parsed.suggestedMapping,
            {
              targetLayerId: layerId,
              layerTitle: requestedName,
            },
          ).catch(async (err: unknown) => {
            const message = err instanceof Error ? err.message : 'Background CoCT enrichment failed';
            job.status = 'failed';
            job.warning = 'Background CoCT enrichment failed unexpectedly.';
            job.updatedAt = Date.now();
            console.error('[IMPORT_GIS_NORMALIZE] Background enrichment failed:', message);
            const failDb = getPersistenceDb();
            if (failDb) {
              try {
                await persistImportJobToFirestore(failDb, job, jobTtlMs);
              } catch {
                // Ignore secondary failure while recording job failure
              }
            }
          });
        }

        return res.status(201).json({
          layerId,
          jobId: enrichmentJobId,
          layerName: requestedName,
          fileName: parsed.fileName,
          format: parsed.format,
          crs: parsed.crs,
          totalFeatureCount: parsed.totalFeatureCount,
          validFeatureCount: parsed.validFeatureCount,
          invalidCount: parsed.invalidFeatures.length,
          validationSummary: parsed.validationSummary,
          ...(warning ? { warning } : {}),
        });
      } catch (err: unknown) {
        if (err instanceof GisUploadValidationError) {
          return res.status(err.statusCode).json({
            error: {
              code: err.code,
              message: err.message,
              ...(err.details ? { details: err.details } : {}),
            },
          });
        }
        const message = err instanceof Error ? err.message : 'GIS normalization failed';
        console.error('[IMPORT_GIS_NORMALIZE] Fatal:', message);
        return res.status(500).json({
          error: { code: 'GIS_NORMALIZE_FAILED', message: 'Failed to normalize GIS layer' },
        });
      } finally {
        releaseUploadedBuffer(req);
      }
    },
  );

  // GET /api/import/history — tenant-scoped list of past import jobs ordered by createdAt desc.
  router.get('/api/import/history', async (req: Request, res: Response) => {
    const authContext = (req as Request & { auth?: { identity?: { uid: string; tenantId?: string } } }).auth;
    const identity = authContext?.identity;
    if (!identity?.uid) {
      return res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Verified user identity is required' },
      });
    }

    const callerTenantId = identity.tenantId || identity.uid;
    const rawLimit = Number(req.query.limit);
    const limitCount = Number.isFinite(rawLimit)
      ? Math.min(MAX_HISTORY_LIMIT, Math.max(1, Math.floor(rawLimit)))
      : DEFAULT_HISTORY_LIMIT;

    const mergedById = new Map<string, ReturnType<typeof serializeJobSummary>>();
    const nowMs = Date.now();

    const db = getPersistenceDb();
    if (db) {
      try {
        const colRef = db.collection('import_jobs');
        if (typeof colRef.where === 'function') {
          let docs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
          try {
            const snap = await colRef
              .where('tenantId', '==', callerTenantId)
              .orderBy('createdAt', 'desc')
              .limit(limitCount)
              .get();
            docs = snap.docs as unknown as Array<{ id: string; data: () => Record<string, unknown> }>;
          } catch (queryErr: unknown) {
            // Fallback when composite index (tenantId ASC, createdAt DESC) is not yet deployed.
            console.warn(
              '[IMPORT_HISTORY] Ordered query failed, falling back to unordered tenant query:',
              queryErr instanceof Error ? queryErr.message : 'unknown',
            );
            const fallbackSnap = await colRef.where('tenantId', '==', callerTenantId).limit(MAX_HISTORY_LIMIT).get();
            docs = fallbackSnap.docs as unknown as Array<{ id: string; data: () => Record<string, unknown> }>;
          }

          for (const docSnap of docs) {
            const data = docSnap.data() ?? {};
            if (data.tenantId !== callerTenantId) continue;
            const expiresAtMs = extractExpiresAtMs(data);
            if (expiresAtMs !== null && expiresAtMs <= nowMs) continue;
            const hydrated = hydrateJobFromDoc(docSnap.id, data, []);
            if (!mergedById.has(hydrated.jobId)) {
              mergedById.set(hydrated.jobId, serializeJobSummary(hydrated));
            }
          }
        }
      } catch (err: unknown) {
        console.error('[IMPORT_HISTORY] Failed to query import history:', err instanceof Error ? err.message : 'unknown');
        return res.status(500).json({
          error: { code: 'INTERNAL_ERROR', message: 'Failed to load import history' },
        });
      }
    }

    const jobs = Array.from(mergedById.values())
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limitCount);

    return res.json({ jobs });
  });

  // GET /api/import/:jobId/status — tenant-scoped poll for import progress backed by Firestore.
  // Supports ?view=summary to return compact summary metadata only (skipping rows subcollection reads).
  router.get('/api/import/:jobId/status', async (req: Request, res: Response) => {
    const authContext = (req as Request & { auth?: { identity?: { uid: string; tenantId?: string } } }).auth;
    const identity = authContext?.identity;
    if (!identity?.uid) {
      return res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Verified user identity is required' },
      });
    }

    const { jobId } = req.params;
    const normalizedId = Array.isArray(jobId) ? jobId[0] : jobId;
    const viewParam = Array.isArray(req.query.view) ? req.query.view[0] : req.query.view;
    const isSummaryView = viewParam === 'summary';
    const callerTenantId = identity.tenantId || identity.uid;
    const cachedJob = hydratedJobCache.get(normalizedId);
    if (cachedJob) {
      const now = Date.now();
      const lastActiveAt = cachedJob.cachedAt ?? cachedJob.updatedAt;
      const ttlExpired = now - lastActiveAt > jobTtlMs;
      const docExpired = cachedJob.expiresAtMs !== undefined && cachedJob.expiresAtMs !== null && cachedJob.expiresAtMs <= now;
      if (ttlExpired || docExpired) {
        hydratedJobCache.delete(normalizedId);
      } else {
        if (cachedJob.tenantId !== callerTenantId) {
          return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Import job not found' } });
        }
        return res.json(isSummaryView ? serializeJobSummary(cachedJob) : serializeJob(cachedJob));
      }
    }

    const db = getPersistenceDb();
    if (db) {
      try {
        const persistedJob = await loadImportJobFromFirestore(db, normalizedId, callerTenantId, {
          includeRows: !isSummaryView,
        });
        if (persistedJob) {
          if (isSummaryView) {
            return res.json(serializeJobSummary(persistedJob));
          }
          // Cache fully hydrated terminal Firestore jobs in memory within jobTtlMs to avoid repeated chunk reads.
          if (persistedJob.status === 'completed' || persistedJob.status === 'failed') {
            hydratedJobCache.set(normalizedId, { ...persistedJob, cachedAt: Date.now() });
          }
          return res.json(serializeJob(persistedJob));
        }
      } catch (err: unknown) {
        console.error('[IMPORT_STATUS] Firestore lookup failed:', err instanceof Error ? err.message : 'unknown');
        return res.status(500).json({
          error: { code: 'INTERNAL_ERROR', message: 'Failed to load import job status' },
        });
      }
    }

    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Import job not found' } });
  });

  // GET /api/import/:jobId/rows — tenant-scoped paginated row retrieval reading only required chunks.
  router.get('/api/import/:jobId/rows', async (req: Request, res: Response) => {
    const authContext = (req as Request & { auth?: { identity?: { uid: string; tenantId?: string } } }).auth;
    const identity = authContext?.identity;
    if (!identity?.uid) {
      return res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Verified user identity is required' },
      });
    }

    const statusFilter = parseRowStatusFilter(req.query.status);
    if (!statusFilter) {
      return res.status(400).json({
        error: { code: 'INVALID_STATUS', message: 'Invalid row status filter' },
      });
    }

    const rawCursor = typeof req.query.cursor === 'string' && req.query.cursor.trim() ? req.query.cursor.trim() : null;
    const decodedCursor = rawCursor ? decodeRowsCursor(rawCursor) : null;
    if (rawCursor && !decodedCursor) {
      return res.status(400).json({
        error: { code: 'INVALID_CURSOR', message: 'Invalid pagination cursor' },
      });
    }

    const rawLimit = Number(req.query.limit);
    const limitCount = Number.isFinite(rawLimit)
      ? Math.min(MAX_ROWS_PAGE_LIMIT, Math.max(1, Math.floor(rawLimit)))
      : DEFAULT_ROWS_PAGE_LIMIT;

    const { jobId } = req.params;
    const normalizedId = Array.isArray(jobId) ? jobId[0] : jobId;
    const callerTenantId = identity.tenantId || identity.uid;

    const db = getPersistenceDb();
    if (db) {
      try {
        const page = await loadImportJobRowsPageFromFirestore(
          db,
          normalizedId,
          callerTenantId,
          statusFilter,
          limitCount,
          decodedCursor,
        );
        if (page) {
          return res.json(page);
        }
      } catch (err: unknown) {
        console.error('[IMPORT_ROWS] Firestore lookup failed:', err instanceof Error ? err.message : 'unknown');
        return res.status(500).json({
          error: { code: 'INTERNAL_ERROR', message: 'Failed to load import job rows' },
        });
      }
    }

    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Import job not found' } });
  });

  // GET /api/import/:jobId/export.csv — tenant-scoped streaming RFC4180 UTF-8 BOM CSV export.
  router.get('/api/import/:jobId/export.csv', async (req: Request, res: Response) => {
    const authContext = (req as Request & { auth?: { identity?: { uid: string; tenantId?: string } } }).auth;
    const identity = authContext?.identity;
    if (!identity?.uid) {
      return res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Verified user identity is required' },
      });
    }

    const { jobId } = req.params;
    const normalizedId = Array.isArray(jobId) ? jobId[0] : jobId;
    const callerTenantId = identity.tenantId || identity.uid;
    const errorsOnly = req.query.errorsOnly === 'true' || req.query.errorsOnly === '1';
    const dateStr = new Date().toISOString().slice(0, 10);
    const filename = `capewise_import_${dateStr}_${errorsOnly ? 'errors' : 'enriched'}.csv`;

    const setCsvHeaders = () => {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
    };

    const db = getPersistenceDb();
    if (db) {
      try {
        const job = await loadImportJobFromFirestore(db, normalizedId, callerTenantId, { includeRows: false });
        if (!job) {
          return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Import job not found' } });
        }

        const jobDocRef = db.collection('import_jobs').doc(normalizedId);
        const rowsCol = jobDocRef.collection('rows');
        const canReadSingleChunk =
          typeof rowsCol.doc === 'function' && typeof rowsCol.doc('chunk-0').get === 'function';

        if (!canReadSingleChunk) {
          const fullJob = await loadImportJobFromFirestore(db, normalizedId, callerTenantId, { includeRows: true });
          if (!fullJob) {
            return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Import job not found' } });
          }
          const originalHeaders =
            fullJob.originalHeaders.length > 0
              ? fullJob.originalHeaders
              : extractOriginalHeaders(fullJob.enrichedRows);
          setCsvHeaders();
          await writeChunkToResponse(
            res,
            ENRICHED_IMPORT_CSV_BOM + formatEnrichedImportCsvHeaderRow(originalHeaders),
          );
          for (const row of fullJob.enrichedRows) {
            if (errorsOnly && row.status === 'matched') continue;
            await writeChunkToResponse(res, `\r\n${formatEnrichedImportCsvDataRow(row, originalHeaders)}`);
          }
          res.end();
          return;
        }

        let originalHeaders = job.originalHeaders;
        let firstChunkRows: CompactEnrichedRow[] | null = null;
        if (originalHeaders.length === 0) {
          const chunk0 = await readSingleChunkFromFirestore(rowsCol, 0);
          firstChunkRows = chunk0?.exists ? chunk0.rows : [];
          originalHeaders = extractOriginalHeaders(firstChunkRows);
        }

        setCsvHeaders();
        await writeChunkToResponse(
          res,
          ENRICHED_IMPORT_CSV_BOM + formatEnrichedImportCsvHeaderRow(originalHeaders),
        );

        const maxChunks = job.rowChunkCount > 0 ? job.rowChunkCount : Number.MAX_SAFE_INTEGER;
        for (let chunkIndex = 0; chunkIndex < maxChunks; chunkIndex++) {
          let chunkRows: CompactEnrichedRow[];
          if (chunkIndex === 0 && firstChunkRows !== null) {
            chunkRows = firstChunkRows;
          } else {
            const chunkRes = await readSingleChunkFromFirestore(rowsCol, chunkIndex);
            if (!chunkRes || !chunkRes.exists) break;
            chunkRows = chunkRes.rows;
          }

          let buffer = '';
          for (const row of chunkRows) {
            if (errorsOnly && row.status === 'matched') continue;
            buffer += `\r\n${formatEnrichedImportCsvDataRow(row, originalHeaders)}`;
          }
          if (buffer.length > 0) {
            await writeChunkToResponse(res, buffer);
          }
        }

        res.end();
        return;
      } catch (err: unknown) {
        console.error('[IMPORT_EXPORT_CSV] Firestore export failed:', err instanceof Error ? err.message : 'unknown');
        if (!res.headersSent) {
          return res.status(500).json({
            error: { code: 'INTERNAL_ERROR', message: 'Failed to export import job CSV' },
          });
        }
        res.end();
        return;
      }
    }

    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Import job not found' } });
  });

  return router;
}
