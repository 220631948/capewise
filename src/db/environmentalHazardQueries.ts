/**
 * ============================================================
 * FILE: src/db/environmentalHazardQueries.ts
 * PURPOSE:
 *   PostGIS-backed environmental hazard evaluation and MVT vector tile
 *   queries via Drizzle ORM (src/db/index.ts). Evaluates parcel coordinates
 *   and geometries in UTM Zone 34S (EPSG:32734) against ingested metro-wide
 *   municipal wetlands, coastal setbacks, watercourses, and licensed floodlines.
 *
 * RESPONSIBILITIES:
 *   - Query public.evaluate_parcel_environmental_hazards(lng, lat) via Drizzle
 *   - Query public.evaluate_parcel_geometry_environmental_hazards(geojson) via Drizzle
 *   - Query public.get_environmental_hazards_mvt(z, x, y) for MapLibre PBF vector tiles
 *   - Enforce EPSG:4326 bounds, Null Island [0, 0] rejection, and safe-harbor notices
 *   - Gracefully report PostGIS unavailability without fabricating verdicts
 *
 * ARCHITECTURE ROLE:
 *   Database spatial query adapter consumed by server.ts and EnvironmentalHazardService.
 *   All SQL execution remains inside src/db/ using the Drizzle instance.
 *
 * KEY ELEMENTS:
 *   - PostGisHazardEvaluationRow, PostGisHazardQueryOutcome
 *   - mapPostGisRowsToHazardResult (pure mapper for deterministic unit testing)
 *   - evaluateEnvironmentalHazardsPostGis
 *   - getEnvironmentalHazardsMvtTile
 *
 * DEPENDENCIES:
 *   - drizzle-orm (sql)
 *   - ./index.ts (db)
 *   - @/types/environmentalHazard
 *   - @/utils/coordinateGuards
 *
 * AI AGENT NOTES:
 *   - Connection uses SQL_HOST / SQL_DB_NAME / SQL_USER / SQL_PASSWORD (never POSTGRES_URL).
 *   - Municipal 1:100-year floodlines remain explicitly listed as unmapped until
 *     official CoCT feeds are released.
 * ============================================================
 */

import { sql } from 'drizzle-orm';
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import { db as sqlDb } from './index.ts';
import {
  ENVIRONMENTAL_DISCLAIMERS,
  HAZARD_CITATIONS,
  type EnvironmentalHazardResult,
  type EnvironmentalHazardVerdict,
  type HazardCategory,
  type HazardCitation,
  type HazardIntersectionDetail,
  type HazardType,
} from '@/types/environmentalHazard';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';

export const UNMAPPED_FLOODLINE_DISCLOSURE =
  'City of Cape Town 1:100-year municipal floodlines are currently unmapped pending official dataset release.';

export interface PostGisHazardEvaluationRow {
  verdict: string;
  hazard_id: string | null;
  hazard_type: string | null;
  recurrence_interval: number | null;
  watercourse_or_reach: string | null;
  source_authority: string | null;
  distance_meters: number | null;
  development_restricted: boolean | null;
  statutory_notice: string | null;
  dataset_id?: string | null;
  gazette_ref?: string | null;
  retrieved_at?: string | Date | null;
}

export type PostGisHazardQueryOutcome =
  | { available: true; result: EnvironmentalHazardResult }
  | { available: false; code: 'POSTGIS_UNCONFIGURED' | 'POSTGIS_UNAVAILABLE'; message: string };

export interface PostGisQueryExecutor {
  execute: (query: ReturnType<typeof sql>) => Promise<{ rows?: unknown[] } | unknown[]>;
}

const VALID_HAZARD_TYPES = new Set<HazardType>([
  'coastal_setback_25yr',
  'coastal_setback_100yr',
  'flood_1_100',
  'flood_1_50',
  'hwm_buffer_100m',
  'wetland',
  'watercourse',
]);

function normalizeHazardType(raw: string | null | undefined): HazardType {
  if (raw && VALID_HAZARD_TYPES.has(raw as HazardType)) {
    return raw as HazardType;
  }
  return 'watercourse';
}

function categoryForHazardType(hazardType: HazardType): HazardCategory {
  switch (hazardType) {
    case 'coastal_setback_25yr':
    case 'coastal_setback_100yr':
      return 'COASTAL_SETBACK';
    case 'hwm_buffer_100m':
      return 'HIGH_WATER_MARK';
    case 'wetland':
      return 'WETLAND';
    case 'watercourse':
      return 'WATERCOURSE';
    case 'flood_1_50':
    case 'flood_1_100':
    default:
      return 'RIVERINE_FLOOD';
  }
}

function deduplicateCitations(citations: HazardCitation[]): HazardCitation[] {
  const seen = new Set<string>();
  const out: HazardCitation[] = [];
  for (const c of citations) {
    const key = `${c.statute}::${c.section}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(c);
    }
  }
  return out;
}

function extractRows<T>(rawResult: { rows?: unknown[] } | unknown[]): T[] {
  if (Array.isArray(rawResult)) {
    return rawResult as T[];
  }
  if (rawResult && Array.isArray(rawResult.rows)) {
    return rawResult.rows as T[];
  }
  return [];
}

/**
 * Pure mapper converting PostGIS `evaluate_parcel_environmental_hazards` rows
 * into the canonical `EnvironmentalHazardResult` contract.
 */
export function mapPostGisRowsToHazardResult(
  rows: PostGisHazardEvaluationRow[],
  evaluatedAt = new Date().toISOString()
): EnvironmentalHazardResult {
  if (!rows || rows.length === 0) {
    return {
      verdict: 'NO_MAPPED_INTERSECTION',
      hazardIntersects: false,
      bufferProximity: false,
      primaryHazard: null,
      allHazards: [],
      nearestDistanceMeters: -1,
      statutoryNotice: ENVIRONMENTAL_DISCLAIMERS.NO_MAPPED_INTERSECTION_CAVEAT,
      citations: [HAZARD_CITATIONS.flood_1_100, HAZARD_CITATIONS.coastal_setback_25yr],
      evaluatedAt,
      sourceEngine: 'postgis',
      datasetProvenance: {
        datasetId: null,
        sourceAuthority: 'City of Cape Town',
        gazetteRef: null,
        retrievedAt: evaluatedAt,
        unmappedDatasets: [UNMAPPED_FLOODLINE_DISCLOSURE],
      },
    };
  }

  const first = rows[0];
  const rawVerdict = first.verdict as EnvironmentalHazardVerdict;

  if (rawVerdict === 'UNKNOWN') {
    return {
      verdict: 'UNKNOWN',
      hazardIntersects: false,
      bufferProximity: false,
      primaryHazard: null,
      allHazards: [],
      nearestDistanceMeters: -1,
      statutoryNotice: first.statutory_notice || ENVIRONMENTAL_DISCLAIMERS.NULL_ISLAND_NOTICE,
      citations: [],
      evaluatedAt,
      sourceEngine: 'postgis',
      datasetProvenance: {
        datasetId: null,
        sourceAuthority: null,
        gazetteRef: null,
        retrievedAt: evaluatedAt,
        unmappedDatasets: [UNMAPPED_FLOODLINE_DISCLOSURE],
      },
    };
  }

  if (rawVerdict === 'HAZARD_INTERSECTS' || rawVerdict === 'BUFFER_PROXIMITY') {
    const isIntersect = rawVerdict === 'HAZARD_INTERSECTS';
    const details: HazardIntersectionDetail[] = rows
      .filter((r) => Boolean(r.hazard_id))
      .map((r) => {
        const hazardType = normalizeHazardType(r.hazard_type);
        const rawDistance = Number(r.distance_meters ?? 0);
        const distanceMeters = isIntersect
          ? 0
          : Math.max(1, Math.round(Number.isFinite(rawDistance) ? rawDistance : 1));
        return {
          hazardId: String(r.hazard_id),
          hazardType,
          category: categoryForHazardType(hazardType),
          recurrenceIntervalYears: r.recurrence_interval ?? null,
          watercourseOrReach: r.watercourse_or_reach || 'Mapped Environmental Hazard Zone',
          distanceMeters,
          developmentRestricted: isIntersect ? Boolean(r.development_restricted ?? true) : false,
          citation: HAZARD_CITATIONS[hazardType],
        };
      });

    const primary = details[0] ?? null;
    const citations = deduplicateCitations(details.map((d) => d.citation));
    const nearestDistance = isIntersect
      ? 0
      : primary?.distanceMeters ?? Math.max(1, Math.round(Number(first.distance_meters ?? 1)));

    const statutoryNotice = primary
      ? isIntersect
        ? `${ENVIRONMENTAL_DISCLAIMERS.HAZARD_INTERSECTS_NOTICE} [${primary.watercourseOrReach} - ${primary.citation.statute}].`
        : `${ENVIRONMENTAL_DISCLAIMERS.BUFFER_PROXIMITY_NOTICE} [Nearest hazard: ${primary.watercourseOrReach} at ${primary.distanceMeters}m].`
      : first.statutory_notice || ENVIRONMENTAL_DISCLAIMERS.NO_MAPPED_INTERSECTION_CAVEAT;

    const retrievedAtIso =
      first.retrieved_at instanceof Date
        ? first.retrieved_at.toISOString()
        : typeof first.retrieved_at === 'string'
          ? first.retrieved_at
          : evaluatedAt;

    return {
      verdict: rawVerdict,
      hazardIntersects: isIntersect,
      bufferProximity: !isIntersect,
      primaryHazard: primary,
      allHazards: details,
      nearestDistanceMeters: nearestDistance,
      statutoryNotice,
      citations,
      evaluatedAt,
      sourceEngine: 'postgis',
      datasetProvenance: {
        datasetId: first.dataset_id ?? null,
        sourceAuthority: first.source_authority ?? 'City of Cape Town',
        gazetteRef: first.gazette_ref ?? null,
        retrievedAt: retrievedAtIso,
        unmappedDatasets: [UNMAPPED_FLOODLINE_DISCLOSURE],
      },
    };
  }

  // NO_MAPPED_INTERSECTION (safe-harbor caveat applies; never claims flood-clear)
  const rawDist = Number(first.distance_meters ?? -1);
  const nearestDistanceMeters =
    Number.isFinite(rawDist) && rawDist > 100
      ? Math.round(rawDist)
      : rawDist === -1
        ? -1
        : Math.max(101, Math.round(rawDist));

  const retrievedAtIso =
    first.retrieved_at instanceof Date
      ? first.retrieved_at.toISOString()
      : typeof first.retrieved_at === 'string'
        ? first.retrieved_at
        : evaluatedAt;

  return {
    verdict: 'NO_MAPPED_INTERSECTION',
    hazardIntersects: false,
    bufferProximity: false,
    primaryHazard: null,
    allHazards: [],
    nearestDistanceMeters,
    statutoryNotice: ENVIRONMENTAL_DISCLAIMERS.NO_MAPPED_INTERSECTION_CAVEAT,
    citations: [HAZARD_CITATIONS.flood_1_100, HAZARD_CITATIONS.coastal_setback_25yr],
    evaluatedAt,
    sourceEngine: 'postgis',
    datasetProvenance: {
      datasetId: first.dataset_id ?? null,
      sourceAuthority: first.source_authority ?? 'City of Cape Town',
      gazetteRef: first.gazette_ref ?? null,
      retrievedAt: retrievedAtIso,
      unmappedDatasets: [UNMAPPED_FLOODLINE_DISCLOSURE],
    },
  };
}

export function isPostGisConfigured(): boolean {
  return Boolean(process.env.SQL_HOST && process.env.SQL_HOST.trim().length > 0);
}

/**
 * Evaluates a parcel coordinate or GeoJSON Polygon/MultiPolygon against PostGIS
 * (`public.evaluate_parcel_environmental_hazards` / geometry variant in EPSG:32734).
 */
export async function evaluateEnvironmentalHazardsPostGis(
  input: {
    coordinates?: [number, number] | null;
    geometry?: Feature<Polygon | MultiPolygon> | Polygon | MultiPolygon | null;
  },
  options?: {
    executor?: PostGisQueryExecutor;
    isConfigured?: boolean;
  }
): Promise<PostGisHazardQueryOutcome> {
  const configured = options?.isConfigured ?? isPostGisConfigured();
  if (!configured && !options?.executor) {
    return {
      available: false,
      code: 'POSTGIS_UNCONFIGURED',
      message: 'Metro-wide environmental hazard database is not configured in this environment.',
    };
  }

  const executor = options?.executor ?? (sqlDb as unknown as PostGisQueryExecutor);

  try {
    if (input.geometry) {
      const rawGeom =
        input.geometry.type === 'Feature' ? input.geometry.geometry : input.geometry;
      if (rawGeom && (rawGeom.type === 'Polygon' || rawGeom.type === 'MultiPolygon')) {
        const geojsonText = JSON.stringify(rawGeom);
        const raw = await executor.execute(
          sql`SELECT * FROM public.evaluate_parcel_geometry_environmental_hazards(${geojsonText}) LIMIT 25`
        );
        const rows = extractRows<PostGisHazardEvaluationRow>(raw);
        return {
          available: true,
          result: mapPostGisRowsToHazardResult(rows),
        };
      }
    }

    const validCoords = extractValidLngLat(input.coordinates, NULL_ISLAND_EPSILON_1E4);
    if (!validCoords) {
      return {
        available: true,
        result: {
          verdict: 'UNKNOWN',
          hazardIntersects: false,
          bufferProximity: false,
          primaryHazard: null,
          allHazards: [],
          nearestDistanceMeters: -1,
          statutoryNotice: ENVIRONMENTAL_DISCLAIMERS.NULL_ISLAND_NOTICE,
          citations: [],
          evaluatedAt: new Date().toISOString(),
          sourceEngine: 'postgis',
        },
      };
    }

    const [lng, lat] = validCoords;
    const raw = await executor.execute(
      sql`SELECT * FROM public.evaluate_parcel_environmental_hazards(${lng}, ${lat}) LIMIT 25`
    );
    const rows = extractRows<PostGisHazardEvaluationRow>(raw);
    return {
      available: true,
      result: mapPostGisRowsToHazardResult(rows),
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'PostGIS spatial query failed';
    return {
      available: false,
      code: 'POSTGIS_UNAVAILABLE',
      message: `Environmental hazard spatial service is temporarily unavailable (${detail}).`,
    };
  }
}

/**
 * Fetches a Mapbox Vector Tile (MVT PBF) for `environmental_hazards` from PostGIS.
 * Returns `{ available: false }` when PostGIS is unconfigured or unreachable,
 * and `{ available: true, tile: null }` for empty tiles (HTTP 204).
 */
export async function getEnvironmentalHazardsMvtTile(
  z: number,
  x: number,
  y: number,
  options?: {
    executor?: PostGisQueryExecutor;
    isConfigured?: boolean;
  }
): Promise<
  | { available: true; tile: Buffer | null }
  | { available: false; code: 'POSTGIS_UNCONFIGURED' | 'POSTGIS_UNAVAILABLE'; message: string }
> {
  if (
    !Number.isInteger(z) ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    z < 0 ||
    z > 22 ||
    x < 0 ||
    y < 0
  ) {
    return { available: true, tile: null };
  }

  const configured = options?.isConfigured ?? isPostGisConfigured();
  if (!configured && !options?.executor) {
    return {
      available: false,
      code: 'POSTGIS_UNCONFIGURED',
      message: 'Environmental hazard vector tile database is not configured.',
    };
  }

  const executor = options?.executor ?? (sqlDb as unknown as PostGisQueryExecutor);

  try {
    const raw = await executor.execute(
      sql`SELECT public.get_environmental_hazards_mvt(${z}, ${x}, ${y}) AS mvt LIMIT 1`
    );
    const rows = extractRows<{ mvt?: Buffer | Uint8Array | null }>(raw);
    const rawMvt = rows[0]?.mvt;
    if (!rawMvt || rawMvt.length === 0) {
      return { available: true, tile: null };
    }
    return {
      available: true,
      tile: Buffer.isBuffer(rawMvt) ? rawMvt : Buffer.from(rawMvt),
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'MVT tile query failed';
    return {
      available: false,
      code: 'POSTGIS_UNAVAILABLE',
      message: `Environmental hazard vector tile service is temporarily unavailable (${detail}).`,
    };
  }
}
