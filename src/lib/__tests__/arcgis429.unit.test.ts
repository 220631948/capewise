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
    assert.equal(
      (result as { fallback?: boolean }).fallback,
      true,
      '429 with 0 loaded features must flag fallback: true so callers trigger mirror failover',
    );
  });

  it('stops offset pagination on HTTP 429 without retrying and returns fallback: true', async () => {
    const bodies: string[] = [];
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      bodies.push(body);
      if (body.includes('returnIdsOnly')) {
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (body.includes('returnCountOnly')) {
        return new Response(JSON.stringify({ count: 100 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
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

    const pageCalls = bodies.filter((b) => b.includes('resultOffset'));
    assert.equal(pageCalls.length, 1, 'offset pagination must not retry after HTTP 429');
    assert.equal((result as { features: unknown[] }).features.length, 0);
    assert.equal((result as { fallback?: boolean }).fallback, true);
  });

  it('fails over immediately when returnIdsOnly countReq returns HTTP 429', async () => {
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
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

    assert.equal(fetchCount, 1, '429 on countReq must stop immediately without falling through to offset pagination');
    assert.equal((result as { features: unknown[] }).features.length, 0);
    assert.equal((result as { fallback?: boolean }).fallback, true);
  });

  it('fast-fails a hanging primary endpoint in one timeout window without four retry cycles', async () => {
    let fetchCount = 0;
    globalThis.fetch = ((_input: unknown, init?: RequestInit) => {
      fetchCount += 1;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError')),
          { once: true },
        );
      });
    }) as typeof fetch;

    const start = Date.now();
    const result = await fetchArcGISLayerAsGeoJSON(
      'https://example.com/arcgis/rest/services/Test/FeatureServer/0',
      '*',
      undefined,
      null,
      undefined,
      undefined,
      { fastFail: true, requestTimeoutMs: 60 },
    );
    const elapsedMs = Date.now() - start;

    assert.equal(fetchCount, 1, 'hanging primary with fastFail must not swallow countReq timeout or retry four times');
    assert.ok(elapsedMs < 2000, `expected bounded fast-fail timeout, elapsed ${elapsedMs}ms`);
    assert.equal((result as { features: unknown[] }).features.length, 0);
    assert.equal((result as { fallback?: boolean }).fallback, true);
  });

  it('propagates caller AbortSignal cancellation without returning fallback: true', async () => {
    const controller = new AbortController();
    globalThis.fetch = ((_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError')),
          { once: true },
        );
      })) as typeof fetch;

    setTimeout(() => controller.abort(new DOMException('User panned map', 'AbortError')), 25);

    await assert.rejects(
      () =>
        fetchArcGISLayerAsGeoJSON(
          'https://example.com/arcgis/rest/services/Test/FeatureServer/0',
          '*',
          undefined,
          null,
          controller.signal,
          undefined,
          { fastFail: true, requestTimeoutMs: 5000 },
        ),
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );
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
