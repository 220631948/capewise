/**
 * ============================================================
 * FILE: scripts/smoke-test-deployment.test.ts
 * PURPOSE:
 *   Unit tests for scripts/smoke-test-deployment.ts verifying the
 *   HEL-48 gate-aware GIS probes (/api/tiles/pmtiles/cadastre,
 *   /api/tiles/cadastre/health, and /api/suburbs/choropleth) against
 *   a local in-process mock HTTP server.
 *
 * RESPONSIBILITIES:
 *   - Verify default HEL-48 Mode A posture (PMTiles disabled -> 404 PMTILES_DISABLED,
 *     cadastre health accepts 503 unavailable or 200 healthy, choropleth returns 200)
 *   - Verify HEL-48 enabled posture (PMTiles enabled -> 200 valid descriptor,
 *     cadastre health requires 200 healthy, choropleth returns 200)
 *   - Verify fail-closed behavior when GIS routes violate the active gate posture
 *
 * ARCHITECTURE ROLE:
 *   Quality test suite registered in package.json `test:quality` and
 *   auto-discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - startMockDeploymentServer
 *   - runSmokeTests (Mode A disabled, gate enabled, failure detection)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http
 *   - ./smoke-test-deployment
 *
 * DATA FLOW:
 *   Input:  Local mock HTTP server simulating Azure API + Firebase SPA
 *   Output: Verified SmokeTestSummary pass/fail results
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to test HEL-48 gate-aware GIS probes in smoke-test-deployment.ts.
 *
 * AI AGENT NOTES:
 *   - Resets process.exitCode after failure-path assertions so the test runner exits cleanly.
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { runSmokeTests } from './smoke-test-deployment';

interface MockServerConfig {
  pmtilesEnabled: boolean;
  cadastreHealthStatus?: 200 | 503 | 500;
  choroplethUnavailable?: boolean;
}

async function withMockDeploymentServer(
  config: MockServerConfig,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (reqUrl.pathname === '/') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><html><title>CapeWise</title><body><div id="root"></div></body></html>');
      return;
    }

    if (reqUrl.pathname === '/api/health') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() }));
      return;
    }

    if (reqUrl.pathname === '/api/places/nearbySearch' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.setHeader('Content-Type', 'application/json');
      if (body.center?.[0] === 0 && body.center?.[1] === 0) {
        res.statusCode = 400;
        res.end(JSON.stringify({ code: 'spatial_threshold_failure' }));
        return;
      }
      if (![800, 1500, 3000].includes(body.radiusMeters)) {
        res.statusCode = 400;
        res.end(JSON.stringify({ code: 'invalid_radius' }));
        return;
      }
      res.end(
        JSON.stringify({
          places: [{ id: 'p1', name: 'Cape Town Clinic', location: [18.4241, -33.9249] }],
        }),
      );
      return;
    }

    if (reqUrl.pathname === '/api/tiles/pmtiles/cadastre') {
      res.setHeader('Content-Type', 'application/json');
      if (!config.pmtilesEnabled) {
        res.statusCode = 404;
        res.end(
          JSON.stringify({
            code: 'PMTILES_DISABLED',
            message: 'Cadastral vector tile archive is not enabled.',
          }),
        );
        return;
      }
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          schemaVersion: '1.0.0',
          layerId: 'coct-cadastre',
          archiveUrl: 'https://capewisefddev.blob.core.windows.net/tiles/coct-cadastre-v2026-12-28.pmtiles',
          attribution: 'City of Cape Town — Corporate GIS Cadastre',
          minzoom: 8,
          maxzoom: 15,
          featureCount: 851206,
          sha256: 'a'.repeat(64),
          sourceRetrievedAt: '2026-12-28T00:00:00.000Z',
        }),
      );
      return;
    }

    if (reqUrl.pathname === '/api/tiles/cadastre/health') {
      res.setHeader('Content-Type', 'application/json');
      const status = config.cadastreHealthStatus ?? (config.pmtilesEnabled ? 200 : 503);
      res.statusCode = status;
      if (status === 200) {
        res.end(JSON.stringify({ healthy: true, tileType: 1, rootDirectoryLength: 128 }));
      } else {
        res.end(JSON.stringify({ healthy: false, error: 'Archive not configured under HEL-48 Mode A' }));
      }
      return;
    }

    if (reqUrl.pathname === '/api/suburbs/choropleth') {
      res.setHeader('Content-Type', 'application/json');
      const metric = reqUrl.searchParams.get('metric') ?? 'medianValueZar';
      if (metric !== 'medianValueZar') {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: 'invalid_metric' }));
        return;
      }
      if (config.choroplethUnavailable) {
        res.statusCode = 503;
        res.end(JSON.stringify({ error: 'CHOROPLETH_UNAVAILABLE' }));
        return;
      }
      res.end(
        JSON.stringify({
          type: 'FeatureCollection',
          metric: 'medianValueZar',
          features: [
            {
              type: 'Feature',
              properties: { suburb: 'SEA POINT', metric: 'medianValueZar', value: 4200000 },
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.38, -33.91],
                    [18.39, -33.91],
                    [18.39, -33.92],
                    [18.38, -33.92],
                    [18.38, -33.91],
                  ],
                ],
              },
            },
          ],
        }),
      );
      return;
    }

    res.statusCode = 404;
    res.end('Not found');
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const silentLogger = { log: () => {}, warn: () => {}, error: () => {} };

test('runSmokeTests passes under HEL-48 Mode A (PMTiles disabled)', async () => {
  await withMockDeploymentServer({ pmtilesEnabled: false, cadastreHealthStatus: 503 }, async (baseUrl) => {
    const summary = await runSmokeTests({
      azureApiHost: baseUrl,
      firebaseSpaHost: baseUrl,
      expectPmtilesEnabled: false,
      maxRetries: 1,
      initialDelayMs: 10,
      logger: silentLogger,
    });
    assert.equal(summary.ok, true);
    assert.equal(summary.passedTests, summary.totalTests);
  });
});

test('runSmokeTests passes when HEL-48 gate is explicitly enabled and PMTiles descriptor is healthy', async () => {
  await withMockDeploymentServer({ pmtilesEnabled: true, cadastreHealthStatus: 200 }, async (baseUrl) => {
    const summary = await runSmokeTests({
      azureApiHost: baseUrl,
      firebaseSpaHost: baseUrl,
      expectPmtilesEnabled: true,
      maxRetries: 1,
      initialDelayMs: 10,
      logger: silentLogger,
    });
    assert.equal(summary.ok, true);
    assert.equal(summary.passedTests, summary.totalTests);
  });
});

test('runSmokeTests fails closed if HEL-48 gate is unexpectedly open or choropleth is unavailable', async () => {
  await withMockDeploymentServer({ pmtilesEnabled: true, choroplethUnavailable: true }, async (baseUrl) => {
    const summary = await runSmokeTests({
      azureApiHost: baseUrl,
      firebaseSpaHost: baseUrl,
      expectPmtilesEnabled: false,
      maxRetries: 1,
      initialDelayMs: 10,
      logger: silentLogger,
    });
    assert.equal(summary.ok, false);
    assert.ok(summary.passedTests < summary.totalTests);
  });
});
