/**
 * ============================================================
 * FILE: src/services/spatial/PostgisSpatialRepository.ts
 * PURPOSE:
 *   Tenant-scoped PostGIS spatial repository executing parameterized
 *   geodesic `ST_DWithin`, `ST_Intersects`, and `ST_Buffer` queries
 *   through Drizzle ORM against PostgreSQL/PostGIS geometry columns
 *   backed by GIST indexes.
 *
 * RESPONSIBILITIES:
 *   - Enforce non-empty `tenant_id` scoping on every spatial query
 *   - Validate all EPSG:4326 `[lng, lat]` inputs and polygon vertices,
 *     strictly rejecting Null Island `[0, 0]` (tolerance 1e-4) and
 *     out-of-range coordinates via `coordinateGuards.ts`
 *   - Execute parameterized Drizzle `sql` queries using `::geography`
 *     casting for accurate meter-based distance and buffer calculations
 *   - Enforce bounded `LIMIT` and explicit column projections (no `SELECT *`)
 *
 * ARCHITECTURE ROLE:
 *   Runtime PostGIS data-access service under `src/services/spatial/`.
 *   Consumes the Drizzle client from `src/db/index.ts` by default and
 *   supports an injectable `SpatialQueryExecutor` for deterministic unit tests.
 *
 * KEY ELEMENTS:
 *   - PostgisSpatialRepository
 *   - SpatialQueryExecutor, NearbyPointQuery, IntersectsPolygonQuery, GeodesicBufferQuery
 *   - findNearbyFieldObservations(), findNearbyFieldInspections(), findNearbyEnergySites()
 *   - findIntersectingRecords(), computeGeodesicBuffer()
 *
 * DEPENDENCIES:
 *   - drizzle-orm (`sql`, `SQL`)
 *   - geojson (`Polygon`, `MultiPolygon`)
 *   - ../../db/index.ts (`db`)
 *   - ../../utils/coordinateGuards.ts (`assertValidLngLat`, `NULL_ISLAND_EPSILON_1E4`)
 *
 * DATA FLOW:
 *   Input: tenantId, EPSG:4326 `[lng, lat]` point or GeoJSON Polygon, radiusMeters, limit
 *   Output: Typed nearby/intersecting spatial records or geodesic buffer GeoJSON geometry
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial PostGIS spatial repository implementation.
 *
 * AI AGENT NOTES:
 *   - Never bypass `assertTenantId` or `validatePoint`.
 *   - Never interpolate raw user input into SQL; always use Drizzle `sql` bindings.
 *   - Keep every query bounded with an explicit `LIMIT` and explicit column list.
 * ============================================================
 */
import { sql, type SQL } from 'drizzle-orm';
import type { MultiPolygon, Polygon } from 'geojson';
import { db as defaultSqlDb } from '../../db/index.ts';
import {
  assertValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards.ts';

export const DEFAULT_SPATIAL_LIMIT = 50;
export const MAX_SPATIAL_LIMIT = 500;
export const MAX_BUFFER_RADIUS_METERS = 50_000;

export interface SpatialQueryExecutor {
  execute<T extends Record<string, unknown> = Record<string, unknown>>(
    query: SQL,
  ): Promise<{ rows: T[] }>;
}

export interface NearbyPointQuery {
  tenantId: string;
  point: readonly [number, number]; // EPSG:4326 [lng, lat]
  radiusMeters: number;
  limit?: number;
}

export type SpatialIntersectionTarget =
  | 'field_observations'
  | 'field_inspections'
  | 'energy_sites'
  | 'energy_roof_captures';

export interface IntersectsPolygonQuery {
  tenantId: string;
  target: SpatialIntersectionTarget;
  polygon: Polygon;
  limit?: number;
}

export interface GeodesicBufferQuery {
  tenantId: string;
  point: readonly [number, number]; // EPSG:4326 [lng, lat]
  radiusMeters: number;
}

export interface NearbyFieldObservationRecord {
  id: number;
  propertyId: string;
  observationText: string;
  riskRating: string;
  lng: number;
  lat: number;
  distanceMeters: number;
  createdAt: Date | string | null;
}

export interface NearbyFieldInspectionRecord {
  id: string;
  batchId: string;
  parcelId: string;
  accessStatus: string;
  qaStatus: string;
  lng: number;
  lat: number;
  distanceMeters: number;
  surveyTimestamp: Date | string | null;
}

export interface NearbyEnergySiteRecord {
  id: string;
  siteName: string;
  siteAddress: string | null;
  parcelId: string | null;
  extentM2: number | null;
  lng: number;
  lat: number;
  distanceMeters: number;
}

export interface IntersectingSpatialRecord {
  id: string | number;
  target: SpatialIntersectionTarget;
  label: string | null;
  parcelId: string | null;
  geomGeoJson: string;
}

export interface GeodesicBufferResult {
  tenantId: string;
  center: [number, number];
  radiusMeters: number;
  geometry: Polygon | MultiPolygon;
  areaSqm: number;
}

function assertTenantId(tenantId: string): string {
  if (typeof tenantId !== 'string' || tenantId.trim().length === 0) {
    throw new Error('PostgisSpatialRepository: non-empty tenantId is required.');
  }
  return tenantId.trim();
}

function validatePoint(point: readonly [number, number]): [number, number] {
  assertValidLngLat(point, {
    tolerance: NULL_ISLAND_EPSILON_1E4,
    requireTuple: true,
    messages: {
      invalidTuple: () =>
        'PostgisSpatialRepository: point must be an EPSG:4326 [lng, lat] tuple.',
      nonFinite: (lng, lat) =>
        `PostgisSpatialRepository: non-finite coordinates [${lng}, ${lat}].`,
      outOfBounds: (lng, lat) =>
        `PostgisSpatialRepository: coordinates [${lng}, ${lat}] out of EPSG:4326 bounds.`,
      nullIsland: () =>
        'PostgisSpatialRepository: Null Island [0, 0] is not a valid spatial coordinate.',
    },
  });
  return [point[0], point[1]];
}

function validateRadiusMeters(radiusMeters: number): number {
  if (
    typeof radiusMeters !== 'number' ||
    !Number.isFinite(radiusMeters) ||
    radiusMeters <= 0 ||
    radiusMeters >= MAX_BUFFER_RADIUS_METERS
  ) {
    throw new Error(
      `PostgisSpatialRepository: radiusMeters must be > 0 and < ${MAX_BUFFER_RADIUS_METERS}, got ${radiusMeters}.`,
    );
  }
  return radiusMeters;
}

function validateLimit(limit?: number): number {
  if (limit === undefined) return DEFAULT_SPATIAL_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SPATIAL_LIMIT) {
    throw new Error(
      `PostgisSpatialRepository: limit must be an integer between 1 and ${MAX_SPATIAL_LIMIT}, got ${limit}.`,
    );
  }
  return limit;
}

function validatePolygon(polygon: Polygon): string {
  if (
    !polygon ||
    polygon.type !== 'Polygon' ||
    !Array.isArray(polygon.coordinates) ||
    polygon.coordinates.length === 0
  ) {
    throw new Error('PostgisSpatialRepository: valid GeoJSON Polygon is required.');
  }

  for (const ring of polygon.coordinates) {
    if (!Array.isArray(ring) || ring.length < 4) {
      throw new Error(
        'PostgisSpatialRepository: polygon ring must contain at least 4 positions.',
      );
    }
    for (const position of ring) {
      if (!Array.isArray(position) || position.length < 2) {
        throw new Error(
          'PostgisSpatialRepository: polygon vertex must be a [lng, lat] coordinate.',
        );
      }
      validatePoint([position[0], position[1]]);
    }
  }

  return JSON.stringify(polygon);
}

export class PostgisSpatialRepository {
  private readonly executor: SpatialQueryExecutor;

  constructor(executor: SpatialQueryExecutor = defaultSqlDb as unknown as SpatialQueryExecutor) {
    this.executor = executor;
  }

  /**
   * Find tenant-scoped `field_observations` within `radiusMeters` (geodesic)
   * of an EPSG:4326 `[lng, lat]` point using `ST_DWithin` on `geography`.
   */
  public async findNearbyFieldObservations(
    params: NearbyPointQuery,
  ): Promise<NearbyFieldObservationRecord[]> {
    const tenantId = assertTenantId(params.tenantId);
    const [lng, lat] = validatePoint(params.point);
    const radiusMeters = validateRadiusMeters(params.radiusMeters);
    const limit = validateLimit(params.limit);

    const query = sql`
      SELECT
        id,
        property_id,
        observation_text,
        risk_rating,
        ST_X(geom) AS lng,
        ST_Y(geom) AS lat,
        ST_Distance(
          geom::geography,
          ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
        ) AS distance_meters,
        created_at
      FROM public.field_observations
      WHERE tenant_id = ${tenantId}
        AND geom IS NOT NULL
        AND ST_DWithin(
          geom::geography,
          ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
          ${radiusMeters}
        )
      ORDER BY distance_meters ASC
      LIMIT ${limit}
    `;

    const result = await this.executor.execute(query);
    return result.rows.map((row) => ({
      id: Number(row.id),
      propertyId: String(row.property_id),
      observationText: String(row.observation_text),
      riskRating: String(row.risk_rating),
      lng: Number(row.lng),
      lat: Number(row.lat),
      distanceMeters: Number(row.distance_meters),
      createdAt: (row.created_at as Date | string | null) ?? null,
    }));
  }

  /**
   * Find tenant-scoped `field_inspections` within `radiusMeters` (geodesic)
   * of an EPSG:4326 `[lng, lat]` point using `ST_DWithin` on `geography`.
   */
  public async findNearbyFieldInspections(
    params: NearbyPointQuery,
  ): Promise<NearbyFieldInspectionRecord[]> {
    const tenantId = assertTenantId(params.tenantId);
    const [lng, lat] = validatePoint(params.point);
    const radiusMeters = validateRadiusMeters(params.radiusMeters);
    const limit = validateLimit(params.limit);

    const query = sql`
      SELECT
        id,
        batch_id,
        parcel_id,
        access_status,
        qa_status,
        ST_X(geom) AS lng,
        ST_Y(geom) AS lat,
        ST_Distance(
          geom::geography,
          ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
        ) AS distance_meters,
        survey_timestamp
      FROM public.field_inspections
      WHERE tenant_id = ${tenantId}
        AND geom IS NOT NULL
        AND ST_DWithin(
          geom::geography,
          ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
          ${radiusMeters}
        )
      ORDER BY distance_meters ASC
      LIMIT ${limit}
    `;

    const result = await this.executor.execute(query);
    return result.rows.map((row) => ({
      id: String(row.id),
      batchId: String(row.batch_id),
      parcelId: String(row.parcel_id),
      accessStatus: String(row.access_status),
      qaStatus: String(row.qa_status),
      lng: Number(row.lng),
      lat: Number(row.lat),
      distanceMeters: Number(row.distance_meters),
      surveyTimestamp: (row.survey_timestamp as Date | string | null) ?? null,
    }));
  }

  /**
   * Find tenant-scoped `energy.site` records within `radiusMeters` (geodesic)
   * of an EPSG:4326 `[lng, lat]` point using `ST_DWithin` on `geography`.
   */
  public async findNearbyEnergySites(
    params: NearbyPointQuery,
  ): Promise<NearbyEnergySiteRecord[]> {
    const tenantId = assertTenantId(params.tenantId);
    const [lng, lat] = validatePoint(params.point);
    const radiusMeters = validateRadiusMeters(params.radiusMeters);
    const limit = validateLimit(params.limit);

    const query = sql`
      SELECT
        id,
        site_name,
        site_address,
        parcel_id,
        extent_m2,
        ST_X(coordinates) AS lng,
        ST_Y(coordinates) AS lat,
        ST_Distance(
          coordinates::geography,
          ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
        ) AS distance_meters
      FROM energy.site
      WHERE tenant_id = ${tenantId}
        AND coordinates IS NOT NULL
        AND ST_DWithin(
          coordinates::geography,
          ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
          ${radiusMeters}
        )
      ORDER BY distance_meters ASC
      LIMIT ${limit}
    `;

    const result = await this.executor.execute(query);
    return result.rows.map((row) => ({
      id: String(row.id),
      siteName: String(row.site_name),
      siteAddress: row.site_address == null ? null : String(row.site_address),
      parcelId: row.parcel_id == null ? null : String(row.parcel_id),
      extentM2: row.extent_m2 == null ? null : Number(row.extent_m2),
      lng: Number(row.lng),
      lat: Number(row.lat),
      distanceMeters: Number(row.distance_meters),
    }));
  }

  /**
   * Find tenant-scoped spatial records intersecting a GeoJSON Polygon
   * using geodesic `ST_Intersects` on `geography`.
   */
  public async findIntersectingRecords(
    params: IntersectsPolygonQuery,
  ): Promise<IntersectingSpatialRecord[]> {
    const tenantId = assertTenantId(params.tenantId);
    const polygonJson = validatePolygon(params.polygon);
    const limit = validateLimit(params.limit);

    let query: SQL;
    switch (params.target) {
      case 'field_observations':
        query = sql`
          SELECT
            id,
            property_id AS parcel_id,
            observation_text AS label,
            ST_AsGeoJSON(geom) AS geom_geojson
          FROM public.field_observations
          WHERE tenant_id = ${tenantId}
            AND geom IS NOT NULL
            AND ST_Intersects(
              geom::geography,
              ST_SetSRID(ST_GeomFromGeoJSON(${polygonJson}), 4326)::geography
            )
          ORDER BY created_at DESC
          LIMIT ${limit}
        `;
        break;
      case 'field_inspections':
        query = sql`
          SELECT
            id,
            parcel_id,
            access_status AS label,
            ST_AsGeoJSON(geom) AS geom_geojson
          FROM public.field_inspections
          WHERE tenant_id = ${tenantId}
            AND geom IS NOT NULL
            AND ST_Intersects(
              geom::geography,
              ST_SetSRID(ST_GeomFromGeoJSON(${polygonJson}), 4326)::geography
            )
          ORDER BY survey_timestamp DESC
          LIMIT ${limit}
        `;
        break;
      case 'energy_sites':
        query = sql`
          SELECT
            id,
            parcel_id,
            site_name AS label,
            ST_AsGeoJSON(coordinates) AS geom_geojson
          FROM energy.site
          WHERE tenant_id = ${tenantId}
            AND coordinates IS NOT NULL
            AND ST_Intersects(
              coordinates::geography,
              ST_SetSRID(ST_GeomFromGeoJSON(${polygonJson}), 4326)::geography
            )
          ORDER BY created_at DESC
          LIMIT ${limit}
        `;
        break;
      case 'energy_roof_captures':
        query = sql`
          SELECT
            rc.id,
            s.parcel_id,
            s.site_name AS label,
            ST_AsGeoJSON(rc.roof_polygon) AS geom_geojson
          FROM energy.roof_capture rc
          INNER JOIN energy.site s ON s.id = rc.site_id
          WHERE s.tenant_id = ${tenantId}
            AND ST_Intersects(
              rc.roof_polygon::geography,
              ST_SetSRID(ST_GeomFromGeoJSON(${polygonJson}), 4326)::geography
            )
          ORDER BY rc.captured_at DESC
          LIMIT ${limit}
        `;
        break;
    }

    const result = await this.executor.execute(query);
    return result.rows.map((row) => ({
      id: typeof row.id === 'number' ? row.id : String(row.id),
      target: params.target,
      label: row.label == null ? null : String(row.label),
      parcelId: row.parcel_id == null ? null : String(row.parcel_id),
      geomGeoJson: String(row.geom_geojson),
    }));
  }

  /**
   * Compute a geodesic buffer (in metres) around an EPSG:4326 `[lng, lat]`
   * point using `ST_Buffer` on `geography`, scoped to an authenticated tenant.
   */
  public async computeGeodesicBuffer(
    params: GeodesicBufferQuery,
  ): Promise<GeodesicBufferResult> {
    const tenantId = assertTenantId(params.tenantId);
    const [lng, lat] = validatePoint(params.point);
    const radiusMeters = validateRadiusMeters(params.radiusMeters);

    const query = sql`
      WITH buffered AS (
        SELECT
          ${tenantId}::text AS tenant_id,
          ST_Buffer(
            ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
            ${radiusMeters}
          ) AS geog
      )
      SELECT
        tenant_id,
        ST_AsGeoJSON(geog::geometry) AS geom_geojson,
        ST_Area(geog) AS area_sqm
      FROM buffered
      LIMIT 1
    `;

    const result = await this.executor.execute(query);
    const row = result.rows[0];
    if (!row || typeof row.geom_geojson !== 'string') {
      throw new Error('PostgisSpatialRepository: ST_Buffer returned no geometry.');
    }

    const geometry = JSON.parse(row.geom_geojson) as Polygon | MultiPolygon;
    return {
      tenantId,
      center: [lng, lat],
      radiusMeters,
      geometry,
      areaSqm: Number(row.area_sqm ?? 0),
    };
  }
}

export const postgisSpatialRepository = new PostgisSpatialRepository();
