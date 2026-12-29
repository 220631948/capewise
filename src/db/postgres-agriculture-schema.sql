-- ============================================================
-- FILE: src/db/postgres-agriculture-schema.sql
-- PURPOSE:
--   Production PostgreSQL + PostGIS DDL and GiST spatial indexes for
--   Western Cape provincial agricultural feeds, NDVI time series, and
--   tenant-isolated SALA/WARMS compliance records.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS provincial_farm_parcels (
  id SERIAL PRIMARY KEY,
  prcl_key TEXT NOT NULL UNIQUE,
  farm_name TEXT NOT NULL,
  portion_no TEXT NOT NULL,
  rd_name TEXT NOT NULL,
  district TEXT NOT NULL,
  municipality TEXT NOT NULL,
  area_m2 DOUBLE PRECISION NOT NULL,
  csg_link TEXT,
  centroid_lng DOUBLE PRECISION NOT NULL,
  centroid_lat DOUBLE PRECISION NOT NULL,
  geometry_geojson JSONB NOT NULL,
  geom GEOMETRY(Geometry, 4326) GENERATED ALWAYS AS (
    ST_SetSRID(ST_GeomFromGeoJSON(geometry_geojson::text), 4326)
  ) STORED,
  source_provider TEXT NOT NULL,
  source_url TEXT NOT NULL,
  provenance_status TEXT NOT NULL DEFAULT 'live',
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_provincial_farm_parcels_geom
  ON provincial_farm_parcels USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_provincial_farm_parcels_rd_name
  ON provincial_farm_parcels (rd_name);
CREATE INDEX IF NOT EXISTS idx_provincial_farm_parcels_district
  ON provincial_farm_parcels (district);

CREATE TABLE IF NOT EXISTS capenature_protected_areas (
  id SERIAL PRIMARY KEY,
  site_code TEXT NOT NULL UNIQUE,
  site_name TEXT NOT NULL,
  category TEXT NOT NULL,
  biome TEXT NOT NULL,
  centroid_lng DOUBLE PRECISION NOT NULL,
  centroid_lat DOUBLE PRECISION NOT NULL,
  geometry_geojson JSONB NOT NULL,
  geom GEOMETRY(Geometry, 4326) GENERATED ALWAYS AS (
    ST_SetSRID(ST_GeomFromGeoJSON(geometry_geojson::text), 4326)
  ) STORED,
  source_provider TEXT NOT NULL,
  source_url TEXT NOT NULL,
  provenance_status TEXT NOT NULL DEFAULT 'live',
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_capenature_protected_areas_geom
  ON capenature_protected_areas USING GIST (geom);

CREATE TABLE IF NOT EXISTS dws_quaternary_catchments (
  id SERIAL PRIMARY KEY,
  quaternary_code TEXT NOT NULL UNIQUE,
  water_management_area TEXT NOT NULL,
  river_basin TEXT NOT NULL,
  mean_annual_runoff_mm DOUBLE PRECISION NOT NULL,
  groundwater_yield_lps DOUBLE PRECISION NOT NULL,
  aquifer_type TEXT NOT NULL,
  water_stress_tier TEXT NOT NULL,
  centroid_lng DOUBLE PRECISION NOT NULL,
  centroid_lat DOUBLE PRECISION NOT NULL,
  geometry_geojson JSONB NOT NULL,
  geom GEOMETRY(Geometry, 4326) GENERATED ALWAYS AS (
    ST_SetSRID(ST_GeomFromGeoJSON(geometry_geojson::text), 4326)
  ) STORED,
  source_provider TEXT NOT NULL,
  source_url TEXT NOT NULL,
  provenance_status TEXT NOT NULL DEFAULT 'live',
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dws_quaternary_catchments_geom
  ON dws_quaternary_catchments USING GIST (geom);

CREATE TABLE IF NOT EXISTS wcg_agro_climatic_soils (
  id SERIAL PRIMARY KEY,
  soil_code TEXT NOT NULL UNIQUE,
  soil_association TEXT NOT NULL,
  capability_class TEXT NOT NULL,
  dominant_texture TEXT NOT NULL,
  effective_depth_cm INTEGER NOT NULL,
  annual_rainfall_mm INTEGER NOT NULL,
  chill_units INTEGER NOT NULL,
  viticulture_suitability TEXT NOT NULL,
  centroid_lng DOUBLE PRECISION NOT NULL,
  centroid_lat DOUBLE PRECISION NOT NULL,
  geometry_geojson JSONB NOT NULL,
  geom GEOMETRY(Geometry, 4326) GENERATED ALWAYS AS (
    ST_SetSRID(ST_GeomFromGeoJSON(geometry_geojson::text), 4326)
  ) STORED,
  source_provider TEXT NOT NULL,
  source_url TEXT NOT NULL,
  provenance_status TEXT NOT NULL DEFAULT 'live',
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wcg_agro_climatic_soils_geom
  ON wcg_agro_climatic_soils USING GIST (geom);

CREATE TABLE IF NOT EXISTS farm_ndvi_time_series (
  id SERIAL PRIMARY KEY,
  prcl_key TEXT NOT NULL,
  season_label TEXT NOT NULL,
  year INTEGER NOT NULL,
  quarter INTEGER NOT NULL,
  mean_ndvi DOUBLE PRECISION,
  min_ndvi DOUBLE PRECISION,
  max_ndvi DOUBLE PRECISION,
  cloud_cover_percent DOUBLE PRECISION,
  scene_id TEXT,
  acquisition_date TEXT,
  data_availability TEXT NOT NULL DEFAULT 'available',
  source_provider TEXT NOT NULL,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_farm_ndvi_time_series_prcl_key
  ON farm_ndvi_time_series (prcl_key, year, quarter);

CREATE TABLE IF NOT EXISTS agriculture_compliance_records (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  prcl_key TEXT NOT NULL,
  deal_id TEXT,
  sala_status TEXT NOT NULL DEFAULT 'screening_required',
  sala_subdivision_proposed BOOLEAN NOT NULL DEFAULT FALSE,
  sala_consent_number TEXT,
  sala_notes TEXT,
  warms_status TEXT NOT NULL DEFAULT 'unverified',
  warms_registration_number TEXT,
  warms_section21_uses JSONB NOT NULL DEFAULT '[]'::jsonb,
  warms_annual_volume_m3 DOUBLE PRECISION,
  evidence_documents JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by_uid TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agriculture_compliance_tenant_id
  ON agriculture_compliance_records (tenant_id, prcl_key);

CREATE TABLE IF NOT EXISTS provincial_ingestion_runs (
  id TEXT PRIMARY KEY,
  feed_id TEXT NOT NULL,
  status TEXT NOT NULL,
  records_upserted INTEGER NOT NULL DEFAULT 0,
  source_url TEXT NOT NULL,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
