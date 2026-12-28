/**
 * ============================================================
 * FILE: src/services/spatial/EnvironmentalHazardRepository.ts
 * PURPOSE:
 *   Spatial repository adapter for promulgated City of Cape Town and
 *   Western Cape Government environmental hazard zones, supporting
 *   PostGIS (public.planning_environmental_hazard_zones and
 *   public.evaluate_parcel_environmental_hazards) as well as bounded
 *   in-memory GeoJSON collections for offline/client evaluation.
 *
 * RESPONSIBILITIES:
 *   - Query PostGIS table public.planning_environmental_hazard_zones and
 *     function public.evaluate_parcel_environmental_hazards when configured
 *   - Fail closed (unconfigured / empty) whenever PostGIS is unconfigured,
 *     unreachable, or returns zero hazard rows
 *   - Provide fast access to promulgated flood and coastal setback features
 *   - Support bounding box candidate filtering
 *   - Export GeoJSON FeatureCollection for mapping and export pipelines
 * ============================================================
 */

import type { FeatureCollection, Polygon } from 'geojson';
import {
  COCT_ENVIRONMENTAL_HAZARDS,
} from '@/data/coctEnvironmentalHazards';
import type {
  EnvironmentalHazardVerdict,
  HazardCategory,
  HazardType,
  HazardZoneFeature,
  HazardZoneProperties,
} from '@/types/environmentalHazard';

export interface PostGISHazardZoneRow {
  id: string;
  hazard_type: string;
  recurrence_interval: number | null;
  watercourse_or_reach: string;
  source_authority: string;
  gazette_ref: string;
  regulatory_notice: string;
  effective_date: string | Date | null;
  geom_json: string | Polygon;
}

export interface PostGISEvaluationRow {
  verdict: EnvironmentalHazardVerdict;
  hazard_id: string | null;
  hazard_type: HazardType | null;
  recurrence_interval: number | null;
  watercourse_or_reach: string | null;
  source_authority: string | null;
  distance_meters: number | null;
  development_restricted: boolean;
  statutory_notice: string | null;
}

export interface PostGISHazardAdapter {
  isConfigured(): boolean;
  queryHazardZones(): Promise<PostGISHazardZoneRow[]>;
  evaluateCoordinate(lng: number, lat: number): Promise<PostGISEvaluationRow | null>;
}

export interface EnvironmentalHazardRepositoryOptions {
  postgisAdapter?: PostGISHazardAdapter | null;
}

const VALID_HAZARD_TYPES = new Set<HazardType>([
  'flood_1_50',
  'flood_1_100',
  'coastal_setback_25yr',
  'coastal_setback_100yr',
  'hwm_buffer_100m',
]);

function categoryForHazardType(hazardType: HazardType): HazardCategory {
  if (hazardType === 'flood_1_50' || hazardType === 'flood_1_100') {
    return 'RIVERINE_FLOOD';
  }
  if (hazardType === 'hwm_buffer_100m') {
    return 'HIGH_WATER_MARK';
  }
  return 'COASTAL_SETBACK';
}

function normalizeSourceAuthority(
  raw: string
): HazardZoneProperties['sourceAuthority'] {
  if (raw === 'Western Cape Government') return 'Western Cape Government';
  if (raw === 'Department of Water and Sanitation') {
    return 'Department of Water and Sanitation';
  }
  return 'City of Cape Town';
}

function rowToHazardFeature(row: PostGISHazardZoneRow): HazardZoneFeature | null {
  if (!VALID_HAZARD_TYPES.has(row.hazard_type as HazardType)) {
    return null;
  }
  const hazardType = row.hazard_type as HazardType;
  let geometry: Polygon;
  try {
    geometry =
      typeof row.geom_json === 'string'
        ? (JSON.parse(row.geom_json) as Polygon)
        : row.geom_json;
  } catch {
    return null;
  }

  if (!geometry || geometry.type !== 'Polygon' || !Array.isArray(geometry.coordinates)) {
    return null;
  }

  const effectiveDate =
    row.effective_date instanceof Date
      ? row.effective_date.toISOString().slice(0, 10)
      : String(row.effective_date ?? '');

  return {
    type: 'Feature',
    id: row.id,
    properties: {
      hazardId: row.id,
      hazardType,
      category: categoryForHazardType(hazardType),
      recurrenceIntervalYears:
        typeof row.recurrence_interval === 'number' ? row.recurrence_interval : null,
      watercourseOrReach: row.watercourse_or_reach,
      sourceAuthority: normalizeSourceAuthority(row.source_authority),
      gazetteRef: row.gazette_ref,
      regulatoryNotice: row.regulatory_notice,
      effectiveDate,
      developmentRestricted: hazardType !== 'hwm_buffer_100m',
    },
    geometry,
  };
}

export class EnvironmentalHazardRepository {
  private static instance: EnvironmentalHazardRepository;
  private static registeredPostGISAdapter: PostGISHazardAdapter | null = null;
  private data: FeatureCollection<Polygon, HazardZoneProperties> | null;
  private readonly postgisAdapter: PostGISHazardAdapter | null;

  constructor(
    seedData: FeatureCollection<Polygon, HazardZoneProperties> | null = COCT_ENVIRONMENTAL_HAZARDS,
    options?: EnvironmentalHazardRepositoryOptions
  ) {
    this.data = seedData;
    this.postgisAdapter = options?.postgisAdapter ?? null;
  }

  public static registerPostGISAdapter(adapter: PostGISHazardAdapter | null): void {
    EnvironmentalHazardRepository.registeredPostGISAdapter = adapter;
  }

  public static getInstance(): EnvironmentalHazardRepository {
    if (!EnvironmentalHazardRepository.instance) {
      EnvironmentalHazardRepository.instance = new EnvironmentalHazardRepository();
    }
    return EnvironmentalHazardRepository.instance;
  }

  private resolvePostGISAdapter(): PostGISHazardAdapter | null {
    return this.postgisAdapter ?? EnvironmentalHazardRepository.registeredPostGISAdapter;
  }

  /**
   * True when this repository has at least one loaded hazard feature available
   * for synchronous evaluation. Empty or null repositories fail closed.
   */
  public isConfigured(): boolean {
    return Boolean(this.data && Array.isArray(this.data.features) && this.data.features.length > 0);
  }

  /**
   * True when a PostGIS adapter is registered/injected and reports configured.
   */
  public isPostGISConfigured(): boolean {
    const adapter = this.resolvePostGISAdapter();
    return Boolean(adapter && adapter.isConfigured());
  }

  /**
   * Queries public.planning_environmental_hazard_zones via PostGIS.
   * Returns null whenever PostGIS is unconfigured, unreachable, or returns zero rows.
   */
  public async queryPostGISHazards(): Promise<HazardZoneFeature[] | null> {
    const adapter = this.resolvePostGISAdapter();
    if (!adapter || !adapter.isConfigured()) {
      return null;
    }

    try {
      const rows = await adapter.queryHazardZones();
      if (!Array.isArray(rows) || rows.length === 0) {
        return null;
      }

      const features: HazardZoneFeature[] = [];
      for (const row of rows) {
        const parsed = rowToHazardFeature(row);
        if (parsed) features.push(parsed);
      }

      if (features.length === 0) {
        return null;
      }

      this.data = {
        type: 'FeatureCollection',
        features,
      };
      return features;
    } catch {
      return null;
    }
  }

  /**
   * Executes public.evaluate_parcel_environmental_hazards(lng, lat) via PostGIS.
   * Returns null whenever PostGIS is unconfigured, unreachable, or returns zero rows.
   */
  public async evaluateCoordinateViaPostGIS(
    lng: number,
    lat: number
  ): Promise<PostGISEvaluationRow | null> {
    const adapter = this.resolvePostGISAdapter();
    if (!adapter || !adapter.isConfigured()) {
      return null;
    }

    try {
      const row = await adapter.evaluateCoordinate(lng, lat);
      return row ?? null;
    } catch {
      return null;
    }
  }

  public getAllHazards(): HazardZoneFeature[] {
    return this.data?.features ?? [];
  }

  public getHazardById(id: string): HazardZoneFeature | undefined {
    return (this.data?.features ?? []).find((f) => f.properties.hazardId === id || f.id === id);
  }

  public getFeatureCollection(): FeatureCollection<Polygon, HazardZoneProperties> {
    return (
      this.data ?? {
        type: 'FeatureCollection',
        features: [],
      }
    );
  }

  public findCandidates(bbox: [number, number, number, number]): HazardZoneFeature[] {
    const [minX, minY, maxX, maxY] = bbox;
    return (this.data?.features ?? []).filter((f) => {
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
