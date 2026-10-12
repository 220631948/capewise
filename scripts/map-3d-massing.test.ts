import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Map3DMassingLayer } from '../src/components/map/3d/Map3DMassingLayer.ts';
import type { BuildingEnvelopeResult } from '../src/components/map/3d/types.ts';

describe('Map3DMassingLayer', () => {
  it('converts building envelope floor plates into MapLibre fill-extrusion GeoJSON features', () => {
    const layerAdapter = new Map3DMassingLayer();
    const mockEnvelope: BuildingEnvelopeResult = {
      parcelId: 'erf_1234',
      zoningCode: 'General Business 1',
      maxHeightMeters: 25.0,
      floorPlates: [
        {
          floorNumber: 1,
          baseHeightMeters: 0,
          topHeightMeters: 4.0,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [18.42, -33.92],
                [18.43, -33.92],
                [18.43, -33.93],
                [18.42, -33.93],
                [18.42, -33.92],
              ],
            ],
          },
        },
        {
          floorNumber: 2,
          baseHeightMeters: 4.0,
          topHeightMeters: 7.0,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [18.421, -33.921],
                [18.429, -33.921],
                [18.429, -33.929],
                [18.421, -33.929],
                [18.421, -33.921],
              ],
            ],
          },
        },
      ],
    };

    const geoJson = layerAdapter.buildExtrusionGeoJson(mockEnvelope);
    assert.equal(geoJson.type, 'FeatureCollection');
    assert.equal(geoJson.features.length, 2);

    const f1 = geoJson.features[0];
    assert.equal(f1.properties?.base_height, 0);
    assert.equal(f1.properties?.height, 4.0);
    assert.equal(f1.properties?.color, '#0284c7'); // Accent base

    const f2 = geoJson.features[1];
    assert.equal(f2.properties?.base_height, 4.0);
    assert.equal(f2.properties?.height, 7.0);
    assert.equal(f2.properties?.color, '#38bdf8'); // Sky upper
  });

  it('manages MapLibre source and layer lifecycle properly', () => {
    const layer = new Map3DMassingLayer();

    const mockLayers: Record<string, any> = {};
    const mockSources: Record<string, any> = {};

    const mockMap = {
      getSource: (id: string) => mockSources[id],
      getLayer: (id: string) => mockLayers[id],
      addSource: (id: string, def: any) => {
        mockSources[id] = { ...def, setData: (d: any) => (mockSources[id].data = d) };
      },
      addLayer: (def: any) => {
        mockLayers[def.id] = def;
      },
      removeLayer: (id: string) => {
        delete mockLayers[id];
      },
      removeSource: (id: string) => {
        delete mockSources[id];
      },
    };

    const mockGeoJson = { type: 'FeatureCollection' as const, features: [] };

    // Initial apply
    layer.applyToMap(mockMap, mockGeoJson);
    assert.ok(mockSources[Map3DMassingLayer.DEFAULT_SOURCE_ID]);
    assert.ok(mockLayers[Map3DMassingLayer.DEFAULT_LAYER_ID]);

    // Removal
    layer.removeFromMap(mockMap);
    assert.equal(mockSources[Map3DMassingLayer.DEFAULT_SOURCE_ID], undefined);
    assert.equal(mockLayers[Map3DMassingLayer.DEFAULT_LAYER_ID], undefined);
  });
});
