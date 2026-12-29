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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createHealthHandler, registerHealthRoute } from './healthRoute.ts';

function makeDeps(hasAdmin = true, buildMetaPath?: string) {
  return {
    getAdminApp: () => (hasAdmin ? ({ name: 'test', options: {} } as any) : null),
    buildMetaPath,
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

test('createHealthHandler includes commitSha and builtAt when build-meta.json is present', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-health-meta-'));
  const metaPath = path.join(tmpDir, 'build-meta.json');
  fs.writeFileSync(
    metaPath,
    JSON.stringify({
      commitSha: 'abc123def456',
      builtAt: '2026-12-28T12:00:00Z',
      ignoredSecretField: 'should-not-leak',
    }),
    'utf8'
  );
  try {
    const handler = createHealthHandler(makeDeps(true, metaPath));
    // Remove file after handler initialization to confirm metadata is cached at startup
    fs.unlinkSync(metaPath);

    const { res, result } = makeRes();
    handler({} as never, res as never, (() => {}) as never);
    const body = result.body as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.equal(body.hasAdmin, true);
    assert.equal(typeof body.timestamp, 'string');
    assert.ok(Object.hasOwn(body, 'mode'));
    assert.equal(body.commitSha, 'abc123def456');
    assert.equal(body.builtAt, '2026-12-28T12:00:00Z');
    assert.equal(Object.hasOwn(body, 'ignoredSecretField'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createHealthHandler omits commitSha cleanly when build-meta.json is absent or malformed', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-health-nometa-'));
  const missingPath = path.join(tmpDir, 'does-not-exist.json');
  const malformedPath = path.join(tmpDir, 'malformed.json');
  fs.writeFileSync(malformedPath, '{ not valid json', 'utf8');
  try {
    for (const metaPath of [missingPath, malformedPath]) {
      const handler = createHealthHandler(makeDeps(false, metaPath));
      const { res, result } = makeRes();
      handler({} as never, res as never, (() => {}) as never);
      const body = result.body as Record<string, unknown>;
      assert.equal(body.status, 'ok');
      assert.equal(body.hasAdmin, false);
      assert.equal(Object.hasOwn(body, 'commitSha'), false);
      assert.equal(Object.hasOwn(body, 'builtAt'), false);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
