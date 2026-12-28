/**
 * ============================================================
 * FILE: src/db/environmentalHazardQueries.ts
 * PURPOSE:
 *   Server-side Drizzle/PostGIS query adapter for
 *   public.planning_environmental_hazard_zones and
 *   public.evaluate_parcel_environmental_hazards.
 *
 * RESPONSIBILITIES:
 *   - Execute bounded PostGIS queries via the canonical Drizzle db instance
 *   - Gate all SQL calls behind process.env.SQL_HOST
 *   - Provide PostGISHazardAdapter implementation for EnvironmentalHazardRepository
 *
 * ARCHITECTURE ROLE:
 *   Database subsystem bridge registered by server.ts so client bundles never
 *   import pg or src/db/index.ts.
 *
 * DEPENDENCIES:
 *   - drizzle-orm (sql)
 *   - ./index (db)
 *   - @/services/spatial/EnvironmentalHazardRepository (PostGISHazardAdapter)
 * ============================================================
 */

import { sql } from 'drizzle-orm';
import { db } from './index.ts';
import type {
  PostGISHazardAdapter,
  PostGISHazardZoneRow,
  PostGISEvaluationRow,
} from '@/services/spatial/EnvironmentalHazardRepository';

const MAX_HAZARD_ZONE_ROWS = 5000;

export function createDrizzlePostGISHazardAdapter(): PostGISHazardAdapter {
  return {
    isConfigured: () => Boolean(process.env.SQL_HOST),

    async queryHazardZones(): Promise<PostGISHazardZoneRow[]> {
      if (!process.env.SQL_HOST) {
        return [];
      }

      const result = await db.execute(sql`
        SELECT
          id,
          hazard_type,
          recurrence_interval,
          watercourse_or_reach,
          source_authority,
          gazette_ref,
          regulatory_notice,
          effective_date,
          ST_AsGeoJSON(geom) AS geom_json
        FROM public.planning_environmental_hazard_zones
        ORDER BY id ASC
        LIMIT ${MAX_HAZARD_ZONE_ROWS}
      `);

      return (result.rows ?? []) as unknown as PostGISHazardZoneRow[];
    },

    async evaluateCoordinate(lng: number, lat: number): Promise<PostGISEvaluationRow | null> {
      if (!process.env.SQL_HOST) {
        return null;
      }

      const result = await db.execute(sql`
        SELECT
          verdict,
          hazard_id,
          hazard_type,
          recurrence_interval,
          watercourse_or_reach,
          source_authority,
          distance_meters,
          development_restricted,
          statutory_notice
        FROM public.evaluate_parcel_environmental_hazards(${lng}, ${lat})
        LIMIT 1
      `);

      const rows = (result.rows ?? []) as unknown as PostGISEvaluationRow[];
      return rows.length > 0 ? rows[0] : null;
    },
  };
}
