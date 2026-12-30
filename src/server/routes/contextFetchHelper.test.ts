/**
 * ============================================================
 * FILE: src/server/routes/contextFetchHelper.test.ts
 * PURPOSE:
 *   Unit tests for src/server/routes/contextFetchHelper.ts verifying bounded
 *   AbortSignal.timeout wrapping, timeout vs upstream_error classification,
 *   healthy public caching, and HTTP 503 no-store unavailable provenance.
 *
 * RESPONSIBILITIES:
 *   - Verify fetchWithTimeout attaches AbortSignal with default/custom timeoutMs
 *   - Verify classifyFetchError maps TimeoutError and AbortError to 'timeout'
 *   - Verify sendCachedJson emits HTTP 200 with public max-age caching
 *   - Verify sendContextUnavailable emits HTTP 503 with Cache-Control: no-store
 *     and structured provenance without Tier-1 badges
 *
 * ARCHITECTURE ROLE:
 *   Offline unit test suite for the shared OSINT context fetch helper.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Response as ExpressResponse } from 'express';
import {
  DEFAULT_CONTEXT_FETCH_TIMEOUT_MS,
  classifyFetchError,
  fetchWithTimeout,
  sendCachedJson,
  sendContextUnavailable,
} from './contextFetchHelper.ts';

function createMockResponse() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let body: unknown;

  const res = {
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as ExpressResponse;

  return {
    res,
    getStatus: () => statusCode,
    getHeader: (name: string) => headers.get(name.toLowerCase()),
    getBody: () => body as Record<string, unknown>,
  };
}

test('DEFAULT_CONTEXT_FETCH_TIMEOUT_MS defaults to 10,000 ms', () => {
  assert.equal(DEFAULT_CONTEXT_FETCH_TIMEOUT_MS, 10_000);
});

test('classifyFetchError maps TimeoutError and AbortError to timeout and other errors to upstream_error', () => {
  const timeoutErr = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  const abortErr = new DOMException('The operation was aborted', 'AbortError');
  const namedTimeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
  const networkErr = new Error('connect ECONNREFUSED');

  assert.equal(classifyFetchError(timeoutErr), 'timeout');
  assert.equal(classifyFetchError(abortErr), 'timeout');
  assert.equal(classifyFetchError(namedTimeout), 'timeout');
  assert.equal(classifyFetchError(networkErr), 'upstream_error');
  assert.equal(classifyFetchError('plain string error'), 'upstream_error');
  assert.equal(classifyFetchError(null), 'upstream_error');
});

test('fetchWithTimeout attaches an AbortSignal and forwards request options', async () => {
  let seenUrl = '';
  let seenInit: RequestInit | undefined;

  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    seenUrl = String(url);
    seenInit = init;
    return new globalThis.Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as unknown as typeof fetch;

  const res = await fetchWithTimeout('https://example.test/data', {
    headers: { 'X-Test': 'yes' },
    timeoutMs: 2_500,
    fetchImpl: fakeFetch,
  });

  assert.equal(res.status, 200);
  assert.equal(seenUrl, 'https://example.test/data');
  assert.ok(seenInit?.signal instanceof AbortSignal, 'must attach an AbortSignal');
  assert.equal(seenInit?.signal.aborted, false);
  assert.deepEqual(seenInit?.headers, { 'X-Test': 'yes' });
});

test('fetchWithTimeout combines caller AbortSignal with the timeout signal', async () => {
  const controller = new AbortController();
  let capturedSignal: AbortSignal | null | undefined;

  const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    capturedSignal = init?.signal;
    return new globalThis.Response('{}', { status: 200 });
  }) as unknown as typeof fetch;

  controller.abort(new Error('caller cancelled'));
  await fetchWithTimeout('https://example.test/aborted', {
    signal: controller.signal,
    timeoutMs: 5_000,
    fetchImpl: fakeFetch,
  });

  assert.ok(capturedSignal instanceof AbortSignal);
  assert.equal(capturedSignal.aborted, true, 'aborted caller signal must propagate');
});

test('sendCachedJson sets HTTP 200, JSON content-type, and public max-age cache header', () => {
  const mock = createMockResponse();
  sendCachedJson(mock.res, { temperature: 22.5 }, 300);

  assert.equal(mock.getStatus(), 200);
  assert.equal(mock.getHeader('content-type'), 'application/json');
  assert.equal(mock.getHeader('cache-control'), 'public, max-age=300');
  assert.deepEqual(mock.getBody(), { temperature: 22.5 });
});

test('sendContextUnavailable sets HTTP 503, Cache-Control: no-store, and structured provenance', () => {
  const mock = createMockResponse();
  sendContextUnavailable(mock.res, {
    source: 'NASA EOSDIS FIRMS',
    reason: 'timeout',
    error: new Error('upstream timed out'),
    fallbackMessage: 'NASA FIRMS upstream unavailable',
    upstreamStatus: 504,
    warnings: ['FIRMS: timeout'],
    extra: { type: 'FeatureCollection', features: [] },
  });

  assert.equal(mock.getStatus(), 503);
  assert.equal(mock.getHeader('content-type'), 'application/json');
  assert.equal(mock.getHeader('cache-control'), 'no-store');

  const body = mock.getBody();
  assert.equal(body.status, 'unavailable');
  assert.equal(body.reason, 'timeout');
  assert.equal(body.source, 'NASA EOSDIS FIRMS');
  assert.equal(body.upstreamStatus, 504);
  assert.equal(body.type, 'FeatureCollection');
  assert.deepEqual(body.features, []);
  assert.deepEqual(body.warnings, ['FIRMS: timeout']);
  assert.equal(body.evidenceBadge, undefined, 'unavailable responses must never emit Tier-1 badges');
  assert.equal(typeof body.error, 'string');
  assert.equal(body.message, body.error);
  assert.ok(!Number.isNaN(Date.parse(String(body.retrievedAt))));

  const provenance = body.provenance as Record<string, unknown>;
  assert.equal(provenance.source, 'NASA EOSDIS FIRMS');
  assert.equal(provenance.status, 'unavailable');
  assert.equal(provenance.reason, 'timeout');
  assert.equal(provenance.upstreamStatus, 504);
  assert.equal(provenance.retrievedAt, body.retrievedAt);
});

test('sendContextUnavailable redacts raw error details in production mode', () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const mock = createMockResponse();
    sendContextUnavailable(mock.res, {
      source: 'Open-Meteo Weather',
      reason: 'upstream_error',
      error: new Error('ECONNREFUSED 10.0.0.42:443 internal stack'),
      fallbackMessage: 'Open-Meteo weather upstream unavailable',
    });

    assert.equal(mock.getStatus(), 503);
    assert.equal(mock.getHeader('cache-control'), 'no-store');
    assert.equal(mock.getBody().error, 'Open-Meteo weather upstream unavailable');
    assert.equal(mock.getBody().message, 'Open-Meteo weather upstream unavailable');
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});
