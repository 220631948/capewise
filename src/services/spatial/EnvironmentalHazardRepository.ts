/**
 * ============================================================
 * FILE: src/services/spatial/EnvironmentalHazardRepository.ts
 * PURPOSE:
 *   In-memory spatial repository adapter wrapping promulgated
 *   City of Cape Town and Western Cape Government environmental hazard zones.
 *
 * RESPONSIBILITIES:
 *   - Provide fast access to promulgated flood and coastal setback features
 *   - Support bounding box candidate filtering
 *   - Export GeoJSON FeatureCollection for mapping and export pipelines
 * ============================================================
 */

import type { FeatureCollection, Polygon } from 'geojson';
import { COCT_ENVIRONMENTAL_HAZARDS } from '@/data/coctEnvironmentalHazards';
import type { HazardZoneFeature, HazardZoneProperties } from '@/types/environmentalHazard';

export class EnvironmentalHazardRepository {
  private static instance: EnvironmentalHazardRepository;
  private readonly data: FeatureCollection<Polygon, HazardZoneProperties>;

  constructor(
    seedData: FeatureCollection<Polygon, HazardZoneProperties> = COCT_ENVIRONMENTAL_HAZARDS
  ) {
    this.data = seedData;
  }

  public static getInstance(): EnvironmentalHazardRepository {
    if (!EnvironmentalHazardRepository.instance) {
      EnvironmentalHazardRepository.instance = new EnvironmentalHazardRepository();
    }
    return EnvironmentalHazardRepository.instance;
  }

  public getAllHazards(): HazardZoneFeature[] {
    return this.data.features;
  }

  public getHazardById(id: string): HazardZoneFeature | undefined {
    return this.data.features.find((f) => f.properties.hazardId === id || f.id === id);
  }

  public getFeatureCollection(): FeatureCollection<Polygon, HazardZoneProperties> {
    return this.data;
  }

  public findCandidates(bbox: [number, number, number, number]): HazardZoneFeature[] {
    const [minX, minY, maxX, maxY] = bbox;
    return this.data.features.filter((f) => {
      // Simple coordinate envelope check
      const coords = f.geometry.coordinates[0];
      let fMinX = Infinity;
      let fMinY = Infinity;
      let fMaxX = -Infinity;
      let fMaxY = -Infinity;

      for (const [x, y] of coords) {
        if (x < fMinX) fMinX = x;
        if (y < fMinY) fMinY = y;
        if (x > fMaxX) fMaxX = x;
        if (y > fMaxY) fMaxY = y;
      }

      // Check overlap
      return fMinX <= maxX && fMaxX >= minX && fMinY <= maxY && fMaxY >= minY;
    });
  }
}
