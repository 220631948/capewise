<!--
FILE: docs/specifications/01-PRODUCT-REQUIREMENTS.md
PURPOSE: The product layer of the CapeWise specification spine — what the platform is for,
  who it serves, what it must accomplish, and how each requirement is judged done.
LAST-VERIFIED: 2026-10-07 against src/App.tsx, firestore.rules, src/types/capewise.ts,
  docs/product/feature-registry.md, docs/product/workflow-inventory.md,
  docs/decisions/research-decisions.md, docs/ai/spatial-compliance-matrix.md, package.json.
CHANGE NOTES:
  - First version. Owns PRD-GOAL / PRD-FR / PRD-US / PRD-NFR / PRD-BR identifiers.
  - Reuses existing CW-* feature and WF-* workflow registry IDs instead of minting parallel ones.
-->

# Capewise Product Requirements Document

## Document Control

| Field | Value |
|---|---|
| Status | Draft for owner review. Every requirement carries an implementation status; nothing here is claimed as complete without evidence. |
| Version | 0.1 |
| Audience | Product owner, engineers (frontend, backend, data), designers, QA, coding agents, and any new contributor learning the domain |
| Last updated | 2026-10-07 (Africa/Johannesburg) |
| Related documents | [02 Technical Requirements](./02-TECHNICAL-REQUIREMENTS.md) · [03 Application Flow](./03-APP-FLOW.md) · [04 Design Brief](./04-DESIGN-BRIEF.md) · [05 Backend Schema](./05-BACKEND-SCHEMA.md) · [06 Implementation Plan](./06-IMPLEMENTATION-PLAN.md) |
| Existing registries this doc links to | `docs/product/feature-registry.md` (57 `CW-*` capabilities), `docs/product/workflow-inventory.md` (15 `WF-*` workflows), `docs/decisions/research-decisions.md` (`D1`–`D23`), `docs/ai/spatial-compliance-matrix.md` (`SP-01`–`SP-06`) |

**Reading rule.** Tags mean: **CURRENT** = exists in the repository; **PLANNED** = documented or
scaffolded but not implemented; **PROPOSED** = a recommendation by this document;
**INFERRED** = suggested by evidence, not proven; **TBD** = unknown. A requirement being
written down here does not mean it is built.

## 1. Executive Summary

CapeWise is a workspace for property and urban-planning decisions in the Cape Town context. A
user searches for an erf (a registered land parcel), sees it on a map with its boundary, and gets
the things that actually drive a decision about that land: the statutory municipal valuation and
the rates it generates, what may be built there under the DMS 2015 zoning scheme, what comparable
properties sold for, and how the site behaves spatially (buffers, slopes, flood and fire
overlay zones, solar access). Today that evidence is scattered across a municipal GIS viewer, a
valuation roll, a deeds office, spreadsheets, and professional judgement.

The product's stated one-line promise, which is the most precise formulation in the repository
(`PROJECT_CONTEXT.md:24-26`): **one erf → valuation roll + zoning + comparables + spatial
buffers, in a single decision unit.** Its operating loop is *search erf → parcel on map →
valuation and zoning → spatial/rates analysis* (`docs/product/workflow-inventory.md`).

It is a multi-tenant web application: a React 19 SPA, an Express 5 API, Firestore as the
document store, Azure for hosting and object storage, plus an agent layer that answers
geographic questions with cited evidence. It is not a finished product — see §2 for the honest
maturity picture.

## 2. Product Context

### 2.1 Why it exists

Verified intent (consistent across `README.md:65`, `docs/product/overview.md`, `HANDOVER.md:9`,
`PROJECT_CONTEXT.md:20-27`, `capability-map.md:17`): decision-makers in the Cape Town property
and planning domain must assemble statutory, spatial, and market evidence by hand from separate
authorities, which is slow, error-prone, and unrepeatable. CapeWise makes that assembly the
product.

The positioning documents go further and name the category **"Evidence-Led Urban Property
Intelligence"** (`strategic-positioning-and-investations.md:33`, as cited by the docs-history
survey). The distinguishing mechanism is not chartreuse styling but a discipline: every number
carries provenance or is labelled general knowledge (decision **D9**, `research-decisions.md`).
That discipline is why requirements like PRD-BR-004 and PRD-FR-028 are product requirements rather
than implementation details.

No business history (funding, customers, revenue, launch dates) is asserted: the repository does
not contain it.

### 2.2 Current maturity — what is actually true in code

| Layer | Reality as of 2026-10-07 |
|---|---|
| Breadth | 62 `<Route>` elements in `src/App.tsx`; ~40 `/app/*` screens; 57 registry capabilities (30 recorded COMPLETE, 27 PARTIAL as of `2026-09-22` — that summary's own arithmetic is off by 4, see §24 OQ-P04) |
| Server | Single `server.ts` (8,060 lines — FACT 2026-10-08 `wc -l server.ts`) exposing **99** endpoints (FACT 2026-10-08: **99 unique `/api/*` path strings** registered via `app.<verb>()`, arising from **105 path patterns**; both bases are reconciled in [02 §12.1](./02-TECHNICAL-REQUIREMENTS.md) — quoting "99" alone previously hid a verb breakdown that summed to 102); 15 agent tools (FACT 2026-10-08: `createDefaultRegistry()` constructed at runtime via `node_modules/.bin/tsx`, `src/agent-core/tools/registry.ts:88-105` — never line-count it, `createCctFeatureTools()` is spread in); MCP server mounted (6 tools on that surface); Azure App Service is the live API host |
| Depth of assurance | **One** automated regression harness (`npm run test:quality` → `tsx src/services/planning/capewise-quality.regression.test.ts`, 1,020 lines); **no `npm test` script exists** and **no unit or component test runner exists** (no `vitest`, no `jest`, no `@testing-library/react` in `package.json` — FACT 2026-10-08). The **40 checks** figure is re-derived statically as the 40 `check(` calls in that file (`grep -cE "^\s*(await )?check\(" …` → 40; `SUMMARY passed=40 failed=0` is emitted at `:1011`) — **not re-run this pass**, gate-running belongs to another agent, so treat `passed=40` as the last recorded observation rather than a 2026-10-08 measurement. **No coverage percentage exists or is measured — never quote one** |
| Correctness debt | `docs/ai/spatial-compliance-matrix.md` declares **SP-01…SP-06 release-blocking**, including fabricated statutory markers and a coordinate-reprojection defect (Cluster B: a mirrored-longitude calculation in `src/source_connectors/cctOpenDataClient.ts:143,181`) |
| Authorization | Firestore rules are mature (anti-escalation, claim-only super-admin). The API is uneven: **28 of the 99** unique `/api/*` endpoint paths carry a registration-level guard, leaving **71 with no registration-level identity check** (FACT 2026-10-08, `server.ts` parse; the previously quoted "31 guarded / 63 unchecked" mixed a 105-path-pattern numerator against a 99-path denominator — see [02 §12.1](./02-TECHNICAL-REQUIREMENTS.md). The handler-level-check split is **UNRESOLVED**, so 71 is the defensible ceiling, not a point figure) ([05 §14.1](./05-BACKEND-SCHEMA.md)) |
| Documentation | ~725 tracked markdown files with **28 verified doc-vs-code divergences**; three of them would let a reader conclude the product is release-ready this same week |

**The single most important product fact:** CapeWise is feature-broad and assurance-thin. The next
increment of value comes from making existing features trustworthy, not from adding more screens.
That is why PRD-GOAL-002 (evidence integrity) is a goal and not a non-functional nicety.

### 2.3 Problem space

Municipal statutory data is public but not decision-ready; cadastral, valuation, zoning, and
market data use different identifiers; and professional judgement is undocumented, so a decision
cannot be reviewed or repeated. A buyer, valuer, or planner therefore spends most effort on
assembly rather than judgement, and the output is a slide deck that cannot be audited.

## 3. Problem Statement

**Verified problems** (each supported by a product document or code that exists to address it):

| # | Problem | Evidence that the product treats it as real |
|---|---|---|
| P1 | Statutory valuation and monthly rates are not interpretable without a rates calculator; bands, rebates, and service charges are scattered | `coctFY2025()` + `COCT_TEMPORAL_VALUATION_BANDS` (FY2024/25/26) in `src/services/SpatialComputationService.ts`; `CW-VAL-001..004` |
| P2 | Zoning controls are unreadable to non-planners; permissible density/coverage/FAR/height require scheme expertise | DMS 2015 `Zoning` contract with `constraints` and `primaryUses` (`src/types/capewise.ts:379-409`); `CW-PLN-001..005` |
| P3 | Spatial questions (what is within 500 m of X; what floods; what slopes) need desktop GIS | Turf buffer/intersect tooling, `/api/spatial-analyze`, `WF-SPA-001` (90 %) |
| P4 | Comparables are found by scrolling portals, not by similarity scoring | `Deal.comparableSales` scoring 0-100 (`capewise.ts:323-331`), `match_logs`, `CW-DEC-*` |
| P5 | Work is not shareable or re-openable: findings live in individual sessions | `saved_projects`, `drawings`, `annotations`, `saved_views`, `mapPresets`, `WF-WORK-001` (80 %) |
| P6 | Outputs cannot be defended because the derivation is not recorded | Evidence tier model **D5/D9**, `project_evidence`, planned `evidence` table, `dossier/verify/:sha256` sealing |

**Assumed problems (INFERRED, not verified by the repository):** that the target buyers will pay
for this; that municipal data licensing (Deeds Office, sectional title) permits the intended
depth (`OQ-002`, `OQ-001` are both recorded OPEN); that a solo builder plus agent fleet can
sustain an enterprise multi-tenant product (`research-decisions.md:106` records this as the team
shape, not as a validated market fact). These belong in §23 Assumptions, not in the requirement
body, and must not be presented as established.

## 4. Product Vision

A property or planning professional opens CapeWise with a specific question, and the system
answers it in a form that can be handed to a client, a board, or a tribunal: the figure, the
source it came from, the date it was valid, what could not be determined, and a reviewable
record. Concretely the vision is:

1. The **erf is the unit of everything** — identity, value, rights, risk, and comparables attach to
   one parcel key, and that key never gets invented (see PRD-BR-008).
2. **Analysis is durable**, not a screen state: a saved workspace reopens exactly as left,
   including camera, layers, and evidence.
3. **The agent is a colleague, not a chatbox**: it answers in evidence tiers, refuses to assert
   numbers it cannot source, and its writes are auditable (decisions D9, D10, D12, D23).
4. **Trust is enforced at boundaries** rather than by convention: rules, server checks, and search
   filters agree ([02 §14](./02-TECHNICAL-REQUIREMENTS.md)).

## 5. Product Principles

| # | Principle | What it forbids |
|---|---|---|
| PP-1 | **Evidence before assertion.** A number ships with a source, a date, and a tier, or it is labelled `[general knowledge]`. | Silent defaults (`'SR1'` for unknown zoning, `500` for missing area, `2100000` for missing valuation — all three exist today; see §22 R-01) |
| PP-2 | **The statutory source is the only authority.** Rates come from the canonical band set, never from a copy. | Hard-coded rate factors (five sites in `server.ts`, three in `LiveMvpGisCard.tsx`, one in the SQL function) |
| PP-3 | **Never invent a key.** A missing parcel identifier is a "not found", not a synthesised code. | SG26 synthesis (compliance matrix SP-02) |
| PP-4 | **Fewer, deeper surfaces.** The map workstation is the product; screens exist to feed it. | New top-level routes for what is a panel state; three deprecated search components still on disk |
| PP-5 | **Tenancy is a boundary, not a filter.** Isolation is enforced where data is written and read. | Owner-only collections that are conceptually team work ([05 §14.2](./05-BACKEND-SCHEMA.md)) |
| PP-6 | **State honesty.** Every screen shows what it knows: loading, empty, partial, offline, stale. | Spinners that never resolve; bookmark writes that fail silently |
| PP-7 | **Small reversible steps.** Ship a working slice, then widen. | Big-bang replacement of the map stack or the data layer |
| PP-8 | **Advisory only.** The product informs a decision; it never grants permission. | "Approved/Compliant/Guaranteed" phrasing |

## 6. Goals

| ID | Goal | Rationale | Success condition |
|---|---|---|---|
| PRD-GOAL-001 | A user can go from an erf identifier to a defensible decision unit (valuation + zoning + comparables + spatial context) in one session | The stated core promise; currently achievable but with gaps at the comparison and export steps (`WF-DEC-001` 60 %, `WF-EXP-001` 70 %) | The FLOW-006 → FLOW-007 → FLOW-010 chain completes end-to-end with no manual data re-entry |
| PRD-GOAL-002 | **Make the existing breadth trustworthy** — eliminate fabricated statutory markers, fix CRS correctness, close the release blockers | Breadth already exists; assurance does not. Six `SP-*` items are declared release-blocking | `SP-01…SP-06` all closed with a passing harness, and no unlabelled synthetic record reaches a user |
| PRD-GOAL-003 | Every numeric or statutory claim shown to a user is traceable to a source and a date | Decision D9; the moat in §3.5 is "deterministic", which requires provenance | Each figure renders a source chip; `evidence`/`project_evidence` records exist for computed values |
| PRD-GOAL-004 | Tenant data is isolated by enforcement, not by convention | Enterprise multi-tenancy is claimed; three enforcement planes disagree today | Rules + server + search index agree, proven by isolation tests (currently absent — see [02 §24](./02-TECHNICAL-REQUIREMENTS.md)) |
| PRD-GOAL-005 | The agent answers geographic questions with bounded, budgeted, auditable tool calls | D8/D10/D17/D20; differentiator #3 in the positioning docs | `/api/agent/run` and `/api/agent/stream` require identity, respect per-tenant budgets, and refuse numeric claims without evidence |
| PRD-GOAL-006 | A returning user finds their work exactly as they left it | `WF-WORK-001` at 80 % | Camera, layers, drawings, and evidence restore from `userPreferences` + `saved_views` + presets on a new device |
| PRD-GOAL-007 | The public can inspect a parcel without an account, so the product can demonstrate itself | Decision D-01 public-first `/app/map`; guest path exists in `src/App.tsx:223` | `/app/map` renders parcels for a signed-out visitor while every tenant-scoped action prompts, never fails silently |
| PRD-GOAL-008 | Give QA and agents a real verification layer | One 40-check harness and no component tests cannot support 40 screens | Static gates + component tests + Playwright flows + accessibility and Lighthouse budgets, all wired into CI (see [06 §15](./06-IMPLEMENTATION-PLAN.md)) |

Goals 002, 003 and 004 are deliberately ranked above any new capability: they are what the
product's own positioning depends on.

## 7. Non-Goals

Explicitly out of scope, each traceable to a written decision (this matters — several are
repeatedly re-proposed by agents):

| Non-goal | Authority |
|---|---|
| Becoming an Esri/ArcGIS platform (portal, Server, Field Apps) | Anti-scope in `research-decisions.md:104-110` |
| Replacing Google Maps Platform wholesale | *Claimed* NOT_NEEDED (`feature-registry.md:182`) but **contradicted by code** — `@vis.gl/react-google-maps`, `react-map-gl` and ~15 `/api/maps/*`, `/api/places/*`, `/api/streetview/*` routes are load-bearing. Treated here as an unrealised intention, not a fact (§22 R-06) |
| Autonomous scraping of private property portals (Property24, PrivateProperty) | REJECT anti-pattern, `feature-backlog.md` |
| Migrating to Vertex AI / heavy Cloud SQL | REJECT, `feature-backlog.md` |
| Legal certification, statutory approval, or conveyancing decisions | PP-8; plan "out of scope for first release" |
| Billing, subscription lifecycle, payment processing | No code, no route, no collection found — **CURRENT absence**, not a deferral |
| Hosting the Express API on Firebase App Hosting / Cloud Run | No Blaze upgrade (`AGENTS §12`); the roadmap's Cloud Run line is self-contradictory (§22 R-08) |
| Being a survey-grade or court-admissible cadastral source | Advisory-only stance; accuracy is bounded by published municipal data |
| Non-South-African coverage beyond the Cape Town / Western Cape frame | All statutory banding, zoning schemes, and fixtures are CoCT-specific |

## 8. Stakeholders

| Stakeholder | Basis | Interest |
|---|---|---|
| Product owner / solo builder | `research-decisions.md:106` records the team shape as "solo builder + agent fleet" | Scope, sequencing, cost ceilings |
| Tenant members (analysts at a client organisation) | The three enforced roles and `/app/team`, `/app/roles`, `/app/settings` | Getting work done; isolation of their data |
| Tenant administrators | `tenant_admin` role, `TenantDashboard`, quota documents | Membership, roles, quota, audit visibility |
| Platform super-admin | `super_admin` role, `/app/admin-*`, impersonation logs | Tenant lifecycle, misuse, escalation |
| Investors / client-demo audience | `research-decisions.md:108`; delivery clock "1–3 months" | Visible capability and credibility |
| Municipal/statutory data providers (CoCT, WWAP, OSM, Sentinel) | `src/sources/`, `source_catalog`, attribution tiers | Correct attribution and licence compliance |
| Regulator (POPIA) | Consent-gated GA4, PII scrubbing, tenant isolation | Lawful processing of personal information |

No customer names, contracts, or headcounts exist in the repository, so none are invented.

## 9. User Types (Personas)

Two different things must not be confused: **enforced roles** (three, from claims and rules) and
**persona labels** (thirteen, from `workflow-inventory.md:16-31`, used for content and workflow
framing only). Persona breadth currently exceeds the permission model — that is a real product
gap, recorded as PRD-FR-026 / OQ-P02.

### 9.1 Role-backed user types

**Analyst / standard_user** — the default. Works a pipeline of parcels: find, inspect, analyse,
save, share. Goals: answer a client question quickly and defensibly; not re-do work tomorrow.
Pain points: assembly time; tools that hide where data came from; losing map state. Permissions:
read shared reference data, own + tenant work objects, no membership or tenant-config writes
(`firestore.rules:239-279`). Primary flows: FLOW-001, FLOW-005…FLOW-010. Technical proficiency:
comfortable with web GIS; expects professional density, not guided tours.

**Tenant administrator / tenant_admin** — same plus tenant management: invite members, assign
roles, set tenant config, view tenant audit, manage imported layers (`rules:245-274`,
`/api/admin/create-user` under `adminRequireRole`). Also worries about quota
(`system_internal/quotaUsage`) and about what members can see. Flows: FLOW-003, FLOW-012.

**Platform administrator / super_admin** — cross-tenant: create tenants, bootstrap users,
impersonate for support with logging, read platform audit, delete parcels/records. Flows:
FLOW-003, FLOW-012, FLOW-015. The `browseMode` switch changes the landing redirect only, not the
permission set (`src/App.tsx:152-161`).

**Guest** — unauthenticated, `/app/map` only, by decision D-01. Cannot save, and must be told so
when a save is attempted (PP-6; today guest bookmarking has been reported to fail silently —
§22 R-04). Flows: FLOW-001 entry, FLOW-013 (upgrade).

### 9.2 Persona labels in use, and what they actually need

| Persona (`workflow-inventory.md`) | Workflows | Maps to which enforced role | Distinct need |
|---|---|---|---|
| Property Analyst | WF-PROP-001/002/003 | standard_user | Fast identification + valuation summary |
| Urban Planner | WF-PLAN-001 | standard_user | Scheme rights, overlays, rezoning path |
| Valuer | WF-VAL-001 | standard_user | Roll value, comparables, rate arithmetic, audit |
| Land Surveyor | WF-PROP-002, WF-SPA-001 | standard_user | Geometry fidelity, SG26 identity, tolerance visibility |
| Property Investor | WF-DEC-001, WF-PROJ-001 | standard_user | Side-by-side comparison, pipeline, exit value |
| Risk Analyst | WF-ENV-001 | standard_user | Flood/fire/slope overlays with source and date |
| GIS Analyst | WF-MAP-001, WF-SPA-001 | standard_user | Layer control, imports, attribute tables |
| Urban Designer | WF-PLAN-001, 3D massing | standard_user | Bulk envelope, shadowing, massing model |
| Acquisition Lead | WF-PROJ-001, WF-DEC-001 | tenant_admin (needs team visibility) | Shared pipeline, ownership handoff |
| Due Diligence Lead | WF-EXP-001 | tenant_admin | A sealed dossier that lists what is *not* known |
| Tenant Admin | WF-TEN-001 | tenant_admin | Membership, roles, quota, audit |
| Developer | WF-PLAN-001, feasibility | standard_user | Yield scenarios, infrastructure constraints |
| All Users | WF-REC-001 | — | Recovery from error/offline paths |

The calibration fixture used throughout the repository is **Erf 1029, "5 Retreat Road", Cafda
Village** (`capability-map.md:61`, backlog P0-1). Treat it as the canonical smoke-test parcel; any
acceptance criterion that needs real data should reference it rather than an invented example.

## 10. Jobs To Be Done

| ID | Job | Requirement |
|---|---|---|
| PRD-JTBD-001 | When I have an erf number or an address, tell me what this land legally permits and what it costs to hold | PRD-FR-008, -010, -011 |
| PRD-JTBD-002 | When I am assessing a site, show me what is around it within a real distance, and let me keep the shape I drew | PRD-FR-009, -014 |
| PRD-JTBD-003 | When I advise a client, give me the comparables and the reasoning, not just a number | PRD-FR-012, -028 |
| PRD-JTBD-004 | When I resume work tomorrow, put me back exactly where I was | PRD-FR-035, -016 |
| PRD-JTBD-005 | When a figure is estimated, say so and say on what basis | PRD-BR-004 |
| PRD-JTBD-006 | When I need to hand work to a colleague, share it inside my organisation | PRD-FR-013, -005 |
| PRD-JTBD-007 | When I am deciding whether to bid, give me a one-page defensible summary | PRD-FR-025 |
| PRD-JTBD-008 | When I try the product cold, let me see a real parcel before I register | PRD-FR-007 |
| PRD-JTBD-009 | When I administer an organisation, let me control who sees what and review what happened | PRD-FR-026, -027 |
| PRD-JTBD-010 | When my connection drops, keep the map usable and tell me what is stale | PRD-FR-037, -034 |

## 11. Product Scope

### 11.1 Existing scope (CURRENT — present in code)

Public landing; sign-in/sign-up; tenant registration; onboarding; guest and authenticated map
workstation with layer panel, opacity, base maps, presets; parcel identification and erf search;
cadastral and overlay rendering; drawing (point/line/polygon/rectangle, lasso/box selection),
measure and buffer; zoning and statutory controls display; valuation and monthly-rates breakdown;
environmental hazard overlays; comparables and property comparison; deals pipeline with a 10-stage
enum and stage history; projects, tasks, bookmarks, watchlists, saved maps, saved views, drawings,
annotations; area index/detail analytics; library; heritage; rezoning wizard and participatory
submissions; 3D/oblique/massing prototypes; evidence and data-status dashboards; diagnostics
lab; profile; tenant team/roles/permissions/settings; super-admin dashboards, tenants, users,
roles, impersonation logs; natural-language agent with SSE streaming; outbound MCP; Azure Blob
uploads via SAS; Algolia search; GA4 behind consent; service worker + IndexedDB offline cache;
Postgres-backed notes, observations and leads.

### 11.2 In-progress scope (PARTIAL / BETA in the registry, or scaffolded in code)

Comparison scoring (`WF-DEC-001`, 60 %); dossier export (`WF-EXP-001`, 70 %); sectional-title
child units (OQ-001); deeds transactions (`CW-VAL-005` BETA, `ParcelDetailPage.tsx:189`
`transactions: []`); heritage drafting (`CW-PLN-004` BETA); budget guardrails (roadmap 2.4 —
`BudgetGovernor.ts` now exists but enforcement state is TBD); Earth Engine terrain (explicitly
"not implemented", `server.ts:5333-5342`); PMTiles cadastre archive (pilot only); agent egress
enforcement; workspaces/`admin-workspaces` surfaces newly landed in `d00572a`.

### 11.3 Proposed scope (PROPOSED — this document's recommendation)

Replaceable-synthetic-data kill switch and honest "not found"; per-tenant budget enforcement with
graceful degradation; sealed, citable dossiers that enumerate unknowns; isolation tests as a
release gate; server-side authorization coverage parity; a single authoritative store per entity
(SC-01 in doc 05); measurable product KPIs (§19 — none exist today); component-level test harness.

### 11.4 Explicitly out of scope

§7 non-goals, plus: mobile native apps; real-time collaborative editing; multi-region tenancy;
non-CoCT statutory models; i18n beyond an English-first, i18n-ready NL surface
(`research-decisions.md:104-110`).

## 12. Functional Requirements

Each requirement lists the mandated attributes. Status values are the five tags. Acceptance is
GIVEN/WHEN/THEN where the behaviour is observable, and a plain check otherwise.
Feature IDs in the last column link to `docs/product/feature-registry.md` so the registries do
not fork.

| ID | Title | Actor → Trigger | Preconditions | Expected behaviour & outputs | Business rules | Edge / failure behaviour | Deps | Status | CW-* |
|---|---|---|---|---|---|---|---|---|---|
| PRD-FR-001 | Email sign-in with claim-backed session | Any user → `/sign-in` submit | Account exists | Establish Firebase session; resolve role/tenantId from **claims first, profile second**; redirect by role | PRD-BR-005, -006 | Wrong credential → field-level error, no account enumeration; token refresh failure → recovery re-auth, not a dead screen | AuthContext | CURRENT | CW-ENT-001 |
| PRD-FR-002 | Self sign-up without privilege | Visitor → `/sign-up` | Valid email | Create auth user + `users/{uid}` + `user_profiles/{uid}` mirrored docs, defaulting `standard_user`, no `tenantId` | PRD-BR-006 | Self-escalation attempt rejected by rules; partial creation must not leave an identity with no profile (DB-TXN-005) | rules | CURRENT (guards), PARTIAL (atomicity) | CW-ENT-001 |
| PRD-FR-003 | Tenant registration by super-admin | super_admin → `/register-tenant` or `/app/admin-tenants` | Admin identity | Create `tenants/{id}` + config + default roles; attach a member | PRD-BR-005 | Cross-tenant duplicate name allowed; delete only by super_admin | DB-ENT-005 | CURRENT | CW-ENT-002 |
| PRD-FR-004 | Guided onboarding | New user → first authenticated load | Session valid | Collect what the product needs to be useful and place the user in the map workstation | — | Skippable; `/auth/onboard` renders outside the app shell, so an abandoned step must not strand the user | `OnboardPage.tsx` (1,557 L) | CURRENT | CW-ENT-001 |
| PRD-FR-005 | Team membership and role assignment | tenant_admin → `/app/team`, `/app/roles` | Tenant membership | Invite, list, change role, edit a custom role, view permissions | PRD-BR-006 | A role alias added to the UI but not to the rules denylist would silently become an escalation path — the denylist is in **two** places (`firestore.rules:162,181`) | DB-ENT-006 | CURRENT (UI), PARTIAL (custom roles not read by rules) | CW-ENT-002 |
| PRD-FR-006 | Impersonation with audit | super_admin → support flow | Admin claim | Act as a user; write an audit record; surface it at `/app/admin-impersonation-logs` | PRD-BR-005 | Session must be visibly flagged; exit must be one action | DB-ENT-034 | CURRENT | CW-ENT-005 |
| PRD-FR-007 | Guest map access | Visitor → `/app/map` signed out | — | Render parcels, base maps, overlays and a real parcel without a token; gate saving | PRD-BR-005 | Guest save attempts must prompt, never fail silently (§22 R-04) | D-01 | CURRENT | CW-MAP-001 |
| PRD-FR-008 | Parcel identification (erf / address / SG26 / coordinate) | Analyst → omniseach | Data available | Resolve to exactly one parcel, centre map, load `PropertyDetail` | PRD-BR-001, -008 | No match → explicit not-found with what was searched; ambiguous → ranked candidates. **Never** synthesise a key | `erfs`, Algolia | CURRENT, integrity gap open (SP-02) | CW-PAR-001..003 |
| PRD-FR-009 | Buffer and proximity analysis | Analyst → draw buffer | Valid centre | Geodesic buffer + intersected features + counts, in metres/km/miles/feet | PRD-BR-001 | `[0,0]` and out-of-range rejected; oversized buffers refused (planned server ceiling 50 000 m) | Turf; `compute_buffer` (PLANNED) | CURRENT (client), PLANNED (server) | CW-SPA-001..003 |
| PRD-FR-010 | Zoning and development rights | Planner → parcel | Zoning known | Show scheme, code, permitted/consent/prohibited uses, coverage/height/FAR/setbacks/density | PRD-BR-002, -003 | Unknown zoning must render "not recorded", **not** fall back to `'SR1'` (today it does — `PlanningScreeningService.ts:128-130`) | `Zoning` type | CURRENT, P0 integrity defect | CW-PLN-001..003 |
| PRD-FR-011 | Statutory valuation and monthly rates | Valuer → parcel | Roll value present | Value, taxable base after the R300 000 residential deduction, rate factor, monthly rates, fixed water/electricity/refuse | PRD-BR-002 | Missing roll value → say missing; never substitute a default (today `2100000`, `cctOpenDataClient.ts:763`) | `coctFY2025()` | CURRENT, P0 integrity defect | CW-VAL-001..004 |
| PRD-FR-012 | Comparables and deal pipeline | Analyst → `/app/deals`, `/app/compare` | Parcel resolved | Ranked comparables (0-100 score) and a 10-stage pipeline with stage history and aggregates | PRD-BR-003 | Empty comparable set is a legitimate answer; `stageHistory` must not be writable out of order | `Deal`, `match_logs` | CURRENT, PARTIAL (`WF-DEC-001` 60 %) | CW-DEC-001..003 |
| PRD-FR-013 | Projects as containers | Analyst → `/app/projects` | Tenant | Create/inspect/share a project; attach parcels and evidence | PRD-BR-005 | Deleting a project must not orphan evidence invisibly (Firestore has no cascades) | DB-ENT-011 | CURRENT | CW-COL-001..005 |
| PRD-FR-014 | Draw, measure, annotate on the map | Analyst → workstation tools | Authenticated | Persist vector drawings and annotations scoped to owner + tenant | PRD-BR-005 | Tool modes are mutually exclusive (select XOR draw XOR measure XOR buffer, per `DockedHUDToolbar` header) | DB-ENT-012/013 | CURRENT | CW-MAP-005 |
| PRD-FR-015 | Saved views, bookmarks, watchlists, presets | Analyst → any list | Authenticated | Store and restore named map states, parcels, monitoring sets | PRD-BR-005 | Watchlists are owner-only and so invisible to a tenant admin — accepted or fixed, must be decided (§24 OQ-P03) | DB-ENT-010/014/015/018 | CURRENT | CW-MAP-006 |
| PRD-FR-016 | Workspace restore across devices | Analyst → `/app/workspaces` | Session | Reopen shell, panels, layers and camera from persisted state | PRD-BR-005 | Concurrent sessions currently last-write-wins ([05 §13](./05-BACKEND-SCHEMA.md)) | `WorkspaceProvider` | PARTIAL | CW-COL-002 |
| PRD-FR-017 | Tasks | Analyst → `/app/tasks` | Authenticated | Owner-scoped to-dos tied to parcels | — | Not tenant-visible today; product decision needed | DB-ENT-017 | CURRENT | — |
| PRD-FR-018 | Area and market analytics | Analyst → `/app/analytics`, `/app/areas/:id` | Data available | Subarea statistics with source and as-of date | PRD-BR-004 | Cached aggregates must show staleness (`AreaSummaryCacheDoc`) | `areaSummary` | CURRENT, PARTIAL (mock benchmark in `TimeSeriesSliderHUD.tsx:97`) | CW-DAT-001..004 |
| PRD-FR-019 | Field notes, observations, leads | Analyst → `/app/parcel/:id` | Authenticated | Persist notes (pin/archive), observations (risk rating), leads (PII) | PRD-BR-007 | Two stores hold the same entities — a delete can leave a ghost row (DB-TXN-002) | DB-ENT-031..033, 102..104 | CURRENT | CW-COL-003 |
| PRD-FR-020 | Natural-language spatial agent | Any user → Unified Intelligence Rail | Authenticated for tenant-scoped answers | Plan → bounded tool steps (≤8) → answer with evidence tier or `[general knowledge]`; stream via SSE | PRD-BR-003, -004 | Missing `$step` reference fails fast, never fabricates input; budget exhausted → degraded answer with per-claim badges (D13/D20) | 15 tools | CURRENT, enforcement PARTIAL | CW-AIX-001..004 |
| PRD-FR-021 | Outbound MCP tool surface | External agent → `/api/mcp/*` | Credentials | Serve spatial tools to external agents | PRD-BR-005 | Currently no detectable identity check on `/api/mcp/sse`, `/messages`, `/message` — must be authenticated before exposure ([06 §14](./06-IMPLEMENTATION-PLAN.md)) | `src/mcp/` | CURRENT, P0 security gap | CW-AIX-004 |
| PRD-FR-022 | AI configuration governance | tenant_admin/super_admin → settings | Admin | Choose/limit AI behaviour per tenant | PRD-BR-005 | Reads open to any authenticated user; writes admin-only (`rules:403-406`) | DB-ENT-027 | CURRENT | — |
| PRD-FR-023 | Import custom geospatial layers | tenant_admin → open-data portal / upload | Tenant | Persist `imported_geojson` + features; render as a tenant layer | PRD-BR-005, -007 | Large imports must be chunked with progress; feature writes are tenant-admin-only | DB-ENT-023/024 | CURRENT | CW-DAT-003 |
| PRD-FR-024 | File upload to object storage | Analyst → attachment UI | Authenticated | Mint SAS confined to `users/{uid}/`, PUT direct, then record metadata | PRD-BR-005 | Failure after PUT must not strand an unreferenced blob (DB-TXN-003) | `/api/storage/azure/sas` | CURRENT | — |
| PRD-FR-025 | Export a decision dossier / report | Due Diligence Lead → export | Analysis complete | Produce a shareable dossier listing findings, sources, dates **and unknowns**; support hash verification | PRD-BR-003, -004 | Empty sections render as "not determined", never as blanks | `gis_reports`, `dossier/*` | PARTIAL (`WF-EXP-001` 70 %) | CW-EXP-001..005 |
| PRD-FR-026 | Tenant administration surface | tenant_admin → `/app/settings`, `/app/tenant-dashboard` | Tenant admin | Organisation settings, config, quota view, tenant audit | PRD-BR-005 | Members may create audit entries but never edit them — by design; log content needs a schema (§17 doc 05) | DB-ENT-005..009 | CURRENT | CW-ENT-002 |
| PRD-FR-027 | Platform administration | super_admin → `/app/admin-*` | Admin claim | Manage tenants, users, roles; read platform audit | PRD-BR-006 | Platform audit is writable by super_admin today — needs an explicit stance | DB-ENT-034/035 | CURRENT | CW-ENT-002 |
| PRD-FR-028 | Evidence and provenance display | Any user → any computed figure | — | Show source, retrieved-at date, tier, and a copyable citation; flag synthetic/estimated | PRD-BR-004 | Absence of provenance is itself a visible state | `project_evidence`, planned `evidence` | PARTIAL — the defining gap of PRD-GOAL-003 | CW-DAT-002 |
| PRD-FR-029 | Data-status and verification lab | Engineer/analyst → `/app/data-status`, `/app/verification` | Authenticated | Report source freshness, index health, tool/agent checks | — | Must not present fixture runs as live checks (`NeighborhoodProfile.tsx:164` does show a fixture notice — keep that pattern) | `DataStatusDashboard` | CURRENT | — |
| PRD-FR-030 | Rezoning workflow and participatory submissions | Planner → wizard; public → submission | Tenant | Multi-step rezoning draft; tenant-moderated submissions | PRD-BR-003 | Submissions readable by tenant, writable only by tenant_admin/super_admin (`rules:425-430`) | DB-ENT-030 | CURRENT (new in `d00572a`) | CW-PLN-004 |
| PRD-FR-031 | Heritage constraints overlay | Planner → `/app/heritage` | Data | Show heritage status and its development effect | PRD-BR-003 | Grading uncertainty must surface as uncertainty | `HeritagePage` | PARTIAL | — |
| PRD-FR-032 | Library of studios | Analyst → `/app/library` | Authenticated | Single entry point over five studio hooks, deep links preserved | PRD-BR-010 | Deep links must keep resolving (hide-not-delete) | `LibraryPage` | CURRENT | — |
| PRD-FR-033 | 3D / massing / oblique visualisation | Urban Designer → `/app/map3d` | Auth + Google key or MapLibre | Render massing envelope and oblique imagery | PRD-BR-003 | Missing key currently renders a blocking banner (`CoreMapViewer.tsx:74`) — must degrade to 2D with an explanation | Multiple prototypes | PARTIAL, flagged "overbuilt" in `capability-map.md:35` | CW-MAP-005 |
| PRD-FR-034 | Offline cadastral cache | Any user → degraded network | Prior visit | Serve cached parcels; label as cached | PRD-BR-001 | Cache miss offline → explicit message, not an empty map | `offlineCadastreService.ts` | CURRENT | — |
| PRD-FR-035 | Preference persistence | Any user → change camera/theme/layers | Session | Debounced write to `userPreferences/{uid}`; localStorage session path | PRD-BR-005 | Debounce floor ≥2000 ms must not regress; guest writes must not attempt a Firestore write | DB-ENT-003 | CURRENT | — |
| PRD-FR-036 | Theme control (light/dark) | Any user → header toggle | — | Persist and apply; landing must stay dark-editorial where guarded | — | Contrast must hold in both themes (§14 NFR-002) | ThemeContext | CURRENT | — |
| PRD-FR-037 | Connection health and degraded modes | Any user → network loss | — | Show offline/slow/retry states; recover automatically | PRD-BR-004 | `/api/health` reachable; partial data shown as partial | ConnectionHealthContext | CURRENT | CW-EXP-004 |
| PRD-FR-038 | Analytics consent (POPIA) | Tenant admin → settings | — | GA4 stays denied until an explicit grant; absent measurement id = fully disabled | PRD-BR-009 | Never initialise before consent (`main.tsx` + `ga4AnalyticsHelper`) | analytics | CURRENT | — |
| PRD-FR-039 | Profile and account | Any user → `/app/profile` | Session | Read/update own profile fields | PRD-BR-006 | Role/tenant fields are not user-writable (rules pin them) | DB-ENT-001/002 | CURRENT | — |
| PRD-FR-040 | Valuation anomaly and appeal tooling | Valuer → `/app/analytics`, appeal packet | Roll data | Flag anomalous valuations; assemble an appeal packet | PRD-BR-002, -004 | Packet must cite the roll, never assert an outcome | `/api/valuation/*` | CURRENT, **unauthenticated endpoints** | CW-VAL-005 |

Acceptance criteria for the P0-relevant subset, stated observably:

- **PRD-FR-010.** GIVEN a parcel whose zoning is not in the source, WHEN the rights panel renders,
  THEN it shows "zoning not recorded" with the last successful retrieval date and no `SR1` default,
  AND no request logs a synthetic code.
- **PRD-FR-011.** GIVEN a parcel with no roll value, WHEN the rates panel renders, THEN it shows
  "no municipal value on record", and GIVEN a value, the arithmetic equals
  `max(value − 300000, 0) × factor ÷ 12` for the selected financial year within 1 cent.
- **PRD-FR-028.** GIVEN any computed figure on screen, WHEN a user asks its source, THEN the UI
  names the provider, the retrieved-at date and the evidence tier, or labels it
  `[general knowledge]`. A figure with no source chip is a defect.
- **PRD-FR-008.** GIVEN an erf number absent from every source, WHEN the user searches it, THEN the
  result is "not found", and no record with `status: 'synthetic'` reaches the parsed result list.
- **PRD-FR-021.** GIVEN an unauthenticated caller, WHEN it opens `/api/mcp/sse`, THEN the request is
  refused with 401 before any tool executes.

## 13. User Stories

| ID | Story | Requirement |
|---|---|---|
| PRD-US-001 | As a valuer, I want the roll value, deduction and monthly rates shown with the band that produced them, so I can defend the number | PRD-FR-011, -028 |
| PRD-US-002 | As a planner, I want permitted uses and bulk limits per scheme without reading the PDF | PRD-FR-010 |
| PRD-US-003 | As an analyst, I want to draw a 500 m buffer and see what falls inside it | PRD-FR-009 |
| PRD-US-004 | As an analyst, I want to compare two erfs side by side including risk and rates | PRD-FR-012 |
| PRD-US-005 | As a surveyor, I want parcel geometry with its tolerance and source, so I know what is precise | PRD-FR-008, -028 |
| PRD-US-006 | As a tenant admin, I want to add a colleague and set their role without emailing a super admin | PRD-FR-005 |
| PRD-US-007 | As a due-diligence lead, I want a dossier that lists what is unknown, so I do not warrant it | PRD-FR-025 |
| PRD-US-008 | As a user, I want my map to come back as I left it on my laptop | PRD-FR-016, -035 |
| PRD-US-009 | As a guest, I want to inspect one real erf before creating an account | PRD-FR-007 |
| PRD-US-010 | As a support admin, I want to see the product as a specific user, with that visit logged | PRD-FR-006 |
| PRD-US-011 | As an analyst offline in the field, I want cached cadastral to render and say it is cached | PRD-FR-034, -037 |
| PRD-US-012 | As a risk analyst, I want flood and fire overlay status with its source and date | PRD-FR-018, -028 |
| PRD-US-013 | As an agent caller, I want a bounded answer with citations rather than a confident guess | PRD-FR-020 |
| PRD-US-014 | As a tenant member, I want my evidence visible to my team when someone leaves | PRD-FR-013 (tenancy gap) |
| PRD-US-015 | As a developer, I want feasibility scenarios against coverage/FAR/height | PRD-FR-010, -033 |

## 14. Non-Functional Product Requirements

Targets that the repository does not measure are labelled **PROPOSED** rather than asserted.

| ID | Area | Requirement | Status / evidence |
|---|---|---|---|
| PRD-NFR-001 | Usability | The erf→decision loop must be completable without leaving the map workstation; density is expected by professional users, so no wizard-first gates | INFERRED from workstation-centric design; unmeasured |
| PRD-NFR-002 | Accessibility | Target **WCAG 2.2 AA** (PROPOSED — no conformance target is declared in-repo). Existing evidence: 44 px map control touch targets, `focus-visible` via `--focus-ring`, `MotionConfig reducedMotion="user"`, **`@axe-core/playwright` assertions inside the `e2e-verification/` specs** (CORRECTION 2026-10-08: this row said "axe-puppeteer in CI". No puppeteer dependency exists — `package.json:148` declares `@axe-core/playwright` `^4.13.0`, used in `app-map-probe.spec.ts` / `landing-3d.spec.ts` — and `grep -rn "playwright\|axe" .github/workflows/` returns nothing, so it is **not** wired into CI), landing Lighthouse a11y 100 | Partial CURRENT; AA claim **not** supportable — `capability-map.md:132` says "Accessibility COMPLETE" while the QA report logs a11y findings the same week |
| PRD-NFR-003 | Responsiveness | Must work at 360 px wide (documented `min-[390px]` and `md:` 768 px breakpoints exist in CSS) up to wide desktop tri-panel (left 360 px / collapsed 56 px, right 480 px, min 420 / max 520) | CURRENT tokens; per-screen verification TBD |
| PRD-NFR-004 | Performance | Landing measured Performance 33, Map 58 in `docs/qa/lighthouse-baseline.md`; desktop map performance 82 in the app-map QA report against a ≥80 target. **PROPOSED** budget: landing ≥75, map ≥85, first interaction on parcel search < 2 s on a warm cache | Baselines exist but live in three documents with different dates — one budget must be adopted |
| PRD-NFR-005 | Security | Every mutating endpoint authenticates and authorises server-side; rules are defence-in-depth, not the only wall. Today **71 of 99** endpoint paths have no registration-level identity check (corrected from "63 of 99" — mixed counting basis; see [02 §12.1](./02-TECHNICAL-REQUIREMENTS.md)) | **Failing**; [06 §14](./06-IMPLEMENTATION-PLAN.md) |
| PRD-NFR-006 | Auditability | Role/tenant changes, imports, deletions, AI writes and impersonations produce a durable log entry | PARTIAL — append-only in some collections, none for statutory reference edits |
| PRD-NFR-007 | Privacy (POPIA) | PII scrubbed before any LLM boundary; consent denied by default; personal data classified and retained deliberately | CURRENT for scrubbing/consent; retention undefined ([05 §16](./05-BACKEND-SCHEMA.md)) |
| PRD-NFR-008 | Reliability | Every remote call has a timeout and a non-silent failure path; AI absence degrades to `{fallback:true}`, not a 500 | PARTIAL; per-claim degraded badges exist (D13) |
| PRD-NFR-009 | Availability | Single-region Azure App Service + Firebase Hosting; **no SLA is stated anywhere** | TBD — an owner decision is required for any enterprise claim |
| PRD-NFR-010 | Interoperability | Machine-readable contracts: REST + SSE + MCP; every integration documented in [02 §17](./02-TECHNICAL-REQUIREMENTS.md) | CURRENT |
| PRD-NFR-011 | Data integrity | One authoritative store per entity; statutory values from one canonical source; coordinates valid by construction | **Failing** (three duplicated entities; a mirrored-longitude defect in the reprojection helper) |
| PRD-NFR-012 | Maintainability | No new route without a `FILE:` header; no new dependency without checking existing ones; duplicate surfaces must be reconciled or documented as intentional | Partially CURRENT (10 `@deprecated` surfaces still live; `react-router` 8 and `react-router-dom` 7 coexist) |
| PRD-NFR-013 | Observability | `/api/health` plus `traceId` propagation; **PROPOSED**: request latency and error-rate metrics on new APIs, and an alerting path | `/api/health` CURRENT; no APM/crash reporting dependency found |
| PRD-NFR-014 | Browser/device support | Evergreen Chromium/Firefox/Safari + iOS/Android browsers; MapLibre WebGL requirement implies no legacy-IE support | TBD — the repo declares no support matrix; a device matrix is a QA gate in the map workstation design |
| PRD-NFR-015 | Recoverability | Backup and restore must be verified, not assumed; no backup tooling or runbook exists in-repo | TBD / **absent** — blocks any enterprise claim |

## 15. Business Rules

| ID | Rule | Why | Enforcement point |
|---|---|---|---|
| PRD-BR-001 | All stored and wire coordinates are EPSG:4326 `[longitude, latitude]`; `[0,0]` and out-of-range values are rejected | Mixed conventions silently produce wrong distances and empty maps | Client validators; `compute_buffer` guards (planned); rules validation absent |
| PRD-BR-002 | Municipal rates derive from `coctFY2025()` / `COCT_TEMPORAL_VALUATION_BANDS`; the residential R300 000 statutory deduction applies before the factor | One statutory answer per parcel per year | `SpatialComputationService`; **violated at 9 sites** (`server.ts:6276,6349,6589,6672` + label `:6755`, `LiveMvpGisCard.tsx:105,121,137`, `postgres-planning-schema.sql:294-299`) |
| PRD-BR-003 | Outputs are advisory. Never "Approved", "Compliant", "Guaranteed" | The product cannot confer rights; PP-8 | Copy review + AI guardrail |
| PRD-BR-004 | Every figure carries an evidence tier (0 computed / 1 open data / 2 ana-intelligence) or is labelled general knowledge | D9; the "deterministic" moat depends on it | `provenance-model.md`, evidence contract ADR-0004; **UI coverage PARTIAL** |
| PRD-BR-005 | Authentication is not authorization. Claims first, profile second; no role write by the subject | Prevents self-escalation | `firestore.rules`, `authGuard.ts` |
| PRD-BR-006 | A user may not change their own `role`, `isSuperAdmin`, or `tenantId`; privileged aliases are denylisted in two places | Documented historical hole | `rules:162,176,181,205-210` |
| PRD-BR-007 | Personal data is scrubbed before an LLM boundary | POPIA | `scrubParcelData` |
| PRD-BR-008 | Never synthesise a cadastral identifier or record. Unknown is "not found" | SP-02 release blocker; PP-3 | Search/parse layer — **currently violated** (`generateSyntheticErfRecord` feeding parsed results) |
| PRD-BR-009 | GA4 initialises only after explicit consent; no measurement id means no analytics | POPIA + trust | `main.tsx`, `initAnalytics()` |
| PRD-BR-010 | Routes are never deleted for de-duplication; redirect and hide | Deep-link and bookmark stability | `src/App.tsx:47-49,276-281` |

## 16. Permissions and Roles

Capability matrix. "Enforced by" names the plane that actually checks it — a capability enforced
only in the client is a gap, not a permission.

| Capability | guest | standard_user | tenant_admin | super_admin | Enforced by |
|---|---|---|---|---|---|
| Browse landing, `/sources` | ✅ | ✅ | ✅ | ✅ | public route |
| View map + parcels | ✅ | ✅ | ✅ | ✅ | route not tenant-gated (D-01) |
| Read own tenant work objects | ❌ | ✅ | ✅ | ✅ | rules `isDocTenantMember` |
| Create drawings/annotations/deals | ❌ | ✅ | ✅ | ✅ | rules owner+tenant match |
| Update another member's drawing | ❌ | ❌ | ✅ | ✅ | rules `isTenantAdmin` |
| Read tasks / watchlists / evidence | ❌ | own only | **own only** (not tenant) | sa | rules — the tenancy gap |
| Invite members, edit roles | ❌ | ❌ | ✅ | ✅ | UI + `adminRequireRole` on `/api/admin/*` |
| Create a tenant | ❌ | ❌ | ❌ | ✅ | rules + server |
| Edit `erfs` / `source_catalog` | ❌ | ❌ | ✅ | ✅ | rules `hasRole('tenant_admin')` |
| Delete an erf | ❌ | ❌ | ❌ | ✅ | rules |
| Read platform audit | ❌ | ❌ | ❌ | ✅ | rules |
| Impersonate a user | ❌ | ❌ | ❌ | ✅ | server + `ImpersonationProvider` |
| Write own preferences | ❌ (blocked by rules) | ✅ | ✅ | ✅ | rules `isOwner` |
| Set AI configuration | ❌ | ❌ | ✅ | ✅ | rules |
| Change own role | ❌ | ❌ | ❌ | ✅ | rules `isSelfEscalatingCreate` |

Two custom-claim aliases (`superadmin`, `owner`) are denied as escalation targets but are **not**
granted anywhere — treat them as reserved. Custom per-tenant roles in `tenants/{t}/roles` are not
read by the rules, so fine-grained permissions are advisory until server-enforced
([02 §14](./02-TECHNICAL-REQUIREMENTS.md)).

## 17. Data and Privacy Considerations

Detail lives in [05 §15](./05-BACKEND-SCHEMA.md). Product-level statements:

1. **Personal information exists** — owner names and title deed numbers in property records, and
   `client_name`/`client_contact` in leads. It is POPIA-relevant and must be scrubbed at the AI
   boundary and retained deliberately (retention currently undefined).
2. **Location is personal data in this domain.** An owner-plus-parcel view can identify a residence.
3. **Public-read collections must stay public by decision.** `verified_locations` and `system` are
   world-readable, and any authenticated user may write a verification claim; that needs a
   moderation stance, not an accident.
4. **Client-side secrets are a category error.** `VITE_`-prefixed values ship in the bundle; the
   presence of `VITE_EARTH_ENGINE_PRIVATE_KEY` as a variable name is a review trigger (SC-04).
5. **Local seed credentials** exist in a gitignored root file. Correct handling; rotate and never
   reproduce values in any artefact. A tracked QA document currently records a concrete dev
   super-admin Firebase UID — identifiers should be scrubbed from tracked docs.

## 18. Edge Cases

| Case | Required behaviour | Today |
|---|---|---|
| Zoning absent / unmapped | "not recorded" | Defaults to `SR1` — **defect** |
| Valuation missing | "no municipal value on record" | Substitutes 2,100,000 — **defect** |
| Erf not in any source | not-found | Synthetic record possible — **defect** |
| Coordinate `[0,0]` | reject with explanation | Rejected client-side; server guard only in the dormant PL/pgSQL function |
| Buffer ≥ 50 km | refuse | Refused only in the unapplied function |
| Two sessions editing the same workspace | merge or last-write-wins *stated* | Silent overwrite |
| Signed-out user clicks Save | upgrade prompt | Reported silent failure on guest bookmark |
| Unknown URL under `/app` | 404 screen | `*` → redirects to `/` (no 404 exists) |
| AI key absent | fallback answer marked, 200 not 500 | Implemented (`{fallback:true}`) |
| Slow/degraded network | cached tiles + stale label | Partially implemented via service worker/IndexedDB |
| Tenant member leaves | evidence stays with tenant | Not guaranteed — owner-scoped collections |
| Duplicate submission of a create | idempotent | No idempotency key found |
| Google key missing | map still usable in 2D + explanation | Blocking banner |
| Large layer import | chunked with progress | Per-feature writes |

## 19. Product Analytics and Success Metrics

**Existing.** GA4 via a helper behind a hard consent default-deny, with typed event names in
`src/types/analytics.ts` (including parcel event params). Lighthouse runs in CI. The only
quantified product-quality proxies in the repo are per-workflow completeness percentages
(60–95 %) and capability maturity percentages.

**Recommended (PROPOSED — the repository contains almost no KPI definition, which is itself a
finding: two KPI mentions across ~725 documents, no SLAs, no adoption or accuracy targets).**
Adopt a small set, and measure it before shipping more features:

| Metric | Definition | Why it is the right one |
|---|---|---|
| Decision-unit completion rate | % of sessions reaching a parcel and at least two of {valuation, zoning, comparables, buffer} | Direct proxy for PRD-GOAL-001 |
| Evidence coverage | % of displayed statutory figures carrying a source + date chip | The moat in §3.5 is determinism; without this the moat is a claim |
| Fabrication index | Count of synthetic/placeholder/default-value records surfaced to users. **Target 0** | Turns SP-01…SP-06 into a number that cannot be argued with |
| Time-to-first-insight | Search → parcel with rights and rates rendered | Speed of the core loop |
| Isolation defect count | Failed cross-tenant access tests. **Target 0** | PRD-GOAL-004 needs a gate, not an opinion |
| Restore fidelity | % of workspaces reopening with identical camera/layers on a second device | PRD-GOAL-006 |
| Agent answer acceptance | % of agent answers used without immediate re-query, and % refused for budget | D8/D20 tuning signal |

## 20. Dependencies

Firebase (Auth, Firestore, Hosting, Functions, AI Logic) · Azure App Service (Express API host) ·
Azure Blob (`app-uploads`, SAS minting) · PostgreSQL (Cloud SQL socket path or hosted instance,
via `SQL_*`) · PostGIS **if** the dormant schema is activated · Algolia · Google Maps Platform
(Places, Street View, Roads, Routes) · City of Cape Town Open Data / ArcGIS REST · OpenStreetMap ·
Sentinel-2 via STAC · Google Earth Engine (**stubbed**, terrain explicitly not implemented) ·
BigQuery (declared, under-used) · OpenCage · Gemini · MapLibre GL · Turf.js · Model Context
Protocol SDK. Full per-integration detail: [02 §17](./02-TECHNICAL-REQUIREMENTS.md).

## 21. Constraints

Hard constraints from the repository: Node 22 and npm-only lockfile discipline; one npm app with
no Docker/monorepo; no Blaze upgrade → no App Hosting/Cloud Run; Express is the live API host on
Azure; Firebase Storage bucket unprovisioned, so `VITE_STORAGE_PROVIDER=azure` is required for a
working upload path; the PostgreSQL `SQL_*` variable set (the documented `POSTGRES_URL` does not
exist in code); single-tenant `tenantId` per user; English-first NL surface; team shape of one
builder plus agents; an investor-demo clock of 1–3 months; a written anti-scope against Esri
platform dependency; and `server.ts` + `MapPage.tsx` requiring serialized edits because they are
the two largest files in the program.

## 22. Risks

| ID | Risk | Likelihood | Impact | Mitigation | Evidence / status |
|---|---|---|---|---|---|
| R-01 | Synthetic statutory values presented as real (zoning `SR1`, area `500`, valuation `2100000`, `'2023 GV Roll'`, `status:'statutory_verified'`) | **Certain — present** | Severe: destroys the trust claim and could mislead a financial decision | Remove fallbacks; explicit null rendering; a test asserting no synthetic reaches parsed output | `PlanningScreeningService.ts:128-132`, `cctOpenDataClient.ts:759-775`, `useErfSearch.ts:150,396`; SP-01/02 **open** |
| R-02 | CRS/reprojection correctness (mirrored longitude) | High | Wrong geometry = wrong answers everywhere downstream | Golden-coordinate regression tests; use a maintained transform library | `cctOpenDataClient.ts:143,181`; SP-03 **open** |
| R-03 | API authorization gaps: **71 of 99** endpoint paths with no registration-level identity check (corrected from "63 of 99" — see [02 §12.1](./02-TECHNICAL-REQUIREMENTS.md)), incl. admin bootstrap and BigQuery proxy | High | Tenant data exposure; quota/cost abuse | Serialize the guard: one middleware policy + a route table + isolation tests as a gate | re-derived from `server.ts` 2026-10-08; **P0** in [06 §14](./06-IMPLEMENTATION-PLAN.md) |
| R-04 | Guest/user-facing silent failures and missing 404 | Medium | Erodes the demo funnel | State inventory per screen; a real 404 | QA report findings F9 + `App.tsx:299` |
| R-05 | Documentation drift outruns code | **Certain** | New agents and buyers conclude release-readiness incorrectly | This spine + link-not-restate + no line-number citations as facts | 28 divergences verified; R1 of the survey |
| R-06 | Two contradictory product doctrines (SG26 synthesis prescribed in Sep-21/22 product docs, blocked by the Oct-06 compliance matrix) | High | An agent asked to "finish P0-2" re-implements a blocker | The compliance matrix is authoritative; annotate the older docs | `next-best-feature-recommendation.md` vs `spatial-compliance-matrix.md:25` |
| R-07 | Phantom dependencies in prose (`deck.gl`, `cobe`, `pdfmake`, `proj4` are named but absent from `package.json`) | Medium | Wrong implementation choices | `scripts/qa/verify-documented-scripts.mjs` extended to deps | Verified absence in `package.json`; `vite.config.ts:73-74` records deck.gl removal |
| R-08 | Roadmap contradicts itself on the API host (Cloud Run vs Azure App Service) | Medium | Wasted migration work | Azure is correct; fix the roadmap line | `implementation-roadmap.md:131` vs `:145` |
| R-09 | No measurable success criteria and no SLA | High | Cannot tell good from bad; enterprise claims unsupported | Adopt §19 + §14 targets | Two KPI mentions in 725 docs |
| R-10 | Duplicated runtime surfaces (two router majors, two animation packages, two eslint configs, three deprecated search components, two registries) | High | Build fragility, confusing behaviour | Dependency reconciliation task | `package.json` verified |
| R-11 | Git topology: an 8,628-line program commit sits unpushed on local `master`; `main` diverges; 28 stash-backup refs | Medium | Single-machine loss of the whole recovery program | Push/branch hygiene ([06 §17](./06-IMPLEMENTATION-PLAN.md)) | `git rev-list --left-right --count origin/master...HEAD` → `0 2` |
| R-12 | PostGIS decisions (D4, D21, D22) describe an operational spatial store that is not loaded at runtime | High | Architecture docs mislead; pushdown work is unimplementable | Decide: activate or retire (SC-07) | roadmap P0.12 probe + this survey's D21 |
| R-13 | Firestore/Postgres dual-write for notes/observations/leads without a transaction | Medium | Ghost records | Single authoritative store (SC-01) | `operations.ts:259-271` |
| R-14 | Licensing/POPIA questions on deeds and sectional-title data remain open | Medium | A core feature may be undeliverable | Resolve OQ-001/OQ-002 before committing scope | `open-questions.md` |

## 23. Assumptions

A-01 The single builder + agent team shape is acceptable for the current scope (recorded as a
decision, not a validated fact). A-02 CoCT open data will remain available with stable field names.
A-03 One financial-year band set (FY2025) is the operating default for FY2026 work. A-04 Azure
App Service remains the API host for the foreseeable future. A-05 Firestore remains the system of
record. A-06 A "tenant" is a single-tenant membership model. A-07 English is sufficient.
A-08 The Erf 1029 fixture remains representative. A-09 Lighthouse remains an acceptable
performance instrument until real-user measurement exists. Each of these is falsifiable and, where
false, changes the plan.

## 24. Open Questions

| ID | Question | Why it matters |
|---|---|---|
| OQ-P01 | Which six `SP-*` release blockers are actually still open after `d00572a` (240 files landed the same day as the compliance matrix)? | Determines whether Phase 1 of the plan is remediation or feature work |
| OQ-P02 | Do the 13 personas need real permission granularity, or are they content labels? | Persona breadth currently exceeds a 3-role model; affects PRD-FR-026 |
| OQ-P03 | Should tasks, watchlists, project evidence, and gis reports be tenant-visible? | Employee-departure data retention and admin duty of care |
| OQ-P04 | Is the feature registry's summary (34/23) or its rows (30/27) correct, and what is the status of the 240-file commit? | The registry is the stated source of truth for scope |
| OQ-P05 | Is any user meant to be in more than one tenant? | Blocks SC-06 and every rules design |
| OQ-P06 | What availability target and recovery objective does the owner accept? | Without it, no enterprise claim or incident posture exists |
| OQ-P07 | Are Deeds Office / sectional-title data paths licensable (OQ-001, OQ-002)? | Two advertised capabilities depend on it |
| OQ-P08 | Which support matrix of browsers/devices is promised? | PRD-NFR-014 |
| OQ-P09 | Is `POST /api/admin/bootstrap`, `/api/auth/seed-if-empty`, or `/api/dev-login` environment-gated? | A single answer changes the security sequence |

## 25. Product Requirement Traceability Matrix

Actors: G guest · AU authenticated standard_user · TA tenant_admin · SA super_admin.
Phase numbers refer to [06 §8](./06-IMPLEMENTATION-PLAN.md).

| Requirement | Actor | Flow | Technical | Data | Phase |
|---|---|---|---|---|---|
| PRD-FR-001/002/004/039 | G, AU | FLOW-001, FLOW-002 | TRD-SEC-001, TRD-INT-006 | DB-ENT-001/002 | 1 |
| PRD-FR-003/027 | SA | FLOW-003, FLOW-015 | TRD-SEC-003 | DB-ENT-005..009 | 3 |
| PRD-FR-005/026/022 | TA | FLOW-012 | TRD-SEC-003 | DB-ENT-006/027 | 3 |
| PRD-FR-006 | SA | FLOW-013 | TRD-SEC-006 | DB-ENT-034 | 3 |
| PRD-FR-007/008 | G, AU | FLOW-001, FLOW-005 | TRD-INT-001, TRD-PERF-002 | DB-ENT-020, 102..104 | 2 |
| PRD-FR-009/014 | AU | FLOW-006 | TRD-PERF-003, TRD-ARCH-002 | DB-ENT-012/013 | 5 |
| PRD-FR-010/011/040 | AU | FLOW-007 | TRD-ARCH-003 | DB-ENT-202 (P), PropertyDetail | **1** |
| PRD-FR-012/013/017/019 | AU | FLOW-008, FLOW-011 | TRD-ARCH-003 | DB-ENT-011/016/017/031..033 | 4 |
| PRD-FR-015/016/035/036 | AU | FLOW-004 | TRD-PERF-004 | DB-ENT-003/004/010/014/015/018 | 4 |
| PRD-FR-018/025 | AU | FLOW-009, FLOW-010 | TRD-INT-004, TRD-INT-005 | DB-ENT-029 | 5 |
| PRD-FR-020/021 | AU, external | FLOW-014 | TRD-INT-002, TRD-SEC-005 | DB-ENT-027/028 | 6 |
| PRD-FR-023/024 | TA, AU | FLOW-016 | TRD-INT-007, TRD-SEC-004 | DB-ENT-023/024 | 5 |
| PRD-FR-028 | AU | all analysis flows | TRD-SEC-007 | DB-ENT-025, 204 (P) | **1** |
| PRD-FR-029/037 | AU, G | FLOW-017 | TRD-OBS-001..003 | DB-ENT-037 | 2 |
| PRD-FR-030/031/032 | AU | FLOW-018 | TRD-ARCH-004 | DB-ENT-030 | 7 |
| PRD-FR-033/034 | AU | FLOW-019 | TRD-PERF-005 | geom caches | 7 |
| PRD-FR-038 | AU, TA | FLOW-012 | TRD-SEC-008 | consent state | 2 |
| PRD-NFR-002 / -003 | all | FLOW-020 | TRD-A11Y-001..003 | — | 2, 8 |
| PRD-NFR-005 | all | every flow | TRD-SEC-001..009 | [05 §14](./05-BACKEND-SCHEMA.md) | **1** |
| PRD-BR-002 / -008 | — | FLOW-007 | TRD-ARCH-003 | DB-CON-009 | **1** |
