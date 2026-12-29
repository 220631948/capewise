/**
 * ============================================================
 * FILE: src/services/__tests__/openDataCatalogService.unit.test.ts
 * PURPOSE:
 *   Offline unit tests for openDataCatalogService.queryOpenDatasetGeoJson:
 *   tabular null-geometry row retention, spatial Null-Island and bounds
 *   filtering, and typed OpenDataQueryError propagation on upstream failures.
 *
 * RESPONSIBILITIES:
 *   - Verify table datasets retain features with geometry: null and skip bbox
 *   - Verify spatial datasets drop null geometries, Null Island [0,0], and
 *     out-of-Western-Cape points while keeping valid Cape Town geometries
 *   - Verify OpenDataQueryError is thrown on HTTP errors, ArcGIS { error }
 *     bodies, non-FeatureCollection responses, and network errors
 *
 * ARCHITECTURE ROLE:
 *   Offline CI-safe unit test discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/openDataCatalogService
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite for tabular retention and error throwing.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getOpenDatasetById,
  queryOpenDatasetGeoJson,
  OpenDataQueryError,
} from '@/services/openDataCatalogService';

function withMockFetch(
  handler: (url: string) => Promise<Response>,
  fn: () => Promise<void>,
): Promise<void> {
  const prev = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request) => handler(String(input))) as typeof fetch;
  return fn().finally(() => {
    globalThis.fetch = prev;
  });
}

describe('queryOpenDatasetGeoJson', () => {
  it('retains null-geometry rows for tabular datasets and omits spatial bbox parameters', async () => {
    const valuations = getOpenDatasetById('cct-valuations-2022-2025');
    assert.ok(valuations);
    assert.equal(valuations.geometryType, 'table');

    let capturedUrl = '';
    await withMockFetch(
      async (url) => {
        capturedUrl = url;
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 1,
                geometry: null,
                properties: { OFFICIAL_SUBURB: 'KALK BAY', GV2025_VAL: 8250000 },
              },
              {
                type: 'Feature',
                id: 2,
                geometry: null,
                properties: { OFFICIAL_SUBURB: 'SEA POINT', GV2025_VAL: 6400000 },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      async () => {
        const payload = await queryOpenDatasetGeoJson(valuations, {
          limit: 10,
          bbox: [18.3, -34.1, 18.6, -33.8],
        });
        assert.equal(payload.recordCount, 2);
        assert.equal(payload.featureCollection.features.length, 2);
        assert.equal(payload.featureCollection.features[0].geometry, null);
        assert.equal(
          payload.featureCollection.features[0].properties?.OFFICIAL_SUBURB,
          'KALK BAY',
        );
        const decodedUpstream = decodeURIComponent(capturedUrl.replace('/api/proxy?url=', ''));
        assert.equal(decodedUpstream.includes('esriGeometryEnvelope'), false);
      },
    );
  });

  it('drops null geometries, Null Island [0,0], and out-of-extent points for spatial datasets', async () => {
    const myciti = getOpenDatasetById('cct-myciti-stations');
    assert.ok(myciti);
    assert.equal(myciti.geometryType, 'point');

    await withMockFetch(
      async () =>
        new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: null,
                properties: { STOP_NAME: 'Missing Geom' },
              },
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [0, 0] },
                properties: { STOP_NAME: 'Null Island' },
              },
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [28.0473, -26.2041] },
                properties: { STOP_NAME: 'Johannesburg (out of WC bounds)' },
              },
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { STOP_NAME: 'Civic Centre' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      async () => {
        const payload = await queryOpenDatasetGeoJson(myciti, { limit: 10 });
        assert.equal(payload.recordCount, 1);
        assert.equal(
          payload.featureCollection.features[0].properties?.STOP_NAME,
          'Civic Centre',
        );
      },
    );
  });

  it('throws OpenDataQueryError with HTTP_ERROR on non-OK HTTP status', async () => {
    const parks = getOpenDatasetById('cct-public-parks');
    assert.ok(parks);

    await withMockFetch(
      async () => new Response('Service Unavailable', { status: 503, statusText: 'Service Unavailable' }),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'HTTP_ERROR');
            assert.equal(err.status, 503);
            assert.equal(err.datasetId, 'cct-public-parks');
            return true;
          },
        );
      },
    );
  });

  it('throws OpenDataQueryError with UPSTREAM_ERROR on ArcGIS JSON error payload', async () => {
    const parks = getOpenDatasetById('cct-public-parks');
    assert.ok(parks);

    await withMockFetch(
      async () =>
        new Response(
          JSON.stringify({ error: { code: 400, message: 'Invalid layer ID' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'UPSTREAM_ERROR');
            assert.equal(err.status, 400);
            return true;
          },
        );
      },
    );
  });

  it('throws OpenDataQueryError with INVALID_RESPONSE on malformed payloads', async () => {
    const parks = getOpenDatasetById('cct-public-parks');
    assert.ok(parks);

    await withMockFetch(
      async () =>
        new Response(JSON.stringify({ unexpected: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'INVALID_RESPONSE');
            return true;
          },
        );
      },
    );
  });

  it('throws OpenDataQueryError with NETWORK_ERROR when fetch rejects', async () => {
    const parks = getOpenDatasetById('cct-public-parks');
    assert.ok(parks);

    await withMockFetch(
      async () => {
        throw new TypeError('Failed to fetch');
      },
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'NETWORK_ERROR');
            return true;
          },
        );
      },
    );
  });
});
