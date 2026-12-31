/**
 * ============================================================
 * FILE: src/server/http/upstreamResponseGuard.test.ts
 * PURPOSE:
 *   Unit tests for upstreamResponseGuard.ts covering ArcGIS HTTP 200
 *   JSON error envelope detection and HTTP cacheability header parsing.
 *
 * RESPONSIBILITIES:
 *   - Verify detectJsonErrorEnvelope detects truthy error objects/strings
 *     and fallback: true while allowing healthy GeoJSON and falsy error fields
 *   - Verify hasNonCacheableHeaders detects Cache-Control directives
 *     (no-store, no-cache, private, max-age<=0, s-maxage<=0), Pragma: no-cache,
 *     and non-positive or expired Expires values
 *   - Verify RFC 9111 Section 5.3 precedence: positive max-age supersedes Expires
 *   - Verify evaluateUpstreamResponseCacheability surfaces json_error metadata
 *     even when Cache-Control: no-cache is also present
 *
 * ARCHITECTURE ROLE:
 *   Focused unit test suite for src/server/http/upstreamResponseGuard.ts.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectJsonErrorEnvelope,
  evaluateUpstreamResponseCacheability,
  hasNonCacheableHeaders,
} from './upstreamResponseGuard.ts';

describe('detectJsonErrorEnvelope', () => {
  test('detects ArcGIS error object envelopes and extracts code and message', () => {
    const info = detectJsonErrorEnvelope({
      error: { code: 500, message: 'Service temporarily unavailable', details: [] },
    });
    assert.deepEqual(info, {
      isError: true,
      errorCode: '500',
      errorMessage: 'Service temporarily unavailable',
    });

    const stringCodeInfo = detectJsonErrorEnvelope({
      error: { code: 'E_UPSTREAM', message: 'Layer offline' },
    });
    assert.deepEqual(stringCodeInfo, {
      isError: true,
      errorCode: 'E_UPSTREAM',
      errorMessage: 'Layer offline',
    });
  });

  test('detects string error fields and fallback: true payloads', () => {
    assert.deepEqual(detectJsonErrorEnvelope({ error: 'Upstream fault' }), {
      isError: true,
      errorMessage: 'Upstream fault',
    });

    assert.deepEqual(detectJsonErrorEnvelope({ features: [], fallback: true }), {
      isError: true,
      isFallback: true,
    });
  });

  test('allows healthy GeoJSON payloads, arrays, primitives, and falsy error fields', () => {
    const healthyCases: unknown[] = [
      { type: 'FeatureCollection', features: [{ id: 1 }] },
      { error: null, features: [] },
      { error: false, features: [] },
      { error: '', features: [] },
      { error: '   ', features: [] },
      { fallback: false, features: [] },
      [],
      null,
      'ok',
      42,
    ];

    for (const payload of healthyCases) {
      assert.deepEqual(detectJsonErrorEnvelope(payload), { isError: false });
    }
  });
});

describe('hasNonCacheableHeaders', () => {
  const FIXED_NOW = Date.parse('2026-12-31T12:00:00Z');

  test('rejects Cache-Control no-store, no-cache, private, max-age=0, and s-maxage=0', () => {
    const nonCacheableValues = [
      'no-store',
      'no-cache',
      'public, no-cache',
      'NO-CACHE, max-age=60',
      'private',
      'private, max-age=300',
      'max-age=0',
      'public, max-age=0',
      'max-age="0"',
      'max-age=-5',
      's-maxage=0',
    ];

    for (const value of nonCacheableValues) {
      const headers = new Headers({ 'cache-control': value });
      assert.equal(
        hasNonCacheableHeaders(headers, FIXED_NOW),
        true,
        `Expected Cache-Control '${value}' to be non-cacheable`
      );
    }
  });

  test('rejects Pragma: no-cache and non-positive or expired Expires values', () => {
    assert.equal(hasNonCacheableHeaders(new Headers({ pragma: 'no-cache' }), FIXED_NOW), true);
    assert.equal(hasNonCacheableHeaders(new Headers({ pragma: 'NO-CACHE' }), FIXED_NOW), true);
    assert.equal(hasNonCacheableHeaders(new Headers({ expires: '-1' }), FIXED_NOW), true);
    assert.equal(hasNonCacheableHeaders(new Headers({ expires: '0' }), FIXED_NOW), true);
    assert.equal(
      hasNonCacheableHeaders(new Headers({ expires: 'Thu, 01 Jan 1970 00:00:00 GMT' }), FIXED_NOW),
      true
    );
    assert.equal(
      hasNonCacheableHeaders(new Headers({ expires: 'Wed, 21 Oct 2026 07:28:00 GMT' }), FIXED_NOW),
      true
    );
    assert.equal(
      hasNonCacheableHeaders(new Headers({ expires: 'not-a-valid-date' }), FIXED_NOW),
      true
    );
  });

  test('allows omitted headers, positive max-age, and future Expires', () => {
    assert.equal(hasNonCacheableHeaders(undefined, FIXED_NOW), false);
    assert.equal(hasNonCacheableHeaders(new Headers(), FIXED_NOW), false);
    assert.equal(
      hasNonCacheableHeaders(new Headers({ 'cache-control': 'public, max-age=120' }), FIXED_NOW),
      false
    );
    assert.equal(
      hasNonCacheableHeaders(
        new Headers({
          'cache-control': 'public, max-age=120',
          expires: 'Wed, 21 Oct 2026 07:28:00 GMT',
        }),
        FIXED_NOW
      ),
      false
    );
    assert.equal(
      hasNonCacheableHeaders(new Headers({ expires: 'Fri, 01 Jan 2027 00:00:00 GMT' }), FIXED_NOW),
      false
    );
  });
});

describe('evaluateUpstreamResponseCacheability', () => {
  test('prioritizes json_error reason even when Cache-Control: no-cache is also set', () => {
    const result = evaluateUpstreamResponseCacheability(
      { error: { code: 400, message: 'Invalid query' } },
      new Headers({ 'cache-control': 'no-cache', expires: '-1' })
    );
    assert.equal(result.cacheable, false);
    assert.equal(result.reason, 'json_error');
    assert.deepEqual(result.jsonError, {
      isError: true,
      errorCode: '400',
      errorMessage: 'Invalid query',
    });
  });

  test('returns no_cache_header for healthy payloads with no-cache headers', () => {
    const result = evaluateUpstreamResponseCacheability(
      { type: 'FeatureCollection', features: [] },
      new Headers({ 'cache-control': 'no-store' })
    );
    assert.deepEqual(result, {
      cacheable: false,
      reason: 'no_cache_header',
    });
  });

  test('returns cacheable: true for healthy payloads without restrictive headers', () => {
    const result = evaluateUpstreamResponseCacheability(
      { type: 'FeatureCollection', features: [{ id: 1 }] },
      new Headers({ 'cache-control': 'public, max-age=300' })
    );
    assert.deepEqual(result, { cacheable: true });
  });
});
