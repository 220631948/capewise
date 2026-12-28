-- ============================================================
-- FILE: src/db/migrations/environmental_hazards.sql
-- PURPOSE:
--   PostGIS relational schema, spatial indexes, UTM Zone 34S
--   (EPSG:32734) evaluation functions, and MVT vector tile generator
--   for metro-wide City of Cape Town environmental hazard screening.
--   Supports promulgated 1:50/1:100 yr floodlines (when licensed),
--   25/100 yr coastal setbacks, 100m High-Water Mark buffers,
--   municipal wetlands (CoCT ODP), and watercourses under
--   NWA Section 144, NWA Section 21(c)/(i), NEM:ICMA Section 15,
--   and CoCT Coastal Management By-Law 2020.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS public.planning_environmental_hazard_zones (
    id VARCHAR(128) PRIMARY KEY,
    dataset_id VARCHAR(64) NOT NULL DEFAULT 'coct_odp_hazards',
    source_feature_id VARCHAR(128),
    hazard_type VARCHAR(32) NOT NULL,            -- 'coastal_setback_25yr', 'coastal_setback_100yr', 'flood_1_100', 'flood_1_50', 'hwm_buffer_100m', 'wetland', 'watercourse'
    recurrence_interval INTEGER,                 -- 25, 50, 100, or NULL
    watercourse_or_reach VARCHAR(255) NOT NULL,  -- e.g. 'Diep River Corridor', 'False Bay Coastal Reach', 'Zandvlei Wetland'
    source_authority VARCHAR(64) NOT NULL,       -- 'City of Cape Town', 'Western Cape Government', 'Department of Water and Sanitation'
    gazette_ref VARCHAR(255) NOT NULL,           -- e.g. 'Provincial Gazette 8339 / CoCT Policy 21142'
    regulatory_notice TEXT NOT NULL,
    effective_date DATE,
    source_url VARCHAR(512),
    licence_status VARCHAR(64) NOT NULL DEFAULT 'coct_odp_pending_commercial_clearance',
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    retrieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    geom GEOMETRY(MultiPolygon, 4326) NOT NULL
);

-- Idempotent schema evolution for existing Polygon-typed installations
ALTER TABLE public.planning_environmental_hazard_zones
    ADD COLUMN IF NOT EXISTS dataset_id VARCHAR(64) NOT NULL DEFAULT 'coct_odp_hazards',
    ADD COLUMN IF NOT EXISTS source_feature_id VARCHAR(128),
    ADD COLUMN IF NOT EXISTS licence_status VARCHAR(64) NOT NULL DEFAULT 'coct_odp_pending_commercial_clearance',
    ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.planning_environmental_hazard_zones
    ALTER COLUMN id TYPE VARCHAR(128);

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM geometry_columns
        WHERE f_table_schema = 'public'
          AND f_table_name = 'planning_environmental_hazard_zones'
          AND f_geometry_column = 'geom'
          AND type = 'POLYGON'
    ) THEN
        ALTER TABLE public.planning_environmental_hazard_zones
            ALTER COLUMN geom TYPE GEOMETRY(MultiPolygon, 4326)
            USING ST_Multi(ST_MakeValid(geom));
    END IF;
END $$;

-- GiST spatial index on WGS84 interchange geometry
CREATE INDEX IF NOT EXISTS idx_env_hazards_geom
ON public.planning_environmental_hazard_zones USING GIST (geom);

-- Functional GiST spatial index on UTM Zone 34S (EPSG:32734) for fast metric ST_DWithin / ST_Distance
CREATE INDEX IF NOT EXISTS idx_env_hazards_geom_utm34s
ON public.planning_environmental_hazard_zones USING GIST (ST_Transform(geom, 32734));

-- Attribute index for hazard type filtering and precedence ordering
CREATE INDEX IF NOT EXISTS idx_env_hazards_type
ON public.planning_environmental_hazard_zones (hazard_type);

CREATE INDEX IF NOT EXISTS idx_env_hazards_dataset
ON public.planning_environmental_hazard_zones (dataset_id);

-- Statutory metric spatial query via UTM Zone 34S (EPSG:32734)
CREATE OR REPLACE FUNCTION public.evaluate_parcel_environmental_hazards(
    p_lng DOUBLE PRECISION,
    p_lat DOUBLE PRECISION
)
RETURNS TABLE (
    verdict VARCHAR(32),
    hazard_id VARCHAR(128),
    hazard_type VARCHAR(32),
    recurrence_interval INTEGER,
    watercourse_or_reach VARCHAR(255),
    source_authority VARCHAR(64),
    distance_meters DOUBLE PRECISION,
    development_restricted BOOLEAN,
    statutory_notice TEXT,
    dataset_id VARCHAR(64),
    gazette_ref VARCHAR(255),
    retrieved_at TIMESTAMPTZ
) AS $$
DECLARE
    v_eval_pt GEOMETRY;
    v_eval_pt_utm GEOMETRY;
BEGIN
    -- Guard against Null Island [0,0] and invalid EPSG:4326 coordinates
    IF p_lng IS NULL OR p_lat IS NULL
       OR p_lng < -180.0 OR p_lng > 180.0
       OR p_lat < -90.0 OR p_lat > 90.0
       OR (ABS(p_lng) < 1e-4 AND ABS(p_lat) < 1e-4) THEN
        RETURN QUERY SELECT
            'UNKNOWN'::VARCHAR(32),
            NULL::VARCHAR(128),
            NULL::VARCHAR(32),
            NULL::INTEGER,
            NULL::VARCHAR(255),
            NULL::VARCHAR(64),
            -1.0::DOUBLE PRECISION,
            FALSE,
            'Coordinates outside valid EPSG:4326 bounds or uninitialized [0, 0]. Environmental hazard status could not be evaluated.'::TEXT,
            NULL::VARCHAR(64),
            NULL::VARCHAR(255),
            NOW();
        RETURN;
    END IF;

    v_eval_pt := ST_SetSRID(ST_Point(p_lng, p_lat), 4326);
    v_eval_pt_utm := ST_Transform(v_eval_pt, 32734);

    -- 1. Check exact intersection inside or on boundary of any mapped hazard polygon (bounded LIMIT 25)
    RETURN QUERY
    SELECT
        'HAZARD_INTERSECTS'::VARCHAR(32) AS verdict,
        h.id AS hazard_id,
        h.hazard_type,
        h.recurrence_interval,
        h.watercourse_or_reach,
        h.source_authority,
        0.0::DOUBLE PRECISION AS distance_meters,
        TRUE AS development_restricted,
        h.regulatory_notice AS statutory_notice,
        h.dataset_id,
        h.gazette_ref,
        h.retrieved_at
    FROM public.planning_environmental_hazard_zones h
    WHERE ST_Intersects(h.geom, v_eval_pt)
    ORDER BY CASE h.hazard_type
        WHEN 'coastal_setback_25yr' THEN 1
        WHEN 'coastal_setback_100yr' THEN 2
        WHEN 'flood_1_100' THEN 3
        WHEN 'flood_1_50' THEN 4
        WHEN 'hwm_buffer_100m' THEN 5
        WHEN 'wetland' THEN 6
        WHEN 'watercourse' THEN 7
        ELSE 99
    END ASC
    LIMIT 25;

    IF FOUND THEN
        RETURN;
    END IF;

    -- 2. Check 100m metric buffer proximity via UTM Zone 34S (EPSG:32734)
    RETURN QUERY
    SELECT
        'BUFFER_PROXIMITY'::VARCHAR(32) AS verdict,
        h.id AS hazard_id,
        h.hazard_type,
        h.recurrence_interval,
        h.watercourse_or_reach,
        h.source_authority,
        ST_Distance(v_eval_pt_utm, ST_Transform(h.geom, 32734)) AS distance_meters,
        FALSE AS development_restricted,
        h.regulatory_notice AS statutory_notice,
        h.dataset_id,
        h.gazette_ref,
        h.retrieved_at
    FROM public.planning_environmental_hazard_zones h
    WHERE ST_DWithin(ST_Transform(h.geom, 32734), v_eval_pt_utm, 100.0)
    ORDER BY CASE h.hazard_type
                 WHEN 'coastal_setback_25yr' THEN 1
                 WHEN 'coastal_setback_100yr' THEN 2
                 WHEN 'flood_1_100' THEN 3
                 WHEN 'flood_1_50' THEN 4
                 WHEN 'hwm_buffer_100m' THEN 5
                 WHEN 'wetland' THEN 6
                 WHEN 'watercourse' THEN 7
                 ELSE 99
             END ASC,
             ST_Distance(v_eval_pt_utm, ST_Transform(h.geom, 32734)) ASC
    LIMIT 25;

    IF FOUND THEN
        RETURN;
    END IF;

    -- 3. Beyond 100m: NO_MAPPED_INTERSECTION with nearest metric distance (never claims "flood-clear")
    RETURN QUERY
    SELECT
        'NO_MAPPED_INTERSECTION'::VARCHAR(32) AS verdict,
        NULL::VARCHAR(128) AS hazard_id,
        NULL::VARCHAR(32) AS hazard_type,
        NULL::INTEGER AS recurrence_interval,
        NULL::VARCHAR(255) AS watercourse_or_reach,
        NULL::VARCHAR(64) AS source_authority,
        COALESCE(MIN(ST_Distance(v_eval_pt_utm, ST_Transform(h.geom, 32734))), -1.0) AS distance_meters,
        FALSE AS development_restricted,
        'No mapped hazard intersection in named City of Cape Town / WCG datasets. Municipal 1:100-year floodlines remain unmapped pending official release; unmodeled micro-catchments, stormwater ponding, or storm surge variance may apply.'::TEXT AS statutory_notice,
        NULL::VARCHAR(64) AS dataset_id,
        NULL::VARCHAR(255) AS gazette_ref,
        MAX(h.retrieved_at) AS retrieved_at
    FROM public.planning_environmental_hazard_zones h;
END;
$$ LANGUAGE plpgsql STABLE;

-- Parcel polygon / multipolygon evaluation via UTM Zone 34S (EPSG:32734)
CREATE OR REPLACE FUNCTION public.evaluate_parcel_geometry_environmental_hazards(
    p_geojson TEXT
)
RETURNS TABLE (
    verdict VARCHAR(32),
    hazard_id VARCHAR(128),
    hazard_type VARCHAR(32),
    recurrence_interval INTEGER,
    watercourse_or_reach VARCHAR(255),
    source_authority VARCHAR(64),
    distance_meters DOUBLE PRECISION,
    development_restricted BOOLEAN,
    statutory_notice TEXT,
    dataset_id VARCHAR(64),
    gazette_ref VARCHAR(255),
    retrieved_at TIMESTAMPTZ
) AS $$
DECLARE
    v_eval_geom GEOMETRY;
    v_eval_geom_utm GEOMETRY;
    v_centroid GEOMETRY;
BEGIN
    IF p_geojson IS NULL OR LENGTH(TRIM(p_geojson)) = 0 THEN
        RETURN QUERY SELECT * FROM public.evaluate_parcel_environmental_hazards(NULL, NULL);
        RETURN;
    END IF;

    v_eval_geom := ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(p_geojson), 4326));
    IF v_eval_geom IS NULL OR ST_IsEmpty(v_eval_geom) THEN
        RETURN QUERY SELECT * FROM public.evaluate_parcel_environmental_hazards(NULL, NULL);
        RETURN;
    END IF;

    v_centroid := ST_Centroid(v_eval_geom);
    IF ABS(ST_X(v_centroid)) < 1e-4 AND ABS(ST_Y(v_centroid)) < 1e-4 THEN
        RETURN QUERY SELECT * FROM public.evaluate_parcel_environmental_hazards(0.0, 0.0);
        RETURN;
    END IF;

    v_eval_geom_utm := ST_Transform(v_eval_geom, 32734);

    -- 1. Direct parcel boundary intersection
    RETURN QUERY
    SELECT
        'HAZARD_INTERSECTS'::VARCHAR(32) AS verdict,
        h.id AS hazard_id,
        h.hazard_type,
        h.recurrence_interval,
        h.watercourse_or_reach,
        h.source_authority,
        0.0::DOUBLE PRECISION AS distance_meters,
        TRUE AS development_restricted,
        h.regulatory_notice AS statutory_notice,
        h.dataset_id,
        h.gazette_ref,
        h.retrieved_at
    FROM public.planning_environmental_hazard_zones h
    WHERE ST_Intersects(h.geom, v_eval_geom)
    ORDER BY CASE h.hazard_type
        WHEN 'coastal_setback_25yr' THEN 1
        WHEN 'coastal_setback_100yr' THEN 2
        WHEN 'flood_1_100' THEN 3
        WHEN 'flood_1_50' THEN 4
        WHEN 'hwm_buffer_100m' THEN 5
        WHEN 'wetland' THEN 6
        WHEN 'watercourse' THEN 7
        ELSE 99
    END ASC
    LIMIT 25;

    IF FOUND THEN
        RETURN;
    END IF;

    -- 2. 100m metric buffer proximity in UTM Zone 34S
    RETURN QUERY
    SELECT
        'BUFFER_PROXIMITY'::VARCHAR(32) AS verdict,
        h.id AS hazard_id,
        h.hazard_type,
        h.recurrence_interval,
        h.watercourse_or_reach,
        h.source_authority,
        ST_Distance(v_eval_geom_utm, ST_Transform(h.geom, 32734)) AS distance_meters,
        FALSE AS development_restricted,
        h.regulatory_notice AS statutory_notice,
        h.dataset_id,
        h.gazette_ref,
        h.retrieved_at
    FROM public.planning_environmental_hazard_zones h
    WHERE ST_DWithin(ST_Transform(h.geom, 32734), v_eval_geom_utm, 100.0)
    ORDER BY CASE h.hazard_type
                 WHEN 'coastal_setback_25yr' THEN 1
                 WHEN 'coastal_setback_100yr' THEN 2
                 WHEN 'flood_1_100' THEN 3
                 WHEN 'flood_1_50' THEN 4
                 WHEN 'hwm_buffer_100m' THEN 5
                 WHEN 'wetland' THEN 6
                 WHEN 'watercourse' THEN 7
                 ELSE 99
             END ASC,
             ST_Distance(v_eval_geom_utm, ST_Transform(h.geom, 32734)) ASC
    LIMIT 25;

    IF FOUND THEN
        RETURN;
    END IF;

    -- 3. Beyond 100m
    RETURN QUERY
    SELECT
        'NO_MAPPED_INTERSECTION'::VARCHAR(32) AS verdict,
        NULL::VARCHAR(128) AS hazard_id,
        NULL::VARCHAR(32) AS hazard_type,
        NULL::INTEGER AS recurrence_interval,
        NULL::VARCHAR(255) AS watercourse_or_reach,
        NULL::VARCHAR(64) AS source_authority,
        COALESCE(MIN(ST_Distance(v_eval_geom_utm, ST_Transform(h.geom, 32734))), -1.0) AS distance_meters,
        FALSE AS development_restricted,
        'No mapped hazard intersection in named City of Cape Town / WCG datasets. Municipal 1:100-year floodlines remain unmapped pending official release; unmodeled micro-catchments, stormwater ponding, or storm surge variance may apply.'::TEXT AS statutory_notice,
        NULL::VARCHAR(64) AS dataset_id,
        NULL::VARCHAR(255) AS gazette_ref,
        MAX(h.retrieved_at) AS retrieved_at
    FROM public.planning_environmental_hazard_zones h;
END;
$$ LANGUAGE plpgsql STABLE;

-- Dynamic Mapbox Vector Tile (MVT) generator for /api/tiles/environmental_hazards/{z}/{x}/{y}.pbf
CREATE OR REPLACE FUNCTION public.get_environmental_hazards_mvt(
    p_z INTEGER,
    p_x INTEGER,
    p_y INTEGER
)
RETURNS BYTEA AS $$
DECLARE
    v_bounds GEOMETRY;
    v_bounds_4326 GEOMETRY;
    v_mvt BYTEA;
BEGIN
    IF p_z < 6 OR p_z > 22 OR p_x < 0 OR p_y < 0 THEN
        RETURN NULL;
    END IF;

    v_bounds := ST_TileEnvelope(p_z, p_x, p_y);
    v_bounds_4326 := ST_Transform(v_bounds, 4326);

    WITH tile_features AS (
        SELECT
            h.id AS hazard_id,
            h.hazard_type,
            h.recurrence_interval,
            h.watercourse_or_reach,
            h.source_authority,
            h.dataset_id,
            ST_AsMVTGeom(
                ST_Transform(h.geom, 3857),
                v_bounds,
                4096,
                256,
                TRUE
            ) AS geom
        FROM public.planning_environmental_hazard_zones h
        WHERE h.geom && v_bounds_4326
          AND ST_Intersects(h.geom, v_bounds_4326)
        LIMIT 5000
    )
    SELECT ST_AsMVT(tile_features, 'environmental_hazards', 4096, 'geom')
    INTO v_mvt
    FROM tile_features
    WHERE geom IS NOT NULL;

    RETURN v_mvt;
END;
$$ LANGUAGE plpgsql STABLE;
