<!--
FILE: docs/specifications/evidence/CONTRACT.md
PURPOSE: Working contract/registry captured during the 2026-10-07 specification audit.
LAST-VERIFIED: 2026-10-07 (imported verbatim from the /tmp/capewise-spec forensic scratch tree on 2026-10-07; secret values redacted at import, nothing else altered.)
CHANGE NOTES: No secret patterns found; unchanged.
-->

# CapeWise Specification Suite — Coordination Contract (draft v0.1)

Owner: main agent (coordinator). This file is NOT a deliverable. It exists so the six
documents in `docs/specification/` form one coordinated set instead of six essays.
Evidence packs under `/tmp/capewise-spec/evidence/` populate the items; anything not
backed by a pack or by `verified-core.md` stays TBD.

## 1. Fixed terminology (canonical spellings for all six docs)

| Term | Canonical form | Meaning / boundary |
|---|---|---|
| Role names | `super_admin`, `tenant_admin`, `standard_user` | Firestore custom claim / profile role values. Never pluralized, never "admin" alone. |
| Tenant | "tenant" = one organization; id field `tenantId` | Not "workspace" (see below). |
| Workspace | product-defined workspace grouping under a tenant | Only if `src/` proves a distinct entity; otherwise merged into Project. Decided by evidence 03/04. |
| Parcel | a municipal land unit (CoCT "erf"); route param `parcelId` | Interchange geometry is EPSG:4326 `[lng,lat]` always. |
| Area / suburb | route `areas/:areaId` | Aggregation of parcels + statistics, not a stored geometry owner unless proven. |
| Valuation | statutory CoCT valuation + rates | Canonical entry point `coctFY2025()`; FY2024/25/26 band sets. |
| Guest | unauthenticated user able to reach `/app/map` only | Decision D-01 "public-first map". |
| Browse mode | `browseMode` = `'admin'` vs analyst view | Changes index redirect, not permissions themselves. |
| Impersonation | super_admin acting as another user | Must be logged (`admin-impersonation-logs`). |
| Evidence tier | `0` computed locally / `1` open data / `2` ana-intelligence | Agent answers must carry a tier or `[general knowledge]`. |
| Status tags | CURRENT / PLANNED / PROPOSED / INFERRED / TBD | Exactly these five, uppercase. |

## 2. ID allocation (stable, non-overlapping; each family owned by exactly one doc)

| Family | Owner doc | Range reserved | Definition site |
|---|---|---|---|
| `PRD-GOAL-nnn` | 01 | 001–012 | §6 |
| `PRD-FR-nnn` | 01 | 001–0nnn (contiguous, no gaps) | §12 |
| `PRD-US-nnn` | 01 | 001–nnn | §13 |
| `PRD-NFR-nnn` | 01 | 001–nnn | §14 |
| `PRD-BR-nnn` (business rules) | 01 | 001–nnn | §15 |
| `FLOW-nnn` | 03 | 001–nnn | §9 |
| `UX-nnn` | 04 | 001–nnn | §4 (principles) and §12/§13/§24 (requirements) |
| `TRD-ARCH-nnn` | 02 | 001–nnn | §5–§9 |
| `TRD-SEC-nnn` | 02 | §14/§18 | |
| `TRD-PERF-nnn` | 02 | §19 | |
| `TRD-INT-nnn` (integrations) | 02 | §17 | |
| `TRD-TEST-nnn` | 02 | §24 | |
| `TRD-OBS-nnn` (observability) | 02 | §22 | |
| `TRD-DEP-nnn` (deploy/config) | 02 | §26–§28 | |
| `DB-ENT-nnn` | 05 | 001–nnn | §5 |
| `DB-CON-nnn` (constraints) | 05 | §8 | |
| `DB-IDX-nnn` (indexes) | 05 | §10 | |
| `DB-TXN-nnn` (transactions) | 05 | §12 | |
| `IMP-nnn` | 06 | 001–nnn | §9 |

Rules:
- An ID is **defined exactly once**, in its owner doc, in a heading, bold label, or first
  table cell. Every other use is a reference. (My validator enforces this.)
- Cross-doc references are written as `01-PRODUCT-REQUIREMENTS.md §12 PRD-FR-014` style so a
  reader can navigate without a shared wiki.
- Traceability chains are recorded only where a real dependency exists. Format:
  `PRD-FR-nnn -> FLOW-nnn -> TRD-*-nnn -> DB-ENT-nnn -> IMP-nnn`.

## 3. Spine and links

```
docs/specification/
├── 01-PRODUCT-REQUIREMENTS.md   (why/what; owns PRD-*)
├── 02-TECHNICAL-REQUIREMENTS.md (how; owns TRD-*)
├── 03-APP-FLOW.md               (movement; owns FLOW-*)
├── 04-DESIGN-BRIEF.md           (experience; owns UX-*)
├── 05-BACKEND-SCHEMA.md         (data; owns DB-*)
└── 06-IMPLEMENTATION-PLAN.md    (sequence; owns IMP-*)
```
Each doc opens with an HTML-comment `FILE:` header (per AGENTS.md §8 markdown exemption:
FILE / PURPOSE / LAST-VERIFIED / CHANGE NOTES) plus a Document Control table
(status, version, audience, last updated, related docs).

## 4. Requirement families already anchored in evidence (to be confirmed/expanded by packs)

- **Identity & access**: sign-up, sign-in, onboarding (`/auth/onboard`), tenant registration
  (`/register-tenant`), role assignment, impersonation, team invites.
  (Routes verified in `src/App.tsx:204-300`; guard internals from pack 01.)
- **Tenancy**: three roles, `tenantId` scoping, `users/{uid}` profile, `userPreferences/{uid}`.
- **Map & spatial**: `/app/map` public-first; layer registry (`src/registry/mapLayerRegistry.ts`),
  4326 interchange, 3857 render, turf computation, zoning massing, offline cadastre.
- **Analysis**: analytics page, area index/detail, compare, deals/comparables, planning,
  rezoning wizard, heritage, library.
- **Work objects**: projects, project detail, tasks, drawings, annotations, bookmarks,
  watchlists, saved maps, workspaces, parcel detail.
- **Admin**: super-admin dashboard, tenants, users, roles, impersonation logs;
  tenant dashboards, team, roles, permissions, settings, data-status.
- **AI & agent**: `/api/agent/run`, `/api/agent/stream` (SSE), `/api/gemini`,
  `/api/spatial-analyze`, agent-core tools, MCP endpoints `/api/mcp/messages` (+`/message`),
  evidence tiers, PII scrubbing.
- **Platform**: Azure Blob SAS uploads, Algolia search, CoCT ArcGIS/OSM sources, BigQuery/
  Earth Engine, GA4 consent-gated analytics, `/api/health`, smoke test, CI gates.
- **Gaps anchored from my own verification** (no pack needed): no unit/component test runner,
  no queue/scheduler, no server cache, no security headers on the Express host, 23/99 endpoints
  inline-guarded, dev-login endpoints shipped.

## 5. Open coordination questions (resolve during synthesis)

1. Does `workspaces` duplicate `projects` (two routes, one entity?) — pack 03/04 decides.
2. Is Postgres a read replica, a planning store, or a second source of truth? (pack 03)
3. Which Firestore collections are guarded by rules vs only by server code? (pack 01/03)
4. Is `verification` (Diagnostics Lab) a user feature or an internal QA tool? (pack 04)
5. Are `jobs/` + `workers/` executed anywhere in production, or dead scaffolding? (pack 08)
6. Does any global middleware cover the 76 endpoints lacking inline `requireAuth`? (pack 02)

## 6. LOCKED ID REGISTRY (docs 01 + 05 published; 02/03/04/06 must use exactly these)

FLOW (owner 03): 001 entry+unauth/guest map · 002 sign-up+onboarding · 003 tenant creation ·
004 preference+workspace restore · 005 parcel identification/search · 006 draw-buffer-measure ·
007 valuation+rates+zoning decision unit · 008 comparables+deals pipeline · 009 area/market
analytics · 010 export dossier+seal · 011 projects+tasks+notes work objects · 012 tenant admin
(members/roles/settings/consent) · 013 impersonation+support · 014 agent ask+stream (+MCP) ·
015 platform admin (tenants/users/roles/audit) · 016 import layer + upload · 017 health,
offline, degraded and recovery · 018 planning workflows (rezoning, heritage, library) ·
019 3D/massing + offline cadastral cache · 020 keyboard/a11y traversal across the shell.

TRD (owner 02): ARCH-001..005 (001 SPA+single Express process, 002 client/server state,
003 statutory+spatial computation delegation, 004 dual-store data responsibility, 005 plugin-ish
registry/layer capability) · SEC-001 auth required for state change, 002 claims-vs-profile order,
003 role/tenant management path, 004 upload/SAS confinement, 005 agent+MCP boundary,
006 impersonation audit, 007 provenance/label enforcement, 008 consent/analytics gate,
009 transport+header hardening · INT-001 cadastral/erf sources, 002 Gemini+AI Logic,
003 evidence/provenance store, 004 analytics/BigQuery, 005 document generation (pdf-lib),
006 Firebase Auth lifecycle, 007 Azure Blob + storage provider selection · PERF-001 tile/render,
002 search latency, 003 spatial compute placement, 004 persistence debounce floors,
005 3D/bundle budgets · OBS-001 health, 002 tracing/logs, 003 metrics/alerting ·
REL-001 upstream timeout/fallback, 002 jobs without queue, 003 degraded UI modes ·
TEST-001..004 (static, quality regression, browser/E2E, isolation+security) ·
DEP-001 build/bundle, 002 hosting+deploy order, 003 env/config hygiene ·
A11Y-001 semantics, 002 focus+keyboard, 003 contrast/motion/touch targets.

UX (owner 04): 001..0NN covering principles, states, components and per-screen specs.
IMP (owner 06): 001..0NN.
