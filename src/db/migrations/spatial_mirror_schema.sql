/**
 * ============================================================
 * FILE: src/db/migrations/spatial_mirror_schema.sql
 * PURPOSE:
 *   Additive PostGIS migration establishing the `spatial_mirror`
 *   schema for scheduled municipal screening data (Building Plan
 *   Approvals, HPOZ polygons, and Cadastre parcel boundaries)
 *   with GiST spatial indexes and `(erf_number, suburb)` indexes.
 *
 * RESPONSIBILITIES:
 *   - Create `spatial_mirror` schema and PostGIS extension
 *   - Create `sync_snapshots` for atomic snapshot swaps and audit logs
 *   - Create `building_plan_approvals` with `(erf_number, suburb)` and
 *     `(snapshot_id, erf_number, normalized_suburb)` composite indexes
 *   - Create `hpoz_polygons` and `cadastre_parcels` with PostGIS
 *     `geometry(Geometry, 4326)` columns and GiST spatial indexes
 *
 * ARCHITECTURAL INVARIANTS:
 *   - Purely additive; does not alter existing public tables.
 *   - All geometries stored in EPSG:4326 [longitude, latitude].
 *   - Reversible downgrade: DROP SCHEMA spatial_mirror CASCADE.
 * ============================================================
 */

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE SCHEMA IF NOT EXISTS spatial_mirror;

-- 1. Snapshot ledger for atomic staging -> active promotion
CREATE TABLE IF NOT EXISTS spatial_mirror.sync_snapshots (
  id TEXT PRIMARY KEY,
  dataset_key TEXT NOT NULL CHECK (dataset_key IN ('building_plan_approvals', 'hpoz_polygons', 'cadastre_parcels')),
  status TEXT NOT NULL DEFAULT 'staging' CHECK (status IN ('staging', 'active', 'failed', 'superseded')),
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  row_count INTEGER NOT NULL DEFAULT 0,
  page_count INTEGER NOT NULL DEFAULT 0,
  source_host TEXT NOT NULL,
  source_url TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  synced_at TIMESTAMPTZ,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_mirror_snapshots_dataset_active
  ON spatial_mirror.sync_snapshots (dataset_key, is_active);

CREATE UNIQUE INDEX IF NOT EXISTS uq_mirror_snapshots_single_active
  ON spatial_mirror.sync_snapshots (dataset_key)
  WHERE is_active = TRUE;

-- 2. Building Plan Approvals mirror
CREATE TABLE IF NOT EXISTS spatial_mirror.building_plan_approvals (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES spatial_mirror.sync_snapshots(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL,
  erf_number TEXT NOT NULL,
  suburb TEXT NOT NULL,
  normalized_suburb TEXT NOT NULL,
  case_type TEXT,
  type_of_work_description TEXT,
  submission_date TEXT,
  approval_date TEXT,
  commencement_date TEXT,
  completion_date TEXT,
  area_of_new_work_m2 DOUBLE PRECISION,
  number_of_units INTEGER,
  building_work_value_zar DOUBLE PRECISION,
  financial_year TEXT,
  district_office TEXT,
  stage TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mirror_bpa_erf_suburb
  ON spatial_mirror.building_plan_approvals (erf_number, suburb);

CREATE INDEX IF NOT EXISTS idx_mirror_bpa_snapshot_erf_norm_suburb
  ON spatial_mirror.building_plan_approvals (snapshot_id, erf_number, normalized_suburb);

-- 3. Production HPOZ Polygons mirror
CREATE TABLE IF NOT EXISTS spatial_mirror.hpoz_polygons (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES spatial_mirror.sync_snapshots(id) ON DELETE CASCADE,
  zone_id TEXT NOT NULL,
  zone_name TEXT NOT NULL,
  grading TEXT NOT NULL,
  proclamation_gazette TEXT NOT NULL,
  protection_tier TEXT NOT NULL,
  regulatory_notice TEXT NOT NULL,
  management_level TEXT,
  statement_of_significance TEXT,
  special_provisions TEXT,
  plan_number TEXT,
  file_number TEXT,
  min_lng DOUBLE PRECISION NOT NULL,
  min_lat DOUBLE PRECISION NOT NULL,
  max_lng DOUBLE PRECISION NOT NULL,
  max_lat DOUBLE PRECISION NOT NULL,
  geometry_geojson JSONB NOT NULL,
  geom geometry(Geometry, 4326) GENERATED ALWAYS AS (ST_SetSRID(ST_GeomFromGeoJSON(geometry_geojson::text), 4326)) STORED
);

CREATE INDEX IF NOT EXISTS idx_mirror_hpoz_snapshot
  ON spatial_mirror.hpoz_polygons (snapshot_id);

CREATE INDEX IF NOT EXISTS idx_mirror_hpoz_geom_gist
  ON spatial_mirror.hpoz_polygons USING GIST (geom);

CREATE INDEX IF NOT EXISTS idx_mirror_hpoz_bbox
  ON spatial_mirror.hpoz_polygons (snapshot_id, min_lng, max_lng, min_lat, max_lat);

-- 4. Cadastre Parcel Boundaries mirror
CREATE TABLE IF NOT EXISTS spatial_mirror.cadastre_parcels (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES spatial_mirror.sync_snapshots(id) ON DELETE CASCADE,
  prcl_key TEXT NOT NULL,
  sg26 TEXT,
  sg21 TEXT,
  erf_number TEXT NOT NULL,
  suburb TEXT NOT NULL,
  normalized_suburb TEXT NOT NULL,
  min_lng DOUBLE PRECISION NOT NULL,
  min_lat DOUBLE PRECISION NOT NULL,
  max_lng DOUBLE PRECISION NOT NULL,
  max_lat DOUBLE PRECISION NOT NULL,
  geometry_geojson JSONB NOT NULL,
  geom geometry(Geometry, 4326) GENERATED ALWAYS AS (ST_SetSRID(ST_GeomFromGeoJSON(geometry_geojson::text), 4326)) STORED
);

CREATE INDEX IF NOT EXISTS idx_mirror_cadastre_erf_suburb
  ON spatial_mirror.cadastre_parcels (erf_number, suburb);

CREATE INDEX IF NOT EXISTS idx_mirror_cadastre_snapshot_prcl_key
  ON spatial_mirror.cadastre_parcels (snapshot_id, prcl_key);

CREATE INDEX IF NOT EXISTS idx_mirror_cadastre_geom_gist
  ON spatial_mirror.cadastre_parcels USING GIST (geom);

CREATE INDEX IF NOT EXISTS idx_mirror_cadastre_bbox
  ON spatial_mirror.cadastre_parcels (snapshot_id, min_lng, max_lng, min_lat, max_lat);
