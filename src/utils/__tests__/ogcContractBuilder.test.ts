/**
 * ============================================================
 * FILE: src/utils/__tests__/ogcContractBuilder.test.ts
 * PURPOSE:
 *   Unit tests verifying MapSourceContract generation for WMS, WMTS,
 *   WFS, RasterTile, VectorTile, ArcGIS FeatureServer normalization,
 *   and proxy URL template token preservation.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExternalLayerContract,
  buildOgcProxyUrl,
  normalizeClientFeatureServerUrl,
} from '../ogcContractBuilder';

describe('ogcContractBuilder', () => {
  it('preserves MapLibre template tokens unencoded inside /api/ogc/proxy URLs', () => {
    const proxied = buildOgcProxyUrl(
      'https://gis.example.org/wms?service=WMS&request=GetMap&bbox={bbox-epsg-3857}',
      { layerId: 'ext-wms-1' },
    );
    assert.ok(proxied.startsWith('/api/ogc/proxy?url='));
    assert.ok(proxied.includes('{bbox-epsg-3857}'), 'bbox token must remain unencoded');
    assert.ok(proxied.includes('&layerId=ext-wms-1'));

    const xyzProxied = buildOgcProxyUrl('https://tiles.example.org/{z}/{x}/{y}.png');
    assert.ok(xyzProxied.includes('{z}'));
    assert.ok(xyzProxied.includes('{x}'));
    assert.ok(xyzProxied.includes('{y}'));
  });

  it('builds complete renderable MapSourceContract for WMS 1.3.0 with proxy enabled', () => {
    const contract = buildExternalLayerContract({
      label: 'Municipal Zoning',
      serviceType: 'WMS',
      sourceUrl: 'https://gis.example.org/wms',
      version: '1.3.0',
      selectedLayer: 'coct:zoning',
      selectedStyle: 'pastel',
      useProxy: true,
    });

    assert.ok(contract.id.startsWith('ext-municipal-zoning-'));
    assert.equal(contract.isRenderable, true);
    assert.equal(contract.mapLibreSource.type, 'raster');
    assert.equal(contract.mapLibreLayers.length, 1);
    assert.equal(contract.mapLibreLayers[0].type, 'raster');
    const tileUrl = contract.mapLibreSource.tiles[0] as string;
    assert.ok(tileUrl.startsWith('/api/ogc/proxy?url='));
    assert.ok(tileUrl.includes('crs%3DEPSG%3A3857'));
    assert.ok(tileUrl.includes('{bbox-epsg-3857}'));
  });

  it('normalizes bare ArcGIS /FeatureServer URLs to GeoJSON query contracts with polygon/line/point layers', () => {
    assert.equal(
      normalizeClientFeatureServerUrl('https://services.example.org/Map/FeatureServer'),
      'https://services.example.org/Map/FeatureServer/0/query?where=1=1&outFields=*&f=geojson',
    );

    const contract = buildExternalLayerContract({
      label: 'City Parcels',
      serviceType: 'FeatureServer',
      sourceUrl: 'https://services.example.org/Map/FeatureServer',
      selectedLayer: '3',
      useProxy: false,
    });

    assert.equal(contract.isRenderable, true);
    assert.equal(contract.isQueryable, true);
    assert.equal(contract.mapLibreSource.type, 'geojson');
    assert.equal(
      contract.mapLibreSource.data,
      'https://services.example.org/Map/FeatureServer/3/query?where=1=1&outFields=*&f=geojson',
    );
    assert.equal(contract.mapLibreLayers.length, 3);
  });

  it('builds complete contracts for WMTS, WFS, and VectorTile services', () => {
    const wmts = buildExternalLayerContract({
      label: 'Aerial 2025',
      serviceType: 'WMTS',
      sourceUrl: 'https://gis.example.org/wmts',
      selectedLayer: 'ortho',
      selectedStyle: 'default',
      selectedTileMatrixSet: 'GoogleMapsCompatible',
      useProxy: true,
    });
    assert.equal(wmts.isRenderable, true);
    assert.equal(wmts.mapLibreSource.type, 'raster');
    assert.ok((wmts.mapLibreSource.tiles[0] as string).includes('GoogleMapsCompatible'));

    const wfs = buildExternalLayerContract({
      label: 'Hydrants',
      serviceType: 'WFS',
      sourceUrl: 'https://gis.example.org/wfs',
      version: '2.0.0',
      selectedLayer: 'mun:hydrants',
      useProxy: true,
    });
    assert.equal(wfs.isRenderable, true);
    assert.equal(wfs.mapLibreSource.type, 'geojson');
    assert.equal(wfs.mapLibreLayers.length, 3);

    const vt = buildExternalLayerContract({
      label: 'Buildings MVT',
      serviceType: 'VectorTile',
      sourceUrl: 'https://tiles.example.org/{z}/{x}/{y}.pbf',
      selectedLayer: 'buildings',
      useProxy: false,
    });
    assert.equal(vt.isRenderable, true);
    assert.equal(vt.mapLibreSource.type, 'vector');
    assert.equal(vt.mapLibreLayers.length, 2);
  });
});
