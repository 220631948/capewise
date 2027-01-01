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
import { createHealthHandler, registerHealthRoute } from './healthRoute.ts';

function makeDeps(hasAdmin = true) {
  return {
    getAdminApp: () => (hasAdmin ? ({ name: 'test', options: {} } as any) : null),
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
