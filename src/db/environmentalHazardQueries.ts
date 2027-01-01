/**
 * ============================================================
 * FILE: src/db/environmentalHazardQueries.ts
 * PURPOSE:
 *   Server-side Drizzle/PostGIS query adapter invoking
 *   `public.evaluate_parcel_environmental_hazards(p_lng, p_lat)`
 *   against `public.planning_environmental_hazard_zones`.
 *
 * RESPONSIBILITIES:
 *   - Execute the PostGIS environmental hazard evaluation function
 *     using the Drizzle `db` instance exported from `src/db/index.ts`.
 *   - Enforce bounded LIMIT 1 and explicit column selection.
 *   - Keep `pg` / Drizzle dependencies strictly within `src/db/`
 *     so client bundles never import Node PostgreSQL drivers.
 *
 * ARCHITECTURE ROLE:
 *   Database query module registered with EnvironmentalHazardRepository
 *   on the Express server (`server.ts`).
 *
 * DEPENDENCIES:
 *   - drizzle-orm (sql)
 *   - ./index.ts (db)
 * ============================================================
 */

import { sql } from 'drizzle-orm';
import { db } from './index.ts';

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

/**
 * Executes the PostGIS spatial evaluation function
 * `public.evaluate_parcel_environmental_hazards(p_lng, p_lat)`
 * against `public.planning_environmental_hazard_zones`.
 */
export async function queryPostgisEnvironmentalHazards(
  lng: number,
  lat: number
): Promise<PostgisEnvironmentalHazardRow[]> {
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
    FROM public.evaluate_parcel_environmental_hazards(
      ${lng}::double precision,
      ${lat}::double precision
    )
    LIMIT 1
  `);

  const rows = (result as { rows?: unknown[] } | null)?.rows;
  return Array.isArray(rows) ? (rows as PostgisEnvironmentalHazardRow[]) : [];
}
