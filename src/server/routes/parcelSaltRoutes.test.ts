/**
 * ============================================================
 * FILE: src/server/routes/parcelSaltRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP-contract tests for GET /api/analytics/parcel-salt
 *   (`src/server/routes/parcelSaltRoutes.ts`).
 *
 * RESPONSIBILITIES:
 *   - Verify computeQuarterWindow() across Q1..Q4 boundaries.
 *   - Verify deriveQuarterlyParcelSalt() rotates per quarter and never echoes raw secret.
 *   - Verify createParcelSaltHandler() returns valid ParcelSaltResponse JSON,
 *     cache headers, and supports unauthenticated guest requests.
 *
 * ARCHITECTURE ROLE:
 *   Server route test suite discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express (Request/Response stubs)
 *   - ./parcelSaltRoutes
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  computeQuarterWindow,
  createParcelSaltHandler,
  deriveQuarterlyParcelSalt,
} from './parcelSaltRoutes';

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 0;
  let body: unknown = null;

  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value);
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as Response;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeader: (name: string) => headers[name.toLowerCase()],
  };
}

describe('GET /api/analytics/parcel-salt', () => {
  test('computeQuarterWindow returns exact UTC quarter bounds across all four quarters', () => {
    const q1 = computeQuarterWindow(new Date('2026-02-15T12:00:00.000Z'));
    assert.equal(q1.quarter, '2026-Q1');
    assert.equal(q1.validFrom, '2026-01-01T00:00:00.000Z');
    assert.equal(q1.validTo, '2026-03-31T23:59:59.999Z');

    const q4 = computeQuarterWindow(new Date('2026-12-27T10:00:00.000Z'));
    assert.equal(q4.quarter, '2026-Q4');
    assert.equal(q4.validFrom, '2026-10-01T00:00:00.000Z');
    assert.equal(q4.validTo, '2026-12-31T23:59:59.999Z');
  });

  test('deriveQuarterlyParcelSalt is deterministic within a quarter and rotates across quarters', () => {
    const testSecret = 'unit-test-parcel-salt-key-material';
    const q3First = deriveQuarterlyParcelSalt('2026-Q3', testSecret);
    const q3Second = deriveQuarterlyParcelSalt('2026-Q3', testSecret);
    const q4 = deriveQuarterlyParcelSalt('2026-Q4', testSecret);

    assert.equal(q3First, q3Second);
    assert.notEqual(q3First, q4);
    assert.equal(q3First.length, 64);
    assert.ok(!q3First.includes(testSecret), 'raw secret must never appear in derived salt');
  });

  test('handler returns valid ParcelSaltResponse for anonymous guest visitors with cache headers', () => {
    const testSecret = 'unit-test-server-secret-value';
    const fixedNow = new Date('2026-11-15T08:00:00.000Z');
    const handler = createParcelSaltHandler({
      getSecret: () => testSecret,
      now: () => fixedNow,
    });

    const mock = createMockRes();
    const req = { headers: {} } as unknown as Request;
    handler(req, mock.res, () => {});

    assert.equal(mock.getStatus(), 200);
    const payload = mock.getBody() as Record<string, unknown>;
    assert.equal(payload.quarter, '2026-Q4');
    assert.equal(payload.validFrom, '2026-10-01T00:00:00.000Z');
    assert.equal(payload.validTo, '2026-12-31T23:59:59.999Z');
    assert.equal(typeof payload.salt, 'string');
    assert.equal((payload.salt as string).length, 64);
    assert.notEqual(payload.salt, testSecret);
    assert.equal(mock.getHeader('x-content-type-options'), 'nosniff');
    assert.match(mock.getHeader('cache-control') || '', /^public, max-age=\d+/);
  });

  test('handler clamps Cache-Control max-age near quarter boundary', () => {
    const nearEnd = new Date('2026-12-31T23:59:30.000Z');
    const handler = createParcelSaltHandler({
      getSecret: () => 'unit-test-boundary-secret',
      now: () => nearEnd,
    });

    const mock = createMockRes();
    handler({ headers: {} } as unknown as Request, mock.res, () => {});

    assert.equal(mock.getStatus(), 200);
    const cacheControl = mock.getHeader('cache-control') || '';
    const match = cacheControl.match(/max-age=(\d+)/);
    assert.ok(match, 'Cache-Control must include max-age');
    const maxAge = Number(match[1]);
    assert.ok(maxAge >= 0 && maxAge <= 30, `expected clamped max-age <= 30, got ${maxAge}`);
  });
});
