/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/WesternCapeProvider.unit.test.ts
 * PURPOSE:
 *   Unit tests for WesternCapeProvider verifying /server2/ health probes
 *   and provincial cadastre layer endpoint migration.
 *
 * RESPONSIBILITIES:
 *   - Verify checkHealth() probes https://gis.westerncape.gov.za/server2/rest/services?f=json
 *   - Verify checkHealth() returns 'ready' on HTTP 200, 'degraded' on HTTP 404/503,
 *     and 'offline' on network errors
 *   - Verify discoverLayers() exposes wcg-provincial-cadastre on /server2/ SG_PlanningCadastre/MapServer/2
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/services/geospatialProviders/WesternCapeProvider.ts.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { WesternCapeProvider } from '../WesternCapeProvider.ts';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('WesternCapeProvider', () => {
  it('probes /server2/rest/services?f=json via /api/proxy and returns ready on HTTP 200', async () => {
    const requested: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requested.push(String(input));
      return new Response(JSON.stringify({ currentVersion: 11.1, folders: ['SpatialDataWarehouse'] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const provider = new WesternCapeProvider();
    const health = await provider.checkHealth();

    assert.equal(health.status, 'ready');
    assert.equal(requested.length, 1);
    assert.equal(
      requested[0],
      `/api/proxy?url=${encodeURIComponent('https://gis.westerncape.gov.za/server2/rest/services?f=json')}`
    );
  });

  it('returns degraded when proxy returns non-200 HTTP status', async () => {
    globalThis.fetch = (async () => new Response('Unavailable', { status: 503 })) as typeof fetch;

    const provider = new WesternCapeProvider();
    const health = await provider.checkHealth();

    assert.equal(health.status, 'degraded');
    assert.match(health.message, /HTTP 503/);
  });

  it('returns offline when fetch rejects', async () => {
    globalThis.fetch = (async () => {
      throw new Error('network down');
    }) as typeof fetch;

    const provider = new WesternCapeProvider();
    const health = await provider.checkHealth();

    assert.equal(health.status, 'offline');
  });

  it('discovers wcg-provincial-cadastre using migrated /server2/ SG_PlanningCadastre/MapServer/2 URL', async () => {
    const provider = new WesternCapeProvider();
    const layers = await provider.discoverLayers();
    const cadastre = layers.find((l) => l.id === 'wcg-provincial-cadastre');

    assert.ok(cadastre, 'Expected wcg-provincial-cadastre in discovered layers');
    assert.equal(
      cadastre.serviceUrl,
      'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2'
    );
  });
});
