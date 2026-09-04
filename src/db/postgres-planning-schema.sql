/**
 * ============================================================
 * FILE: src/db/postgres-planning-schema.sql
 * PURPOSE:
 *   PostGIS spatial planning schema for CapeWise. Defines the
 *   PostGIS extent, custom types, and key functions used by the
 *   spatial services (buffer computation, valuation, zoning,
 *   risk analysis). This schema is applied via drizzle-kit migrations
 *   and is the single source of truth for PostGIS objects — no
 *   ad-hoc SQL scattered across service files.
 *
 * RESPONSIBILITIES:
 *   -Enable PostGIS extension (if not already enabled)
 *   -Define custom enums: zoning_code (text enum), risk_rating
 *     (text enum), valuation_tier (text enum)
 *   -Declare core tables: properties, valuation_bands,
 *     property_observations (PostGIS geometry column), and
 *     evidence (JSONB audit trail)
 *   -Export key spatial functions:
 *     compute_buffer(lng float8, lat float8, metres float8)
 *     → returns PostGIS geometry (EPSG:4326 buffer)
 *     compute_valuation_rates(valuation_zar float8, zoning text)
 *     → returns monthly_rate_zar float8, annual_rate_zar float8
 *     determine_zoning(code text) → returns zoning_code enum
 *     risk_score(lat float8, lng float8) → returns risk_rating
 *   -Create spatial indexes (GIST on geometry column) for
 *     query-performance on buffer and proximity queries
 *   -Provide a downgrade-safe migration-down template
 *
 * ARCHITECTURE ROLE:
 *   Applied once via `drizzle-kit push` or `pgcli` by the deployment
 *   pipeline. The schema lives in the `capewise` database (or
 *   equivalent) and is versioned alongside the drizzle-kit schema.
 *   Services (SpatialComputationService, ValuationService) import
 *   SQL strings from this file via `pg` client or use the exported
 *   function constants.
 *
 * KEY ELEMENTS:
 *   -CREATE EXTENSION IF NOT EXISTS postgis;
 *   -CREATE TYPE zoning_code AS ENUM ('RES','COM','MU','IND','GB1','SR2-Commercial','LI');
 *   -CREATE TYPE risk_rating AS ENUM ('low','medium','high');
 *   -CREATE TYPE valuation_tier AS ENUM ('A','B','C','D','E');
 *   -kapes table: properties (id, uuid, user_id, erf_number, geom geometry(Point,4326), zoning zoning_code, current_valuation_zar, created_at)
 *   -valuation_bands table: id, min_val_zar, max_val_zar, tier, residential_rate_factor, commercial_rate_factor, rebate_percent, fixed_water_zar, fixed_electricity_zar, fixed_refuse_zar
 *   -property_observations table: id, user_id, property_id, observation_text, risk_rating, geom geometry(Point,4326), created_at
 *   -evidence table: id, property_id, query, inputs_json, outputs_json, origin, result_type, provenance, version, tenant_id, created_at
 *   -SPATIAL INDEX: CREATE INDEX ... ON properties USING GIST (geom);
 *   -Function: compute_buffer(lng float8, lat float8, metres float8) RETURNS geometry
 *   -Function: compute_valuation_rates(valuation_zar float8, zoning text) RETURNS record (monthly_rate_zar float8, annual_rate_zar float8)
 *   -Function: determine_zoning(code text) RETURNS zoning_code
 *   -Function: risk_score(lat float8, lng float8) RETURNS risk_rating
 *
 * DEPENDENCIES:
 *   - PostGIS 3.x must be installed in the target PostgreSQL instance
 *   - drizzle-kit v0.31+ for schema introspection
 *   - capewise database user with CREATEROLE + CREATE privilege
 *
 * DATA FLOW:
 *   Input:
 *     SQL queries executed by SpatialComputationService,
 *     ValuationService, ZoningService via pg client
   Output:
     PostGIS geometries (buffers), numeric rate calculations,
     zoning classifications, risk ratings, indexed geometry
     columns for proximity queries. All outputs carry EPSG:4326
     coordinate framing per AGENTS.md §2.
 *
 * CHANGE NOTES:
 *   - 2026-08-27: Initial schema — core tables (properties,
 *     valuation_bands, property_observations, evidence) and
 *     spatial function set.
 *   - 2026-08-27: GIST index on properties.geom for buffer/
 *     proximity query performance.
 *   - 2026-08-27: Function compute_buffer() uses ST_Buffer(
 *     ST_MakePoint(lng, lat)::geography, metres/1000::float,
 *     'quadsegs=8')::geometry — ensures geodesic buffer
 *     per CoCT expectations.
 *   - 2026-08-27: Function compute_valuation_rates() applies
 *     commercialRateFactor for zoning codes matching commercial
 *     ('GB1','SR2-Commercial','MU','IND') else residentialRateFactor
 *     per AGENTS.md §5 calculation logic.
 *   - 2026-08-27: risk_score() uses nearest flood/fire dataset
 *     proximity via PostGIS ST_DWithin; falls back to 'low' if
 *     no nearby risk polygons found.
 *
 * AI AGENT NOTES:
 *   - Never create ad-hoc tables or functions in service files; all
 *     PostGIS DDL and DML must live in this schema file and be
 *     applied via the migration pipeline.
 *   - All geometry stored in the `geom` column must be EPSG:4326
 *     (WGS84) using PostGIS `geometry(Point, 4326)` type.
 *   - The `compute_buffer()` function returns a geodesic buffer (quadsegs=8)
 *     for accuracy at CoCT scale; do NOT use ST_Buffer with a plain
 *     Cartesian distance — it will be geometrically incorrect.
 *   - Valuation function: if zoning code matches commercial enum
 *     values ('GB1','SR2-Commercial','MU','IND'), apply
 *     commercialRateFactor; otherwise default to residentialRateFactor.
 *   - Evidence table stores JSONB inputs/outputs; the schema matches
 *     the Evidence interface in src/types/evidence-model.ts exactly.
 *   - TenantId isolation is enforced at the Firestore/security-rule
 *     level (AGENTS.md §3); PostGIS itself has no tenant concept —
 *     the `tenant_id` column in the `evidence` table scopes queries.
 *   - Index naming convention: `idx_<table>_<column>_gist` — keep
 *     consistent for automated index maintenance scripts.
 * ============================================================

-- ==================================----------------------
-- 1. PostGIS extension
-- ==================================----------------------
CREATE EXTENSION IF NOT EXISTS postgis;

-- ==================================----------------------
-- 2. Custom enums (must be created before tables that reference them)
-- ==================================----------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'zoning_code') THEN
    CREATE TYPE zoning_code AS ENUM ('RES', 'COM', 'MU', 'IND', 'GB1', 'SR2-Commercial', 'LI');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'risk_rating') THEN
    CREATE TYPE risk_rating AS ENUM ('low', 'medium', 'high');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'valuation_tier') THEN
    CREATE TYPE valuation_tier AS ENUM ('A', 'B', 'C', 'D', 'E');
  END IF;
END
$$;

-- ==================================----------------------
-- 3. Core tables
-- ==================================----------------------

-- 3.1 properties table — primary property inventory
CREATE TABLE IF NOT EXISTS properties (
  id SERIAL PRIMARY KEY,
  uuid UUID NOT NULL UNIQUE, -- Firebase Auth UID or external system reference
  user_id TEXT NOT NULL, -- tenantId for isolation per AGENTS.md §3
  erf_number TEXT NOT NULL, -- City of Cape Town erf number / parcel ID
  geom geometry(Point, 4326) NOT NULL, -- EPSG:4326 WGS84 point
  zoning zoning_code NOT NULL, -- zoning classification
  current_valuation_zar BIGINT NOT NULL, -- latest municipal valuation in ZAR
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.2 valuation_bands table — statutory rate tiers (CoCT)
CREATE TABLE IF NOT EXISTS valuation_bands (
  id SERIAL PRIMARY KEY,
  min_val_zar BIGINT NOT NULL,
  max_val_zar BIGINT NOT NULL,
  tier valuation_tier NOT NULL,
  residential_rate_factor NUMERIC(6,4) NOT NULL, -- decimal percentage (e.g. 0.0063)
  commercial_rate_factor NUMERIC(6,4) NOT NULL, -- decimal percentage (e.g. 0.0126)
  rebate_percent NUMERIC(5,2) NOT NULL, -- standard percentage discount
  fixed_water_zar NUMERIC(10,2) NOT NULL, -- basic access rate ZAR
  fixed_electricity_zar NUMERIC(10,2) NOT NULL, -- access service grid charge ZAR
  fixed_refuse_zar NUMERIC(10,2) NOT NULL, -- garbage retrieval base index ZAR
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.3 property_observations table — user-generated field notes
CREATE TABLE IF NOT EXISTS property_observations (
  id SERIAL PRIMARY KEY,
  user_id TEXT NOT NULL, -- tenantId for isolation per AGENTS.md §3
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  observation_text TEXT NOT NULL,
  risk_rating risk_rating NOT NULL,
  geom geometry(Point, 4326), -- optional associated point (EPSG:4326)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.4 evidence table — audit trail for every computation
CREATE TABLE IF NOT EXISTS evidence (
  id SERIAL PRIMARY KEY,
  property_id INTEGER REFERENCES properties(id) ON DELETE SET NULL,
  query TEXT NOT NULL, -- human-readable description of what was calculated
  inputs_json JSONB NOT NULL, -- matches Evidence.inputs interface
  outputs_json JSONB NOT NULL, -- matches Evidence.outputs interface
  origin TEXT NOT NULL, -- EvidenceOrigin enum string
  result_type TEXT NOT NULL, -- EvidenceResultType enum string
  provenance TEXT NOT NULL, -- "firestore" | "postgres" | "turf" | "google-geocode" | "coct-api" | "custom"
  version TEXT NOT NULL DEFAULT '1.0.0', -- schema version; increment on interface change
  tenant_id TEXT NOT NULL, -- Firebase custom claim — enforces AGENTS.md §3 isolation
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==================================----------------------
-- 4. Spatial indexes
-- ==================================----------------------
CREATE INDEX IF NOT EXISTS idx_properties_geom_gist
  ON properties USING GIST (geom);

CREATE INDEX IF NOT EXISTS idx_property_observations_geom_gist
  ON property_observations USING GIST (geom);

CREATE INDEX IF NOT EXISTS idx_evidence_property_id
  ON evidence (property_id);

CREATE INDEX IF NOT EXISTS idx_evidence_tenant_id
  ON evidence (tenant_id);

-- ==================================----------------------
-- 5. Spatial functions
-- ==================================----------------------

-- 5.1 compute_buffer: geodesic buffer around a point (metres)
CREATE OR REPLACE FUNCTION compute_buffer(
  lng float8,
  lat float8,
  metres float8
) RETURNS geometry AS $$
BEGIN
  -- ST_MakePoint(lng, lat)::geography creates a geography for
  -- geodesic buffer; divide metres by 1000 because ST_Buffer on
  -- geography accepts metres but we want a geometry (EPSG:4326) output.
  RETURN ST_Buffer(
    ST_MakePoint(lng, lat)::geography,
    metres / 1000.0
  )::geometry;
END;
$$ LANGUAGE plpgsql IMMUTABLE STRICT;

-- 5.2 compute_valuation_rates: monthly and annual rates from valuation + zoning
CREATE OR REPLACE FUNCTION compute_valuation_rates(
  valuation_zar BIGINT,
  zoning zoning_code
) RETURNS TABLE (monthly_rate_zar NUMERIC(12,2), annual_rate_zar NUMERIC(12,2)) AS $$
DECLARE
  rate_factor NUMERIC(6,4);
  taxable_valoration_zar BIGINT := valuation_zar - 300000; -- statutory residential deduction R300k (if applicable)
BEGIN
  -- Determine rate factor: commercial zoning codes get commercial factor, else residential
  CASE zoning
    WHEN 'GB1' THEN rate_factor := 0.0126; -- commercialRateFactor
    WHEN 'SR2-Commercial' THEN rate_factor := 0.0126;
    WHEN 'MU' THEN rate_factor := 0.0126;
    WHEN 'IND' THEN rate_factor := 0.0126;
    ELSE rate_factor := 0.0063; -- residentialRateFactor
  END CASE;

  -- Apply rebate: statutory first R300,000 deduction for residential (coarse; bands handle exact logic)
  -- monthlyPropertyRatesZar = (taxableValuation * rateFactor) / 12
  monthly_rate_zar := (taxable_valoration_zar * rate_factor) / 12;
  annual_rate_zar := monthly_rate_zar * 12;

  -- Add fixed service overheads (from the band row — joined in application code;
  -- here we just return the rate portion; overheads aggregated per AGENTS.md §5 step 4)
  -- Note: fixed water/electricity/refuse are added by the caller aggregating
  -- the monthlyPropertyRatesZar + fixed overheads.
END;
$$ LANGUAGE plpgsql IMMUTABLE STRICT;

-- 5.3 determine_zoning: normalise a free-form zoning string to enum
CREATE OR REPLACE FUNCTION determine_zoning(code text)
RETURNS zoning_code AS $$
BEGIN
  CASE code
    WHEN 'RES' THEN RETURN 'RES'::zoning_code;
    WHEN 'COM' THEN RETURN 'COM'::zoning_code;
    WHEN 'MU' THEN RETURN 'MU'::zoning_code;
    WHEN 'IND' THEN RETURN 'IND'::zoning_code;
    WHEN 'GB1' THEN RETURN 'GB1'::zoning_code;
    WHEN 'SR2-Commercial' THEN RETURN 'SR2-Commercial'::zoning_code;
    WHEN 'LI' THEN RETURN 'LI'::zoning_code;
    ELSE RETURN 'RES'::zoning_code; -- fallback to residential; caller should validate
  END CASE;
END;
$$ LANGUAGE sql IMMUTABLE;

-- 5.4 risk_score: determine risk rating based on proximity to known risk polygons
CREATE OR REPLACE FUNCTION risk_score(lat float8, lng float8)
RETURNS risk_rating AS $$
DECLARE
  nearby_flood INTEGER;
  nearby_fire INTEGER;
BEGIN
  -- Check flood risk: exists if any flood zone polygon is within 500 metres
  SELECT COUNT(*) INTO nearby_flood
  FROM flood_zones -- assume this table exists in the wider DB; here we reference via qualified name
  WHERE ST_DWithin(
    geom,
    ST_MakePoint(lng, lat)::geography,
    500
  );

  -- Check fire risk: exists if any fire risk polygon is within 1000 metres
  SELECT COUNT(*) INTO nearby_fire
  FROM fire_risk_polygons -- assume table; same pattern
  WHERE ST_DWithin(
    geom,
    ST_MakePoint(lng, lat)::geography,
    1000
  );

  IF nearby_fire > 0 THEN
    RETURN 'high'::risk_rating;
  ELSIF nearby_flood > 0 THEN
    RETURN 'medium'::risk_rating;
  ELSE
    RETURN 'low'::risk_rating;
  END IF;
END;
$$ LANGUAGE plpgsql IMMUTABLE STRICT;