/**
 * ============================================================
 * FILE: scripts/smoke-test-deployment.test.ts
 * PURPOSE:
 *   Unit and HTTP integration tests for scripts/smoke-test-deployment.ts.
 *   Verifies that deployment smoke tests pass against healthy instances and
 *   fail when any required registry dependency reports unhealthy.
 *
 * RESPONSIBILITIES:
 *   - Verify runSmokeTests passes when /api/live, /api/ready, /api/health,
 *     SPA, Places fixture, and spatial guardrails succeed
 *   - Verify runSmokeTests fails when /api/ready returns 503 or reports any
 *     required dependency unhealthy
 *   - Verify validateReadinessPayload rejects missing required checks or
 *     draining state
 *
 * ARCHITECTURE ROLE:
 *   Test suite discovered automatically by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - runSmokeTests, validateLivenessPayload, validateReadinessPayload
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./smoke-test-deployment.ts
 *   - ../src/server/health/healthRegistry.ts
 *   - ../src/server/routes/healthRoute.ts
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import express from 'express';
import {
  runSmokeTests,
  validateLivenessPayload,
  validateReadinessPayload,
} from './smoke-test-deployment.ts';
import { createDefaultHealthRegistry } from '../src/server/health/healthRegistry.ts';
import { registerHealthRoutes } from '../src/server/routes/healthRoute.ts';

async function withMockDeployment(
  opts: { hasAdmin: boolean; firestoreHealthy: boolean; cadastreHealthy: boolean },
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const registry = createDefaultHealthRegistry({
    getAdminApp: () => (opts.hasAdmin ? ({ name: 'prod' } as any) : null),
    getDb: () =>
      opts.firestoreHealthy
        ? {
            collection: () => ({
              limit: () => ({
                get: async () => ({ empty: true }),
              }),
            }),
          }
        : null,
    createCadastreService: () => ({
      getHeader: async () => {
        if (!opts.cadastreHealthy) throw new Error('pmtiles offline');
        return { tileType: 'mvt', rootDirectoryLength: 256 };
      },
    }),
    defaultTtlMs: 0,
  });

  const app = express();
  app.use(express.json());
  registerHealthRoutes(app, { healthRegistry: registry, isProduction: () => true });

  app.get('/', (_req, res) => {
    res.type('text/html').send('<!doctype html><html><title>CapeWise</title><body><div id="root"></div></body></html>');
  });

  app.post('/api/places/nearbySearch', (req, res) => {
    const { center, radiusMeters } = req.body ?? {};
    if (Array.isArray(center) && center[0] === 0 && center[1] === 0) {
      return res.status(400).json({ code: 'spatial_threshold_failure' });
    }
    if (![800, 1500, 3000].includes(radiusMeters)) {
      return res.status(400).json({ code: 'invalid_radius' });
    }
    return res.json({
      places: [{ id: 'place-1', name: 'Cape Town CBD School', location: [18.4241, -33.9249] }],
    });
  });

  const srv = http.createServer(app);
  srv.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

test('smoke-test-deployment passes against a healthy instance with all required dependencies ok', async () => {
  await withMockDeployment(
    { hasAdmin: true, firestoreHealthy: true, cadastreHealthy: true },
    async (baseUrl) => {
      const summary = await runSmokeTests({
        apiHost: baseUrl,
        spaHost: baseUrl,
        maxRetries: 1,
        initialDelayMs: 10,
        silent: true,
      });
      assert.equal(summary.ok, true, `expected all smoke assertions to pass, failures: ${summary.failures.join('; ')}`);
      assert.equal(summary.passedTests, summary.totalTests);
    },
  );
});

test('smoke-test-deployment fails when Firestore required check is unhealthy', async () => {
  await withMockDeployment(
    { hasAdmin: true, firestoreHealthy: false, cadastreHealthy: true },
    async (baseUrl) => {
      const summary = await runSmokeTests({
        apiHost: baseUrl,
        spaHost: baseUrl,
        maxRetries: 1,
        initialDelayMs: 10,
        silent: true,
      });
      assert.equal(summary.ok, false, 'smoke test must fail when a required dependency is unhealthy');
      assert.ok(
        summary.failures.some((f) => f.includes('/api/ready') || f.includes('Readiness')),
        `expected readiness failure in: ${summary.failures.join('; ')}`,
      );
    },
  );
});

test('validateLivenessPayload and validateReadinessPayload enforce unified contract', () => {
  const liveOk = validateLivenessPayload(200, {
    status: 'alive',
    timestamp: new Date().toISOString(),
  });
  assert.equal(liveOk.ok, true);

  const readyDraining = validateReadinessPayload(200, {
    status: 'unhealthy',
    ready: false,
    draining: true,
    hasAdmin: true,
    timestamp: new Date().toISOString(),
    checks: {
      firebaseAdmin: { status: 'ok', required: true },
      firestore: { status: 'ok', required: true },
    },
  });
  assert.equal(readyDraining.ok, false);
  assert.ok(readyDraining.failures.some((f) => f.includes('draining')));
});
