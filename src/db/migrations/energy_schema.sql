/**
 * ============================================================
 * FILE: src/db/migrations/energy_schema.sql
 * PURPOSE:
 *   Isolated `energy` schema migration for CapeWise Solar & Storage
 *   (PBI-043, FEAT-SOL-001). Implements ADR-0027 decision A4:
 *   "Assessment, scenario, tariff-version and evidence tables live
 *   in a new `energy` schema with its own migrations. Neither the
 *   Drizzle schema nor postgres-planning-schema.sql is modified."
 *
 *   This migration is ADDITIVE ONLY: it creates a new `energy`
 *   schema and its tables. It makes no changes to any existing
 *   table in the `public` schema or the
 *   `postgres-planning-schema.sql` PostGIS schema.
 *
 *   Downgrade path: DROP SCHEMA energy CASCADE — reversible without
 *   data loss on a scratch database because the energy schema is
 *   brand new and contains no pre-existing data.
 *
 * RESPONSIBILITIES:
 *   - CREATE SCHEMA energy IF NOT EXISTS
 *   - energy.site: site/customer site records
 *   - energy.roof_capture: roof polygon capture (session-scoped)
 *   - energy.assessment: assessment records (tenantId nullable until claimed)
 *   - energy.scenario: scenario/tariff-comparison records
 *   - energy.tariff_version: versioned tariff rate records
 *   - energy.evidence_manifest: evidence provenance manifest
 *
 * ARCHITECTURE ROLE:
 *   Standalone migration applied independently of the Drizzle
 *   schema (src/db/schema.ts) and the PostGIS
 *   postgres-planning-schema.sql. Neither is modified.
 *
 * KEY ELEMENTS:
 *   - CREATE SCHEMA energy IF NOT EXISTS
 *   - All tables energy.* with IF NOT EXISTS
 *   - energy.assessment.tenantId is NULLable (session-scoped until claimed)
 *   - Downgrade: DROP SCHEMA energy CASCADE
 *
 * DEPENDENCIES:
 *   - PostgreSQL instance with CREATE SCHEMA privilege
 *   - Applied via `pgcli` or equivalent SQL client (not via drizzle-kit,
 *     which is bound to ./src/db/schema.ts only)
 *
 * DATA FLOW:
 *   Input: SQL applied to target PostgreSQL database
 *   Output: energy schema with 6 tables, ready for Solar & Storage
 *           feature services to read/write
 *
 * CHANGE NOTES:
 *   - 2026-10-28: Initial energy schema migration (PBI-043)
 *   - 2026-12-28: Added PostGIS extension guard and GIST spatial indexes
 *     on energy.site(coordinates) and energy.roof_capture(roof_polygon).
 * ============================================================
 */

-- Ensure PostGIS extension is enabled before creating geometry columns
CREATE EXTENSION IF NOT EXISTS postgis;

-- Create the isolated energy schema (additive only)
CREATE SCHEMA IF NOT EXISTS energy;

-- energy.site — site/customer site records
CREATE TABLE IF NOT EXISTS energy.site (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_name TEXT NOT NULL,
  site_address TEXT,
  parcel_id TEXT, -- SG26 erf code or parcel reference
  coordinates GEOMETRY(Point, 4326), -- EPSG:4326 [lng, lat]
  extent_m2 DOUBLE PRECISION,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  tenant_id TEXT -- nullable: session-scoped until claimed (POPIA separable identity)
);

-- energy.roof_capture — roof polygon capture (user-authored)
CREATE TABLE IF NOT EXISTS energy.roof_capture (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id UUID NOT NULL REFERENCES energy.site(id) ON DELETE CASCADE,
  roof_polygon GEOMETRY(Polygon, 4326) NOT NULL, -- EPSG:4326 roof footprint
  roof_area_m2 DOUBLE PRECISION,
  provenance TEXT NOT NULL DEFAULT 'USER_AUTHORED', -- USER_AUTHORED or SYSTEM_DERIVED
  captured_at TIMESTAMPTZ DEFAULT NOW(),
  captured_by TEXT -- user id who captured the roof
);

-- Spatial GIST indexes on WGS84 geometry columns
CREATE INDEX IF NOT EXISTS idx_energy_site_coordinates_gist
  ON energy.site USING GIST (coordinates);

CREATE INDEX IF NOT EXISTS idx_energy_roof_capture_roof_polygon_gist
  ON energy.roof_capture USING GIST (roof_polygon);

-- energy.assessment — assessment records (session-scoped, tenantId nullable until claimed)
CREATE TABLE IF NOT EXISTS energy.assessment (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id UUID NOT NULL REFERENCES energy.site(id) ON DELETE CASCADE,
  assessment_type TEXT NOT NULL, -- 'solar_potential', 'tariff_comparison', 'feasibility'
  tenant_id TEXT, -- NULLABLE: session-scoped until claimed (POPIA separable identity)
  session_id TEXT NOT NULL, -- session scope for anonymous assessments
  inputs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  outputs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  claimed_at TIMESTAMPTZ -- when tenant_id is populated (claimed)
);

-- energy.scenario — scenario/tariff-comparison records
CREATE TABLE IF NOT EXISTS energy.scenario (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES energy.assessment(id) ON DELETE CASCADE,
  scenario_name TEXT NOT NULL,
  tariff_model TEXT NOT NULL, -- 'promulgated' | 'interim_uniform' | 'custom'
  annual_kwh DOUBLE PRECISION,
  annual_cost_zar DOUBLE PRECISION,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  is_selected BOOLEAN DEFAULT FALSE -- user's chosen scenario
);

-- energy.tariff_version — versioned tariff rate records
CREATE TABLE IF NOT EXISTS energy.tariff_version (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tariff_name TEXT NOT NULL, -- e.g. 'coct-domestic-2024/25', 'coct-interim-2026/27'
  effective_from DATE NOT NULL,
  effective_to DATE,
  rate_per_kwh_zar DOUBLE PRECISION NOT NULL,
  fixed_charge_zar_per_month DOUBLE PRECISION DEFAULT 0,
  source_url TEXT, -- provenance URL
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- energy.evidence_manifest — evidence provenance manifest
CREATE TABLE IF NOT EXISTS energy.evidence_manifest (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES energy.assessment(id) ON DELETE CASCADE,
  data_source TEXT NOT NULL, -- e.g. 'DATA-016 PVGIS v6', 'DATA-018 Google Solar API'
  source_url TEXT,
  retrieval_timestamp TIMESTAMPTZ DEFAULT NOW(),
  licence_status TEXT NOT NULL, -- 'open' | 'restricted' | 'city-owned' | 'custom' | 'UNKNOWN'
  commercial_use_rights TEXT, -- 'permitted' | 'restricted' | 'unverified'
  attribution_required BOOLEAN DEFAULT TRUE,
  version TEXT, -- dataset version
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Downgrade path (reversible without data loss on scratch database):
-- DROP SCHEMA energy CASCADE;
