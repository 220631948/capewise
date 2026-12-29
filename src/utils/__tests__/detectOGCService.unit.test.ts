/**
 * ============================================================
 * FILE: src/utils/__tests__/detectOGCService.unit.test.ts
 * PURPOSE:
 *   Unit tests for client OGC service detection, DOMParser WMS/WMTS
 *   capabilities parsing, HTTP 200 WMTS fallback with AbortSignal timeouts,
 *   ArcGIS FeatureServer URL normalization, MapSourceContract generation,
 *   and custom source ID assignment / deduplication.
 *
 * RESPONSIBILITIES:
 *   - Verify URL scheme validation (http:/https: only)
 *   - Verify complete MapSourceContract fields for XYZ, VectorTile, WMS, WMTS,
 *     and GeoJSON / FeatureServer sources
 *   - Verify DOMParser XML extraction of layers, versions, styles, and
 *     TileMatrixSet values
 *   - Verify AbortSignal is attached to both WMS and WMTS capability fetches
 *   - Verify registerCustomSource handles missing and duplicate IDs safely
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for src/utils/detectOGCService.ts.
 *
 * KEY ELEMENTS:
 *   - detectOGCService, buildOGCSourceContract, buildGeoJsonSourceContract
 *   - normalizeFeatureServerUrl, validateHttpUrl, registerCustomSource
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - jsdom (provides browser-compatible DOMParser in Node)
 *
 * DATA FLOW:
 *   Input: Mocked fetch responses and XML capability payloads
 *   Output: Assertions on MapSourceContract and helper outputs
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test suite for OGC detection unification.
 * ============================================================
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  detectOGCService,
  buildOGCSourceContract,
  buildGeoJsonSourceContract,
  normalizeFeatureServerUrl,
  validateHttpUrl,
  registerCustomSource,
} from '../detectOGCService';

const originalFetch = globalThis.fetch;
const originalDOMParser = globalThis.DOMParser;

beforeEach(() => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  globalThis.DOMParser = dom.window.DOMParser as unknown as typeof DOMParser;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.DOMParser = originalDOMParser;
});

describe('validateHttpUrl', () => {
  it('accepts http and https URLs and rejects unsafe schemes', () => {
    assert.strictEqual(validateHttpUrl('https://example.com/wms').protocol, 'https:');
    assert.strictEqual(validateHttpUrl('http://localhost:8080/geoserver/wms').protocol, 'http:');

    assert.throws(() => validateHttpUrl('javascript:alert(1)'), /Unsupported URL scheme/i);
    assert.throws(() => validateHttpUrl('file:///etc/passwd'), /Unsupported URL scheme/i);
    assert.throws(() => validateHttpUrl('ftp://example.com/data.geojson'), /Unsupported URL scheme/i);
    assert.throws(() => validateHttpUrl('not-a-url'), /Invalid URL/i);
  });
});

describe('normalizeFeatureServerUrl and buildGeoJsonSourceContract', () => {
  it('appends /query?where=1=1&outFields=*&f=geojson to bare FeatureServer URLs', () => {
    const bare = normalizeFeatureServerUrl('https://services.arcgis.com/org/arcgis/rest/services/Parcels/FeatureServer');
    assert.strictEqual(
      bare,
      'https://services.arcgis.com/org/arcgis/rest/services/Parcels/FeatureServer/query?where=1%3D1&outFields=*&f=geojson',
    );

    const indexed = normalizeFeatureServerUrl('https://services.arcgis.com/org/arcgis/rest/services/Parcels/FeatureServer/0/');
    assert.strictEqual(
      indexed,
      'https://services.arcgis.com/org/arcgis/rest/services/Parcels/FeatureServer/0/query?where=1%3D1&outFields=*&f=geojson',
    );
  });

  it('preserves existing /query path and existing query params', () => {
    const alreadyQueried = 'https://services.arcgis.com/org/arcgis/rest/services/Parcels/FeatureServer/0/query?where=1=1&f=geojson';
    assert.strictEqual(normalizeFeatureServerUrl(alreadyQueried), alreadyQueried);
  });

  it('builds a complete MapSourceContract for FeatureServer URLs', () => {
    const contract = buildGeoJsonSourceContract(
      'https://services.arcgis.com/org/arcgis/rest/services/Parcels/FeatureServer/0',
      { label: 'Municipal Parcels' },
    );
    assert.ok(contract.id.length > 0);
    assert.strictEqual(contract.label, 'Municipal Parcels');
    assert.strictEqual(contract.isRenderable, true);
    assert.strictEqual(contract.status, 'live');
    assert.strictEqual(contract.health, 'healthy');
    assert.strictEqual(contract.mapLibreSource.type, 'geojson');
    assert.ok(contract.mapLibreSource.data.includes('/FeatureServer/0/query?'));
    assert.strictEqual(contract.mapLibreLayers.length, 3);
    assert.strictEqual(contract.mapLibreLayers[0].source, contract.id);
  });
});

describe('detectOGCService — XYZ Raster and VectorTile', () => {
  it('returns complete MapSourceContract objects with distinct IDs for XYZ raster and vector tiles', async () => {
    const raster1 = await detectOGCService('https://tiles.example.com/ortho/{z}/{x}/{y}.png');
    const raster2 = await detectOGCService('https://tiles.example.com/topo/{z}/{x}/{y}.png');
    const vector = await detectOGCService('https://tiles.example.com/cadastre/{z}/{x}/{y}.pbf');

    assert.ok(raster1 && raster2 && vector);
    assert.notStrictEqual(raster1.id, raster2.id);

    assert.strictEqual(raster1.type, 'RasterTile');
    assert.strictEqual(raster1.isRenderable, true);
    assert.strictEqual(raster1.status, 'live');
    assert.strictEqual(raster1.health, 'healthy');
    assert.strictEqual(raster1.mapLibreSource.type, 'raster');
    assert.strictEqual(raster1.mapLibreLayers.length, 1);
    assert.strictEqual(raster1.mapLibreLayers[0].type, 'raster');
    assert.strictEqual(raster1.mapLibreLayers[0].source, raster1.id);

    assert.strictEqual(vector.type, 'VectorTile');
    assert.strictEqual(vector.isRenderable, true);
    assert.strictEqual(vector.mapLibreSource.type, 'vector');
    assert.strictEqual(vector.mapLibreLayers.length, 3);
    assert.strictEqual(vector.mapLibreLayers[0]['source-layer'], 'cadastre');
  });
});

describe('detectOGCService — WMS capabilities DOMParser', () => {
  it('parses WMS 1.3.0 capabilities XML via DOMParser and supports sub-layer selection', async () => {
    const wmsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <WMS_Capabilities version="1.3.0" xmlns="http://www.opengis.net/wms">
        <Service>
          <Name>WMS</Name>
          <Title>Cape Town Municipal WMS</Title>
        </Service>
        <Capability>
          <Layer>
            <Title>Root Container</Title>
            <Layer queryable="1">
              <Name>coct:zoning</Name>
              <Title>Base Zoning</Title>
              <Style><Name>zoning_default</Name></Style>
            </Layer>
            <Layer queryable="1">
              <Name>coct:floodlines</Name>
              <Title>1:100yr Floodlines</Title>
              <Style><Name>flood_blue</Name></Style>
            </Layer>
          </Layer>
        </Capability>
      </WMS_Capabilities>`;

    const seenSignals: unknown[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seenSignals.push(init?.signal);
      return new Response(wmsXml, { status: 200, headers: { 'Content-Type': 'application/xml' } });
    }) as typeof fetch;

    const detected = await detectOGCService('https://gis.capetown.gov.za/geoserver/wms');
    assert.ok(detected);
    assert.strictEqual(seenSignals.length, 1);
    assert.ok(seenSignals[0] instanceof AbortSignal, 'WMS probe must pass AbortSignal');

    assert.strictEqual(detected.type, 'WMS');
    assert.strictEqual(detected.isRenderable, true);
    assert.strictEqual(detected.status, 'live');
    assert.strictEqual(detected.health, 'healthy');
    assert.deepStrictEqual(detected.layers, ['coct:zoning', 'coct:floodlines']);
    assert.strictEqual(detected.selectedLayer, 'coct:zoning');
    assert.strictEqual(detected.wmsVersion, '1.3.0');
    assert.ok(detected.mapLibreSource.tiles[0].includes('version=1.3.0'));
    assert.ok(detected.mapLibreSource.tiles[0].includes('crs=EPSG:3857'));
    assert.ok(detected.mapLibreSource.tiles[0].includes('layers=coct%3Azoning'));
    assert.ok(detected.mapLibreSource.tiles[0].includes('styles=zoning_default'));
    assert.strictEqual(detected.mapLibreLayers.length, 1);

    const switched = buildOGCSourceContract(detected, {
      selectedLayer: 'coct:floodlines',
      label: 'Flood Hazard Overlay',
    });
    assert.strictEqual(switched.label, 'Flood Hazard Overlay');
    assert.strictEqual(switched.selectedLayer, 'coct:floodlines');
    assert.ok(switched.mapLibreSource.tiles[0].includes('layers=coct%3Afloodlines'));
    assert.ok(switched.mapLibreSource.tiles[0].includes('styles=flood_blue'));
  });
});

describe('detectOGCService — WMTS fallback on HTTP 200 non-WMS XML', () => {
  it('falls back to WMTS with AbortSignal when WMS probe returns HTTP 200 non-WMS XML', async () => {
    const nonWmsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <ServiceExceptionReport version="1.1.1">
        <ServiceException>WMS not enabled on this endpoint</ServiceException>
      </ServiceExceptionReport>`;

    const wmtsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Capabilities xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1" version="1.0.0">
        <Contents>
          <Layer>
            <ows:Title>Aerial Imagery 2025</ows:Title>
            <ows:Identifier>aerial_2025</ows:Identifier>
            <Style isDefault="true">
              <ows:Identifier>natural</ows:Identifier>
            </Style>
            <Format>image/jpeg</Format>
            <Format>image/png</Format>
            <TileMatrixSetLink>
              <TileMatrixSet>EPSG:4326</TileMatrixSet>
            </TileMatrixSetLink>
            <TileMatrixSetLink>
              <TileMatrixSet>WebMercatorQuad</TileMatrixSet>
            </TileMatrixSetLink>
          </Layer>
          <Layer>
            <ows:Title>Hillshade</ows:Title>
            <ows:Identifier>hillshade_wc</ows:Identifier>
            <Style isDefault="true">
              <ows:Identifier>gray</ows:Identifier>
            </Style>
            <Format>image/png</Format>
            <TileMatrixSetLink>
              <TileMatrixSet>EPSG:3857</TileMatrixSet>
            </TileMatrixSetLink>
          </Layer>
          <TileMatrixSet>
            <ows:Identifier>WebMercatorQuad</ows:Identifier>
          </TileMatrixSet>
        </Contents>
      </Capabilities>`;

    const calls: Array<{ url: string; hasSignal: boolean }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      calls.push({ url: urlStr, hasSignal: init?.signal instanceof AbortSignal });
      if (urlStr.includes('service=WMS')) {
        return new Response(nonWmsXml, { status: 200, headers: { 'Content-Type': 'application/xml' } });
      }
      return new Response(wmtsXml, { status: 200, headers: { 'Content-Type': 'application/xml' } });
    }) as typeof fetch;

    const detected = await detectOGCService('https://tiles.westerncape.gov.za/wmts');
    assert.ok(detected);
    assert.strictEqual(calls.length, 2, 'Should probe WMS then fall back to WMTS on HTTP 200 non-WMS XML');
    assert.strictEqual(calls[0].hasSignal, true, 'WMS probe must include AbortSignal');
    assert.strictEqual(calls[1].hasSignal, true, 'WMTS fallback probe must include AbortSignal');

    assert.strictEqual(detected.type, 'WMTS');
    assert.strictEqual(detected.isRenderable, true);
    assert.deepStrictEqual(detected.layers, ['aerial_2025', 'hillshade_wc']);
    assert.strictEqual(detected.selectedLayer, 'aerial_2025');
    assert.ok(detected.mapLibreSource.tiles[0].includes('layer=aerial_2025'));
    assert.ok(detected.mapLibreSource.tiles[0].includes('style=natural'));
    assert.ok(detected.mapLibreSource.tiles[0].includes('tilematrixset=WebMercatorQuad'));
    assert.ok(detected.mapLibreSource.tiles[0].includes('format=image%2Fpng'));

    const switched = buildOGCSourceContract(detected, { selectedLayer: 'hillshade_wc' });
    assert.ok(switched.mapLibreSource.tiles[0].includes('layer=hillshade_wc'));
    assert.ok(switched.mapLibreSource.tiles[0].includes('style=gray'));
    assert.ok(switched.mapLibreSource.tiles[0].includes('tilematrixset=EPSG%3A3857'));
  });
});

describe('registerCustomSource', () => {
  it('assigns distinct IDs when missing and deduplicates matching IDs', () => {
    type TestSource = { id?: string | null; label: string };
    const empty: TestSource[] = [];
    const first = registerCustomSource<TestSource>(empty, { label: 'Layer A' });
    assert.strictEqual(first.sources.length, 1);
    assert.ok(first.addedId);

    const second = registerCustomSource<TestSource>(first.sources, { label: 'Layer B' });
    assert.strictEqual(second.sources.length, 2);
    assert.ok(second.addedId);
    assert.notStrictEqual(first.addedId, second.addedId);

    const duplicate = registerCustomSource<TestSource>(second.sources, { id: first.addedId, label: 'Duplicate A' });
    assert.strictEqual(duplicate.sources.length, 2);
    assert.strictEqual(duplicate.addedId, first.addedId);

    const rejected = registerCustomSource<TestSource>(second.sources, null);
    assert.strictEqual(rejected.sources.length, 2);
    assert.strictEqual(rejected.addedId, null);
  });
});
