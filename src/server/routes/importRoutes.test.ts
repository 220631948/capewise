/**
 * ============================================================
 * FILE: src/server/routes/importRoutes.test.ts
 * PURPOSE:
 *   Tests for the /api/import/* route family (CSV import).
 *   Verifies Zod validation, row-level validation (missing erfNumber,
 *   missing geometry, null-island [0,0], out-of-range coords), and
 *   job status polling — without external network or Firestore by
 *   stubbing getDb/adminApp.
 *
 * RESPONSIBILITIES:
 *   - Assert CSV validation rejects missing/empty rows.
 *   - Assert row-level validation: missing erfNumber, missing geometry,
 *     null-island [0,0], out-of-range coordinates.
 *   - Assert valid rows are accepted (returns jobId + status).
 *   - Assert job status polling returns progress.
 *
 * ARCHITECTURE ROLE:
 *   Characterization safety net for importRoutes.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express (test app)
 *   - ./importRoutes.ts (createImportRouter + stubbed deps)
 *
 * DATA FLOW:
 *   Input: HTTP requests against an express app mounting createImportRouter
 *   Output: status codes + JSON bodies asserted against the contract
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Replaced explicit `any` assertions with typed test helpers
 *     to keep ESLint warnings within the repository cap.
 *   - 2026-11-06: Created alongside importRoutes.ts.
 *   - Firestore db is stubbed as null; the POST returns 500 for the
 *     persistence path but validation (400) is tested first.
 *
 * AI AGENT NOTES:
 *   - Tests must not hit the network or Firestore.
 *   - Validation errors are returned before the db check so they are
 *     testable without a live Firestore.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Server as HttpServer } from 'node:http';
import type { App as AdminApp } from 'firebase-admin/app';
import type { Firestore } from 'firebase-admin/firestore';
import express from 'express';
import { createImportRouter } from './importRoutes.ts';

type AuthedRequest = express.Request & {
  auth?: { identity: { uid: string; tenantId: string } };
};

interface EnrichedRowBody {
  status: string;
  erfNumber: string | null;
  suburb: string | null;
  zoningCode: string | null;
  valuationZar: number | null;
  verificationStatus: string;
  provenance: string;
  geometry: { type: string; coordinates?: unknown } | null;
}

interface ImportJobBody {
  jobId: string;
  status: string;
  rowCount: number;
  processedRows: number;
  matchedCount: number;
  ambiguousCount: number;
  failedCount: number;
  errorRows: Array<{ row: number; reason: string }>;
  enrichedRows: EnrichedRowBody[];
  resultLayerId: string | null;
  columnMapping: Record<string, string> | null;
}

interface GisPreviewBody {
  uploadId: string;
  format: string;
  totalFeatureCount: number;
  validFeatureCount: number;
}

interface GisNormalizeBody {
  format: string;
  layerName: string;
  validFeatureCount: number;
  jobId: string | null;
}

interface PersistedLayerDoc {
  tenantId: string;
  ownerId: string;
  status: string;
  featuresReady: boolean;
  featuresVersion: number;
  featureCount: number;
}

interface PersistedFeatureDoc {
  geometry: { type: string; coordinates: unknown };
  feature: { geometry: { type: string; coordinates: unknown } };
}

const stubDeps = {
  getDb: () => null,
  getAdminApp: () => ({ name: 'test', options: {} } as unknown as AdminApp),
  enrichmentDeps: {
    queryParcelsByPoint: async () => [],
    queryZoningByPoint: async () => null,
  },
};

function mountApp() {
  const app = express();
  app.use(express.json());
  // Stub auth identity (normally provided by requireAuth() in server.ts).
  app.use((req, _res, next) => {
    (req as AuthedRequest).auth = { identity: { uid: 'user-1', tenantId: 'tenant-1' } };
    next();
  });
  app.use(createImportRouter(stubDeps));
  return app;
}

let server: HttpServer;
let baseUrl = '';

async function startServer(): Promise<string> {
  const app = mountApp();
  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const addr = srv.address() as { port: number };
  server = srv;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  return baseUrl;
}

async function req(method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try { json = JSON.parse(text); } catch { /* non-json body */ }
  }
  return { status: res.status, json };
}

test('setup: start test server', async () => {
  await startServer();
});

test('POST /api/import/csv rejects missing rows', async () => {
  const { status, json } = await req('post', '/api/import/csv', {});
  assert.strictEqual(status, 400);
  const err = (json as { error: { code: string } }).error;
  assert.strictEqual(err.code, 'VALIDATION_ERROR');
});

test('POST /api/import/csv rejects empty rows array', async () => {
  const { status } = await req('post', '/api/import/csv', { rows: [] });
  assert.strictEqual(status, 400);
});

test('POST /api/import/csv rejects too many rows (>500)', async () => {
  const manyRows = Array(501).fill({ erfNumber: '1', wkt: 'POINT (18.4241 -33.9249)' });
  const { status } = await req('post', '/api/import/csv', { rows: manyRows });
  assert.strictEqual(status, 400);
});

test('POST /api/import/csv enriches geometry without erfNumber and preserves user-supplied geometry outside CoCT coverage', async () => {
  const { status, json } = await req('post', '/api/import/csv', {
    rows: [
      { wkt: 'POINT (18.4241 -33.9249)' }, // no erfNumber — falls back to user-supplied geometry when no CoCT match
    ],
  });
  assert.strictEqual(status, 200);
  const body = json as {
    errorRows: Array<{ row: number; reason: string }>;
    matchedCount: number;
    enrichedRows: Array<{ status: string; verificationStatus: string; provenance: string; geometry: GeoJSON.Geometry | null }>;
  };
  assert.strictEqual(body.errorRows.length, 0);
  assert.strictEqual(body.matchedCount, 1);
  assert.strictEqual(body.enrichedRows[0].verificationStatus, 'user-supplied');
  assert.match(body.enrichedRows[0].provenance, /outside CoCT cadastre coverage/i);
  assert.strictEqual(body.enrichedRows[0].geometry?.type, 'Point');
});

test('POST /api/import/csv rejects null-island [0,0]', async () => {
  const { status, json } = await req('post', '/api/import/csv', {
    rows: [
      { erfNumber: '1', wkt: 'POINT (0 0)' },
    ],
  });
  assert.strictEqual(status, 200);
  const body = json as { errorRows: Array<{ row: number }> };
  assert.strictEqual(body.errorRows.length, 1);
  assert.strictEqual(body.errorRows[0].row, 1);
});

test('POST /api/import/csv rejects out-of-range coordinates', async () => {
  const { status, json } = await req('post', '/api/import/csv', {
    rows: [
      { erfNumber: '1', wkt: 'POINT (200 -33.9249)' }, // lng out of range
    ],
  });
  assert.strictEqual(status, 200);
  const body = json as { errorRows: Array<{ row: number }> };
  assert.strictEqual(body.errorRows.length, 1);
});

test('POST /api/import/csv rejects missing geometry', async () => {
  const { status, json } = await req('post', '/api/import/csv', {
    rows: [
      { erfNumber: '1' }, // no wkt/geojson
    ],
  });
  assert.strictEqual(status, 200);
  const body = json as { errorRows: Array<{ row: number }> };
  assert.strictEqual(body.errorRows.length, 1);
});

test('POST /api/import/csv validates valid point row (persistence needs live db)', async () => {
  // Row validation runs before the persistence check, so a valid row is
  // accepted even though persistence returns no resultLayerId (db stubbed).
  const { status, json } = await req('post', '/api/import/csv', {
    rows: [
      { erfNumber: '1029', wkt: 'POINT (18.4241 -33.9249)', suburb: 'Cafda Village' },
    ],
  });
  assert.strictEqual(status, 200);
  const body = json as { jobId: string; processedRows: number; errorRows: unknown[]; resultLayerId: string | null };
  assert.ok(typeof body.jobId === 'string' && body.jobId.length > 0);
  assert.strictEqual(body.processedRows, 1);
  assert.strictEqual(body.errorRows.length, 0);
  assert.strictEqual(body.resultLayerId, null);
});

test('GET /api/import/:jobId/status returns 404 for unknown job', async () => {
  const { status } = await req('get', '/api/import/import-unknown/status');
  assert.strictEqual(status, 404);
});

test('POST /api/import/csv commits features subcollection BEFORE marking parent imported_geojson doc ready', async () => {
  const opLog: string[] = [];
  let parentPayload: Record<string, unknown> | null = null;
  const writtenFeatures: Array<{ docId: string; data: Record<string, unknown> }> = [];

  const mockDb = {
    collection: (name: string) => ({
      doc: (docId: string) => ({
        set: async (data: Record<string, unknown>) => {
          if (name === 'imported_geojson') {
            opLog.push(`parent:set:${name}/${docId}`);
            parentPayload = data;
          }
        },
        collection: (subName: string) => ({
          doc: (subDocId: string) => ({
            __colName: name,
            __path: `${name}/${docId}/${subName}/${subDocId}`,
            __subDocId: subDocId,
          }),
        }),
      }),
    }),
    batch: () => {
      const ops: Array<{ colName: string; docId: string; data: Record<string, unknown> }> = [];
      return {
        set: (ref: { __colName: string; __subDocId: string }, data: Record<string, unknown>) => {
          ops.push({ colName: ref.__colName, docId: ref.__subDocId, data });
        },
        commit: async () => {
          const geoOps = ops.filter((o) => o.colName === 'imported_geojson');
          if (geoOps.length > 0) {
            opLog.push(`features:batch-commit:${geoOps.length}`);
            writtenFeatures.push(...geoOps.map(({ docId, data }) => ({ docId, data })));
          }
        },
      };
    },
  };

  const persistApp = express();
  persistApp.use(express.json());
  persistApp.use((r, _res, next) => {
    (r as AuthedRequest).auth = { identity: { uid: 'user-1', tenantId: 'tenant-1' } };
    next();
  });
  persistApp.use(
    createImportRouter({
      getDb: () => mockDb as unknown as Firestore,
      getAdminApp: stubDeps.getAdminApp,
    }),
  );

  const http = await import('node:http');
  const persistSrv = http.createServer(persistApp);
  persistSrv.listen(0);
  await new Promise<void>((resolve) => persistSrv.once('listening', resolve));
  const addr = persistSrv.address() as { port: number };

  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/import/csv`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        rows: [
          { erfNumber: '101', wkt: 'POINT (18.4241 -33.9249)' },
          { erfNumber: '102', wkt: 'POINT (18.4300 -33.9300)' },
        ],
      }),
    });
    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as { status: string; resultLayerId: string };
    assert.strictEqual(body.status, 'completed');
    assert.ok(body.resultLayerId);

    assert.strictEqual(writtenFeatures.length, 2);
    assert.strictEqual(opLog.length, 2);
    assert.strictEqual(
      opLog[0],
      'features:batch-commit:2',
      'feature subcollection batch must commit BEFORE parent layer doc is written',
    );
    assert.ok(
      opLog[1].startsWith('parent:set:imported_geojson/'),
      'parent layer doc must be written AFTER feature subcollection commits',
    );
    assert.strictEqual(parentPayload?.status, 'processed');
    assert.strictEqual(parentPayload?.featuresReady, true);
    assert.strictEqual(parentPayload?.featuresVersion, 1);
    assert.strictEqual(parentPayload?.featureCount, 2);
  } finally {
    await new Promise<void>((resolve) => persistSrv.close(() => resolve()));
  }
});

test('teardown: stop test server', async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

// ============================================================================
// CoCT Cadastre Enrichment, Column Mapping, Concurrency & Tenant Isolation
// ============================================================================

const SAMPLE_POLYGON: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.4107, -33.9078],
      [18.4113, -33.9078],
      [18.4113, -33.9082],
      [18.4107, -33.9082],
      [18.4107, -33.9078],
    ],
  ],
};

function makeFakeFirestore() {
  const writtenLayers: Record<string, unknown> = {};
  const writtenFeatures: Array<{ layerId: string; id: string; data: unknown }> = [];
  const writtenJobs: Record<string, Record<string, unknown>> = {};
  const writtenJobChunks: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {};
  const stagedUploads: Record<string, Record<string, unknown>> = {};
  const stagedUploadChunks: Record<string, Record<string, Record<string, unknown>>> = {};

  function buildQuery(
    colName: string,
    filters: Array<{ field: string; value: unknown }> = [],
    orderField?: string,
    orderDir: 'asc' | 'desc' = 'asc',
    limitVal?: number,
  ) {
    return {
      where: (field: string, _op: string, value: unknown) =>
        buildQuery(colName, [...filters, { field, value }], orderField, orderDir, limitVal),
      orderBy: (field: string, dir: 'asc' | 'desc' = 'asc') =>
        buildQuery(colName, filters, field, dir, limitVal),
      limit: (n: number) => buildQuery(colName, filters, orderField, orderDir, n),
      get: async () => {
        const store =
          colName === 'import_jobs'
            ? writtenJobs
            : colName === 'gis_staged_uploads'
              ? stagedUploads
              : {};
        let entries = Object.entries(store).filter(([, data]) =>
          filters.every((f) => data[f.field] === f.value),
        );
        if (orderField) {
          entries.sort(([, a], [, b]) => {
            const av = Number(a[orderField] ?? 0);
            const bv = Number(b[orderField] ?? 0);
            return orderDir === 'desc' ? bv - av : av - bv;
          });
        }
        if (typeof limitVal === 'number') {
          entries = entries.slice(0, limitVal);
        }
        return {
          docs: entries.map(([id, data]) => ({
            id,
            exists: true,
            data: () => data,
          })),
        };
      },
    };
  }

  const db = {
    collection: (colName: string) => ({
      where: (field: string, op: string, value: unknown) => buildQuery(colName).where(field, op, value),
      doc: (docId: string) => ({
        set: async (data: Record<string, unknown>) => {
          if (colName === 'imported_geojson') writtenLayers[docId] = data;
          if (colName === 'import_jobs') writtenJobs[docId] = data;
          if (colName === 'gis_staged_uploads') stagedUploads[docId] = data;
        },
        get: async () => {
          if (colName === 'import_jobs' && writtenJobs[docId]) {
            return { id: docId, exists: true, data: () => writtenJobs[docId] };
          }
          if (colName === 'gis_staged_uploads' && stagedUploads[docId]) {
            return { id: docId, exists: true, data: () => stagedUploads[docId] };
          }
          if (colName === 'imported_geojson' && writtenLayers[docId]) {
            return { id: docId, exists: true, data: () => writtenLayers[docId] };
          }
          return { id: docId, exists: false, data: () => undefined };
        },
        delete: async () => {
          if (colName === 'gis_staged_uploads') {
            delete stagedUploads[docId];
          }
          if (colName === 'import_jobs') {
            delete writtenJobs[docId];
          }
        },
        collection: (subName: string) => ({
          doc: (subId: string) => ({
            __colName: colName,
            __layerId: docId,
            __subName: subName,
            __subId: subId,
            delete: async () => {
              if (colName === 'gis_staged_uploads' && subName === 'chunks' && stagedUploadChunks[docId]) {
                delete stagedUploadChunks[docId][subId];
              }
            },
          }),
          get: async () => {
            if (colName === 'import_jobs' && subName === 'rows') {
              const chunks = writtenJobChunks[docId] ?? [];
              return {
                docs: chunks.map((c) => ({ id: c.id, exists: true, data: () => c.data })),
              };
            }
            if (colName === 'gis_staged_uploads' && subName === 'chunks') {
              const chunkMap = stagedUploadChunks[docId] ?? {};
              return {
                docs: Object.entries(chunkMap).map(([id, data]) => ({
                  id,
                  exists: true,
                  data: () => data,
                })),
              };
            }
            return { docs: [] };
          },
        }),
      }),
    }),
    batch: () => {
      const setOps: Array<{ ref: { __colName: string; __layerId: string; __subName: string; __subId: string }; data: Record<string, unknown> }> = [];
      const deleteOps: Array<{ __colName: string; __layerId: string; __subName: string; __subId: string }> = [];
      return {
        set: (ref: { __colName: string; __layerId: string; __subName: string; __subId: string }, data: Record<string, unknown>) => {
          setOps.push({ ref, data });
        },
        delete: (ref: { __colName: string; __layerId: string; __subName: string; __subId: string }) => {
          deleteOps.push(ref);
        },
        commit: async () => {
          for (const op of setOps) {
            if (op.ref.__colName === 'imported_geojson') {
              writtenFeatures.push({ layerId: op.ref.__layerId, id: op.ref.__subId, data: op.data });
            } else if (op.ref.__colName === 'import_jobs' && op.ref.__subName === 'rows') {
              const list = writtenJobChunks[op.ref.__layerId] ?? [];
              const existingIdx = list.findIndex((c) => c.id === op.ref.__subId);
              if (existingIdx >= 0) {
                list[existingIdx] = { id: op.ref.__subId, data: op.data };
              } else {
                list.push({ id: op.ref.__subId, data: op.data });
              }
              writtenJobChunks[op.ref.__layerId] = list;
            } else if (op.ref.__colName === 'gis_staged_uploads' && op.ref.__subName === 'chunks') {
              stagedUploadChunks[op.ref.__layerId] = stagedUploadChunks[op.ref.__layerId] ?? {};
              stagedUploadChunks[op.ref.__layerId][op.ref.__subId] = op.data;
            }
          }
          for (const ref of deleteOps) {
            if (ref.__colName === 'gis_staged_uploads' && ref.__subName === 'chunks' && stagedUploadChunks[ref.__layerId]) {
              delete stagedUploadChunks[ref.__layerId][ref.__subId];
            }
          }
        },
      };
    },
  };

  return { db, writtenLayers, writtenFeatures, writtenJobs, writtenJobChunks, stagedUploads, stagedUploadChunks };
}

test('POST /api/import/csv enriches street addresses, erf+suburb, and lat/lng with live CoCT stub and persists to tenant layer', async () => {
  const fakeFs = makeFakeFirestore();
  let inFlight = 0;
  let peakConcurrency = 0;

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const tenantHeader = req.headers['x-test-tenant'] as string | undefined;
    const uidHeader = req.headers['x-test-uid'] as string | undefined;
    (req as AuthedRequest).auth = {
      identity: { uid: uidHeader || 'user-enrich', tenantId: tenantHeader || 'tenant-alpha' },
    };
    next();
  });

  app.use(
    createImportRouter({
      getDb: () => fakeFs.db as unknown as Firestore,
      getAdminApp: stubDeps.getAdminApp,
      enrichmentDeps: {
        maxConcurrency: 3,
        geocodeAddress: async (query) => {
          inFlight++;
          peakConcurrency = Math.max(peakConcurrency, inFlight);
          await new Promise((r) => setTimeout(r, 5));
          inFlight--;
          if (/42 somerset/i.test(query)) {
            return { lng: 18.411, lat: -33.908, address: '42 Somerset Rd, Green Point', source: 'opencage' };
          }
          if (/unknown street/i.test(query)) {
            return null;
          }
          return { lng: 18.411, lat: -33.908, address: query, source: 'nominatim' };
        },
        queryParcelsByPoint: async (lng, lat) => {
          if (Math.abs(lng - 18.411) < 0.01 && Math.abs(lat - -33.908) < 0.01) {
            return [
              {
                type: 'Feature',
                geometry: SAMPLE_POLYGON,
                properties: {
                  OBJECTID: 2045,
                  PRTY_NMBR: '2045',
                  ADR_NO: '42',
                  STR_NAME: 'SOMERSET',
                  LU_STR_NAME_TYPE: 'RD',
                  OFC_SBRB_NAME: 'GREEN POINT',
                  Shape__Area: 720.5,
                  // Deliberately no MARKET_VALUATION — must stay null (never fabricated)
                },
              },
            ];
          }
          return [];
        },
        queryParcelsByErfSuburb: async (erf, suburb) => {
          if (erf === '1029' && /cafda/i.test(suburb)) {
            return [
              {
                type: 'Feature',
                geometry: SAMPLE_POLYGON,
                properties: {
                  OBJECTID: 1029,
                  PRTY_NMBR: '1029',
                  OFC_SBRB_NAME: 'CAFDA VILLAGE',
                  Shape__Area: 495,
                },
              },
            ];
          }
          if (erf === '9999') {
            return [
              { type: 'Feature', geometry: SAMPLE_POLYGON, properties: { PRTY_NMBR: '9999', OFC_SBRB_NAME: 'CLAREMONT' } },
              { type: 'Feature', geometry: SAMPLE_POLYGON, properties: { PRTY_NMBR: '9999', OFC_SBRB_NAME: 'CLAREMONT UPPER' } },
            ];
          }
          return [];
        },
        queryZoningByPoint: async () => ({
          type: 'Feature',
          geometry: SAMPLE_POLYGON,
          properties: { INT_ZONE_CODE: 'GR4', INT_ZONE_DESC: 'General Residential 4 (GR4)' },
        }),
      },
    }),
  );

  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const { port } = srv.address() as { port: number };
  const url = `http://127.0.0.1:${port}`;

  try {
    // 1. Mixed batch with custom columnMapping
    const res = await fetch(`${url}/api/import/csv`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        columnMapping: {
          streetAddress: 'Site_Addr',
          erfNumber: 'Parcel_Erf',
          suburb: 'Area_Name',
          latitude: 'Lat_Y',
          longitude: 'Lng_X',
        },
        rows: [
          { Site_Addr: '42 Somerset Road', Parcel_Erf: '', Area_Name: 'Green Point', Lat_Y: '', Lng_X: '' }, // matched via geocode
          { Site_Addr: '', Parcel_Erf: '1029', Area_Name: 'Cafda Village', Lat_Y: '', Lng_X: '' }, // matched via erf+suburb
          { Site_Addr: '', Parcel_Erf: '9999', Area_Name: 'Claremont', Lat_Y: '', Lng_X: '' }, // ambiguous
          { Site_Addr: 'Unknown Street 999', Parcel_Erf: '', Area_Name: 'Nowhere', Lat_Y: '', Lng_X: '' }, // failed geocode
          { Site_Addr: '', Parcel_Erf: '', Area_Name: '', Lat_Y: '0', Lng_X: '0' }, // Null Island rejected
          { Site_Addr: '', Parcel_Erf: '', Area_Name: 'Green Point', Lat_Y: '-33.908', Lng_X: '18.411' }, // matched via lat/lng
        ],
      }),
    });

    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as ImportJobBody;
    assert.strictEqual(body.status, 'completed');
    assert.strictEqual(body.rowCount, 6);
    assert.strictEqual(body.processedRows, 6);
    assert.strictEqual(body.matchedCount, 3);
    assert.strictEqual(body.ambiguousCount, 1);
    assert.strictEqual(body.failedCount, 2);
    assert.strictEqual(body.errorRows.length, 3);
    assert.ok(body.resultLayerId, 'matched parcels must persist a tenant layer id');

    // Verify enriched attributes and zero fabricated valuations
    const addrRow = body.enrichedRows[0];
    assert.strictEqual(addrRow.status, 'matched');
    assert.strictEqual(addrRow.erfNumber, '2045');
    assert.strictEqual(addrRow.zoningCode, 'GR4');
    assert.strictEqual(addrRow.valuationZar, null, 'valuation must remain null when absent from CoCT register');
    assert.match(addrRow.provenance, /City of Cape Town Property FeatureServer/i);
    assert.strictEqual(addrRow.geometry?.type, 'Polygon');

    // Verify Firestore layer tenant scoping
    const persistedLayer = fakeFs.writtenLayers[body.resultLayerId] as PersistedLayerDoc;
    assert.strictEqual(persistedLayer.tenantId, 'tenant-alpha');
    assert.strictEqual(persistedLayer.ownerId, 'user-enrich');
    assert.strictEqual(fakeFs.writtenFeatures.length, 3);

    // 2. Cross-tenant job status isolation
    const crossTenantStatus = await fetch(`${url}/api/import/${body.jobId}/status`, {
      headers: { 'x-test-tenant': 'tenant-beta', 'x-test-uid': 'other-user' },
    });
    assert.strictEqual(crossTenantStatus.status, 404, 'other tenant must not read job status');

    // 3. Same-tenant status succeeds
    const sameTenantStatus = await fetch(`${url}/api/import/${body.jobId}/status`);
    assert.strictEqual(sameTenantStatus.status, 200);

    // 4. 50-row async batch verifies bounded concurrency (<= 3) and async polling
    peakConcurrency = 0;
    const fiftyRows = Array.from({ length: 50 }, (_, i) => ({
      street_address: i % 10 === 0 ? 'Unknown Street' : '42 Somerset Road',
      suburb: 'Green Point',
    }));

    const asyncRes = await fetch(`${url}/api/import/csv`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rows: fiftyRows, async: true }),
    });
    assert.strictEqual(asyncRes.status, 202);
    const asyncBody = (await asyncRes.json()) as { jobId: string };
    assert.ok(asyncBody.jobId);

    // Poll until completed
    let finalStatus: ImportJobBody | null = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      const pollRes = await fetch(`${url}/api/import/${asyncBody.jobId}/status`);
      finalStatus = (await pollRes.json()) as ImportJobBody;
      if (finalStatus.status === 'completed' || finalStatus.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(finalStatus);
    assert.strictEqual(finalStatus.status, 'completed');
    assert.strictEqual(finalStatus.processedRows, 50);
    assert.strictEqual(finalStatus.matchedCount, 45);
    assert.strictEqual(finalStatus.failedCount, 5);
    assert.ok(peakConcurrency <= 3, `concurrency (${peakConcurrency}) must stay bounded to <= 3`);
    // 5. GeoJSON polygon portfolio with no erfNumber resolves matching Cape Town parcel via CoCT
    //    cadastre & zoning lookup and preserves validated user-supplied polygon outside CoCT coverage
    const outsidePolygon: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [19.2, -34.1],
          [19.201, -34.1],
          [19.201, -34.101],
          [19.2, -34.101],
          [19.2, -34.1],
        ],
      ],
    };
    const gisRes = await fetch(`${url}/api/import/csv`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'portfolio.geojson',
        columnMapping: { geojson: 'geojson' },
        rows: [
          { geojson: JSON.stringify(SAMPLE_POLYGON), portfolio_ref: 'CPT-01' },
          { geojson: JSON.stringify(outsidePolygon), portfolio_ref: 'OUTSIDE-02' },
        ],
      }),
    });
    assert.strictEqual(gisRes.status, 200);
    const gisBody = (await gisRes.json()) as ImportJobBody;
    assert.strictEqual(gisBody.matchedCount, 2);
    assert.strictEqual(gisBody.failedCount, 0);

    // Row 1 inside Cape Town: resolved via live CoCT cadastre + zoning
    assert.strictEqual(gisBody.enrichedRows[0].erfNumber, '2045');
    assert.strictEqual(gisBody.enrichedRows[0].zoningCode, 'GR4');
    assert.strictEqual(gisBody.enrichedRows[0].valuationZar, null);
    assert.strictEqual(gisBody.enrichedRows[0].verificationStatus, 'verified-source-record');
    assert.match(gisBody.enrichedRows[0].provenance, /City of Cape Town Property FeatureServer/i);

    // Row 2 outside CoCT coverage: preserves user-supplied Polygon with explicit provenance and no fabricated zoning/valuation
    assert.strictEqual(gisBody.enrichedRows[1].verificationStatus, 'user-supplied');
    assert.strictEqual(gisBody.enrichedRows[1].zoningCode, null);
    assert.strictEqual(gisBody.enrichedRows[1].valuationZar, null);
    assert.strictEqual(gisBody.enrichedRows[1].geometry?.type, 'Polygon');
    assert.match(gisBody.enrichedRows[1].provenance, /outside CoCT cadastre coverage/i);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('Firestore import_jobs persistence: chunked rows, GET /api/import/history tenant isolation, and restart fallback on GET /:jobId/status', async () => {
  const fakeFs = makeFakeFirestore();

  const buildServer = async () => {
    const app = express();
    app.use(express.json());
    app.use((r, _res, next) => {
      const tenantHeader = r.headers['x-test-tenant'] as string | undefined;
      const uidHeader = r.headers['x-test-uid'] as string | undefined;
      if (uidHeader !== 'UNAUTHENTICATED') {
        (r as AuthedRequest).auth = {
          identity: { uid: uidHeader || 'user-alpha', tenantId: tenantHeader || 'tenant-alpha' },
        };
      }
      next();
    });
    app.use(
      createImportRouter({
        getDb: () => fakeFs.db as unknown as Firestore,
        getAdminApp: stubDeps.getAdminApp,
      }),
    );
    const http = await import('node:http');
    const srv = http.createServer(app);
    srv.listen(0);
    await new Promise<void>((resolve) => srv.once('listening', resolve));
    const { port } = srv.address() as { port: number };
    return { srv, url: `http://127.0.0.1:${port}` };
  };

  // Instance 1: create 2 jobs for tenant-alpha (one with 65 rows to verify chunking > 50) and 1 job for tenant-beta
  const first = await buildServer();
  let alphaJob1Id = '';
  let alphaJob2Id = '';
  let betaJobId = '';

  try {
    const sixtyFiveRows = Array.from({ length: 65 }, (_, i) => ({
      erfNumber: String(1000 + i),
      wkt: `POINT (${(18.41 + i * 0.0001).toFixed(5)} -33.91)`,
    }));

    const res1 = await fetch(`${first.url}/api/import/csv`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'alpha-batch-1.csv',
        columnMapping: { erfNumber: 'erfNumber', wkt: 'wkt' },
        rows: sixtyFiveRows,
      }),
    });
    assert.strictEqual(res1.status, 200);
    const body1 = (await res1.json()) as { jobId: string };
    alphaJob1Id = body1.jobId;

    // Verify chunked rows subcollection (65 rows with 50/chunk => 2 chunks)
    const chunks = fakeFs.writtenJobChunks[alphaJob1Id] ?? [];
    assert.strictEqual(chunks.length, 2, '65 rows should be split into 2 chunk documents');
    assert.strictEqual(chunks[0].data.tenantId, 'tenant-alpha');
    assert.strictEqual(chunks[0].data.ownerId, 'user-alpha');
    assert.strictEqual(fakeFs.writtenJobs[alphaJob1Id].rowChunkCount, 2);
    assert.strictEqual(fakeFs.writtenJobs[alphaJob1Id].fileName, 'alpha-batch-1.csv');

    await new Promise((r) => setTimeout(r, 10));

    const res2 = await fetch(`${first.url}/api/import/csv`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'alpha-batch-2.csv',
        rows: [{ erfNumber: '2001', wkt: 'POINT (18.42 -33.92)' }],
      }),
    });
    assert.strictEqual(res2.status, 200);
    alphaJob2Id = ((await res2.json()) as { jobId: string }).jobId;

    const resBeta = await fetch(`${first.url}/api/import/csv`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-tenant': 'tenant-beta',
        'x-test-uid': 'user-beta',
      },
      body: JSON.stringify({
        fileName: 'beta-secret.csv',
        rows: [{ erfNumber: '3001', wkt: 'POINT (18.43 -33.93)' }],
      }),
    });
    assert.strictEqual(resBeta.status, 200);
    betaJobId = ((await resBeta.json()) as { jobId: string }).jobId;
  } finally {
    await new Promise<void>((resolve) => first.srv.close(() => resolve()));
  }

  // Instance 2: brand-new router instance with EMPTY in-memory Map (simulates server restart)
  const restarted = await buildServer();
  try {
    // Unauthenticated history request returns 401
    const unauthHistory = await fetch(`${restarted.url}/api/import/history`, {
      headers: { 'x-test-uid': 'UNAUTHENTICATED' },
    });
    assert.strictEqual(unauthHistory.status, 401);

    // Tenant-alpha history returns only tenant-alpha jobs ordered by createdAt desc
    const alphaHistoryRes = await fetch(`${restarted.url}/api/import/history`);
    assert.strictEqual(alphaHistoryRes.status, 200);
    const alphaHistory = (await alphaHistoryRes.json()) as { jobs: Array<{ jobId: string; fileName: string }> };
    assert.strictEqual(alphaHistory.jobs.length, 2);
    assert.strictEqual(alphaHistory.jobs[0].jobId, alphaJob2Id, 'newest job must appear first');
    assert.strictEqual(alphaHistory.jobs[1].jobId, alphaJob1Id);
    assert.ok(alphaHistory.jobs.every((j) => j.jobId !== betaJobId), 'must never leak other tenant jobs');

    // Status fallback after restart reconstructs all 65 chunked enrichedRows + columnMapping
    const statusRes = await fetch(`${restarted.url}/api/import/${alphaJob1Id}/status`);
    assert.strictEqual(statusRes.status, 200);
    const hydrated = (await statusRes.json()) as ImportJobBody;
    assert.strictEqual(hydrated.jobId, alphaJob1Id);
    assert.strictEqual(hydrated.enrichedRows.length, 65);
    assert.strictEqual(hydrated.enrichedRows[0].erfNumber, '1000');
    assert.strictEqual(hydrated.enrichedRows[64].erfNumber, '1064');
    assert.deepEqual(hydrated.columnMapping, { erfNumber: 'erfNumber', wkt: 'wkt' });
    assert.ok(hydrated.resultLayerId);

    // Cross-tenant status fallback returns 404
    const crossTenantRes = await fetch(`${restarted.url}/api/import/${betaJobId}/status`);
    assert.strictEqual(crossTenantRes.status, 404, 'cross-tenant Firestore fallback must return 404');
  } finally {
    await new Promise<void>((resolve) => restarted.srv.close(() => resolve()));
  }
});

test('POST /api/import/gis/preview + /api/import/gis/enrich processes >500 features via chunked persistence without erfNumber attribute', async () => {
  const layerBatchSizes: number[] = [];
  let layerParentDoc: Record<string, unknown> | null = null;
  const jobChunkDocs: Array<{ docId: string; rowCount: number }> = [];
  const stagedDocs: Record<string, Record<string, unknown>> = {};
  const stagedChunks: Record<string, Record<string, Record<string, unknown>>> = {};
  const jobDocs: Record<string, Record<string, unknown>> = {};
  const jobRows: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {};

  const mockDb = {
    collection: (name: string) => ({
      doc: (docId: string) => ({
        set: async (data: Record<string, unknown>) => {
          if (name === 'imported_geojson') {
            layerParentDoc = data;
          } else if (name === 'gis_staged_uploads') {
            stagedDocs[docId] = data;
          } else if (name === 'import_jobs') {
            jobDocs[docId] = data;
          }
        },
        get: async () => {
          if (name === 'gis_staged_uploads' && stagedDocs[docId]) {
            return { id: docId, exists: true, data: () => stagedDocs[docId] };
          }
          if (name === 'import_jobs' && jobDocs[docId]) {
            return { id: docId, exists: true, data: () => jobDocs[docId] };
          }
          return { id: docId, exists: false, data: () => undefined };
        },
        delete: async () => {
          if (name === 'gis_staged_uploads') delete stagedDocs[docId];
        },
        collection: (subName: string) => ({
          doc: (subDocId: string) => ({
            __colName: name,
            __docId: docId,
            __subName: subName,
            __subDocId: subDocId,
          }),
          get: async () => {
            if (name === 'gis_staged_uploads' && subName === 'chunks') {
              const map = stagedChunks[docId] ?? {};
              return {
                docs: Object.entries(map).map(([id, data]) => ({ id, exists: true, data: () => data })),
              };
            }
            if (name === 'import_jobs' && subName === 'rows') {
              return {
                docs: (jobRows[docId] ?? []).map((c) => ({ id: c.id, exists: true, data: () => c.data })),
              };
            }
            return { docs: [] };
          },
        }),
      }),
    }),
    batch: () => {
      const ops: Array<{ colName: string; docId: string; subName: string; subDocId: string; data: Record<string, unknown> }> = [];
      const deletes: Array<{ colName: string; docId: string; subName: string; subDocId: string }> = [];
      return {
        set: (ref: { __colName: string; __docId: string; __subName: string; __subDocId: string }, data: Record<string, unknown>) => {
          ops.push({ colName: ref.__colName, docId: ref.__docId, subName: ref.__subName, subDocId: ref.__subDocId, data });
        },
        delete: (ref: { __colName: string; __docId: string; __subName: string; __subDocId: string }) => {
          deletes.push({ colName: ref.__colName, docId: ref.__docId, subName: ref.__subName, subDocId: ref.__subDocId });
        },
        commit: async () => {
          const geoOps = ops.filter((o) => o.colName === 'imported_geojson');
          if (geoOps.length > 0) {
            layerBatchSizes.push(geoOps.length);
          }
          const jobOps = ops.filter((o) => o.colName === 'import_jobs' && o.subName === 'rows');
          for (const op of jobOps) {
            jobChunkDocs.push({ docId: op.subDocId, rowCount: Number(op.data.rowCount ?? 0) });
            jobRows[op.docId] = jobRows[op.docId] ?? [];
            jobRows[op.docId].push({ id: op.subDocId, data: op.data });
          }
          const stagedOps = ops.filter((o) => o.colName === 'gis_staged_uploads' && o.subName === 'chunks');
          for (const op of stagedOps) {
            stagedChunks[op.docId] = stagedChunks[op.docId] ?? {};
            stagedChunks[op.docId][op.subDocId] = op.data;
          }
          for (const del of deletes) {
            if (del.colName === 'gis_staged_uploads' && del.subName === 'chunks' && stagedChunks[del.docId]) {
              delete stagedChunks[del.docId][del.subDocId];
            }
          }
        },
      };
    },
  };

  let pointLookupCount = 0;
  const app = express();
  app.use(express.json());
  app.use((r, _res, next) => {
    const tenant = (r.headers['x-test-tenant'] as string) || 'tenant-gis';
    const uid = (r.headers['x-test-uid'] as string) || 'user-gis';
    (r as AuthedRequest).auth = { identity: { uid, tenantId: tenant } };
    next();
  });
  app.use(
    createImportRouter({
      getDb: () => mockDb as unknown as Firestore,
      getAdminApp: stubDeps.getAdminApp,
      enrichmentDeps: {
        maxConcurrency: 16,
        queryParcelsByPoint: async (lng: number, lat: number) => {
          pointLookupCount += 1;
          return [
            {
              type: 'Feature',
              properties: {
                PRTY_NMBR: `ERF-${pointLookupCount}`,
                OFC_SBRB_NAME: 'SEA POINT',
                FULL_ADR: `${pointLookupCount} MAIN RD, SEA POINT`,
                Shape__Area: 520.5,
              },
              geometry: {
                type: 'Polygon',
                coordinates: [[[lng - 0.0001, lat - 0.0001], [lng + 0.0001, lat - 0.0001], [lng + 0.0001, lat + 0.0001], [lng - 0.0001, lat + 0.0001], [lng - 0.0001, lat - 0.0001]]],
              },
            },
          ];
        },
        queryZoningByPoint: async () => ({
          type: 'Feature',
          properties: { INT_ZONE_CODE: 'GR4', INT_ZONE_DESC: 'General Residential 4 (GR4)' },
          geometry: null as unknown as GeoJSON.Geometry,
        }),
      },
    }),
  );

  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const addr = srv.address() as { port: number };
  const url = `http://127.0.0.1:${addr.port}`;

  try {
    // Build a 600-feature GeoJSON portfolio (exceeding the 500-row client CSV cap) with NO erfNumber attributes
    const features = Array.from({ length: 600 }, (_, i) => {
      const lng = 18.38 + (i % 30) * 0.001;
      const lat = -33.91 - Math.floor(i / 30) * 0.001;
      return {
        type: 'Feature',
        properties: { site_label: `Portfolio Site ${i + 1}` },
        geometry: {
          type: 'Polygon',
          coordinates: [[[lng, lat], [lng + 0.0005, lat], [lng + 0.0005, lat + 0.0005], [lng, lat + 0.0005], [lng, lat]]],
        },
      };
    });

    const form = new FormData();
    form.append(
      'file',
      new Blob([JSON.stringify({ type: 'FeatureCollection', features })], { type: 'application/geo+json' }),
      'enterprise_600.geojson',
    );

    const previewRes = await fetch(`${url}/api/import/gis/preview`, { method: 'POST', body: form });
    assert.strictEqual(previewRes.status, 200);
    const preview = (await previewRes.json()) as GisPreviewBody;
    assert.ok(preview.uploadId);
    assert.strictEqual(preview.format, 'geojson');
    assert.strictEqual(preview.totalFeatureCount, 600);
    assert.strictEqual(preview.validFeatureCount, 600);

    // Enrich synchronously via uploadId
    const enrichRes = await fetch(`${url}/api/import/gis/enrich`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId: preview.uploadId, async: false }),
    });
    assert.strictEqual(enrichRes.status, 200);
    const job = (await enrichRes.json()) as ImportJobBody;
    assert.strictEqual(job.status, 'completed');
    assert.strictEqual(job.rowCount, 600);
    assert.strictEqual(job.matchedCount, 600);
    assert.strictEqual(job.failedCount, 0);
    assert.ok(job.resultLayerId);
    assert.strictEqual(pointLookupCount, 600, 'spatial lookup must run even without erfNumber');
    assert.strictEqual(job.enrichedRows[0].zoningCode, 'GR4');
    assert.strictEqual(job.enrichedRows[0].suburb, 'SEA POINT');
    assert.strictEqual(job.enrichedRows[0].verificationStatus, 'verified-source-record');

    // Verify chunked Firestore persistence (>400 features split into 400 + 200 batches)
    assert.deepEqual(layerBatchSizes, [400, 200]);
    assert.ok(layerParentDoc);
    const parentDoc = layerParentDoc as unknown as PersistedLayerDoc;
    assert.strictEqual(parentDoc.tenantId, 'tenant-gis');
    assert.strictEqual(parentDoc.featuresReady, true);
    assert.strictEqual(parentDoc.featureCount, 600);
    assert.strictEqual(jobChunkDocs.reduce((sum, c) => sum + c.rowCount, 0), 600);

    // Verify tenant-scoped status polling
    const ownStatus = await fetch(`${url}/api/import/${job.jobId}/status`);
    assert.strictEqual(ownStatus.status, 200);
    const otherTenantStatus = await fetch(`${url}/api/import/${job.jobId}/status`, {
      headers: { 'x-test-tenant': 'tenant-other', 'x-test-uid': 'user-other' },
    });
    assert.strictEqual(otherTenantStatus.status, 404);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('POST /api/import/gis/normalize normalizes KML overlay, optionally triggers async CoCT enrichment, and enforces per-tenant rate limits + 400 security rejections', async () => {
  const app = express();
  app.use(express.json());
  app.use((r, _res, next) => {
    const tenant = (r.headers['x-test-tenant'] as string) || 'tenant-a';
    const uid = (r.headers['x-test-uid'] as string) || 'user-a';
    (r as AuthedRequest).auth = { identity: { uid, tenantId: tenant } };
    next();
  });
  app.use(
    createImportRouter({
      getDb: () => null,
      getAdminApp: stubDeps.getAdminApp,
      gisUploadRateLimitMax: 2,
      enrichmentDeps: {
        queryParcelsByPoint: async () => [],
        queryZoningByPoint: async () => null,
      },
    }),
  );

  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const addr = srv.address() as { port: number };
  const url = `http://127.0.0.1:${addr.port}`;

  try {
    const validKml = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>Site A</name><Point><coordinates>18.4241,-33.9249,0</coordinates></Point></Placemark></Document></kml>`;
    const form1 = new FormData();
    form1.append('file', new Blob([validKml], { type: 'application/vnd.google-earth.kml+xml' }), 'site_a.kml');
    form1.append('layerName', 'My KML Overlay');
    form1.append('enrichWithCoct', 'true');

    const res1 = await fetch(`${url}/api/import/gis/normalize`, { method: 'POST', body: form1 });
    assert.strictEqual(res1.status, 201);
    const body1 = (await res1.json()) as GisNormalizeBody;
    assert.strictEqual(body1.format, 'kml');
    assert.strictEqual(body1.layerName, 'My KML Overlay');
    assert.strictEqual(body1.validFeatureCount, 1);
    assert.ok(typeof body1.jobId === 'string' && body1.jobId.startsWith('import-'));

    // Second request from tenant-a with XXE payload returns 400
    const xxeKml = `<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><kml><Document><Placemark><Point><coordinates>18.42,-33.92</coordinates></Point></Placemark></Document></kml>`;
    const form2 = new FormData();
    form2.append('file', new Blob([xxeKml], { type: 'application/xml' }), 'evil.kml');
    const res2 = await fetch(`${url}/api/import/gis/normalize`, { method: 'POST', body: form2 });
    assert.strictEqual(res2.status, 400);
    const body2 = (await res2.json()) as { error: { code: string } };
    assert.strictEqual(body2.error.code, 'UNSAFE_XML_ENTITY');

    // Third request from tenant-a hits per-tenant rate limit (429)
    const form3 = new FormData();
    form3.append('file', new Blob([validKml], { type: 'application/vnd.google-earth.kml+xml' }), 'site_a.kml');
    const res3 = await fetch(`${url}/api/import/gis/normalize`, { method: 'POST', body: form3 });
    assert.strictEqual(res3.status, 429);

    // Tenant-b is isolated and still allowed (201)
    const formB = new FormData();
    formB.append('file', new Blob([validKml], { type: 'application/vnd.google-earth.kml+xml' }), 'site_b.kml');
    const resB = await fetch(`${url}/api/import/gis/normalize`, {
      method: 'POST',
      headers: { 'x-test-tenant': 'tenant-b', 'x-test-uid': 'user-b' },
      body: formB,
    });
    assert.strictEqual(resB.status, 201);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('GET /api/import/:jobId/status?view=summary omits rows, skips Firestore rows subcollection on cache miss, caches full hydration, and strips enrichedRows geometry.coordinates while preserving imported_geojson geometries', async () => {
  const jobDocs = new Map<string, Record<string, unknown>>();
  const jobRowChunks = new Map<string, Map<string, Record<string, unknown>>>();
  const persistedLayerFeatures = new Map<string, Array<Record<string, unknown>>>();

  let parentGetCount = 0;
  let rowsSubcollectionGetCount = 0;

  const polygonGeom: GeoJSON.Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [18.410, -33.910],
        [18.412, -33.910],
        [18.412, -33.908],
        [18.410, -33.908],
        [18.410, -33.910],
      ],
    ],
  };

  const mockDb = {
    collection: (name: string) => ({
      doc: (docId: string) => ({
        set: async (data: Record<string, unknown>) => {
          if (name === 'import_jobs') {
            jobDocs.set(docId, { ...data });
          }
        },
        get: async () => {
          if (name === 'import_jobs') {
            parentGetCount += 1;
            const found = jobDocs.get(docId);
            return { id: docId, exists: Boolean(found), data: () => found };
          }
          return { id: docId, exists: false, data: () => undefined };
        },
        collection: (subName: string) => ({
          doc: (subDocId: string) => ({
            __colName: name,
            __docId: docId,
            __subName: subName,
            __subDocId: subDocId,
          }),
          get: async () => {
            if (name === 'import_jobs' && subName === 'rows') {
              rowsSubcollectionGetCount += 1;
              const chunks = jobRowChunks.get(docId);
              const docs = chunks
                ? Array.from(chunks.entries()).map(([id, data]) => ({ id, data: () => data }))
                : [];
              return { docs };
            }
            return { docs: [] };
          },
        }),
      }),
    }),
    batch: () => {
      const ops: Array<{ colName: string; docId: string; subName: string; subDocId: string; data: Record<string, unknown> }> = [];
      return {
        set: (
          ref: { __colName: string; __docId: string; __subName: string; __subDocId: string },
          data: Record<string, unknown>,
        ) => {
          ops.push({
            colName: ref.__colName,
            docId: ref.__docId,
            subName: ref.__subName,
            subDocId: ref.__subDocId,
            data,
          });
        },
        commit: async () => {
          for (const op of ops) {
            if (op.colName === 'import_jobs' && op.subName === 'rows') {
              if (!jobRowChunks.has(op.docId)) jobRowChunks.set(op.docId, new Map());
              jobRowChunks.get(op.docId)!.set(op.subDocId, { ...op.data });
            } else if (op.colName === 'imported_geojson' && op.subName === 'features') {
              if (!persistedLayerFeatures.has(op.docId)) persistedLayerFeatures.set(op.docId, []);
              persistedLayerFeatures.get(op.docId)!.push({ ...op.data });
            }
          }
        },
      };
    },
  };

  async function buildServer() {
    const app = express();
    app.use(express.json());
    app.use((r, _res, next) => {
      const tenant = (r.headers['x-test-tenant'] as string) || 'tenant-alpha';
      const uid = (r.headers['x-test-uid'] as string) || 'user-alpha';
      (r as AuthedRequest).auth = { identity: { uid, tenantId: tenant } };
      next();
    });
    app.use(
      createImportRouter({
        getDb: () => mockDb as unknown as Firestore,
        getAdminApp: () => ({} as unknown as AdminApp),
        enrichmentDeps: {
          queryParcelsByPoint: async () => [
            {
              type: 'Feature',
              geometry: polygonGeom,
              properties: {
                PRTY_NMBR: '5001',
                OFC_SBRB_NAME: 'GREEN POINT',
                ADR_NO: '42',
                STR_NAME: 'SOMERSET RD',
                SHAPE_AREA: 650,
              },
            },
          ],
          queryZoningByPoint: async () => ({
            type: 'Feature',
            geometry: polygonGeom,
            properties: { INT_ZONE_CODE: 'GR4', INT_ZONE_DESC: 'General Residential 4' },
          }),
        },
      }),
    );

    const http = await import('node:http');
    const srv = http.createServer(app);
    srv.listen(0);
    await new Promise<void>((resolve) => srv.once('listening', resolve));
    const addr = srv.address() as { port: number };
    return { srv, url: `http://127.0.0.1:${addr.port}` };
  }

  let jobId = '';
  let resultLayerId = '';

  const first = await buildServer();
  try {
    const createRes = await fetch(`${first.url}/api/import/csv`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'polygon-batch.csv',
        rows: [
          { latitude: -33.909, longitude: 18.411 },
          { latitude: -33.909, longitude: 18.411 },
        ],
      }),
    });
    assert.strictEqual(createRes.status, 200);
    const created = (await createRes.json()) as ImportJobBody;
    jobId = created.jobId;
    resultLayerId = created.resultLayerId ?? '';

    // 1. Returned enrichedRows keep geometry.type and strip geometry.coordinates
    assert.strictEqual(created.enrichedRows.length, 2);
    assert.deepEqual(created.enrichedRows[0].geometry, { type: 'Polygon' });
    assert.strictEqual('coordinates' in (created.enrichedRows[0].geometry ?? {}), false);

    // 2. Persisted import_jobs/{jobId}/rows chunks also strip geometry.coordinates
    const chunks = jobRowChunks.get(jobId);
    assert.ok(chunks && chunks.size >= 1, 'expected persisted row chunks');
    const chunkRows = JSON.parse(String(Array.from(chunks.values())[0].rowsJson)) as Array<{ geometry: Record<string, unknown> }>;
    assert.deepEqual(chunkRows[0].geometry, { type: 'Polygon' });
    assert.strictEqual('coordinates' in chunkRows[0].geometry, false);

    // 3. imported_geojson/{layerId}/features retains full GeoJSON polygon coordinates
    const layerFeatures = persistedLayerFeatures.get(resultLayerId) as unknown as PersistedFeatureDoc[] | undefined;
    assert.ok(layerFeatures && layerFeatures.length === 2, 'expected persisted layer features');
    assert.strictEqual(layerFeatures[0].geometry.type, 'Polygon');
    assert.deepEqual(layerFeatures[0].geometry.coordinates, polygonGeom.coordinates);
    assert.deepEqual(layerFeatures[0].feature.geometry.coordinates, polygonGeom.coordinates);

    // 4. ?view=summary returns summary fields only and enforces tenant isolation
    const summaryMemRes = await fetch(`${first.url}/api/import/${jobId}/status?view=summary`);
    assert.strictEqual(summaryMemRes.status, 200);
    const summaryMem = (await summaryMemRes.json()) as Record<string, unknown>;
    assert.strictEqual(summaryMem.jobId, jobId);
    assert.strictEqual(summaryMem.status, 'completed');
    assert.strictEqual(summaryMem.matchedCount, 2);
    assert.strictEqual(summaryMem.resultLayerId, resultLayerId);
    assert.strictEqual('enrichedRows' in summaryMem, false, 'summary response must omit enrichedRows');
    assert.strictEqual('errorRows' in summaryMem, false, 'summary response must omit errorRows');

    const crossTenantSummary = await fetch(`${first.url}/api/import/${jobId}/status?view=summary`, {
      headers: { 'x-test-tenant': 'tenant-other', 'x-test-uid': 'user-other' },
    });
    assert.strictEqual(crossTenantSummary.status, 404);
  } finally {
    await new Promise<void>((resolve) => first.srv.close(() => resolve()));
  }

  // Fresh router instance with empty in-memory hydratedJobCache (cache miss)
  parentGetCount = 0;
  rowsSubcollectionGetCount = 0;
  const restarted = await buildServer();
  try {
    // 5. Cache-miss ?view=summary executes 1 parent doc read and 0 rows subcollection reads
    const summaryMissRes = await fetch(`${restarted.url}/api/import/${jobId}/status?view=summary`);
    assert.strictEqual(summaryMissRes.status, 200);
    const summaryMiss = (await summaryMissRes.json()) as Record<string, unknown>;
    assert.strictEqual(summaryMiss.jobId, jobId);
    assert.strictEqual(summaryMiss.status, 'completed');
    assert.strictEqual('enrichedRows' in summaryMiss, false);
    assert.strictEqual('errorRows' in summaryMiss, false);
    assert.strictEqual(parentGetCount, 1, 'summary cache miss must execute exactly 1 parent doc read');
    assert.strictEqual(rowsSubcollectionGetCount, 0, 'summary cache miss must execute 0 rows subcollection reads');

    // Cross-tenant summary cache miss still returns 404 and 0 rows subcollection reads
    const crossTenantMiss = await fetch(`${restarted.url}/api/import/${jobId}/status?view=summary`, {
      headers: { 'x-test-tenant': 'tenant-other', 'x-test-uid': 'user-other' },
    });
    assert.strictEqual(crossTenantMiss.status, 404);
    assert.strictEqual(rowsSubcollectionGetCount, 0);

    // 6. Full GET /status after summary miss hydrates rows once (proving summary did not poison cache)
    const fullMissRes = await fetch(`${restarted.url}/api/import/${jobId}/status`);
    assert.strictEqual(fullMissRes.status, 200);
    const fullHydrated = (await fullMissRes.json()) as ImportJobBody;
    assert.strictEqual(fullHydrated.enrichedRows.length, 2);
    assert.deepEqual(fullHydrated.enrichedRows[0].geometry, { type: 'Polygon' });
    assert.strictEqual('coordinates' in (fullHydrated.enrichedRows[0].geometry ?? {}), false);
    assert.strictEqual(rowsSubcollectionGetCount, 1, 'first full status miss must read rows subcollection once');

    const parentReadsAfterFirstFull = parentGetCount;
    const rowReadsAfterFirstFull = rowsSubcollectionGetCount;

    // 7. Second full GET /status hits in-memory cache with 0 additional Firestore reads
    const fullCachedRes = await fetch(`${restarted.url}/api/import/${jobId}/status`);
    assert.strictEqual(fullCachedRes.status, 200);
    const fullCached = (await fullCachedRes.json()) as ImportJobBody;
    assert.strictEqual(fullCached.enrichedRows.length, 2);
    assert.strictEqual(parentGetCount, parentReadsAfterFirstFull, 'cached full read must not re-read parent doc');
    assert.strictEqual(rowsSubcollectionGetCount, rowReadsAfterFirstFull, 'cached full read must not re-read rows chunks');
  } finally {
    await new Promise<void>((resolve) => restarted.srv.close(() => resolve()));
  }
});


test('GET /api/import/:jobId/status?view=summary, /rows pagination with bounded Firestore reads, compact geometry, and byte-equivalent /export.csv', async () => {
  const { buildEnrichedImportCsvContent } = await import('../../utils/enrichedImportCsv.ts');
  type EnrichedRowShape = {
    row: number;
    status: 'matched' | 'ambiguous' | 'failed';
    originalRow: Record<string, string | number | boolean | null>;
    geometry: { type: string; coordinates?: unknown } | null;
    provenance: string;
    [key: string]: unknown;
  };
  type StoredDoc = Record<string, unknown>;

  const writtenJobs: Record<string, StoredDoc> = {};
  const writtenJobChunks: Record<string, Record<string, StoredDoc>> = {};
  const writtenLayerFeatures: Record<string, StoredDoc[]> = {};

  let parentDocReads = 0;
  let singleChunkReads = 0;
  let fullSubcollectionReads = 0;
  const resetReadCounters = () => {
    parentDocReads = 0;
    singleChunkReads = 0;
    fullSubcollectionReads = 0;
  };

  const mockDb = {
    collection: (name: string) => ({
      doc: (docId: string) => ({
        set: async (data: StoredDoc) => {
          if (name === 'import_jobs') {
            writtenJobs[docId] = data;
          }
        },
        get: async () => {
          if (name === 'import_jobs') {
            parentDocReads += 1;
            const d = writtenJobs[docId];
            return { id: docId, exists: Boolean(d), data: () => d };
          }
          return { id: docId, exists: false, data: () => undefined };
        },
        collection: (subName: string) => ({
          doc: (subDocId: string) => ({
            __colName: name,
            __parentId: docId,
            __subName: subName,
            __subDocId: subDocId,
            get: async () => {
              if (name === 'import_jobs' && subName === 'rows') {
                singleChunkReads += 1;
                const chunkData = writtenJobChunks[docId]?.[subDocId];
                return { id: subDocId, exists: Boolean(chunkData), data: () => chunkData };
              }
              return { id: subDocId, exists: false, data: () => undefined };
            },
          }),
          get: async () => {
            if (name === 'import_jobs' && subName === 'rows') {
              fullSubcollectionReads += 1;
              const chunksMap = writtenJobChunks[docId] ?? {};
              return {
                docs: Object.entries(chunksMap).map(([id, data]) => ({
                  id,
                  data: () => data,
                })),
              };
            }
            return { docs: [] };
          },
        }),
      }),
    }),
    batch: () => {
      const ops: Array<{ colName: string; parentId: string; subName: string; subDocId: string; data: StoredDoc }> = [];
      return {
        set: (
          ref: { __colName: string; __parentId: string; __subName: string; __subDocId: string },
          data: StoredDoc,
        ) => {
          ops.push({
            colName: ref.__colName,
            parentId: ref.__parentId,
            subName: ref.__subName,
            subDocId: ref.__subDocId,
            data,
          });
        },
        commit: async () => {
          for (const op of ops) {
            if (op.colName === 'import_jobs' && op.subName === 'rows') {
              writtenJobChunks[op.parentId] = writtenJobChunks[op.parentId] ?? {};
              writtenJobChunks[op.parentId][op.subDocId] = op.data;
            } else if (op.colName === 'imported_geojson' && op.subName === 'features') {
              writtenLayerFeatures[op.parentId] = writtenLayerFeatures[op.parentId] ?? [];
              writtenLayerFeatures[op.parentId].push(op.data);
            }
          }
        },
      };
    },
  };

  const buildServer = async () => {
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use((r, _res, next) => {
      const uid = r.headers['x-test-uid'] as string | undefined;
      if (uid !== 'UNAUTHENTICATED') {
        const tenant = (r.headers['x-test-tenant'] as string) || 'tenant-page';
        (r as express.Request & { auth?: { identity: { uid: string; tenantId: string } } }).auth = {
          identity: { uid: uid || 'user-page', tenantId: tenant },
        };
      }
      next();
    });
    app.use(
      createImportRouter({
        getDb: () => mockDb as unknown as import('firebase-admin/firestore').Firestore,
        getAdminApp: stubDeps.getAdminApp,
        enrichmentDeps: {
          maxConcurrency: 16,
          queryParcelsByPoint: async (lng: number, lat: number) => [
            {
              type: 'Feature',
              properties: {
                PRTY_NMBR: `ERF-${Math.round((lng - 18.4) * 100000)}`,
                OFC_SBRB_NAME: 'GREEN POINT',
                FULL_ADR: '42 SOMERSET RD, "UNIT A", GREEN POINT',
                Shape__Area: 610.25,
              },
              geometry: {
                type: 'Polygon',
                coordinates: [[
                  [lng - 0.0001, lat - 0.0001],
                  [lng + 0.0001, lat - 0.0001],
                  [lng + 0.0001, lat + 0.0001],
                  [lng - 0.0001, lat + 0.0001],
                  [lng - 0.0001, lat - 0.0001],
                ]],
              },
            },
          ],
          queryZoningByPoint: async () => ({
            type: 'Feature',
            properties: { INT_ZONE_CODE: 'GR4', INT_ZONE_DESC: 'General Residential 4 (GR4)' },
            geometry: null as unknown as GeoJSON.Geometry,
          }),
        },
      }),
    );
    const http = await import('node:http');
    const srv = http.createServer(app);
    srv.listen(0);
    await new Promise<void>((resolve) => srv.once('listening', resolve));
    const { port } = srv.address() as { port: number };
    return { srv, url: `http://127.0.0.1:${port}` };
  };

  // Build 125 rows (3 chunks: 50 + 50 + 25), mixing matched and failed (Null Island [0,0] on every 10th row)
  const batchRows = Array.from({ length: 125 }, (_, i) => {
    const isFailed = (i + 1) % 10 === 0;
    return {
      client_ref: `REF-${i + 1}`,
      notes: i % 3 === 0 ? 'Corner plot, "North" side' : 'Standard',
      wkt: isFailed
        ? 'POINT (0 0)'
        : `POINT (${(18.41 + i * 0.0001).toFixed(5)} -33.91)`,
    };
  });

  let jobId = '';
  let resultLayerId = '';
  let fullEnrichedRowsFromCreate: EnrichedRowShape[] = [];

  // Instance 1: create job and test endpoints
  const inst1 = await buildServer();
  try {
    const createRes = await fetch(`${inst1.url}/api/import/csv`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'portfolio_125.csv',
        columnMapping: { wkt: 'wkt' },
        rows: batchRows,
      }),
    });
    assert.strictEqual(createRes.status, 200);
    const created = (await createRes.json()) as {
      jobId: string;
      resultLayerId: string;
      rowCount: number;
      failedCount: number;
      matchedCount: number;
      enrichedRows: EnrichedRowShape[];
    };
    jobId = created.jobId;
    resultLayerId = created.resultLayerId;
    fullEnrichedRowsFromCreate = created.enrichedRows;

    assert.strictEqual(created.rowCount, 125);
    assert.strictEqual(created.failedCount, 12);
    assert.strictEqual(created.matchedCount, 113);

    // Compact geometry check on serialized response & persisted chunks
    assert.deepEqual(created.enrichedRows[0].geometry, { type: 'Polygon' });
    assert.strictEqual('coordinates' in (created.enrichedRows[0].geometry ?? {}), false);

    const chunk0Parsed = JSON.parse(String(writtenJobChunks[jobId]['chunk-0'].rowsJson)) as EnrichedRowShape[];
    assert.deepEqual(chunk0Parsed[0].geometry, { type: 'Polygon' });
    assert.strictEqual('coordinates' in (chunk0Parsed[0].geometry ?? {}), false);

    // Full GeoJSON coordinates MUST remain intact in imported_geojson/{layerId}/features
    const layerFeatures = writtenLayerFeatures[resultLayerId] ?? [];
    assert.strictEqual(layerFeatures.length, 113);
    const firstFeatureGeom = layerFeatures[0].geometry as { type: string; coordinates?: unknown };
    assert.strictEqual(firstFeatureGeom.type, 'Polygon');
    assert.ok(Array.isArray(firstFeatureGeom.coordinates), 'imported_geojson features must keep full coordinates');

    // ?view=summary omits enrichedRows and errorRows and is < 1 KiB
    const memSummaryRes = await fetch(`${inst1.url}/api/import/${jobId}/status?view=summary`);
    assert.strictEqual(memSummaryRes.status, 200);
    const memSummaryText = await memSummaryRes.text();
    assert.ok(Buffer.byteLength(memSummaryText, 'utf8') < 1024, 'summary payload must be < 1 KiB');
    const memSummary = JSON.parse(memSummaryText) as Record<string, unknown>;
    assert.strictEqual('enrichedRows' in memSummary, false);
    assert.strictEqual('errorRows' in memSummary, false);
    assert.strictEqual(memSummary.matchedCount, 113);
    assert.strictEqual(memSummary.failedCount, 12);

    // /export.csv matches buildEnrichedImportCsvContent byte-for-byte
    const expectedFullCsv = buildEnrichedImportCsvContent(
      fullEnrichedRowsFromCreate,
      ['client_ref', 'notes', 'wkt'],
    );
    const expectedErrCsv = buildEnrichedImportCsvContent(
      fullEnrichedRowsFromCreate,
      ['client_ref', 'notes', 'wkt'],
      { errorsOnly: true },
    );

    const memFullCsvRes = await fetch(`${inst1.url}/api/import/${jobId}/export.csv`);
    assert.strictEqual(memFullCsvRes.status, 200);
    assert.match(memFullCsvRes.headers.get('content-type') ?? '', /text\/csv/i);
    assert.match(memFullCsvRes.headers.get('content-disposition') ?? '', /capewise_import_.*_enriched\.csv/);
    const memFullCsvBuf = Buffer.from(await memFullCsvRes.arrayBuffer());
    assert.strictEqual(
      Buffer.compare(memFullCsvBuf, Buffer.from(expectedFullCsv, 'utf8')),
      0,
      'full CSV export must be byte-equivalent to buildEnrichedImportCsvContent',
    );

    const memErrCsvRes = await fetch(`${inst1.url}/api/import/${jobId}/export.csv?errorsOnly=true`);
    assert.strictEqual(memErrCsvRes.status, 200);
    assert.match(memErrCsvRes.headers.get('content-disposition') ?? '', /capewise_import_.*_errors\.csv/);
    const memErrCsvBuf = Buffer.from(await memErrCsvRes.arrayBuffer());
    assert.strictEqual(
      Buffer.compare(memErrCsvBuf, Buffer.from(expectedErrCsv, 'utf8')),
      0,
      'errorsOnly CSV export must be byte-equivalent to buildEnrichedImportCsvContent',
    );
  } finally {
    await new Promise<void>((resolve) => inst1.srv.close(() => resolve()));
  }

  type RowsPageBody = {
    rows: EnrichedRowShape[];
    hasMore: boolean;
    nextCursor: string | null;
    totalCount: number;
  };

  // Instance 2: fresh router instance — verify Firestore read bounds
  const inst2 = await buildServer();
  try {
    // 1. Summary status reads ONLY parent doc (at most 1 Firestore read, 0 chunk reads)
    resetReadCounters();
    const summaryRes = await fetch(`${inst2.url}/api/import/${jobId}/status?view=summary`);
    assert.strictEqual(summaryRes.status, 200);
    const summaryText = await summaryRes.text();
    assert.ok(Buffer.byteLength(summaryText, 'utf8') < 1024);
    assert.strictEqual(parentDocReads, 1, 'summary status must perform exactly 1 parent doc read');
    assert.strictEqual(singleChunkReads, 0, 'summary status must not read chunk docs');
    assert.strictEqual(fullSubcollectionReads, 0, 'summary status must not scan rows subcollection');

    // 2. Paginated /rows page 1 (limit=50, status=all) reads ONLY 1 parent + 1 chunk (NOT all 3 chunks!)
    resetReadCounters();
    const page1Res = await fetch(`${inst2.url}/api/import/${jobId}/rows?status=all&limit=50`);
    assert.strictEqual(page1Res.status, 200);
    const page1 = (await page1Res.json()) as RowsPageBody;
    assert.strictEqual(page1.rows.length, 50);
    assert.strictEqual(page1.hasMore, true);
    assert.ok(typeof page1.nextCursor === 'string' && page1.nextCursor.length > 0);
    assert.strictEqual(page1.totalCount, 125);
    assert.strictEqual(page1.rows[0].row, 1);
    assert.strictEqual(page1.rows[49].row, 50);
    assert.deepEqual(page1.rows[0].geometry, { type: 'Polygon' });
    assert.strictEqual('coordinates' in (page1.rows[0].geometry ?? {}), false);
    assert.strictEqual(parentDocReads, 1);
    assert.strictEqual(singleChunkReads, 1, 'page 1 of 50 rows must read only chunk-0, not all chunks');
    assert.strictEqual(fullSubcollectionReads, 0, 'paginated rows must never call rowsCol.get()');

    // Walk remaining pages to verify complete, ordered pagination
    const page2Res = await fetch(
      `${inst2.url}/api/import/${jobId}/rows?status=all&limit=50&cursor=${encodeURIComponent(page1.nextCursor)}`,
    );
    assert.strictEqual(page2Res.status, 200);
    const page2 = (await page2Res.json()) as RowsPageBody;
    assert.strictEqual(page2.rows.length, 50);
    assert.strictEqual(page2.hasMore, true);
    assert.strictEqual(page2.rows[0].row, 51);
    assert.strictEqual(page2.rows[49].row, 100);

    const page3Res = await fetch(
      `${inst2.url}/api/import/${jobId}/rows?status=all&limit=50&cursor=${encodeURIComponent(page2.nextCursor ?? '')}`,
    );
    assert.strictEqual(page3Res.status, 200);
    const page3 = (await page3Res.json()) as RowsPageBody;
    assert.strictEqual(page3.rows.length, 25);
    assert.strictEqual(page3.hasMore, false);
    assert.strictEqual(page3.nextCursor, null);
    assert.strictEqual(page3.rows[0].row, 101);
    assert.strictEqual(page3.rows[24].row, 125);

    // Filtered status=failed and status=errors pagination
    const failedRes = await fetch(`${inst2.url}/api/import/${jobId}/rows?status=failed&limit=5`);
    assert.strictEqual(failedRes.status, 200);
    const failedPage = (await failedRes.json()) as RowsPageBody;
    assert.strictEqual(failedPage.rows.length, 5);
    assert.strictEqual(failedPage.totalCount, 12);
    assert.strictEqual(failedPage.hasMore, true);
    assert.ok(failedPage.rows.every((r) => r.status === 'failed'));

    // Invalid status and invalid cursor return 400
    const badStatusRes = await fetch(`${inst2.url}/api/import/${jobId}/rows?status=bogus`);
    assert.strictEqual(badStatusRes.status, 400);
    const badCursorRes = await fetch(`${inst2.url}/api/import/${jobId}/rows?cursor=not-valid-base64`);
    assert.strictEqual(badCursorRes.status, 400);

    // 3. Firestore streaming /export.csv is byte-equivalent to buildEnrichedImportCsvContent
    const expectedFullCsv = buildEnrichedImportCsvContent(
      fullEnrichedRowsFromCreate,
      ['client_ref', 'notes', 'wkt'],
    );
    const expectedErrCsv = buildEnrichedImportCsvContent(
      fullEnrichedRowsFromCreate,
      ['client_ref', 'notes', 'wkt'],
      { errorsOnly: true },
    );

    resetReadCounters();
    const fsFullCsvRes = await fetch(`${inst2.url}/api/import/${jobId}/export.csv`);
    assert.strictEqual(fsFullCsvRes.status, 200);
    const fsFullCsvBuf = Buffer.from(await fsFullCsvRes.arrayBuffer());
    assert.strictEqual(
      Buffer.compare(fsFullCsvBuf, Buffer.from(expectedFullCsv, 'utf8')),
      0,
      'Firestore full CSV export must be byte-equivalent to buildEnrichedImportCsvContent',
    );
    assert.strictEqual(fullSubcollectionReads, 0, 'CSV export should stream chunk-by-chunk instead of rowsCol.get()');

    const fsErrCsvRes = await fetch(`${inst2.url}/api/import/${jobId}/export.csv?errorsOnly=true`);
    assert.strictEqual(fsErrCsvRes.status, 200);
    const fsErrCsvBuf = Buffer.from(await fsErrCsvRes.arrayBuffer());
    assert.strictEqual(
      Buffer.compare(fsErrCsvBuf, Buffer.from(expectedErrCsv, 'utf8')),
      0,
      'Firestore errorsOnly CSV export must be byte-equivalent to buildEnrichedImportCsvContent',
    );

    // 4. Tenant isolation (404) & auth (401) across /status?view=summary, /rows, and /export.csv
    for (const endpoint of [
      `/api/import/${jobId}/status?view=summary`,
      `/api/import/${jobId}/rows`,
      `/api/import/${jobId}/export.csv`,
    ]) {
      const crossTenant = await fetch(`${inst2.url}${endpoint}`, {
        headers: { 'x-test-tenant': 'tenant-other', 'x-test-uid': 'user-other' },
      });
      assert.strictEqual(crossTenant.status, 404, `cross-tenant ${endpoint} must return 404`);

      const unauth = await fetch(`${inst2.url}${endpoint}`, {
        headers: { 'x-test-uid': 'UNAUTHENTICATED' },
      });
      assert.strictEqual(unauth.status, 401, `unauthenticated ${endpoint} must return 401`);
    }
  } finally {
    await new Promise<void>((resolve) => inst2.srv.close(() => resolve()));
  }
});

test('Firestore GIS staging & job status survive across fresh router instances with tenant isolation and TTL expiration', async () => {
  const fakeFs = makeFakeFirestore();

  const mountRouterInstance = async (overrides?: { stagedUploadTtlMs?: number; jobTtlMs?: number }) => {
    const app = express();
    app.use(express.json());
    app.use((r, _res, next) => {
      const tenant = (r.headers['x-test-tenant'] as string) || 'tenant-cloudrun';
      const uid = (r.headers['x-test-uid'] as string) || 'user-cloudrun';
      (r as unknown as { auth?: { identity: { uid: string; tenantId: string } } }).auth = {
        identity: { uid, tenantId: tenant },
      };
      next();
    });
    app.use(
      createImportRouter({
        getDb: () => fakeFs.db as unknown as import('firebase-admin/firestore').Firestore,
        getAdminApp: stubDeps.getAdminApp,
        stagedUploadTtlMs: overrides?.stagedUploadTtlMs,
        jobTtlMs: overrides?.jobTtlMs,
        enrichmentDeps: {
          queryParcelsByPoint: async (lng, lat) => [
            {
              type: 'Feature',
              properties: { PRTY_NMBR: '5001', OFC_SBRB_NAME: 'CLAREMONT' },
              geometry: {
                type: 'Polygon',
                coordinates: [[[lng, lat], [lng + 0.0005, lat], [lng + 0.0005, lat + 0.0005], [lng, lat + 0.0005], [lng, lat]]],
              },
            },
          ],
          queryZoningByPoint: async () => ({
            type: 'Feature',
            properties: { INT_ZONE_CODE: 'SR1', INT_ZONE_DESC: 'Single Residential 1' },
            geometry: null as unknown as GeoJSON.Geometry,
          }),
        },
      }),
    );

    const http = await import('node:http');
    const srv = http.createServer(app);
    srv.listen(0);
    await new Promise<void>((resolve) => srv.once('listening', resolve));
    const { port } = srv.address() as { port: number };
    return { srv, url: `http://127.0.0.1:${port}` };
  };

  // Instance 1: stage a 150-feature GeoJSON upload (forces multiple chunks in gis_staged_uploads/{uploadId}/chunks)
  const instance1 = await mountRouterInstance();
  let uploadId = '';
  try {
    const features = Array.from({ length: 150 }, (_, i) => ({
      type: 'Feature',
      properties: { label: `Parcel ${i + 1}` },
      geometry: { type: 'Point', coordinates: [18.42 + i * 0.0001, -33.92] },
    }));
    const form = new FormData();
    form.append(
      'file',
      new Blob([JSON.stringify({ type: 'FeatureCollection', features })], { type: 'application/geo+json' }),
      'multi_instance.geojson',
    );
    const previewRes = await fetch(`${instance1.url}/api/import/gis/preview`, { method: 'POST', body: form });
    assert.strictEqual(previewRes.status, 200);
    const previewBody = (await previewRes.json()) as { uploadId: string };
    uploadId = previewBody.uploadId;
    assert.ok(fakeFs.stagedUploads[uploadId], 'staged upload parent doc must be written to Firestore');
    assert.ok(
      Object.keys(fakeFs.stagedUploadChunks[uploadId] ?? {}).length >= 2,
      '150 staged features must be chunked across >= 2 Firestore chunk docs',
    );
  } finally {
    await new Promise<void>((resolve) => instance1.srv.close(() => resolve()));
  }

  // Instance 2 (fresh router): cross-tenant confirm must fail 404 without deleting; owning tenant confirm succeeds
  const instance2 = await mountRouterInstance();
  let jobId = '';
  try {
    const crossTenantConfirm = await fetch(`${instance2.url}/api/import/gis/enrich`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-tenant': 'tenant-intruder',
        'x-test-uid': 'user-intruder',
      },
      body: JSON.stringify({ uploadId, async: false }),
    });
    assert.strictEqual(crossTenantConfirm.status, 404, 'other tenant must not consume staged upload');
    assert.ok(fakeFs.stagedUploads[uploadId], 'failed cross-tenant lookup must not delete staged upload');

    const confirmRes = await fetch(`${instance2.url}/api/import/gis/enrich`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId, async: false }),
    });
    assert.strictEqual(confirmRes.status, 200);
    const job = (await confirmRes.json()) as { jobId: string; status: string; matchedCount: number };
    jobId = job.jobId;
    assert.strictEqual(job.status, 'completed');
    assert.strictEqual(job.matchedCount, 150);
    assert.strictEqual(fakeFs.stagedUploads[uploadId], undefined, 'consumed staged upload must be deleted from Firestore');
    assert.strictEqual(
      Object.keys(fakeFs.stagedUploadChunks[uploadId] ?? {}).length,
      0,
      'consumed staged upload chunks must be deleted from Firestore',
    );
  } finally {
    await new Promise<void>((resolve) => instance2.srv.close(() => resolve()));
  }

  // Instance 3 (another fresh router): job status polling succeeds for owning tenant and 404s for another tenant
  const instance3 = await mountRouterInstance({ stagedUploadTtlMs: 1, jobTtlMs: 30_000 });
  try {
    const statusRes = await fetch(`${instance3.url}/api/import/${jobId}/status`);
    assert.strictEqual(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as { jobId: string; status: string; enrichedRows: unknown[] };
    assert.strictEqual(statusBody.jobId, jobId);
    assert.strictEqual(statusBody.status, 'completed');
    assert.strictEqual(statusBody.enrichedRows.length, 150);

    const otherTenantStatus = await fetch(`${instance3.url}/api/import/${jobId}/status`, {
      headers: { 'x-test-tenant': 'tenant-intruder', 'x-test-uid': 'user-intruder' },
    });
    assert.strictEqual(otherTenantStatus.status, 404);

    // TTL expiration on staged uploads: 1ms TTL expires before confirm
    const ttlForm = new FormData();
    ttlForm.append(
      'file',
      new Blob(
        [
          JSON.stringify({
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: { name: 'TTL Site' }, geometry: { type: 'Point', coordinates: [18.42, -33.92] } }],
          }),
        ],
        { type: 'application/geo+json' },
      ),
      'ttl_site.geojson',
    );
    const ttlPreviewRes = await fetch(`${instance3.url}/api/import/gis/preview`, { method: 'POST', body: ttlForm });
    assert.strictEqual(ttlPreviewRes.status, 200);
    const ttlPreview = (await ttlPreviewRes.json()) as { uploadId: string };
    await new Promise((r) => setTimeout(r, 15));

    const expiredConfirm = await fetch(`${instance3.url}/api/import/gis/enrich`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId: ttlPreview.uploadId, async: false }),
    });
    assert.strictEqual(expiredConfirm.status, 404, 'expired staged upload must return 404 UPLOAD_NOT_FOUND');
  } finally {
    await new Promise<void>((resolve) => instance3.srv.close(() => resolve()));
  }
});

test('POST /api/import/gis/normalize with enrichWithCoct=true and deps.adminApp updates one single linked overlay-* layer', async () => {
  const fakeFs = makeFakeFirestore();

  const buildRouter = () => {
    const app = express();
    app.use(express.json());
    app.use((r, _res, next) => {
      (r as unknown as { auth?: { identity: { uid: string; tenantId: string } } }).auth = {
        identity: { uid: 'user-norm', tenantId: 'tenant-norm' },
      };
      next();
    });
    app.use(
      createImportRouter({
        getDb: () => fakeFs.db as unknown as import('firebase-admin/firestore').Firestore,
        // Intentionally return null from getAdminApp() and provide deps.adminApp to verify fallback check
        getAdminApp: () => null,
        adminApp: { name: 'fallback-admin-app', options: {} } as unknown as import('firebase-admin/app').App,
        enrichmentDeps: {
          queryParcelsByPoint: async (lng, lat) => [
            {
              type: 'Feature',
              properties: { PRTY_NMBR: '7777', OFC_SBRB_NAME: 'OBSERVATORY' },
              geometry: {
                type: 'Polygon',
                coordinates: [[[lng, lat], [lng + 0.0005, lat], [lng + 0.0005, lat + 0.0005], [lng, lat + 0.0005], [lng, lat]]],
              },
            },
          ],
          queryZoningByPoint: async () => ({
            type: 'Feature',
            properties: { INT_ZONE_CODE: 'MU2', INT_ZONE_DESC: 'Mixed Use 2' },
            geometry: null as unknown as GeoJSON.Geometry,
          }),
        },
      }),
    );
    return app;
  };

  const http = await import('node:http');
  const srv = http.createServer(buildRouter());
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const { port } = srv.address() as { port: number };
  const url = `http://127.0.0.1:${port}`;

  try {
    const kml = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>Obs Site</name><Point><coordinates>18.47,-33.94,0</coordinates></Point></Placemark></Document></kml>`;
    const form = new FormData();
    form.append('file', new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' }), 'obs.kml');
    form.append('layerName', 'Observatory Overlay');
    form.append('enrichWithCoct', 'true');

    const res = await fetch(`${url}/api/import/gis/normalize`, { method: 'POST', body: form });
    assert.strictEqual(res.status, 201);
    const body = (await res.json()) as { layerId: string; jobId: string };
    assert.ok(typeof body.layerId === 'string' && body.layerId.startsWith('overlay-'));
    assert.ok(typeof body.jobId === 'string' && body.jobId.startsWith('import-'));

    // Poll job status on a brand-new router instance until background enrichment finishes
    const srv2 = http.createServer(buildRouter());
    srv2.listen(0);
    await new Promise<void>((resolve) => srv2.once('listening', resolve));
    const { port: port2 } = srv2.address() as { port: number };
    const url2 = `http://127.0.0.1:${port2}`;

    try {
      let finalStatus: { status?: string; resultLayerId?: string; warning?: string } | null = null;
      for (let attempt = 0; attempt < 40; attempt++) {
        const pollRes = await fetch(`${url2}/api/import/${body.jobId}/status`);
        assert.strictEqual(pollRes.status, 200);
        finalStatus = (await pollRes.json()) as { status?: string; resultLayerId?: string; warning?: string };
        if (finalStatus.status === 'completed' || finalStatus.status === 'failed') break;
        await new Promise((r) => setTimeout(r, 20));
      }

      assert.strictEqual(finalStatus?.status, 'completed');
      assert.strictEqual(finalStatus?.resultLayerId, body.layerId, 'enrichment job must link to the existing overlay-* layer');
      assert.strictEqual(finalStatus?.warning, undefined, 'deps.adminApp must satisfy persistence check without warning');

      const layerIds = Object.keys(fakeFs.writtenLayers);
      assert.deepEqual(
        layerIds,
        [body.layerId],
        'only one single overlay-* layer must exist (no separate unlinked import-layer-* document)',
      );
      const layerDoc = fakeFs.writtenLayers[body.layerId] as Record<string, unknown>;
      assert.strictEqual(layerDoc.jobId, body.jobId);
      assert.strictEqual(layerDoc.enrichmentStatus, 'completed');
      assert.strictEqual(layerDoc.featuresVersion, 2);
      assert.strictEqual(layerDoc.title, 'Observatory Overlay');
    } finally {
      await new Promise<void>((resolve) => srv2.close(() => resolve()));
    }
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
