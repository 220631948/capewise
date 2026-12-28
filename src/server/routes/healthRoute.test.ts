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
import {
  createHealthHandler,
  createReadyHandler,
  registerHealthRoute,
} from './healthRoute.ts';

function makeDeps(hasAdmin = true, shuttingDown = false) {
  return {
    getAdminApp: () => (hasAdmin ? ({ name: 'test', options: {} } as any) : null),
    isShuttingDown: () => shuttingDown,
    getDb: () => null,
    getDrizzle: () => null,
    getBlobClient: () => null,
  };
}

function makeRes() {
  const result: { statusCode?: number; body?: unknown; headers: Record<string, string> } = {
    headers: {},
  };
  return {
    result,
    res: {
      setHeader(name: string, value: string) {
        result.headers[name.toLowerCase()] = value;
        return this;
      },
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

test('createReadyHandler returns HTTP 200 when Firebase Admin is initialized and server is not shutting down', () => {
  const handler = createReadyHandler(makeDeps(true, false));
  const { res, result } = makeRes();
  handler({} as never, res as never, (() => {}) as never);
  assert.equal(result.statusCode, 200);
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.deepEqual(result.body, {
    status: 'ready',
    checks: { firebaseAdmin: true },
  });
});

test('createReadyHandler returns HTTP 503 when Firebase Admin is missing', () => {
  const handler = createReadyHandler(makeDeps(false, false));
  const { res, result } = makeRes();
  handler({} as never, res as never, (() => {}) as never);
  assert.equal(result.statusCode, 503);
  assert.deepEqual(result.body, {
    status: 'not_ready',
    reason: 'firebase_admin_not_initialized',
  });
});

test('createReadyHandler returns HTTP 503 when shutdown is active even if Firebase Admin is present', () => {
  const handler = createReadyHandler(makeDeps(true, true));
  const { res, result } = makeRes();
  handler({} as never, res as never, (() => {}) as never);
  assert.equal(result.statusCode, 503);
  assert.deepEqual(result.body, {
    status: 'not_ready',
    reason: 'shutting_down',
  });
});

test('registerHealthRoute serves GET /api/ready publicly and reflects live readiness transitions', async () => {
  const express = (await import('express')).default;
  const http = await import('node:http');
  let hasAdmin = false;
  let shuttingDown = false;

  const app = express();
  registerHealthRoute(app, {
    getAdminApp: () => (hasAdmin ? ({ name: 'test', options: {} } as any) : null),
    isShuttingDown: () => shuttingDown,
  });

  const srv = http.createServer(app);
  srv.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;

  try {
    // Missing admin: /api/health stays 200, /api/ready returns 503
    const healthMissing = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(healthMissing.status, 200);
    const readyMissing = await fetch(`http://127.0.0.1:${port}/api/ready`);
    assert.equal(readyMissing.status, 503);
    assert.deepEqual(await readyMissing.json(), {
      status: 'not_ready',
      reason: 'firebase_admin_not_initialized',
    });

    // Admin initialized: /api/ready returns 200
    hasAdmin = true;
    const readyOk = await fetch(`http://127.0.0.1:${port}/api/ready`);
    assert.equal(readyOk.status, 200);
    assert.deepEqual(await readyOk.json(), {
      status: 'ready',
      checks: { firebaseAdmin: true },
    });

    // Shutdown started: /api/health stays 200 for liveness, /api/ready returns 503
    shuttingDown = true;
    const readyStopping = await fetch(`http://127.0.0.1:${port}/api/ready`);
    assert.equal(readyStopping.status, 503);
    assert.deepEqual(await readyStopping.json(), {
      status: 'not_ready',
      reason: 'shutting_down',
    });
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
