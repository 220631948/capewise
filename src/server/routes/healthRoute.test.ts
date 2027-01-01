/**
 * ============================================================
 * FILE: src/server/routes/healthRoute.test.ts
 * PURPOSE:
 *   Characterization tests for the extracted GET /api/health handler.
 *   Verifies behavior-preserving response contract without mounting server.ts.
 *
 * RESPONSIBILITIES:
 *   - Assert health payload shape, status, and hasAdmin derivation
 *   - Assert route remains public-handler-only (no auth dependency)
 *
 * ARCHITECTURE ROLE:
 *   Safety net for the first low-risk server.ts route extraction slice.
 *
 * KEY ELEMENTS:
 *   - createHealthHandler characterization cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./healthRoute
 *
 * DATA FLOW:
 *   Input: mocked Express req/res
 *   Output: assertions over JSON payload
 *
 * CHANGE NOTES:
 *   - Contract: { status:'ok', timestamp:string, mode:any, hasAdmin:boolean }.
 *   - Timestamp is dynamic; assert ISO parseability, not exact value.
 *
 * AI AGENT NOTES:
 *   - Keep this test independent of server.ts source-text matching.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHealthHandler, createReadinessHandler, registerHealthRoute } from './healthRoute.ts';
import { AccessibilityHealthMonitor } from '../accessibilityHealthMonitor.ts';

function makeDeps(
  hasAdmin = true,
  accessibilityHealthMonitor: AccessibilityHealthMonitor | null = null
) {
  return {
    getAdminApp: () => (hasAdmin ? ({ name: 'test', options: {} } as any) : null),
    getAccessibilityHealthMonitor: () => accessibilityHealthMonitor,
    getDb: () => null,
    getDrizzle: () => null,
    getBlobClient: () => null,
  };
}

function makeRes() {
  const result: { statusCode?: number; body?: unknown } = {};
  return {
    result,
    res: {
      status(code: number) {
        result.statusCode = code;
        return this;
      },
      json(body: unknown) {
        result.body = body;
        return this;
      },
    },
  };
}

test('createHealthHandler returns stable public health payload with admin present', () => {
  const handler = createHealthHandler(makeDeps(true));
  const { res, result } = makeRes();
  handler({} as never, res as never, (() => {}) as never);
  const body = result.body as Record<string, unknown>;
  assert.equal(body.status, 'ok');
  assert.equal(body.hasAdmin, true);
  assert.equal(typeof body.timestamp, 'string');
  assert.ok(!Number.isNaN(Date.parse(body.timestamp as string)), 'timestamp must be ISO-parseable');
  assert.ok(Object.hasOwn(body, 'mode'));
});

test('createHealthHandler reports hasAdmin false when admin app missing', () => {
  const handler = createHealthHandler(makeDeps(false));
  const { res, result } = makeRes();
  handler({} as never, res as never, (() => {}) as never);
  const body = result.body as Record<string, unknown>;
  assert.equal(body.status, 'ok');
  assert.equal(body.hasAdmin, false);
});

test('registerHealthRoute serves GET /api/health publicly (no auth middleware)', async () => {
  const express = (await import('express')).default;
  const app = express();
  registerHealthRoute(app, makeDeps(false));
  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200, 'health must be reachable without any Authorization header');
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.equal(body.hasAdmin, false);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

interface HealthResponsePayload {
  status: string;
  timestamp: string;
  mode?: string;
  hasAdmin: boolean;
  routing?: {
    configured: boolean;
    healthy: boolean;
    networkVersion: string | null;
    engineVersion?: string | null;
    latencyMs?: number | null;
    reason?: string;
  };
}

test('registerHealthRoute surfaces Valhalla routing health while preserving liveness fields', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  const express = (await import('express')).default;
  const app = express();
  registerHealthRoute(app, {
    ...makeDeps(true),
    checkRoutingHealth: async () => ({
      healthy: true,
      networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
      engineVersion: '3.5.1',
      latencyMs: 14,
    }),
  });
  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as HealthResponsePayload;
    assert.equal(body.status, 'ok');
    assert.equal(body.hasAdmin, true);
    assert.equal(typeof body.timestamp, 'string');
    assert.equal(body.mode, 'test');
    assert.deepEqual(body.routing, {
      configured: true,
      healthy: true,
      networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
      engineVersion: '3.5.1',
      latencyMs: 14,
    });
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('registerHealthRoute reports unconfigured routing without failing liveness', async () => {
  const express = (await import('express')).default;
  const app = express();
  registerHealthRoute(app, {
    ...makeDeps(false),
    checkRoutingHealth: async () => null,
  });
  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as HealthResponsePayload;
    assert.equal(body.status, 'ok');
    assert.equal(body.hasAdmin, false);
    assert.equal(body.routing?.configured, false);
    assert.equal(body.routing?.healthy, false);
    assert.equal(body.routing?.networkVersion, null);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('registerHealthRoute bounds slow routing health probes so container liveness never stalls', async () => {
  const express = (await import('express')).default;
  const app = express();
  registerHealthRoute(app, {
    ...makeDeps(true),
    routingHealthTimeoutMs: 25,
    checkRoutingHealth: () =>
      new Promise((resolve) => {
        const t = setTimeout(
          () =>
            resolve({
              healthy: true,
              networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
              engineVersion: '3.5.1',
              latencyMs: 500,
            }),
          500
        );
        t.unref();
      }),
  });
  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;
  try {
    const start = Date.now();
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    const elapsedMs = Date.now() - start;
    assert.equal(res.status, 200);
    assert.ok(elapsedMs < 300, `Expected bounded liveness response < 300ms, got ${elapsedMs}ms`);
    const body = (await res.json()) as HealthResponsePayload;
    assert.equal(body.status, 'ok');
    assert.equal(body.routing?.configured, true);
    assert.equal(body.routing?.healthy, false);
    assert.match(body.routing?.reason ?? '', /exceeded 25ms bound/);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

interface ReadinessBody {
  status: string;
  ready: boolean;
  degraded: boolean;
  hasAdmin: boolean;
  accessibility: {
    valhalla: {
      configured: boolean;
      healthy: boolean | null;
      engineVersion: string | null;
      reason?: string;
    };
    amenityCatalog: {
      version: string;
      size: number;
    };
    timeouts: {
      recentCount: number;
    };
  } | null;
}

test('createReadinessHandler returns 200 with Valhalla and catalog metrics when healthy', async () => {
  const monitor = new AccessibilityHealthMonitor({
    routingProvider: {
      getNetworkVersion: () => 'OSM_WESTERN_CAPE_2026_Q4',
      checkHealth: async () => ({
        healthy: true,
        networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
        engineVersion: '3.5.1',
        latencyMs: 9,
      }),
    },
    amenityCatalog: {
      getVersion: () => 'COCT_AMENITIES_2026_Q4',
      getRefreshedAt: () => '2026-12-30T00:00:00.000Z',
      getSize: () => 128,
    },
    logger: { warn: () => {} },
    captureMessage: () => '',
  });

  const handler = createReadinessHandler(makeDeps(true, monitor));
  const { res, result } = makeRes();
  await handler({} as never, res as never, (() => {}) as never);

  assert.equal(result.statusCode, 200);
  const body = result.body as ReadinessBody;
  assert.equal(body.status, 'ok');
  assert.equal(body.ready, true);
  assert.equal(body.degraded, false);
  assert.equal(body.hasAdmin, true);
  assert.equal(body.accessibility?.valhalla.healthy, true);
  assert.equal(body.accessibility?.valhalla.engineVersion, '3.5.1');
  assert.equal(body.accessibility?.amenityCatalog.version, 'COCT_AMENITIES_2026_Q4');
  assert.equal(body.accessibility?.amenityCatalog.size, 128);
  assert.equal(body.accessibility?.timeouts.recentCount, 0);
});

test('registerHealthRoute serves GET /api/health/ready with HTTP 503 when configured Valhalla is unhealthy', async () => {
  const express = (await import('express')).default;
  const http = await import('node:http');

  const unhealthyMonitor = new AccessibilityHealthMonitor({
    routingProvider: {
      getNetworkVersion: () => 'OSM_WESTERN_CAPE_2026_Q4',
      checkHealth: async () => ({
        healthy: false,
        networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
        engineVersion: null,
        latencyMs: 1500,
        reason: 'Connection refused',
      }),
    },
    amenityCatalog: {
      getVersion: () => 'COCT_AMENITIES_2026_Q4',
      getRefreshedAt: () => '2026-12-30T00:00:00.000Z',
      getSize: () => 0,
    },
    logger: { warn: () => {} },
    captureMessage: () => '',
  });

  const app = express();
  registerHealthRoute(app, makeDeps(false, unhealthyMonitor));
  const srv = http.createServer(app);
  srv.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health/ready`);
    assert.equal(res.status, 503);
    const body = (await res.json()) as ReadinessBody;
    assert.equal(body.status, 'unhealthy');
    assert.equal(body.ready, false);
    assert.equal(body.accessibility?.valhalla.healthy, false);
    assert.equal(body.accessibility?.valhalla.reason, 'Connection refused');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('createReadinessHandler returns 200 with ready true when Valhalla is unconfigured (local dev)', async () => {
  const localMonitor = new AccessibilityHealthMonitor({
    routingProvider: null,
    amenityCatalog: {
      getVersion: () => 'COCT_AMENITIES_2026_Q4',
      getRefreshedAt: () => '1970-01-01T00:00:00.000Z',
      getSize: () => 0,
    },
    logger: { warn: () => {} },
    captureMessage: () => '',
  });

  const handler = createReadinessHandler(makeDeps(false, localMonitor));
  const { res, result } = makeRes();
  await handler({} as never, res as never, (() => {}) as never);

  assert.equal(result.statusCode, 200);
  const body = result.body as ReadinessBody;
  assert.equal(body.status, 'ok');
  assert.equal(body.ready, true);
  assert.equal(body.accessibility?.valhalla.configured, false);
  assert.equal(body.accessibility?.valhalla.healthy, null);
});
