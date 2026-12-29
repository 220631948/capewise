/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/gisProviderHealth.test.ts
 * PURPOSE:
 *   Unit tests verifying that CityOfCapeTownProvider.checkHealth() and
 *   WesternCapeProvider.checkHealth() inspect JSON response payloads from
 *   `/api/proxy` and report degraded/offline instead of ready on proxy
 *   fallbacks or ArcGIS error objects.
 *
 * RESPONSIBILITIES:
 *   - Verify healthy ArcGIS JSON responses return status 'ready'
 *   - Verify HTTP 200 `{ fallback: true, error: 'Upstream data unavailable' }`
 *     returns status 'offline'
 *   - Verify HTTP 200 `{ fallback: true, error: 'Upstream status 503' }`
 *     returns status 'degraded'
 *   - Verify HTTP 200 ArcGIS JSON error `{ error: { code, message } }`
 *     returns status 'degraded'
 *   - Verify non-OK HTTP responses and network failures return non-ready states
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - CityOfCapeTownProvider.checkHealth() test cases
 *   - WesternCapeProvider.checkHealth() test cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/geospatialProviders/CityOfCapeTownProvider
 *   - @/services/geospatialProviders/WesternCapeProvider
 *
 * DATA FLOW:
 *   Input: Mocked `/api/proxy` Response objects via globalThis.fetch
 *   Output: ProviderHealthStatus assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to lock health-check inspection of HTTP 200 fallback
 *     and ArcGIS error payloads.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.fetch in afterEach.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { CityOfCapeTownProvider } from '@/services/geospatialProviders/CityOfCapeTownProvider';
import { WesternCapeProvider } from '@/services/geospatialProviders/WesternCapeProvider';

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
});

function mockJsonResponse(body: unknown, status = 200): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })) as typeof fetch;
}

const providers = [
  { name: 'CityOfCapeTownProvider', create: () => new CityOfCapeTownProvider() },
  { name: 'WesternCapeProvider', create: () => new WesternCapeProvider() },
];

for (const { name, create } of providers) {
  describe(`${name}.checkHealth()`, () => {
    it('returns ready on healthy ArcGIS JSON response', async () => {
      globalThis.fetch = mockJsonResponse({ currentVersion: 11.2, folders: [], services: [] });
      const status = await create().checkHealth();
      assert.equal(status.status, 'ready');
    });

    it('returns offline when /api/proxy replies with HTTP 200 unavailable fallback payload', async () => {
      globalThis.fetch = mockJsonResponse({
        error: 'Upstream data unavailable',
        features: [],
        fallback: true,
      });
      const status = await create().checkHealth();
      assert.equal(status.status, 'offline');
      assert.match(status.message, /Upstream data unavailable/i);
    });

    it('returns degraded when /api/proxy replies with HTTP 200 upstream status fallback payload', async () => {
      globalThis.fetch = mockJsonResponse({
        error: 'Upstream status 503',
        features: [],
        fallback: true,
      });
      const status = await create().checkHealth();
      assert.equal(status.status, 'degraded');
      assert.match(status.message, /Upstream status 503/i);
    });

    it('returns degraded when upstream returns HTTP 200 ArcGIS JSON error object', async () => {
      globalThis.fetch = mockJsonResponse({
        error: {
          code: 499,
          message: 'Token Required',
          details: [],
        },
      });
      const status = await create().checkHealth();
      assert.equal(status.status, 'degraded');
      assert.match(status.message, /Token Required/i);
    });

    it('returns degraded when /api/proxy returns non-OK HTTP status', async () => {
      globalThis.fetch = mockJsonResponse({ error: 'Bad Gateway' }, 502);
      const status = await create().checkHealth();
      assert.equal(status.status, 'degraded');
      assert.match(status.message, /HTTP 502/);
    });

    it('returns offline when fetch throws a network error', async () => {
      globalThis.fetch = (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch;
      const status = await create().checkHealth();
      assert.equal(status.status, 'offline');
      assert.match(status.message, /ECONNREFUSED/);
    });
  });
}
