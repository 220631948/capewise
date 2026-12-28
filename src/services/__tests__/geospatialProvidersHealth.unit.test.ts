/**
 * ============================================================
 * FILE: src/services/__tests__/geospatialProvidersHealth.unit.test.ts
 * PURPOSE:
 *   Unit tests proving CityOfCapeTownProvider.checkHealth() and
 *   WesternCapeProvider.checkHealth() detect ArcGIS HTTP-200 { error }
 *   payloads as 'degraded' and that CityOfCapeTownProvider probes both
 *   services6.arcgis.com and the primary CoCT host.
 *
 * RESPONSIBILITIES:
 *   - Verify CityOfCapeTownProvider.checkHealth() probes both services6.arcgis.com
 *     and citymaps.capetown.gov.za
 *   - Verify HTTP-200 { error } from either host yields status 'degraded'
 *   - Verify WesternCapeProvider.checkHealth() yields 'degraded' on HTTP-200 { error }
 *   - Verify both providers yield 'ready' on clean HTTP-200 JSON responses
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../geospatialProviders/CityOfCapeTownProvider
 *   - ../geospatialProviders/WesternCapeProvider
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { CityOfCapeTownProvider } from '../geospatialProviders/CityOfCapeTownProvider';
import { WesternCapeProvider } from '../geospatialProviders/WesternCapeProvider';

const originalFetch = globalThis.fetch;

function extractTargetHostname(input: RequestInfo | URL): string {
  const raw = String(input);
  const parsed = new URL(raw, 'http://localhost');
  const proxiedTarget = parsed.searchParams.get('url');
  return new URL(proxiedTarget ?? raw).hostname;
}

describe('Geospatial provider checkHealth() — ArcGIS HTTP-200 { error } checks', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('CityOfCapeTownProvider.checkHealth() probes both services6.arcgis.com and citymaps.capetown.gov.za', async () => {
    const seenHostnames: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      seenHostnames.push(extractTargetHostname(input));
      return new Response(JSON.stringify({ currentVersion: 11.1, services: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const provider = new CityOfCapeTownProvider();
    const health = await provider.checkHealth();

    assert.equal(health.status, 'ready');
    assert.deepEqual(
      [...seenHostnames].sort(),
      ['citymaps.capetown.gov.za', 'services6.arcgis.com']
    );
  });

  it('CityOfCapeTownProvider.checkHealth() returns degraded when CoCT primary host returns HTTP-200 { error }', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (extractTargetHostname(input) === 'citymaps.capetown.gov.za') {
        return new Response(
          JSON.stringify({ error: { code: 500, message: 'Service not started' } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ currentVersion: 11.1, services: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const provider = new CityOfCapeTownProvider();
    const health = await provider.checkHealth();

    assert.equal(health.status, 'degraded');
    assert.match(health.message, /Service not started/);
  });

  it('CityOfCapeTownProvider.checkHealth() returns degraded when services6.arcgis.com returns HTTP-200 { error }', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (extractTargetHostname(input) === 'services6.arcgis.com') {
        return new Response(
          JSON.stringify({ error: { code: 499, message: 'Token Required' } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ currentVersion: 11.1, services: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const provider = new CityOfCapeTownProvider();
    const health = await provider.checkHealth();

    assert.equal(health.status, 'degraded');
    assert.match(health.message, /Token Required/);
  });

  it('WesternCapeProvider.checkHealth() returns degraded on HTTP-200 { error } payload', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ error: { code: 503, message: 'WCG MapServer unavailable' } }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch;

    const provider = new WesternCapeProvider();
    const health = await provider.checkHealth();

    assert.equal(health.status, 'degraded');
    assert.match(health.message, /WCG MapServer unavailable/);
  });

  it('WesternCapeProvider.checkHealth() returns ready on valid HTTP-200 JSON', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ currentVersion: 10.9, services: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;

    const provider = new WesternCapeProvider();
    const health = await provider.checkHealth();

    assert.equal(health.status, 'ready');
  });
});
