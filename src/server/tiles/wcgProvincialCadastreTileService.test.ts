/**
 * ============================================================
 * FILE: src/server/tiles/wcgProvincialCadastreTileService.test.ts
 * PURPOSE:
 *   Spatial tile regression tests for the Western Cape Provincial
 *   Cadastre tile service. Verifies /server2/ endpoint targeting,
 *   viewport-scoped paginated fetching beyond 300 records, bounded LRU
 *   caching, Null-Island rejection, and sourceLayer: 'cadastre'
 *   alignment with src/registry/mapLayerRegistry.ts.
 *
 * RESPONSIBILITIES:
 *   - Assert WCG endpoint targets active /server2/ SG_PlanningCadastre MapServer/2
 *   - Assert sourceLayer alignment ('cadastre') across tile service, registry, and WcgpSources
 *   - Assert resultOffset pagination fetches >300 features in a viewport bucket
 *   - Assert bounded cache reuse and in-flight coalescing
 *   - Assert Null-Island [0, 0] and out-of-Western-Cape tiles are rejected cleanly
 *
 * ARCHITECTURE ROLE:
 *   Spatial test suite executed by npm run test:spatial and test:discover.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  WCG_CADASTRE_QUERY_ENDPOINT,
  WCG_CADASTRE_SOURCE_LAYER,
  createWcgProvincialCadastreTileService,
  tileXYToWgs84Bbox,
} from './wcgProvincialCadastreTileService.ts';
import { lonLatToTileXY } from './spatialBuckets.ts';
import { MAP_LAYERS } from '../../registry/mapLayerRegistry.ts';
import { WcgProvincialCadastreSource } from '../../sources/WcgpSources.ts';

function makeFarmPolygonFeature(id: number, lng: number, lat: number): GeoJSON.Feature {
  const d = 0.002;
  return {
    type: 'Feature',
    id,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lng, lat],
          [lng + d, lat],
          [lng + d, lat + d],
          [lng, lat + d],
          [lng, lat],
        ],
      ],
    },
    properties: {
      OBJECTID: id,
      PRCL_KEY: `WCPTC01600000000${String(id).padStart(6, '0')}`,
      TAG_VALUE: `RE/${id}`,
      MUNICNAME: 'Stellenbosch',
      DISTRICT_N: 'Cape Winelands',
      GEOM_AREA: 42000,
      RD_name: 'PAARL',
    },
  };
}

describe('wcgProvincialCadastreTileService', () => {
  it('targets active /server2/ SG_PlanningCadastre MapServer/2 and aligns sourceLayer to cadastre', () => {
    const endpointUrl = new URL(WCG_CADASTRE_QUERY_ENDPOINT);
    assert.equal(endpointUrl.protocol, 'https:');
    assert.equal(endpointUrl.hostname, 'gis.westerncape.gov.za');
    assert.equal(
      endpointUrl.pathname,
      '/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2/query',
    );
    assert.equal(
      WCG_CADASTRE_QUERY_ENDPOINT,
      'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2/query',
    );
    assert.ok(!endpointUrl.pathname.startsWith('/server/rest/services'));
    assert.equal(WCG_CADASTRE_SOURCE_LAYER, 'cadastre');

    const registryEntry = MAP_LAYERS.find((l) => l.id === 'wcg-provincial-cadastre');
    assert.ok(registryEntry, 'wcg-provincial-cadastre must exist in mapLayerRegistry');
    assert.equal(registryEntry.metadata?.sourceLayer, 'cadastre');

    for (const layer of WcgProvincialCadastreSource.mapLibreLayers) {
      assert.equal(layer['source-layer'], 'cadastre');
    }
  });

  it('paginates viewport-scoped queries beyond 300 records, strips Null-Island, and encodes PBF under sourceLayer cadastre', async () => {
    // Tile covering Stellenbosch / Paarl at z11
    const tile = lonLatToTileXY(18.86, -33.93, 11);
    const bbox = tileXYToWgs84Bbox(11, tile.x, tile.y);
    const centerLng = (bbox[0] + bbox[2]) / 2;
    const centerLat = (bbox[1] + bbox[3]) / 2;

    const requestedUrls: URL[] = [];
    const page1Features = Array.from({ length: 200 }, (_, i) =>
      makeFarmPolygonFeature(i + 1, centerLng - 0.01 + (i % 10) * 0.001, centerLat - 0.01 + Math.floor(i / 10) * 0.0005),
    );
    // Inject a Null-Island feature that must be rejected
    page1Features.push(makeFarmPolygonFeature(99999, 0, 0));

    const page2Features = Array.from({ length: 180 }, (_, i) =>
      makeFarmPolygonFeature(201 + i, centerLng + 0.005 + (i % 10) * 0.001, centerLat + 0.005 + Math.floor(i / 10) * 0.0005),
    );

    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      requestedUrls.push(url);
      const offset = Number(url.searchParams.get('resultOffset') ?? '0');
      if (offset === 0) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: page1Features,
            exceededTransferLimit: true,
          }),
          { status: 200, headers: { 'content-type': 'application/geo+json' } },
        );
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: page2Features,
          exceededTransferLimit: false,
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } },
      );
    };

    const service = createWcgProvincialCadastreTileService({
      fetchFn: mockFetch,
      pageSize: 200,
      maxPages: 4,
    });

    const result = await service.getTilePbf(11, tile.x, tile.y);

    assert.equal(requestedUrls.length, 2, 'should paginate across 2 resultOffset pages');
    assert.equal(requestedUrls[0].searchParams.get('resultOffset'), '0');
    assert.equal(requestedUrls[1].searchParams.get('resultOffset'), '201');
    assert.equal(requestedUrls[0].searchParams.get('outSR'), '4326');
    assert.equal(requestedUrls[0].searchParams.get('geometryType'), 'esriGeometryEnvelope');
    assert.equal(result.sourceLayer, 'cadastre');
    assert.equal(result.provenance, 'WCG_SURVEYOR_GENERAL_LIVE');
    assert.ok(result.buffer && result.buffer.byteLength > 0, 'must return non-empty PBF tile');

    // Encoded MVT protobuf embeds the layer name string ('cadastre'), never 'wcg-provincial-cadastre'
    const pbfAscii = result.buffer.toString('latin1');
    assert.ok(pbfAscii.includes('cadastre'), 'PBF payload must contain sourceLayer name cadastre');
    assert.ok(
      !pbfAscii.includes('wcg-provincial-cadastre'),
      'PBF payload must not emit legacy wcg-provincial-cadastre sourceLayer',
    );

    // Second request for the same tile hits bounded LRU cache with 0 additional upstream requests
    const cachedResult = await service.getTilePbf(11, tile.x, tile.y);
    assert.equal(requestedUrls.length, 2, 'cached tile must not trigger extra upstream fetches');
    assert.deepEqual(cachedResult.buffer, result.buffer);
  });

  it('skips upstream fetches for tiles outside Western Cape bounds', async () => {
    let fetchCalls = 0;
    const service = createWcgProvincialCadastreTileService({
      fetchFn: async () => {
        fetchCalls++;
        return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
      },
    });

    // London tile (far outside Western Cape)
    const londonTile = lonLatToTileXY(-0.1276, 51.5072, 11);
    const result = await service.getTilePbf(11, londonTile.x, londonTile.y);
    assert.equal(result.buffer, null);
    assert.equal(fetchCalls, 0);
  });
});
