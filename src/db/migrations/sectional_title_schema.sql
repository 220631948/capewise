/**
 * ============================================================
 * FILE: src/db/migrations/sectional_title_schema.sql
 * PURPOSE:
 *   Additive migration establishing the isolated `sectional_title`
 *   schema for CapeWise Sectional Title Schemes Ingestion & Unit
 *   Disambiguation (PBI-015, FEAT-PROP-001). Implements decision
 *   QDR-081 following the PBI-043 energy_schema precedent.
 *
 * RESPONSIBILITIES:
 *   - CREATE SCHEMA IF NOT EXISTS sectional_title
 *   - sectional_title.schemes: Registered sectional schemes
 *   - sectional_title.sections: Individual registered sections
 *   - sectional_title.exclusive_use_areas: Dedicated EUAs (parking, stores)
 *   - Deferred constraint trigger enforcing statutory PQ sum = 1.0000
 *   - Indexes for parent erf linking, trigram search, and unit lookups
 *
 * ARCHITECTURAL INVARIANTS:
 *   - Purely additive: Does not modify public schema or existing tables.
 *   - Zero owner PII: Strictly impersonal property attributes only.
 *   - Reversible downgrade: DROP SCHEMA sectional_title CASCADE.
 * ============================================================
 */

-- 1. Create isolated schema
CREATE SCHEMA IF NOT EXISTS sectional_title;

-- Ensure pg_trgm extension is available for autocomplete fuzzy indexing
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 2. Schemes Table
CREATE TABLE IF NOT EXISTS sectional_title.schemes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  parent_erf_id TEXT NOT NULL, -- Cadastral PRCL_KEY / SG21 code (e.g. 'C01600010000123400000')
  total_sections INTEGER NOT NULL CHECK (total_sections > 0),
  total_floor_area_sqm NUMERIC(12, 2) NOT NULL CHECK (total_floor_area_sqm > 0),
  registration_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'REGISTERED' CHECK (status IN ('DRAFT', 'REGISTERED', 'AMENDED', 'CANCELLED')),
  tenant_id TEXT NOT NULL DEFAULT 'system',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ck_schemes_scheme_number_format CHECK (scheme_number ~ '^SS\s+[0-9]{1,6}\/[0-9]{4}$')
);

-- Index parent erf for high-speed cadastral map joins
CREATE INDEX IF NOT EXISTS idx_schemes_parent_erf_id 
  ON sectional_title.schemes (parent_erf_id);

-- Trigram index for fuzzy scheme name search (e.g. 'The Verge', 'Ocean View')
CREATE INDEX IF NOT EXISTS idx_schemes_name_trgm 
  ON sectional_title.schemes USING gin (name gin_trgm_ops);

-- Index registration date for vintage queries
CREATE INDEX IF NOT EXISTS idx_schemes_registration_date 
  ON sectional_title.schemes (registration_date);

-- Index tenant_id for tenant isolation
CREATE INDEX IF NOT EXISTS idx_schemes_tenant_id
  ON sectional_title.schemes (tenant_id);


-- 3. Sections Table
CREATE TABLE IF NOT EXISTS sectional_title.sections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_id UUID NOT NULL REFERENCES sectional_title.schemes(id) ON DELETE CASCADE,
  section_number INTEGER NOT NULL CHECK (section_number > 0),
  door_number TEXT, -- Marketing unit identifier (e.g. 'Unit 402', 'Flat 3B', 'Penthouse')
  floor_area_m2 NUMERIC(10, 2) NOT NULL CHECK (floor_area_m2 > 0),
  participation_quota NUMERIC(6, 4) NOT NULL CHECK (participation_quota > 0 AND participation_quota <= 1.0000),
  floor_level TEXT, -- e.g. 'Ground', '1st Floor', 'Penthouse'
  use_type TEXT NOT NULL DEFAULT 'residential' CHECK (use_type IN ('residential', 'commercial', 'retail', 'industrial', 'mixed')),
  valuation_zar NUMERIC(14, 2) CHECK (valuation_zar IS NULL OR valuation_zar >= 0),
  tenant_id TEXT NOT NULL DEFAULT 'system',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_sections_scheme_section UNIQUE (scheme_id, section_number)
);

-- Index foreign key to scheme
CREATE INDEX IF NOT EXISTS idx_sections_scheme_id 
  ON sectional_title.sections (scheme_id);

CREATE INDEX IF NOT EXISTS idx_sections_tenant_id
  ON sectional_title.sections (tenant_id);

-- Index door number for unit-level text matching
CREATE INDEX IF NOT EXISTS idx_sections_door_number 
  ON sectional_title.sections (door_number);

-- Index use type for commercial/residential categorization
CREATE INDEX IF NOT EXISTS idx_sections_use_type 
  ON sectional_title.sections (use_type);


-- 4. Exclusive Use Areas (EUA) Table
CREATE TABLE IF NOT EXISTS sectional_title.exclusive_use_areas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  section_id UUID NOT NULL REFERENCES sectional_title.sections(id) ON DELETE CASCADE,
  eua_type TEXT NOT NULL CHECK (eua_type IN ('parking', 'storeroom', 'garden', 'balcony', 'terrace', 'yard')),
  eua_identifier TEXT NOT NULL, -- e.g. 'P12', 'B4', 'G1'
  floor_area_m2 NUMERIC(8, 2) CHECK (floor_area_m2 IS NULL OR floor_area_m2 >= 0),
  statutory_origin TEXT NOT NULL DEFAULT 'NOTARIAL_DEED_OF_CESSION' CHECK (statutory_origin IN ('NOTARIAL_DEED_OF_CESSION', 'BODY_CORPORATE_RULE_UNRECORDED')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_eua_section_type_identifier UNIQUE (section_id, eua_type, eua_identifier)
);

-- Index foreign key to section
CREATE INDEX IF NOT EXISTS idx_eua_section_id 
  ON sectional_title.exclusive_use_areas (section_id);

CREATE INDEX IF NOT EXISTS idx_eua_type 
  ON sectional_title.exclusive_use_areas (eua_type);


-- 5. Statutory Participation Quota (PQ) Summing Trigger
-- Sectional Titles Act 95 of 1986 §32 mandates sum(PQ) == 1.0000 (100.0000%).
CREATE OR REPLACE FUNCTION sectional_title.fn_validate_scheme_pq_sum()
RETURNS TRIGGER AS $$
DECLARE
  v_scheme_id UUID;
  v_sum_pq NUMERIC(8, 4);
  v_section_count INTEGER;
  v_total_sections INTEGER;
  v_scheme_status TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_scheme_id := OLD.scheme_id;
  ELSE
    v_scheme_id := NEW.scheme_id;
  END IF;

  -- Read scheme status and registered target section count
  SELECT status, total_sections 
  INTO v_scheme_status, v_total_sections
  FROM sectional_title.schemes
  WHERE id = v_scheme_id;

  -- Schemes marked as DRAFT allow incremental section batch loading
  IF v_scheme_status = 'DRAFT' THEN
    RETURN NULL;
  END IF;

  -- Aggregate current section count and sum of PQ for this scheme
  SELECT COUNT(*), COALESCE(SUM(participation_quota), 0)
  INTO v_section_count, v_sum_pq
  FROM sectional_title.sections
  WHERE scheme_id = v_scheme_id;

  -- When all sections are present in a registered/active scheme, enforce statutory PQ band
  IF v_section_count >= v_total_sections THEN
    -- Allow bounded Deeds Office rounding band [0.9990, 1.0010] for odd-unit fractional divisions
    IF v_sum_pq NOT BETWEEN 0.9990 AND 1.0010 THEN
      RAISE EXCEPTION 'STATUTORY_PQ_SUM_VIOLATION: Scheme % has % sections summing to PQ % (statutory requirement: 1.0000 per Section 32 of Sectional Titles Act 95 of 1986)',
        v_scheme_id, v_section_count, v_sum_pq
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Apply deferred constraint trigger (evaluates at transaction COMMIT)
DROP TRIGGER IF EXISTS trg_validate_scheme_pq ON sectional_title.sections;
CREATE CONSTRAINT TRIGGER trg_validate_scheme_pq
AFTER INSERT OR UPDATE OR DELETE ON sectional_title.sections
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION sectional_title.fn_validate_scheme_pq_sum();
