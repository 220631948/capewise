<!--
FILE: docs/specifications/evidence/entity-registry.md
PURPOSE: Working contract/registry captured during the 2026-10-07 specification audit.
LAST-VERIFIED: 2026-10-07 (imported verbatim from the /tmp/capewise-spec forensic scratch tree on 2026-10-07; secret values redacted at import, nothing else altered.)
CHANGE NOTES: Redacted at import: emails=1
-->

# Entity Registry — derived first-hand (firestore.rules + src/db/schema.ts), 2026-10-07

Two stores, and they are NOT mirrors of each other. This is the core schema finding.

## A. Firestore = the actual system of record (rules file is the inventory)
Top-level collections enforced by `firestore.rules` (463 lines). Guard column legend:
`own`=ownerUid/uid must equal caller, `tn`=tenantId must match caller claim,
`sa`=super_admin, `ta`=tenant_admin.

| # | Collection | Purpose (from rules + names) | Read | Create | Update | Delete |
|---|---|---|---|---|---|---|
| 1 | system | public reference data | anyone | never | never | never (:187) |
| 2 | __platform__/superadmin/auditLogs | platform audit | sa | sa | sa | sa (:193) |
| 3 | audit_logs | audit trail | sa | sa | sa | sa (:197) |
| 4 | users | auth mirror, role/tenantId | own or doc-tenant-member or sa | own+uid-match AND (sa OR !isSelfEscalatingCreate) | sa OR (own AND role/isSuperAdmin/tenantId pinned) | sa (:202) |
| 5 | user_profiles | profile mirror, same guards | idem | idem | idem | idem (:215) |
| 6 | userPreferences | map/theme/baseMap/defaultViews/opacities | own or sa | own or sa | own or sa | own or sa (:228) |
| 7 | layer_preferences | per-user layer state | own or sa | own or sa | own or sa | own or sa (:233) |
| 8 | tenants | tenant root | tn-member | sa | ta(tenantId) or sa | sa (:239) |
| 9 | tenants/{t}/roles | custom roles | tn-member | ta or sa | ta or sa | ta or sa (:245) |
| 10 | tenants/{t}/config | tenant config | tn-member | ta or sa | ta or sa | ta or sa (:250) |
| 11 | tenants/{t}/system_internal/{d} | internal | ta or sa | never | never | never (:255) |
| 12 | tenants/{t}/auditLogs | tenant audit | ta or sa | tn-member | never | never (:260) |
| 13 | tenants/{t}/system_internal/auditLogs | duplicate audit path | ta or sa | tn-member | never | never (:266) |
| 14 | tenants/{t}/system_internal/quotaUsage | quota | tn-member or sa | same | same | same (:272) |
| 15 | tenants/{t}/users/{u}/mapPresets/{p} | saved map presets | own AND tn-member | same | same | same (:276) |
| 16 | saved_projects | projects | doc-tenant-member | own+tn match | (member AND (owner OR ta)) | same (:282) |
| 17 | drawings | vector drawings | doc-tenant-member | own+tn match | owner OR ta | same (:290) |
| 18 | annotations | map annotations | doc-tenant-member | own+tn match | owner OR ta | same (:298) |
| 19 | saved_views | workspace views | doc-tenant-member | own+tn match | owner only | owner only (:306) |
| 20 | bookmarks | parcel bookmarks | doc-tenant-member | own+tn match | owner only | owner only (:314) |
| 21 | deals | comparable/deal records | owner or member or sa | (own+tn) or sa | (owner or ta) AND tn match | owner or sa (:325) |
| 22 | tasks | **owner-only, NO tenant scope** | owner | owner | owner | owner (:333) |
| 23 | watchlists | **owner-only, NO tenant scope** | owner | owner | owner | owner (:339) |
| 24 | match_logs | engine match history | owner | owner | owner | never (:345) |
| 25 | erfs | parcel/cadastral master | any authenticated | sa or ta | sa or ta | sa (:353) |
| 26 | source_catalog | dataset catalogue | any authenticated | sa or ta | sa or ta | sa (:360) |
| 27 | verified_locations | verification records | **PUBLIC (allow read: if true)** | auth AND verifiedBy==uid | verifiedBy pinned | sa (:367) |
| 28 | imported_geojson (+ /features) | tenant-imported layers | doc-tenant-member | tn match | member AND (ownerId or ta); features: ta only | same (:375) |
| 29 | project_evidence | evidence records | owner or sa | owner | owner or sa | owner or sa (:389) |
| 30 | property_attachments | attachments metadata | owner or sa | owner | owner or sa | owner or sa (:396) |
| 31 | ai_configurations | AI model config | any authenticated | sa or ta | sa or ta | sa or ta (:403) |
| 32 | jobs | background job records | doc-tenant-member | own+tn | owner or ta | sa (:409) |
| 33 | gis_reports | report artifacts | owner or sa | owner | owner or sa | sa (:417) |
| 34 | participatory_submissions | public-participation input | doc-tenant-member | tn match | ta or sa | ta or sa (:425) |
| 35 | property_notes | notes — ALSO IN POSTGRES | member or owner | tn match OR owner | (member or owner) AND (owner or ta) | owner or sa (:433) |
| 36 | field_observations | obs — ALSO IN POSTGRES | member or owner | tn match OR owner | same | owner or sa (:441) |
| 37 | property_leads | leads — ALSO IN POSTGRES | member or owner | tn match OR owner | same | owner or sa (:449) |
| 38 | diagnostics | client diagnostics | sa | any authenticated | never | never (:457) |

Rules facts worth quoting in the docs:
- `isSuperAdmin()` reads ONLY `request.auth.token.get('superadmin')` or `role=='super_admin'`
  (:82-91). Header records that an `email == '[REDACTED address — see src/lib/adminEmails.ts]'` grant across **46 rule
  sites** was removed 2026-09-27 because the `email` claim is forgeable. No rule reads
  `request.auth.token.email` — keep it that way (:67).
- Anti-escalation on create uses an allowlist (`isSelfEscalatingCreate()` :176) because there
  is no prior resource; update pins role/isSuperAdmin/tenantId (:207).
- Privileged role aliases are a **denylist in two places**: `isPrivilegedRoleValue()` (:162)
  and the literal array in `isSelfEscalatingCreate()` (:181) — `super_admin`, `superadmin`,
  `tenant_admin`, `owner`. Adding an alias requires both edits.
- Tenancy is inconsistent across collections: tasks/watchlists/match_logs/project_evidence/
  property_attachments/gis_reports are owner-scoped with no tenant check, while
  drawings/annotations/deals/saved_projects are tenant-scoped. Notable for PRD + risk register.
- `verified_locations` and `system` are world-readable; `diagnostics` is writable by any
  authenticated user.

## B. PostgreSQL via Drizzle = a thin side store (src/db/schema.ts, 125 lines, 4 tables)
| Table | Columns (type) | Notes |
|---|---|---|
| `users` | id serial PK, uid text NOT NULL UNIQUE, email text NOT NULL, created_at ts defaultNow | No role, no tenantId, no updated_at. Bridges Firebase UID → integer FK. |
| `property_notes` | id serial PK, user_id int FK→users.id ON DELETE CASCADE NOT NULL, property_id text NOT NULL, title text NOT NULL, content text NOT NULL, color text default 'white', is_archived bool default false NOT NULL, is_pinned bool default false NOT NULL, created_at, updated_at (both defaultNow) | Soft delete = is_archived. `updated_at` has defaultNow but no @updatedAt/on UPDATE trigger → will not track updates. |
| `field_observations` | id PK, user_id FK NOT NULL, property_id NOT NULL, observation_text NOT NULL, risk_rating text NOT NULL, **lat text, lng text**, created_at | lat/lng as TEXT loses range/validity checking and blocks spatial indexing. No updated_at, no archive flag. |
| `property_leads` | id PK, user_id FK NOT NULL, property_id NOT NULL, client_name NOT NULL, client_contact NOT NULL, interest_level text NOT NULL, notes, budget_zar integer, created_at | client_name/client_contact = PII/POPIA. No updated_at, no archive. |

Declared in schema.ts: PKs, one UNIQUE (users.uid), four FKs all `onDelete: 'cascade'`,
NOT NULLs, defaults. **Absent**: indexes (only the implicit PK/unique ones), CHECK
constraints (risk_rating/interest_level/color are free text with enum values only in
comments), `tenantId` anywhere, and any migration directory (no drizzle generated
migrations found under src/db; drizzle-kit ^0.31.11 is a devDependency and
`drizzle.config.ts` exists — whether migrations are actually generated/pushed is TBD).
Relations objects exist (usersRelations :96, three one-side relations :103-124) but
Drizzle relations are not enforced by the DB.

## C. The duplication risk to document explicitly
`property_notes`, `field_observations`, `property_leads` exist in **both** Firestore (tenant-
scoped, ownerUid) and Postgres (user_id FK, no tenant). Same names, different ownership
models, different key types (string doc id vs serial int). `/api/db/sync-user` (:5634,
requireAuth) plus `/api/db/{property-notes,field-observations,property-leads}/:propertyId`
(GET :5654/:5731/:5778, POST :5673/:5750/:5797 — all requireAuth, DELETE
`/api/db/property-notes/:noteId` :6562-area is in the unguarded list) suggest Postgres is
the path for these three while rules also protect Firestore copies. Which store is
authoritative per entity is **TBD — pack 03 must resolve**, and until then the docs must
present it as an open question, not a design.

## D. DB-ENT id plan (owner: doc 05)
Reserve DB-ENT-001..0xx for Firestore collections above (38 including subcollections),
DB-ENT-1xx band for the 4 Postgres tables, and a clearly separated proposed-target section
for any additions (e.g. tenant-scoping tasks/watchlists, numeric lat/lng, valuation bands).
Keep names exactly as the rules/schema spell them (`saved_projects`, not `projects`).
