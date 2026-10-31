<!--
FILE: docs/planning/2026-10-31-pbi-015-sectional-title-ddl-spec.md
PURPOSE: Comprehensive architectural, DDL, and background job specification for PBI-015 (FEAT-PROP-001 — Sectional Title Schemes Ingestion & Unit Disambiguation).
LAST-VERIFIED: 2026-10-31
AUTHORITY: High (Product & Engineering Planning Specification)
STATUS: PLAN_DRAFT
CHANGE NOTES:
  - 2026-10-31: Authored architectural and DDL specification for PBI-015 / FEAT-PROP-001. Codified QDR-081 isolated schema 'sectional_title' following PBI-043 energy_schema precedent. Codified statutory Sectional Titles Act 95 of 1986 invariants, deferred PQ summing constraint trigger, zero-PII POPIA sanitization boundary, PRAR-X Patterns 1-6 compliance, and JobType.SectionalTitleIngest contract.
-->

# Architectural & DDL Specification: Sectional Title Schemes Ingestion & Unit Disambiguation (PBI-015 / FEAT-PROP-001)

> **Document Status:** `PLAN_DRAFT` (Awaiting implementation authorization)  
> **Parent Feature:** `FEAT-PROP-001` (Sectional Title Unit Disambiguation & Scheme Register)  
> **Backlog Reference:** `PBI-015` (Wave 3, Score 36/60, Priority P2)  
> **Decision Authority:** `QDR-081` (Dedicated PostgreSQL Schema `sectional_title` with Additive Drizzle Migrations)  
> **Cross-Cutting Policy:** `docs/planning/2026-10-31-prar-x-shared-corrections-registry.md` (Patterns 1–6)  
> **Data & Licensing Gate:** `DATA-004` / `RES-004` (Deeds Office Bulk Sectional Data Licensing)  

---

## 1. Architectural Overview & Context

### 1.1 Problem Statement & Background
Under South African property law, land ownership is divided into two primary regimes:
1. **Freehold (Conventional Cadastre):** An entire cadastral erf (represented in CapeWise by `PRCL_KEY` / SG21/SG26 codes) is owned by one or more titleholders.
2. **Sectional Title (Act 95 of 1986):** A parent cadastral erf is legally subdivided into individually owned **Sections** (apartments, offices, townhouses) combined with undivided fractional shares in the **Common Property** governed by a Body Corporate.

In the Cape Town metropolitan area, high-density residential and commercial properties (e.g., Sea Point, City Bowl, Century City, Claremont) transact predominantly as sectional title units. Historically in CapeWise:
- Cadastral searches map solely to the parent land parcel (`PRCL_KEY`).
- Marketing addresses (e.g., *"Unit 402, The Verge, 12 Kloof Road"*) either fail autocomplete or match the parent erf arbitrarily.
- Critical unit-specific metrics—Participation Quota (PQ), legal floor area, unit-specific rates, and Exclusive Use Areas (EUAs like parking bays and storerooms)—are entirely absent from persistence.

### 1.2 Decision QDR-081: Isolated Persistence Precedent
Following the architectural precedent established in **PBI-043 / ADR-0027** for Solar & Storage (`src/db/migrations/energy_schema.sql`):
- Sectional Title persistence is quarantined in a dedicated PostgreSQL schema: `sectional_title`.
- Existing core tables in `public` (`users`, `property_notes`, `field_observations`, `property_leads` in `src/db/schema.ts`) and dormant PostGIS tables in `postgres-planning-schema.sql` are **not modified**.
- Drizzle ORM models are declared in an isolated, additive module `src/db/schema_sectional_title.ts`.
- Migrations are additive and applied independently.
- Downgrade path: `DROP SCHEMA sectional_title CASCADE;` provides complete reversibility with zero impact on core application data.

---

## 2. Relational Topology & Domain Model

```mermaid
erDiagram
    SCHEMES ||--o{ SECTIONS : "contains"
    SECTIONS ||--o{ EXCLUSIVE_USE_AREAS : "allocates"
    
    SCHEMES {
        uuid id PK
        text scheme_number UK "e.g. 'SS 124/2018'"
        text name "e.g. 'THE VERGE'"
        text parent_erf_id FK "PRCL_KEY / SG21 erf code"
        integer total_sections "Count of registered sections"
        numeric total_floor_area_sqm "Sum of section m2"
        date registration_date "Deeds registry date"
        text status "DRAFT | REGISTERED | AMENDED | CANCELLED"
        jsonb metadata "Non-PII administrative attributes"
        timestamptz created_at
        timestamptz updated_at
    }
    
    SECTIONS {
        uuid id PK
        uuid scheme_id FK "References schemes(id)"
        integer section_number "Legal Section # (1..N)"
        text door_number "Marketing/Door Unit # (e.g. '402')"
        numeric floor_area_m2 "Section interior area"
        numeric participation_quota "Exact 4-decimal fraction (e.g. 0.0238)"
        text floor_level "Ground, 1st, 4th, Penthouse"
        text use_type "residential | commercial | retail | industrial | mixed"
        numeric valuation_zar "Derived municipal value (parent * PQ)"
        jsonb metadata "Transfer date, deed #, no owner PII"
        timestamptz created_at
        timestamptz updated_at
    }
    
    EXCLUSIVE_USE_AREAS {
        uuid id PK
        uuid section_id FK "References sections(id)"
        text eua_type "parking | storeroom | garden | balcony | terrace | yard"
        text eua_identifier "e.g. 'P12', 'B4', 'G1'"
        numeric floor_area_m2 "Delineated EUA area"
        jsonb metadata "Rule type, plan sheet"
        timestamptz created_at
        timestamptz updated_at
    }
```

---

## 3. Production PostgreSQL DDL (`sectional_title_schema.sql`)

Below is the standalone, additive migration file (`src/db/migrations/sectional_title_schema.sql`).

```sql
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
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_sections_scheme_section UNIQUE (scheme_id, section_number)
);

-- Index foreign key to scheme
CREATE INDEX IF NOT EXISTS idx_sections_scheme_id 
  ON sectional_title.sections (scheme_id);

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

  -- When all sections are present in a registered/active scheme, enforce strict unity
  IF v_section_count >= v_total_sections THEN
    -- Allow standard rounding band (0.9999 to 1.0001) for odd-unit fractional divisions
    IF v_sum_pq NOT BETWEEN 0.9999 AND 1.0001 THEN
      RAISE EXCEPTION 'STATUTORY_PQ_SUM_VIOLATION: Scheme % has % sections summing to PQ % (statutory requirement: 1.0000 per Sectional Titles Act 95/1986 §32)',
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
```

---

## 4. Drizzle ORM TypeScript Definitions (`src/db/schema_sectional_title.ts`)

```typescript
/**
 * ============================================================
 * FILE: src/db/schema_sectional_title.ts
 * PURPOSE:
 *   Drizzle ORM schema definition for the `sectional_title` schema.
 *   Provides type-safe models for schemes, sections, and EUAs.
 * ============================================================
 */

import { relations } from 'drizzle-orm';
import {
  pgSchema,
  uuid,
  text,
  integer,
  numeric,
  date,
  timestamp,
  jsonb,
} from 'drizzle-orm/pg-core';

// 1. Declare isolated schema
export const sectionalTitleSchema = pgSchema('sectional_title');

// 2. Schemes Table
export const schemes = sectionalTitleSchema.table('schemes', {
  id: uuid('id').defaultRandom().primaryKey(),
  schemeNumber: text('scheme_number').notNull().unique(),
  name: text('name').notNull(),
  parentErfId: text('parent_erf_id').notNull(),
  totalSections: integer('total_sections').notNull(),
  totalFloorAreaSqm: numeric('total_floor_area_sqm', { precision: 12, scale: 2 }).notNull(),
  registrationDate: date('registration_date').notNull(),
  status: text('status', { enum: ['DRAFT', 'REGISTERED', 'AMENDED', 'CANCELLED'] })
    .default('REGISTERED')
    .notNull(),
  metadata: jsonb('metadata').default({}).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// 3. Sections Table
export const sections = sectionalTitleSchema.table('sections', {
  id: uuid('id').defaultRandom().primaryKey(),
  schemeId: uuid('scheme_id')
    .notNull()
    .references(() => schemes.id, { onDelete: 'cascade' }),
  sectionNumber: integer('section_number').notNull(),
  doorNumber: text('door_number'),
  floorAreaM2: numeric('floor_area_m2', { precision: 10, scale: 2 }).notNull(),
  participationQuota: numeric('participation_quota', { precision: 6, scale: 4 }).notNull(),
  floorLevel: text('floor_level'),
  useType: text('use_type', { enum: ['residential', 'commercial', 'retail', 'industrial', 'mixed'] })
    .default('residential')
    .notNull(),
  valuationZar: numeric('valuation_zar', { precision: 14, scale: 2 }),
  metadata: jsonb('metadata').default({}).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// 4. Exclusive Use Areas Table
export const exclusiveUseAreas = sectionalTitleSchema.table('exclusive_use_areas', {
  id: uuid('id').defaultRandom().primaryKey(),
  sectionId: uuid('section_id')
    .notNull()
    .references(() => sections.id, { onDelete: 'cascade' }),
  euaType: text('eua_type', { enum: ['parking', 'storeroom', 'garden', 'balcony', 'terrace', 'yard'] })
    .notNull(),
  euaIdentifier: text('eua_identifier').notNull(),
  floorAreaM2: numeric('floor_area_m2', { precision: 8, scale: 2 }),
  metadata: jsonb('metadata').default({}).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// 5. Relations
export const schemesRelations = relations(schemes, ({ many }) => ({
  sections: many(sections),
}));

export const sectionsRelations = relations(sections, ({ one, many }) => ({
  scheme: one(schemes, {
    fields: [sections.schemeId],
    references: [schemes.id],
  }),
  exclusiveUseAreas: many(exclusiveUseAreas),
}));

export const exclusiveUseAreasRelations = relations(exclusiveUseAreas, ({ one }) => ({
  section: one(sections, {
    fields: [exclusiveUseAreas.sectionId],
    references: [sections.id],
  }),
}));
```

---

## 5. Statutory Invariants & Mathematical Constraints

### 5.1 Participation Quota (PQ) Summing Invariant
- **Statutory Authority:** Section 32 of the Sectional Titles Act 95 of 1986 and Section 3 of the Sectional Titles Schemes Management Act 8 of 2011.
- **Mathematical Rule:**
  $$\sum_{i=1}^{N} \text{participation\_quota}_i = 1.0000 \quad (100.0000\%)$$
- **Precision Specification:** Exactly 4 decimal places (`NUMERIC(6, 4)`).
- **Rounding Delta Handling:** On schemes with odd section numbers (e.g. 3 sections of equal size yielding $0.333333...$), the registered sectional plan filed at the Deeds Office rounds or apportions the remainder to the final section so the schedule sums to unity. The database trigger accepts $\pm 0.0001$ tolerance ($[0.9999, 1.0001]$) to accommodate historical deeds filings while blocking material data entry errors ($> 0.01\%$).
- **Deferred Evaluation:** The trigger `trg_validate_scheme_pq` is configured as `DEFERRABLE INITIALLY DEFERRED`. This permits large batch upserts (`COPY` or multi-row `INSERT`) without premature trigger abortion on row 1 of $N$. The invariant check executes precisely at `COMMIT`.

### 5.2 POPIA & AGENTS.md §6 Zero-PII Boundary
- **Statutory Boundary:** Protection of Personal Information Act 4 of 2013 (POPIA) §11 and §14; `AGENTS.md` §6.
- **Sanitization Rule:** Deeds Office sectional registers often associate section records with natural-person names, identity numbers, and purchase bond details.
- **Ingestion Pipeline Enforcement:**
  Before entering PostgreSQL, all payloads are processed through the sanitization filter `scrubSectionalTitleFeed()`:
  ```typescript
  export function scrubSectionalTitleFeed<T extends Record<string, any>>(rawRecord: T): T {
    const FORBIDDEN_KEYS = [
      'ownerName', 'owner_name', 'buyerName', 'buyer_name',
      'sellerName', 'seller_name', 'idNumber', 'id_number',
      'idNumberHash', 'bondholder', 'bondAmount', 'conveyancer',
      'contactNumber', 'email', 'cellPhone'
    ];
    const clean: Record<string, any> = {};
    for (const [k, v] of Object.entries(rawRecord)) {
      if (FORBIDDEN_KEYS.includes(k)) continue;
      if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
        clean[k] = scrubSectionalTitleFeed(v);
      } else {
        clean[k] = v;
      }
    }
    return clean as T;
  }
  ```
- **Metadata Whitelist:** Only administrative sectional identifiers (`csos_registration_number`, `sectional_plan_number`, `body_corporate_managing_agent`) are permitted in `metadata`.

---

## 6. PRAR-X Shared Corrections Registry Compliance (Patterns 1–6)

| Pattern | Requirement | PBI-015 Implementation Architecture |
|---|---|---|
| **Pattern 1: Role Gating** | Min `standard_user` for screening; Pro tier for unit details | `requireAuth()` enforced on all endpoints. `GET /api/schemes/:schemeId` is accessible to `standard_user`. `GET /api/schemes/:schemeId/units` and unit rate details require Pro tier entitlement `requireEntitlement('sectional_title_intelligence')`. No new custom roles. |
| **Pattern 2: Advisory Labeling** | No clearance badges; label derived figures | Unit rates calculated via $V_{\text{parent}} \times \text{PQ}$ are badged as `AI-generated insight (Advisory only)`. No "statutory clearance" or "levy-guarantee" badges. |
| **Pattern 3: EPSG:4326 + Null-Island** | WGS84 `[lng, lat]` coordinates; reject `[0,0]` | Spatial intersection matches parent erf polygon `parent_erf_id`. Coordinate lookups reject `[0,0]` with HTTP 400 `NULL_ISLAND_REJECTED`. Coordinates bounded to Western Cape ($[-35.0, -30.0], [17.5, 20.0]$). |
| **Pattern 4: Synthetic Provenance** | Badge non-certified fixtures | Until external Deeds bulk licensing (`DATA-004` / `RES-004`) clears, all seeded sectional schemes emit `provenance: 'DEMO_FIXTURE_CADASTRE'`. |
| **Pattern 5: `coctFY2025()` Delegation** | Canonical rates calculation | Derived unit valuation delegates strictly to `SpatialComputationService.coctFY2025(unitValuationZar, zoning)`. Zero hardcoded rate factors (0.0063/0.0126) in SQL or handlers. |
| **Pattern 6: Entitlement Skeleton** | Server-side enforcement; no UI-only security | Handlers in `server.ts` check entitlement before returning section rows. Unentitled users receive redacted/blurred rosters with `402 Payment Required` or teaser metadata. |

---

## 7. Background Ingestion Job Specification (`src/jobs/job-system.ts`)

### 7.1 Job Type Extension
In `src/jobs/job-system.ts`, add the new job type:
```typescript
export enum JobType {
  ComputeBuffer = "compute-buffer",
  ComputeValuation = "compute-valuation",
  DetermineZoning = "determine-zoning",
  WriteEvidence = "write-evidence",
  Custom = "custom",
  SectionalTitleIngest = "sectional_title_ingest", // PBI-015
}
```

### 7.2 Ingestion Job Payload Contract
```typescript
export interface SectionalTitleIngestPayload {
  type: JobType.SectionalTitleIngest;
  schemeNumber: string;         // e.g. "SS 124/2018"
  parentErfId: string;          // PRCL_KEY
  tenantId: string;             // Mandatory tenant isolation per AGENTS.md §3
  idempotencyKey: string;       // "sti-SS124_2018-{batchHash}"
  provenance: 'DEMO_FIXTURE_CADASTRE' | 'DEEDS_OFFICE_OFFICIAL';
  dataPayload: {
    scheme: {
      schemeNumber: string;
      name: string;
      parentErfId: string;
      totalSections: number;
      totalFloorAreaSqm: number;
      registrationDate: string; // ISO 8601 YYYY-MM-DD
      status: 'DRAFT' | 'REGISTERED' | 'AMENDED';
      metadata?: Record<string, unknown>;
    };
    sections: Array<{
      sectionNumber: number;
      doorNumber?: string;
      floorAreaM2: number;
      participationQuota: number; // e.g. 0.0238
      floorLevel?: string;
      useType: 'residential' | 'commercial' | 'retail' | 'industrial' | 'mixed';
      valuationZar?: number;
      metadata?: Record<string, unknown>;
      exclusiveUseAreas?: Array<{
        euaType: 'parking' | 'storeroom' | 'garden' | 'balcony' | 'terrace' | 'yard';
        euaIdentifier: string;
        floorAreaM2?: number;
        metadata?: Record<string, unknown>;
      }>;
    }>;
  };
}
```

### 7.3 Batch Upsert Execution Protocol
1. **Pre-flight Sanitization:** Invoke `scrubSectionalTitleFeed()` on `dataPayload`.
2. **PQ Sum Pre-Validation:** Ensure $\left|\sum \text{PQ} - 1.0000\right| \le 0.0001$. If invalid, reject enqueue with structured error `ERR_INVALID_PQ_SUM`.
3. **Database Transaction:**
   ```sql
   BEGIN;
   -- 1. Upsert Scheme
   INSERT INTO sectional_title.schemes (
     scheme_number, name, parent_erf_id, total_sections, total_floor_area_sqm, registration_date, status, metadata
   ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
   ON CONFLICT (scheme_number) DO UPDATE SET
     name = EXCLUDED.name,
     parent_erf_id = EXCLUDED.parent_erf_id,
     total_sections = EXCLUDED.total_sections,
     total_floor_area_sqm = EXCLUDED.total_floor_area_sqm,
     registration_date = EXCLUDED.registration_date,
     status = EXCLUDED.status,
     metadata = sectional_title.schemes.metadata || EXCLUDED.metadata,
     updated_at = NOW()
   RETURNING id;

   -- 2. Upsert Sections (Iterated or UNNEST)
   INSERT INTO sectional_title.sections (
     scheme_id, section_number, door_number, floor_area_m2, participation_quota, floor_level, use_type, valuation_zar, metadata
   ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
   ON CONFLICT (scheme_id, section_number) DO UPDATE SET
     door_number = COALESCE(EXCLUDED.door_number, sectional_title.sections.door_number),
     floor_area_m2 = EXCLUDED.floor_area_m2,
     participation_quota = EXCLUDED.participation_quota,
     floor_level = EXCLUDED.floor_level,
     use_type = EXCLUDED.use_type,
     valuation_zar = COALESCE(EXCLUDED.valuation_zar, sectional_title.sections.valuation_zar),
     metadata = sectional_title.sections.metadata || EXCLUDED.metadata,
     updated_at = NOW()
   RETURNING id, section_number;

   -- 3. Upsert EUAs (Linked to section id)
   INSERT INTO sectional_title.exclusive_use_areas (
     section_id, eua_type, eua_identifier, floor_area_m2, metadata
   ) VALUES ($1, $2, $3, $4, $5)
   ON CONFLICT (section_id, eua_type, eua_identifier) DO UPDATE SET
     floor_area_m2 = EXCLUDED.floor_area_m2,
     metadata = sectional_title.exclusive_use_areas.metadata || EXCLUDED.metadata,
     updated_at = NOW();

   COMMIT; -- trg_validate_scheme_pq evaluates here
   ```

---

## 8. REST API Contracts & Entitlement Flow

### 8.1 Endpoints Specification

#### A. Resolve Scheme for Parent Erf
- **Route:** `GET /api/parcels/:parcelId/sectional-scheme`
- **Auth:** `requireAuth()` (min role: `standard_user`)
- **Success Response (200 OK):**
  ```json
  {
    "hasSectionalScheme": true,
    "scheme": {
      "id": "c1f7a0b4-921d-4876-b695-1f92e35b7194",
      "schemeNumber": "SS 124/2018",
      "name": "THE VERGE",
      "parentErfId": "C01600010000123400000",
      "totalSections": 42,
      "totalFloorAreaSqm": 3840.50,
      "registrationDate": "2018-06-14",
      "provenance": "DEMO_FIXTURE_CADASTRE"
    }
  }
  ```

#### B. Get Scheme Unit Roster
- **Route:** `GET /api/schemes/:schemeId/units`
- **Auth:** `requireAuth()` + `requireEntitlement('sectional_title_intelligence')` (Pro tier)
- **Unentitled Behavior:** Returns `402 Payment Required` with teaser metadata:
  ```json
  {
    "error": "ENTITLEMENT_REQUIRED",
    "feature": "sectional_title_intelligence",
    "totalSections": 42,
    "schemeNumber": "SS 124/2018",
    "message": "Unit roster and participation quota analysis require a Pro or Team subscription."
  }
  ```
- **Entitled Response (200 OK):**
  ```json
  {
    "schemeId": "c1f7a0b4-921d-4876-b695-1f92e35b7194",
    "schemeNumber": "SS 124/2018",
    "totalSections": 42,
    "units": [
      {
        "id": "e2a1b9f4-1234-4567-8901-abcdef123456",
        "sectionNumber": 28,
        "doorNumber": "Unit 402",
        "floorAreaM2": 85.00,
        "participationQuota": 0.0238,
        "floorLevel": "4th Floor",
        "useType": "residential",
        "valuationZar": 3200000,
        "ratesEstimate": {
          "monthlyRatesZar": 1522.50,
          "statutoryExemptionZar": 300000,
          "formula": "coctFY2025() delegation",
          "advisory": "AI-generated insight (Advisory only)"
        },
        "exclusiveUseAreas": [
          { "type": "parking", "identifier": "P24", "areaM2": 14.0 },
          { "type": "storeroom", "identifier": "S12", "areaM2": 6.5 }
        ]
      }
    ]
  }
  ```

---

## 9. Verification & Test Plan (TDD Test Suite)

Target test script: `scripts/pbi015.sectional_title_schema.test.ts`.

| Test ID | Category | Assertion / Expected Outcome |
|---|---|---|
| `TEST-ST-001` | DDL Schema Integrity | Verify schema `sectional_title` exists and contains tables `schemes`, `sections`, `exclusive_use_areas` with specified column types and default UUIDs. |
| `TEST-ST-002` | Statutory PQ Invariant (Valid) | Insert 4 sections with PQs `0.2500, 0.2500, 0.2500, 0.2500` (sum = 1.0000) on active scheme $\to$ Transaction commits successfully. |
| `TEST-ST-003` | Statutory PQ Invariant (Violation) | Insert 3 sections with PQs `0.3000, 0.3000, 0.3000` (sum = 0.9000) on active scheme $\to$ Transaction rolls back with `STATUTORY_PQ_SUM_VIOLATION`. |
| `TEST-ST-004` | DRAFT Scheme Exemption | Insert incomplete section set on scheme with `status = 'DRAFT'` $\to$ Trigger does not abort intermediate saves. |
| `TEST-ST-005` | Cascading Deletion | Delete a row in `sectional_title.schemes` $\to$ Automatically cascades and purges all associated rows in `sections` and `exclusive_use_areas`. |
| `TEST-ST-006` | PII Scrubbing Gate | Run `scrubSectionalTitleFeed()` with mock deeds payload containing `ownerName: 'Jan de Villiers'` and `idNumber: '8001015009087'` $\to$ Keys are stripped prior to SQL insert. |
| `TEST-ST-007` | Ingestion Job Idempotency | Enqueue and execute `JobType.SectionalTitleIngest` twice with identical payload $\to$ Scheme and section IDs remain stable, zero duplicate rows inserted. |
| `TEST-ST-008` | Route Entitlement Gating | Call `GET /api/schemes/:id/units` without auth $\to$ 401; as `standard_user` without Pro $\to$ 402; as Pro user $\to$ 200 with complete unit roster. |
| `TEST-ST-009` | Rates Delegation Parity | Assert that unit rates calculation yields identical numbers to `SpatialComputationService.coctFY2025(valuationZar, 'Single Residential 1')`. |
| `TEST-ST-010` | Null-Island Rejection | Query spatial scheme endpoint with coordinates `[0, 0]` $\to$ Returns HTTP 400 `NULL_ISLAND_REJECTED`. |

---

## 10. Rollback, Migration & Downgrade Runbook

### 10.1 Forward Migration
1. Apply SQL migration via `pgcli` or database runner:
   ```bash
   npx tsx scripts/db/run-migration.ts src/db/migrations/sectional_title_schema.sql
   ```
2. Verify schema and table presence:
   ```sql
   SELECT table_name FROM information_schema.tables WHERE table_schema = 'sectional_title';
   ```

### 10.2 Downgrade & Clean Rollback
Because the migration is strictly additive and quarantined in its own schema:
```sql
DROP SCHEMA IF EXISTS sectional_title CASCADE;
```
This cleanly removes all sectional title schemes, sections, EUAs, indexes, and triggers in a single atomic statement without impacting any core table in `public`.

---
*End of Design Specification docs/planning/2026-10-31-pbi-015-sectional-title-ddl-spec.md*
