/**
 * ============================================================
 * FILE: src/server/routes/bigqueryAnalyticsRoutes.test.ts
 * PURPOSE:
 *   Regression tests for POST /api/analytics/bigquery template allowlisting,
 *   parameter validation, BigQuery billing/job guardrails, and template-keyed
 *   simulator fallback.
 *
 * RESPONSIBILITIES:
 *   - Verify raw SQL payloads (req.body.query) are rejected with HTTP 400 and never create a BigQuery job
 *   - Verify unknown templateIds, non-string templateIds, prototype keys, unknown params, and out-of-range limits return HTTP 400
 *   - Verify all allowlisted templates invoke createQueryJob with server-owned SQL, maximumBytesBilled, useLegacySql: false, and parameterMode: 'NAMED'
 *   - Verify simulator fallback keys off validated templateId rather than raw SQL text
 *
 * ARCHITECTURE ROLE:
 *   Security regression test suite executed by npm run test:quality.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express, node:http
 *   - ./bigqueryAnalyticsRoutes.ts
 *
 * DATA FLOW:
 *   Input: HTTP POST requests against an ephemeral Express server mounting createBigQueryAnalyticsHandler
 *   Output: Assertions on HTTP status codes, JSON responses, and captured BigQuery createQueryJob options
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to prevent regression of CWE-89 arbitrary SQL execution and unbounded billing.
 * ============================================================
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  BIGQUERY_ANALYTICS_TEMPLATES,
  BIGQUERY_MAX_BYTES_BILLED,
  createBigQueryAnalyticsHandler,
  type BigQueryClientLike,
  type BigQueryTemplateId,
} from './bigqueryAnalyticsRoutes.ts';

interface CapturedJobCall {
  query: string;
  params: Record<string, unknown>;
  parameterMode: string;
  useLegacySql: boolean;
  maximumBytesBilled: string;
}

let server: http.Server | undefined;

async function startTestServer(opts: {
  hasCredentials?: boolean;
  adminInitialized?: boolean;
  rowsToReturn?: unknown[];
} = {}) {
  const capturedJobs: CapturedJobCall[] = [];
  let cachedClient: BigQueryClientLike | null = null;

  const mockClient: BigQueryClientLike = {
    async createQueryJob(options) {
      capturedJobs.push({ ...options });
      return [
        {
          async getQueryResults() {
            return [opts.rowsToReturn ?? [{ osm_id: '101', name: 'Test POI' }]];
          },
        },
      ];
    },
  };

  const app = express();
  app.use(express.json());
  app.post(
    '/api/analytics/bigquery',
    createBigQueryAnalyticsHandler({
      isAdminInitialized: () => opts.adminInitialized ?? true,
      getBigQueryClient: () => cachedClient,
      setBigQueryClient: (client) => {
        cachedClient = client;
      },
      createBigQueryClient: () => mockClient,
      hasCredentials: () => opts.hasCredentials ?? true,
    }),
  );

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  const port = (srv.address() as { port: number }).port;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    capturedJobs,
  };
}

afterEach(() => {
  server?.close();
  server = undefined;
});

test('rejects arbitrary raw SQL query payload with HTTP 400 and creates zero BigQuery jobs', async () => {
  const { baseUrl, capturedJobs } = await startTestServer({ hasCredentials: true });
  const testQuery =
    "SELECT 'capewise_sql_boundary_marker' AS marker FROM `other_tenant_dataset.private_table` LIMIT 1";

  const resp = await fetch(`${baseUrl}/api/analytics/bigquery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: testQuery }),
  });

  assert.equal(resp.status, 400);
  const body = (await resp.json()) as { error?: string };
  assert.match(body.error ?? '', /Raw SQL queries are not permitted/i);
  assert.equal(capturedJobs.length, 0);
});

test('rejects raw SQL query even when paired with a valid templateId', async () => {
  const { baseUrl, capturedJobs } = await startTestServer({ hasCredentials: true });

  const resp = await fetch(`${baseUrl}/api/analytics/bigquery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      templateId: 'cape_town_pois',
      query: 'SELECT 1 FROM `other_tenant_dataset.private_table`',
    }),
  });

  assert.equal(resp.status, 400);
  assert.equal(capturedJobs.length, 0);
});

test('rejects missing, non-string, unknown, and prototype-property templateIds with HTTP 400', async () => {
  const { baseUrl, capturedJobs } = await startTestServer({ hasCredentials: true });

  const invalidPayloads = [
    {},
    { templateId: null },
    { templateId: 123 },
    { templateId: ['cape_town_pois'] },
    { templateId: 'unknown_template' },
    { templateId: 'toString' },
    { templateId: 'constructor' },
    { templateId: '__proto__' },
  ];

  for (const payload of invalidPayloads) {
    const resp = await fetch(`${baseUrl}/api/analytics/bigquery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(resp.status, 400, `Expected 400 for payload ${JSON.stringify(payload)}`);
  }
  assert.equal(capturedJobs.length, 0);
});

test('rejects unknown parameter keys and invalid or out-of-range limit values with HTTP 400', async () => {
  const { baseUrl, capturedJobs } = await startTestServer({ hasCredentials: true });

  const invalidPayloads = [
    { templateId: 'cape_town_pois', params: 'not-an-object' },
    { templateId: 'cape_town_pois', params: [10] },
    { templateId: 'cape_town_pois', params: { limit: 10, dataset: 'other_tenant' } },
    { templateId: 'cape_town_pois', params: { limit: 0 } },
    { templateId: 'cape_town_pois', params: { limit: -5 } },
    { templateId: 'cape_town_pois', params: { limit: 101 } },
    { templateId: 'cape_town_pois', params: { limit: 10.5 } },
    { templateId: 'cape_town_pois', params: { limit: '50' } },
  ];

  for (const payload of invalidPayloads) {
    const resp = await fetch(`${baseUrl}/api/analytics/bigquery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(resp.status, 400, `Expected 400 for payload ${JSON.stringify(payload)}`);
  }
  assert.equal(capturedJobs.length, 0);
});

test('executes each allowlisted template with server-owned SQL and strict BigQuery guardrails', async () => {
  const { baseUrl, capturedJobs } = await startTestServer({ hasCredentials: true });
  const templateIds = Object.keys(BIGQUERY_ANALYTICS_TEMPLATES) as BigQueryTemplateId[];

  for (const templateId of templateIds) {
    const resp = await fetch(`${baseUrl}/api/analytics/bigquery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId, params: { limit: 25 } }),
    });

    assert.equal(resp.status, 200, `Expected 200 for template ${templateId}`);
    const body = (await resp.json()) as { simulated: boolean; templateId: string; rows: unknown[] };
    assert.equal(body.simulated, false);
    assert.equal(body.templateId, templateId);
    assert.equal(body.rows.length, 1);

    const lastJob = capturedJobs[capturedJobs.length - 1];
    const tmpl = BIGQUERY_ANALYTICS_TEMPLATES[templateId];
    assert.equal(lastJob.query, tmpl.sql);
    if (tmpl.datasetFamily === 'osm') {
      assert.match(lastJob.query, /bigquery-public-data\.geo_openstreetmap\.planet_features/);
      assert.deepEqual(lastJob.params, { limit: 25 });
    } else {
      assert.match(lastJob.query, /bigquery-public-data\.overture_maps\.(building|place|division_area|address)/);
      assert.equal(lastJob.params.limit, 25);
      assert.equal(typeof lastJob.params.minLng, 'number');
      assert.equal(typeof lastJob.params.minLat, 'number');
      assert.equal(typeof lastJob.params.maxLng, 'number');
      assert.equal(typeof lastJob.params.maxLat, 'number');
    }
    assert.equal(lastJob.parameterMode, 'NAMED');
    assert.equal(lastJob.useLegacySql, false);
    assert.equal(lastJob.maximumBytesBilled, BIGQUERY_MAX_BYTES_BILLED);
  }

  assert.equal(capturedJobs.length, templateIds.length);
});

test('executes all 4 Overture Maps templates with explicit EPSG:4326 bounding box parameters', async () => {
  const { baseUrl, capturedJobs } = await startTestServer({ hasCredentials: true });
  const overtureTemplates: BigQueryTemplateId[] = [
    'overture_buildings',
    'overture_places',
    'overture_divisions',
    'overture_addresses',
  ];
  const bbox: [number, number, number, number] = [18.38, -33.96, 18.48, -33.89];

  for (const templateId of overtureTemplates) {
    const resp = await fetch(`${baseUrl}/api/analytics/bigquery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId, params: { limit: 15, bbox } }),
    });
    assert.equal(resp.status, 200, `Expected 200 for Overture template ${templateId}`);
    const lastJob = capturedJobs[capturedJobs.length - 1];
    assert.deepEqual(lastJob.params, {
      limit: 15,
      minLng: 18.38,
      minLat: -33.96,
      maxLng: 18.48,
      maxLat: -33.89,
    });
    assert.equal(lastJob.maximumBytesBilled, BIGQUERY_MAX_BYTES_BILLED);
  }
});

test('rejects invalid bounding boxes, Null Island [0,0], oversized spans, and bbox on OSM templates', async () => {
  const { baseUrl, capturedJobs } = await startTestServer({ hasCredentials: true });

  const invalidPayloads = [
    // OSM template does not accept bbox
    { templateId: 'cape_town_pois', params: { limit: 10, bbox: [18.38, -33.96, 18.48, -33.89] } },
    // Wrong shape / non-numeric
    { templateId: 'overture_buildings', params: { bbox: '18.38,-33.96,18.48,-33.89' } },
    { templateId: 'overture_buildings', params: { bbox: [18.38, -33.96, 18.48] } },
    { templateId: 'overture_places', params: { bbox: [18.38, -33.96, null, -33.89] } },
    // Reversed bounds
    { templateId: 'overture_divisions', params: { bbox: [18.48, -33.96, 18.38, -33.89] } },
    { templateId: 'overture_addresses', params: { bbox: [18.38, -33.89, 18.48, -33.96] } },
    // Out-of-range WGS84
    { templateId: 'overture_buildings', params: { bbox: [200, -33.96, 201, -33.89] } },
    // Null Island corner or center
    { templateId: 'overture_buildings', params: { bbox: [0, 0, 0.5, 0.5] } },
    { templateId: 'overture_buildings', params: { bbox: [-0.5, -0.5, 0.5, 0.5] } },
    // Excessive span (> 2.0 degrees)
    { templateId: 'overture_buildings', params: { bbox: [17.0, -35.0, 20.5, -32.0] } },
  ];

  for (const payload of invalidPayloads) {
    const resp = await fetch(`${baseUrl}/api/analytics/bigquery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(resp.status, 400, `Expected 400 for payload ${JSON.stringify(payload)}`);
  }
  assert.equal(capturedJobs.length, 0);
});

test('returns EPSG:4326 simulated Overture Maps rows filtered by bbox when credentials are missing', async () => {
  const { baseUrl, capturedJobs } = await startTestServer({ hasCredentials: false });
  const cbdBbox: [number, number, number, number] = [18.40, -33.93, 18.44, -33.90];

  for (const templateId of ['overture_buildings', 'overture_places', 'overture_divisions', 'overture_addresses'] as const) {
    const resp = await fetch(`${baseUrl}/api/analytics/bigquery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId, params: { limit: 5, bbox: cbdBbox } }),
    });
    assert.equal(resp.status, 200);
    const body = (await resp.json()) as {
      simulated: boolean;
      templateId: string;
      rows: Array<{ lng: number; lat: number }>;
    };
    assert.equal(body.simulated, true);
    assert.equal(body.templateId, templateId);
    assert.ok(body.rows.length > 0, `Expected simulated rows for ${templateId}`);
    for (const row of body.rows) {
      assert.ok(row.lng >= cbdBbox[0] && row.lng <= cbdBbox[2]);
      assert.ok(row.lat >= cbdBbox[1] && row.lat <= cbdBbox[3]);
    }
  }
  assert.equal(capturedJobs.length, 0);
});

test('uses template default limit when params is omitted', async () => {
  const { baseUrl, capturedJobs } = await startTestServer({ hasCredentials: true });

  const resp = await fetch(`${baseUrl}/api/analytics/bigquery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ templateId: 'main_roads_transit' }),
  });

  assert.equal(resp.status, 200);
  assert.equal(capturedJobs.length, 1);
  assert.deepEqual(capturedJobs[0].params, { limit: 100 });
});

test('simulator fallback keys off validated templateId and still rejects raw SQL with HTTP 400', async () => {
  const { baseUrl, capturedJobs } = await startTestServer({ hasCredentials: false });

  // Raw SQL must still be rejected even when credentials are missing
  const badResp = await fetch(`${baseUrl}/api/analytics/bigquery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'SELECT * FROM schools' }),
  });
  assert.equal(badResp.status, 400);

  // Valid template returns template-filtered simulated rows respecting limit
  const okResp = await fetch(`${baseUrl}/api/analytics/bigquery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ templateId: 'cape_town_pois', params: { limit: 1 } }),
  });
  assert.equal(okResp.status, 200);
  const body = (await okResp.json()) as {
    simulated: boolean;
    credentialsMissing: boolean;
    templateId: string;
    rows: Array<{ amenity?: string }>;
  };
  assert.equal(body.simulated, true);
  assert.equal(body.credentialsMissing, true);
  assert.equal(body.templateId, 'cape_town_pois');
  assert.equal(body.rows.length, 1);
  assert.ok(body.rows[0].amenity === 'school' || body.rows[0].amenity === 'hospital');
  assert.equal(capturedJobs.length, 0);
});
