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
});
