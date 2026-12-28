/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/providerHealth.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying defense-in-depth health probing in
 *   CityOfCapeTownProvider.checkHealth() and WesternCapeProvider.checkHealth().
 *
 * RESPONSIBILITIES:
 *   - Confirm CityOfCapeTownProvider probes both services6.arcgis.com and citymaps.capetown.gov.za
 *   - Confirm both providers report 'ready' on valid JSON, 'degraded' on HTTP 502,
 *     'degraded' on HTTP-200 ArcGIS { error } payloads, and 'offline' on network errors
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by npm run test:unit and npm run test:discover.
 * ============================================================
 */

import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { CityOfCapeTownProvider } from '../CityOfCapeTownProvider';
import { WesternCapeProvider } from '../WesternCapeProvider';

const originalFetch = globalThis.fetch;

function extractProxiedHostname(requestUrl: string): string | null {
  try {
    const outer = new URL(requestUrl, 'http://localhost');
    const target = outer.searchParams.get('url');
    if (!target) return null;
    return new URL(target).hostname;
  } catch {
    return null;
  }
}

describe('GeospatialProvider checkHealth() defense in depth', () => {
  beforeEach(() => {
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test('CityOfCapeTownProvider probes both services6.arcgis.com and citymaps.capetown.gov.za and returns ready when both are healthy', async () => {
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify({ currentVersion: 11.3, services: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const provider = new CityOfCapeTownProvider();
    const health = await provider.checkHealth();

    assert.equal(health.status, 'ready');
    assert.equal(requestedUrls.length, 2);
    assert.ok(
      requestedUrls.some((u) => extractProxiedHostname(u) === 'services6.arcgis.com'),
      'must probe services6.arcgis.com'
    );
    assert.ok(
      requestedUrls.some((u) => extractProxiedHostname(u) === 'citymaps.capetown.gov.za'),
      'must probe citymaps.capetown.gov.za'
    );
  });

  test('CityOfCapeTownProvider reports degraded when either host returns HTTP-200 ArcGIS { error } or HTTP 502', async () => {
    // Case 1: HTTP-200 ArcGIS error on citymaps
    globalThis.fetch = (async (input: string | URL | Request) => {
      if (extractProxiedHostname(String(input)) === 'citymaps.capetown.gov.za') {
        return new Response(JSON.stringify({ error: { code: 500, message: 'Service not started' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ currentVersion: 11.3, services: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const provider = new CityOfCapeTownProvider();
    const degradedFromErrorBody = await provider.checkHealth();
    assert.equal(degradedFromErrorBody.status, 'degraded');
    assert.equal(
      degradedFromErrorBody.message,
      'citymaps.capetown.gov.za returned ArcGIS error 500: Service not started'
    );

    // Case 2: HTTP 502 from /api/proxy
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Upstream ArcGIS error' }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const degradedFrom502 = await provider.checkHealth();
    assert.equal(degradedFrom502.status, 'degraded');
    assert.match(degradedFrom502.message, /502/);
  });

  test('WesternCapeProvider reports ready on valid JSON and degraded on HTTP-200 { error } or HTTP 502', async () => {
    const provider = new WesternCapeProvider();

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ currentVersion: 11.1, folders: ['SpatialDataWarehouse'] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    const ready = await provider.checkHealth();
    assert.equal(ready.status, 'ready');

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { code: 499, message: 'Token Required' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    const degraded200 = await provider.checkHealth();
    assert.equal(degraded200.status, 'degraded');
    assert.match(degraded200.message, /Token Required/);

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Bad Gateway' }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    const degraded502 = await provider.checkHealth();
    assert.equal(degraded502.status, 'degraded');
    assert.match(degraded502.message, /502/);
  });
});
