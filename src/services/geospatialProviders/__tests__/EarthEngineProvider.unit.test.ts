/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/EarthEngineProvider.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying that EarthEngineProvider.discoverLayers and
 *   EarthEngineProvider.getTileUrlTemplate agree on the exact tile URL
 *   templates for all four cataloged Earth Engine layers, including
 *   `dynamic-world-landcover`.
 *
 * RESPONSIBILITIES:
 *   - Assert `dynamic-world-landcover` uses `/api/earth-engine/tiles/dynamic-world-landcover/{z}/{x}/{y}`
 *     in both `discoverLayers` and `getTileUrlTemplate`
 *   - Assert all four cataloged layers report identical templates across both APIs
 *   - Assert unconfigured server status marks layers as unconfigured honestly
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test unit suite for the client-side GEE geospatial provider.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../EarthEngineProvider.ts
 *
 * DATA FLOW:
 *   Input:  Mocked `/api/earth-engine/status` JSON responses
 *   Output: Verified layer metadata and tileUrlTemplate parity assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to guard against Dynamic World tile URL template drift.
 * ============================================================
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EarthEngineProvider } from '../EarthEngineProvider.ts';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

test('discoverLayers and getTileUrlTemplate return identical URL templates for dynamic-world-landcover and all catalog layers', async () => {
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({ configured: true, status: 'configured', message: 'Google Earth Engine active on server' }),
  })) as unknown as typeof fetch;

  const provider = new EarthEngineProvider();
  const layers = await provider.discoverLayers();

  assert.equal(layers.length, 4);
  for (const layer of layers) {
    assert.equal(
      layer.tileUrlTemplate,
      provider.getTileUrlTemplate(layer.id),
      `tileUrlTemplate mismatch for layer ${layer.id}`,
    );
    assert.equal(layer.isConfigured, true);
  }

  const dynamicWorld = layers.find((l) => l.id === 'dynamic-world-landcover');
  assert.ok(dynamicWorld, 'dynamic-world-landcover must be present in discovered layers');
  assert.equal(
    dynamicWorld.tileUrlTemplate,
    '/api/earth-engine/tiles/dynamic-world-landcover/{z}/{x}/{y}',
  );
  assert.equal(
    provider.getTileUrlTemplate('dynamic-world-landcover'),
    '/api/earth-engine/tiles/dynamic-world-landcover/{z}/{x}/{y}',
  );
});

test('discoverLayers marks layers unconfigured when /api/earth-engine/status reports configured: false', async () => {
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({ configured: false, status: 'unconfigured', message: 'Unconfigured' }),
  })) as unknown as typeof fetch;

  const provider = new EarthEngineProvider();
  const layers = await provider.discoverLayers();

  assert.equal(layers.length, 4);
  for (const layer of layers) {
    assert.equal(layer.isConfigured, false);
    assert.match(layer.unconfiguredReason ?? '', /EE_SERVICE_ACCOUNT/);
  }
});
