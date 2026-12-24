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
import express from 'express';
import { createImportRouter } from './importRoutes.ts';
import {
  enrichCsvBatch,
  CSV_PARCEL_OUT_FIELDS,
  CSV_ZONING_OUT_FIELDS,
} from '../services/csvEnrichmentService.ts';

const stubDeps = {
  getDb: () => null,
  getAdminApp: () => ({ name: 'test', options: {} } as any),
};

function mountApp() {
  const app = express();
  app.use(express.json());
  // Stub auth identity (normally provided by requireAuth() in server.ts).
  app.use((req, _res, next) => {
    (req as any).auth = { identity: { uid: 'user-1', tenantId: 'tenant-1' } };
    next();
  });
  app.use(createImportRouter(stubDeps));
  return app;
}

let server: any;
let baseUrl = '';

async function startServer(): Promise<string> {
  const app = mountApp();
  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const addr = srv.address() as { port: number };
  server = srv as any;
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

test('POST /api/import/csv validates missing erfNumber per row', async () => {
  const { status, json } = await req('post', '/api/import/csv', {
    rows: [
      { wkt: 'POINT (18.4241 -33.9249)' }, // no erfNumber
    ],
  });
  assert.strictEqual(status, 200);
  const body = json as { errorRows: Array<{ row: number; reason: string }> };
  assert.strictEqual(body.errorRows.length, 1);
  assert.strictEqual(body.errorRows[0].row, 1);
  assert.ok(/erfnumber|id/i.test(body.errorRows[0].reason));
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
  let parentPayload: Record<string, any> | null = null;
  const writtenFeatures: Array<{ docId: string; data: Record<string, any> }> = [];

  const mockDb = {
    collection: (name: string) => ({
      doc: (docId: string) => ({
        set: async (data: Record<string, any>) => {
          opLog.push(`parent:set:${name}/${docId}`);
          parentPayload = data;
        },
        collection: (subName: string) => ({
          doc: (subDocId: string) => ({
            __path: `${name}/${docId}/${subName}/${subDocId}`,
            __subDocId: subDocId,
          }),
        }),
      }),
    }),
    batch: () => {
      const ops: Array<{ docId: string; data: Record<string, any> }> = [];
      return {
        set: (ref: { __subDocId: string }, data: Record<string, any>) => {
          ops.push({ docId: ref.__subDocId, data });
        },
        commit: async () => {
          opLog.push(`features:batch-commit:${ops.length}`);
          writtenFeatures.push(...ops);
        },
      };
    },
  };

  const persistApp = express();
  persistApp.use(express.json());
  persistApp.use((r, _res, next) => {
    (r as any).auth = { identity: { uid: 'user-1', tenantId: 'tenant-1' } };
    next();
  });
  persistApp.use(
    createImportRouter({
      getDb: () => mockDb as any,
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
  await new Promise<void>((resolve) => server.close(resolve));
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

  const db = {
    collection: (colName: string) => ({
      doc: (docId: string) => ({
        set: async (data: unknown) => {
          if (colName === 'imported_geojson') writtenLayers[docId] = data;
        },
        collection: (subName: string) => ({
          doc: (subId: string) => ({ __layerId: docId, __subName: subName, __subId: subId }),
        }),
      }),
    }),
    batch: () => {
      const ops: Array<{ ref: { __layerId: string; __subId: string }; data: unknown }> = [];
      return {
        set: (ref: { __layerId: string; __subId: string }, data: unknown) => {
          ops.push({ ref, data });
        },
        commit: async () => {
          for (const op of ops) {
            writtenFeatures.push({ layerId: op.ref.__layerId, id: op.ref.__subId, data: op.data });
          }
        },
      };
    },
  };

  return { db, writtenLayers, writtenFeatures };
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
    (req as any).auth = {
      identity: { uid: uidHeader || 'user-enrich', tenantId: tenantHeader || 'tenant-alpha' },
    };
    next();
  });

  app.use(
    createImportRouter({
      getDb: () => fakeFs.db as any,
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
    const body = (await res.json()) as any;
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
    assert.strictEqual(addrRow.geometry.type, 'Polygon');

    // Verify Firestore layer tenant scoping
    const persistedLayer = fakeFs.writtenLayers[body.resultLayerId] as any;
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
    const asyncBody = (await asyncRes.json()) as any;
    assert.ok(asyncBody.jobId);

    // Poll until completed
    let finalStatus: any = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      const pollRes = await fetch(`${url}/api/import/${asyncBody.jobId}/status`);
      finalStatus = await pollRes.json();
      if (finalStatus.status === 'completed' || finalStatus.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.strictEqual(finalStatus.status, 'completed');
    assert.strictEqual(finalStatus.processedRows, 50);
    assert.strictEqual(finalStatus.matchedCount, 45);
    assert.strictEqual(finalStatus.failedCount, 5);
    assert.ok(peakConcurrency <= 3, `concurrency (${peakConcurrency}) must stay bounded to <= 3`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

// ============================================================================
// ArcGIS Batching, Bounded TTL Coalescing & Nominatim 1 req/sec Isolation
// ============================================================================

import {
  CCT_OPEN_DATA_CONFIG,
} from '../../config/cctOpenDataConfig.ts';
import {
  clearEnrichmentCachesForTesting,
  enrichCsvBatch,
} from '../services/csvEnrichmentService.ts';

function makeParcelPolygon(lngOffset: number, latOffset: number): GeoJSON.Polygon {
  const x0 = 18.41 + lngOffset;
  const y0 = -33.91 + latOffset;
  return {
    type: 'Polygon',
    coordinates: [
      [
        [x0, y0],
        [x0 + 0.0004, y0],
        [x0 + 0.0004, y0 - 0.0004],
        [x0, y0 - 0.0004],
        [x0, y0],
      ],
    ],
  };
}

function makeWideZoningPolygon(zoneCode: string): GeoJSON.Feature<GeoJSON.Polygon> {
  return {
    type: 'Feature',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.35, -33.85],
          [18.60, -33.85],
          [18.60, -34.05],
          [18.35, -34.05],
          [18.35, -33.85],
        ],
      ],
    },
    properties: {
      INT_ZONE_CODE: zoneCode,
      INT_ZONE_DESC: `Zone ${zoneCode}`,
    },
  };
}

test('POST /api/import/csv resolves a 50-row erf+suburb batch with chunked ArcGIS POST queries instead of 50 individual calls', async () => {
  clearEnrichmentCachesForTesting();
  const originalFetch = globalThis.fetch;

  const parcelPostCalls: Array<{ contentType: string | null; where: string }> = [];
  const parcelGetCalls: string[] = [];
  const zoningPostCalls: Array<{ geometryType: string; pointCount: number }> = [];
  const zoningGetCalls: string[] = [];

  const rows = Array.from({ length: 50 }, (_, i) => ({
    erf_number: String(5000 + i),
    suburb: 'Green Point',
  }));

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    // Pass through local Express server requests
    if (urlStr.startsWith('http://127.0.0.1:')) {
      return originalFetch(input, init);
    }

    if (urlStr.startsWith(CCT_OPEN_DATA_CONFIG.parcelsEndpoint)) {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'POST') {
        const headers = new Headers(init?.headers);
        const bodyParams = new URLSearchParams(String(init?.body ?? ''));
        const where = bodyParams.get('where') ?? '';
        parcelPostCalls.push({ contentType: headers.get('content-type'), where });

        const matches = Array.from(where.matchAll(/'(\d+)'/g)).map((m) => m[1]);
        const features: GeoJSON.Feature[] = matches.map((erf) => {
          const idx = Number(erf) - 5000;
          return {
            type: 'Feature',
            geometry: makeParcelPolygon(idx * 0.001, 0),
            properties: {
              PRTY_NMBR: erf,
              OFC_SBRB_NAME: 'GREEN POINT',
              Shape__Area: 600 + idx,
            },
          };
        });
        return new Response(JSON.stringify({ type: 'FeatureCollection', features }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      parcelGetCalls.push(urlStr);
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
    }

    if (urlStr.startsWith(CCT_OPEN_DATA_CONFIG.zoningEndpoint)) {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'POST') {
        const bodyParams = new URLSearchParams(String(init?.body ?? ''));
        const geometryType = bodyParams.get('geometryType') ?? '';
        const geom = JSON.parse(bodyParams.get('geometry') ?? '{}') as { points?: unknown[] };
        zoningPostCalls.push({ geometryType, pointCount: Array.isArray(geom.points) ? geom.points.length : 0 });
        return new Response(
          JSON.stringify({ type: 'FeatureCollection', features: [makeWideZoningPolygon('GR4')] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      zoningGetCalls.push(urlStr);
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [makeWideZoningPolygon('GR4')] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    throw new Error(`Unexpected external fetch in batch test: ${urlStr}`);
  }) as typeof fetch;

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).auth = { identity: { uid: 'user-batch', tenantId: 'tenant-batch' } };
    next();
  });
  app.use(createImportRouter(stubDeps));

  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const { port } = srv.address() as { port: number };

  try {
    const res = await originalFetch(`http://127.0.0.1:${port}/api/import/csv`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rows }),
    });
    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as any;
    assert.strictEqual(body.status, 'completed');
    assert.strictEqual(body.matchedCount, 50);
    assert.strictEqual(body.failedCount, 0);
    assert.strictEqual(body.enrichedRows.length, 50);

    // Verify exact ordering, zoning parity, and null-valuation guardrail
    for (let i = 0; i < 50; i++) {
      assert.strictEqual(body.enrichedRows[i].row, i + 1);
      assert.strictEqual(body.enrichedRows[i].erfNumber, String(5000 + i));
      assert.strictEqual(body.enrichedRows[i].zoningCode, 'GR4');
      assert.strictEqual(body.enrichedRows[i].valuationZar, null);
    }

    // Verify chunked HTTP POST batching (50 rows with chunk size 40 => 2 parcel POSTs, 0 per-row GETs)
    assert.ok(
      parcelPostCalls.length >= 1 && parcelPostCalls.length <= 2,
      `Expected 1-2 chunked parcel POST calls for 50 erven, got ${parcelPostCalls.length}`,
    );
    assert.strictEqual(parcelGetCalls.length, 0, 'Expected 0 per-row parcel GET calls when batching succeeds');
    for (const call of parcelPostCalls) {
      assert.match(call.contentType ?? '', /application\/x-www-form-urlencoded/i);
      assert.match(call.where, /^PRTY_NMBR IN \(/);
    }

    // Verify multipoint zoning batching (far fewer than 50 individual GET calls)
    assert.ok(
      zoningPostCalls.length >= 1 && zoningPostCalls.length <= 3,
      `Expected 1-3 multipoint zoning POST calls for 50 parcels, got ${zoningPostCalls.length}`,
    );
    assert.strictEqual(zoningGetCalls.length, 0, 'Expected 0 per-row zoning GET calls when multipoint batching succeeds');
    for (const zCall of zoningPostCalls) {
      assert.strictEqual(zCall.geometryType, 'esriGeometryMultipoint');
      assert.ok(zCall.pointCount >= 2);
    }
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('enrichCsvBatch falls back to per-row ArcGIS queries when batch POST returns an upstream error', async () => {
  clearEnrichmentCachesForTesting();
  const originalFetch = globalThis.fetch;

  let batchPostFailures = 0;
  let perRowParcelGets = 0;
  let perRowZoningGets = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();

    if (method === 'POST') {
      batchPostFailures += 1;
      return new Response('Upstream error', { status: 500 });
    }

    if (urlStr.startsWith(CCT_OPEN_DATA_CONFIG.parcelsEndpoint)) {
      perRowParcelGets += 1;
      const erfMatch = decodeURIComponent(urlStr).match(/PRTY_NMBR = '(\d+)'/);
      const erf = erfMatch?.[1] ?? '7001';
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: makeParcelPolygon(0.002 * perRowParcelGets, 0),
              properties: { PRTY_NMBR: erf, OFC_SBRB_NAME: 'CLAREMONT', Shape__Area: 500 },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (urlStr.startsWith(CCT_OPEN_DATA_CONFIG.zoningEndpoint)) {
      perRowZoningGets += 1;
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [makeWideZoningPolygon('SR1')] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    throw new Error(`Unexpected fetch: ${urlStr}`);
  }) as typeof fetch;

  try {
    const results = await enrichCsvBatch([
      { erf_number: '7001', suburb: 'Claremont' },
      { erf_number: '7002', suburb: 'Claremont' },
    ]);
    assert.strictEqual(results.length, 2);
    assert.strictEqual(results[0].status, 'matched');
    assert.strictEqual(results[1].status, 'matched');
    assert.strictEqual(results[0].zoningCode, 'SR1');
    assert.ok(batchPostFailures >= 1, 'batch POST must have been attempted');
    assert.strictEqual(perRowParcelGets, 2, 'must fall back to per-row parcel GET on batch error');
    assert.strictEqual(perRowZoningGets, 2, 'must fall back to per-row zoning GET on batch error');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('enrichCsvBatch coalesces concurrent identical addresses, coordinates, and parcel centroids into single upstream requests', async () => {
  clearEnrichmentCachesForTesting();
  const originalFetch = globalThis.fetch;
  const prevOpenCage = process.env.OPENCAGE_API_KEY;
  process.env.OPENCAGE_API_KEY = 'test-opencage-key-1234567890';

  let geocodeCalls = 0;
  let parcelPointCalls = 0;
  let zoningCalls = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    await new Promise((r) => setTimeout(r, 15));

    if (urlStr.includes('opencagedata.com')) {
      geocodeCalls += 1;
      return new Response(
        JSON.stringify({
          results: [{ formatted: '42 Somerset Rd, Green Point', geometry: { lat: -33.908, lng: 18.411 } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (urlStr.startsWith(CCT_OPEN_DATA_CONFIG.parcelsEndpoint)) {
      parcelPointCalls += 1;
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: makeParcelPolygon(0.001, 0.002),
              properties: { PRTY_NMBR: '2045', OFC_SBRB_NAME: 'GREEN POINT', Shape__Area: 720 },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (urlStr.startsWith(CCT_OPEN_DATA_CONFIG.zoningEndpoint)) {
      zoningCalls += 1;
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [makeWideZoningPolygon('GR4')] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    throw new Error(`Unexpected fetch: ${urlStr}`);
  }) as typeof fetch;

  try {
    // 8 concurrent rows with the same address (different casing/whitespace)
    const addressRows = Array.from({ length: 8 }, (_, i) => ({
      street_address: i % 2 === 0 ? '  42 Somerset Road  ' : '42  somerset road',
      suburb: 'Green Point',
    }));
    const addrResults = await enrichCsvBatch(addressRows);
    assert.strictEqual(addrResults.length, 8);
    assert.ok(addrResults.every((r) => r.status === 'matched' && r.zoningCode === 'GR4'));
    assert.strictEqual(geocodeCalls, 1, 'duplicate concurrent addresses must coalesce to 1 geocode HTTP call');
    assert.strictEqual(parcelPointCalls, 1, 'duplicate concurrent parcel lookups must coalesce to 1 ArcGIS call');
    assert.strictEqual(zoningCalls, 1, 'duplicate concurrent parcel centroids must coalesce to 1 zoning call');

    // Reset caches and test concurrent identical coordinates (rounded to 5 decimal places)
    clearEnrichmentCachesForTesting();
    parcelPointCalls = 0;
    zoningCalls = 0;

    const coordRows = Array.from({ length: 6 }, (_, i) => ({
      latitude: String(-33.908001 + i * 0.0000004),
      longitude: String(18.411001 + i * 0.0000004),
    }));
    const coordResults = await enrichCsvBatch(coordRows);
    assert.strictEqual(coordResults.length, 6);
    assert.ok(coordResults.every((r) => r.status === 'matched' && r.zoningCode === 'GR4'));
    assert.strictEqual(parcelPointCalls, 1, 'coordinates rounding to same 5-decimal key must coalesce to 1 parcel call');
    assert.strictEqual(zoningCalls, 1, 'identical parcel centroids must coalesce to 1 zoning call');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevOpenCage === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = prevOpenCage;
  }
});

test('Nominatim fallback respects 1 req/sec pacing without stalling concurrent non-Nominatim ArcGIS workers', async () => {
  clearEnrichmentCachesForTesting();
  const originalFetch = globalThis.fetch;
  const prevOpenCage = process.env.OPENCAGE_API_KEY;
  const prevGeocoding = process.env.GEOCODING_API_KEY;
  delete process.env.OPENCAGE_API_KEY;
  delete process.env.GEOCODING_API_KEY;

  const nominatimStartTimes: number[] = [];
  const arcgisRowFinishedAt: number[] = [];
  const startTime = Date.now();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (urlStr.includes('nominatim.openstreetmap.org')) {
      nominatimStartTimes.push(Date.now());
      return new Response(
        JSON.stringify([{ lat: '-33.908', lon: '18.411', display_name: 'Cape Town' }]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (urlStr.startsWith(CCT_OPEN_DATA_CONFIG.parcelsEndpoint)) {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'POST') {
        const bodyParams = new URLSearchParams(String(init?.body ?? ''));
        const where = bodyParams.get('where') ?? '';
        const matches = Array.from(where.matchAll(/'(\d+)'/g)).map((m) => m[1]);
        const features = matches.map((erf, idx) => ({
          type: 'Feature',
          geometry: makeParcelPolygon(idx * 0.001, 0),
          properties: { PRTY_NMBR: erf, OFC_SBRB_NAME: 'WOODSTOCK', Shape__Area: 450 },
        }));
        return new Response(JSON.stringify({ type: 'FeatureCollection', features }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: makeParcelPolygon(0.001, 0),
              properties: { PRTY_NMBR: '3001', OFC_SBRB_NAME: 'WOODSTOCK', Shape__Area: 450 },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (urlStr.startsWith(CCT_OPEN_DATA_CONFIG.zoningEndpoint)) {
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [makeWideZoningPolygon('MU2')] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    throw new Error(`Unexpected fetch: ${urlStr}`);
  }) as typeof fetch;

  try {
    // Mix 3 distinct Nominatim street addresses first, followed by 10 erf+suburb ArcGIS rows
    const mixedRows = [
      { street_address: '10 Kloof Street', suburb: 'Gardens' },
      { street_address: '20 Long Street', suburb: 'Cape Town CBD' },
      { street_address: '30 Bree Street', suburb: 'Cape Town CBD' },
      ...Array.from({ length: 10 }, (_, i) => ({
        erf_number: String(8000 + i),
        suburb: 'Woodstock',
      })),
    ];

    const results = await enrichCsvBatch(mixedRows, undefined, undefined, (res) => {
      if (res.row >= 4) {
        arcgisRowFinishedAt.push(Date.now() - startTime);
      }
    });

    assert.strictEqual(results.length, 13);
    assert.ok(results.every((r) => r.status === 'matched'));
    assert.strictEqual(nominatimStartTimes.length, 3);

    // Nominatim calls must be spaced at >= 1 req/sec (allow 50ms timer jitter)
    const gap1 = nominatimStartTimes[1] - nominatimStartTimes[0];
    const gap2 = nominatimStartTimes[2] - nominatimStartTimes[1];
    assert.ok(gap1 >= 950, `Expected >= 950ms between Nominatim calls 1 and 2, got ${gap1}ms`);
    assert.ok(gap2 >= 950, `Expected >= 950ms between Nominatim calls 2 and 3, got ${gap2}ms`);

    // All 10 non-Nominatim ArcGIS rows must finish well before the 2-second Nominatim sequence ends
    assert.strictEqual(arcgisRowFinishedAt.length, 10);
    const maxArcgisElapsed = Math.max(...arcgisRowFinishedAt);
    assert.ok(
      maxArcgisElapsed < 750,
      `Non-Nominatim ArcGIS rows took ${maxArcgisElapsed}ms and should not stall behind Nominatim pacing`,
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (prevOpenCage === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = prevOpenCage;
    if (prevGeocoding === undefined) delete process.env.GEOCODING_API_KEY;
    else process.env.GEOCODING_API_KEY = prevGeocoding;
  }
});
