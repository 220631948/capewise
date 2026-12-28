/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/saAuthorityProviders.test.ts
 * PURPOSE:
 *   Unit tests for WesternCapeProvider (/server2/ repoint + paginated fetch
 *   beyond 300 records) and the 4 national South African authority providers
 *   (SANBI, CSG, NGI, SANSA) covering registry registration, CRS validation,
 *   Null-Island rejection, and both ready and offline/unconfigured states.
 *
 * RESPONSIBILITIES:
 *   - Assert WesternCapeProvider and openDataCatalogService target /server2/
 *   - Assert paginated fetching beyond 300 records in WesternCapeProvider
 *   - Assert SANBI, CSG, NGI, SANSA register cleanly in GeospatialProviderRegistry
 *   - Assert typed health checks for ready, unconfigured, and offline states
 *   - Assert EPSG:4326 bbox CRS validation and Null-Island [0, 0] rejection
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by npm run test:unit and test:discover.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getOpenDatasetById } from '../../openDataCatalogService.ts';
import {
  WesternCapeProvider,
  WCG_CADASTRE_MAPSERVER_URL,
  WCG_CADASTRE_LAYER_ID,
} from '../WesternCapeProvider.ts';
import { SanbiProvider, SANBI_PROVIDER_ID } from '../SanbiProvider.ts';
import { CsgProvider, CSG_PROVIDER_ID, isValidSg26Code } from '../CsgProvider.ts';
import { NgiProvider, NGI_PROVIDER_ID } from '../NgiProvider.ts';
import { SansaProvider, SANSA_PROVIDER_ID } from '../SansaProvider.ts';
import { geospatialProviderRegistry } from '../GeospatialProviderRegistry.ts';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('WesternCapeProvider /server2/ repoint and pagination', () => {
  it('openDataCatalogService and WesternCapeProvider target active /server2/ SG_PlanningCadastre layer 2', () => {
    const dataset = getOpenDatasetById('wcg-provincial-cadastre');
    assert.ok(dataset, 'wcg-provincial-cadastre must exist in CURATED_OPEN_DATASETS');
    assert.equal(dataset.serviceUrl, WCG_CADASTRE_MAPSERVER_URL);
    assert.equal(dataset.layerId, WCG_CADASTRE_LAYER_ID);
    assert.ok(dataset.serviceUrl.includes('/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer'));
    assert.ok(!dataset.serviceUrl.includes('/server/rest/services'));
  });

  it('checkHealth pings /server2/ SG_PlanningCadastre MapServer and handles ready/offline states', async () => {
    const capturedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return new Response(JSON.stringify({ serviceDescription: 'SG_PlanningCadastre' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const provider = new WesternCapeProvider();
    const readyHealth = await provider.checkHealth();
    assert.equal(readyHealth.status, 'ready');
    assert.equal(capturedUrls.length, 1);
    const decoded = decodeURIComponent(capturedUrls[0]);
    assert.ok(decoded.includes('/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer?f=json'));
    assert.ok(!decoded.includes('/server/rest/services'));

    globalThis.fetch = (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;
    const offlineHealth = await provider.checkHealth();
    assert.equal(offlineHealth.status, 'offline');
  });

  it('fetchGeoJson paginates beyond the old 300-record cap', async () => {
    const makeFeature = (idx: number) => ({
      type: 'Feature',
      id: idx,
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.85, -33.93],
            [18.86, -33.93],
            [18.86, -33.92],
            [18.85, -33.92],
            [18.85, -33.93],
          ],
        ],
      },
      properties: { OBJECTID: idx, RD_name: 'STELLENBOSCH' },
    });

    let callCount = 0;
    globalThis.fetch = (async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: Array.from({ length: 250 }, (_, i) => makeFeature(i + 1)),
            exceededTransferLimit: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: Array.from({ length: 150 }, (_, i) => makeFeature(251 + i)),
          exceededTransferLimit: false,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const provider = new WesternCapeProvider();
    const fc = await provider.fetchGeoJson('wcg-provincial-cadastre', {
      bbox: [18.8, -34.0, 18.9, -33.9],
      limit: 600,
    });

    assert.equal(callCount, 2);
    assert.equal(fc.features.length, 400, 'must return >300 valid features across paginated batches');
  });
});

describe('National South African authority providers (SANBI, CSG, NGI, SANSA)', () => {
  it('registers SANBI, CSG, NGI, and SANSA cleanly in GeospatialProviderRegistry', () => {
    assert.ok(geospatialProviderRegistry.getProvider(SANBI_PROVIDER_ID));
    assert.ok(geospatialProviderRegistry.getProvider(CSG_PROVIDER_ID));
    assert.ok(geospatialProviderRegistry.getProvider(NGI_PROVIDER_ID));
    assert.ok(geospatialProviderRegistry.getProvider(SANSA_PROVIDER_ID));

    assert.ok(geospatialProviderRegistry.getSanbiProvider());
    assert.ok(geospatialProviderRegistry.getCsgProvider());
    assert.ok(geospatialProviderRegistry.getNgiProvider());
    assert.ok(geospatialProviderRegistry.getSansaProvider());
  });

  const providerFactories = [
    {
      name: 'SANBI',
      layerId: 'sanbi-cba-esa',
      create: (opts?: { endpointUrl?: string; fetchFn?: typeof fetch }) => new SanbiProvider(opts),
    },
    {
      name: 'CSG',
      layerId: 'csg-erven-fabric',
      create: (opts?: { endpointUrl?: string; fetchFn?: typeof fetch }) => new CsgProvider(opts),
    },
    {
      name: 'NGI',
      layerId: 'ngi-aerial-50cm',
      create: (opts?: { endpointUrl?: string; fetchFn?: typeof fetch }) => new NgiProvider(opts),
    },
    {
      name: 'SANSA',
      layerId: 'sansa-spot-mosaic',
      create: (opts?: { endpointUrl?: string; fetchFn?: typeof fetch }) => new SansaProvider(opts),
    },
  ];

  for (const spec of providerFactories) {
    it(`${spec.name} reports unconfigured, ready, and offline states honestly`, async () => {
      // Unconfigured
      const unconfigured = spec.create({ endpointUrl: '' });
      const unconfHealth = await unconfigured.checkHealth();
      assert.equal(unconfHealth.status, 'unconfigured');
      const layers = await unconfigured.discoverLayers();
      assert.ok(layers.length >= 2);
      assert.equal(layers[0].isConfigured, false);
      assert.ok(await unconfigured.getLayerMetadata(spec.layerId));

      // Ready
      const ready = spec.create({
        endpointUrl: 'https://authority.example.gov.za/gis',
        fetchFn: async () => new Response('<Capabilities />', { status: 200 }),
      });
      const readyHealth = await ready.checkHealth();
      assert.equal(readyHealth.status, 'ready');
      const readyLayers = await ready.discoverLayers();
      assert.equal(readyLayers[0].isConfigured, true);

      // Offline (network failure)
      const offline = spec.create({
        endpointUrl: 'https://authority.example.gov.za/gis',
        fetchFn: async () => {
          throw new Error('Upstream timeout');
        },
      });
      const offlineHealth = await offline.checkHealth();
      assert.equal(offlineHealth.status, 'offline');
      assert.match(offlineHealth.message, /Upstream timeout/);
    });
  }

  it('validates EPSG:4326 bounding boxes, rejects Null-Island [0, 0], and strips Null-Island features', async () => {
    const validFeature = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
      properties: { name: 'Cape Town Valid' },
    };
    const nullIslandFeature = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [0, 0] },
      properties: { name: 'Null Island Invalid' },
    };

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [validFeature, nullIslandFeature],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const sanbi = new SanbiProvider({
      endpointUrl: 'https://bgis.sanbi.org/wfs',
      fetchFn: mockFetch,
    });
    const csg = new CsgProvider({
      endpointUrl: 'https://csg.dla.gov.za/rest/services/Cadastre/MapServer',
      fetchFn: mockFetch,
    });
    const sansa = new SansaProvider({
      endpointUrl: 'https://catalogue.sansa.org.za/csw',
      fetchFn: mockFetch,
    });

    // Reject Null-Island bbox
    await assert.rejects(
      () => sanbi.fetchGeoJson('sanbi-cba-esa', { bbox: [0, 0, 1, 1] }),
      /CRS validation failed/,
    );
    await assert.rejects(
      () => csg.fetchGeoJson('csg-erven-fabric', { bbox: [0, 0, 0.5, 0.5] }),
      /CRS validation failed/,
    );
    await assert.rejects(
      () => sansa.fetchGeoJson('sansa-spot-mosaic', { bbox: [-5, 50, 2, 55] }),
      /outside South African/,
    );

    // Valid Cape Town bbox returns only non-Null-Island features
    const sanbiFc = await sanbi.fetchGeoJson('sanbi-cba-esa', {
      bbox: [18.3, -34.2, 18.7, -33.8],
    });
    assert.equal(sanbiFc.features.length, 1);

    const csgFc = await csg.fetchGeoJson('csg-erven-fabric', {
      bbox: [18.3, -34.2, 18.7, -33.8],
    });
    assert.equal(csgFc.features.length, 1);

    // SG26 code validation helper
    assert.equal(isValidSg26Code('C01600000000012300000'), true);
    assert.equal(isValidSg26Code('INVALID'), false);

    // NGI & SANSA tile URL templates
    const ngi = new NgiProvider({ endpointUrl: 'https://www.ngi.gov.za/wms' });
    const ngiTemplate = ngi.getTileUrlTemplate('ngi-aerial-50cm');
    assert.ok(ngiTemplate && ngiTemplate.includes('EPSG:3857'));
    assert.ok(sansa.getTileUrlTemplate('sansa-spot-mosaic')?.includes('EPSG:3857'));
  });
});
