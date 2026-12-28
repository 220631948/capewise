/**
 * ============================================================
 * FILE: src/server/http/sendSafeError.test.ts
 * PURPOSE:
 *   Regression tests for safe HTTP error envelopes and message redaction.
 *
 * RESPONSIBILITIES:
 *   - Preserve useful string and Error details outside production
 *   - Fall back safely for arbitrary non-Error throws
 *   - Pin implicit 5xx codes, explicit codes, and unchanged 4xx envelopes
 *   - Prove production 5xx responses never expose internal detail
 *
 * ARCHITECTURE ROLE:
 *   Focused contract suite for the shared helper used by extracted routes.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';
import { safeErrorMessage, sendSafeError } from './sendSafeError.ts';

function responseRecorder() {
  const result: { status?: number; body?: unknown } = {};
  const res = {
    status(code: number) {
      result.status = code;
      return this;
    },
    json(body: unknown) {
      result.body = body;
      return this;
    },
  } as unknown as Response;
  return { res, result };
}

describe('safeErrorMessage', () => {
  test('uses the supplied fallback for an arbitrary object without a message', () => {
    assert.equal(
      safeErrorMessage({}, { message: 'Failed to load resource.' }),
      'Failed to load resource.'
    );
  });

  test('preserves a string-valued message on a non-Error object', () => {
    assert.equal(safeErrorMessage({ message: 'sdk detail' }, { status: 400 }), 'sdk detail');
  });

  test('preserves a string throw as client-facing 4xx detail', () => {
    assert.equal(safeErrorMessage('invalid input', { status: 400 }), 'invalid input');
  });

  test('redacts internal 5xx detail in production with the supplied safe message', () => {
    const previous = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      assert.equal(
        safeErrorMessage(new Error('driver and host detail'), { message: 'Safe public message' }),
        'Safe public message'
      );
      assert.equal(
        safeErrorMessage(new Error('driver and host detail')),
        'An internal server error occurred.'
      );
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });
});

describe('sendSafeError', () => {
  test('does not invent an INTERNAL_ERROR code for a 400 response', () => {
    const { res, result } = responseRecorder();
    sendSafeError(res, new Error('invalid coordinates'), { status: 400 });
    assert.equal(result.status, 400);
    assert.deepEqual(result.body, { error: 'invalid coordinates' });
  });

  test('preserves an explicit machine code on a 400 response', () => {
    const { res, result } = responseRecorder();
    sendSafeError(res, new Error('invalid coordinates'), {
      status: 400,
      code: 'SPATIAL_THRESHOLD_FAILURE',
    });
    assert.deepEqual(result.body, {
      error: 'invalid coordinates',
      code: 'SPATIAL_THRESHOLD_FAILURE',
    });
  });

  test('adds INTERNAL_ERROR to an unlabelled 500 response', () => {
    const { res, result } = responseRecorder();
    sendSafeError(res, new Error('provider unavailable'));
    assert.equal(result.status, 500);
    assert.deepEqual(result.body, {
      error: 'provider unavailable',
      code: 'INTERNAL_ERROR',
    });
  });

  test('merges optional extra payload fields into the JSON response body', () => {
    const { res, result } = responseRecorder();
    sendSafeError(res, new Error('upstream timeout'), {
      code: 'CONTEXT_FETCH_FAILED',
      extra: { features: [] },
    });
    assert.equal(result.status, 500);
    assert.deepEqual(result.body, {
      error: 'upstream timeout',
      code: 'CONTEXT_FETCH_FAILED',
      features: [],
    });
  });

  test('preserves fixed message in dev and production when preserveMessage is true', () => {
    const { res, result } = responseRecorder();
    sendSafeError(res, new Error('raw driver error'), {
      code: 'SEED_FAILED',
      message: 'Seeding failed',
      preserveMessage: true,
      extra: { seeded: false, message: 'Seeding failed' },
    });
    assert.equal(result.status, 500);
    assert.deepEqual(result.body, {
      error: 'Seeding failed',
      code: 'SEED_FAILED',
      seeded: false,
      message: 'Seeding failed',
    });
  });

  test('sends plain text when text option is true', () => {
    const result: { status?: number; body?: unknown } = {};
    const res = {
      status(code: number) {
        result.status = code;
        return this;
      },
      send(body: unknown) {
        result.body = body;
        return this;
      },
    } as unknown as Response;
    sendSafeError(res, new Error('tile failure'), {
      message: 'Tile generation failed',
      preserveMessage: true,
      text: true,
    });
    assert.equal(result.status, 500);
    assert.equal(result.body, 'Tile generation failed');
  });
});
