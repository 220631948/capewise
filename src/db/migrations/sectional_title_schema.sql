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
  sta_s32_4_altered_quota BOOLEAN NOT NULL DEFAULT FALSE, -- STA 95 of 1986 s32(4) non-residential / developer-altered quota flag
  idempotency_key TEXT,
  provenance TEXT NOT NULL DEFAULT 'DEEDS_OFFICE_OFFICIAL',
  tenant_id TEXT NOT NULL DEFAULT 'system',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ck_schemes_scheme_number_format CHECK (scheme_number ~ '^SS\s+[0-9]{1,6}\/[0-9]{4}$')
);

-- Additive column upgrades for existing installations
ALTER TABLE sectional_title.schemes
  ADD COLUMN IF NOT EXISTS sta_s32_4_altered_quota BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS provenance TEXT NOT NULL DEFAULT 'DEEDS_OFFICE_OFFICIAL';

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

-- Unique idempotency key per tenant when supplied
CREATE UNIQUE INDEX IF NOT EXISTS uq_schemes_tenant_idempotency_key
  ON sectional_title.schemes (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;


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
  municipal_roll_year INTEGER CHECK (municipal_roll_year IS NULL OR municipal_roll_year >= 2000),
  valuation_source TEXT CHECK (
    valuation_source IS NULL OR
    valuation_source IN ('COCT_GV2025_ROLL', 'COCT_GV2022_ROLL', 'COCT_SUPPLEMENTARY_ROLL', 'MUNICIPAL_ROLL_VERIFIED')
  ),
  tenant_id TEXT NOT NULL DEFAULT 'system',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_sections_scheme_section UNIQUE (scheme_id, section_number)
);

-- Additive column upgrades for existing installations
ALTER TABLE sectional_title.sections
  ADD COLUMN IF NOT EXISTS municipal_roll_year INTEGER CHECK (municipal_roll_year IS NULL OR municipal_roll_year >= 2000),
  ADD COLUMN IF NOT EXISTS valuation_source TEXT CHECK (
    valuation_source IS NULL OR
    valuation_source IN ('COCT_GV2025_ROLL', 'COCT_GV2022_ROLL', 'COCT_SUPPLEMENTARY_ROLL', 'MUNICIPAL_ROLL_VERIFIED')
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

-- Index municipal roll year for valuation reconciliation queries
CREATE INDEX IF NOT EXISTS idx_sections_municipal_roll_year
  ON sectional_title.sections (municipal_roll_year);


-- 4. Exclusive Use Areas (EUA) Table
CREATE TABLE IF NOT EXISTS sectional_title.exclusive_use_areas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  section_id UUID NOT NULL REFERENCES sectional_title.sections(id) ON DELETE CASCADE,
  eua_type TEXT NOT NULL CHECK (eua_type IN ('parking', 'storeroom', 'garden', 'balcony', 'terrace', 'yard')),
  eua_identifier TEXT NOT NULL, -- e.g. 'P12', 'B4', 'G1'
  floor_area_m2 NUMERIC(8, 2) CHECK (floor_area_m2 IS NULL OR floor_area_m2 >= 0),
  statutory_origin TEXT NOT NULL DEFAULT 'BODY_CORPORATE_RULE_UNRECORDED' CHECK (
    statutory_origin IN ('NOTARIAL_DEED_OF_CESSION', 'BODY_CORPORATE_RULE_UNRECORDED')
  ),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_eua_section_type_identifier UNIQUE (section_id, eua_type, eua_identifier)
);

-- Additive column upgrade for existing installations
ALTER TABLE sectional_title.exclusive_use_areas
  ADD COLUMN IF NOT EXISTS statutory_origin TEXT NOT NULL DEFAULT 'BODY_CORPORATE_RULE_UNRECORDED' CHECK (
    statutory_origin IN ('NOTARIAL_DEED_OF_CESSION', 'BODY_CORPORATE_RULE_UNRECORDED')
  );

-- Index foreign key to section
CREATE INDEX IF NOT EXISTS idx_eua_section_id 
  ON sectional_title.exclusive_use_areas (section_id);

CREATE INDEX IF NOT EXISTS idx_eua_type 
  ON sectional_title.exclusive_use_areas (eua_type);

CREATE INDEX IF NOT EXISTS idx_eua_statutory_origin
  ON sectional_title.exclusive_use_areas (statutory_origin);


-- 5. Statutory Participation Quota (PQ) Summing & STA s32(1) Proportionality Trigger
-- Sectional Titles Act 95 of 1986 §32(1) mandates:
--   1. sum(PQ) == 1.0000 (within [0.9999, 1.0001] rounding band)
--   2. For residential schemes without an explicit STA s32(4) altered-quota flag,
--      each section's PQ must be proportional to floor_area_m2 / total_floor_area_sqm.
CREATE OR REPLACE FUNCTION sectional_title.fn_validate_scheme_pq_sum()
RETURNS TRIGGER AS $$
DECLARE
  v_scheme_id UUID;
  v_sum_pq NUMERIC(8, 4);
  v_sum_floor_area NUMERIC(14, 2);
  v_section_count INTEGER;
  v_total_sections INTEGER;
  v_total_floor_area_sqm NUMERIC(12, 2);
  v_scheme_status TEXT;
  v_sta_s32_4_altered_quota BOOLEAN;
  v_bad_section RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_scheme_id := OLD.scheme_id;
  ELSE
    v_scheme_id := NEW.scheme_id;
  END IF;

  -- Read scheme status, registered target section count, floor area, and STA s32(4) flag
  SELECT status, total_sections, total_floor_area_sqm, sta_s32_4_altered_quota
  INTO v_scheme_status, v_total_sections, v_total_floor_area_sqm, v_sta_s32_4_altered_quota
  FROM sectional_title.schemes
  WHERE id = v_scheme_id;

  -- If parent scheme was cascade-deleted, nothing left to validate
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Schemes marked as DRAFT allow incremental section batch loading
  IF v_scheme_status = 'DRAFT' THEN
    RETURN NULL;
  END IF;

  -- Aggregate current section count, PQ sum, and total section floor area for this scheme
  SELECT COUNT(*), COALESCE(SUM(participation_quota), 0), COALESCE(SUM(floor_area_m2), 0)
  INTO v_section_count, v_sum_pq, v_sum_floor_area
  FROM sectional_title.sections
  WHERE scheme_id = v_scheme_id;

  -- When all sections are present in a registered/active scheme, enforce strict unity and proportionality
  IF v_section_count >= v_total_sections THEN
    -- Allow standard rounding band (0.9999 to 1.0001) for odd-unit fractional divisions
    IF v_sum_pq NOT BETWEEN 0.9999 AND 1.0001 THEN
      RAISE EXCEPTION 'STATUTORY_PQ_SUM_VIOLATION: Scheme % has % sections summing to PQ % (statutory requirement: 1.0000 per Section 32 of Sectional Titles Act 95 of 1986)',
        v_scheme_id, v_section_count, v_sum_pq
        USING ERRCODE = 'check_violation';
    END IF;

    -- STA s32(1) residential floor-area-to-PQ proportionality (bypassed only when STA s32(4) flag is explicitly set)
    IF NOT COALESCE(v_sta_s32_4_altered_quota, FALSE) THEN
      IF v_sum_floor_area <= 0 OR ABS(v_sum_floor_area - v_total_floor_area_sqm) > 0.50 THEN
        RAISE EXCEPTION 'STATUTORY_FLOOR_AREA_MISMATCH: Scheme % section floor areas sum to % m2 vs declared total_floor_area_sqm % m2 (Section 32(1) of Sectional Titles Act 95 of 1986)',
          v_scheme_id, v_sum_floor_area, v_total_floor_area_sqm
          USING ERRCODE = 'check_violation';
      END IF;

      SELECT
        section_number,
        floor_area_m2,
        participation_quota,
        ROUND((floor_area_m2 / v_sum_floor_area)::NUMERIC, 6) AS expected_pq
      INTO v_bad_section
      FROM sectional_title.sections
      WHERE scheme_id = v_scheme_id
        AND ABS(participation_quota - (floor_area_m2 / v_sum_floor_area)) > 0.0005
      ORDER BY section_number
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'STATUTORY_STA_S32_1_PROPORTIONALITY_VIOLATION: Scheme % section % (% m2) has PQ % vs expected floor-area ratio % (Section 32(1) of Sectional Titles Act 95 of 1986; set sta_s32_4_altered_quota = TRUE for non-residential/developer-altered schemes)',
          v_scheme_id, v_bad_section.section_number, v_bad_section.floor_area_m2, v_bad_section.participation_quota, v_bad_section.expected_pq
          USING ERRCODE = 'check_violation';
      END IF;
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
