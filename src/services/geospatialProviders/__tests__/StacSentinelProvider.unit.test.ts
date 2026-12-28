/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/StacSentinelProvider.unit.test.ts
 * PURPOSE:
 *   Unit tests for StacSentinelProvider verifying zero-fabrication NDVI
 *   behavior, allowlisted TiTiler /stac/point and /stac/statistics sampling,
 *   and explicit unavailable states when STAC scenes or TiTiler are absent.
 *
 * RESPONSIBILITIES:
 *   - Verify zero STAC scenes never return sentinel2-cct-regional-baseline or 0.3333
 *   - Verify s2:vegetation_percentage never synthesizes reflectance or NDVI
 *   - Verify live TiTiler /stac/point and /stac/statistics parsing
 *   - Verify SSRF asset-host allowlist blocks non-allowlisted COG URLs
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  StacSentinelProvider,
  type StacSceneSummary,
} from '../StacSentinelProvider';

const ALLOWLISTED_RED =
  'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/2026/12/S2A_TEST/B04.tif';
const ALLOWLISTED_NIR =
  'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/2026/12/S2A_TEST/B08.tif';

function makeScene(overrides: Partial<StacSceneSummary> = {}): StacSceneSummary {
  return {
    id: 'S2A_MSIL2A_20261220T081500_T34HBH',
    datetime: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString(),
    cloudCoverPercent: 3.4,
    assets: {
      redUrl: ALLOWLISTED_RED,
      nirUrl: ALLOWLISTED_NIR,
      visualUrl: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/visual.tif',
    },
    properties: {
      's2:vegetation_percentage': 75,
    },
    ...overrides,
  };
}

test('zero STAC scenes returns explicit unavailable state without regional baseline', async () => {
  const provider = new StacSentinelProvider();
  const res = await provider.getParcelObservation(18.421, -33.921, {
    forceFresh: true,
    customSceneFetcher: async () => [],
  });

  assert.ok(res.data);
  assert.equal(res.data.indexComputed, false);
  assert.equal(res.data.sceneId, null);
  assert.notEqual(res.data.sceneId, 'sentinel2-cct-regional-baseline');
  assert.equal(res.data.ndvi, null);
  assert.equal(res.data.reflectanceRed, null);
  assert.equal(res.data.reflectanceNir, null);
  assert.equal(res.data.acquisitionDate, null);
  assert.equal(res.data.cloudCoverPercent, null);
  assert.equal(res.data.lifecycleStatus, 'UNAVAILABLE');
  assert.ok(res.data.indexUnavailableReason);
});

test('unconfigured TiTiler returns verified STAC scene metadata with indexComputed false', async () => {
  const provider = new StacSentinelProvider();
  const scene = makeScene();
  const res = await provider.getParcelObservation(18.431, -33.931, {
    forceFresh: true,
    titilerUrl: '',
    customSceneFetcher: async () => [scene],
  });

  assert.ok(res.data);
  assert.equal(res.data.indexComputed, false);
  assert.equal(res.data.ndvi, null);
  assert.equal(res.data.reflectanceRed, null);
  assert.equal(res.data.reflectanceNir, null);
  assert.equal(res.data.canopyHealthRating, null);
  assert.equal(res.data.sceneId, scene.id);
  assert.equal(res.data.acquisitionDate, scene.datetime);
  assert.equal(res.data.cloudCoverPercent, 3.4);
  assert.match(res.data.indexUnavailableReason ?? '', /TiTiler is not configured/i);
});

test('customReflectanceSampler computes real parcel NDVI with indexComputed true', async () => {
  const provider = new StacSentinelProvider();
  const scene = makeScene();
  const res = await provider.getParcelObservation(18.441, -33.941, {
    forceFresh: true,
    customSceneFetcher: async () => [scene],
    customReflectanceSampler: async () => ({ red: 0.12, nir: 0.48 }),
  });

  assert.ok(res.data);
  assert.equal(res.data.indexComputed, true);
  assert.equal(res.data.indexUnavailableReason, null);
  assert.equal(res.data.ndvi, 0.6);
  assert.equal(res.data.reflectanceRed, 0.12);
  assert.equal(res.data.reflectanceNir, 0.48);
  assert.equal(res.data.canopyHealthRating, 'EXCELLENT');
});

test('live TiTiler /stac/point response computes NDVI and enforces allowlisted asset URLs', async () => {
  const provider = new StacSentinelProvider();
  const scene = makeScene();
  let requestedUrl = '';

  const res = await provider.getParcelObservation(18.451, -33.951, {
    forceFresh: true,
    titilerUrl: 'https://titiler.example.test',
    customSceneFetcher: async () => [scene],
    fetchImpl: (async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return new Response(
        JSON.stringify({
          coordinates: [18.451, -33.951],
          values: [0.1, 0.4],
          band_names: ['B04_b1', 'B08_b1'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch,
  });

  assert.match(requestedUrl, /\/stac\/point\/18\.451,-33\.951/);
  assert.ok(res.data);
  assert.equal(res.data.indexComputed, true);
  assert.equal(res.data.ndvi, 0.6);
  assert.equal(res.data.reflectanceRed, 0.1);
  assert.equal(res.data.reflectanceNir, 0.4);
});

test('live TiTiler /stac/statistics payload computes negative NDVI over water', async () => {
  const provider = new StacSentinelProvider();
  const scene = makeScene();

  const res = await provider.getParcelObservation(18.461, -33.961, {
    forceFresh: true,
    titilerUrl: 'https://titiler.example.test',
    customSceneFetcher: async () => [scene],
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          B04: { mean: 0.24 },
          B08: { mean: 0.08 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch,
  });

  assert.ok(res.data);
  assert.equal(res.data.indexComputed, true);
  assert.equal(res.data.ndvi, -0.5);
  assert.equal(res.data.canopyHealthRating, 'DEGRADED');
});

test('non-allowlisted STAC asset host is blocked before calling TiTiler', async () => {
  const provider = new StacSentinelProvider();
  let fetchCalled = false;
  const evilScene = makeScene({
    assets: {
      redUrl: 'https://evil.test/B04.tif',
      nirUrl: 'https://evil.test/B08.tif',
    },
  });

  const res = await provider.getParcelObservation(18.471, -33.971, {
    forceFresh: true,
    titilerUrl: 'https://titiler.example.test',
    customSceneFetcher: async () => [evilScene],
    fetchImpl: (async () => {
      fetchCalled = true;
      throw new Error('must not call TiTiler for non-allowlisted asset URL');
    }) as typeof fetch,
  });

  assert.equal(fetchCalled, false);
  assert.ok(res.data);
  assert.equal(res.data.indexComputed, false);
  assert.equal(res.data.ndvi, null);
  assert.equal(res.data.sceneId, evilScene.id);
  assert.match(res.data.indexUnavailableReason ?? '', /allowlist/i);
});

test('TiTiler HTTP error returns indexComputed false with verified scene metadata', async () => {
  const provider = new StacSentinelProvider();
  const scene = makeScene();

  const res = await provider.getParcelObservation(18.481, -33.981, {
    forceFresh: true,
    titilerUrl: 'https://titiler.example.test',
    customSceneFetcher: async () => [scene],
    fetchImpl: (async () => new Response('upstream error', { status: 502 })) as typeof fetch,
  });

  assert.ok(res.data);
  assert.equal(res.data.indexComputed, false);
  assert.equal(res.data.ndvi, null);
  assert.equal(res.data.sceneId, scene.id);
  assert.match(res.data.indexUnavailableReason ?? '', /502/);
});
