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
import { createHealthHandler } from './healthRoute.ts';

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
  const handler = createHealthHandler({ getAdminApp: () => ({}) });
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
  const handler = createHealthHandler({ getAdminApp: () => null });
  const { res, result } = makeRes();
  handler({} as never, res as never, (() => {}) as never);
  const body = result.body as Record<string, unknown>;
  assert.equal(body.status, 'ok');
  assert.equal(body.hasAdmin, false);
});
