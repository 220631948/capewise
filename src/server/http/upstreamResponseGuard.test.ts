/**
 * ============================================================
 * FILE: src/server/http/upstreamResponseGuard.test.ts
 * PURPOSE:
 *   Unit tests for the shared upstream response cacheability guard used by
 *   `/api/proxy` and `/api/cct-cadastre`.
 *
 * RESPONSIBILITIES:
 *   - Verify JSON error envelope detection (`error` object, string, `fallback: true`)
 *   - Verify falsy `error` values, arrays, and healthy GeoJSON are not flagged
 *   - Verify `Cache-Control`, `Pragma`, and `Expires` header rules including
 *     RFC 9111 Section 5.3 `max-age` precedence over `Expires`
 *   - Verify combined evaluation never short-circuits JSON error detection
 *
 * ARCHITECTURE ROLE:
 *   Focused unit test suite for src/server/http/upstreamResponseGuard.ts.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateCacheHeaderBypassReasons,
  evaluateUpstreamResponseCacheability,
  inspectJsonErrorPayload,
} from './upstreamResponseGuard.ts';

describe('inspectJsonErrorPayload', () => {
  test('detects ArcGIS error objects with numeric or string codes', () => {
    const numeric = inspectJsonErrorPayload({
      error: { code: 500, message: 'Service temporarily unavailable' },
    });
    assert.equal(numeric.isError, true);
    assert.equal(numeric.reason, 'json_error_field');
    assert.equal(numeric.errorCode, '500');
    assert.equal(numeric.errorMessage, 'Service temporarily unavailable');

    const stringCode = inspectJsonErrorPayload({
      error: { code: 'E_ARCGIS_TIMEOUT', message: 'Query timed out' },
    });
    assert.equal(stringCode.isError, true);
    assert.equal(stringCode.errorCode, 'E_ARCGIS_TIMEOUT');
    assert.equal(stringCode.errorMessage, 'Query timed out');
  });

  test('detects string error fields and fallback: true envelopes', () => {
    const stringErr = inspectJsonErrorPayload({ error: 'Layer offline' });
    assert.equal(stringErr.isError, true);
    assert.equal(stringErr.reason, 'json_error_field');
    assert.equal(stringErr.errorMessage, 'Layer offline');

    const fallbackErr = inspectJsonErrorPayload({ features: [], fallback: true });
    assert.equal(fallbackErr.isError, true);
    assert.equal(fallbackErr.reason, 'json_fallback_flag');
  });

  test('allows healthy GeoJSON, falsy error fields, arrays, and primitives', () => {
    const healthyCases: unknown[] = [
      { type: 'FeatureCollection', features: [{ id: 1 }] },
      { features: [], fallback: false },
      { error: null, features: [] },
      { error: '', features: [] },
      { error: false, features: [] },
      [{ error: { code: 500 } }],
      null,
      'ok',
      42,
    ];

    for (const payload of healthyCases) {
      assert.equal(inspectJsonErrorPayload(payload).isError, false);
    }
  });
});

describe('evaluateCacheHeaderBypassReasons', () => {
  const FIXED_NOW = Date.parse('2026-12-31T12:00:00Z');

  test('flags Cache-Control no-store, no-cache, private, and non-positive max-age', () => {
    assert.deepEqual(
      evaluateCacheHeaderBypassReasons({ cacheControl: 'no-store' }, FIXED_NOW),
      ['cache_control_no_store']
    );
    assert.deepEqual(
      evaluateCacheHeaderBypassReasons({ cacheControl: 'public, no-cache="Set-Cookie"' }, FIXED_NOW),
      ['cache_control_no_cache']
    );
    assert.deepEqual(
      evaluateCacheHeaderBypassReasons({ cacheControl: 'PRIVATE, max-age=60' }, FIXED_NOW),
      ['cache_control_private']
    );
    assert.deepEqual(
      evaluateCacheHeaderBypassReasons({ cacheControl: 'max-age=0' }, FIXED_NOW),
      ['cache_control_max_age_zero']
    );
    assert.deepEqual(
      evaluateCacheHeaderBypassReasons({ cacheControl: 's-maxage=-5' }, FIXED_NOW),
      ['cache_control_max_age_zero']
    );
  });

  test('flags Pragma: no-cache and non-positive or expired Expires headers', () => {
    assert.deepEqual(
      evaluateCacheHeaderBypassReasons({ pragma: 'no-cache' }, FIXED_NOW),
      ['pragma_no_cache']
    );
    assert.deepEqual(
      evaluateCacheHeaderBypassReasons({ expires: '-1' }, FIXED_NOW),
      ['expires_non_positive_or_past']
    );
    assert.deepEqual(
      evaluateCacheHeaderBypassReasons({ expires: '0' }, FIXED_NOW),
      ['expires_non_positive_or_past']
    );
    assert.deepEqual(
      evaluateCacheHeaderBypassReasons({ expires: 'Wed, 30 Dec 2026 12:00:00 GMT' }, FIXED_NOW),
      ['expires_non_positive_or_past']
    );
  });

  test('allows omitted headers, positive max-age, future Expires, and RFC 9111 max-age precedence', () => {
    assert.deepEqual(evaluateCacheHeaderBypassReasons({}, FIXED_NOW), []);
    assert.deepEqual(
      evaluateCacheHeaderBypassReasons({ cacheControl: 'public, max-age=120' }, FIXED_NOW),
      []
    );
    assert.deepEqual(
      evaluateCacheHeaderBypassReasons({ expires: 'Fri, 01 Jan 2027 00:00:00 GMT' }, FIXED_NOW),
      []
    );
    // RFC 9111 Section 5.3: positive max-age overrides Expires.
    assert.deepEqual(
      evaluateCacheHeaderBypassReasons(
        {
          cacheControl: 'public, max-age=120',
          expires: 'Wed, 21 Oct 2026 07:28:00 GMT',
        },
        FIXED_NOW
      ),
      []
    );
  });
});

describe('evaluateUpstreamResponseCacheability', () => {
  test('reports both json_error_payload and header reasons without short-circuiting', () => {
    const headers = new Headers({
      'cache-control': 'no-cache',
      pragma: 'no-cache',
      expires: '-1',
    });
    const result = evaluateUpstreamResponseCacheability(
      { error: { code: 400, message: 'Unable to complete operation.' } },
      headers
    );
    assert.equal(result.cacheable, false);
    assert.equal(result.isJsonError, true);
    assert.equal(result.errorCode, '400');
    assert.equal(result.errorMessage, 'Unable to complete operation.');
    assert.ok(result.reasons.includes('json_error_payload'));
    assert.ok(result.reasons.includes('cache_control_no_cache'));
    assert.ok(result.reasons.includes('pragma_no_cache'));
    assert.ok(result.reasons.includes('expires_non_positive_or_past'));
  });
});
