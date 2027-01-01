/**
 * ============================================================
 * FILE: src/services/spatial/EnvironmentalHazardRepository.ts
 * PURPOSE:
 *   Dual-mode spatial repository adapter for promulgated City of Cape Town
 *   and Western Cape Government environmental hazard zones. Supports
 *   authoritative PostGIS server queries against
 *   `public.planning_environmental_hazard_zones` via
 *   `public.evaluate_parcel_environmental_hazards(p_lng, p_lat)` while
 *   retaining the synchronous in-memory `COCT_ENVIRONMENTAL_HAZARDS` seed
 *   adapter for instant client-side screening and explicit offline fallback.
 *
 * RESPONSIBILITIES:
 *   - Provide fast synchronous access to promulgated flood and coastal setback seed features
 *   - Support bounding box candidate filtering and GeoJSON FeatureCollection export
 *   - Execute async PostGIS queries on the server when a database pool or executor is configured
 *   - Surface explicit error outcomes on PostGIS failure so callers degrade fail-closed to UNKNOWN
 *   - Attach dataset provenance metadata to every query mode
 * ============================================================
 */

import type { FeatureCollection, Polygon } from 'geojson';
import {
  COCT_ENVIRONMENTAL_HAZARDS,
} from '@/data/coctEnvironmentalHazards';
import type {
  EnvironmentalHazardDatasetProvenance,
  HazardZoneFeature,
  HazardZoneProperties,
} from '@/types/environmentalHazard';

export interface PostgisEnvironmentalHazardRow {
  verdict: string | null;
  hazard_id: string | null;
  hazard_type: string | null;
  recurrence_interval: number | null;
  watercourse_or_reach: string | null;
  source_authority: string | null;
  distance_meters: number | null;
  development_restricted: boolean | null;
  statutory_notice: string | null;
}

export type PostgisHazardQueryExecutor = (
  lng: number,
  lat: number
) => Promise<PostgisEnvironmentalHazardRow[]>;

export type PostgisHazardQueryOutcome =
  | {
      status: 'ok';
      row: PostgisEnvironmentalHazardRow;
      provenance: EnvironmentalHazardDatasetProvenance;
    }
  | {
      status: 'not_configured';
      provenance: EnvironmentalHazardDatasetProvenance;
    }
  | {
      status: 'error';
      error: string;
      provenance: EnvironmentalHazardDatasetProvenance;
    };

export interface EnvironmentalHazardRepositoryOptions {
  seedData?: FeatureCollection<Polygon, HazardZoneProperties>;
  postgisExecutor?: PostgisHazardQueryExecutor | null;
  /** Override SQL_HOST check in tests when verifying PostGIS configuration logic. */
  forcePostgisConfigured?: boolean;
}

export const IN_MEMORY_HAZARD_PROVENANCE: Readonly<EnvironmentalHazardDatasetProvenance> = Object.freeze({
  source: 'local://coctEnvironmentalHazards',
  mode: 'in_memory_seed',
  datasetVersion: 'CoCT-EnvironmentalHazards-Seed-2024.1',
  authoritative: false,
});

export const POSTGIS_HAZARD_PROVENANCE: Readonly<EnvironmentalHazardDatasetProvenance> = Object.freeze({
  source: 'postgis://public.planning_environmental_hazard_zones',
  mode: 'postgis',
  datasetVersion: 'PostGIS-planning_environmental_hazard_zones',
  authoritative: true,
});

function isServerSqlHostConfigured(): boolean {
  return (
    typeof window === 'undefined' &&
    typeof process !== 'undefined' &&
    Boolean(process.env?.SQL_HOST)
  );
}

export class EnvironmentalHazardRepository {
  private static instance: EnvironmentalHazardRepository;
  private static registeredPostgisExecutor: PostgisHazardQueryExecutor | null = null;
  private readonly data: FeatureCollection<Polygon, HazardZoneProperties>;
  private readonly instancePostgisExecutor: PostgisHazardQueryExecutor | null;
  private readonly forcePostgisConfigured: boolean;

  constructor(
    seedDataOrOptions:
      | FeatureCollection<Polygon, HazardZoneProperties>
      | EnvironmentalHazardRepositoryOptions = COCT_ENVIRONMENTAL_HAZARDS
  ) {
    if (seedDataOrOptions && 'type' in seedDataOrOptions && seedDataOrOptions.type === 'FeatureCollection') {
      this.data = seedDataOrOptions;
      this.instancePostgisExecutor = null;
      this.forcePostgisConfigured = false;
    } else {
      const opts = (seedDataOrOptions ?? {}) as EnvironmentalHazardRepositoryOptions;
      this.data = opts.seedData ?? COCT_ENVIRONMENTAL_HAZARDS;
      this.instancePostgisExecutor = opts.postgisExecutor ?? null;
      this.forcePostgisConfigured = Boolean(opts.forcePostgisConfigured);
    }
  }

  public static getInstance(): EnvironmentalHazardRepository {
    if (!EnvironmentalHazardRepository.instance) {
      EnvironmentalHazardRepository.instance = new EnvironmentalHazardRepository();
    }
    return EnvironmentalHazardRepository.instance;
  }

  /**
   * Registers the server-side PostGIS executor (wired from server.ts using
   * `src/db/environmentalHazardQueries.ts` so browser bundles never import `pg`).
   */
  public static setPostgisExecutor(executor: PostgisHazardQueryExecutor | null): void {
    EnvironmentalHazardRepository.registeredPostgisExecutor = executor;
  }

  public getInMemoryProvenance(fallbackReason?: string): EnvironmentalHazardDatasetProvenance {
    return fallbackReason
      ? { ...IN_MEMORY_HAZARD_PROVENANCE, fallbackReason }
      : { ...IN_MEMORY_HAZARD_PROVENANCE };
  }

  /**
   * Returns true when a server database pool (`SQL_HOST`) or an explicit
   * per-instance PostGIS executor is configured.
   */
  public isPostgisConfigured(): boolean {
    if (this.instancePostgisExecutor || this.forcePostgisConfigured) {
      return true;
    }
    return isServerSqlHostConfigured();
  }

  private async resolvePostgisExecutor(): Promise<PostgisHazardQueryExecutor | null> {
    if (this.instancePostgisExecutor) {
      return this.instancePostgisExecutor;
    }
    if (EnvironmentalHazardRepository.registeredPostgisExecutor) {
      return EnvironmentalHazardRepository.registeredPostgisExecutor;
    }
    if (typeof window !== 'undefined') {
      return null;
    }
    // Dynamic server-only fallback when running in Node (e.g. scripts/tests with SQL_HOST set)
    const modulePath = '../../db/environmentalHazardQueries.ts';
    const mod = (await import(/* @vite-ignore */ modulePath)) as {
      queryPostgisEnvironmentalHazards?: PostgisHazardQueryExecutor;
    };
    return mod.queryPostgisEnvironmentalHazards ?? null;
  }

  /**
   * Queries `public.evaluate_parcel_environmental_hazards(p_lng, p_lat)` in PostGIS
   * when configured. Returns `{ status: 'error' }` on query failure so callers
   * degrade fail-closed to `UNKNOWN` rather than `NO_MAPPED_INTERSECTION`.
   */
  public async evaluateCoordinatePostgis(
    lng: number,
    lat: number
  ): Promise<PostgisHazardQueryOutcome> {
    if (!this.isPostgisConfigured()) {
      return {
        status: 'not_configured',
        provenance: this.getInMemoryProvenance('PostGIS pool not configured; using promulgated in-memory seed'),
      };
    }

    try {
      const executor = await this.resolvePostgisExecutor();
      if (!executor) {
        return {
          status: 'error',
          error: 'PostGIS environmental hazard query executor unavailable',
          provenance: {
            source: POSTGIS_HAZARD_PROVENANCE.source,
            mode: 'postgis_error',
            datasetVersion: POSTGIS_HAZARD_PROVENANCE.datasetVersion,
            authoritative: false,
            fallbackReason: 'PostGIS environmental hazard query executor unavailable',
          },
        };
      }

      const rows = await executor(lng, lat);
      if (!Array.isArray(rows) || rows.length === 0 || !rows[0]?.verdict) {
        const reason = 'PostGIS evaluate_parcel_environmental_hazards returned no valid verdict row';
        return {
          status: 'error',
          error: reason,
          provenance: {
            source: POSTGIS_HAZARD_PROVENANCE.source,
            mode: 'postgis_error',
            datasetVersion: POSTGIS_HAZARD_PROVENANCE.datasetVersion,
            authoritative: false,
            fallbackReason: reason,
          },
        };
      }

      return {
        status: 'ok',
        row: rows[0],
        provenance: { ...POSTGIS_HAZARD_PROVENANCE },
      };
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : 'PostGIS query execution failed';
      return {
        status: 'error',
        error: reason,
        provenance: {
          source: POSTGIS_HAZARD_PROVENANCE.source,
          mode: 'postgis_error',
          datasetVersion: POSTGIS_HAZARD_PROVENANCE.datasetVersion,
          authoritative: false,
          fallbackReason: reason,
        },
      };
    }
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
