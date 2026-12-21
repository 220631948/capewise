/**
 * ============================================================
 * FILE: src/components/map/3d/Map3DMassingLayer.ts
 * PURPOSE:
 *   Adapter converting procedural building envelope polygons and
 *   floor plates into MapLibre GL JS fill-extrusion GeoJSON features.
 * ============================================================
 */

import type { FeatureCollection, Feature } from 'geojson';
import type {
  BuildingEnvelopeResult,
  ExtrusionFeatureProperties,
  Map3DMassingLayerConfig,
} from './types';

export class Map3DMassingLayer {
  static readonly DEFAULT_SOURCE_ID = 'capewise-3d-massing-source';
  static readonly DEFAULT_LAYER_ID = 'capewise-3d-massing-layer';

  private sourceId: string;
  private layerId: string;
  private baseColor: string;
  private upperColor: string;
  private opacity: number;

  constructor(config?: Map3DMassingLayerConfig) {
    this.sourceId = config?.sourceId || Map3DMassingLayer.DEFAULT_SOURCE_ID;
    this.layerId = config?.layerId || Map3DMassingLayer.DEFAULT_LAYER_ID;
    this.baseColor = config?.baseColor || '#0284c7'; // Darker cyan base
    this.upperColor = config?.upperColor || '#38bdf8'; // Sky cyan upper levels
    this.opacity = config?.opacity ?? 0.85;
  }

  buildExtrusionGeoJson(envelope: BuildingEnvelopeResult): FeatureCollection {
    const features: Feature[] = envelope.floorPlates.map((plate) => {
      const isBaseFloor = plate.floorNumber === 1;
      const color = isBaseFloor ? this.baseColor : this.upperColor;

      const properties: ExtrusionFeatureProperties = {
        id: `${envelope.parcelId}-floor-${plate.floorNumber}`,
        floor_number: plate.floorNumber,
        base_height: plate.baseHeightMeters,
        height: plate.topHeightMeters,
        color,
        opacity: this.opacity,
        zoning_code: envelope.zoningCode,
      };

      return {
        type: 'Feature',
        geometry: plate.polygon,
        properties,
      };
    });

    return {
      type: 'FeatureCollection',
      features,
    };
  }

  applyToMap(map: any, geoJson: FeatureCollection): void {
    if (!map || typeof map.getSource !== 'function') return;

    const existingSource = map.getSource(this.sourceId);
    if (existingSource) {
      if (typeof existingSource.setData === 'function') {
        existingSource.setData(geoJson);
      }
      return;
    }

    map.addSource(this.sourceId, {
      type: 'geojson',
      data: geoJson,
    });

    map.addLayer({
      id: this.layerId,
      type: 'fill-extrusion',
      source: this.sourceId,
      paint: {
        'fill-extrusion-color': ['get', 'color'],
        'fill-extrusion-height': ['get', 'height'],
        'fill-extrusion-base': ['get', 'base_height'],
        'fill-extrusion-opacity': ['get', 'opacity'],
      },
    });
  }

  removeFromMap(map: any): void {
    if (!map) return;
    if (typeof map.getLayer === 'function' && map.getLayer(this.layerId)) {
      map.removeLayer(this.layerId);
    }
    if (typeof map.getSource === 'function' && map.getSource(this.sourceId)) {
      map.removeSource(this.sourceId);
    }
  }
}
