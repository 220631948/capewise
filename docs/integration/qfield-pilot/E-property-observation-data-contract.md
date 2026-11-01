<!--
FILE: docs/integration/qfield-pilot/E-property-observation-data-contract.md
PURPOSE: Property observation data contract — proposed SQL/PostGIS schema, UUID strategy, data dictionary, relationship diagram, and lifecycle rules for the QField offline surveying pilot.
LAST-VERIFIED: 2026-11-01
CHANGE NOTES:
  - 2026-11-01: Created from 46 locked interview decisions. Schema is PROPOSED; marks PostGIS as target (not confirmed enabled).
-->
# Deliverable E — Property Observation Data Contract

**Status:** PROPOSED. Additive-only — runs parallel to the live `field_observations` stub (`src/db/schema.ts:67-78`); does not modify it.  
**Persistence model:** Firestore-first durable store + best-effort Postgres SQL mirror (existing invariant, `src/db/AGENTS.md`). PostGIS is a target, not confirmed enabled (`docs/DEPLOYMENT.md`).

---

## 1. UUID strategy

Every primary key and foreign key is a **UUID v4**. GeoPackage feature IDs (`fid`) are **never** used as foreign keys — they are sync-sensitive and can change between QFieldSync packages. A `package_feature_id` text column is retained on import records strictly for traceability/debugging.

- Stable parcel identifier: `parcels.parcel_id` (UUID).
- Inspection: `inspections.inspection_id` (UUID).
- Photograph: `inspection_photos.photo_id` (UUID).
- Import batch: `import_batches.batch_uuid` (UUID).
- Import record: `import_records.import_record_id` (UUID).
- Survey zone: `survey_zones.zone_id` (UUID).

Human-readable parcel references (`erf_number`, `sg_21_digit_code`) are indexed, unique-constrained reference attributes — **not** foreign keys.

---

## 2. Proposed SQL / PostGIS schema

```sql
-- ============================================================
-- QField offline surveying — observation data contract (PROPOSED)
-- Runs parallel to src/db/schema.ts field_observations stub.
-- PostGIS target: GEOMETRY columns + GiST indexes.
-- ============================================================

-- Enable PostGIS if available on the target instance.
-- NOTE: PostGIS is NOT confirmed enabled on CapeWise SQL_* provider.
-- Until confirmed, Firestore stores GeoJSON equivalents; SQL is best-effort mirror.
-- CREATE EXTENSION IF NOT EXISTS postgis;

-- ------------------------------------------------------------
-- Survey zones — bounded offline collection areas
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS survey_zones (
  zone_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_name         TEXT NOT NULL,
  zone_geometry     GEOMETRY(Polygon, 4326),        -- EPSG:4326 [lng, lat]
  version           INTEGER NOT NULL DEFAULT 1,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_survey_zones_geom
  ON survey_zones USING GIST (zone_geometry);

-- ------------------------------------------------------------
-- Parcels — stable reference records (read-only in QField)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS parcels (
  parcel_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  erf_number            TEXT NOT NULL UNIQUE,
  sg_21_digit_code      TEXT UNIQUE,                       -- Surveyor-General code, where available
  survey_zone_id        UUID REFERENCES survey_zones(zone_id),
  geometry              GEOMETRY(Polygon, 4326) NOT NULL,  -- EPSG:4326 [lng, lat]
  source_dataset_id     TEXT NOT NULL,                     -- e.g. "coct-open-data-erfs"
  source_dataset_version TEXT NOT NULL,                    -- dataset version / date
  authoritative_attrs   JSONB NOT NULL DEFAULT '{}',       -- CoCT reference attributes
  provenance            JSONB NOT NULL DEFAULT '{}',       -- source record id, retrieval timestamp, licence
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_parcels_geom
  ON parcels USING GIST (geometry);
CREATE INDEX IF NOT EXISTS idx_parcels_zone
  ON parcels (survey_zone_id);

-- ------------------------------------------------------------
-- Inspections — one row per independent field observation
-- A parcel may have MANY inspections; none overwrites another.
-- ------------------------------------------------------------
CREATE TYPE inspection_status AS ENUM (
  'COMPLETED', 'PARTIAL', 'NO_ACCESS', 'ACCESS_DENIED', 'UNSAFE', 'DEFERRED'
);
CREATE TYPE qa_state AS ENUM (
  'IMPORTED', 'PENDING_QA', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'NEEDS_CORRECTION'
);
CREATE TYPE attr_status AS ENUM (
  'OBSERVED', 'NOT_OBSERVED', 'NOT_APPLICABLE', 'UNSURE'
);

CREATE TABLE IF NOT EXISTS inspections (
  inspection_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parcel_id              UUID NOT NULL REFERENCES parcels(parcel_id),
  surveyor_id            TEXT NOT NULL,            -- Firebase Auth uid (custom-claim role)
  device_id              TEXT NOT NULL,            -- device attestation id from package manifest
  observed_at_utc        TIMESTAMPTZ NOT NULL,     -- normalized UTC
  device_timezone        TEXT NOT NULL,            -- e.g. "Africa/Johannesburg"
  status                 inspection_status NOT NULL,
  reason_code            TEXT,                     -- required when status <> COMPLETED
  revisit_requested      BOOLEAN NOT NULL DEFAULT FALSE,
  revisit_target_date    DATE,
  gnss_lat               DOUBLE PRECISION,         -- device GNSS stamp (optional)
  gnss_lng               DOUBLE PRECISION,
  gnss_accuracy_m        DOUBLE PRECISION,         -- accuracy in metres (guidance threshold >15 m warns)
  sync_provenance        JSONB NOT NULL DEFAULT '{}',   -- package_uuid, batch_uuid, import timestamp
  qa_state               qa_state NOT NULL DEFAULT 'IMPORTED',
  -- Named core ground-truth attributes (decision #36)
  structure_present      BOOLEAN,
  structure_present_status attr_status NOT NULL DEFAULT 'NOT_OBSERVED',
  building_condition     TEXT,
  building_condition_status attr_status NOT NULL DEFAULT 'NOT_OBSERVED',
  roof_material          TEXT,
  roof_material_status   attr_status NOT NULL DEFAULT 'NOT_OBSERVED',
  roof_condition         TEXT,
  roof_condition_status  attr_status NOT NULL DEFAULT 'NOT_OBSERVED',
  access_notes           TEXT,
  access_notes_status    attr_status NOT NULL DEFAULT 'NOT_OBSERVED',
  extension_attributes   JSONB NOT NULL DEFAULT '{}',   -- surveyor-defined fields (no migration needed)
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inspections_parcel
  ON inspections (parcel_id);
CREATE INDEX IF NOT EXISTS idx_inspections_qa_state
  ON inspections (qa_state);
CREATE INDEX IF NOT EXISTS idx_inspections_surveyor
  ON inspections (surveyor_id);
CREATE INDEX IF NOT EXISTS idx_inspections_observed_at
  ON inspections (observed_at_utc);

-- ------------------------------------------------------------
-- Inspection photographs — one-to-many with inspections
-- ------------------------------------------------------------
CREATE TYPE photo_processing_status AS ENUM (
  'PENDING', 'PROCESSED', 'FAILED'
);
CREATE TYPE photo_qa_status AS ENUM (
  'UNASSESSED', 'APPROVED', 'REJECTED', 'REDACTED'
);

CREATE TABLE IF NOT EXISTS inspection_photos (
  photo_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inspection_id        UUID NOT NULL REFERENCES inspections(inspection_id) ON DELETE CASCADE,
  relative_path        TEXT NOT NULL,              -- relative to package attachment root
  file_checksum        TEXT NOT NULL,              -- SHA-256
  capture_timestamp    TIMESTAMPTZ,                -- EXIF capture time, where available
  exif_metadata        JSONB NOT NULL DEFAULT '{}',-- full EXIF preserved in archive (POPIA: stripped at view layer)
  gps_metadata         JSONB,                      -- optional EXIF GPS
  processing_status    photo_processing_status NOT NULL DEFAULT 'PENDING',
  qa_status            photo_qa_status NOT NULL DEFAULT 'UNASSESSED',
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inspection_photos_inspection
  ON inspection_photos (inspection_id);

-- ------------------------------------------------------------
-- Import batches — end-to-end pipeline observability
-- ------------------------------------------------------------
CREATE TYPE import_state AS ENUM (
  'RECEIVED', 'VALIDATING', 'STAGED', 'IMPORTED', 'FAILED', 'QUARANTINED'
);

CREATE TABLE IF NOT EXISTS import_batches (
  batch_uuid          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package_uuid        TEXT NOT NULL UNIQUE,       -- QFieldSync package id (from manifest)
  device_id           TEXT NOT NULL,
  surveyor_id         TEXT NOT NULL,
  survey_zone_id      UUID REFERENCES survey_zones(zone_id),
  content_checksum    TEXT NOT NULL,              -- SHA-256 of package
  package_size_bytes  BIGINT NOT NULL,
  import_state        import_state NOT NULL DEFAULT 'RECEIVED',
  started_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at        TIMESTAMPTZ,
  error_diagnostics   TEXT,                       -- structured validation errors, if FAILED/QUARANTINED
  source_archive_location TEXT NOT NULL,          -- immutable Blob archive path
  record_count        INTEGER NOT NULL DEFAULT 0,
  imported_count      INTEGER NOT NULL DEFAULT 0,
  rejected_count      INTEGER NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_import_batches_package
  ON import_batches (package_uuid);
CREATE INDEX IF NOT EXISTS idx_import_batches_state
  ON import_batches (import_state);

-- ------------------------------------------------------------
-- Import records — per-record traceability within a batch
-- package_feature_id is traceability only; NEVER a foreign key.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS import_records (
  import_record_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_uuid       UUID NOT NULL REFERENCES import_batches(batch_uuid),
  inspection_id    UUID REFERENCES inspections(inspection_id),   -- NULL until import succeeds
  package_feature_id TEXT,                                       -- GPKG fid (sync-sensitive; traceability only)
  content_hash     TEXT NOT NULL,                                -- SHA-256 of record payload
  import_state     import_state NOT NULL DEFAULT 'RECEIVED',
  error_diagnostics TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_import_records_batch
  ON import_records (batch_uuid);
CREATE INDEX IF NOT EXISTS idx_import_records_inspection
  ON import_records (inspection_id);
```

---

## 3. Data dictionary

| Table | Column | Type | Null? | Widget / default | Constraint | Offline behaviour |
|---|---|---|---|---|---|---|
| `survey_zones` | zone_id | UUID | NO | gen_random_uuid() | PK | Read-only reference |
| | zone_name | TEXT | NO | — | — | Read-only |
| | zone_geometry | GEOMETRY(Polygon,4326) | YES | QGIS digitized | — | Packaged per zone |
| | version | INTEGER | NO | 1 | — | Bumps on zone boundary change |
| `parcels` | parcel_id | UUID | NO | gen_random_uuid() | PK | Immutable; read-only in QField |
| | erf_number | TEXT | NO | — | UNIQUE | Searchable label |
| | sg_21_digit_code | TEXT | YES | — | UNIQUE | Searchable label |
| | survey_zone_id | UUID | YES | FK survey_zones | — | Zone filter for packaging |
| | geometry | GEOMETRY(Polygon,4326) | NO | — | GiST index | Read-only; no edit |
| | source_dataset_id | TEXT | NO | — | — | Provenance |
| | source_dataset_version | TEXT | NO | — | — | Provenance |
| | authoritative_attrs | JSONB | NO | '{}' | — | Reference attributes |
| | provenance | JSONB | NO | '{}' | — | Source record id, timestamp, licence |
| `inspections` | inspection_id | UUID | NO | `uuid('WithoutBraces')` | PK | Unique per observation |
| | parcel_id | UUID | NO | Value Relation → parcels | FK | Correct property association |
| | surveyor_id | TEXT | NO | — | — | From package manifest |
| | device_id | TEXT | NO | — | — | From package manifest |
| | observed_at_utc | TIMESTAMPTZ | NO | now() | — | UTC normalized |
| | device_timezone | TEXT | NO | — | — | Device TZ retained |
| | status | inspection_status | NO | Value Map (6 states) | — | Controlled vocabulary |
| | reason_code | TEXT | YES | — | required if status <> COMPLETED | — |
| | revisit_requested | BOOLEAN | NO | FALSE | — | Optional |
| | revisit_target_date | DATE | YES | — | — | Optional |
| | gnss_lat / gnss_lng | DOUBLE PRECISION | YES | auto GPS stamp | — | Optional geometry |
| | gnss_accuracy_m | DOUBLE PRECISION | YES | — | warn if >15 m | Guidance threshold |
| | sync_provenance | JSONB | NO | '{}' | — | Package/batch/import ids |
| | qa_state | qa_state | NO | 'IMPORTED' | — | State machine |
| | structure_present | BOOLEAN | YES | — | — | Named core attribute |
| | structure_present_status | attr_status | NO | 'NOT_OBSERVED' | — | Unknown/N/A distinction |
| | building_condition | TEXT | YES | — | — | Named core attribute |
| | building_condition_status | attr_status | NO | 'NOT_OBSERVED' | — | — |
| | roof_material | TEXT | YES | — | — | Named core attribute |
| | roof_material_status | attr_status | NO | 'NOT_OBSERVED' | — | — |
| | roof_condition | TEXT | YES | — | — | Named core attribute |
| | roof_condition_status | attr_status | NO | 'NOT_OBSERVED' | — | — |
| | access_notes | TEXT | YES | — | — | Named core attribute |
| | access_notes_status | attr_status | NO | 'NOT_OBSERVED' | — | — |
| | extension_attributes | JSONB | NO | '{}' | — | Surveyor-defined fields |
| `inspection_photos` | photo_id | UUID | NO | gen_random_uuid() | PK | Unique per photo |
| | inspection_id | UUID | NO | FK inspections | ON DELETE CASCADE | Prevents orphans |
| | relative_path | TEXT | NO | — | — | Relative to attachment root |
| | file_checksum | TEXT | NO | SHA-256 | — | Integrity |
| | capture_timestamp | TIMESTAMPTZ | YES | EXIF | — | Where available |
| | exif_metadata | JSONB | NO | '{}' | — | Full EXIF archived |
| | gps_metadata | JSONB | YES | EXIF GPS | — | Optional |
| | processing_status | photo_processing_status | NO | 'PENDING' | — | Import pipeline |
| | qa_status | photo_qa_status | NO | 'UNASSESSED' | — | QA review |
| `import_batches` | batch_uuid | UUID | NO | gen_random_uuid() | PK | Idempotency key |
| | package_uuid | TEXT | NO | — | UNIQUE | Duplicate detection level 1 |
| | ... | ... | ... | ... | ... | ... |

---

## 4. Relationship diagram (Mermaid)

```mermaid
erDiagram
    survey_zones ||--o{ parcels : "contains"
    parcels ||--o{ inspections : "observed by"
    inspections ||--o{ inspection_photos : "has"
    import_batches ||--o{ import_records : "contains"
    import_records }o--|| inspections : "produces (on success)"

    survey_zones {
        UUID zone_id PK
        TEXT zone_name
        GEOMETRY zone_geometry
        INTEGER version
    }
    parcels {
        UUID parcel_id PK
        TEXT erf_number UK
        TEXT sg_21_digit_code UK
        UUID survey_zone_id FK
        GEOMETRY geometry
        JSONB authoritative_attrs
        JSONB provenance
    }
    inspections {
        UUID inspection_id PK
        UUID parcel_id FK
        TEXT surveyor_id
        TEXT device_id
        TIMESTAMPTZ observed_at_utc
        inspection_status status
        TEXT reason_code
        qa_state qa_state
        JSONB extension_attributes
    }
    inspection_photos {
        UUID photo_id PK
        UUID inspection_id FK
        TEXT relative_path
        TEXT file_checksum
        TIMESTAMPTZ capture_timestamp
        JSONB exif_metadata
    }
    import_batches {
        UUID batch_uuid PK
        TEXT package_uuid UK
        TEXT device_id
        TEXT surveyor_id
        import_state import_state
        TEXT source_archive_location
    }
    import_records {
        UUID import_record_id PK
        UUID batch_uuid FK
        UUID inspection_id FK
        TEXT package_feature_id "traceability only"
        TEXT content_hash
        import_state import_state
    }
```

---

## 5. Lifecycle rules

1. **Parcel immutability:** `parcels.geometry` and `parcels.erf_number` are read-only in QField (project-level read-only + QFieldSync "Copy as read-only"). No surveyor can edit a parcel polygon or ID.
2. **Observation independence:** Each inspection is a new row with a new UUID referencing the same `parcel_id`. Two inspections of one parcel are distinct (PF-06); neither overwrites the other.
3. **No write-back:** Approved inspections do not update `parcels.authoritative_attrs` in the pilot (decision #17). Approved observations remain linked evidence.
4. **QA state machine:** `IMPORTED → PENDING_QA → IN_REVIEW → {APPROVED | REJECTED | NEEDS_CORRECTION}`. Surveyors cannot self-approve (tenant_admin imports + approves; roles not separable in pilot but surveyor ≠ approver by role).
5. **Rejection = resurvey:** Rejected records are immutable; correction is a new inspection (new UUID) linked via a `supersedes_inspection_id` convention if the owner wants the chain recorded (currently not a column — PROPOSED addition).
6. **Unknown vs N/A:** Every named core attribute carries a companion `*_status` enum. `NULL` value + `NOT_OBSERVED` ≠ `NULL` + `NOT_APPLICABLE` ≠ explicit `false`/`0` + `OBSERVED`. Zero/blank are never substituted for unknown without a documented business rule.
7. **Photo integrity:** `file_checksum` (SHA-256) verified at import; `relative_path` sanitized against path-traversal; `inspection_id` FK with `ON DELETE CASCADE` prevents orphaned photos.
8. **Duplicate imports:** Same `package_uuid` → idempotent no-op. Same `inspection_id` with different `content_hash` → quarantine (not overwrite). Two distinct inspections for one parcel → both retained (PF-06/PF-07).
9. **Schema evolution:** `import_batches` does not carry `schema_version` in the DDL above — add a `schema_version` TEXT column to `import_batches` and reject v1 packages when v2 is deployed (decision #23). This is a PROPOSED DDL addition.

---

## 6. Mapping to existing CapeWise database

| Contract element | Existing CapeWise equivalent | Mapping decision |
|---|---|---|
| `parcels` | None (no parcel table with geometry) | New table |
| `inspections` | `field_observations` stub (`src/db/schema.ts:67-78`) | Parallel new table; stub untouched |
| `inspection_photos` | None | New table |
| `survey_zones` | None | New table |
| `import_batches` / `import_records` | None | New tables |
| Persistence | Firestore first + SQL mirror | New tables follow same pattern (`isSqlActive()` gating) |
| Auth / tenancy | 3 custom claims + `RequesterScope` | New tables use `surveyor_id` (uid) + tenant scoping via existing `applyRequesterScope()` |

**Fallback if PostGIS unconfirmed:** `geometry` columns store GeoJSON in Firestore; SQL `GEOMETRY` columns remain best-effort mirrors. Spatial validation for imports runs client-side (Turf.js) until PostGIS is confirmed (`R-B1`).
