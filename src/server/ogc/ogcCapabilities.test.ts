/**
 * ============================================================
 * FILE: src/server/ogc/ogcCapabilities.test.ts
 * PURPOSE:
 *   Unit tests for XML capability parsing (WMS 1.1.1/1.3.0, WMTS 1.0.0,
 *   WFS 2.0.0), ArcGIS FeatureServer normalization, XYZ/VectorTile
 *   classification, and XXE entity safety.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseWmsCapabilitiesXml,
  parseWmtsCapabilitiesXml,
  parseWfsCapabilitiesXml,
  parseFeatureServerMetadata,
  normalizeFeatureServerQueryUrl,
  classifyDirectTileOrGeoJsonUrl,
} from './ogcCapabilities.ts';

const SAMPLE_WMS_130 = `<?xml version="1.0" encoding="UTF-8"?>
<WMS_Capabilities version="1.3.0" xmlns="http://www.opengis.net/wms">
  <Service>
    <Title>Municipal Cadastre WMS</Title>
  </Service>
  <Capability>
    <Request>
      <GetMap>
        <Format>image/png</Format>
        <Format>image/jpeg</Format>
      </GetMap>
    </Request>
    <Layer>
      <Title>Root Container</Title>
      <CRS>EPSG:3857</CRS>
      <CRS>EPSG:4326</CRS>
      <Layer>
        <Name>coct:zoning</Name>
        <Title>Zoning Scheme</Title>
        <Abstract>Base zoning polygons</Abstract>
        <Style><Name>default</Name></Style>
        <Style><Name>pastel</Name></Style>
      </Layer>
      <Layer>
        <Name>coct:parcels</Name>
        <Title>Land Parcels</Title>
      </Layer>
    </Layer>
  </Capability>
</WMS_Capabilities>`;

const SAMPLE_WMTS_100 = `<?xml version="1.0" encoding="UTF-8"?>
<Capabilities version="1.0.0" xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1">
  <ows:ServiceIdentification>
    <ows:Title>Provincial Aerial WMTS</ows:Title>
  </ows:ServiceIdentification>
  <Contents>
    <Layer>
      <ows:Identifier>aerial_2025</ows:Identifier>
      <ows:Title>2025 Aerial Imagery</ows:Title>
      <Style><ows:Identifier>default</ows:Identifier></Style>
      <Format>image/jpeg</Format>
      <TileMatrixSetLink>
        <TileMatrixSet>GoogleMapsCompatible</TileMatrixSet>
      </TileMatrixSetLink>
    </Layer>
    <TileMatrixSet>
      <ows:Identifier>GoogleMapsCompatible</ows:Identifier>
      <ows:SupportedCRS>urn:ogc:def:crs:EPSG::3857</ows:SupportedCRS>
    </TileMatrixSet>
  </Contents>
</Capabilities>`;

const SAMPLE_WFS_200 = `<?xml version="1.0" encoding="UTF-8"?>
<wfs:WFS_Capabilities version="2.0.0" xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:ows="http://www.opengis.net/ows/1.1">
  <ows:ServiceIdentification>
    <ows:Title>Municipal WFS</ows:Title>
  </ows:ServiceIdentification>
  <wfs:FeatureTypeList>
    <wfs:FeatureType>
      <wfs:Name>mun:hydrants</wfs:Name>
      <wfs:Title>Fire Hydrants</wfs:Title>
      <wfs:DefaultCRS>urn:ogc:def:crs:EPSG::4326</wfs:DefaultCRS>
      <wfs:OutputFormats>
        <wfs:Format>application/json</wfs:Format>
      </wfs:OutputFormats>
    </wfs:FeatureType>
  </wfs:FeatureTypeList>
</wfs:WFS_Capabilities>`;

describe('ogcCapabilities — XML parsing', () => {
  it('parses WMS 1.3.0 sub-layers, inherited CRS, styles, and skips unnamed root container', () => {
    const result = parseWmsCapabilitiesXml(SAMPLE_WMS_130, 'https://gis.example.org/wms', true);
    assert.ok(result);
    assert.equal(result.serviceType, 'WMS');
    assert.equal(result.version, '1.3.0');
    assert.equal(result.title, 'Municipal Cadastre WMS');
    assert.equal(result.requiresProxy, true);
    assert.equal(result.layers.length, 2);
    assert.equal(result.layers[0].name, 'coct:zoning');
    assert.deepEqual(result.layers[0].styles, ['default', 'pastel']);
    assert.deepEqual(result.layers[0].crs, ['EPSG:3857', 'EPSG:4326']);
    assert.deepEqual(result.layers[0].formats, ['image/png', 'image/jpeg']);
  });

  it('parses WMTS 1.0.0 layers, tile matrix sets, and CRS', () => {
    const result = parseWmtsCapabilitiesXml(SAMPLE_WMTS_100, 'https://gis.example.org/wmts', false);
    assert.ok(result);
    assert.equal(result.serviceType, 'WMTS');
    assert.equal(result.title, 'Provincial Aerial WMTS');
    assert.equal(result.layers.length, 1);
    assert.equal(result.layers[0].name, 'aerial_2025');
    assert.deepEqual(result.layers[0].tileMatrixSets, ['GoogleMapsCompatible']);
    assert.deepEqual(result.layers[0].crs, ['urn:ogc:def:crs:EPSG::3857']);
    assert.deepEqual(result.layers[0].formats, ['image/jpeg']);
  });

  it('parses WFS 2.0.0 feature types', () => {
    const result = parseWfsCapabilitiesXml(SAMPLE_WFS_200, 'https://gis.example.org/wfs', true);
    assert.ok(result);
    assert.equal(result.serviceType, 'WFS');
    assert.equal(result.version, '2.0.0');
    assert.equal(result.layers.length, 1);
    assert.equal(result.layers[0].name, 'mun:hydrants');
    assert.equal(result.layers[0].title, 'Fire Hydrants');
  });

  it('does not expand XML entities (XXE-safe)', () => {
    const xxeXml = `<?xml version="1.0"?>
<!DOCTYPE foo [ <!ENTITY xxe "SECRET_DATA"> ]>
<WMS_Capabilities version="1.3.0">
  <Service><Title>&xxe;</Title></Service>
  <Capability><Layer><Name>test</Name><Title>&xxe;</Title></Layer></Capability>
</WMS_Capabilities>`;
    const result = parseWmsCapabilitiesXml(xxeXml, 'https://gis.example.org/wms', false);
    assert.ok(result);
    assert.notEqual(result.title, 'SECRET_DATA');
    assert.notEqual(result.layers[0]?.title, 'SECRET_DATA');
  });
});

describe('ogcCapabilities — FeatureServer & direct URL classification', () => {
  it('normalizes bare /FeatureServer and /FeatureServer/0 URLs to GeoJSON query URLs', () => {
    assert.equal(
      normalizeFeatureServerQueryUrl('https://services.example.org/arcgis/rest/services/Zoning/FeatureServer'),
      'https://services.example.org/arcgis/rest/services/Zoning/FeatureServer/0/query?where=1=1&outFields=*&f=geojson',
    );
    assert.equal(
      normalizeFeatureServerQueryUrl('https://services.example.org/arcgis/rest/services/Zoning/FeatureServer/2'),
      'https://services.example.org/arcgis/rest/services/Zoning/FeatureServer/2/query?where=1=1&outFields=*&f=geojson',
    );
  });

  it('parses ArcGIS FeatureServer service metadata JSON', () => {
    const parsed = parseFeatureServerMetadata(
      {
        currentVersion: 11.2,
        serviceDescription: 'Municipal Parcels',
        layers: [
          { id: 0, name: 'Parcels' },
          { id: 1, name: 'Servitudes' },
        ],
      },
      'https://services.example.org/arcgis/rest/services/Parcels/FeatureServer',
      true,
    );
    assert.ok(parsed);
    assert.equal(parsed.serviceType, 'FeatureServer');
    assert.equal(parsed.layers.length, 2);
    assert.equal(
      parsed.layers[1].queryUrl,
      'https://services.example.org/arcgis/rest/services/Parcels/FeatureServer/1/query?where=1=1&outFields=*&f=geojson',
    );
  });

  it('classifies XYZ RasterTile, VectorTile, and direct GeoJSON URLs', () => {
    assert.equal(
      classifyDirectTileOrGeoJsonUrl('https://tiles.example.org/{z}/{x}/{y}.png')?.serviceType,
      'RasterTile',
    );
    assert.equal(
      classifyDirectTileOrGeoJsonUrl('https://tiles.example.org/{z}/{x}/{y}.pbf')?.serviceType,
      'VectorTile',
    );
    assert.equal(
      classifyDirectTileOrGeoJsonUrl('https://data.example.org/parcels.geojson')?.serviceType,
      'GeoJSON',
    );
  });
});
