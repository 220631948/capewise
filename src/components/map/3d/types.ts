/**
 * ============================================================
 * FILE: src/components/map/3d/types.ts
 * PURPOSE:
 *   Type definitions for MapLibre 3D Massing Extrusion Layers,
 *   building envelopes, and scenario simulation HUD.
 * ============================================================
 */

import type { FeatureCollection, Polygon, MultiPolygon } from 'geojson';

export interface FloorPlateItem {
  floorNumber: number;
  baseHeightMeters: number;
  topHeightMeters: number;
  polygon: Polygon | MultiPolygon;
}

export interface BuildingEnvelopeResult {
  parcelId: string;
  zoningCode: string;
  maxHeightMeters: number;
  floorPlates: FloorPlateItem[];
  buildablePolygon?: Polygon | MultiPolygon | null;
  coverageRatio?: number;
  maxBulkM2?: number;
  maxStoreys?: number;
}

export interface ExtrusionFeatureProperties {
  id: string;
  floor_number: number;
  base_height: number;
  height: number;
  color: string;
  opacity: number;
  zoning_code: string;
}

export interface Map3DMassingLayerConfig {
  sourceId?: string;
  layerId?: string;
  baseColor?: string;
  upperColor?: string;
  opacity?: number;
}
