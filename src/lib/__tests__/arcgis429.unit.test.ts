/**
 * ============================================================
 * FILE: src/lib/__tests__/arcgis429.unit.test.ts
 * PURPOSE:
 *   Regression test for 429 handling in fetchArcGISLayerAsGeoJSON.
 *
 * RESPONSIBILITIES:
 *   - Prove a 429 on the first objectId chunk stops ALL remaining chunks.
 *     (The old `break` exited only the inner retry while; the outer for loop
 *     kept POSTing the next chunk into the exhausted limiter window.)
 *
 * ARCHITECTURE ROLE:
 *   Unit guard for the /api/proxy 429-storm fix.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchArcGISLayerAsGeoJSON } from '../arcgis';

describe('fetchArcGISLayerAsGeoJSON 429 handling', () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = (globalThis as unknown as { window?: unknown }).window;

  beforeEach(() => {
    (globalThis as unknown as { window: unknown }).window = {
      location: { origin: 'http://localhost:3000' },
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    (globalThis as unknown as { window: unknown }).window = originalWindow;
  });

  it('stops all remaining chunks after the first 429', async () => {
    const bodies: string[] = [];
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      bodies.push(body);
      if (body.includes('returnIdsOnly')) {
        return new Response(
          JSON.stringify({ objectIds: Array.from({ length: 2000 }, (_, i) => i + 1) }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ code: 'RATE_LIMITED' }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const result = await fetchArcGISLayerAsGeoJSON(
      'https://example.com/arcgis/rest/services/Test/FeatureServer/0',
      '*',
      undefined,
      null,
    );

    const chunkCalls = bodies.filter((b) => b.includes('objectIds'));
    assert.equal(chunkCalls.length, 1, 'only the first chunk should be attempted after a 429');
    assert.equal((result as { features: unknown[] }).features.length, 0);
  });

  it('surfaces 499 Token Required from normalized HTTP 502 response without retrying', async () => {
    let queryAttempts = 0;
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      if (body.includes('returnIdsOnly')) {
        return new Response(
          JSON.stringify({ objectIds: [1, 2, 3] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      queryAttempts += 1;
      return new Response(
        JSON.stringify({ error: { code: 499, message: 'Token Required' } }),
        {
          status: 502,
          headers: {
            'content-type': 'application/json',
            'x-capewise-cache': 'BYPASS',
            'x-capewise-upstream-error-code': '499',
          },
        },
      );
    }) as typeof fetch;

    await assert.rejects(
      () =>
        fetchArcGISLayerAsGeoJSON(
          'https://example.com/arcgis/rest/services/Test/FeatureServer/0',
          '*',
          undefined,
          null,
        ),
      /CoCT EGISViewer unavailable \(499\): Token Required/,
    );
    assert.equal(queryAttempts, 1, '499 Token Required must not be retried');
  });

  it('surfaces 500 Service not started from normalized HTTP 502 response in offset pagination without retrying', async () => {
    let queryAttempts = 0;
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      if (body.includes('returnIdsOnly') || body.includes('returnCountOnly')) {
        return new Response(
          JSON.stringify({ error: { code: 500, message: 'Service not started' } }),
          { status: 502, headers: { 'content-type': 'application/json' } },
        );
      }
      queryAttempts += 1;
      return new Response(
        JSON.stringify({ error: { code: 500, message: 'Service not started' } }),
        {
          status: 502,
          headers: {
            'content-type': 'application/json',
            'x-capewise-cache': 'BYPASS',
            'x-capewise-upstream-error-code': '500',
          },
        },
      );
    }) as typeof fetch;

    await assert.rejects(
      () =>
        fetchArcGISLayerAsGeoJSON(
          'https://example.com/arcgis/rest/services/Test/FeatureServer/0',
          '*',
          undefined,
          null,
        ),
      /CoCT EGISViewer unavailable \(500\): Service not started/,
    );
    assert.equal(queryAttempts, 1, '500 Service not started must not be retried');
  });

  it('does not retry permanent HTTP 400 ArcGIS errors in a loop', async () => {
    let queryAttempts = 0;
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      if (body.includes('returnIdsOnly')) {
        return new Response(
          JSON.stringify({ objectIds: [10, 20] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      queryAttempts += 1;
      return new Response(
        JSON.stringify({ error: { code: 400, message: 'Unable to complete operation.' } }),
        {
          status: 400,
          headers: {
            'content-type': 'application/json',
            'x-capewise-cache': 'BYPASS',
            'x-capewise-upstream-error-code': '400',
          },
        },
      );
    }) as typeof fetch;

    await assert.rejects(
      () =>
        fetchArcGISLayerAsGeoJSON(
          'https://example.com/arcgis/rest/services/Test/FeatureServer/0',
          '*',
          undefined,
          null,
        ),
      /ArcGIS Error: Unable to complete operation\./,
    );
    assert.equal(queryAttempts, 1, 'HTTP 400 ArcGIS error must not be retried');
  });
});
