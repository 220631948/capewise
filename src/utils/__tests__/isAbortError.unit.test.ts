/**
 * ============================================================
 * FILE: src/utils/__tests__/isAbortError.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared isAbortError helper exported from
 *   src/utils/apiConfig.ts and re-exported by useOmniSearchController.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify DOMException, Error, and plain abort objects return true
 *   - Verify non-abort errors, null, undefined, and primitives return false
 *
 * ARCHITECTURE ROLE:
 *   Unit test run via tsx --test.
 *
 * KEY ELEMENTS:
 *   - isAbortError
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../apiConfig.ts
 *
 * DATA FLOW:
 *   Input: candidate caught error values
 *   Output: TAP assertions on boolean abort classification
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added unit tests for shared isAbortError helper.
 *
 * AI AGENT NOTES:
 *   - Keep tests dependency-free so they run identically in Node and JSDOM.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAbortError } from '../apiConfig.ts';

test('isAbortError returns true for DOMException with name AbortError', () => {
  const err = new DOMException('The operation was aborted.', 'AbortError');
  assert.equal(isAbortError(err), true);
});

test('isAbortError returns true for Error instances with name AbortError', () => {
  const err = new Error('Request aborted');
  err.name = 'AbortError';
  assert.equal(isAbortError(err), true);
});

test('isAbortError returns true for plain objects with name AbortError', () => {
  assert.equal(isAbortError({ name: 'AbortError' }), true);
  assert.equal(isAbortError({ name: 'AbortError', message: 'aborted' }), true);
  const nullProto = Object.assign(Object.create(null), { name: 'AbortError' });
  assert.equal(isAbortError(nullProto), true);
});

test('isAbortError returns false for non-abort errors', () => {
  assert.equal(isAbortError(new DOMException('Invalid state', 'InvalidStateError')), false);
  assert.equal(isAbortError(new Error('Network failure')), false);
  assert.equal(isAbortError(new TypeError('Failed to fetch')), false);
  assert.equal(isAbortError({ name: 'TimeoutError' }), false);
  assert.equal(isAbortError({ name: 'aborterror' }), false);
  assert.equal(isAbortError({}), false);
});

test('isAbortError returns false for null, undefined, and primitives', () => {
  assert.equal(isAbortError(null), false);
  assert.equal(isAbortError(undefined), false);
  assert.equal(isAbortError('AbortError'), false);
  assert.equal(isAbortError(''), false);
  assert.equal(isAbortError(0), false);
  assert.equal(isAbortError(42), false);
  assert.equal(isAbortError(false), false);
  assert.equal(isAbortError(true), false);
  assert.equal(isAbortError(Symbol('AbortError')), false);
});
