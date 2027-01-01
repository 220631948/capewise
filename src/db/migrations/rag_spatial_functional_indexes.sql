/**
 * ============================================================
 * FILE: src/db/migrations/rag_spatial_functional_indexes.sql
 * PURPOSE:
 *   Additive, zero-extension PostgreSQL migration adding stored
 *   generated PostGIS `location_geog geography(Point, 4326)` columns
 *   with `GIST` spatial indexes and composite functional lowercase
 *   B-tree indexes across workspace RAG tables (`property_notes`,
 *   `field_observations`, and `field_inspections`).
 *
 * RESPONSIBILITIES:
 *   - Add composite functional B-tree indexes on
 *     `(tenant_id, lower(property_id))` for `public.property_notes`
 *     and `public.field_observations`, and `(tenant_id, lower(parcel_id))`
 *     for `public.field_inspections`
 *   - Add partial active-notes index on `public.property_notes`
 *     (`WHERE is_archived = false`)
 *   - Conditionally add stored generated `location_geog geography(Point, 4326)`
 *     columns with strict numeric/range coordinate guards and `GIST`
 *     indexes on `public.field_observations` and `public.field_inspections`
 *     when PostGIS is already installed
 *
 * ARCHITECTURAL INVARIANTS:
 *   - Zero new PostgreSQL extensions (no CREATE EXTENSION statements;
 *     uses existing `postgis` where present).
 *   - Idempotent and safe for non-superuser table owners.
 *   - Malformed or out-of-range `lat`/`lng` values resolve to NULL
 *     instead of failing writes or migration backfills.
 *   - Reversible via `src/db/migrations/rag_spatial_functional_indexes.down.sql`.
 *
 * ROLLOUT NOTE (CLOUD SQL):
 *   - Adding a `GENERATED ALWAYS AS (...) STORED` column acquires an
 *     ACCESS EXCLUSIVE lock and rewrites populated tables. Schedule
 *     during a low-traffic maintenance window on populated Cloud SQL
 *     instances and verify rollback readiness beforehand.
 * ============================================================
 */

-- 1. public.property_notes: functional lowercase B-tree + active partial index
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'property_notes'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_property_notes_tenant_lower_property
      ON public.property_notes (tenant_id, lower(property_id));

    CREATE INDEX IF NOT EXISTS idx_property_notes_active_tenant_lower_property
      ON public.property_notes (tenant_id, lower(property_id), created_at DESC)
      WHERE is_archived = false;
  END IF;
END
$$;

-- 2. public.field_observations: functional lowercase B-tree + stored location_geog + GIST index
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'field_observations'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_field_observations_tenant_lower_property
      ON public.field_observations (tenant_id, lower(property_id));

    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') THEN
      EXECUTE $ddl$
        ALTER TABLE public.field_observations
          ADD COLUMN IF NOT EXISTS location_geog geography(Point, 4326) GENERATED ALWAYS AS (
            CASE
              WHEN lat IS NOT NULL
                AND lng IS NOT NULL
                AND btrim(lat) ~ '^-?[0-9]+(\.[0-9]+)?$'
                AND btrim(lng) ~ '^-?[0-9]+(\.[0-9]+)?$'
              THEN
                CASE
                  WHEN btrim(lat)::double precision BETWEEN -90 AND 90
                    AND btrim(lng)::double precision BETWEEN -180 AND 180
                  THEN ST_SetSRID(
                    ST_MakePoint(btrim(lng)::double precision, btrim(lat)::double precision),
                    4326
                  )::geography
                  ELSE NULL
                END
              ELSE NULL
            END
          ) STORED
      $ddl$;

      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_field_observations_location_geog_gist ON public.field_observations USING GIST (location_geog)';
    END IF;
  END IF;
END
$$;

-- 3. public.field_inspections: functional lowercase B-tree + stored location_geog + GIST index
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'field_inspections'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_field_inspections_tenant_lower_parcel
      ON public.field_inspections (tenant_id, lower(parcel_id));

    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') THEN
      EXECUTE $ddl$
        ALTER TABLE public.field_inspections
          ADD COLUMN IF NOT EXISTS location_geog geography(Point, 4326) GENERATED ALWAYS AS (
            CASE
              WHEN lat IS NOT NULL
                AND lng IS NOT NULL
                AND btrim(lat) ~ '^-?[0-9]+(\.[0-9]+)?$'
                AND btrim(lng) ~ '^-?[0-9]+(\.[0-9]+)?$'
              THEN
                CASE
                  WHEN btrim(lat)::double precision BETWEEN -90 AND 90
                    AND btrim(lng)::double precision BETWEEN -180 AND 180
                  THEN ST_SetSRID(
                    ST_MakePoint(btrim(lng)::double precision, btrim(lat)::double precision),
                    4326
                  )::geography
                  ELSE NULL
                END
              ELSE NULL
            END
          ) STORED
      $ddl$;

      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_field_inspections_location_geog_gist ON public.field_inspections USING GIST (location_geog)';
    END IF;
  END IF;
END
$$;
