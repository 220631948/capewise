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
import {
  GisStagingStore,
  type GisStagingBlobStore,
} from '../services/gisStagingStore.ts';

type FirebaseAdminApp = AdminApp;
type TestFirestoreDb = Firestore;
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

type TestImportResponse = ImportJobBody & {
  layerId?: string;
  format?: string;
  layerName?: string;
  validFeatureCount?: number;
  error?: { code: string; message?: string };
};

interface GisPreviewBody {
  uploadId: string;
  format: string;
  totalFeatureCount: number;
  validFeatureCount: number;
}

type TestPreviewResponse = GisPreviewBody;

interface TestMockBatchRef {
  __colName: string;
  __docId: string;
  __subName: string;
  __subDocId: string;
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
        const store = colName === 'import_jobs' ? writtenJobs : {};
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
        },
        get: async () => {
          if (colName === 'import_jobs' && writtenJobs[docId]) {
            return { id: docId, exists: true, data: () => writtenJobs[docId] };
          }
          return { id: docId, exists: false, data: () => undefined };
        },
        collection: (subName: string) => ({
          doc: (subId: string) => ({ __colName: colName, __layerId: docId, __subName: subName, __subId: subId }),
          get: async () => {
            const chunks = colName === 'import_jobs' && subName === 'rows' ? (writtenJobChunks[docId] ?? []) : [];
            return {
              docs: chunks.map((c) => ({ id: c.id, exists: true, data: () => c.data })),
            };
          },
        }),
      }),
    }),
    batch: () => {
      const ops: Array<{ ref: { __colName: string; __layerId: string; __subName: string; __subId: string }; data: Record<string, unknown> }> = [];
      return {
        set: (ref: { __colName: string; __layerId: string; __subName: string; __subId: string }, data: Record<string, unknown>) => {
          ops.push({ ref, data });
        },
        commit: async () => {
          for (const op of ops) {
            if (op.ref.__colName === 'imported_geojson') {
              writtenFeatures.push({ layerId: op.ref.__layerId, id: op.ref.__subId, data: op.data });
            } else if (op.ref.__colName === 'import_jobs' && op.ref.__subName === 'rows') {
              const list = writtenJobChunks[op.ref.__layerId] ?? [];
              list.push({ id: op.ref.__subId, data: op.data });
              writtenJobChunks[op.ref.__layerId] = list;
            }
          }
        },
      };
    },
  };

  return { db, writtenLayers, writtenFeatures, writtenJobs, writtenJobChunks };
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
  const jobDocs = new Map<string, Record<string, unknown>>();
  const stagedDocs = new Map<string, Record<string, unknown>>();
  const jobChunkDocs: Array<{ docId: string; rowCount: number }> = [];

  const mockDb = {
    collection: (name: string) => ({
      doc: (docId: string) => ({
        set: async (data: Record<string, unknown>) => {
          if (name === 'imported_geojson') {
            layerParentDoc = data;
          } else if (name === 'import_jobs') {
            jobDocs.set(docId, data);
          } else if (name === 'gis_staged_uploads') {
            stagedDocs.set(docId, data);
          }
        },
        get: async () => {
          if (name === 'import_jobs' && jobDocs.has(docId)) {
            return { exists: true, id: docId, data: () => jobDocs.get(docId) };
          }
          if (name === 'gis_staged_uploads' && stagedDocs.has(docId)) {
            return { exists: true, id: docId, data: () => stagedDocs.get(docId) };
          }
          return { exists: false, id: docId, data: () => undefined };
        },
        delete: async () => {
          if (name === 'gis_staged_uploads') stagedDocs.delete(docId);
        },
        collection: (subName: string) => ({
          doc: (subDocId: string) => ({
            __colName: name,
            __subName: subName,
            __subDocId: subDocId,
          }),
          get: async () => ({ docs: [] }),
        }),
      }),
    }),
    batch: () => {
      const ops: Array<{ colName: string; subName: string; subDocId: string; data: Record<string, unknown> }> = [];
      return {
        set: (ref: { __colName: string; __subName: string; __subDocId: string }, data: Record<string, unknown>) => {
          ops.push({ colName: ref.__colName, subName: ref.__subName, subDocId: ref.__subDocId, data });
        },
        commit: async () => {
          const geoOps = ops.filter((o) => o.colName === 'imported_geojson');
          if (geoOps.length > 0) {
            layerBatchSizes.push(geoOps.length);
          }
          const jobOps = ops.filter((o) => o.colName === 'import_jobs' && o.subName === 'rows');
          for (const op of jobOps) {
            jobChunkDocs.push({ docId: op.subDocId, rowCount: Number(op.data.rowCount ?? 0) });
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

function createSharedMockObjectAndFirestore() {
  const blobs = new Map<string, { payload: Buffer; metadata: Record<string, string> }>();
  const collections = new Map<string, Map<string, Record<string, unknown>>>();
  const subcollections = new Map<string, Map<string, Record<string, unknown>>>();

  const ensureCol = (name: string) => {
    let col = collections.get(name);
    if (!col) {
      col = new Map();
      collections.set(name, col);
    }
    return col;
  };
  const ensureSub = (key: string) => {
    let col = subcollections.get(key);
    if (!col) {
      col = new Map();
      subcollections.set(key, col);
    }
    return col;
  };

  const blobStore: GisStagingBlobStore = {
    async putStagedPayload(blobPath, payload, metadata = {}) {
      blobs.set(blobPath, { payload: Buffer.from(payload), metadata: { ...metadata } });
    },
    async getStagedPayload(blobPath) {
      const entry = blobs.get(blobPath);
      return entry ? Buffer.from(entry.payload) : null;
    },
    async deleteStagedPayload(blobPath) {
      blobs.delete(blobPath);
    },
    async deleteExpiredBlobs(prefix, nowMs) {
      let deleted = 0;
      for (const [key, entry] of blobs.entries()) {
        if (!key.startsWith(prefix)) continue;
        const exp = Number(entry.metadata.expiresat);
        if (Number.isFinite(exp) && exp <= nowMs) {
          blobs.delete(key);
          deleted += 1;
        }
      }
      return deleted;
    },
  };

  const db = {
    collection: (colName: string) => ({
      doc: (docId: string) => ({
        set: async (data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          const col = ensureCol(colName);
          if (opts?.merge && col.has(docId)) {
            col.set(docId, { ...col.get(docId)!, ...data });
          } else {
            col.set(docId, { ...data });
          }
        },
        get: async () => {
          const col = ensureCol(colName);
          const data = col.get(docId);
          return {
            exists: Boolean(data),
            id: docId,
            data: () => (data ? { ...data } : undefined),
          };
        },
        delete: async () => {
          ensureCol(colName).delete(docId);
        },
        collection: (subName: string) => ({
          doc: (subDocId: string) => ({
            __colName: colName,
            __docId: docId,
            __subName: subName,
            __subDocId: subDocId,
          }),
          get: async () => {
            const sub = ensureSub(`${colName}/${docId}/${subName}`);
            return {
              docs: Array.from(sub.entries()).map(([id, data]) => ({
                id,
                data: () => ({ ...data }),
              })),
            };
          },
        }),
      }),
      where: (field: string, op: string, value: unknown) => ({
        limit: (n: number) => ({
          get: async () => {
            const col = ensureCol(colName);
            const matched = Array.from(col.entries())
              .filter(([, data]) => {
                if (op === '==') return data[field] === value;
                if (op === '<=') {
                  return typeof value === 'number' && typeof data[field] === 'number' && data[field] <= value;
                }
                return false;
              })
              .slice(0, n);
            return {
              docs: matched.map(([id, data]) => ({ id, data: () => ({ ...data }) })),
            };
          },
        }),
        orderBy: () => ({
          limit: (n: number) => ({
            get: async () => {
              const col = ensureCol(colName);
              const matched = Array.from(col.entries())
                .filter(([, data]) => (op === '==' ? data[field] === value : false))
                .sort((a, b) => Number(b[1].createdAt ?? 0) - Number(a[1].createdAt ?? 0))
                .slice(0, n);
              return {
                docs: matched.map(([id, data]) => ({ id, data: () => ({ ...data }) })),
              };
            },
          }),
        }),
      }),
    }),
    batch: () => {
      const ops: Array<{ ref: TestMockBatchRef; data: Record<string, unknown> }> = [];
      return {
        set: (ref: TestMockBatchRef, data: Record<string, unknown>) => {
          ops.push({ ref, data });
        },
        commit: async () => {
          for (const op of ops) {
            const sub = ensureSub(`${op.ref.__colName}/${op.ref.__docId}/${op.ref.__subName}`);
            sub.set(op.ref.__subDocId, { ...op.data });
          }
        },
      };
    },
  };

  return { blobs, collections, subcollections, blobStore, db };
}

test('Durable object-storage staging confirms cleanly across separate server instances, enforces tenant isolation, and cleans up expired TTL objects', async () => {
  const shared = createSharedMockObjectAndFirestore();
  const enrichmentDeps = {
    queryParcelsByPoint: async (lng: number, lat: number) => [
      {
        type: 'Feature' as const,
        properties: {
          PRTY_NMBR: 'ERF-777',
          OFC_SBRB_NAME: 'GREEN POINT',
          FULL_ADR: '10 MAIN RD, GREEN POINT',
          Shape__Area: 450,
        },
        geometry: {
          type: 'Point' as const,
          coordinates: [lng, lat],
        },
      },
    ],
    queryZoningByPoint: async () => ({
      type: 'Feature' as const,
      properties: { INT_ZONE_CODE: 'GR2', INT_ZONE_DESC: 'General Residential 2 (GR2)' },
      geometry: null as unknown as GeoJSON.Geometry,
    }),
  };

  const buildInstance = (ttlMs = 15 * 60 * 1000) => {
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
        getDb: () => shared.db as unknown as TestFirestoreDb,
        getAdminApp: () => null,
        adminApp: { name: '[DEFAULT]' } as unknown as FirebaseAdminApp,
        enrichmentDeps,
        stagingBlobStore: shared.blobStore,
        stagedUploadTtlMs: ttlMs,
        enableCleanupTimer: false,
      }),
    );
    return app;
  };

  const http = await import('node:http');
  const srvA = http.createServer(buildInstance());
  const srvB = http.createServer(buildInstance());
  srvA.listen(0);
  srvB.listen(0);
  await Promise.all([
    new Promise<void>((resolve) => srvA.once('listening', resolve)),
    new Promise<void>((resolve) => srvB.once('listening', resolve)),
  ]);
  const urlA = `http://127.0.0.1:${(srvA.address() as { port: number }).port}`;
  const urlB = `http://127.0.0.1:${(srvB.address() as { port: number }).port}`;

  try {
    // 1. Instance A stages a GIS upload into object storage + Firestore metadata
    const fc = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { parcel_label: 'Cross-Instance Parcel' },
          geometry: { type: 'Point', coordinates: [18.41, -33.91] },
        },
      ],
    };
    const form = new FormData();
    form.append('file', new Blob([JSON.stringify(fc)], { type: 'application/geo+json' }), 'cross_instance.geojson');

    const previewRes = await fetch(`${urlA}/api/import/gis/preview`, { method: 'POST', body: form });
    assert.strictEqual(previewRes.status, 200);
    const preview = (await previewRes.json()) as TestPreviewResponse;
    assert.ok(preview.uploadId);

    // Verify durable object storage blob is tenant-isolated and Firestore metadata has expireAt
    const expectedBlobPath = `gis-staging/tenant-alpha/${preview.uploadId}.json.gz`;
    assert.ok(shared.blobs.has(expectedBlobPath), 'staged payload must be written to tenant-isolated object storage path');
    const metaDoc = shared.collections.get('gis_staged_uploads')?.get(preview.uploadId);
    assert.ok(metaDoc, 'staged metadata doc must be persisted in Firestore');
    assert.strictEqual(metaDoc.tenantId, 'tenant-alpha');
    assert.ok(metaDoc.expireAt, 'staged metadata doc must include Firestore TTL expireAt field');

    // 2. Cross-tenant confirmation on Instance B must be rejected with 404
    const crossTenantEnrich = await fetch(`${urlB}/api/import/gis/enrich`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-tenant': 'tenant-beta',
        'x-test-uid': 'user-beta',
      },
      body: JSON.stringify({ uploadId: preview.uploadId, async: false }),
    });
    assert.strictEqual(crossTenantEnrich.status, 404, 'cross-tenant confirm must return 404');
    assert.ok(shared.blobs.has(expectedBlobPath), 'failed cross-tenant attempt must not delete staged blob');

    // 3. Authorized tenant confirms on Instance B (separate Express router instance)
    const enrichRes = await fetch(`${urlB}/api/import/gis/enrich`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploadId: preview.uploadId, async: false }),
    });
    assert.strictEqual(enrichRes.status, 200);
    const job = (await enrichRes.json()) as TestImportResponse;
    assert.strictEqual(job.status, 'completed');
    assert.strictEqual(job.matchedCount, 1);
    assert.ok(job.resultLayerId);

    // Staged blob & metadata must be cleaned up after consumption
    assert.ok(!shared.blobs.has(expectedBlobPath), 'staged blob must be deleted after consumption');
    assert.ok(!shared.collections.get('gis_staged_uploads')?.has(preview.uploadId));

    // Instance A can poll job status written by Instance B via Firestore
    const statusOnA = await fetch(`${urlA}/api/import/${job.jobId}/status`);
    assert.strictEqual(statusOnA.status, 200);
    const statusJson = (await statusOnA.json()) as TestImportResponse;
    assert.strictEqual(statusJson.jobId, job.jobId);
    assert.strictEqual(statusJson.status, 'completed');

    // 4. TTL cleanup removes expired staged objects in both object storage and Firestore
    const stagingStore = new GisStagingStore({
      blobStore: shared.blobStore,
      getDb: () => shared.db as unknown as TestFirestoreDb,
      hasPersistence: () => true,
      ttlMs: 1000,
    });
    await stagingStore.stageUpload({
      uploadId: 'gis-upload-expired-1',
      ownerId: 'user-alpha',
      tenantId: 'tenant-alpha',
      fileName: 'old.geojson',
      format: 'geojson',
      crs: { name: 'WGS 84', epsg: 'EPSG:4326', reprojected: false, southOriented: false },
      totalFeatureCount: 1,
      validFeatureCount: 1,
      features: [],
      invalidFeatures: [],
      createdAt: Date.now() - 60_000,
    });
    assert.ok(shared.blobs.has('gis-staging/tenant-alpha/gis-upload-expired-1.json.gz'));
    const cleanupResult = await stagingStore.cleanupExpiredStagedUploads(Date.now());
    assert.ok(cleanupResult.deletedBlobs >= 1);
    assert.strictEqual(cleanupResult.deletedMetadataDocs, 1);
    assert.ok(!shared.blobs.has('gis-staging/tenant-alpha/gis-upload-expired-1.json.gz'));
    assert.ok(!shared.collections.get('gis_staged_uploads')?.has('gis-upload-expired-1'));
  } finally {
    await Promise.all([
      new Promise<void>((resolve) => srvA.close(() => resolve())),
      new Promise<void>((resolve) => srvB.close(() => resolve())),
    ]);
  }
});

test('POST /api/import/gis/normalize with enrichWithCoct=true and deps.adminApp updates one canonical layer record in-place', async () => {
  const shared = createSharedMockObjectAndFirestore();
  const app = express();
  app.use(express.json());
  app.use((r, _res, next) => {
    (r as AuthedRequest).auth = { identity: { uid: 'user-canonical', tenantId: 'tenant-canonical' } };
    next();
  });
  app.use(
    createImportRouter({
      getDb: () => shared.db as unknown as TestFirestoreDb,
      // Explicitly verify deps.adminApp fallback works when getAdminApp() returns null
      getAdminApp: () => null,
      adminApp: { name: '[DEFAULT]' } as unknown as FirebaseAdminApp,
      stagingBlobStore: shared.blobStore,
      enableCleanupTimer: false,
      enrichmentDeps: {
        queryParcelsByPoint: async (lng: number, lat: number) => [
          {
            type: 'Feature',
            properties: {
              PRTY_NMBR: 'ERF-909',
              OFC_SBRB_NAME: 'CLAREMONT',
              FULL_ADR: '99 MAIN RD, CLAREMONT',
              Shape__Area: 610,
            },
            geometry: { type: 'Point', coordinates: [lng, lat] },
          },
        ],
        queryZoningByPoint: async () => ({
          type: 'Feature',
          properties: { INT_ZONE_CODE: 'GB5', INT_ZONE_DESC: 'General Business 5 (GB5)' },
          geometry: null as unknown as GeoJSON.Geometry,
        }),
      },
    }),
  );

  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

  try {
    const kml = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>Canonical Site</name><Point><coordinates>18.465,-33.980,0</coordinates></Point></Placemark></Document></kml>`;
    const form = new FormData();
    form.append('file', new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' }), 'canonical.kml');
    form.append('layerName', 'Canonical Overlay');
    form.append('enrichWithCoct', 'true');

    const res = await fetch(`${url}/api/import/gis/normalize`, { method: 'POST', body: form });
    assert.strictEqual(res.status, 201);
    const body = (await res.json()) as TestImportResponse;
    assert.ok(typeof body.layerId === 'string' && body.layerId.startsWith('overlay-'));
    assert.ok(typeof body.jobId === 'string' && body.jobId.startsWith('import-'));

    // Poll job status until background enrichment finishes
    let finalJob: TestImportResponse | null = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      const statusRes = await fetch(`${url}/api/import/${body.jobId}/status`);
      if (statusRes.status === 200) {
        finalJob = (await statusRes.json()) as TestImportResponse;
        if (finalJob.status === 'completed' || finalJob.status === 'failed') break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }

    assert.ok(finalJob, 'background enrichment job must be persisted in Firestore');
    assert.strictEqual(finalJob.status, 'completed');
    assert.strictEqual(
      finalJob.resultLayerId,
      body.layerId,
      'background enrichment must update the canonical overlay layerId rather than creating an unlinked import-layer-*',
    );

    const allLayers = shared.collections.get('imported_geojson');
    assert.ok(allLayers);
    assert.strictEqual(allLayers.size, 1, 'must have exactly ONE canonical layer document in imported_geojson');
    const canonicalDoc = allLayers.get(body.layerId);
    assert.ok(canonicalDoc);
    assert.strictEqual(canonicalDoc.jobId, body.jobId);
    assert.strictEqual(canonicalDoc.featuresVersion, 2);
    assert.strictEqual(canonicalDoc.enrichmentStatus, 'completed');
    assert.strictEqual(canonicalDoc.title, 'Canonical Overlay');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
