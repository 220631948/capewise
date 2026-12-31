/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/arcgisLayerFailover.test.ts
 * PURPOSE:
 *   Unit tests for the shared framework-free ArcGIS multi-host failover helper
 *   (arcgisLayerFailover.ts), verifying failure classification, AbortController
 *   timeout cleanup, byte caps, Esri HTTP-200 error detection, and host failover.
 *
 * RESPONSIBILITIES:
 *   - Verify primary success and sequential secondary host failover.
 *   - Verify timeout, HTTP non-2xx, oversized payload, malformed JSON,
 *     non-object JSON, Esri HTTP-200 error, missing features array, and
 *     transport error classification and errorMessage propagation.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite covering src/services/geospatialProviders/arcgisLayerFailover.ts.
 *
 * KEY ELEMENTS:
 *   - queryArcgisLayerWithFailover() test cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../arcgisLayerFailover
 *
 * DATA FLOW:
 *   Input:  Mocked fetchImpl responses and ArcgisLayerFailoverOptions
 *   Output: Assertions over ArcgisLayerFailoverOutcome
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created alongside arcgisLayerFailover.ts extraction.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { queryArcgisLayerWithFailover } from '../arcgisLayerFailover';

const HOSTS = [
  'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_12/FeatureServer',
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_12/FeatureServer',
] as const;

const PARAMS = new URLSearchParams({ where: '1=1', f: 'json' });

describe('queryArcgisLayerWithFailover', () => {
  it('returns features immediately when the primary host succeeds', async () => {
    const urlsCalled: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      urlsCalled.push(String(input));
      return new Response(
        JSON.stringify({ features: [{ attributes: { OBJECTID: 7 } }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const outcome = await queryArcgisLayerWithFailover<{ attributes: { OBJECTID: number } }>({
      layerId: 36,
      params: PARAMS,
      hosts: HOSTS,
      timeoutMs: 1_000,
      maxResponseBytes: 10_000,
      fetchImpl,
    });

    assert.equal(outcome.ok, true);
    assert.deepEqual(outcome.features, [{ attributes: { OBJECTID: 7 } }]);
    assert.equal(outcome.reason, undefined);
    assert.equal(urlsCalled.length, 1);
    assert.ok(urlsCalled[0].startsWith(`${HOSTS[0]}/36/query?`));
  });

  it('fails over to the secondary host when the primary returns HTTP non-2xx', async () => {
    const hostsCalled: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      hostsCalled.push(new URL(url).hostname);
      if (url.includes('citymaps.capetown.gov.za')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return new Response(JSON.stringify({ features: [{ id: 'secondary-hit' }] }), { status: 200 });
    }) as unknown as typeof fetch;

    const outcome = await queryArcgisLayerWithFailover<{ id: string }>({
      layerId: 1,
      params: PARAMS,
      hosts: HOSTS,
      timeoutMs: 1_000,
      maxResponseBytes: 10_000,
      fetchImpl,
    });

    assert.equal(outcome.ok, true);
    assert.deepEqual(outcome.features, [{ id: 'secondary-hit' }]);
    assert.deepEqual(hostsCalled, ['citymaps.capetown.gov.za', 'esapqa.capetown.gov.za']);
  });

  it('classifies HTTP non-2xx across all hosts as upstream_error with hostname message', async () => {
    const fetchImpl = (async () => new Response('Bad Gateway', { status: 502 })) as unknown as typeof fetch;

    const outcome = await queryArcgisLayerWithFailover({
      layerId: 2,
      params: PARAMS,
      hosts: HOSTS,
      timeoutMs: 1_000,
      maxResponseBytes: 10_000,
      fetchImpl,
    });

    assert.equal(outcome.ok, false);
    assert.deepEqual(outcome.features, []);
    assert.equal(outcome.reason, 'upstream_error');
    assert.equal(outcome.errorMessage, 'HTTP 502 from esapqa.capetown.gov.za');
  });

  it('classifies AbortController timeout as timeout and aborts the fetch signal', async () => {
    let sawAbort = false;
    const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          sawAbort = true;
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      })) as unknown as typeof fetch;

    const outcome = await queryArcgisLayerWithFailover({
      layerId: 36,
      params: PARAMS,
      hosts: [HOSTS[0]],
      timeoutMs: 15,
      maxResponseBytes: 10_000,
      fetchImpl,
    });

    assert.equal(sawAbort, true);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.reason, 'timeout');
    assert.match(outcome.errorMessage ?? '', /aborted/i);
  });

  it('classifies oversized payloads exceeding maxResponseBytes as invalid_response', async () => {
    const oversizedBody = JSON.stringify({ features: [], pad: 'x'.repeat(200) });
    const fetchImpl = (async () => new Response(oversizedBody, { status: 200 })) as unknown as typeof fetch;

    const outcome = await queryArcgisLayerWithFailover({
      layerId: 37,
      params: PARAMS,
      hosts: [HOSTS[0]],
      timeoutMs: 1_000,
      maxResponseBytes: 50,
      fetchImpl,
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.reason, 'invalid_response');
    assert.equal(outcome.errorMessage, 'Response exceeded maximum byte limit.');
  });

  it('classifies malformed JSON as invalid_response', async () => {
    const fetchImpl = (async () => new Response('{not-valid-json', { status: 200 })) as unknown as typeof fetch;

    const outcome = await queryArcgisLayerWithFailover({
      layerId: 36,
      params: PARAMS,
      hosts: [HOSTS[0]],
      timeoutMs: 1_000,
      maxResponseBytes: 10_000,
      fetchImpl,
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.reason, 'invalid_response');
    assert.equal(outcome.errorMessage, 'Malformed JSON response from upstream register.');
  });

  it('classifies non-object JSON payloads as invalid_response', async () => {
    const fetchImpl = (async () => new Response('null', { status: 200 })) as unknown as typeof fetch;

    const outcome = await queryArcgisLayerWithFailover({
      layerId: 36,
      params: PARAMS,
      hosts: [HOSTS[0]],
      timeoutMs: 1_000,
      maxResponseBytes: 10_000,
      fetchImpl,
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.reason, 'invalid_response');
    assert.equal(outcome.errorMessage, 'Unexpected response shape from upstream register.');
  });

  it('detects HTTP-200 Esri payload.error as upstream_error and fails over to secondary host', async () => {
    const hostsCalled: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      hostsCalled.push(new URL(url).hostname);
      if (url.includes('citymaps.capetown.gov.za')) {
        return new Response(
          JSON.stringify({ error: { code: 500, message: 'Server busy' } }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ error: { code: 499 } }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const outcome = await queryArcgisLayerWithFailover({
      layerId: 1,
      params: PARAMS,
      hosts: HOSTS,
      timeoutMs: 1_000,
      maxResponseBytes: 10_000,
      fetchImpl,
    });

    assert.deepEqual(hostsCalled, ['citymaps.capetown.gov.za', 'esapqa.capetown.gov.za']);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.reason, 'upstream_error');
    assert.equal(outcome.errorMessage, 'Esri error 499');
  });

  it('classifies missing or non-array features field as invalid_response', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ features: { not: 'an-array' } }), { status: 200 })) as unknown as typeof fetch;

    const outcome = await queryArcgisLayerWithFailover({
      layerId: 2,
      params: PARAMS,
      hosts: [HOSTS[0]],
      timeoutMs: 1_000,
      maxResponseBytes: 10_000,
      fetchImpl,
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.reason, 'invalid_response');
    assert.equal(outcome.errorMessage, 'Missing features array in upstream response.');
  });

  it('classifies non-abort transport failures as upstream_error', async () => {
    const fetchImpl = (async () => {
      throw new Error('ECONNRESET');
    }) as unknown as typeof fetch;

    const outcome = await queryArcgisLayerWithFailover({
      layerId: 36,
      params: PARAMS,
      hosts: [HOSTS[0]],
      timeoutMs: 1_000,
      maxResponseBytes: 10_000,
      fetchImpl,
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.exceededTransferLimit, false);
    assert.equal(outcome.reason, 'upstream_error');
    assert.equal(outcome.errorMessage, 'ECONNRESET');
  });

  it('reports exceededTransferLimit from top-level Esri JSON and nested GeoJSON properties', async () => {
    const esriFetch = (async () =>
      new Response(
        JSON.stringify({ features: [{ id: 1 }], exceededTransferLimit: true }),
        { status: 200 },
      )) as unknown as typeof fetch;

    const esriOutcome = await queryArcgisLayerWithFailover({
      layerId: 1,
      params: PARAMS,
      hosts: [HOSTS[0]],
      timeoutMs: 1_000,
      maxResponseBytes: 10_000,
      fetchImpl: esriFetch,
    });
    assert.equal(esriOutcome.ok, true);
    assert.equal(esriOutcome.exceededTransferLimit, true);

    const geojsonFetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [{ id: 2 }],
          properties: { exceededTransferLimit: true },
        }),
        { status: 200 },
      )) as unknown as typeof fetch;

    const geojsonOutcome = await queryArcgisLayerWithFailover({
      layerId: 2,
      params: PARAMS,
      hosts: [HOSTS[0]],
      timeoutMs: 1_000,
      maxResponseBytes: 10_000,
      fetchImpl: geojsonFetch,
    });
    assert.equal(geojsonOutcome.ok, true);
    assert.equal(geojsonOutcome.exceededTransferLimit, true);

    const normalFetch = (async () =>
      new Response(JSON.stringify({ features: [{ id: 3 }] }), { status: 200 })) as unknown as typeof fetch;

    const normalOutcome = await queryArcgisLayerWithFailover({
      layerId: 2,
      params: PARAMS,
      hosts: [HOSTS[0]],
      timeoutMs: 1_000,
      maxResponseBytes: 10_000,
      fetchImpl: normalFetch,
    });
    assert.equal(normalOutcome.ok, true);
    assert.equal(normalOutcome.exceededTransferLimit, false);
  });
});
