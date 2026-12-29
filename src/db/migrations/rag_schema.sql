/**
 * ============================================================
 * FILE: src/db/migrations/rag_schema.sql
 * PURPOSE:
 *   Additive, idempotent, and reversible PostgreSQL migration creating
 *   the isolated `rag` schema for CapeWise hybrid pgvector + full-text +
 *   PostGIS spatial retrieval over statutory bylaws and tenant-owned
 *   workspace records.
 *
 * RESPONSIBILITIES:
 *   - Enable `vector` (pgvector), `postgis`, and `pg_trgm` extensions.
 *   - Create `rag.bylaw_clauses` for shared DMS 2015, MPBL 2015, SPLUMA
 *     2013, and NHRA 1999 statutory clauses with HNSW + GIN indexes.
 *   - Create `rag.workspace_embeddings` for tenant-scoped embeddings of
 *     `property_notes`, `field_observations`, `field_inspections`, and
 *     `statutory_dossiers` with HNSW + GIN + GIST spatial indexes.
 *   - Enforce PostgreSQL Row-Level Security (RLS) on
 *     `rag.workspace_embeddings` scoped to `current_setting('app.tenant_id', true)`.
 *
 * ARCHITECTURE ROLE:
 *   Follows the additive isolated-schema migration pattern established by
 *   `src/db/migrations/sectional_title_schema.sql`. Never alters existing
 *   `public` schema tables.
 *
 * REVERSIBLE DOWNGRADE:
 *   DROP SCHEMA IF EXISTS rag CASCADE;
 * ============================================================
 */

-- 1. Enable required extensions (idempotent)
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 2. Create isolated rag schema
CREATE SCHEMA IF NOT EXISTS rag;

-- 3. Shared statutory bylaw corpus (DMS 2015, MPBL 2015, SPLUMA 2013, NHRA 1999)
CREATE TABLE IF NOT EXISTS rag.bylaw_clauses (
  id TEXT PRIMARY KEY,
  statute TEXT NOT NULL CHECK (statute IN ('DMS_2015', 'MPBL_2015', 'SPLUMA_2013', 'NHRA_1999')),
  clause_ref TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  zoning_codes TEXT[] NOT NULL DEFAULT '{}',
  source_url TEXT,
  effective_date DATE,
  content_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(clause_ref, '') || ' ' || coalesce(title, '') || ' ' || coalesce(body, ''))
  ) STORED,
  embedding vector(768),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- HNSW cosine distance index for semantic similarity
CREATE INDEX IF NOT EXISTS idx_rag_bylaw_clauses_embedding_hnsw
  ON rag.bylaw_clauses USING hnsw (embedding vector_cosine_ops);

-- GIN full-text index for lexical ranking
CREATE INDEX IF NOT EXISTS idx_rag_bylaw_clauses_tsv_gin
  ON rag.bylaw_clauses USING gin (content_tsv);

-- GIN array index for zoning code filtering/boosting
CREATE INDEX IF NOT EXISTS idx_rag_bylaw_clauses_zoning_gin
  ON rag.bylaw_clauses USING gin (zoning_codes);

-- B-tree index on statute category
CREATE INDEX IF NOT EXISTS idx_rag_bylaw_clauses_statute
  ON rag.bylaw_clauses (statute);

-- 4. Tenant-scoped workspace embeddings with PostGIS geometry
CREATE TABLE IF NOT EXISTS rag.workspace_embeddings (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  owner_uid TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (
    source_type IN (
      'property_notes',
      'field_observations',
      'field_inspections',
      'statutory_dossiers'
    )
  ),
  source_id TEXT NOT NULL,
  property_id TEXT,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  geom geometry(Point, 4326),
  content_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content, ''))
  ) STORED,
  embedding vector(768),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_rag_workspace_tenant_source UNIQUE (tenant_id, source_type, source_id)
);

-- HNSW cosine distance index for semantic similarity
CREATE INDEX IF NOT EXISTS idx_rag_workspace_embeddings_embedding_hnsw
  ON rag.workspace_embeddings USING hnsw (embedding vector_cosine_ops);

-- GIN full-text index for lexical ranking
CREATE INDEX IF NOT EXISTS idx_rag_workspace_embeddings_tsv_gin
  ON rag.workspace_embeddings USING gin (content_tsv);

-- GIST spatial index for PostGIS ST_DWithin queries (EPSG:4326)
CREATE INDEX IF NOT EXISTS idx_rag_workspace_embeddings_geom_gist
  ON rag.workspace_embeddings USING gist (geom);

-- Composite B-tree indexes for tenant, ownership, property, and source filtering
CREATE INDEX IF NOT EXISTS idx_rag_workspace_embeddings_tenant_property
  ON rag.workspace_embeddings (tenant_id, property_id);

CREATE INDEX IF NOT EXISTS idx_rag_workspace_embeddings_tenant_owner
  ON rag.workspace_embeddings (tenant_id, owner_uid);

CREATE INDEX IF NOT EXISTS idx_rag_workspace_embeddings_tenant_source_type
  ON rag.workspace_embeddings (tenant_id, source_type);

-- 5. Row-Level Security (defense-in-depth matching postgres-planning-schema.sql)
ALTER TABLE rag.workspace_embeddings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'rag'
      AND tablename = 'workspace_embeddings'
      AND policyname = 'tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON rag.workspace_embeddings
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  END IF;
END
$$;
