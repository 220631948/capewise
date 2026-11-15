<!--
FILE: docs/specifications/05-BACKEND-SCHEMA.md
PURPOSE: Defines the data architecture CapeWise actually runs today — Firestore document
  stores, the Drizzle/PostgreSQL side store, and the dormant PostGIS layer — plus the
  intended target model, constraints, indexing, transactions and migration strategy.
LAST-VERIFIED: 2026-11-14 (audit write target corrected to `/platform/auditLogs/entries`; line 689-690 updated)
  src/db/drizzle.config.ts, src/db/index.ts, src/db/operations.ts,
  src/db/postgres-planning-schema.sql, src/types/capewise.ts, server.ts.
CHANGE NOTES:
  - 2026-10-13 (PBI-014 only, QDR-025): appended DB-ENT-016 workflow amendment; original schema census preserved. All new persistence interfaces are Proposed in ADR-005; no schema/migration/test execution.
  - 2026-10-08 (Task #6 factual re-derivation only — no data-model decision changed):
    §14 guard row corrected for a mixed-denominator defect: "31 of 99 endpoints guard at registration,
    5 inside the handler, 63 with no detectable identity check" → **28 of 99** unique `/api/*` paths
    guarded, **71** not (FACT 2026-10-08 re-parse of `server.ts`). 31 is a count over the **105** `/api`
    path patterns; three are GET/POST twins on `/api/db/*/:propertyId` (`server.ts:5673,5750,5797`).
    The 5/63 handler split is **UNRESOLVED** and deferred to `IMP-001` rather than rewritten.
  - 2026-10-08 §1 guarded Firestore collections corrected "~38" → **35** (the old figure counted the
    `databases` / `system` rule scaffolding).
  - 2026-10-08 §19 `MapPage.tsx` 7183 → **7210** lines (`wc -l src/pages/app/MapPage.tsx`).
  - 2026-10-08 re-verified as already correct and left unchanged: PostGIS §"defined but not wired"
    counts — 4 `CREATE TABLE`, 3 `CREATE TYPE`, **8** `CREATE INDEX` (`postgres-planning-schema.sql:201-222`;
    a ninth grep hit at `:47` is a comment, not DDL), 4 `CREATE FUNCTION`; the `SQL_HOST`/`SQL_USER`/
    `SQL_PASSWORD`/`SQL_DB_NAME` contract at `src/db/index.ts:49-52` with **no `POSTGRES_URL`** anywhere
    in code or config; the legacy Cloud SQL fallback at `:65` and the `production-cloud-sql` magic string
    at `:68`; Azure Blob `capewisefddev` / private `app-uploads` with server-minted SAS at
    `server.ts:5549` (`azureStorageLimiter`, `requireAuth()`) and container default `:5526`;
    `firestore.rules` 463 L, `storage.rules` 26 L, `src/db/operations.ts` 545 L, `src/jobs/job-system.ts`
    354 L, `src/workers/` 298 L, `src/fixtures/` 338 L, `src/data/` 4 files 26,916 L,
    `capewise-quality.regression.test.ts` 1,020 L, and `@turf/*` at `^7.4.0`.
  - First version of the specification spine. Introduces DB-* identifiers owned by this doc.
  - Establishes that PostGIS is defined-but-unwired and that Firestore is the system of record.
-->

# Capewise Backend Schema and Data Model

## Document Control

| Field | Value |
|---|---|
| Status | Draft for review — every claim tagged CURRENT / PLANNED / PROPOSED / INFERRED / TBD |
| Version | 0.1 |
| Audience | Database and backend engineers, QA engineers deriving data tests, coding agents implementing features, project owners assessing schema risk |
| Last updated | 2026-10-07 (Africa/Johannesburg) |
| Related documents | [01 Product Requirements](./01-PRODUCT-REQUIREMENTS.md) · [02 Technical Requirements](./02-TECHNICAL-REQUIREMENTS.md) · [03 Application Flow](./03-APP-FLOW.md) · [04 Design Brief](./04-DESIGN-BRIEF.md) · [06 Implementation Plan](./06-IMPLEMENTATION-PLAN.md) |

**Identifier ownership:** this document defines `DB-ENT-*` (entities), `DB-CON-*`
(constraints), `DB-IDX-*` (indexes), `DB-TXN-*` (transactions) and `DB-SEC-*`
(data-layer security). Other documents reference these IDs; they do not redefine them.

## 1. Purpose

Answer four questions for anyone changing persistent data:

1. Where does each piece of state actually live **right now**?
2. What constraints are enforced by the platform, by rules, by application code, and by nothing at all?
3. Which access patterns justify which indexes?
4. What has to happen, in what order, to change schema without losing data or breaking a client?

It deliberately does **not** describe a clean target architecture as if it existed. CapeWise
runs three overlapping data layers with different tenancy models; pretending otherwise would
make the next engineer's job harder.

## 2. Data Architecture Overview

| Concern | Reality | Status | Evidence |
|---|---|---|---|
| Primary operational store | **Cloud Firestore**, project `capewise-fd-dev` (FACT 2026-10-08, `.firebaserc` `projects.default`), database `(default)` | CURRENT | `firestore.rules:70` = `service cloud.firestore {` (FACT 2026-10-08); `.firebaserc`; **35** distinct guarded top-level collections — corrected from "~38", which counted the `databases` / `system` rule scaffolding. Command: enumerate `match /<collection>` first segments in `firestore.rules`, drop `databases` and `system`, de-duplicate → 35 |
| Relational side store | **PostgreSQL** via `pg` Pool + **Drizzle ORM** `^0.45.3`, 4 tables | CURRENT | `src/db/schema.ts:43-93`, `src/db/index.ts:48` |
| Spatial warehouse | **PostGIS** schema: 4 tables, 3 enums, 8 indexes, 4 functions, RLS | **PLANNED — defined but not loaded at runtime** | `src/db/postgres-planning-schema.sql:119-366`; no `FROM properties` / `INSERT INTO properties` anywhere in `src/`, `server.ts`, `scripts/`, `functions/` |
| Query layer | Drizzle for the 4 runtime tables; raw `fetch` + Firestore SDK elsewhere. No repository abstraction layer | CURRENT | `src/db/operations.ts` (545 lines) |
| Migration system | `drizzle-kit ^0.31.11` configured with `out: "./drizzle"`, but **no `drizzle/` directory exists and no `db:migrate`/`generate` npm script** | CURRENT (config) / **TBD (applied state)** | `src/db/drizzle.config.ts:47-58`; `git ls-files` has no `drizzle/` entries; `package.json` scripts |
| Object storage | **Azure Blob** `capewisefddev`, private container `app-uploads`, browser PUT via server-minted short-lived SAS scoped to `users/{uid}/` | CURRENT | `POST /api/storage/azure/sas` `server.ts:5549` (`azureStorageLimiter`, `requireAuth`); `storage.rules` (26 lines) |
| Firebase Storage | Rules exist but the bucket is **not provisioned**; auto-fallback cannot succeed | CURRENT (rules) / non-functional (service) | `storage.rules`; `VITE_STORAGE_PROVIDER=azure` requirement |
| Search index | **Algolia** (`algoliasearch ^5.59.0`), server-side indexing trigger, tenant-scoped filters | CURRENT | `src/backend/algolia.ts`, `indexingTrigger.ts`, `searchApi.ts` |
| Cache | Browser **IndexedDB** spatial cache + `localStorage` session state; **no server-side cache** (no `lru-cache`, `redis`, `ioredis` in `package.json`) | CURRENT / verified absence | `src/services/offlineCadastreService.ts`, `src/hooks/useMapSessionPersistence.ts` |
| Vector tiles | Server-generated tile endpoints (`/api/tiles/...`, `/api/vectorTiles`) and client-side `geojson-vt` + `supercluster` + `pmtiles` | CURRENT (deps + routes) | `package.json`; `server.ts:4485-4680`; `src/backend/vectorTiles.ts` |
| Background work | `jobs/{jobId}` Firestore collection + `src/jobs/job-system.ts` (354 lines) + `src/workers/` (298 lines); **no scheduler or queue dependency** (`node-cron`, `bullmq` absent) | PARTIAL — see §22 | `firestore.rules:409`; absence in `package.json` |

### 2.1 The load-bearing architecture fact

Firestore is the system of record for nearly everything. Postgres holds only four tables, and
three of them (`property_notes`, `field_observations`, `property_leads`) **also have Firestore
collections with the same names**. PostGIS holds nothing at runtime: all geometry is computed
client-side with Turf.js (`@turf/turf ^7.4.0`) and rendered by MapLibre GL `^6.11.2`.

Consequence for design: the platform's transactional guarantees are Firestore's (single-doc
atomicity, batched writes within one store), and the relational guarantees advertised by the
PostGIS file (FKs, CHECKs, RLS) are **not currently protecting any live data path**.
See [02 §8 ADR-004](./02-TECHNICAL-REQUIREMENTS.md).

## 3. Domain Model

Six concept clusters, in the order a new engineer should learn them.

1. **Identity & tenancy** — a `users` mirror and `user_profiles` profile per Firebase Auth UID;
   a `tenants` root with nested `roles`, `config`, `quotaUsage`, `auditLogs`, and per-user
   `mapPresets`. Authorization is carried by two Firebase custom claims, `role` and `tenantId`.
2. **Spatial reference data (shared, admin-maintained)** — `erfs` (parcel/cadastral master),
   `source_catalog` (dataset registry), `verified_locations` (community verification),
   `imported_geojson` + `features` (tenant-imported layers).
3. **Analysis work products (tenant-scoped)** — `saved_projects`, `drawings`, `annotations`,
   `saved_views`, `bookmarks`, `deals`, `gis_reports`, `participatory_submissions`,
   `match_logs`, `jobs`.
4. **Personal work objects (owner-scoped)** — `tasks`, `watchlists`, `project_evidence`,
   `property_attachments`, `userPreferences`, `layer_preferences`. Note the inconsistency:
   several of these are conceptually team work but are enforced as owner-only (§14).
5. **Property intelligence (the value layer)** — `PropertyDetail`, `Zoning`,
   `PropertyValuation`, `Deal`/`DealPipeline`, `SearchResult`. These are typed contracts in
   `src/types/capewise.ts`, hydrated from CoCT ArcGIS/OSM/valuation sources rather than being
   one dedicated collection each.
6. **Governance** — `audit_logs`, `__platform__/superadmin/auditLogs`, `tenants/{t}/auditLogs`,
   `diagnostics`, `ai_configurations`, `system`.

```mermaid
flowchart LR
  subgraph IDENTITY["Identity and tenancy"]
    U["users/{uid}"]
    UP["user_profiles/{uid}"]
    T["tenants/{tenantId}"]
    R["tenants/roles"]
    Q["tenants/quotaUsage"]
    MP["tenants/users/mapPresets"]
  end
  subgraph REFERENCE["Shared spatial reference"]
    E["erfs (parcel master)"]
    SC["source_catalog"]
    IG["imported_geojson + features"]
    VL["verified_locations"]
  end
  subgraph WORK["Tenant analysis work"]
    P["saved_projects"]
    D["drawings"]
    A["annotations"]
    SV["saved_views"]
    BM["bookmarks"]
    DE["deals"]
    GR["gis_reports"]
    PS["participatory_submissions"]
  end
  subgraph PERSONAL["Owner-scoped objects"]
    TA["tasks"]
    WL["watchlists"]
    PE["project_evidence"]
    PA["property_attachments"]
    UPF["userPreferences"]
  end
  T --> U
  T --> R
  T --> Q
  T --> MP
  U --> P
  T --> P
  P --> D
  P --> A
  E --> DE
  E --> BM
  E --> IG
  DE --> GR
  U --> TA
```

*Diagram: CURRENT — every node is a collection that `firestore.rules` names.*

## 4. Entity Inventory

Status key: **C** = CURRENT, **P** = PLANNED, **I** = INFERRED.

### 4.1 Firestore (C)

| ID | Entity | Purpose | Status | Source (rules line) |
|---|---|---|---|---|
| DB-ENT-001 | `users/{uid}` | Auth mirror; `role`, `tenantId`, `isSuperAdmin` | C | `firestore.rules:202` |
| DB-ENT-002 | `user_profiles/{uid}` | Profile with the same anti-escalation guards | C | `:215` |
| DB-ENT-003 | `userPreferences/{uid}` | `viewState`, `mapTheme`, `baseMap`, `defaultViews`, `opacities` | C | `:228` |
| DB-ENT-004 | `layer_preferences/{uid}` | Per-user layer visibility/opacity | C | `:233` |
| DB-ENT-005 | `tenants/{tenantId}` | Tenant root | C | `:239` |
| DB-ENT-006 | `tenants/{t}/roles/{roleId}` | Custom tenant roles | C | `:245` |
| DB-ENT-007 | `tenants/{t}/config/{configId}` | Tenant configuration | C | `:250` |
| DB-ENT-008 | `tenants/{t}/auditLogs/{logId}` | Append-only tenant audit | C | `:260` |
| DB-ENT-009 | `tenants/{t}/system_internal/quotaUsage` | Quota counters | C | `:272` |
| DB-ENT-010 | `tenants/{t}/users/{u}/mapPresets/{p}` | Saved map presets | C | `:276` |
| DB-ENT-011 | `saved_projects/{projectId}` | Project container | C | `:282` |
| DB-ENT-012 | `drawings/{drawingId}` | Vector drawings | C | `:290` |
| DB-ENT-013 | `annotations/{annotationId}` | Map annotations | C | `:298` |
| DB-ENT-014 | `saved_views/{viewId}` | Workspace views | C | `:306` |
| DB-ENT-015 | `bookmarks/{bookmarkId}` | Parcel bookmarks | C | `:314` |
| DB-ENT-016 | `deals/{dealId}` | CRM deal records | C | `:325` |
| DB-ENT-017 | `tasks/{taskId}` | Owner-scoped tasks | C | `:333` |
| DB-ENT-018 | `watchlists/{watchlistId}` | Owner-scoped watchlists | C | `:339` |
| DB-ENT-019 | `match_logs/{logId}` | Comparable-match history, delete forbidden | C | `:345` |
| DB-ENT-020 | `erfs/{erfId}` | Cadastral parcel master | C | `:353` |
| DB-ENT-021 | `source_catalog/{sourceId}` | Dataset catalogue | C | `:360` |
| DB-ENT-022 | `verified_locations/{locationId}` | Verification records, **public read** | C | `:367` |
| DB-ENT-023 | `imported_geojson/{layerId}` | Tenant-imported layers | C | `:375` |
| DB-ENT-024 | `imported_geojson/{l}/features/{f}` | Imported feature rows | C | `:381` |
| DB-ENT-025 | `project_evidence/{evidenceId}` | Evidence records | C | `:389` |
| DB-ENT-026 | `property_attachments/{attachmentId}` | Attachment metadata | C | `:396` |
| DB-ENT-027 | `ai_configurations/{docId}` | AI model configuration | C | `:403` |
| DB-ENT-028 | `jobs/{jobId}` | Background job records | C | `:409` |
| DB-ENT-029 | `gis_reports/{reportId}` | Report artifacts | C | `:417` |
| DB-ENT-030 | `participatory_submissions/{submissionId}` | Public-participation input | C | `:425` |
| DB-ENT-031 | `property_notes/{noteId}` | Notes — duplicated in Postgres | C | `:433` |
| DB-ENT-032 | `field_observations/{obsId}` | Observations — duplicated in Postgres | C | `:441` |
| DB-ENT-033 | `property_leads/{leadId}` | Leads — duplicated in Postgres | C | `:449` |
| DB-ENT-034 | `audit_logs/{logId}` | Platform audit (super-admin only) | C | `:197` |
| DB-ENT-035 | `__platform__/superadmin/auditLogs/{logId}` | Second platform audit path | C | `:193` |
| DB-ENT-036 | `system/{docId}` | Public read, write never | C | `:187` |
| DB-ENT-037 | `diagnostics/{docId}` | Client diagnostics; any authenticated create | C | `:457` |

Also referenced by `tenants/{t}/system_internal/{docId}` (`:255`) — a write-never internal
namespace folded into DB-ENT-009's family.

### 4.2 PostgreSQL runtime tables (C)

| ID | Entity | Purpose | Status | Source |
|---|---|---|---|---|
| DB-ENT-101 | `users` | Firebase-UID → serial-int bridge for FKs | C | `src/db/schema.ts:43` |
| DB-ENT-102 | `property_notes` | Keep-style notes per property | C | `:51` |
| DB-ENT-103 | `field_observations` | Verified field intelligence | C | `:67` |
| DB-ENT-104 | `property_leads` | CRM intake | C | `:81` |

### 4.3 PostGIS layer — defined, not loaded (P)

| ID | Entity | Purpose | Status | Source |
|---|---|---|---|---|
| DB-ENT-201 | `properties` | Property inventory with `geometry(Point,4326)` | P | `postgres-planning-schema.sql:143` |
| DB-ENT-202 | `valuation_bands` | Statutory CoCT rate bands | P | `:156` |
| DB-ENT-203 | `property_observations` | Observations with optional geometry | P | `:172` |
| DB-ENT-204 | `evidence` | JSONB computation audit trail (`inputs_json`, `outputs_json`, `origin`, `provenance`, `version`, `tenant_id`) | P | `:183` |
| DB-ENT-205 | enum `zoning_code` | `RES, COM, MU, IND, GB1, SR2-Commercial, LI` | P | `:127` |
| DB-ENT-206 | enum `risk_rating` | `low, medium, high` | P | `:130` |
| DB-ENT-207 | enum `valuation_tier` | `A…E` | P | `:133` |
| DB-ENT-208 | function `compute_buffer(lng,lat,metres)` | Geodesic 4326 buffer with range + Null-Island guards, rejects `metres >= 50000` | P | `:252-274` |
| DB-ENT-209 | function `compute_valuation_rates(valuation,zoning)` — **retired** | Retired 2026-10-28: duplicated the FY2025 factors in SQL and was never applied; rate computation is TS-only via `coctFY2025()` | — | — |
| DB-ENT-210 | function `determine_zoning(code)` | Normalises free text to enum, **silently defaults to `RES`** | P | `:276-291` |
| DB-ENT-211 | function `risk_score(lat,lng)` | `ST_DWithin` against `flood_zones` (500 m) / `fire_risk_polygons` (1000 m); degrades to `low` when tables absent | P | `:293-322` |

Why "PLANNED" and not "CURRENT": grep across `src/`, `server.ts`, `scripts/`, `functions/`
finds no SQL referencing `properties`, `valuation_bands`, or `compute_buffer`; the `.sql` file
is not imported by any module; and the repo's own state file records the same conclusion
(`.omg/state/implementation-roadmap.md:104`: *"Drizzle schema has no geometry columns,
`postgres-planning-schema.sql` is not loaded at runtime, all spatial math is Turf.js"*).
Treating this as live would be the single most misleading thing this suite could do.

## 5. Entity Definitions

Field-level detail is given for every entity that carries domain state. For Firestore
collections, "Type" is the TypeScript-declared type where a contract exists; where the shape is
only implied by the rules' field reads, that is stated explicitly.

### 5.1 DB-ENT-001 — `users` (mirror)

| Aspect | Detail |
|---|---|
| Purpose | Server-readable mirror of a Firebase user, carrying the authorization fields the rules and `resolveRequesterIdentity` consult |
| Collection | `users`, doc id = Firebase Auth UID (`firestore.rules:202`) |
| Primary key | Document id `uid` (no surrogate) |
| Attributes | `uid` string (=doc id, rules require `request.resource.data.uid == request.auth.uid`, `:204`); `role` string (`'standard_user'` default per `:207`); `isSuperAdmin` boolean (default `false`); `tenantId` string or null (absent until membership); `email`, display name, and profile fields — **exact remaining field set TBD** (defined in `src/contexts/useProfile.ts` + `src/types/capewise-gis.ts`; not re-derived here) |
| Foreign keys | Logical only: `tenantId` → `tenants/{tenantId}`; `uid` → Firebase Auth. Firestore enforces nothing |
| Relationships | 1:1 with `user_profiles`; 1:N with nearly every owner-scoped collection via `ownerUid`/`uid` |
| Unique constraints | Structural (doc id). No cross-document uniqueness |
| Check constraints | Rules-level, on update: `role`, `isSuperAdmin`, `tenantId` must equal stored values unless `super_admin` (`:205-210`). On create: `isSelfEscalatingCreate()` denylist (`:176-184`) |
| Indexes | Single-field doc access; **composite query indexes TBD** — see §10 for the `where('propertyId','==',…)` pattern that *does* need them elsewhere |
| Lifecycle | Created at sign-up/onboarding; tenant attached by an admin; deleted only by `super_admin` (`:211`) |
| Ownership | Self (doc id), tenant members may read (`:203`) |
| Audit fields | None guaranteed; `createdAt`/`updatedAt` presence TBD |
| Soft delete | None |
| Sensitive data | Confidential (identity + role). See §15 |
| Typical queries | `doc(db,'users',uid)` get-once in `ProfileProvider` (single shared `onSnapshot`, per `src/App.tsx:56` header note consolidating 36 call sites) |

**Design note worth preserving:** the header of `firestore.rules:34-44` records that `create`
was once `isOwner(uid) && isRequestUidMatch()` only, letting any user create their own document
with `role: 'super_admin'` and be trusted by `resolveRequesterIdentity(server.ts)` whenever
claims were unresolved. The fix is an allowlist, not an equality check, because on create there is
no prior resource to compare against. Any new privileged role alias must be added to **both**
`isPrivilegedRoleValue()` (`:162`) and the literal array in `isSelfEscalatingCreate()` (`:181`).

### 5.2 DB-ENT-003 — `userPreferences`

| Field | Type | Nullable | Constraints | Description |
|---|---|---|---|---|
| `viewState` | `{latitude, longitude, zoom, pitch?, bearing?}` | yes | floats, WGS84 | Camera state |
| `mapTheme` | string | yes | — | Theme id |
| `baseMap` | string | yes | — | Base layer id |
| `defaultViews` | string[] | yes | — | Enabled default layers |
| `opacities` | `Record<string, number>` | yes | 0–1 by convention | Per-layer opacity |

Ownership `isOwner(uid) || isSuperAdmin()` for read and write (`:229-230`). Debounce policy and
verified timings are in [02 §16](./02-TECHNICAL-REQUIREMENTS.md) and
[03 FLOW-004](./03-APP-FLOW.md). No `updatedAt` field is guaranteed — so "last write wins"
across two devices is the CURRENT behaviour (see §13).

### 5.3 DB-ENT-005..010 — tenancy family

`tenants/{tenantId}` (read: `isTenantMember`, create: `isSuperAdmin`, update:
`isTenantAdmin || isSuperAdmin`, delete: `isSuperAdmin`). Nested: `roles` (custom role
definitions — read member, write tenant-admin), `config`, `system_internal/{doc}` (read admin,
**write never**), `system_internal/auditLogs` and `auditLogs` (read admin, **create any tenant
member, update/delete never** — an append-only design, which is the right one),
`system_internal/quotaUsage` (read+write for any member — see DB-SEC-005, this is a hole),
and `users/{userId}/mapPresets/{presetId}` (read/write when caller is both that user and a
member of that tenant).

Fields for `tenants` and `roles` documents are **TBD at schema level**: no interface in
`src/types` declares them and the rules read no fields from them, only ids and claims.

### 5.4 DB-ENT-011..016 — tenant work objects

Shared shape, enforced only by rule helpers (`ownerUid`, `tenantId`, plus payload):

| Entity | Documented payload | Status |
|---|---|---|
| `deals` | Full contract exists: `Deal` (`src/types/capewise.ts:441-494`) | CURRENT |
| `saved_projects`, `drawings`, `annotations`, `saved_views`, `bookmarks` | Field sets implied by rules (`ownerUid`, `tenantId`); exact payload **TBD** — needs the writing module list | I / TBD |

`Deal` fields (CURRENT, from the typed contract): `id`, `parcelId`, `projectName?`, `address?`,
`erfNumber?`, `coordinates?: [lng,lat]`, `stage: DealStage`, `priority?: 'High'|'Medium'|'Low'`,
`value` (ZAR, required), `estimatedValue?`, `offerAmount?`, `ownerUid` (required),
`assignedTo?: string[]`, `tenantId?` (**optional — see DB-CON-004**), `createdAt`, `updatedAt`,
`expectedCloseDate?`, `closedAt?`, `notes?`, `tags?: string[]`,
`attachments?: {id,name,url,type,uploadedAt}[]`,
`stageHistory?: {stage,enteredAt,exitedAt?,duration?}[]`, `lastActivity?`, `activityCount?`.

`DealStage` is a 10-value enum with meaningful order: `Lead → Qualified → SiteAnalysis →
DueDiligence → Valuation → Negotiation → Offer → UnderContract → Closed | Lost`
(`src/types/capewise.ts:424-435`). Its state machine is in [§14.2](#142-deal-lifecycle) and
[03 §14](./03-APP-FLOW.md).

**Cardinality caution:** `Deal.tenantId` is optional in the type while `firestore.rules:327-328`
requires the *request* tenant to match for create and update. A deal written before that
tightening (2026-09-04, per the rules change note) may have no `tenantId` and therefore be
unreadable by tenant members. Handling existing documents is TBD — a data-quality question for
the owner, not a code question.

### 5.5 DB-ENT-101..104 — the Drizzle runtime tables (CURRENT, complete)

```
users:              id serial PK | uid text NOT NULL UNIQUE | email text NOT NULL | created_at ts default now()
property_notes:     id serial PK | user_id int FK→users.id NOT NULL ON DELETE CASCADE |
                    property_id text NOT NULL | title text NOT NULL | content text NOT NULL |
                    color text default 'white' | is_archived bool default false NOT NULL |
                    is_pinned bool default false NOT NULL | created_at | updated_at (both default now())
field_observations: id serial PK | user_id int FK NOT NULL CASCADE | property_id text NOT NULL |
                    observation_text text NOT NULL | risk_rating text NOT NULL |
                    lat text | lng text | created_at
property_leads:     id serial PK | user_id int FK NOT NULL CASCADE | property_id text NOT NULL |
                    client_name text NOT NULL | client_contact text NOT NULL |
                    interest_level text NOT NULL | notes text | budget_zar integer | created_at
```

Observations that matter to any future change:

- `users` has **no `role` and no `tenant_id`**. Postgres cannot scope by tenant today.
- `lat`/`lng` are `text` (`schema.ts:76-77`). Range validity, numeric ordering and any future
  spatial index are all impossible without a type change. Cape Town coordinates stored as
  strings also sort wrongly (`"18.6" > "18.52"` lexically).
- `risk_rating`, `interest_level`, `color` are free text with the legal values living only in
  comments (`:74`, `:89`, `:59`). No CHECK, no enum, despite `risk_rating` existing as a real
  Postgres enum in the *other* schema file (`postgres-planning-schema.sql:130`).
- `updated_at` on `property_notes` has `defaultNow()` but no `@updatedAt`/trigger, so it will
  not change on UPDATE — an audit field that silently lies.
- No indexes beyond the implicit PK/UNIQUE ones, despite every read path filtering by
  `property_id` (§10).
- `users.uid` comment says "Firebase Auth UID"; the same column is written from
  `item.userUid` in the sync path (`operations.ts:214`, `:379`, `:513`) — consistent, but the
  lookup-then-insert pattern is a race (§13).

### 5.6 DB-ENT-201..204 — PostGIS target tables (PLANNED, complete as written)

`properties` (`uuid` unique, `user_id text` **commented as tenantId**, `erf_number`, `geom
geometry(Point,4326) NOT NULL`, `zoning zoning_code`, `current_valuation_zar bigint`,
created/updated `timestamptz`), `valuation_bands` (`min/max_val_zar bigint`, `tier
valuation_tier`, `residential_rate_factor`/`commercial_rate_factor NUMERIC(6,4)`,
`rebate_percent NUMERIC(5,2)`, three fixed-service `NUMERIC(10,2)` columns, `description`),
`property_observations` (`user_id text`, `property_id int REFERENCES properties ON DELETE
CASCADE`, `observation_text`, `risk_rating risk_rating`, optional `geom`), `evidence`
(`property_id` nullable → `ON DELETE SET NULL`, `query`, `inputs_json`/`outputs_json` JSONB,
`origin`, `result_type`, `provenance`, `version default '1.0.0'`, `tenant_id`, timestamps).

Two naming traps for the next engineer: `properties.user_id` holds a **tenant id**, not a user
id; and this `property_observations` is a third entity with an "observations" name. The target
model in §23 renames these.

## 6. Entity Relationship Diagrams

### 6.1 Current Firestore logical model (C)

Firestore enforces none of this; it is enforced (partially) by rules and (partially) by code.

```mermaid
erDiagram
  TENANTS ||--o{ ROLES : "defines"
  TENANTS ||--o{ TENANT_CONFIG : "configures"
  TENANTS ||--o{ TENANT_AUDIT_LOGS : "records"
  TENANTS ||--o{ QUOTA_USAGE : "consumes"
  TENANTS ||--o{ MAP_PRESETS : "scopes"
  USERS ||--|| USER_PROFILES : "mirrors"
  USERS ||--o{ USER_PREFERENCES : "stores"
  USERS ||--o{ LAYER_PREFERENCES : "stores"
  USERS ||--o{ MAP_PRESETS : "owns"
  USERS }o--|| TENANTS : "tenantId claim"
  USERS ||--o{ DEALS : "ownerUid"
  USERS ||--o{ DRAWINGS : "ownerUid"
  USERS ||--o{ ANNOTATIONS : "ownerUid"
  USERS ||--o{ TASKS : "ownerUid"
  USERS ||--o{ WATCHLISTS : "ownerUid"
  USERS ||--o{ SAVED_PROJECTS : "ownerUid"
  TENANTS ||--o{ SAVED_PROJECTS : "tenantId"
  TENANTS ||--o{ DRAWINGS : "tenantId"
  TENANTS ||--o{ ANNOTATIONS : "tenantId"
  TENANTS ||--o{ DEALS : "tenantId"
  TENANTS ||--o{ IMPORTED_GEOJSON : "tenantId"
  IMPORTED_GEOJSON ||--o{ IMPORTED_FEATURES : "contains"
  ERFs ||--o{ DEALS : "parcelId"
  ERFs ||--o{ BOOKMARKS : "parcel reference"
  SAVED_PROJECTS ||--o{ PROJECT_EVIDENCE : "evidence for"
  DEALS ||--o{ MATCH_LOGS : "matching produced"
```

*Note:* `USERS ||--o{ PROJECT_EVIDENCE` and `… PROPERTY_ATTACHMENTS` also exist (owner-scoped,
`firestore.rules:389,396`) but are omitted from the diagram only for legibility; they follow the
`ownerUid` pattern. `SYSTEM`, `DIAGNOSTICS`, `SOURCE_CATALOG`, `VERIFIED_LOCATIONS`,
`AI_CONFIGURATIONS`, `JOBS`, `GIS_REPORTS`, `PARTICIPATORY_SUBMISSIONS`, `AUDIT_LOGS` are
independent collections with no enforced relationships.

### 6.2 Current PostgreSQL model (C)

```mermaid
erDiagram
  PG_USERS ||--o{ PROPERTY_NOTES : "user_id"
  PG_USERS ||--o{ FIELD_OBSERVATIONS : "user_id"
  PG_USERS ||--o{ PROPERTY_LEADS : "user_id"
```

Three relations, all `ON DELETE CASCADE`. `property_id` is an untyped text join to the cadastral
world — deliberately denormalised (§9).

### 6.3 Planned PostGIS model (P — do not treat as implemented)

```mermaid
erDiagram
  PG_PROPERTIES ||--o{ PG_PROPERTY_OBSERVATIONS : "property_id CASCADE"
  PG_PROPERTIES ||--o{ PG_EVIDENCE : "property_id SET NULL"
  PG_VALUATION_BANDS ||..o{ PG_PROPERTIES : "tier applied by function"
  PG_PROPERTIES {
    serial id PK
    uuid uuid UK
    text user_id "tenantId, not a user"
    text erf_number
    geometry geom "Point SRID 4326"
    zoning_code zoning
    bigint current_valuation_zar
  }
  PG_EVIDENCE {
    serial id PK
    integer property_id FK
    jsonb inputs_json
    jsonb outputs_json
    text origin
    text provenance
    text version
    text tenant_id
  }
```

## 7. Cardinality

| Relationship | Cardinality | Enforced by |
|---|---|---|
| Firebase Auth user ↔ `users/{uid}` | 1:1 | Document-id convention only |
| `users` ↔ `user_profiles` | 1:1 (intended) | Nothing — two independently created docs; a user can exist with one and not the other (INFERRED from the mirrored rule blocks `:202`/`:215`) |
| `tenants` → `users` | 1:many | `tenantId` claim; no reverse membership list |
| `tenants` → roles/config/auditLogs/quotaUsage | 1:many | Path nesting |
| `tenants/{t}/users/{u}` → `mapPresets` | 1:many | Path nesting |
| `users` → `saved_projects` / `drawings` / `annotations` / `deals` / `tasks` / `watchlists` / `bookmarks` | 1:many via `ownerUid` | Rules check on create, not a constraint |
| `saved_projects` → `project_evidence` | 1:many intended | **Not verifiable**: evidence rules key on `ownerUid`, not `projectId` (`:389-392`) — so the project link is application-level only |
| `imported_geojson` → `features` | 1:many | Subcollection path |
| `erfs` → `deals` | 1:many via `parcelId` | Application only |
| Postgres `users` → notes/observations/leads | 1:many | Real FK, `ON DELETE CASCADE` |
| PostGIS `properties` → observations | 1:many | Real FK (planned) |
| PostGIS `properties` → `evidence` | 1:many, nullable, `SET NULL` | Real FK (planned) |
| Any user ↔ any tenant | **Not many-to-many** | Exactly one `tenantId` per user (single-tenant model). Multi-tenant membership would be a schema change — see DB-ENT proposal SC-06 |

## 8. Data Integrity

| ID | Integrity rule | Layer that enforces it | Gap |
|---|---|---|---|
| DB-CON-001 | Primary key existence | Firestore doc ids; Postgres serial PKs | Fine |
| DB-CON-002 | `users.uid` uniqueness | Postgres `UNIQUE` (`schema.ts:45`); Firestore by doc id | Fine |
| DB-CON-003 | Own-document writes only | Firestore rules `isRequestUidMatch`/`isRequestOwnerMatch` (`:154-160`) | Requires the write to *declare* the owner field; a document written without `ownerUid` fails create, which is correct but surprising |
| DB-CON-004 | Tenant match on writes | `isRequestTenantMatch()` (`:143`) for deals, drawings, annotations, saved_projects, saved_views, bookmarks, imported_geojson, jobs, participatory_submissions | `tasks`, `watchlists`, `match_logs`, `project_evidence`, `property_attachments`, `gis_reports` have **no tenant clause at all** (§14) |
| DB-CON-005 | No self role/tenant escalation | `isSelfEscalatingCreate()` on create; pinned-field equality on update (`:205-210`) | Denylist must be edited in two places (documented trap) |
| DB-CON-006 | Claim-based super-admin only | `isSuperAdmin()` reads claims only (`:82-91`) | Guard rail recorded in the header: no rule may read `request.auth.token.email` (`:67`); an email-based grant once covered 46 rule sites and was removed 2026-09-27 |
| DB-CON-007 | Append-only audit | `auditLogs` update/delete `if false` (`:263,269`); `match_logs` delete `if false` (`:349`) | `audit_logs` and `__platform__` audit are read+write for super-admin — a super-admin can rewrite platform audit (INFERRED risk, worth an explicit decision) |
| DB-CON-008 | Referential action on delete | Postgres CASCADE ×3; PostGIS CASCADE + SET NULL (planned) | Firestore has no cascades: deleting a tenant leaves orphaned drawings/deals/projects (INFERRED from the absence of any cascade concept) |
| DB-CON-009 | Value domains | Postgres: none. PostGIS enums: planned only | `risk_rating`/`interest_level`/`color` accept any string today |
| DB-CON-010 | Coordinate validity | `compute_buffer()` range + Null-Island checks (planned); client-side `validateCoordinates` (`src/types/capewise.ts:571-579` region) | The server-side guards are dormant, so live enforcement is client-only for stored geometry |
| DB-CON-011 | Application validation | `zod ^4.6.5` is a dependency; coverage per endpoint **TBD** | Absence of `helmet` plus partial zod coverage is tracked in [02 §18](./02-TECHNICAL-REQUIREMENTS.md) |

## 9. Normalization Review

Not a mechanical normalisation exercise — each finding states whether the deviation is a
defect or a deliberate trade-off.

**Duplication that is a defect: three copies of the same concept.** "Observations" exist as
Firestore `field_observations` (`:441`), Postgres `field_observations` (`schema.ts:67`), and
PostGIS `property_observations` (planned, `:172`). Notes and leads likewise exist in Firestore
and Postgres with different key types (string doc id vs `serial`) and different ownership models
(`tenantId`+`ownerUid` vs `user_id` FK). Update anomalies are concrete: a note edited through the
`/api/db/*` path does not update the Firestore copy, and `operations.ts:259` deletes the
Firestore doc and then the SQL row as two separate statements, so a failure between them leaves
the stores disagreeing. Recommendation SC-01 designates one authoritative store per entity
rather than syncing.

**Duplication that is intentional:** `Deal` copies `address`, `erfNumber`, and `coordinates`
from the cadastral record (`capewise.ts:447-450`). A deal must be a snapshot of the property at
deal time; normalising those away would make historic deals mutate when the valuation roll is
re-issued. Keep it; document it.

**Derived data stored:** `DealPipeline.averageValue`, `totalValue`, `averageDuration`
(`:500-509`) are aggregates over `deals` — computed read models, not persisted truth. Fine as
long as nothing writes them back. `riskScore` (0–100, `PropertyDetail:320`) and
`PropertyValuation.factors` (four 0–100 sub-scores, `:363-368`) are computed values stored on a
record; they need a provenance/version marker like the planned `evidence` table provides, or
they become unfalsifiable numbers in the UI. That is a product-integrity issue, not just a
schema one — it feeds D9 in [01 §15](./01-PRODUCT-REQUIREMENTS.md).

**Denormalisation to fix, not to preserve:** `valuation_bands` carries `fixed_water_zar`,
`fixed_electricity_zar`, `fixed_refuse_zar` per band row (`:164-166`). The duplicate rate SQL
(`compute_valuation_rates`) was retired on 2026-10-28; rate computation is TS-only via
`coctFY2025()` / `computeValuationMatrix`. When PostGIS becomes live, any rate query must read
the band row rather than reintroduce a second factor source.

**Missing normal form with real cost:** `userPreferences.opacities` as a single `Record` blob
means any layer-opacity write rewrites the whole document — which is precisely why the 2000 ms
debounce floor matters and why two concurrent sessions can clobber each other (§13).

## 10. Index Strategy

Firestore needs a composite index for every `where + orderBy` combination that is not
single-field. Postgres currently has none beyond PK/UNIQUE. Every recommendation below names
the query it serves, from code I read.

| ID | Store | Index | Query optimised | Trade-off |
|---|---|---|---|---|
| DB-IDX-001 | Postgres | `property_notes (property_id, is_pinned DESC, created_at DESC)` | `operations.ts:122-125` — join `users` on `property_id`, order pinned-then-newest | Three-column index for the one read path; cheap. Without it every parcel open is a sequential scan |
| DB-IDX-002 | Postgres | `field_observations (property_id, created_at DESC)` | `:298-300` | Same shape as above; drop `created_at` alone — it is never filtered |
| DB-IDX-003 | Postgres | `property_leads (property_id, created_at DESC)` | `:430-432` | As above |
| DB-IDX-004 | Postgres | **none on `users.uid`** — already covered by `UNIQUE` (`schema.ts:45`) | `:213-214` lookups | Listed explicitly so nobody adds a redundant index |
| DB-IDX-005 | Firestore | `(tenantId, updatedAt DESC)` on `deals`, `drawings`, `annotations`, `saved_projects` | Tenant list screens must show most-recent-first within one tenant | One index per collection; verify against the actual `orderBy` in the writing pages before creating, otherwise these are wasted writes cost |
| DB-IDX-006 | Firestore | `(ownerUid, status)` on `tasks`, `watchlists` | Owner-scoped listing with active/closed split (status field presence TBD) | Hold until the query is confirmed — see §24 open question |
| DB-IDX-007 | Firestore | single-field **off** for large array fields on `deals.tags`, `deals.assignedTo` | Index-size control | Firestore indexes every array element by default; disabling reduces cost with no query loss if indexing is not used for those fields |
| DB-IDX-008 | PostGIS (planned) | `idx_properties_geom_gist`, `idx_property_observations_geom_gist` | Buffer/proximity queries via `compute_buffer`/`risk_score` | Already declared (`:201-205`) — do **not** re-create; it will only matter once the schema is loaded |
| DB-IDX-009 | PostGIS (planned) | `idx_evidence_tenant_result (tenant_id, result_type)`, `idx_evidence_property_id`, `idx_evidence_version`, `idx_properties_user_id`, `idx_properties_erf_number` | Tenant evidence browsing; property lookup by erf | Declared at `:207-223`. Note `erf_number` should be UNIQUE if the cadastral master is to be an identity, not just searchable |
| DB-IDX-010 | Postgres (PROPOSED) | `property_notes (user_id)` | Cascade deletes and "my notes" queries; FK columns are unindexed, so every `ON DELETE CASCADE` scans the child table | Only worth adding when user counts make the scan matter — do not add speculatively |

Anti-pattern guard: do not index to hide a bad query. The `select … .where(eq(users.uid, …))`
inside a loop-shaped sync path (§13) is a per-item lookup; the fix is a batch/upsert, not an index.

## 11. Data Access Patterns

| Pattern | Path | Notes |
|---|---|---|
| Profile read | `ProfileProvider` single `onSnapshot('users/{uid}')` | Consolidated from 36 call sites (`src/App.tsx:56` change note) — a good precedent to keep |
| Preference write | Debounced Firestore `set()` on `userPreferences/{uid}` | Debounce floor ≥2000 ms; localStorage path 1000 ms ([02 §16](./02-TECHNICAL-REQUIREMENTS.md)) |
| Property notes/observations/leads | `/api/db/{entity}/:propertyId` GET+POST, all `requireAuth()` (`server.ts:5654-5797`) | Server-mediated even though the client also has Firestore SDK access — two routes to the same data |
| Note delete | Firestore `delete()` then SQL `delete()` (`operations.ts:259,270`) | Two stores, no transaction (DB-TXN-002) |
| Sync-user upsert | `POST /api/db/sync-user` `requireAuth()` (`:5634`) | Maintains PG `users` mirror from Firebase UID |
| Reference-data sync | `functions/` batch + `/api/process-geojson` (`:1037`), `/api/recompute-tiles` (`:1078`), both `requireAuth()` | Long-running work exposed as authenticated POSTs with no queue |
| Search | Algolia index (`src/backend/algolia.ts`), tenantId filters applied server-side | Index must agree with rules (triangle in [02 §14](./02-TECHNICAL-REQUIREMENTS.md)) |
| Upload | Client asks `/api/storage/azure/sas`, PUTs direct to blob, then writes `property_attachments` metadata | Object storage and its metadata record are not atomic (DB-TXN-003) |
| Reads of parcels/erfs | Client-side Turf.js geometry + ArcGIS/OSM fetch; `erfs`/`imported_geojson` in Firestore | No server spatial index is live |

## 12. Transactions

Firestore gives multi-document atomicity only inside `writeBatch`/`runTransaction`, and **only
within Firestore**. Anything crossing into Postgres, Azure Blob, or Algolia is eventually
consistent at best.

| ID | Operation | Why it must be atomic | CURRENT behaviour | Recommendation |
|---|---|---|---|---|
| DB-TXN-001 | Tenant membership change + role update + audit log entry | A half-applied membership change is an authorization change | Not verified as batched — **TBD**, audit rules allow member-level creates so the log can be written independently | Batch the three writes, or write audit server-side inside the same handler that changes the claim |
| DB-TXN-002 | Note/observation/lead delete across Firestore + Postgres | Otherwise the two stores permanently diverge and one UI path keeps showing a deleted row | Two sequential `await`s, no rollback (`operations.ts:259-271`) | Make one store authoritative (SC-01) so the operation is single-store |
| DB-TXN-003 | Blob upload + `property_attachments` record | Orphaned blobs (cost, PII retention) or dangling metadata pointing at nothing | Client PUT then metadata write; failure between them unverified | Signed-upload then server-confirmed record write, plus a reclaim pass for unreferenced blobs |
| DB-TXN-004 | Deal stage transition + `stageHistory` append + `closedAt` | A stage without history breaks pipeline duration metrics | Application-level; no transaction evident | Firestore transaction on the single doc (all three fields are in one document, so this is cheap) |
| DB-TXN-005 | Sign-up: create `users/{uid}` + `user_profiles/{uid}` + default preferences | Half-created identity yields a user who cannot be authorised correctly | **TBD** — needs the sign-up path in `src/pages/SignUpPage.tsx` + `RegisterTenantPage.tsx` | Batch; treat missing profile as an error state, not a silent default |
| DB-TXN-006 | Tenant creation with quota doc + default roles | A tenant with no role set cannot administer members | TBD | Batch |

## 13. Concurrency

Four places where simultaneous activity produces a wrong answer today.

1. **Read-then-insert mirror race (Postgres).** `operations.ts:212-227` (and `:377-392`,
   `:511-526`) selects `users` by `uid`, and if absent inserts. Two concurrent first-writes both
   see nothing and both insert; `uid UNIQUE` then throws on the second. The row is protected, but
   the request fails — an avoidable 500 on a cold-start path. Fix: `INSERT … ON CONFLICT (uid)
   DO NOTHING RETURNING id`, or a Drizzle `onConflictDoNothing` then re-select.
2. **Last-write-wins on `userPreferences`.** Whole-document `set()` with no version field means
   two tabs (or laptop + phone) overwrite each other's layer/opacities state silently. Fix:
   merge semantics with field-level `updateDoc`, or add an `updatedAt` optimistic-lock field.
3. **Duplicate submission.** No idempotency key on mutating endpoints; `express-rate-limit`
   protects availability, not correctness. A double-clicked "create deal" can produce two deals.
   Recommendation: client-side submit-disable (check the shared `Button` loading variant) **and**
   a deterministic doc id or idempotency token for create endpoints.
4. **Counter/quota drift.** `tenants/{t}/system_internal/quotaUsage` is read+write for any
   tenant member (`:272-274`), so quota is incremented by un-trusted clients with no
   `increment()`/transaction. Treat quota figures as advisory until server-side increments exist
   (also DB-SEC-005).

Optimistic locking is not used anywhere. That is acceptable for single-user edits; it is not
acceptable for `deals` (assigned to multiple `assignedTo` users) — two editors will overwrite
each other's changes to the same document.

## <a name="142-deal-lifecycle"></a>14. Authorization at the Data Layer

### 14.1 Three enforcement planes, and where they disagree

| Plane | Mechanism | Coverage |
|---|---|---|
| Client | `RequireAuth`, `TenantAuthGuard`, role-hiding in nav | UX only; not security |
| Server | `requireAuth()` (`server.ts:502`), `adminRequireRole()` (`:484`), `createRequireRole`/`enforceSearchAccess` (`src/server/authGuard.ts:113,148`) | **28 of the 99 unique `/api/*` endpoint paths carry a registration-level guard, so 71 show none** (FACT 2026-10-08, re-parsed from `server.ts`). **Correction:** the previous "31 of 99 guard at registration, 5 verify inside the handler, 63 show no detectable identity check" mixed denominators — 31 is the count over the **105** `/api` path patterns, and three of those are GET/POST twins on `/api/db/*/:propertyId` (`server.ts:5673,5750,5797`) collapsing onto paths already counted; 31 + 5 + 63 = 99 only as arithmetic, not as a measurement. The handler-level split is **UNRESOLVED** and the detail sits in [02 §12/§18](./02-TECHNICAL-REQUIREMENTS.md) |
| Database | `firestore.rules` (463 lines), `storage.rules` (26 lines), PostGIS RLS (planned) | Strong where written; uneven across collections |

The security triangle the repo relies on is *claims + rules + server filter + search filter*.
The weakest link sets the real boundary, and today that link is the unguarded endpoint set: a
caller who can reach an unauthenticated server route can bypass rules entirely, because the
server writes with admin credentials rather than as the user.

### 14.2 Tenancy and ownership boundaries in the rules

- Tenant-scoped: `saved_projects`, `drawings`, `annotations`, `saved_views`, `bookmarks`,
  `deals`, `imported_geojson(+features)`, `jobs`, `participatory_submissions`,
  `property_notes`, `field_observations`, `property_leads` (member-or-owner variants).
- **Owner-scoped with no tenant clause: `tasks`, `watchlists`, `match_logs`,
  `project_evidence`, `property_attachments`, `gis_reports`.** These are analyst work products
  attached to tenant property (`project_evidence`, `gis_reports`); a `tenant_admin` cannot see a
  member's evidence, and a departing member's evidence is not tenant-readable. This is the most
  consequential tenancy inconsistency in the model (SC-02).
- Any-authenticated read (global reference): `erfs`, `source_catalog`, `ai_configurations`.
- Public read regardless of auth: `system`, `verified_locations`. `verified_locations` also
  allows any authenticated user to create and any user to append `diagnostics` (`:369,:459`) —
  public geospatial claims written by unverified authors; needs a moderation stance (SC-05).
- Write-never namespaces: `system`, `tenants/{t}/system_internal/{doc}`, `match_logs.delete`,
  tenant `auditLogs.update/delete`, `diagnostics.update/delete`. Correct, deliberate, append-only.
- Storage: SAS path is confined to `users/{uid}/` at mint time (`server.ts:5549`), so object
  tenancy is per-user, not per-tenant (INFERRED consequence; verify against `storage.rules`).

### 14.3 Roles

Exactly three claim roles in rules: `super_admin`, `tenant_admin`, `standard_user`, plus denied
privileged aliases `superadmin` and `owner` in the escalation denylist (`:162-164,181`). Custom
per-tenant roles live in `tenants/{t}/roles` but the rules do **not** read them, so fine-grained
permissions are enforced (if at all) in application code — the capability matrix is
[01 §16](./01-PRODUCT-REQUIREMENTS.md).

## 15. Sensitive Data

| Classification | Data | Where | Handling |
|---|---|---|---|
| **secret** | Values behind `GEMINI_API_KEY`, `SQL_*`, `AZURE_STORAGE_CONNECTION_STRING`, `ALGOLIA_ADMIN_KEY`, `FIREBASE_SERVICE_ACCOUNT_KEY`, service-account JSON | `.env` (gitignored) only | Never in the bundle, never logged. `npm run security:scan` (gitleaks) gates diffs |
| **secret-shaped, wrong place** | `VITE_EARTH_ENGINE_PRIVATE_KEY`, `VITE_EARTH_ENGINE_CLIENT_EMAIL` in `.env.example` | Client-prefixed vars | A private key behind a `VITE_` name ships into the bundle if wired to client code. Flagged as a real finding; runtime usage TBD — see [02 §18](./02-TECHNICAL-REQUIREMENTS.md) and SC-04 |
| **confidential** | `ownerName`, `titleDeedNumber`, `municipalAccount` (`capewise.ts:309-315`); `clientName`, `clientContact` in PG `property_leads` (`schema.ts:87-88`); `property_attachments` metadata; `user_profiles` email | Firestore + Postgres | POPIA-relevant. Must pass `scrubParcelData` before any LLM payload |
| **internal** | Tenant quota, audit logs, jobs, `ai_configurations`, `deals` values, drawings/annotations | Firestore | Tenant-boundary enforced by rules |
| **public** | `system`, `verified_locations`, `erfs` read for any authenticated user; static SPA assets | Firestore / hosting | `verified_locations` needs a stated public-visibility rule |

No secret values are reproduced in this document, by policy. Local seed credentials exist in
`seeded_credentials.json` (gitignored — not committed; three records with email/password/uid/
role/tenantId fields); rotate them and never paste them into any artefact.

## 16. Retention and Deletion

Current state is mostly **undefined**, which is itself the finding.

| Data | Retention rule today | Needed decision |
|---|---|---|
| Firestore work objects | Hard delete by owner; no archive except `property_notes.is_archived` | Define archive-vs-delete per entity; tenants will ask |
| Postgres rows | `ON DELETE CASCADE` from `users`; nothing deletes `users` | Decide whether account deletion purges or anonymises |
| Azure blobs | No lifecycle rule found in repo | Add blob lifecycle + orphan reclaim for failed uploads (DB-TXN-003) |
| Audit logs | Append-only, but no retention ceiling | POPIA/government retention needs an explicit period |
| `diagnostics` | Any authenticated user may create; only super-admin reads; never updated/deleted | Unbounded growth; needs TTL or pruning job |
| Algolia index | Reflects source docs | Deleting a source document must delete/reindex — verify in `indexingTrigger.ts` |
| Firebase Auth user records | Outside Firestore | Account deletion flow TBD |

`firestore.indexes.json` / TTL policies were not found in the tracked file list — so no native
TTL mechanism is configured (INFERRED from absence; confirm in the console before relying on it).

## 17. Auditability

Available today: `audit_logs` (super-admin only, legacy; client writes denied), `/__platform__/superadmin/auditLogs` (legacy read-only historical), `/platform/auditLogs/entries` (server Admin SDK only), `tenants/{t}/auditLogs` (server Admin SDK only), `tenants/{t}/system_internal/auditLogs` (append-only, server), `match_logs` (append-only), `impersonation` logs surfaced at `/app/admin-impersonation-logs`,
and the planned `evidence` table (JSONB `inputs_json`/`outputs_json` + `provenance` + `version`)
which is the right shape for computational provenance.

Gaps:
- Super-admin can rewrite platform audit (`allow read, write: if isSuperAdmin()`), so the audit
  trail is not tamper-evident.
- There is no audit rule for `deals`, `drawings`, `annotations`, `erfs`, or import operations —
  changes to statutory reference data (`erfs` writable by `tenant_admin`, `:355`) leave no trace.
- Postgres tables have no `created_by`/`updated_by` columns; only `user_id` ownership.
- Audit-log *creation* is allowed for any tenant member (`:262`) while reads are admin-only —
  useful (a member can record an action) but it means tenant members can inject arbitrary log
  content that admins will trust. Needs a schema for log entries.

## 18. Migration Strategy

| Item | Reality |
|---|---|
| Tooling | `drizzle-kit ^0.31.11`, `drizzle.config.ts` with `out: "./drizzle"`, `schemaFilter: public` (per its change note) |
| Applied migrations | **None found**: no `drizzle/` directory tracked, no `db:generate`/`db:migrate`/`db:push` npm script |
| Runtime DDL | `postgres-planning-schema.sql` self-describes as applied "via `drizzle-kit push` or `pgcli` by the deployment pipeline"; no script in `package.json` does this |
| Hand-written SQL present | `docs/data/pg-tenant-id-migration.sql`, `src/db/postgres-planning-schema.sql` |
| Rollback | `pg-tenant-id-migration.sql` and the schema file's "downgrade-safe migration-down template" intent (`:28`) — no executed rollback evidence |
| Admin credentials for migrations | Separate env pair: `SQL_ADMIN_USER`/`SQL_ADMIN_PASSWORD` (used by drizzle config) vs `SQL_USER`/`SQL_PASSWORD` (runtime pool) — good separation, deliberate |

Consequences and the minimum credible path:

1. Treat the Postgres schema as **unmanaged**. Generate a baseline
   (`drizzle-kit generate`) and commit it so the next change is diffable and reviewable.
2. Add explicit scripts (`db:generate`, `db:migrate`, `db:push:dev`) so schema change is an
   intentional act, not a side effect of a hand-run `pgcli` session.
3. Never apply `postgres-planning-schema.sql` to production before deciding DB-ENT-201's
   `user_id`-means-tenant naming and the `erf_number` uniqueness question — applying it makes
   those load-bearing.
4. Firestore "migrations" are data migrations with no tooling: additive fields, backfill via
   script, dual-read then cut-over, since no transaction spans stores.
5. RLS: the file enables RLS with `current_setting('app.tenant_id', true)` policies and notes the
   **table owner bypasses RLS** (`:226-232`), which is exactly why the current
   single-owner-credential pool means RLS protects nothing today. Enabling it properly requires
   a second, least-privilege connection role that sets `app.tenant_id` per session.

## 19. Seed / Test Data

- `npm run seed` → `tsx scripts/seed.ts`. `seeded_credentials.json` (gitignored) supplies 3 local
  accounts by role, each with a `tenantId` object.
- `POST /api/auth/seed-if-empty` (`server.ts:3234`, `devSeedLimiter`) and
  `POST /api/admin/bootstrap` (`:2851`) exist. **Whether they are gated by `NODE_ENV` is TBD and
  is a P0 security question** — an unauthenticated bootstrap endpoint in a production build is an
  instant platform-owner account. See [06 IMP security hardening](./06-IMPLEMENTATION-PLAN.md).
- Static fixtures: `src/fixtures/` (338 lines), `src/data/` (4 files, ~26.9k lines of baked
  datasets), `src/sources/` (9 files). These are build-time inputs, not runtime truth — the docs
  must not present them as live data.
- Test fixtures/mocks: no test-runner fixtures; the only regression harness is
  `src/services/planning/capewise-quality.regression.test.ts` (1020 lines, run via `tsx`).

## 20. Backup and Recovery

No backup tooling, schedule, or documented restore runbook exists in the repository
(absent by search: `firebase backups`, `pg_dump`, PITR references). Firestore/Cloud SQL native
point-in-time recovery may be enabled in the console — **TBD, external state**. Until an owner
confirms it, the honest statement is: *recovery capability is unverified for both stores*, and
any implementation plan that includes schema-destructive change must schedule a manual backup
first. This is IMP-scheduled in [06 §17](./06-IMPLEMENTATION-PLAN.md).

## 21. Database Performance Risks

| Risk | Evidence | Effect | Mitigation |
|---|---|---|---|
| No indexes on the 4 live Postgres tables | `schema.ts:43-93` | Sequential scans per parcel view | DB-IDX-001..003 |
| Pool of 25 max, 15 s connect timeout, one shared pool | `src/db/index.ts:59-65` | A slow spatial/report query starves all requests; no per-request timeout visible | Statement timeouts, bounded queries, `[02 §19](./02-TECHNICAL-REQUIREMENTS.md)` |
| Client-side Turf.js over large polygons | `@turf/turf` + `MapPage.tsx` (7210 lines — corrected from 7183; FACT 2026-10-08 `wc -l src/pages/app/MapPage.tsx`, identical at HEAD) | Main-thread jank on low-power devices; no server geometry index because PostGIS is dormant | Move heavy ops to a worker (`src/workers/` exists — check wiring) or activate PostGIS deliberately |
| Whole-document preference writes | §13 | Write amplification + lost updates | Field-level `updateDoc` |
| `imported_geojson/features` per-feature docs | `rules:381` | Import of a large GeoJSON = N writes; Firestore write cost and 500-doc batch limits | Cap import size, chunk with progress UI, or store as PMTiles/tileset |
| Unbounded `where('propertyId','==',…)` reads | `operations.ts:136,311,443` | No `LIMIT` on either store's property queries | Mandatory bounded limit |
| No server cache layer | dependency absence | Repeat upstream ArcGIS/OSM calls on every view | Reuse the existing IndexedDB cache; add short-lived server ETag only for shared reference data (never user data) |
| Legacy Cloud SQL default | `src/db/index.ts:65` hardcodes `studio-77615614-4629c:asia-southeast1:urban-property-db` as fallback and `:68` triggers on the magic string `host === 'production-cloud-sql'` | A production deploy that forgets `SQL_HOST` silently targets a legacy AI-Studio instance in another region | Fail closed: throw if the env var is missing in production |

## 22. Schema Risks / Technical Debt Register (data layer)

Priority model is defined in [06 §6](./06-IMPLEMENTATION-PLAN.md).

| # | Risk | Priority | Evidence |
|---|---|---|---|
| D1 | Same entity in two stores with no atomic sync | **P0** | `rules:433-454` + `schema.ts:51-93` + `operations.ts:259-271` |
| D2 | Tenancy absent from six work-object collections | **P0** | `rules:333,339,345,389,396,417` |
| D3 | Admin/bootstrap and dev-login endpoints unauthenticated at registration, and the server holds admin-level store access | **P0** | `server.ts:2851,3234,1032-1033` |
| D4 | Coordinates typed `text`; geometry not indexable in the live store | P1 | `schema.ts:76-77` |
| D5 | No managed migrations; PostGIS DDL unapplied but written as if authoritative | P1 | `drizzle.config.ts`, no `drizzle/` dir |
| D6 | Free-text domains where enums exist elsewhere (`risk_rating`, `interest_level`) | P1 | `schema.ts:74,89` vs `postgres-planning-schema.sql:130` |
| D7 | Rate factors duplicated between band rows and hard-coded in the SQL function | P1 | `:294-299` (repo-disclosed debt) |
| D8 | `updated_at` default-only, so note edits are unaudited | P2 | `schema.ts:63` |
| D9 | Platform audit writable by super-admin | P2 | `rules:193-199` |
| D10 | `determine_zoning()` silently coerces unknown codes to `RES` | P2 | `:332` — a wrong zoning answer that looks like a valid one |
| D11 | `verified_locations` public-read + any-authenticated-write with no moderation state | P2 | `:367-372` |
| D12 | `properties.user_id` actually holds a tenant id | P2 | `:146` — naming landmine |

## 23. Proposed Schema Changes

Each proposal: problem → change → rationale → migration impact → API impact → compatibility
risk → priority.

**SC-01 — Single authoritative store per entity (P0)**
Problem: notes/observations/leads exist in both stores (D1). Change: declare Firestore
authoritative for tenant-facing records, keep Postgres for relational reporting only; drop the
dual write path. Rationale: removes an un-fixable sync problem and the non-atomic delete.
Migration impact: one-time backfill/verify script; no DDL. API impact: `/api/db/*` handlers become
Firestore-only, or the Postgres path is retained for analytics under a renamed route. Compatibility
risk: medium — any client still calling `/api/db/{entity}` must be updated in the same release.

**SC-02 — Tenant scope every work object (P0)**
Problem: six collections are owner-only (D2). Change: add `tenantId` to `tasks`, `watchlists`,
`match_logs`, `project_evidence`, `property_attachments`, `gis_reports`, extend the rules to the
`isDocTenantMember` pattern, backfill from `ownerUid`'s tenant. Rationale: tenant admins must be
able to retain work when a member leaves; POPIA/enterprise expectations. Migration: additive
field, then rules change **after** backfill (rules first would lock members out of their own
documents). API: list endpoints gain a tenant filter. Risk: medium — ordering matters; requires a
verified backfill. **Do not flip rules before data.**

**SC-03 — Postgres types, constraints, and indexes (P1)**
Problem: D4, D6, DB-IDX-001..003. Change: `lat`/`lng` → `numeric(9,6)`/`numeric(8,6)` with CHECK
range guards, `risk_rating`/`interest_level` → real enums, add the three composite indexes,
`updated_at` triggers. Migration: expand-then-convert (add new columns, backfill, switch reads,
drop old) so the API never sees a breaking type change. API: response DTOs keep string output if
needed. Risk: medium (numeric-vs-text conversion; invalid legacy values must be quarantined, not
silently coerced).

**SC-04 — Client-prefixed private key remediation (P0, security)**
Problem: `VITE_EARTH_ENGINE_PRIVATE_KEY` exists as a variable name. Change: move any service
credential to server env only and expose a server endpoint instead. Rationale: a `VITE_` value is
public by construction. Migration: none in data; config + code. API: new or rerouted endpoint.
Risk: low. Verify actual wiring before scoping — status is TBD pending confirmation.

**SC-05 — Provenance and moderation columns on shared/derived data (P1)**
Problem: `verified_locations` public write; `riskScore`/`valuation.factors` stored with no
origin. Change: add `provenance`, `sourceRef`, `evidenceTier` (0/1/2), `reviewedAt`, `status`
(`pending|approved|rejected`) to shared entities. Rationale: product rule D9 forbids asserting
numbers without verifiable evidence; the schema must be able to prove it. Migration: additive,
backfill existing rows as `unknown`/`legacy`. API: responses carry the new fields. Risk: low;
UI must render "unverified" distinctly (see [04 §18](./04-DESIGN-BRIEF.md)).

**SC-06 — Decide the tenancy model: single or many-to-many membership (P1)**
Problem: one `tenantId` claim per user; no membership collection. Change: either document
single-tenancy as a product constraint, or introduce `tenant_members/{tenantId_userId}` +
role-per-membership and stop trusting a single claim. Rationale: everything downstream (rules,
RLS, Algolia filters, admin UI) inherits this choice, so it must be explicit, not accidental.
Migration: large if membership changes; rules rewrite. API: claims minting changes. Risk: high —
this is an architectural decision, not a refactor. Keep as a decision record in
[02 §8](./02-TECHNICAL-REQUIREMENTS.md).

**SC-07 — Activate PostGIS deliberately, or retire the file (P2)**
Problem: an authoritative-looking 366-line schema that nothing loads (D5). Change: pick one —
(a) adopt it with a generated migration + a second least-privilege DB role that sets
`app.tenant_id` so RLS actually applies, renaming `properties.user_id`→`tenant_id` and adding
`UNIQUE(erf_number)`; or (b) delete it and state that geometry is client-computed. Rationale: a
dormant second source of truth attracts work and produces false confidence. Migration: (a) is
additive DDL; (b) is documentation-only. Risk: (a) medium — RLS silently no-ops under the current
owner-only pool unless the role split lands too.

**SC-08 — Audit-log entry schema (P2)**
Problem: anyone in a tenant can create audit entries with arbitrary content (§17). Change:
type-validate `action`, `actorUid`, `targetRef`, `before/after`, and restrict create to server
writes. Migration: none. API: audit writes move server-side. Risk: low.

## 24. Schema Traceability Matrix

| Entity | Product requirement | Flow | Technical requirement | API path | Implementation task |
|---|---|---|---|---|---|
| DB-ENT-001/002 users | PRD-FR-001, PRD-FR-002, PRD-FR-005 | FLOW-001, FLOW-002 | TRD-SEC-001, TRD-SEC-002 | `/api/auth/*`, `/api/admin/*` | IMP-002, IMP-003 |
| DB-ENT-005..010 tenants | PRD-FR-003, PRD-FR-026, PRD-FR-027 | FLOW-003, FLOW-012 | TRD-SEC-003 | `/api/admin/create-user`, `/invite` | IMP-004 |
| DB-ENT-003/004 preferences | PRD-FR-035, PRD-FR-036 | FLOW-004 | TRD-PERF-004 | Firestore direct | IMP-010 |
| DB-ENT-011 projects | PRD-FR-013 | FLOW-011 | TRD-ARCH-002 | Firestore direct | IMP-011 |
| DB-ENT-012/013 drawings/annotations | PRD-FR-014, PRD-FR-015 | FLOW-006 | TRD-ARCH-002 | Firestore direct | IMP-012 |
| DB-ENT-020 erfs | PRD-FR-008, PRD-FR-034 | FLOW-005, FLOW-019 | TRD-INT-001, TRD-PERF-002 | `/api/tiles/*`, `/api/process-geojson` | IMP-013, IMP-014 |
| DB-ENT-023/024 imported layers | PRD-FR-023, PRD-FR-024 | FLOW-016 | TRD-INT-007, TRD-SEC-004 | `/api/storage/azure/sas` | IMP-015 |
| DB-ENT-016 deals | PRD-FR-012 | FLOW-008 | TRD-ARCH-003 | `/api/db/*`, Firestore | IMP-016, SC-01 |
| DB-ENT-102/103/104 + 031/032/033 | PRD-FR-013, PRD-FR-019 | FLOW-011 | TRD-ARCH-003 | `/api/db/{entity}/:propertyId` | SC-01, SC-03 |
| DB-ENT-025 project_evidence, DB-ENT-204 evidence (P) | PRD-FR-028, PRD-BR-004 | FLOW-010 | TRD-INT-003 | `/api/planning/dossier/*` | SC-05, SC-07 |
| DB-ENT-027 ai_configurations | PRD-FR-022 | FLOW-012, FLOW-014 | TRD-INT-002 | `/api/gemini`, `/api/agent/run` | IMP-017 |
| DB-ENT-028 jobs | PRD-FR-025, PRD-FR-029 | FLOW-017 | TRD-REL-001 | `/api/recompute-tiles` | IMP-018 |
| DB-ENT-030 participatory_submissions | PRD-FR-030 | FLOW-018 | TRD-SEC-004 | `/api/planning/participatory/submissions` | IMP-019 |
| DB-ENT-034/035/008 audit | PRD-NFR-006 | FLOW-013, FLOW-015 | TRD-OBS-002 | server-side | SC-08 |

### Open questions (data layer)

1. Which store is authoritative for `property_notes` / `field_observations` / `property_leads`,
   and has any production data already diverged? Blocks SC-01.
2. Do `tasks`, `watchlists`, `project_evidence`, `gis_reports` need tenant scope *as a product
   requirement* or only as an admin-visibility fix? Blocks SC-02.
3. Are `/api/admin/bootstrap`, `/api/auth/seed-if-empty`, `/api/dev-login` gated by `NODE_ENV`?
4. Which Firestore composite indexes actually exist in the project console? (Repo has no
   `firestore.indexes.json`.)
5. Is any backup or point-in-time recovery enabled for Firestore or Postgres? (§20)
6. Does multi-tenant membership (one user in several tenants) have a product owner wanting it?
   Blocks SC-06.
7. Exact persisted field sets for `saved_projects`, `drawings`, `annotations`, `saved_views`,
   `bookmarks`, `tenants`, `roles` — to be completed from the writing modules; deliberately not
   guessed here.
8. Is `src/jobs/job-system.ts` executed by anything in production, given no scheduler/queue
   dependency exists?

## PBI-014 amendment — DB-ENT-016 (2026-10-13)

[QDR-025](../engineering/DECISION-RECORDS.md#qdr-025--pbi-014-scoped-documentation-authorization) authorizes this documentation amendment. It preserves the original schema census and adds a conditional target contract, not a deployed schema fact. See [FEAT-COLL-001](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md), [Proposed ADR-005](../decisions/ADR-005-deal-workflow-and-activity-atomicity.md) and its [plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md).

**Observed baseline (39a7878):** `src/types/domain.ts:447-485` carries ten-stage deals, owner, optional tenant, value, assignees, optional stage history and an evidence dossier. `src/hooks/useDeals.ts:153-224` writes directly and can report local success after persistence failure. `firestore.rules:337-342` has broad owner/admin writes and no deal-activity subcollection match. The inspected hook does not establish a PostgreSQL deal dependency; this observation does not remove the spine's IMP-012 prerequisite.

| Proposed record | Responsibility / boundary |
|---|---|
| `deals/{dealId}` | Required resolved tenant, server owner, safe workflowVersion; canonical stage and coded requirements in the existing dossier. Protected fields are never accepted from generic client patches. |
| `deals/{dealId}/activity/{commandId}` | Immutable, server-authored actor/tenant/time/version and field changes; no client create/update/delete. Stage/value/assignee changes require an event. |
| `deals/{dealId}/commandReceipts/{commandId}` | Actor-bound canonical request digest and accepted result; identical currently authorized replay returns this result, changed-content reuse fails. No cross-tenant replay disclosure. |
| Existing tenant/platform audit paths | Required privileged audit participates in the same transaction; a catch-and-return logger is insufficient. Preserve existing redaction and scope contracts. |

One transaction must couple deal state, preserved/appended stage history, activity, receipt and required privileged audit. Membership reads must use the accepted authoritative source with explicit race semantics. No external effects belong in retried callbacks. State/version/tenant ambiguity, legacy unknown checklist codes and capacity overflow must fail with review/recovery while preserving data; never fabricate history, infer attestations or silently truncate it.

**Open gates:** field permissions, required-item lifecycle, creation/archive semantics, membership authority, legacy version policy, storage/retention limits, commercial quota and IMP-012 disposition. Proposed limits and query/index shapes in the plan require acceptance and actual emulator/operational proof. This amendment neither changes firestore.rules/indexes nor runs a migration. Trace: PRD-FR-012 / FLOW-008 / TRD-ARCH-002 / TRD-SEC-003 / DB-CON-004 → DB-ENT-016 → IMP-016 / PBI-014.
