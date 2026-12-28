/**
 * ============================================================
 * FILE: src/server/routes/healthRoute.test.ts
 * PURPOSE:
 *   Unit and HTTP tests for GET /api/live, GET /api/ready, and GET /api/health
 *   backed by the unified HealthRegistry, plus thin-adapter verification for
 *   /api/auth/status and /api/tiles/cadastre/health.
 *
 * RESPONSIBILITIES:
 *   - Verify /api/live returns HTTP 200 publicly without cloud credentials
 *   - Verify /api/ready returns HTTP 200 when all required checks pass and
 *     HTTP 503 fail-closed when any required check fails or draining begins
 *   - Verify optional probe failure yields status 'degraded' with HTTP 200 on /api/ready
 *   - Verify production /api/health fails closed with HTTP 503 when unready or draining
 *   - Verify /api/auth/status and /api/tiles/cadastre/health work as thin adapters
 *
 * ARCHITECTURE ROLE:
 *   Health route test suite executed by npm run test:health and npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - createHealthHandler, createReadinessHandler, createLivenessHandler, registerHealthRoutes
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./healthRoute.ts, ../health/healthRegistry.ts
 *   - ./authDiagnosticsRoutes.ts, ./cadastreTilesHealthRoute.ts
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import express from 'express';
import {
  createHealthHandler,
  registerHealthRoute,
  registerHealthRoutes,
} from './healthRoute.ts';
import {
  createDefaultHealthRegistry,
  createHealthRegistry,
} from '../health/healthRegistry.ts';
import { createAuthStatusHandler } from './authDiagnosticsRoutes.ts';
import { createCadastreTilesHealthHandler } from './cadastreTilesHealthRoute.ts';

function makeHealthyRegistry() {
  return createDefaultHealthRegistry({
    getAdminApp: () => ({ name: 'test', options: {} } as any),
    getDb: () => ({
      collection: () => ({
        limit: () => ({
          get: async () => ({ empty: true }),
        }),
      }),
    }),
    createCadastreService: () => ({
      getHeader: async () => ({ tileType: 'mvt', rootDirectoryLength: 42 }),
    }),
    defaultTtlMs: 0,
  });
}

async function withServer(
  setup: (app: express.Express) => void,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  setup(app);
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

test('registerHealthRoutes serves /api/live, /api/ready, and /api/health publicly when healthy', async () => {
  const registry = makeHealthyRegistry();
  await withServer(
    (app) => registerHealthRoutes(app, { healthRegistry: registry, isProduction: () => true }),
    async (baseUrl) => {
      const liveRes = await fetch(`${baseUrl}/api/live`);
      assert.equal(liveRes.status, 200);
      const liveBody = (await liveRes.json()) as Record<string, unknown>;
      assert.equal(liveBody.status, 'alive');
      assert.equal(liveBody.draining, false);
      assert.ok(!Number.isNaN(Date.parse(liveBody.timestamp as string)));

      const readyRes = await fetch(`${baseUrl}/api/ready`);
      assert.equal(readyRes.status, 200);
      const readyBody = (await readyRes.json()) as Record<string, any>;
      assert.equal(readyBody.status, 'ok');
      assert.equal(readyBody.ready, true);
      assert.equal(readyBody.hasAdmin, true);
      assert.equal(readyBody.checks.firebaseAdmin.status, 'ok');
      assert.equal(readyBody.checks.firestore.status, 'ok');
      assert.equal(readyBody.checks.cadastreTiles.status, 'ok');

      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as Record<string, any>;
      assert.equal(healthBody.status, 'ok');
      assert.equal(healthBody.ready, true);
      assert.equal(healthBody.hasAdmin, true);
    },
  );
});

test('/api/ready and production /api/health fail closed with HTTP 503 when a required probe fails', async () => {
  const registry = createDefaultHealthRegistry({
    getAdminApp: () => null,
    getDb: () => null,
    createCadastreService: () => ({
      getHeader: async () => ({ tileType: 'mvt', rootDirectoryLength: 42 }),
    }),
    defaultTtlMs: 0,
  });

  await withServer(
    (app) => registerHealthRoute(app, { healthRegistry: registry, isProduction: () => true }),
    async (baseUrl) => {
      // Liveness still returns 200 because the process itself is alive
      const liveRes = await fetch(`${baseUrl}/api/live`);
      assert.equal(liveRes.status, 200);

      // Readiness fails closed with 503
      const readyRes = await fetch(`${baseUrl}/api/ready`);
      assert.equal(readyRes.status, 503);
      const readyBody = (await readyRes.json()) as Record<string, any>;
      assert.equal(readyBody.status, 'unhealthy');
      assert.equal(readyBody.ready, false);
      assert.equal(readyBody.hasAdmin, false);
      assert.equal(readyBody.checks.firebaseAdmin.status, 'unhealthy');
      assert.equal(readyBody.checks.firestore.status, 'unhealthy');

      // Production /api/health also fails closed with 503
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 503);
      const healthBody = (await healthRes.json()) as Record<string, any>;
      assert.equal(healthBody.status, 'unhealthy');
      assert.equal(healthBody.ready, false);
    },
  );
});

test('/api/ready returns HTTP 503 immediately when registry enters draining state', async () => {
  const registry = makeHealthyRegistry();
  await withServer(
    (app) => registerHealthRoutes(app, { healthRegistry: registry, isProduction: () => false }),
    async (baseUrl) => {
      assert.equal((await fetch(`${baseUrl}/api/ready`)).status, 200);

      registry.markDraining();

      const readyRes = await fetch(`${baseUrl}/api/ready`);
      assert.equal(readyRes.status, 503);
      const readyBody = (await readyRes.json()) as Record<string, unknown>;
      assert.equal(readyBody.draining, true);
      assert.equal(readyBody.ready, false);
      assert.equal(readyBody.status, 'unhealthy');

      // /api/health also returns 503 while draining
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 503);
    },
  );
});

test('/api/ready returns HTTP 200 with status degraded when only an optional probe fails', async () => {
  const registry = createHealthRegistry({ defaultTtlMs: 0 });
  registry.registerProbe({
    name: 'firebaseAdmin',
    required: true,
    check: () => ({ healthy: true }),
  });
  registry.registerProbe({
    name: 'optionalTileCache',
    required: false,
    check: () => ({ healthy: false, reason: 'unavailable' }),
  });

  await withServer(
    (app) => registerHealthRoutes(app, { healthRegistry: registry, isProduction: () => true }),
    async (baseUrl) => {
      const readyRes = await fetch(`${baseUrl}/api/ready`);
      assert.equal(readyRes.status, 200);
      const body = (await readyRes.json()) as Record<string, any>;
      assert.equal(body.ready, true);
      assert.equal(body.status, 'degraded');
      assert.equal(body.checks.optionalTileCache.status, 'unhealthy');
    },
  );
});

test('createHealthHandler in non-production reports unhealthy payload with HTTP 200 unless draining', async () => {
  const handler = createHealthHandler({
    getAdminApp: () => null,
    isProduction: () => false,
  });
  const result: { statusCode?: number; body?: any } = {};
  const res = {
    status(code: number) {
      result.statusCode = code;
      return this;
    },
    json(body: unknown) {
      result.body = body;
      return this;
    },
  };
  await handler({} as never, res as never, (() => {}) as never);
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.status, 'unhealthy');
  assert.equal(result.body.ready, false);
  assert.equal(result.body.hasAdmin, false);
});

test('/api/auth/status and /api/tiles/cadastre/health stay backwards-compatible as thin adapters over HealthRegistry', async () => {
  let firestoreReads = 0;
  const registry = createDefaultHealthRegistry({
    getAdminApp: () => ({ name: 'test' } as any),
    getDb: () => ({
      collection: () => ({
        limit: () => ({
          get: async () => {
            firestoreReads += 1;
            return { empty: true };
          },
        }),
      }),
    }),
    createCadastreService: () => ({
      getHeader: async () => ({ tileType: 'mvt', rootDirectoryLength: 128 }),
    }),
    defaultTtlMs: 15_000,
  });

  await withServer(
    (app) => {
      registerHealthRoutes(app, { healthRegistry: registry });
      app.get('/api/auth/status', createAuthStatusHandler({
        getDb: () => null,
        getAdminAuth: () => null,
        parseJsonArrayEnv: () => [],
        healthRegistry: registry,
      }));
      app.get('/api/tiles/cadastre/health', createCadastreTilesHealthHandler({
        healthRegistry: registry,
      }));
    },
    async (baseUrl) => {
      const authStatus = await fetch(`${baseUrl}/api/auth/status`);
      assert.equal(authStatus.status, 200);
      assert.deepEqual(await authStatus.json(), { status: 'ok' });

      // Subsequent /api/ready call must reuse cached Firestore probe result
      const readyRes = await fetch(`${baseUrl}/api/ready`);
      assert.equal(readyRes.status, 200);
      assert.equal(firestoreReads, 1, 'adapter and /api/ready must share cached Firestore probe');

      const tilesRes = await fetch(`${baseUrl}/api/tiles/cadastre/health`);
      assert.equal(tilesRes.status, 200);
      assert.deepEqual(await tilesRes.json(), {
        healthy: true,
        tileType: 'mvt',
        rootDirectoryLength: 128,
      });
    },
  );
});
