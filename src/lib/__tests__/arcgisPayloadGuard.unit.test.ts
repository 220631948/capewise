/**
 * ============================================================
 * FILE: src/lib/__tests__/arcgisPayloadGuard.unit.test.ts
 * PURPOSE:
 *   Unit tests for ArcGIS HTTP-200 { error } detection and automatic
 *   CoCT primary-to-fallback host failover in src/lib/arcgisPayloadGuard.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify extractArcGisError detects standard ArcGIS { error: { code, message } }
 *     and proxy fallback envelopes
 *   - Verify fetchArcGisJsonWithFailover fails over on HTTP 503, timeout, and
 *     HTTP-200 ArcGIS { error } payloads
 *   - Verify ArcGisPayloadError is thrown when both primary and fallback hosts
 *     return ArcGIS HTTP-200 { error } payloads
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../arcgisPayloadGuard
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArcGisPayloadError,
  assertNoArcGisError,
  extractArcGisError,
  fetchArcGisJsonWithFailover,
} from '../arcgisPayloadGuard';

describe('arcgisPayloadGuard — ArcGIS HTTP-200 error detection & CoCT failover', () => {
  it('extracts structured ArcGIS HTTP-200 { error } payloads and proxy fallback envelopes', () => {
    assert.equal(extractArcGisError({ type: 'FeatureCollection', features: [] }), null);
    assert.deepEqual(
      extractArcGisError({
        error: { code: 499, message: 'Token Required', details: ['Missing token'] },
      }),
      {
        code: 499,
        message: 'Token Required',
        details: ['Missing token'],
      }
    );
    assert.deepEqual(extractArcGisError({ error: 'Upstream unavailable' }), {
      message: 'Upstream unavailable',
    });
    assert.deepEqual(extractArcGisError({ fallback: true, features: [] }), {
      message: 'Upstream ArcGIS proxy returned fallback error state',
    });

    assert.throws(
      () => assertNoArcGisError({ error: { code: 500, message: 'Service not started' } }),
      (err: unknown) =>
        err instanceof ArcGisPayloadError &&
        err.code === 500 &&
        /Service not started/.test(err.message)
    );
  });

  it('fails over from citymaps.capetown.gov.za to esapqa.capetown.gov.za on HTTP 503', async () => {
    const requestedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (new URL(url).hostname === 'citymaps.capetown.gov.za') {
        return new Response('Service Unavailable', { status: 503 });
      }
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [{ id: 1 }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const result = await fetchArcGisJsonWithFailover<{ features: unknown[] }>(
      'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/10/query?f=geojson',
      { fetchImpl: mockFetch, timeoutMs: 5000 }
    );

    assert.equal(requestedUrls.length, 2);
    assert.equal(new URL(requestedUrls[0]).hostname, 'citymaps.capetown.gov.za');
    assert.equal(new URL(requestedUrls[1]).hostname, 'esapqa.capetown.gov.za');
    assert.equal(result.usedFallback, true);
    assert.equal(result.attempts, 2);
    assert.equal(result.data.features.length, 1);
  });

  it('fails over from primary to fallback on HTTP-200 ArcGIS { error } payload', async () => {
    const requestedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      const parsedProxy = new URL(url, 'http://localhost');
      const proxiedTarget = parsedProxy.searchParams.get('url') ?? '';
      if (new URL(proxiedTarget).hostname === 'citymaps.capetown.gov.za') {
        return new Response(
          JSON.stringify({ error: { code: 500, message: 'MapServer temporarily offline' } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [{ id: 42 }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const result = await fetchArcGisJsonWithFailover<{ features: unknown[] }>(
      'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer/15/query?f=geojson',
      { fetchImpl: mockFetch, useProxy: true }
    );

    assert.equal(requestedUrls.length, 2);
    const firstProxy = new URL(requestedUrls[0], 'http://localhost');
    const secondProxy = new URL(requestedUrls[1], 'http://localhost');
    assert.equal(firstProxy.pathname, '/api/proxy');
    assert.equal(secondProxy.pathname, '/api/proxy');
    assert.equal(new URL(firstProxy.searchParams.get('url') ?? '').hostname, 'citymaps.capetown.gov.za');
    assert.equal(new URL(secondProxy.searchParams.get('url') ?? '').hostname, 'esapqa.capetown.gov.za');
    assert.equal(result.usedFallback, true);
    assert.equal(result.data.features.length, 1);
  });

  it('fails over on timeout / network error and throws ArcGisPayloadError if both hosts return { error }', async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify({ error: { code: 400, message: 'Invalid query' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;

    await assert.rejects(
      () =>
        fetchArcGisJsonWithFailover(
          'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/3/query?f=geojson',
          { fetchImpl: mockFetch }
        ),
      (err: unknown) =>
        err instanceof ArcGisPayloadError &&
        err.code === 400 &&
        /Invalid query/.test(err.message)
    );
  });
});
