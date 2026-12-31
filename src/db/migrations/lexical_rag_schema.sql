/**
 * ============================================================
 * FILE: src/db/migrations/lexical_rag_schema.sql
 * PURPOSE:
 *   Additive, zero-extension PostgreSQL migration establishing the
 *   `rag.bylaw_clauses` statutory corpus table and generated `tsvector`
 *   GIN full-text search indexes across `property_notes`,
 *   `field_observations`, and `field_inspections`.
 *
 * RESPONSIBILITIES:
 *   - CREATE SCHEMA IF NOT EXISTS rag
 *   - Create `rag.bylaw_clauses` with zoning_tags, section_number,
 *     and generated STORED `search_tsv` tsvector + GIN index
 *   - Conditionally create `pg_trgm` GIN indexes when `pg_trgm` is
 *     already installed (zero superuser extension installation required)
 *   - Add generated STORED `search_tsv` columns and GIN indexes to
 *     `property_notes`, `field_observations`, and `field_inspections`
 *   - Enable tenant Row-Level Security (`app.tenant_id`) on workspace tables
 *
 * ARCHITECTURAL INVARIANTS:
 *   - Zero new PostgreSQL extensions (uses built-in tsvector + existing
 *     postgis and pg_trgm where present; no CREATE EXTENSION statements).
 *   - Idempotent and safe for non-superuser table owners.
 *   - Reversible via `src/db/migrations/lexical_rag_schema.down.sql`.
 * ============================================================
 */

-- 1. Create isolated RAG schema
CREATE SCHEMA IF NOT EXISTS rag;

-- 2. Structured statutory clause corpus (DMS 2015, MPBL 2015, SPLUMA 2013)
CREATE TABLE IF NOT EXISTS rag.bylaw_clauses (
  id SERIAL PRIMARY KEY,
  clause_key TEXT NOT NULL UNIQUE,
  instrument TEXT NOT NULL CHECK (instrument IN ('DMS 2015', 'MPBL 2015', 'SPLUMA 2013')),
  section_number TEXT NOT NULL,
  title TEXT NOT NULL,
  zoning_tags TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  keywords TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  excerpt TEXT NOT NULL,
  source_url TEXT NOT NULL,
  effective_date DATE NOT NULL,
  amendment_source TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('verified', 'unverified', 'superseded')),
  search_tsv TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(section_number, '') || ' ' || coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', array_to_string(coalesce(zoning_tags, ARRAY[]::TEXT[]), ' ') || ' ' || array_to_string(coalesce(keywords, ARRAY[]::TEXT[]), ' ')), 'B') ||
    setweight(to_tsvector('english', coalesce(excerpt, '')), 'C')
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Additive idempotent upgrade for existing rag.bylaw_clauses tables
ALTER TABLE rag.bylaw_clauses
  ALTER COLUMN effective_date DROP DEFAULT;
ALTER TABLE rag.bylaw_clauses
  ADD COLUMN IF NOT EXISTS amendment_source TEXT NOT NULL DEFAULT '';
ALTER TABLE rag.bylaw_clauses
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('verified', 'unverified', 'superseded'));

-- Full-text search GIN index on bylaw_clauses
CREATE INDEX IF NOT EXISTS idx_bylaw_clauses_search_tsv_gin
  ON rag.bylaw_clauses USING GIN (search_tsv);

-- Exact zoning tag array overlap index
CREATE INDEX IF NOT EXISTS idx_bylaw_clauses_zoning_tags_gin
  ON rag.bylaw_clauses USING GIN (zoning_tags);

-- Fast lookup by statutory instrument and section number
CREATE INDEX IF NOT EXISTS idx_bylaw_clauses_instrument_section
  ON rag.bylaw_clauses (instrument, section_number);

-- Conditional pg_trgm trigram indexes (uses already-installed pg_trgm without requiring superuser)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_bylaw_clauses_title_trgm ON rag.bylaw_clauses USING GIN (title gin_trgm_ops)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_bylaw_clauses_section_trgm ON rag.bylaw_clauses USING GIN (section_number gin_trgm_ops)';
  END IF;
END
$$;

-- 3. Generated tsvector GIN indexes & tenant RLS on workspace tables
--    Guarded by table existence so partial/dev databases migrate cleanly.

-- 3a. property_notes
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'property_notes'
  ) THEN
    ALTER TABLE public.property_notes
      ADD COLUMN IF NOT EXISTS search_tsv TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
        setweight(to_tsvector('english', coalesce(property_id, '')), 'B') ||
        setweight(to_tsvector('english', coalesce(content, '')), 'C')
      ) STORED;

    CREATE INDEX IF NOT EXISTS idx_property_notes_search_tsv_gin
      ON public.property_notes USING GIN (search_tsv);

    CREATE INDEX IF NOT EXISTS idx_property_notes_tenant_property
      ON public.property_notes (tenant_id, property_id);

    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_property_notes_title_trgm ON public.property_notes USING GIN (title gin_trgm_ops)';
    END IF;

    ALTER TABLE public.property_notes ENABLE ROW LEVEL SECURITY;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'property_notes' AND policyname = 'tenant_isolation'
    ) THEN
      CREATE POLICY tenant_isolation ON public.property_notes
        USING (tenant_id = current_setting('app.tenant_id', true));
    END IF;
  END IF;
END
$$;

-- 3b. field_observations
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'field_observations'
  ) THEN
    ALTER TABLE public.field_observations
      ADD COLUMN IF NOT EXISTS search_tsv TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('english', coalesce(property_id, '') || ' ' || coalesce(risk_rating, '')), 'A') ||
        setweight(to_tsvector('english', coalesce(observation_text, '')), 'B')
      ) STORED;

    CREATE INDEX IF NOT EXISTS idx_field_observations_search_tsv_gin
      ON public.field_observations USING GIN (search_tsv);

    CREATE INDEX IF NOT EXISTS idx_field_observations_tenant_property
      ON public.field_observations (tenant_id, property_id);

    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_field_observations_text_trgm ON public.field_observations USING GIN (observation_text gin_trgm_ops)';
    END IF;

    ALTER TABLE public.field_observations ENABLE ROW LEVEL SECURITY;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'field_observations' AND policyname = 'tenant_isolation'
    ) THEN
      CREATE POLICY tenant_isolation ON public.field_observations
        USING (tenant_id = current_setting('app.tenant_id', true));
    END IF;
  END IF;
END
$$;

-- 3c. field_inspections
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'field_inspections'
  ) THEN
    ALTER TABLE public.field_inspections
      ADD COLUMN IF NOT EXISTS search_tsv TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('english', coalesce(parcel_id, '') || ' ' || coalesce(observed_land_use, '')), 'A') ||
        setweight(to_tsvector('english', coalesce(building_condition, '') || ' ' || coalesce(access_status, '')), 'B') ||
        setweight(to_tsvector('english', coalesce(notes, '') || ' ' || coalesce(qa_notes, '')), 'C')
      ) STORED;

    CREATE INDEX IF NOT EXISTS idx_field_inspections_search_tsv_gin
      ON public.field_inspections USING GIN (search_tsv);

    CREATE INDEX IF NOT EXISTS idx_field_inspections_tenant_parcel
      ON public.field_inspections (tenant_id, parcel_id);

    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_field_inspections_notes_trgm ON public.field_inspections USING GIN (notes gin_trgm_ops)';
    END IF;

    ALTER TABLE public.field_inspections ENABLE ROW LEVEL SECURITY;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'field_inspections' AND policyname = 'tenant_isolation'
    ) THEN
      CREATE POLICY tenant_isolation ON public.field_inspections
        USING (tenant_id = current_setting('app.tenant_id', true));
    END IF;
  END IF;
END
$$;
