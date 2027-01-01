/**
 * ============================================================
 * FILE: src/services/__tests__/parcelClientAdapter.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared parcelClientAdapter module covering ErfRecord
 *   identity extraction options, bounded JSON fetch timeout vs external abort
 *   cleanup, defensive non-JSON responses, guest preview fallback, and
 *   configurable HTTP status mapping.
 *
 * RESPONSIBILITIES:
 *   - Verify sg26, center, trimmed string, positive number, and positive int
 *     extraction helpers and their per-client option flags.
 *   - Verify fetchBoundedJson distinguishes timeout aborts from external
 *     AbortSignal aborts, cleans up listeners, and handles non-JSON bodies.
 *   - Verify fetchGuestPreviewSummary returns preview on valid 200 summaries
 *     and falls back to unauthorized otherwise.
 *   - Verify mapParcelHttpOutcome and mapStandardFetchFailure across 200/2xx,
 *     502/504 unavailable, 401/403, custom guards, and fallback errors.
 *
 * ARCHITECTURE ROLE:
 *   Focused node:test suite with zero network or Firebase side effects.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created alongside src/services/parcelClientAdapter.ts.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ErfRecord } from '@/types/spatial';
import {
  extractParcelCenter,
  extractParcelSg26,
  extractPositiveInt,
  extractPositiveNumber,
  extractTrimmedString,
  fetchBoundedJson,
  fetchGuestPreviewSummary,
  isEvidenceTierUnavailable,
  mapParcelHttpOutcome,
  mapStandardFetchFailure,
} from '../parcelClientAdapter';

describe('parcelClientAdapter identity helpers', () => {
  test('extractTrimmedString, extractPositiveNumber, and extractPositiveInt handle edge cases', () => {
    assert.equal(extractTrimmedString('  abc  '), 'abc');
    assert.equal(extractTrimmedString('   '), null);
    assert.equal(extractTrimmedString(42), null);

    assert.equal(extractPositiveNumber(120.5), 120.5);
    assert.equal(extractPositiveNumber(' 450.25 '), 450.25);
    assert.equal(extractPositiveNumber(0), null);
    assert.equal(extractPositiveNumber(-10), null);
    assert.equal(extractPositiveNumber('not-a-number'), null);

    assert.equal(extractPositiveInt(9243), 9243);
    assert.equal(extractPositiveInt(' 42 '), 42);
    assert.equal(extractPositiveInt(12.5), null);
    assert.equal(extractPositiveInt(0), null);
    assert.equal(extractPositiveInt(''), null);
    assert.equal(extractPositiveInt(null), null);
  });

  test('extractParcelSg26 supports feature.id exclusion, short keys, propertyId, uppercase, and validation', () => {
    const basicFeature = {
      id: 'fallback-id',
      properties: { SG26_CODE: '  c01600070000102900000  ' },
    } as unknown as ErfRecord;
    assert.equal(extractParcelSg26(basicFeature), 'c01600070000102900000');

    const idOnlyFeature = {
      id: 'parcel-99',
      properties: {},
    } as unknown as ErfRecord;
    assert.equal(extractParcelSg26(idOnlyFeature), 'parcel-99');
    assert.equal(extractParcelSg26(idOnlyFeature, { includeFeatureId: false }), null);

    const validatedFeature = {
      id: 'short-invalid',
      propertyId: 'c01600070000102900000',
      properties: { sg26: 'bad' },
    } as unknown as ErfRecord;
    assert.equal(
      extractParcelSg26(validatedFeature, {
        includeShortKeys: true,
        includePropertyId: true,
        uppercase: true,
        validate: (v) => v.length >= 18,
      }),
      'C01600070000102900000',
    );
  });

  test('extractParcelCenter rejects Null Island and only uses lngLat array when enabled', () => {
    const nullIsland = { center: [0, 0] } as unknown as ErfRecord;
    assert.equal(extractParcelCenter(nullIsland), null);

    const withCentroid = {
      centroidLng: 18.4241,
      centroidLat: -33.9249,
    } as unknown as ErfRecord;
    assert.deepEqual(extractParcelCenter(withCentroid), [18.4241, -33.9249]);

    const withLngLatArray = {
      lngLat: [18.5, -33.9],
    } as unknown as ErfRecord;
    assert.equal(extractParcelCenter(withLngLatArray), null);
    assert.deepEqual(
      extractParcelCenter(withLngLatArray, { includeLngLatArray: true }),
      [18.5, -33.9],
    );
  });
});

describe('parcelClientAdapter fetchBoundedJson', () => {
  test('parses valid JSON and returns null body defensively on non-JSON responses', async () => {
    const okRes = await fetchBoundedJson<{ data?: number }>({
      url: '/api/test',
      timeoutMs: 1000,
      fetchImpl: (async () => ({
        status: 200,
        json: async () => ({ data: 42 }),
      })) as unknown as typeof fetch,
    });
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.status, 200);
      assert.deepEqual(okRes.body, { data: 42 });
    }

    const badJsonRes = await fetchBoundedJson({
      url: '/api/test',
      timeoutMs: 1000,
      fetchImpl: (async () => ({
        status: 502,
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON');
        },
      })) as unknown as typeof fetch,
    });
    assert.equal(badJsonRes.ok, true);
    if (badJsonRes.ok) {
      assert.equal(badJsonRes.status, 502);
      assert.equal(badJsonRes.body, null);
    }
  });

  test('distinguishes internal timeout from external AbortSignal and cleans up listeners', async () => {
    const timedOut = await fetchBoundedJson({
      url: '/api/slow',
      timeoutMs: 10,
      fetchImpl: ((_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Timed out', 'AbortError'));
          });
        })) as unknown as typeof fetch,
    });
    assert.equal(timedOut.ok, false);
    if (!timedOut.ok) {
      assert.equal(timedOut.timedOut, true);
      assert.deepEqual(mapStandardFetchFailure(timedOut, 'Request timed out.'), {
        kind: 'error',
        status: 504,
        message: 'Request timed out.',
      });
    }

    // External abort cleans up listener and maps to offline rather than 504 timeout
    let removeCount = 0;
    const externalController = new AbortController();
    const originalRemove = externalController.signal.removeEventListener.bind(
      externalController.signal,
    );
    externalController.signal.removeEventListener = ((...args: Parameters<typeof originalRemove>) => {
      removeCount += 1;
      return originalRemove(...args);
    }) as typeof externalController.signal.removeEventListener;

    const externalAbortPromise = fetchBoundedJson({
      url: '/api/abortable',
      timeoutMs: 5000,
      signal: externalController.signal,
      fetchImpl: ((_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        })) as unknown as typeof fetch,
    });

    externalController.abort();
    const abortedRes = await externalAbortPromise;
    assert.equal(abortedRes.ok, false);
    if (!abortedRes.ok) {
      assert.equal(abortedRes.timedOut, false);
      assert.equal(abortedRes.aborted, true);
      assert.deepEqual(mapStandardFetchFailure(abortedRes, 'Request timed out.'), {
        kind: 'offline',
      });
    }
    assert.equal(removeCount, 1);
  });

  test('immediately aborts when external signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    let sawAborted = false;

    const res = await fetchBoundedJson({
      url: '/api/pre-aborted',
      timeoutMs: 5000,
      signal: controller.signal,
      fetchImpl: (async (_url: unknown, init?: RequestInit) => {
        sawAborted = Boolean(init?.signal?.aborted);
        throw new DOMException('Aborted', 'AbortError');
      }) as unknown as typeof fetch,
    });

    assert.equal(sawAborted, true);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.timedOut, false);
    }
  });
});

describe('parcelClientAdapter fetchGuestPreviewSummary and mapParcelHttpOutcome', () => {
  test('fetchGuestPreviewSummary returns preview on 200 valid summary and falls back to unauthorized otherwise', async () => {
    const preview = await fetchGuestPreviewSummary<{ evidenceTier: string; count: number }>({
      url: '/api/summary',
      timeoutMs: 1000,
      fetchImpl: (async () => ({
        status: 200,
        json: async () => ({ data: { evidenceTier: 'TIER_1_OFFICIAL_REGISTER', count: 3 } }),
      })) as unknown as typeof fetch,
    });
    assert.deepEqual(preview, {
      kind: 'preview',
      summary: { evidenceTier: 'TIER_1_OFFICIAL_REGISTER', count: 3 },
    });

    const unavailable = await fetchGuestPreviewSummary<{ evidenceTier: string }>({
      url: '/api/summary',
      timeoutMs: 1000,
      fetchImpl: (async () => ({
        status: 200,
        json: async () => ({ data: { evidenceTier: 'UPSTREAM_UNAVAILABLE' } }),
      })) as unknown as typeof fetch,
    });
    assert.deepEqual(unavailable, { kind: 'unauthorized' });

    const rateLimited = await fetchGuestPreviewSummary<{ evidenceTier: string }>({
      url: '/api/summary',
      timeoutMs: 1000,
      fetchImpl: (async () => ({
        status: 429,
        json: async () => ({}),
      })) as unknown as typeof fetch,
    });
    assert.deepEqual(rateLimited, { kind: 'unauthorized' });

    const networkErr = await fetchGuestPreviewSummary<{ evidenceTier: string }>({
      url: '/api/summary',
      timeoutMs: 1000,
      fetchImpl: (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
    });
    assert.deepEqual(networkErr, { kind: 'unauthorized' });
  });

  test('mapParcelHttpOutcome maps 200/2xx, 502/504 unavailable, 401/403, and fallback errors', () => {
    type TestOutcome =
      | { kind: 'ok'; result: string }
      | { kind: 'unavailable'; result: string }
      | { kind: 'unauthorized' }
      | { kind: 'forbidden' }
      | { kind: 'error'; status: number | null; message: string };

    const map = (status: number, body: { data?: { evidenceTier?: string; value?: string }; message?: string } | null) =>
      mapParcelHttpOutcome<TestOutcome, { data?: { evidenceTier?: string; value?: string }; message?: string }>(
        status,
        body,
        {
          onOk: (b) => (b?.data?.value ? { kind: 'ok', result: b.data.value } : null),
          mapUnavailable: (s, b) =>
            isEvidenceTierUnavailable(s, b)
              ? { kind: 'unavailable', result: 'upstream' }
              : null,
          formatErrorMessage: (s, b) => b?.message ?? `Failed (HTTP ${s}).`,
        },
      );

    assert.deepEqual(map(200, { data: { value: 'hello' } }), { kind: 'ok', result: 'hello' });
    assert.deepEqual(map(502, { data: { evidenceTier: 'UPSTREAM_UNAVAILABLE' } }), {
      kind: 'unavailable',
      result: 'upstream',
    });
    assert.deepEqual(map(401, null), { kind: 'unauthorized' });
    assert.deepEqual(map(403, null), { kind: 'forbidden' });
    assert.deepEqual(map(500, { message: 'Server error' }), {
      kind: 'error',
      status: 500,
      message: 'Server error',
    });
    assert.deepEqual(map(500, null), {
      kind: 'error',
      status: 500,
      message: 'Failed (HTTP 500).',
    });
  });
});
