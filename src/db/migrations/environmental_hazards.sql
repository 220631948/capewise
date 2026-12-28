-- ============================================================
-- MIGRATION: environmental_hazards.sql
-- PURPOSE:
--   PostGIS relational schema and spatial evaluation function for
--   City of Cape Town environmental hazards (PBI-016 / FEAT-SPAT-002).
--   Demarcates 1:50/1:100 yr floodlines, 25/100 yr coastal setbacks,
--   and 100m High-Water Mark buffers under NWA §144 and CoCT By-Law 2020.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.planning_environmental_hazard_zones (
    id VARCHAR(64) PRIMARY KEY,
    hazard_type VARCHAR(32) NOT NULL,            -- 'flood_1_50', 'flood_1_100', 'coastal_setback_25yr', 'coastal_setback_100yr', 'hwm_buffer_100m'
    recurrence_interval INTEGER,                 -- 50, 100, 25, or NULL
    watercourse_or_reach VARCHAR(255) NOT NULL,  -- e.g. 'Diep River Corridor', 'False Bay Coastal Reach'
    source_authority VARCHAR(64) NOT NULL,       -- 'City of Cape Town', 'Western Cape Government', 'Department of Water and Sanitation'
    gazette_ref VARCHAR(255) NOT NULL,           -- e.g. 'Provincial Gazette 8339 / CoCT Policy 21142'
    regulatory_notice TEXT NOT NULL,
    effective_date DATE,
    source_url VARCHAR(512),
    retrieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    geom GEOMETRY(Polygon, 4326) NOT NULL
);

-- GiST spatial index on WGS84 interchange geometry
CREATE INDEX IF NOT EXISTS idx_env_hazards_geom 
ON public.planning_environmental_hazard_zones USING GIST (geom);

-- Statutory metric spatial query via UTM Zone 34S (EPSG:32734)
-- QDR-071 & QDR-088 compliant
CREATE OR REPLACE FUNCTION public.evaluate_parcel_environmental_hazards(
    p_lng DOUBLE PRECISION,
    p_lat DOUBLE PRECISION
)
RETURNS TABLE (
    verdict VARCHAR(32),
    hazard_id VARCHAR(64),
    hazard_type VARCHAR(32),
    recurrence_interval INTEGER,
    watercourse_or_reach VARCHAR(255),
    source_authority VARCHAR(64),
    distance_meters DOUBLE PRECISION,
    development_restricted BOOLEAN,
    statutory_notice TEXT
) AS $$
DECLARE
    v_eval_pt GEOMETRY;
    v_eval_pt_utm GEOMETRY;
BEGIN
    -- Guard against NULL, NaN, out-of-range, and Null Island epsilon 1e-4
    IF p_lng IS NULL OR p_lat IS NULL
       OR p_lng = 'NaN'::DOUBLE PRECISION OR p_lat = 'NaN'::DOUBLE PRECISION
       OR p_lng < -180.0 OR p_lng > 180.0
       OR p_lat < -90.0 OR p_lat > 90.0
       OR (ABS(p_lng) < 1e-4 AND ABS(p_lat) < 1e-4)
    THEN
        RETURN QUERY SELECT 
            'UNKNOWN'::VARCHAR(32), NULL::VARCHAR(64), NULL::VARCHAR(32), 
            NULL::INTEGER, NULL::VARCHAR(255), NULL::VARCHAR(64), 
            -1.0::DOUBLE PRECISION, FALSE,
            'Coordinates outside valid EPSG:4326 bounds or uninitialized [0, 0]. Environmental hazard status could not be evaluated.'::TEXT;
        RETURN;
    END IF;

    -- Fail-closed guard: empty hazard table must return UNKNOWN, never NO_MAPPED_INTERSECTION
    IF NOT EXISTS (SELECT 1 FROM public.planning_environmental_hazard_zones LIMIT 1) THEN
        RETURN QUERY SELECT 
            'UNKNOWN'::VARCHAR(32), NULL::VARCHAR(64), NULL::VARCHAR(32), 
            NULL::INTEGER, NULL::VARCHAR(255), NULL::VARCHAR(64), 
            -1.0::DOUBLE PRECISION, FALSE,
            'Environmental hazard dataset is unavailable or empty. Spatial floodline and coastal setback status is unverified.'::TEXT;
        RETURN;
    END IF;

    v_eval_pt := ST_SetSRID(ST_Point(p_lng, p_lat), 4326);
    v_eval_pt_utm := ST_Transform(v_eval_pt, 32734);

    -- 1. Check exact intersection inside or on boundary of any mapped hazard polygon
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
        h.regulatory_notice AS statutory_notice
    FROM public.planning_environmental_hazard_zones h
    WHERE ST_Intersects(h.geom, v_eval_pt)
    ORDER BY CASE h.hazard_type
        WHEN 'coastal_setback_25yr' THEN 1
        WHEN 'coastal_setback_100yr' THEN 2
        WHEN 'flood_1_100' THEN 3
        WHEN 'flood_1_50' THEN 4
        WHEN 'hwm_buffer_100m' THEN 5
        ELSE 99
    END ASC
    LIMIT 1;

    IF FOUND THEN
        RETURN;
    END IF;

    -- 2. Check 100m metric buffer proximity via UTM Zone 34S (EPSG:32734)
    -- Apply HAZARD_PRECEDENCE first and metric distance second (aligned with EnvironmentalHazardService)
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
        h.regulatory_notice AS statutory_notice
    FROM public.planning_environmental_hazard_zones h
    WHERE ST_DWithin(v_eval_pt_utm, ST_Transform(h.geom, 32734), 100.0)
    ORDER BY CASE h.hazard_type
                 WHEN 'coastal_setback_25yr' THEN 1
                 WHEN 'coastal_setback_100yr' THEN 2
                 WHEN 'flood_1_100' THEN 3
                 WHEN 'flood_1_50' THEN 4
                 WHEN 'hwm_buffer_100m' THEN 5
                 ELSE 99
             END ASC,
             ST_Distance(v_eval_pt_utm, ST_Transform(h.geom, 32734)) ASC
    LIMIT 1;

    IF FOUND THEN
        RETURN;
    END IF;

    -- 3. Beyond 100m: QDR-088 NO_MAPPED_INTERSECTION with nearest distance
    RETURN QUERY
    SELECT 
        'NO_MAPPED_INTERSECTION'::VARCHAR(32) AS verdict,
        NULL::VARCHAR(64) AS hazard_id,
        NULL::VARCHAR(32) AS hazard_type,
        NULL::INTEGER AS recurrence_interval,
        NULL::VARCHAR(255) AS watercourse_or_reach,
        NULL::VARCHAR(64) AS source_authority,
        COALESCE(MIN(ST_Distance(v_eval_pt_utm, ST_Transform(h.geom, 32734))), -1.0) AS distance_meters,
        FALSE AS development_restricted,
        'No mapped hazard intersection in named City of Cape Town / WCG dataset. Unmapped micro-catchment, stormwater ponding, or climate sea-level variance may apply.'::TEXT AS statutory_notice
    FROM public.planning_environmental_hazard_zones h;
END;
$$ LANGUAGE plpgsql STABLE;
