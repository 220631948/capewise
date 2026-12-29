/**
 * ============================================================
 * FILE: scripts/smoke-test-deployment.test.ts
 * PURPOSE:
 *   Unit tests for scripts/smoke-test-deployment.ts verifying
 *   the GET /api/suburbs/choropleth probe, AZURE_API_HOST override,
 *   and failure modes (HTTP 503 CHOROPLETH_UNAVAILABLE, non-JSON
 *   content-type, empty features).
 *
 * RESPONSIBILITIES:
 *   - Spin up ephemeral local HTTP servers mocking Azure API + Firebase SPA
 *   - Verify full pass when all 5 probes (including choropleth GeoJSON) succeed
 *   - Verify failure when choropleth returns 503 CHOROPLETH_UNAVAILABLE, HTML,
 *     or empty FeatureCollection
 *
 * ARCHITECTURE ROLE:
 *   CI-safe unit test suite auto-discovered by scripts/qa/run-discovered-tests.mjs.
 *
 * KEY ELEMENTS:
 *   - createMockServers: local http.Server harness for API and SPA endpoints
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, ./smoke-test-deployment.ts
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { runSmokeTests } from './smoke-test-deployment.ts';

interface MockChoroplethResponse {
  status: number;
  contentType: string;
  body: string;
}

async function withMockServers(
  choropleth: MockChoroplethResponse,
  fn: (urls: { apiHost: string; spaHost: string; requestedPaths: string[] }) => Promise<void>
) {
  const requestedPaths: string[] = [];

  const apiServer = http.createServer((req, res) => {
    const path = req.url || '/';
    requestedPaths.push(path);

    if (req.method === 'GET' && path === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() }));
      return;
    }

    if (req.method === 'POST' && path === '/api/places/nearbySearch') {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
      });
      req.on('end', () => {
        const parsed = JSON.parse(raw || '{}') as { center?: [number, number]; radiusMeters?: number };
        if (parsed.center?.[0] === 0 && parsed.center?.[1] === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 'spatial_threshold_failure' }));
          return;
        }
        if (parsed.radiusMeters === 500) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 'invalid_radius' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            places: [{ id: 'place-1', name: 'Cape Town High School', location: [18.4241, -33.9249] }],
          })
        );
      });
      return;
    }

    if (req.method === 'GET' && path === '/api/suburbs/choropleth') {
      res.writeHead(choropleth.status, { 'Content-Type': choropleth.contentType });
      res.end(choropleth.body);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found' }));
  });

  const spaServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>CapeWise</title></head><body><div id="root"></div></body></html>');
  });

  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
  await new Promise<void>((resolve) => spaServer.listen(0, '127.0.0.1', () => resolve()));

  const apiPort = (apiServer.address() as AddressInfo).port;
  const spaPort = (spaServer.address() as AddressInfo).port;

  try {
    await fn({
      apiHost: `http://127.0.0.1:${apiPort}`,
      spaHost: `http://127.0.0.1:${spaPort}`,
      requestedPaths,
    });
  } finally {
    await Promise.all([
      new Promise<void>((resolve) => apiServer.close(() => resolve())),
      new Promise<void>((resolve) => spaServer.close(() => resolve())),
    ]);
  }
}

test('runSmokeTests passes when /api/suburbs/choropleth returns HTTP 200 GeoJSON FeatureCollection', async () => {
  const validGeoJson = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { suburb: 'Sea Point', value: 6500000 },
        geometry: { type: 'Polygon', coordinates: [[[18.38, -33.92], [18.39, -33.92], [18.39, -33.91], [18.38, -33.92]]] },
      },
    ],
  });

  await withMockServers(
    { status: 200, contentType: 'application/json; charset=utf-8', body: validGeoJson },
    async ({ apiHost, spaHost, requestedPaths }) => {
      const result = await runSmokeTests({
        azureApiHost: apiHost,
        firebaseSpaHost: spaHost,
        maxRetries: 1,
        initialDelayMs: 10,
        quiet: true,
      });

      assert.equal(result.passed, true);
      assert.equal(result.passedTests, result.totalTests);
      assert.equal(result.totalTests, 20);
      assert.ok(requestedPaths.includes('/api/suburbs/choropleth'));
    }
  );
});

test('runSmokeTests fails when /api/suburbs/choropleth returns HTTP 503 CHOROPLETH_UNAVAILABLE', async () => {
  await withMockServers(
    {
      status: 503,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ error: 'CHOROPLETH_UNAVAILABLE', detail: 'Suburb polygon artifact not built' }),
    },
    async ({ apiHost, spaHost }) => {
      const result = await runSmokeTests({
        azureApiHost: apiHost,
        firebaseSpaHost: spaHost,
        maxRetries: 2,
        initialDelayMs: 10,
        quiet: true,
      });

      assert.equal(result.passed, false);
      assert.ok(result.passedTests < result.totalTests);
    }
  );
});

test('runSmokeTests fails when /api/suburbs/choropleth returns non-JSON content-type', async () => {
  await withMockServers(
    {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<html><body>Not JSON</body></html>',
    },
    async ({ apiHost, spaHost }) => {
      const result = await runSmokeTests({
        azureApiHost: apiHost,
        firebaseSpaHost: spaHost,
        maxRetries: 1,
        initialDelayMs: 10,
        quiet: true,
      });

      assert.equal(result.passed, false);
      assert.ok(result.passedTests < result.totalTests);
    }
  );
});

test('runSmokeTests fails when /api/suburbs/choropleth returns empty features array', async () => {
  await withMockServers(
    {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ type: 'FeatureCollection', features: [] }),
    },
    async ({ apiHost, spaHost }) => {
      const result = await runSmokeTests({
        azureApiHost: apiHost,
        firebaseSpaHost: spaHost,
        maxRetries: 1,
        initialDelayMs: 10,
        quiet: true,
      });

      assert.equal(result.passed, false);
      assert.ok(result.passedTests < result.totalTests);
    }
  );
});
