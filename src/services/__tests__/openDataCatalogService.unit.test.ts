/**
 * ============================================================
 * FILE: src/services/__tests__/openDataCatalogService.unit.test.ts
 * PURPOSE:
 *   Offline unit tests for openDataCatalogService & WesternCapeProvider:
 *   migrated CoCT/WCG catalog URLs, tabular null-geometry row retention,
 *   spatial Null-Island and bounds filtering, typed OpenDataQueryError
 *   propagation on upstream failures, WCG health probe, and SpatialStorySection
 *   chapter deep-link spatial invariants.
 *
 * RESPONSIBILITIES:
 *   - Guard against retired /arcgis/rest/services/Hosted/ and /server/rest/services URLs
 *   - Verify table datasets retain features with geometry: null and skip bbox
 *   - Verify spatial datasets drop null geometries, Null Island [0,0], and
 *     out-of-Western-Cape points while keeping valid Cape Town geometries
 *   - Verify OpenDataQueryError is thrown on HTTP errors, ArcGIS { error }
 *     bodies, non-FeatureCollection responses, and network errors
 *   - Verify WesternCapeProvider.checkHealth() probes /server2/rest/services and returns ready
 *   - Verify every STORY_CHAPTERS datasetId resolves to a spatial curated dataset
 *
 * ARCHITECTURE ROLE:
 *   Offline CI-safe unit test discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/services/openDataCatalogService
 *   - @/services/geospatialProviders/WesternCapeProvider
 *   - @/components/landing/SpatialStorySection
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Unified test coverage from PR #1752 and PR #1754.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CURATED_OPEN_DATASETS,
  getOpenDatasetById,
  queryOpenDatasetGeoJson,
  searchLiveArcGisHub,
  OpenDataQueryError,
} from '@/services/openDataCatalogService';
import { WesternCapeProvider } from '@/services/geospatialProviders/WesternCapeProvider';
import { STORY_CHAPTERS } from '@/components/landing/SpatialStorySection';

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

describe('openDataCatalogService & WesternCapeProvider catalog contracts', () => {
  it('contains no retired /arcgis/rest/services/Hosted/ or gis.westerncape.gov.za/server/rest/services URLs', () => {
    for (const dataset of CURATED_OPEN_DATASETS) {
      assert.equal(
        dataset.serviceUrl.includes('/arcgis/rest/services/Hosted/'),
        false,
        `Dataset ${dataset.id} still references retired /arcgis/rest/services/Hosted/ path`,
      );
      assert.equal(
        dataset.serviceUrl.includes('gis.westerncape.gov.za/server/rest/services'),
        false,
        `Dataset ${dataset.id} still references retired WCG /server/rest/services path`,
      );
    }

    const wcgProviderPath = path.resolve(
      process.cwd(),
      'src/services/geospatialProviders/WesternCapeProvider.ts',
    );
    const wcgSource = fs.readFileSync(wcgProviderPath, 'utf8');
    assert.equal(
      wcgSource.includes('gis.westerncape.gov.za/server/rest/services'),
      false,
      'WesternCapeProvider.ts must not reference retired gis.westerncape.gov.za/server/rest/services',
    );
    assert.equal(
      wcgSource.includes('/arcgis/rest/services/Hosted/'),
      false,
      'WesternCapeProvider.ts must not reference retired /arcgis/rest/services/Hosted/',
    );
  });

  it('reclassifies non-spatial services6 datasets to geometryType table and migrates CoCT/WCG paths', () => {
    const expectedTables = [
      'cct-valuations-2022-2025',
      'cct-building-plans',
      'cct-service-requests',
      'cct-suburb-water-billing',
      'cct-air-quality-pm10',
      'cct-property-disposals',
    ];
    for (const id of expectedTables) {
      const ds = getOpenDatasetById(id);
      assert.ok(ds, `Expected curated dataset ${id} to exist`);
      assert.equal(ds.geometryType, 'table', `Dataset ${id} should be classified as table`);
    }

    const parking = getOpenDatasetById('cct-parking-zones');
    assert.ok(parking);
    assert.equal(
      parking.serviceUrl,
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer',
    );
    assert.equal(parking.layerId, 6);

    const wcg = getOpenDatasetById('wcg-provincial-cadastre');
    assert.ok(wcg);
    assert.equal(
      wcg.serviceUrl,
      'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer',
    );
    assert.equal(wcg.layerId, 2);
  });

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
        assert.equal(decodedUpstream.includes('spatialRel='), false);
      },
    );
  });

  it('drops null geometries, Null Island [0,0], and out-of-extent points for spatial datasets', async () => {
    const myciti = getOpenDatasetById('cct-myciti-stations');
    assert.ok(myciti);
    assert.equal(myciti.geometryType, 'point');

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
        );
      },
      async () => {
        const payload = await queryOpenDatasetGeoJson(myciti, {
          limit: 10,
          bbox: [18.3, -34.1, 18.6, -33.8],
        });
        assert.equal(payload.recordCount, 1);
        assert.equal(
          payload.featureCollection.features[0].properties?.STOP_NAME,
          'Civic Centre',
        );
        const decodedUpstream = decodeURIComponent(capturedUrl.replace('/api/proxy?url=', ''));
        assert.equal(decodedUpstream.includes('outSR=4326'), true);
        assert.equal(decodedUpstream.includes('esriGeometryEnvelope'), true);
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

    await withMockFetch(
      async () => new Response('Not Found', { status: 404, statusText: 'Not Found' }),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'HTTP_ERROR');
            assert.equal(err.status, 404);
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
          JSON.stringify({ error: { code: 400, message: 'Invalid layer ID', details: ['Bad where clause'] } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'UPSTREAM_ERROR');
            assert.equal(err.status, 400);
            assert.equal(err.arcgisCode, 400);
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

  it('WesternCapeProvider.checkHealth probes /server2/rest/services?f=json and returns ready on HTTP 200', async () => {
    const provider = new WesternCapeProvider();
    let requestedUrl = '';

    await withMockFetch(
      async (url) => {
        requestedUrl = url;
        return new Response(JSON.stringify({ currentVersion: 11.1, services: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      async () => {
        const health = await provider.checkHealth();
        assert.equal(health.status, 'ready');
        const decoded = decodeURIComponent(requestedUrl.split('?url=')[1] ?? '');
        assert.equal(decoded, 'https://gis.westerncape.gov.za/server2/rest/services?f=json');
      },
    );
  });

  it('throws OpenDataQueryError with UPSTREAM_ERROR on normalized non-2xx ArcGIS JSON error responses', async () => {
    const parks = getOpenDatasetById('cct-public-parks');
    assert.ok(parks);

    await withMockFetch(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 400,
              message: 'Unable to complete operation.',
              details: ['Invalid field in outFields: OLD_FIELD'],
            },
          }),
          {
            status: 400,
            headers: {
              'Content-Type': 'application/json',
              'X-Capewise-Upstream-Error-Code': '400',
            },
          },
        ),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'UPSTREAM_ERROR');
            assert.equal(err.arcgisCode, 400);
            assert.deepEqual(err.details, ['Invalid field in outFields: OLD_FIELD']);
            assert.match(err.message, /Unable to complete operation/);
            assert.match(err.message, /OLD_FIELD/);
            return true;
          },
        );
      },
    );

    // Falls back to X-Capewise-Upstream-Error-Code header when body error omits numeric code
    await withMockFetch(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              message: 'Token Required',
              details: ['Upstream session expired'],
            },
          }),
          {
            status: 502,
            headers: {
              'Content-Type': 'application/json',
              'X-Capewise-Upstream-Error-Code': '499',
            },
          },
        ),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'UPSTREAM_ERROR');
            assert.equal(err.arcgisCode, 499);
            assert.deepEqual(err.details, ['Upstream session expired']);
            assert.match(err.message, /Token Required/);
            return true;
          },
        );
      },
    );
  });

  it('searchLiveArcGisHub throws OpenDataQueryError on 429, 502, 503, ArcGIS errors, missing services, and network errors, and rethrows AbortError', async () => {
    // Non-JSON proxy 429
    await assert.rejects(
      () =>
        searchLiveArcGisHub('parks', {
          fetchFn: (async () => new Response('Too Many Requests', { status: 429, statusText: 'Too Many Requests' })) as typeof fetch,
        }),
      (err: unknown) => {
        assert.ok(err instanceof OpenDataQueryError);
        assert.equal(err.code, 'HTTP_ERROR');
        assert.equal(err.status, 429);
        assert.match(err.message, /429/);
        return true;
      },
    );

    // Non-JSON proxy 502/503
    for (const status of [502, 503]) {
      await assert.rejects(
        () =>
          searchLiveArcGisHub('zoning', {
            fetchFn: (async () => new Response('Bad Gateway', { status, statusText: 'Gateway Error' })) as typeof fetch,
          }),
        (err: unknown) => {
          assert.ok(err instanceof OpenDataQueryError);
          assert.equal(err.code, 'HTTP_ERROR');
          assert.equal(err.status, status);
          return true;
        },
      );
    }

    // Normalized non-2xx ArcGIS error envelope
    await assert.rejects(
      () =>
        searchLiveArcGisHub('zoning', {
          fetchFn: (async () =>
            new Response(
              JSON.stringify({ error: { code: 500, message: 'Service not started', details: ['Catalog offline'] } }),
              {
                status: 503,
                headers: {
                  'Content-Type': 'application/json',
                  'X-Capewise-Upstream-Error-Code': '500',
                },
              },
            )) as typeof fetch,
        }),
      (err: unknown) => {
        assert.ok(err instanceof OpenDataQueryError);
        assert.equal(err.code, 'UPSTREAM_ERROR');
        assert.equal(err.arcgisCode, 500);
        assert.deepEqual(err.details, ['Catalog offline']);
        assert.match(err.message, /Service not started/);
        return true;
      },
    );

    // Missing services array
    await assert.rejects(
      () =>
        searchLiveArcGisHub('parks', {
          fetchFn: (async () =>
            new Response(JSON.stringify({ folders: [] }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })) as typeof fetch,
        }),
      (err: unknown) => err instanceof OpenDataQueryError && err.code === 'INVALID_RESPONSE',
    );

    // Network failure
    await assert.rejects(
      () =>
        searchLiveArcGisHub('parks', {
          fetchFn: (async () => {
            throw new TypeError('Failed to fetch');
          }) as typeof fetch,
        }),
      (err: unknown) => err instanceof OpenDataQueryError && err.code === 'NETWORK_ERROR',
    );

    // AbortSignal cancellation rethrows AbortError (not wrapped as OpenDataQueryError)
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () =>
        searchLiveArcGisHub('parks', {
          signal: controller.signal,
          fetchFn: (async (_input, init) => {
            if (init?.signal?.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            return new Response(JSON.stringify({ services: [] }), { status: 200 });
          }) as typeof fetch,
        }),
      (err: unknown) => !(err instanceof OpenDataQueryError) && err instanceof Error && err.name === 'AbortError',
    );
  });

  it('every datasetId in STORY_CHAPTERS resolves to a curated dataset with a spatial geometryType', () => {
    assert.equal(STORY_CHAPTERS.length, 6);
    for (const chapter of STORY_CHAPTERS) {
      const dataset = getOpenDatasetById(chapter.datasetId);
      assert.ok(
        dataset,
        `Chapter "${chapter.id}" datasetId "${chapter.datasetId}" not found in CURATED_OPEN_DATASETS`,
      );
      assert.notEqual(
        dataset.geometryType,
        'table',
        `Chapter "${chapter.id}" links to tabular dataset "${chapter.datasetId}" instead of a spatial layer`,
      );
      assert.ok(
        ['point', 'line', 'polygon'].includes(dataset.geometryType),
        `Chapter "${chapter.id}" dataset "${chapter.datasetId}" has unexpected geometryType "${dataset.geometryType}"`,
      );
    }
  });
});
