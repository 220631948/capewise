/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/gisProvidersHealth.test.ts
 * PURPOSE:
 *   Unit tests verifying CityOfCapeTownProvider.checkHealth() and
 *   WesternCapeProvider.checkHealth() accurately report degraded/offline
 *   on non-2xx proxy errors, HTTP 200 fallback payloads, and ArcGIS error
 *   objects, while reporting ready on healthy JSON responses.
 *
 * RESPONSIBILITIES:
 *   - Verify non-2xx proxy responses (502, 503, 504) never report ready
 *   - Verify HTTP 200 { fallback: true } and ArcGIS { error: ... } report degraded
 *   - Verify network failures report offline
 *   - Verify valid ArcGIS services JSON reports ready
 *
 * ARCHITECTURE ROLE:
 *   Regression suite for municipal and provincial GIS provider health checks.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { CityOfCapeTownProvider } from '../CityOfCapeTownProvider';
import { WesternCapeProvider } from '../WesternCapeProvider';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const PROVIDERS = [
  { name: 'CityOfCapeTownProvider', create: () => new CityOfCapeTownProvider() },
  { name: 'WesternCapeProvider', create: () => new WesternCapeProvider() },
];

for (const { name, create } of PROVIDERS) {
  describe(`${name}.checkHealth()`, () => {
    it('reports degraded on HTTP 502 upstream status error', async () => {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ error: 'Upstream status 500', features: [], fallback: true }),
          { status: 502, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch;

      const health = await create().checkHealth();
      assert.equal(health.status, 'degraded');
      assert.match(health.message, /Upstream status 500/);
    });

    it('reports offline on HTTP 503 or 504 proxy unavailability', async () => {
      for (const status of [503, 504]) {
        globalThis.fetch = (async () =>
          new Response(
            JSON.stringify({ error: 'Upstream data unavailable', features: [], fallback: true }),
            { status, headers: { 'content-type': 'application/json' } }
          )) as typeof fetch;

        const health = await create().checkHealth();
        assert.equal(health.status, 'offline', `expected offline for HTTP ${status}`);
      }
    });

    it('reports degraded on HTTP 200 fallback JSON payload', async () => {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ error: 'Upstream data unavailable', features: [], fallback: true }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch;

      const health = await create().checkHealth();
      assert.equal(health.status, 'degraded');
    });

    it('reports degraded on HTTP 200 ArcGIS error object payload', async () => {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ error: { code: 500, message: 'Service not started' } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch;

      const health = await create().checkHealth();
      assert.equal(health.status, 'degraded');
      assert.match(health.message, /Service not started/);
    });

    it('reports offline when fetch throws a network error', async () => {
      globalThis.fetch = (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch;

      const health = await create().checkHealth();
      assert.equal(health.status, 'offline');
      assert.match(health.message, /ECONNREFUSED/);
    });

    it('reports ready on healthy HTTP 200 ArcGIS services JSON', async () => {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ currentVersion: 11.1, services: [{ name: 'Parcels', type: 'FeatureServer' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch;

      const health = await create().checkHealth();
      assert.equal(health.status, 'ready');
    });
  });
}
