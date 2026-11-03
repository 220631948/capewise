<!--
FILE: docs/qa/BACKEND_API_AUDIT.md
PURPOSE: Source and test evidence for Express APIs, Firestore/SQL data paths, and backend ownership boundaries.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Initial read-only backend/API/data-integrity audit; no database or deployed API was queried.
-->

# Backend, API, and Data Integrity Audit

**Date:** 2026-11-02
**Scope:** `server.ts`, `src/server/`, `src/backend/`, `src/db/`, `functions/src/`, scoped instructions, and existing auth/search/survey tests.
**Mode:** Read-only source review. No `.env` files or environment values inspected; no remote database, deployed API, Firestore, or Storage requests made. The Azure PostgreSQL MCP read/list call timed out before returning, so connected read-only database context was not established.

## Executive status

The codebase has a single Express 5 application (`server.ts`), Firebase Admin/Firestore server access, an optional Drizzle/PostgreSQL pool, a separate Firebase Functions package, and Azure Blob SAS routes. This is source-derived architecture, not a verified live service map.

**Verified from source:** server identity is resolved from verified Firebase ID tokens; tenant-scoped search has a verified identity and tenant-match gate; several API families stamp the user UID from the verified token; the QField router checks requested tenant against the verified identity; and tenant property search is copied to Algolia by a Firestore trigger.

**Not verified:** production SQL connectivity/schema/RLS, deployed Functions invoker policy, deployed API responses, cross-tenant database behavior, Firestore/Storage emulator behavior, and reconciliation between Firestore and SQL. No schema or data query was attempted.

## Data ownership map

| Entity / surface | Observed owner or scope in code | Current storage / handoff | Evidence and limits |
| --- | --- | --- | --- |
| Firebase identity | Firebase Auth UID; role and tenant from custom claims, profile fallback on server | Auth custom claims; Firestore `users` / `user_profiles` mirrors | `server.ts:480-582`; identity values are code-path facts, but claims and profile state were not read live. |
| User property notes | Owner UID for normal reads; super-admin bypass. No tenant ID is written by the API path. | Firestore `property_notes` first, then optional SQL `property_notes` | `server.ts:6317-6367`; `src/db/operations.ts:104-168,170-251`; SQL model is user-linked (`src/db/schema.ts:45-67`). Product decision remains: private per-user notes or tenant-shared notes. |
| Field observations | Owner UID for API reads; super-admin bypass. No tenant ID is written by this API path. | Firestore `field_observations` first, then optional SQL `field_observations` | `server.ts:6399-6443`; `src/db/operations.ts:281-410`; `src/db/schema.ts:69-81`. Decide whether these are personal notes or shared tenant evidence. |
| Property leads / contact details | Owner UID for reads; super-admin bypass. No tenant ID is written by this API path. | Firestore `property_leads` first, then optional SQL `property_leads` | `server.ts:6445-6491`; `src/db/operations.ts:412-545`; fields include client name/contact and budget (`src/db/schema.ts:83-96`). Product/privacy owner must decide tenant sharing, retention, and export access. |
| QField survey batches, inspections, photos | `tenantId` + surveyor UID; tenant admin/super-admin QA review | PostgreSQL when `SQL_HOST` is set and writes succeed; otherwise process-local Maps; photos also write to local `uploads/survey/{tenantId}` | `src/server/routes/surveyRoutes.ts:70-105,118-128,257-319,350-405`; `src/db/surveyOperations.ts:86-119,124-167,206-233`. This module does not use Firestore as its fallback despite broad dual-storage comments. When SQL is configured, the Maps are consulted only if the SQL read itself throws, not when a failed write is followed by a successful empty SQL read. Deployment durability is unknown. |
| Property search index | Tenant is carried on each record and must match verified requester tenant | Firestore `tenants/{tenantId}/properties/{propertyId}` → Algolia full-text and autocomplete indices | `src/backend/indexingTrigger.ts:88-90,123-176`; search checks tenant identity and adds the tenant filter (`src/backend/searchApi.ts:63-117`). Algolia is a derived index, not the authoritative record. |
| GIS agent reports | Express route stamps verified UID + tenant; report lifecycle is Firestore-backed | `POST /api/gisAgent` → `gis_reports`; client polls by report ID | `server.ts:5364-5391`; client use is `/api/gisAgent` (`src/pages/app/MapPage.tsx:3953-3966`, `src/components/ai/GisAgentPanel.tsx:108`). A separately exported Functions HTTPS implementation accepts caller-supplied `userId`; see finding 2. |
| Planning/PostGIS schema | Script proposes user/tenant columns and RLS policies | `src/db/postgres-planning-schema.sql`; not represented in current Drizzle TS schema | Script declares tables/RLS (`:135-246`); configured Drizzle schema is only `src/db/schema.ts` (`src/db/drizzle.config.ts:58-67`). No runtime use of this SQL file or `app.tenant_id` session setting was found by source search. Applied schema and RLS state are unknown. |
| Azure Blob objects | UID path ownership; short-lived read/write SAS | Azure Blob; Firebase Storage rules are not the production upload path per root AGENTS.md §12 | SAS and delete routes use `requireAuth()` and `assertUserBlobPath(uid, rawPath)` (`server.ts:6212-6259,6265-6289`). No live SAS or Blob request was made. |

## Prioritized source findings

### P1 — Algolia object IDs are not tenant-qualified

`indexPropertyTrigger` watches tenant-qualified Firestore paths (`src/backend/indexingTrigger.ts:88-94`) but writes both Algolia records with `objectID: propertyId` (`:142-165`) and deletes them by the same bare `propertyId` (`:100-111`). Separate tenants can store the same document ID under different tenant subcollections. If they do, one tenant's update overwrites the other's indexed object and one tenant's delete removes the shared object. Search filters include `tenantId`, but that cannot recover the overwritten record. Whether duplicate IDs exist in production is unknown; use a tenant-qualified index key or establish and enforce a global property ID uniqueness contract before treating the index as tenant-safe.

### P1 — GIS Agent HTTPS Function has no code-level caller authentication

`functions/src/gisAgent.ts` exports an `https.onRequest` handler (`:95-107`) that only checks method/body shape, then writes `gis_reports` and starts a billable Gemini request (`:111-145`). It accepts a caller-supplied `userId` (`:120-137`) and does not verify Firebase ID tokens or apply a rate limit. The function is re-exported by `functions/src/index.ts:80-83`. The client paths found use authenticated Express `POST /api/gisAgent` (`server.ts:5364-5389`), not this function; however the separately deployed HTTP function may still be callable directly. Deployment invoker/IAM policy was not checked, so public exploitability is **UNKNOWN**. Confirm the deployed invoker policy or remove/secure the duplicate endpoint; do not infer its safety from the Express route's `requireAuth()`.

### P1 — QField fallback acknowledges non-durable in-memory persistence

`surveyOperations.ts` writes batches, inspections, and photos to SQL when `SQL_HOST` is truthy, but after SQL errors or when SQL is inactive stores them in process-local `Map`s (`:86-119,124-167,172-201`). Reads consult those maps when SQL is inactive or a SQL read throws (`:206-233`); an empty successful SQL read does not consult the Maps. The route then returns success after these functions resolve (`src/server/routes/surveyRoutes.ts:299-328`). A process restart loses the fallback records; uploaded photos are written under local `uploads/survey/{tenantId}` (`:257-295`) rather than a durable object store. This conflicts with any expectation that a successful survey import is durable. Whether production always has working SQL and persistent disk is unknown. Report fallback status as non-durable or persist through a durable store before acknowledging import success.

### P1 — Production PostgreSQL host selection can ignore ordinary `SQL_HOST`

`createPool()` reads `SQL_HOST` (`src/db/index.ts:48-52`) but, unless it begins with `/cloudsql`, any `NODE_ENV === 'production'` selects `/cloudsql/${CLOUD_SQL_CONNECTION_NAME}` instead of the supplied hostname (`:64-72`). The default connection name points to a GCP Cloud SQL instance (`:64-65`). This is a source-level deployment risk for the documented Azure App Service Express host; it only works there if the matching Cloud SQL socket mount exists. No environment values or runtime connection were inspected, so actual production reachability is **UNKNOWN**. Confirm the intended database host/proxy contract and a read-only health probe before relying on SQL-backed behavior.

### P1 — Firestore/SQL dual writes can report success while stores diverge

The CRUD write paths catch Firestore errors and continue to optional SQL writes, then return a result even if both stores failed (`src/db/operations.ts:185-250,353-410,487-545`). API handlers return `{ success: true }` after these helpers resolve (`server.ts:6335-6367,6417-6443,6464-6491`). Reads choose SQL whenever it succeeds and consult Firestore only on SQL exception (`src/db/operations.ts:104-168,281-336,412-469`), so an SQL read that succeeds but misses a Firestore-only row does not reconcile or merge it. SQL write failure after a Firestore success may therefore produce a successful response followed by an apparently missing item when SQL remains active; failure of both writes may also return success with an empty ID. Establish which store is authoritative and return partial/unavailable status or reconcile before claiming durable success.

### P2 — Property note deletion is not scoped at the SQL delete

The API confirms the Firestore document exists and belongs to the caller (or caller is super-admin) before calling delete (`server.ts:6371-6391`). The helper then deletes SQL by `parseInt(noteId)` alone, without an SQL user/owner predicate (`src/db/operations.ts:253-278`). Firestore auto IDs and SQL serial IDs are separate namespaces, while saves return both (`:240-243`). The `parseInt` mapping can target an unrelated SQL row when the supplied Firestore ID begins with digits; the exact likelihood/data effect is not tested. Bind SQL deletion to the verified UID and an explicit SQL ID mapping, and report delete failure rather than unconditionally returning success.

### P2 — SQL and Firestore reads are unbounded and filter ownership after fetching

`getPropertyNotes`, `getFieldObservations`, and `getPropertyLeads` query by `propertyId` without a `LIMIT` and apply UID ownership filtering in process memory after retrieving all matching SQL rows (`src/db/operations.ts:104-127,281-302,412-434`). Their Firestore fallbacks also fetch the full property match set before filtering (`:133-163,308-331,440-464`). The lead query includes client contact data. This is bounded neither by pagination nor by ownership at the data query boundary; volume and current dataset sizes were not inspected. Add bounded pagination and push owner filtering into SQL/Firestore predicates where compatible.

### P2 — SQL schema and RLS ownership are not linked to the runtime model by inspected code

The optional `src/db/postgres-planning-schema.sql` declares PostGIS tables and RLS policies based on `current_setting('app.tenant_id', true)` (`:135-246`), but `src/db/drizzle.config.ts` points Drizzle Kit only at `src/db/schema.ts` (`:58-67`), and repository search found no source caller for the SQL script or setter for `app.tenant_id`. The normal runtime pool uses one Drizzle instance (`src/db/index.ts:86-93`); no per-request transaction/session tenant binding was found. Also, no generated `drizzle/` migration files were present in the inspected tree. It is unknown whether a separate deployment process applied the SQL or sets that session variable. Treat RLS as **proposed/unverified**, not as proven defense in depth, until database read-only inspection is possible.

## Existing test evidence

- Same-day `npm run test:authz` is recorded as **PASS — 68 tests** in `docs/qa/route-navigation-accessibility-20261102.md:26`. Its source suites include `scripts/auth-guard.test.ts`, `scripts/route-auth-parity.test.ts`, `scripts/search-authorization.test.ts`, `scripts/security-guardrails.test.ts`, `scripts/firestore_rules.static.test.ts`, and tenant-guard tests. This establishes unit/static contracts, not deployed API, DB, or emulator behavior.
- **PASS (run for this document):** `npm run docs:links` — 2,516 relative links checked; 0 gating failures, 7 vendored upstream links reported as non-gating (2026-11-02). The first sandboxed run failed because its `git` subprocess returned `EPERM`; the authorized retry completed successfully.
- `scripts/field/test_survey_pipeline.test.ts` tests survey package extraction, not the SQL/in-memory persistence contract. No `src/db/operations` or `src/db/surveyOperations` behavioral test was found in the test-file inventory.
- `scripts/firestore_rules.static.test.ts` is explicitly static source parsing; no Firestore rules emulator test was run in this audit.
- **NOT RUN:** deployed API probes, PostgreSQL/Cloud SQL health checks, `EXPLAIN`, `Find_SRID`, PostGIS version/validity checks, RLS policy checks, Firestore or Storage emulator tests, Functions invoker inspection, Algolia index collision probes, or data reconciliation. No remote database operation was attempted because read-only connectivity was not established.

## Data ownership decisions to hand off

1. **Notes and observations:** Are these private to their author or shared across the tenant? The current `/api/db/*` contracts scope reads by UID, while adjacent Firestore rules describe tenant-shared collections; choose the canonical owner field and align both stores.
2. **Property leads:** Should CRM contacts be visible to the owning user, tenant administrators, or assigned team members? The current records contain contact PII but no tenant/assignment field in the SQL model; decide access, retention, export, and deletion semantics before adding broader tenant visibility.
3. **QField persistence:** Which durable system owns import batches, inspections, QA decisions, and photo bytes when PostgreSQL is unreachable? Current fallback is process memory/local disk; select durable store and success semantics.
4. **PostgreSQL boundary:** Is SQL the active production store, a mirror, or an optional feature? Confirm Cloud SQL versus Azure-hosted connectivity, RLS/session setup, migration authority, and the authoritative schema before any migration or cutover plan.
5. **Search identity:** Is `propertyId` guaranteed globally unique, or only within a tenant? The current Algolia key encodes only the latter's document ID; record a uniqueness contract or tenant-qualify index object IDs.
6. **GIS Agent endpoint:** Is the exported Firebase Function still required alongside `/api/gisAgent`? If retained, define invoker, identity binding, tenant ownership, quota/rate limits, result access, retention, and which endpoint is canonical.

## Completion status

**PARTIAL — source and existing test inventory completed.** This audit does not assert live database, API, Firebase Rules, Storage, or Functions security behavior. The blocked Azure PostgreSQL tool call and all runtime gaps above remain open; source review is not a substitute for connected read-only database or mounted HTTP/emulator evidence.
