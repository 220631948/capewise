<!--
FILE: docs/specifications/06-IMPLEMENTATION-PLAN.md
PURPOSE: The delivery layer of the CapeWise specification spine — the dependency-aware, safest
  sequence that moves the repository from its verified current state to the documented target state.
LAST-VERIFIED: 2026-10-07 against the other five specification documents, plus server.ts, src/App.tsx,
  firestore.rules, src/db/*, package.json scripts, .github/workflows/ci.yml, and the debt registers in
  docs/ai/spatial-compliance-matrix.md and docs/engineering/domains/*.
CHANGE NOTES:
  - 2026-10-28: Extended §19 with a source-backed debt sequence; no statutory or deployment approval is implied.
  - 2026-10-13 (PBI-014 only, QDR-025): appended conditional IMP-016 execution amendment; retained IMP-012 dependency and original historical task census. ADR-005 Proposed; no product execution authorized.
  - First version. Owns IMP-* identifiers; honours the IMP numbers already cited by
    05-BACKEND-SCHEMA.md section 24 (IMP-002/003/004/010..019) rather than renumbering them.
  - Phase numbers 1..7 are the same phases used in 01-PRODUCT-REQUIREMENTS.md section 25 and
    03-APP-FLOW.md section 20.
-->

# Capewise Implementation Plan

## Document Control

| Field | Value |
|---|---|
| Status | Draft for owner decision. Priorities are argued from evidence; nothing here is started work |
| Version | 0.1 |
| Audience | Delivery lead, engineers (any layer), QA, security reviewer, the product owner, coding agents |
| Last updated | 2026-10-07 (Africa/Johannesburg) |
| Related documents | [01 PRD](./01-PRODUCT-REQUIREMENTS.md) · [02 Technical Requirements](./02-TECHNICAL-REQUIREMENTS.md) · [03 App Flow](./03-APP-FLOW.md) · [04 Design Brief](./04-DESIGN-BRIEF.md) · [05 Backend Schema](./05-BACKEND-SCHEMA.md) |

## 1. Executive Summary

CapeWise is not a prototype. It is a working multi-tenant GIS workstation with 45 mounted screens, 99
API endpoints, a framework-free agent runtime and a real deployment pipeline — and it has four
problems that no new feature should be built on top of:

1. **Authorization is enforced in the wrong place.** `/api/onboard` lets any signed-in caller pick
   their own `tenantId` and, on a fresh account, their own `tenant_admin` role
   (`server.ts:7011`), while admin routes carry no role guard. The enforcement triangle the repo's own
   handbook mandates is broken at the server, not at the rules.
2. **The product sometimes asserts facts it does not have.** Five documented code paths substitute a
   statutory-looking default for missing data (zoning `SR1`, area `500`, valuation `R2,100,000`,
   `status: 'statutory_verified'`, and a fabricated fallback parcel). This is a trust defect, not a
   data-quality nit, because the product's category claim is evidence-led analysis.
3. **Half the trust machinery is decorative.** Budget enforcement costs 0 cents per tool, the SSE
   resume buffer is built and unused, the PostGIS layer is defined but never applied, and three admin
   screens render fabricated rows on read failure.
4. **There is no accessibility or security gate in CI**, while a measured 1.00:1 contrast failure and
   nine other AA failures sit in the design system.

The plan therefore spends its first two phases on authorization, truthfulness of displayed data, and
gates — before any new capability. Phases 3–7 then consolidate tenancy administration, work objects,
spatial/analysis depth, the agent surface, and the planning/3D frontier. 24 implementation items
(`IMP-001..024`) carry the work; the recommended first task is `IMP-001`.

**Constraint that shapes everything**: the Express host is a single 8,060-line `server.ts` on Azure
App Service with no staging separation evident in the repo, and deploying is a manual two-artefact
operation ([02 §27](./02-TECHNICAL-REQUIREMENTS.md)). Every phase must therefore be independently
shippable and independently revertible — which is why `IMP-001` builds the gate before anyone edits
the routes.

## 2. Current Baseline

What already works and must be protected, stated as facts:

| Area | Working today | Evidence |
|---|---|---|
| Static app | Production SPA builds and deploys; route-level code splitting; three bundles > 600 kB but the app loads | `npm run build`, `firebase.json`, [02 §27](./02-TECHNICAL-REQUIREMENTS.md) |
| API host | One Express 5 process serving 99 endpoints on Azure with `/api/health` and a smoke probe | `server.ts`, `npm run smoke` |
| Identity | Firebase Auth email/password + Google, claims-first server resolver, custom-token session swap | `AuthContext.tsx:221-288`, `server.ts:394-478` |
| Tenancy | 38 Firestore collections with claim-derived rules, including a real anti-self-escalation denylist | `firestore.rules:82-186,202-227` |
| Spatial core | 59-entry layer registry, EPSG:4326 interchange, Turf computation, DMS2015 massing engine, geodesic buffers | `mapLayerRegistry.ts`, `SpatialComputationService.ts`, `ZoningEnvelopeMassingService.ts` |
| Data sources | CoCT ArcGIS via `/api/proxy`, WCGP cadastre tiles, OSM/Overpass, STAC Sentinel-2, Algolia | `cctOpenDataClient.ts`, `/api/tiles/*`, agent tools |
| Storage | Azure Blob direct-to-blob uploads with server-minted, prefix-confined SAS | `/api/storage/azure/sas` |
| AI | Dual-path Gemini (server proxy + Firebase AI Logic), agent-core loop with 15 tools, evidence tiers, outbound MCP | `docs/ai/gemini-integration.md`, `src/agent-core`, `src/mcp` |
| Quality | 40-check regression suite wired into CI; gitleaks; CodeQL; Lighthouse CI; Playwright specs | `.github/workflows/ci.yml:87-96`, `capewise-quality.regression.test.ts` |
| Disclosure discipline | Several screens label fixtures honestly (`DealsPage` banner, `AreaIndexPage` empty state, `NeighborhoodProfile` fixture notice) | [03 §9](./03-APP-FLOW.md) |

## 3. Target State

The state this plan is driving toward, expressed as observable properties rather than features:

1. **One authorization answer per question.** A single route table maps each endpoint to
   `public | authenticated | tenant-scoped | admin`, enforced by middleware, with a test that fails if
   a route is added without a classification.
2. **Every number on screen is attributable.** No statutory field is defaulted; missing data renders as
   `UNAVAILABLE` with source and date; synthetic records never enter a live result list.
3. **Governance machinery is real or removed.** Budgets cost something, the SSE buffer is consumed, the
   audit trail is readable, the PostGIS layer is either applied or retired.
4. **The design system is enforced, not documented.** Contrast pairs pass in both themes, the ten
   required UI states have components, and CI fails on an AA regression.
5. **A new contributor can be productive in one day** with the phantom commands removed, one ESLint
   config, and a working `npm run dev` + emulator path ([02 §25/§30](./02-TECHNICAL-REQUIREMENTS.md)).
6. **Feature work continues**, but on that foundation: dossier sealing, tenant-scoped tiles, agent
   cost control, and the planning frontiers.

## 4. Gap Analysis

| Area | Current | Target | Gap | Priority |
|---|---|---|---|---|
| Endpoint authorization | **28 of 99** endpoint paths inline-guarded; **71** with no registration-level check (corrected from "31 / 63", which mixed the 105-path-pattern count against the 99-unique-path denominator — see [02 §12.1](./02-TECHNICAL-REQUIREMENTS.md); the handler-level split is **UNRESOLVED** and is exactly what `IMP-001` must settle); admin routes unguarded at route level | Every mutating or cost-bearing endpoint authenticated; admin classified | Route table + middleware + parity test | **P0** |
| Tenant claim minting | `/api/onboard` accepts arbitrary `tenantId`, role fallback `tenant_admin` | Membership or invitation proof required; role allowlist excludes self-granted privilege | Server change + migration of existing members | **P0** |
| Statutory defaults | 5 fabricated/default paths | Absence rendered as absence | Source fixes + provenance contract | **P0** |
| CRS correctness | `reprojectLoToWgs84` mirrored-longitude defect; `proj4` absent | Verified transform with a fixture test | Math + test | **P0** |
| Secrets hygiene | Client-bundled admin emails; committed email/UID fixtures; an email-based client privilege path | No identity data in the bundle; claims only | Client + config change | **P0** |
| MCP boundary | Optional credentials outside production; key accepted in a query string; no tenant scoping | Authenticated, tenant-scoped, no credential in URLs | Server change | **P0** |
| Rate-factor single source | 4 inline copies in `server.ts`, 3 in `LiveMvpGisCard`, 1 in SQL | `coctFY2025()` only | Refactor + lint rule | P1 |
| Auditability | `impersonation_logs` unreadable; UI fabricates rows; `ipAddress` hardcoded | Readable, server-written, append-only | Rules + service | P1 |
| PostGIS layer | DDL present, never applied; no migrations directory | Applied deliberately or retired | Decision + migration tooling | P1 |
| Dual-store writes | Firestore + Postgres for notes/observations/leads, non-atomic delete | One authoritative store per entity (SC-01) | Schema + API change | P1 |
| UI states | 3 of 10 required states adopted; no Forbidden/Unauthorized/Slow | All ten explicit | Components + rollout | P1 |
| Contrast | 10 measured failures incl. a 1.00:1 dark-mode case | ≥4.5:1 everywhere, both themes | Token change + guard fix | P1 |
| Forms a11y | `aria-required` 0, `aria-invalid` 1 | Labelled, invalid-announced, error summary | Pattern + sweep | P1 |
| CI gates | No a11y gate, no API contract test, no authz-parity test | Gates per §15 | Workflow edits | P1 |
| Dead scaffolding | 19 unused primitives, 6 unwired map modules (**UNRESOLVED** — only the 4 zone files at `src/pages/app/map/*.tsx` are enumerable; see §10 `IMP-024`, which names `MapContainer` and `spatialWorkerBridge` but no sixth item), **1,214** orphan map-zone lines (corrected from 1,014; `wc -l src/pages/app/map/*.tsx` = 339+167+310+398, FACT 2026-10-08), `pmtiles://` unused, `deck.gl`/`pdfmake`/`cobe`/`proj4` phantom deps in docs (all four verified absent from `package.json`) | Either wired or removed with a note | Decisions, small diffs | P2 |
| Metrics | No product KPIs anywhere | A minimum set with owners | Analytics + reporting | P2 |
| Server file size | `server.ts` 8,060 L; `dist/server.cjs` 21 MB | Modular route files | Incremental extraction | P2 |

## 5. Delivery Principles

1. **Characterization before change.** Before altering a route, record what it does today. Several
   endpoints are load-bearing in undocumented ways; the audit trail must show the previous behaviour.
2. **Gate first, then fix.** Anything that could regress silently gets an automated check *before* the
   change, so "fixed" means "the test that used to fail now passes".
3. **Small reversible changes.** One route family, one component, one schema table per change. Trunk is
   `master`; short-lived `fix/*` and `feat/*` branches, rebased, gated, merged.
4. **Contracts before consumers.** Define the provenance shape and the authorization classification
   before screens adopt them ([02 §12](./02-TECHNICAL-REQUIREMENTS.md), [05 §8](./05-BACKEND-SCHEMA.md)).
5. **Schema changes before dependent features; never speculative.** No new table arrives without a
   screen or endpoint that needs it in the same phase.
6. **Truth over completeness.** Where a capability is decorative (budget, resume, audit), the honest
   options are *make it real* or *remove it* — not document it as working.
7. **Maintain working software between phases.** The deployed app must remain demoable after every
   merged change; nothing requires a coordinated big-bang release.
8. **Avoid speculative infrastructure.** No queue, no Cloud Run, no new paid feed, no second server
   unless a requirement in [01](./01-PRODUCT-REQUIREMENTS.md) cannot be met without it — consistent with
   the repo's own anti-scope (no Esri dependency, no Blaze upgrade).
9. **Do not widen scope while fixing.** AGENTS.md §9's required/recommended/opportunistic split is the
   working rule; the register in §19 is where opportunistic findings land instead.
10. **Every task ends with the gate output pasted**, and with an explicit statement of what could not
    be verified and why.

## 6. Priority Model

| Priority | Meaning in this repo | Why these items qualify |
|---|---|---|
| **P0** | Broken security boundary, a correctness defect that presents false information as statutory, or data exposure | `/api/onboard` minting, unauthorized mutating endpoints, synthetic parcel/valuation defaults, the Lo19 transform, secret-bearing client code, MCP credential policy |
| **P1** | Required for the documented product promise, or prevents inevitable regression | Rate-factor single source, audit readability, ten UI states, contrast AA, forms a11y, CI gates, single-store writes, provenance on exports |
| **P2** | Important improvement with no correctness exposure | Dead-code decisions, PostGIS activation, `server.ts` modularisation, panel token cleanup, offline tile cache |
| **P3** | Enhancement / frontier, valuable but not blocking | Areas dataset wiring, 3D oblique, shared package extraction, KPI dashboards |

Priority is assigned by consequence, not by effort: `IMP-001` (M) and `IMP-006` (XS) are both P0
because a small diff can close a boundary hole, while `IMP-024` (XL) is P2 because nothing is
incorrect without it.

## 7. Dependency Graph

```mermaid
flowchart TD
    A["IMP-001 route authorization table plus parity test"] --> B["IMP-002 close onboarding claim minting"]
    A --> C["IMP-003 gate dev and bootstrap endpoints"]
    B --> D["IMP-004 tenant membership records"]
    E["IMP-005 remove statutory defaults"] --> F["IMP-006 provenance contract in types"]
    F --> G["IMP-007 badge adoption on numeric surfaces"]
    H["IMP-008 Lo19 transform plus fixture test"] --> E
    I["IMP-009 secret hygiene and email privilege removal"] --> B
    A --> J["IMP-020 MCP and agent auth boundary"]
    G --> K["IMP-021 dossier seal plus export labelling"]
    L["IMP-010 preferences merge plus concurrency token"] --> M["IMP-011 project containers"]
    M --> N["IMP-012 drawings and annotations single store"]
    O["IMP-013 cadastral source of truth"] --> P["IMP-014 erfs index plus tile scoping"]
    P --> Q["IMP-015 imported layers chunked plus admin writes"]
    N --> R["IMP-016 deals transitions validated"]
    F --> S["IMP-017 ai_configurations governance"]
    T["IMP-018 jobs decided"] --> U["IMP-019 participatory moderation"]
    V["IMP-022 state components plus CI a11y gate"] --> W["IMP-023 contrast and motion fixes"]
    X["IMP-024 retire or activate dormant scaffolding"]
    J --> S
    K --> U
```

## 8. Implementation Phases

Seven phases. Numbering matches the `Phase` column in
[01 §25](./01-PRODUCT-REQUIREMENTS.md) and [03 §20](./03-APP-FLOW.md).

### Phase 1 — Truth and identity integrity

| Field | Content |
|---|---|
| Objective | No unauthorized privilege, no fabricated statutory fact, no secret in the client bundle |
| Preconditions | `IMP-001` characterization of all 99 endpoints; owner decision that self-service tenant attachment is a defect ([03 OQ-F04](./03-APP-FLOW.md)) |
| Requirements addressed | PRD-FR-001, -002, -004, -008, -010, -011, -028, -039, -040; PRD-BR-001..006 |
| Tasks | IMP-001, IMP-002, IMP-003, IMP-005, IMP-006, IMP-008, IMP-009 |
| Files / modules | `server.ts` (auth middleware + `/api/onboard`, `/api/register-tenant`, `/api/admin/*`), `src/server/authGuard.ts`, `src/App.tsx` route guards, `src/source_connectors/cctOpenDataClient.ts`, `src/services/planning/PlanningScreeningService.ts`, `src/utils/capeTownMunicipalSearch.ts`, `src/hooks/useErfSearch.ts`, `src/lib/adminEmails.ts`, `src/contexts/AuthContext.tsx`, `src/contexts/useProfile.ts`, `src/types/evidence.ts` (serialized edits — shared files) |
| Database changes | None required. `users/{uid}` and `user_profiles/{uid}` shapes unchanged; SC-04 (secret hygiene) is config, not schema |
| API changes | `POST /api/onboard` requires membership/invitation proof; role allowlist drops self-grantable privilege; `/api/admin/bootstrap` gated or removed; error contract `{code, message}` on 401/403 |
| UI changes | Absence rendered as `UNAVAILABLE`; no fabricated fallback parcel; synthetic records removed from live result lists; `Forbidden` state not yet required |
| Tests | New authz-parity test; CRS fixture test with known Hartebeesthoek94 Lo19 points; a rule that a `PropertyDetail` without a source cannot carry `status:'statutory_verified'`; existing `test:quality` must stay green |
| Documentation changes | [02 §12/§14](./02-TECHNICAL-REQUIREMENTS.md) endpoint table updated to the new guard matrix; `docs/engineering/domains/tenancy-and-authorization.md`; `FILE:` headers on every touched file |
| Risks | Breaking a working sign-up or tenant-switch path; existing members whose tenancy was self-declared will need backfill; guest map regressions |
| Exit criteria | Authz-parity test passes; a scripted attempt to self-mint `tenant_admin` returns 403 with evidence; no `0.0126`/`0.0063` outside `coctFY2025()`; gitleaks clean; browser pass confirms no fabricated parcel appears for an empty click |

### Phase 2 — Availability, guest safety and degraded honesty

| Field | Content |
|---|---|
| Objective | The public-first map is safe for guests and every degradation is visible |
| Preconditions | Phase 1 guard matrix |
| Requirements | PRD-FR-007, -029, -037, -038; PRD-NFR-004/005 |
| Tasks | IMP-001 follow-through on guest affordances, `IMP-010` (preferences), state components start (`IMP-022` partially) |
| Files / modules | `MapPage.tsx` (serialized), `useSavedMaps/useDrawings/useBookmarks/useAnnotations`, `ConnectionHealthContext.tsx`, `AppLayout.tsx`, `src/lib/safeFirestore.ts` |
| Database changes | Optional `userPreferences` optimistic-concurrency field (SC-02 adjacent) |
| API changes | `/api/health` unchanged; guest-visible read endpoints classified explicitly public |
| UI changes | Sign-in prompt on guest write; explicit offline/degraded banners; `'checking'` state assigned or removed; navigation affordance restored on map routes |
| Tests | Guest-write interception test; health-state transition test; Playwright route smoke for `/app/map` signed out |
| Documentation changes | [03 FLOW-001/004/017](./03-APP-FLOW.md) updated; [04 §18](./04-DESIGN-BRIEF.md) state table |
| Risks | The un-deployed 12-connector discovery layer and the four unwired map modules tempt scope creep — recorded in §19 instead |
| Exit criteria | A guest cannot trigger a failing write silently; the shell reports truthfully in offline, degraded and normal modes |

### Phase 3 — Tenancy and administration that actually works

| Field | Content |
|---|---|
| Objective | `tenant_admin` can administer; `standard_user` cannot reach admin surfaces; impersonation is auditable |
| Preconditions | Phase 1 claim rules |
| Requirements | PRD-FR-003, -005, -006, -022, -026, -027 |
| Tasks | `IMP-004` membership, `IMP-017` AI config governance, `IMP-020` MCP boundary, plus admin-screen authorization parity and role-vocabulary consolidation |
| Files / modules | `src/lib/tenancy.ts`, `Tenant{Users,AddUser,UserRole,Roles,RoleEdit,Permissions}Page.tsx`, `SuperAdmin*`, `WorkspacesPage.tsx`, `firestore.rules`, `CreateUserModal.tsx` (bearer token fix), `src/components/auth/RBACGuard.tsx` |
| Database changes | `tenants/{t}/members/{uid}` membership records (SC-02/SC-06 decision); audit entry schema (SC-08) |
| API changes | `/api/workspaces` must not enumerate all tenants publicly; `/api/admin/sync-user-roles` gains confirmation + audit; `impersonation_logs` readable by `super_admin` |
| UI changes | Real `Forbidden` screens; dead `canAdminister` guard replaced; four permission catalogues converge on `PERMISSION_LIST`; `BrowseMode` gating honest |
| Tests | Rule-level tenant isolation tests; role-vocabulary parity test; impersonation start/stop audit assertion |
| Documentation changes | [01 §16](./01-PRODUCT-REQUIREMENTS.md) capability matrix; [05 §14](./05-BACKEND-SCHEMA.md) data-layer authorization |
| Risks | Changing `firestore.rules` in production without emulator verification; members created under the current self-declaration model need migration |
| Exit criteria | A `standard_user` sees Forbidden on all 14 admin routes; a `tenant_admin` can invite and change roles end-to-end; impersonation leaves a readable server-side record |

### Phase 4 — Work objects consolidated

| Field | Content |
|---|---|
| Objective | One store per object, tenant-scoped, with tasks and notes reachable |
| Requirements | PRD-FR-012, -013, -015, -016, -017, -019, -035, -036 |
| Tasks | `IMP-010`, `IMP-011`, `IMP-012`, `IMP-016`, plus `/app/tasks` and `/app/compare` navigation, SC-01 (single authoritative store), SC-05 (provenance columns) |
| Files / modules | `src/db/operations.ts`, `useProjects/useTasks/useDrawings/useAnnotations/useBookmarks/useWatchlists`, `ProjectDetailPage.tsx` (fixture removal), `DealsPage.tsx`, `ComparePage.tsx`, `LibraryPage.tsx` |
| Database changes | Firestore as authoritative for notes/observations/leads; Postgres tables either deprecated or mirrored-with-transaction (SC-01); `tenantId` added to work objects lacking it (DB-ENT-017/018); deal `stageHistory` validated |
| API changes | `/api/db/*` routes retired or made transactional; deal stage transitions validated server-side |
| UI changes | Fixtures replaced with real project/property binding; `?tab=` focus handling; N+1 bookmark upgrade batched |
| Tests | Dual-write atomicity test; deal-transition rejection; tenant isolation on tasks/watchlists |
| Documentation changes | [05 §9/§12](./05-BACKEND-SCHEMA.md) normalization and transaction sections; [03 §10](./03-APP-FLOW.md) CRUD table |
| Risks | Data migration on live tenant records; deleting the Postgres path breaks `ParcelDetailPage` tabs |
| Exit criteria | No object exists in two stores without a transaction; every work object carries a resolvable `tenantId` |

### Phase 5 — Spatial depth and defensible exports

| Field | Content |
|---|---|
| Objective | Spatial analysis scales; exports are evidence |
| Requirements | PRD-FR-009, -014, -018, -023, -024, -025 |
| Tasks | `IMP-013` cadastral source of truth, `IMP-014` indexes + tile scoping, `IMP-015` imported layers, `IMP-021` dossier seal |
| Files / modules | `spatialAnalysisBus.ts`, `useSpatialToolController.ts`, `DrawControl.tsx`, `cadastreHydrationWorker.ts`, `spatialWorkerBridge.ts`, `ExportDataModal.tsx`, `utils/geoExport.ts`, `dossierPdfService.ts`, `/api/tiles/*` |
| Database changes | `property_data` / `erfs` indexing plan (DB-IDX), `imported_geojson` chunking, `gis_reports` hash column |
| API changes | Tenant scoping on `/api/tiles/:layerId/*`; `compute_buffer` server path decided; KML writer escapes content; `/api/valuation/*` authenticated |
| UI changes | Worker path wired so heavy Turf work leaves the main thread; export shows what is empty and why; fabricated `active-layers` export removed |
| Tests | Buffer correctness against a known geodesic distance; export round-trip parse; tile cache-key includes tenant |
| Documentation changes | [02 §19](./02-TECHNICAL-REQUIREMENTS.md) performance; [05 §10](./05-BACKEND-SCHEMA.md) index strategy |
| Risks | Tile scoping adds latency and breaks the guest map if the public cadastre is conflated with tenant layers |
| Exit criteria | A dossier produced by CapeWise can be re-verified from its own content hash; no tenant layer is served from a public cache |

### Phase 6 — Agent surface governed

| Field | Content |
|---|---|
| Objective | The agent is honest about cost, evidence and access |
| Requirements | PRD-FR-020, -021, -022, -028 |
| Tasks | `IMP-020`, `IMP-017`, plus real budgets and SSE resume wiring |
| Files / modules | `src/agent-core/{loop,BudgetGovernor,dagValidator}.ts`, `tools/registry.ts`, `UnifiedIntelligenceRail.tsx`, `/api/agent/*`, `src/mcp/*` |
| Database changes | `ai_configurations` per-tenant scoping; `jobs` records for long runs (or removal) |
| API changes | `requireAuth` on `/api/agent/run` and `/stream`; MCP: mandatory credential, header-only, tenant-scoped tools, no raw upstream error leakage |
| UI changes | Wire `Last-Event-ID` resume to the existing server buffer; per-step status announcements; evidence tier rendered on every numeric claim |
| Tests | D9 assertion — a numeric answer without evidence is rejected; budget trip test; MCP unauthenticated request test |
| Documentation changes | [03 FLOW-014](./03-APP-FLOW.md); `docs/engineering/domains/agent-core.md` tool list pointer |
| Risks | Cost estimates for third-party sources are unknown; a wrong budget can strand answers — degrade with badges rather than truncate |
| Exit criteria | No MCP request succeeds without a verified identity; every agent number carries a tier |

### Phase 7 — Planning frontiers (only after 1–6)

| Field | Content |
|---|---|
| Objective | Planning and 3D surfaces become real data rather than demonstrations |
| Requirements | PRD-FR-010, -030, -031, -032, -033, -034 |
| Tasks | `IMP-018`, `IMP-019`, plus wizard persistence, heritage geometry, areas dataset, 2D degradation for 3D |
| Files / modules | `RezoningWizard.tsx`, `HeritagePage.tsx`, `PlanningPage.tsx`, `AreaIndexPage/Page.tsx`, `Map3DPage.tsx`, `CoreMapViewer.tsx`, `offlineCadastreService.ts` |
| Database changes | Wizard submission records; `participatory_submissions` moderation; optional PostGIS activation (SC-07) |
| API changes | Wizard export endpoint; heritage screening using real HPOZ geometry; `/api/recompute-tiles` tenant-scoped |
| UI changes | Step 6 exists or the copy says five steps; "Complete & Export" writes; SA map barrier decided or removed; missing Google key degrades to 2D with an explanation |
| Tests | Wizard round-trip; heritage fixture replaced with geometry test; offline cache labelled |
| Documentation changes | [01 §11](./01-PRODUCT-REQUIREMENTS.md) scope table; `docs/product/feature-registry.md` statuses |
| Risks | These are the surfaces most likely to require new data provisioning (a paid-feed decision, currently out of scope) |
| Exit criteria | No planning screen claims an action it did not perform |

## 9. Work Breakdown Structure

`IMP-002/003/004` and `IMP-010..IMP-019` are the identifiers already cited in
[05 §24](./05-BACKEND-SCHEMA.md); they are defined here with the same meaning. Complexity is
XS/S/M/L/XL, deliberately without hours — the repo contains no velocity evidence, so a time estimate
here would be invented.

| ID | Title | Pri | Depends on | PRD / FLOW | TRD | Schema | Likely code areas | Cx | Acceptance criteria (observable) | Required tests | Risk |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **IMP-001** | Route authorization table + parity gate | P0 | — | FR-001/002/021/027 · FLOW-001/002/014/015 | TRD-SEC-001/003 | — | `server.ts`, `src/server/authGuard.ts`, new `scripts/qa/verify-route-auth.mjs`, `ci.yml` | M | Every one of the 99 endpoints is classified `public/authenticated/tenant/admin`; CI fails on an unclassified new route; the 63 currently-unguarded mutating or cost-bearing endpoints are resolved or explicitly justified | Parity script + targeted 401/403 supertest cases | Breaking an undocumented client that relies on an open endpoint |
| **IMP-002** | Stop self-service privilege and tenant retargeting | P0 | IMP-001 | FR-002/003/005 · FLOW-002/003/012 | TRD-SEC-001/002/003 | DB-ENT-001/002 | `server.ts:6984-7080`, `:5825-5866`, `OnboardPage.tsx` | M | A fresh account cannot obtain `tenant_admin` by request body; joining a tenant requires a membership record or invite; scripted exploit returns 403 with evidence in CI | Rule + endpoint integration tests, both auth paths | Existing members were created under the permissive model — needs backfill |
| **IMP-003** | Gate dev, bootstrap and seed endpoints; strip identity data from the bundle | P0 | IMP-001 | FR-001/039 · FLOW-002/007 | TRD-SEC-001/009 | — | `server.ts:2851-2925,3281`, `src/lib/adminEmails.ts`, `AuthContext.tsx:386`, `useProfile.ts:108-201`, `ImpersonationLogsPage.tsx:70-73` | M | Bootstrap requires a provisioned secret and is rate-limited, or is removed; no client bundle contains email addresses or UIDs; `isSuperAdmin` no longer consults email; committed personal address removed and flagged | gitleaks; bundle grep; email-privilege lint | Loss of a convenience dev login path — replace with an explicit, guarded dev route |
| **IMP-004** | Tenant membership records and `owner/admin` vocabulary retirement | P0 | IMP-002 | FR-003/005/026 · FLOW-003/012/013 | TRD-SEC-003 | DB-ENT-005..010 + new `members` | `src/lib/tenancy.ts`, `firestore.rules`, tenant pages | L | `isTenantMember` derives from a membership doc, not a self-declared claim; a real `tenant_admin` can invite, edit roles and remove members; no screen compares against `owner`/`admin`/`superadmin` | Tenant isolation + role parity tests | Data migration across live tenants |
| **IMP-005** | Remove fabricated statutory defaults | P0 | — | FR-008/010/011 · FLOW-005/007 | TRD-SEC-007, TRD-ARCH-003 | DB-ENT-020 | `PlanningScreeningService.ts:128-132,163`, `cctOpenDataClient.ts:591-716,759-775`, `capeTownMunicipalSearch.ts:293`, `useErfSearch.ts:150,371,396`, `types/domain.ts:310-320` | L | A parcel click with no source returns "no cadastral record", never a synthetic erf; zoning/area/valuation absence renders `UNAVAILABLE`; no `statutory_verified` label without a source; SG26 codes cannot collide | New regression checks inside `capewise-quality.regression.test.ts` | Some screens assume a non-null record — must handle null |
| **IMP-006** | Provenance contract in types | P0 | IMP-005 | FR-028 · all analysis flows | TRD-INT-003, TRD-SEC-007 | DB-ENT-025/204 (P) | `src/types/evidence.ts` (serialized), `ProvenanceCard`, `SourceBadge` | S | Every numeric field carries `sourceId`, `retrievedAt`, `tier`, `status` in the type; TS cannot construct a figure without them | Type-level test + existing suite | `evidence.ts` is a shared file — serialized edits only |
| **IMP-007** | Rate-factor single source | P0 | — | FR-011 · FLOW-007 | TRD-ARCH-003 | DB-ENT-202 (P) | `server.ts` four sites, `LiveMvpGisCard.tsx` | S | `0.0126` and `0.0063` appear only in `coctFY2025()` and the FY band sets; a lint rule forbids the literal elsewhere | Lint rule + rate parity test | SQL mirror retired 2026-10-28; only the TS sites remain |
| **IMP-008** | CRS correctness for Lo19 / SG26 | P0 | — | FR-008 · FLOW-005 | TRD-INT-001 | DB-ENT-020 | `cctOpenDataClient.ts:143-184`, `coordinateTransformService.ts` | M | Two known reference points transform within tolerance; invalid output raises rather than returning a fixed coordinate; `proj4` added *or* the series expansion is proven by test | Fixture test with published control points | Choice of dependency vs. verified math — decide explicitly |
| **IMP-009** | Guest write safety | P1 | IMP-001 | FR-007/014 · FLOW-001 | TRD-SEC-001 | — | `MapPage.tsx`, the five save hooks | M | A signed-out user pressing save/bookmark sees a sign-in prompt preserving selection; no console error and no silent no-op | Playwright guest case | `MapPage.tsx` is 7,210 lines (corrected from 7,183; FACT 2026-10-08 `wc -l src/pages/app/MapPage.tsx`) — high merge-conflict risk |
| **IMP-010** | Preferences: merge six writers, add concurrency guard | P1 | — | FR-015/016/035/036 · FLOW-004 | TRD-PERF-004 | DB-ENT-003/004 | `MapPage.tsx:2149-2308`, `EnvironmentalContext.tsx:97-105`, `useLayerPreferences.ts` | M | One writer per field; ≥2000 ms floor preserved; two sessions no longer clobber each other silently | Debounce floor test; conflict test | Behaviour change in persistence timing |
| **IMP-011** | Project containers real, fixtures out | P1 | IMP-006 | FR-013 · FLOW-011 | TRD-ARCH-002 | DB-ENT-011/025 | `ProjectDetailPage.tsx:207-214,542-546` | S | No screen writes evidence against `proj-default` or `wcgp-1029`; deleting a project reports what it orphans | Round-trip test | Fixture removal may break demo paths — flag before deploy |
| **IMP-012** | Single store for drawings/annotations/notes/observations/leads | P1 | IMP-004, SC-01 | FR-014/019 · FLOW-006/011 | TRD-ARCH-002/004 | DB-ENT-012/013/031..033, 102..104 | `src/db/operations.ts:259-271`, hooks | L | A delete cannot leave a ghost row; N+1 reads removed; `/api/db/*` retired or transactional | Atomicity + query-count test | Migration of dual-written records |
| **IMP-013** | Cadastral source of truth decision | P1 | — | FR-008/034 · FLOW-005/019 | TRD-INT-001 | DB-ENT-020/101 | `cctOpenDataClient.ts`, `offlineCadastreService.ts`, tile route | L | One documented authority for parcel identity; the offline cache is labelled cached with its age | Freshness test | Upstream quota exposure |
| **IMP-014** | Spatial indexes and tenant-scoped tiles | P1 | IMP-013 | FR-008/009 · FLOW-005/016 | TRD-PERF-001/003, TRD-SEC-004 | DB-IDX-001..010, DB-ENT-023 | `server.ts:4492-4737`, `operations.ts` | M | Tenant layers are not served from a public cache; index-before-query satisfied for the four live tables; the parcel-open query is not a sequential scan | EXPLAIN before/after captured; cache-key test | Latency change for guests |
| **IMP-015** | Import chunking and admin-only feature writes | P1 | IMP-014 | FR-023 · FLOW-016 | TRD-SEC-004 | DB-ENT-023/024 | upload UI, `imported_geojson` routes | M | A large import shows progress and either fully succeeds or reports per-feature failure; partial layers are not rendered as complete | Chunk + failure injection test | Firestore write batching limits |
| **IMP-016** | Deal stage transitions validated server-side | P1 | IMP-012 | FR-012 · FLOW-008 | TRD-ARCH-003 | DB-ENT-016, DB-CON | `useDeals.ts:161`, `DealsPage.tsx` | S | An illegal transition is rejected; `tenantId` is never defaulted to `tenant_companya`; `stageHistory` is append-only | Transition test | Board UX must surface rejection |
| **IMP-017** | AI configuration governance per tenant | P1 | IMP-004 | FR-022/020 · FLOW-012/014 | TRD-INT-002, TRD-SEC-005 | DB-ENT-027 | `server.ts` AI routes, `ai_configurations` rules | S | A tenant admin sets model/limits that the server actually applies; writes are admin-only; reads no longer open to every member | Config enforcement test | Ties to D5/D9 evidence rules |
| **IMP-018** | Decide jobs: execute or delete | P2 | — | FR-025/029 · FLOW-017 | TRD-REL-002 | DB-ENT-028 | `src/jobs`, `jobs/{jobId}` routes | M | Either a job is run by something and its state transitions are visible, or the collection and routes are removed with a note | State transition test or a deletion diff | Silent feature loss if removed without owner sign-off |
| **IMP-019** | Participatory submissions moderation | P2 | IMP-004 | FR-030 · FLOW-018 | TRD-SEC-004 | DB-ENT-030 | planning submission routes | S | A submission is tenant-scoped, moderator-approved, and never auto-published | Moderation test | Public-facing exposure requires content policy |
| **IMP-020** | Agent and MCP boundary: identity, tenant scope, real budget, SSE resume | P0 | IMP-001 | FR-020/021 · FLOW-014 | TRD-SEC-005/007, TRD-INT-002 | DB-ENT-027/028 | `src/mcp/*`, `server.ts:5134-5218,4919,5106`, `UnifiedIntelligenceRail.tsx:213-317`, `BudgetGovernor.ts` | L | No MCP request succeeds without a verified identity; no credential accepted in a URL; tool results are tenant-scoped; budgets carry non-zero costs or the estimator is removed; a dropped stream resumes via `Last-Event-ID` | Auth matrix + D9 numeric-without-evidence test | Third-party cost data may be genuinely unknown |
| **IMP-021** | Export honesty and dossier seal | P1 | IMP-006 | FR-025/028 · FLOW-010 | TRD-INT-005 | DB-ENT-029/204 (P) | `ExportDataModal.tsx:157-198`, `utils/geoExport.ts:107`, `dossierPdfService.ts` | M | No fabricated feature in an export; KML escapes content; a dossier carries a content hash that re-verifies | Round-trip parse + hash verify | PDF layer uses `pdf-lib` — do not document `pdfmake` |
| **IMP-022** | Ten UI states: `Forbidden`, `Unauthorized`, `Slow`, shared `LoadingFallback`, `NotFound` | P1 | — | FR-029/037 · FLOW-015/017/020 | TRD-A11Y-001/002 | — | new `ui/` components, `App.tsx:299`, admin screens | M | All ten states have a component and are used on every `/app/*` screen; unknown `/app/*` stays inside the shell | axe + component tests | Adds primitives to `index.css`/barrel (serialized) |
| **IMP-023** | Contrast and motion remediation | P1 | IMP-022 | NFR-002/003 | TRD-A11Y-003 | — | `index.css` (serialized), `ErrorState`, `Badge`, `Toast`, `Input`, `index.html` | M | The §11 measured pairs all ≥4.5:1 in both themes; the `bg-surface-950` inversion guard matches in a browser; CSS animations respect reduced motion | Contrast script + one axe run per theme | Landing look changes — owner sign-off expected |
| **IMP-024** | Retire or activate dormant scaffolding | P2 | — | FR-033/034 | TRD-ARCH-005 | DB-ENT-201..211 | `postgres-planning-schema.sql`, `pmtiles://` registration, `MapContainer`, `spatialWorkerBridge`, 4 zone files, 19 primitives, `docs` phantom deps | L | Each item is wired, archived with a reason, or documented as planned in one place; no doc claims a dependency that `package.json` lacks | `npm run build` + docs check | Deleting code someone intends to use — decide per item |

Three items deserve prose because a table row hides their difficulty:

- IMP-002 is the only change that can lock out legitimate users. Members created under the current
  permissive `/api/onboard` have claims pointing at tenants with no membership record. Sequence:
  backfill records for observed members *before* enforcing, then enforce. Ship behind a
  verification-then-block flag so the failure mode is observable, not silent.
- IMP-005 touches the deepest assumption in the app — that a record always exists. The quality
  suite partially guards it already (`:898` requires synthetic records to carry `status:'synthetic'`),
  so the fix is to honour the existing guard rather than invent a new one.
- IMP-020 requires knowing what things cost. If real per-tool costs cannot be established, the
  honest options are a step-count budget only (drop the money framing) or a documented estimate —
  never the current `costEstimateCent: 0` with a hardcoded 200-cent allowance.

## 10. Database Migration Sequence

Firestore has no migration tool; Postgres has `drizzle-kit` configured (`src/db/drizzle.config.ts`)
with `out: "./drizzle"` **and no `drizzle/` directory**, so nothing is versioned. The sequence below
assumes that gap is closed first.

| Step | Change | Mechanism | Order constraint | Rollback |
|---|---|---|---|---|
| M-0 | Establish a real migration workflow: generate and commit `drizzle/` snapshots; document `SQL_ADMIN_*` usage | `drizzle-kit` | Before any schema edit | Add the directory back to version control |
| M-1 | Additive columns only: `sourceId`, `retrievedAt`, `tier`, `status` on evidence-bearing docs; `version` on `evidence` (SC-05) | New collections/documents; Firestore is schemaless — enforce in code + rules | After IMP-006 types land | Fields are ignorable by old code |
| M-2 | Membership subcollection `tenants/{t}/members/{uid}` backfill, then enforce (SC-02/SC-06) | Script + `set` writes | After M-1, before IMP-004 enforcement | Stop enforcing; data remains harmless |
| M-3 | Postgres type and constraint work: `lat`/`lng` text → `numeric(9,6)/(8,6)` with CHECK; risk/interest enums (SC-03, DB-ENT-103) | `drizzle-kit` migration | After M-0; requires a maintenance window | Reverse migration drops the column type |
| M-4 | Single-store migration for notes/observations/leads (SC-01) | Copy → dual-read → cut over | After M-3 | Re-point reads to Firestore |
| M-5 | PostGIS: activate deliberately (apply DDL, add loader, wire one function) **or** retire the file (SC-07) | `drizzle-kit push` or delete + docs | Independent decision, after M-0 | Drop schema if activated |
| M-6 | Indexes (DB-IDX-001..010) | Migrations + a Firestore composite-index checklist | After the query it serves exists | Drop index |

**Rule:** no step ships without a written reverse step, and M-2/M-3 are the only destructive-capable
steps — both are additive-by-default with the destructive half deferred to a follow-up.

## 11. API Implementation Sequence

| Order | Change | Endpoints | Guard change | Notes |
|---|---|---|---|---|
| 1 | Classification pass, no behaviour change | all 99 | annotate only | Output is the authz table + parity script |
| 2 | Close privilege minting | `POST /api/onboard`, `/api/register-tenant`, `/api/invite/validate` | + membership/role rules | Backfill first |
| 3 | Gate dev/bootstrap/seed | `/api/admin/bootstrap`, `/api/auth/seed-if-empty`, dev-login family | + env gate or removal | Never in production builds |
| 4 | Authenticate cost-bearing reads | `/api/agent/*`, `/api/analytics/*`, `/api/valuation/*`, `/api/planning/*` remainder | `requireAuth` | Keep the public cadastre tile path public and explicit |
| 5 | Tenant scope | `/api/tiles/:layerId/*`, `/api/workspaces`, `/api/places/*` (`x-tenant-id` override) | scope from claims, not headers | Removes the header-controlled tenancy path |
| 6 | MCP contract | `/api/mcp/sse`, `/messages`, `/message` | mandatory bearer or header key, no query-string key | Also: no raw upstream error text |
| 7 | Transactional writes | `/api/db/{entity}` | single authoritative store | Retire or wrap in a transaction |
| 8 | Error contract | all | `{code, message}` + user-safe text | AGENTS.md §J |

## 12. Frontend Implementation Sequence

1. **Guards first** (`IMP-001/002` surface): route-level role guard for admin families, real
   `Forbidden`, and removal of the `capewise_force_bypass_errors` path in production builds.
2. **Shared primitives** (`IMP-022`): one `LoadingFallback`, `Forbidden`, `Unauthorized`, `Slow`,
   `NotFound`; adopt `Tabs`/`Table`/`Label` instead of hand-rolled equivalents.
3. **Provenance adoption** (`IMP-006/021`): badges on every numeric surface, absence states everywhere.
4. **Write-path truthfulness** (`IMP-009/011/012/016`): no success toast for a failed write; fixture
   bindings removed.
5. **Navigation integrity** (`IMP-001` follow-on): fix `/app/appeals` and `/app/projects/new`, link
   `/app/tasks`, wire or remove `Breadcrumb`, restore map-route navigation.
6. **Spatial depth** (`IMP-014/015`): wire the worker bridge or delete it; chunk imports.
7. **Agent UI** (`IMP-020`): resume, per-step status, evidence tier display.

## 13. UX Remediation Sequence

| Order | Item | IDs | Depends on |
|---|---|---|---|
| 1 | Fix the dark-mode inversion guard and re-measure all pairs | UX-109, UX-108 | — |
| 2 | Contrast + `--state-*-subtle` tokens; 44 px toast close | UX-108, UX-110 | 1 |
| 3 | Forms a11y: `aria-required`, `aria-invalid`, `aria-describedby`, error summary, submit states | UX-120..124 | — |
| 4 | State components adopted on all `/app/*` screens | UX-012, UX-128 | 3 |
| 5 | Replace hand-rolled overlays with Radix-based primitives | UX-102, §19 | — |
| 6 | Tab semantics on the four tab strips; adopt `Tabs` | UX-125 | 5 |
| 7 | Single focus convention; one theme control | UX-004, UX-113 | — |
| 8 | Reduced motion across CSS and one motion package | UX-013 | 2 |
| 9 | Self-host fonts; fix brand/manifest colour contradictions; add the social image | §10, UX-D11/12 | — |
| 10 | Non-colour redundancy for choropleths (legend + labels) | UX-010, UX-110 | 2 |

## 14. Security Hardening Sequence

Ordered so that each step is verifiable by a test rather than a review:

1. IMP-001 classification + parity gate (nothing else is trustworthy until this exists).
2. IMP-002 privilege/tenancy minting closed, backfill first.
3. IMP-003 dev/bootstrap/seed endpoints removed from production reachability.
4. IMP-009 (bundle) — identity data and admin email allowlists out of client code; client role
   derivation from claims only; personal address removed from committed fixtures. **A security issue
   exists in the repository today** because identity strings and a backdoor invite-code pattern are
   committed in source — remediation is the deletion and rotation of those values, not their
   reproduction here.
5. IMP-020 MCP authentication and tenant scoping; no credential in URLs; no upstream error leakage.
6. Tenant scoping on tiles and cache keys (`IMP-014`) — closes cross-tenant leakage through a public
   cache.
7. Rules hardening: pin `roles[]`/`superadmin`/`crudPermissions` on self-update or delete them; add a
   `super_admin` read rule for `impersonation_logs`; decide whether tenant `auditLogs` may be
   created by any member (SC-08).
8. Transport and headers: security headers on the Express host, CORS origin list reviewed, `Server`
   header suppressed ([02 §18](./02-TECHNICAL-REQUIREMENTS.md), TRD-SEC-009).
9. Client bypass flags restricted to explicit development builds.
10. PII: `scrubParcelData` asserted on every LLM payload path; leads' client PII classification
    enforced ([05 §15](./05-BACKEND-SCHEMA.md)).

## 15. Testing Plan

Gates adapted to this repo's reality — `npm test` does not exist, the wired suite is `test:quality`,
and Playwright specs live in `e2e-verification/`.

| Gate | Command | Current state | Required addition |
|---|---|---|---|
| G1 Static analysis | `npx eslint "src/" --quiet`, `npx tsc --noEmit` | In CI | One config file (retire `eslint.config.ts` or explain it); add token rules (no raw hex for surfaces, no `0.0126`) |
| G2 Quality regression | `npm run test:quality` | In CI, 40 checks | Provenance and no-default assertions (IMP-005) |
| G3 Build | `npm run build` | In CI | Bundle-size budget check on `vendor-gis`/`MapPage` |
| G4 Authorization parity | new `scripts/qa/verify-route-auth.mjs` | **Does not exist** | Fails on an unclassified route or a removed guard |
| G5 Rule / tenant isolation | new emulator suite | `security-guardrails.test.ts` covers source text only | Emulator: cross-tenant read denial, self-update pins, impersonation log readability |
| G6 API integration | supertest cases for the 401/403 matrix | None | Contract tests per route family |
| G7 Browser / E2E | `npx playwright test` in `e2e-verification/` | Present, not in CI gating for these flows | FLOW-001/002/005/006/007/010 happy + failure paths |
| G8 Accessibility | `scripts/qa/axe-diag.mjs` exists, **wired nowhere** | Not a gate | axe across 8 routes, both themes; fails on new AA violations |
| G9 Security | `npm run security:scan` (gitleaks) | In CI | Add dependency audit + a rule that no secret-like literal appears in `src/` |
| G10 Smoke | `npm run smoke` against `/api/health` | Post-deploy only | Required after every API-affecting merge |

**Test-before-refactor rule:** for every P0 item, the failing test is committed first (or run and
recorded) so the "fixed" claim has a before/after pair.

## 16. CI/CD Improvements

| Change | Why | Where |
|---|---|---|
| Add G4, G5, G6, G8 jobs | No gate currently catches an unguarded route, a rules regression or an AA regression | `.github/workflows/ci.yml` `validate` job |
| Run Playwright on PR for the ten critical flows | Browser QA is declared required for user-facing acceptance | new `e2e.yml`, path-filtered |
| Wire `scripts/qa/verify-documented-scripts.mjs` | Already detects phantom npm scripts; keep it enforced | `validate` |
| Bundle-size check | `vendor-gis` 1.04 MB, `dist/server.cjs` 21 MB are measured debt | `build` step |
| Trunk resolution | CI triggers on `master` and `main`; keep dynamic resolution, never hardcode | `ci.yml:46-51` |
| Deploy separation | Hosting and Azure API deploy independently; a docs-only change must not trigger either | workflow triggers/paths |
| Secrets | `security:scan` remains blocking, not advisory | `security-scan.yml` |

## 17. Deployment / Release Strategy

- **Order**: (1) rules and claims changes **after** data backfill, (2) API changes, (3) client. Never
  client-first for authorization changes — the client would assume a contract the API does not yet
  enforce.
- **Compatibility**: every schema step is additive; old code ignores new fields. The single
  breaking step (`IMP-002` enforcement) ships as verify-then-block.
- **Feature flags**: the repo has no flag system and adding one is not justified. Use
  environment-gated behaviour for the handful of risky switches (`ALLOW_DEV_LOGIN`,
  `ADMIN_BOOTSTRAP_SECRET`, `VITE_STORAGE_PROVIDER`) and verify-then-block for the tenancy rule.
- **Rollback**: two artefacts deploy separately — `firebase deploy --only hosting` and the Azure
  `dist/server.cjs` restart. Roll back the API by redeploying the previous bundle; roll back the SPA
  by redeploying the previous `dist/`. A schema step that has been backfilled is not rolled back —
  the reverse migration is a documented, deliberate action.
- **Smoke**: `npm run smoke` after each API merge; manual FLOW-001/005 check on the deployed URL.
- **Monitoring**: `/api/health` plus Azure App Service logs; no error-tracking service is provisioned,
  which is the honest state and is listed as debt (TD-09 family in
  [02 §30](./02-TECHNICAL-REQUIREMENTS.md)) rather than claimed as coverage.

## 18. Risk Register

| ID | Risk | Likelihood | Impact | Mitigation | Status |
|---|---|---|---|---|---|
| IR-01 | Closing `/api/onboard` breaks real users' tenant access | High | High | Backfill memberships; verify-then-block; keep the invite path working | Open — depends on owner decision OQ-F04 |
| IR-02 | Guarding endpoints breaks an undocumented consumer (MCP client, script, mobile) | Medium | Medium | Classification pass first; log-only mode for one release | Open |
| IR-03 | Removing synthetic fallbacks makes screens look broken | High | Medium | Ship `UNAVAILABLE` states (`IMP-022`) **before** removing defaults | Sequenced in Phase 1/2 |
| IR-04 | Contrast/token change alters brand look | Medium | Low | Owner sign-off diff; landing and app measured separately | Open |
| IR-05 | `server.ts` edits conflict with concurrent agent sessions in the same worktree | High | Medium | Serialize edits; small diffs; rebase often | Observed in this engagement |
| IR-06 | Tile scoping regresses the guest map | Medium | High | Public-vs-tenant layer split tested explicitly | Open |
| IR-07 | PostGIS activation introduces a CRS-correct dependency before `IMP-008` lands | Medium | High | Do not activate before the transform test passes | Sequenced |
| IR-08 | Budget enforcement strands answers | Medium | Medium | Degrade with badges; never truncate silently (D13/D20) | Open |
| IR-09 | No metrics means "improved" is unfalsifiable | Certain | Medium | Define the minimum KPI set in Phase 1 documentation, even without dashboards | Open |
| IR-10 | Docs drift from code again | High | Medium | `FILE:` header pass per change; docs reference pointers, not restated counts | Policy exists (AGENTS §15) |

## 19. Technical Debt Plan

The registers are authoritative and are **not** duplicated here:
[02 §30](./02-TECHNICAL-REQUIREMENTS.md) `TD-01..17`,
[05 §22](./05-BACKEND-SCHEMA.md) `D1..D12`,
[04 §25](./04-DESIGN-BRIEF.md) `UX-D1..12`.

Plan per class:

| Class | Items | Disposition |
|---|---|---|
| Paid down inside a phase | TD-04 rate factors, TD-09 dual store, UX-D1/D2 contrast, `IMP-005` defaults | Required for the phase exit criteria |
| Deferred with an owner decision | SC-07 PostGIS, `IMP-018` jobs, `IMP-024` dead scaffolding, 19 unused primitives, phantom deps (`deck.gl`, `cobe`, `pdfmake`, `proj4`) | Decide in Phase 5/7 reviews; do not delete without sign-off |
| Accepted for now | Single 8,060-line `server.ts`, `MapPage.tsx` 7,183 lines, 21 MB server bundle, no error tracking, react-router + react-router-dom coexistence, `motion` + `framer-motion` duplication | Cheap to leave, expensive to touch opportunistically — schedule only with a driver |
| Never without a requirement | Queues, second server, Cloud Run/App Hosting, new paid feeds, Esri dependency, Blaze upgrade | Out of scope per [01 §7/§11](./01-PRODUCT-REQUIREMENTS.md) |

### 19.1 Assessment follow-up sequence (2026-10-28)

This sequence refines the existing registers above; it does not create a parallel ID family or
promote a backlog item to ready. Evidence and initial ownership are in the
[assessment defect register](../plans/2026-10-27-architecture-and-defect-register.md) and
[recovery checklist](../plans/2026-10-27-implementation-and-validation-plan.md#G-merge-train-recovery-checklist-2026-10-28).

| Order | Debt and existing owner | Exit evidence / constraint |
|---|---|---|
| 1 | PBI-028 / `FEAT-PERM-003`: scenario provenance and parcel identity | Caller labels and synthetic records must not become authoritative; test conflicting flags, missing facts and identifier collisions. Current recovery changes remain local pending gates and integration review. |
| 2 | PBI-028 parking evidence and legal applicability | The `proposedLandUseClass` path currently produces quotas without verified PT-area evidence. Keep the feature **PARTIAL/BLOCKED** until authoritative sources, applicability and a separately reviewed contract are available. |
| 3 | D-04 rates and exports | Route FY2025 callers through the canonical entry, disclose the implemented band rebate and rounding, and verify applicable tariffs externally. The SQL mirror remains a migration decision, not a TypeScript-only fix. |
| 4 | D-06/D-07 and related authorization/evidence risks | Independently plan tenant-scoped tile access and durable report authenticity; require negative access tests, an agreed evidence model and separate approval where security boundaries or persistence change. |
| 5 | D-09 documentation evidence | Keep missing targets identifiable without fabricating their contents; resolve ownership and restore verified sources separately. Passing a link checker does not establish the missing evidence. |

Deployed behavior, statutory tariffs, parking law, source licences and production readiness remain
unverified by this local sequence.

## 20. Definition of Ready

A task may start only when:

1. It has an `IMP-*` id, a priority, dependencies, and the requirement IDs it serves.
2. Its acceptance criteria are observable in the running app or in a command's output.
3. A test can be written before or alongside it (P0 items: the test exists first).
4. Files it touches are not in another active lane (`server.ts`, `MapPage.tsx`,
   `src/types/evidence.ts`, `src/index.css`, `firestore.rules` are serialized surfaces).
5. Schema work has a reverse step and, where it touches live data, a backfill plan.
6. Owner decisions it depends on are answered; otherwise it is explicitly marked blocked with the
   open-question ID.
7. The verification path is named — including what cannot be verified offline and why.

## 21. Definition of Done

Compiling is not done. A task is done when:

- Acceptance criteria pass **in the running application**, with the observation recorded.
- `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`,
  `npm run security:scan`, `npm run build` pass, with output tails pasted.
- Authorization behaviour is verified for the actor that should be denied, not only the one allowed.
- Error, empty, loading, forbidden and offline states handled where the change touches a surface.
- Accessibility considered: contrast for colour changes, semantics for new controls, keyboard path
  for new flows.
- Migration validated (forward and reverse) if data changed.
- `FILE:` headers and affected docs updated in the same change; the `docs-writer` checklist run.
- `.ai-memory/` session note written per AGENTS.md §11 — never committed.
- No new critical security issue introduced; no secret, connection string or PII in code, docs or
  logs.
- `git diff` reviewed for unrelated churn; `npm run smoke` post-deploy where the API changed.
- Remaining limitations, trade-offs or unverified edges stated plainly.

## 22. Requirement Traceability Matrix

| Product requirement | Flow | Technical requirement | Schema | Implementation task | Test |
|---|---|---|---|---|---|
| PRD-FR-001, -002, -004, -039 | FLOW-001, FLOW-002 | TRD-SEC-001/002, TRD-INT-006 | DB-ENT-001/002 | IMP-001, IMP-002, IMP-003 | G4, G5 |
| PRD-FR-003, -026, -027 | FLOW-003, FLOW-012, FLOW-015 | TRD-SEC-003 | DB-ENT-005..010 | IMP-002, IMP-004 | G5, G6 |
| PRD-FR-005 | FLOW-012 | TRD-SEC-003 | DB-ENT-006 | IMP-004 | G5 |
| PRD-FR-006 | FLOW-013 | TRD-SEC-006, TRD-OBS-002 | DB-ENT-034/035 | IMP-004 + §14 step 7 | G5 |
| PRD-FR-007 | FLOW-001 | TRD-ARCH-001, TRD-PERF-001 | DB-ENT-020 | IMP-009, IMP-014 | G7 |
| PRD-FR-008 | FLOW-005 | TRD-INT-001, TRD-PERF-002 | DB-ENT-020/101 | IMP-005, IMP-008, IMP-013 | G2, G6 |
| PRD-FR-009, -014 | FLOW-006 | TRD-ARCH-002, TRD-PERF-003 | DB-ENT-012/013, 208 (P) | IMP-012, IMP-014 | G7 |
| PRD-FR-010, -011, -040 | FLOW-007 | TRD-ARCH-003 | DB-ENT-202/209 (P) | IMP-005, IMP-007, IMP-014 | G1 lint, G2 |
| PRD-FR-012, -015, -016 | FLOW-004, FLOW-008 | TRD-PERF-004, TRD-ARCH-003 | DB-ENT-014..019 | IMP-010, IMP-016 | G7 |
| PRD-FR-013, -017, -019 | FLOW-011 | TRD-ARCH-002/004 | DB-ENT-011/017/025/031..033/102..104 | IMP-011, IMP-012 | G5, G6 |
| PRD-FR-018 | FLOW-009 | TRD-INT-004 | DB-ENT-029 | IMP-021, IMP-024 | G6 |
| PRD-FR-020, -021, -022 | FLOW-014 | TRD-INT-002, TRD-SEC-005/007 | DB-ENT-027/028 | IMP-017, IMP-020 | G4, G6, G9 |
| PRD-FR-023, -024 | FLOW-016 | TRD-INT-007, TRD-SEC-004 | DB-ENT-023/024/026 | IMP-015 | G6, G7 |
| PRD-FR-025 | FLOW-010 | TRD-INT-005 | DB-ENT-029/204 (P) | IMP-021 | G7 |
| PRD-FR-028 | all analysis flows | TRD-SEC-007, TRD-INT-003 | DB-ENT-025, 204 (P) | IMP-006 | G2, G7 |
| PRD-FR-029, -037 | FLOW-017 | TRD-OBS-001..003, TRD-REL-001/003 | DB-ENT-037 | IMP-022, IMP-018 | G6, G10 |
| PRD-FR-030, -031, -032 | FLOW-018 | TRD-ARCH-003, TRD-SEC-004 | DB-ENT-030 | IMP-019, Phase 7 | G7 |
| PRD-FR-033, -034 | FLOW-019 | TRD-PERF-005 | DB-ENT-201 (P) | IMP-013, IMP-024 | G7 |
| PRD-FR-035, -036 | FLOW-004 | TRD-PERF-004 | DB-ENT-003/004 | IMP-010 | G7 |
| PRD-FR-038 | FLOW-012 | TRD-SEC-008 | consent state | IMP-003 | G1, G7 |
| PRD-NFR-001..003 | FLOW-020 | TRD-A11Y-001..003 | — | IMP-022, IMP-023 | G8 |
| PRD-NFR-006/012 | FLOW-013/015 | TRD-OBS-002 | DB-ENT-008/034/035 | IMP-004, §14 step 7 | G5 |

## 23. Recommended Next Task

**`IMP-001` — Authorization parity: classify all 99 endpoints and add the CI gate that fails when a
route has no classification, then run the classification-only pass with zero behaviour change.**

Why this and not something more visible:

1. **It is the precondition for every other P0.** `IMP-002` (tenant minting), `IMP-003`
   (dev/bootstrap endpoints), `IMP-009` (guest writes), `IMP-014` (tile scoping) and `IMP-020`
   (MCP) are all authorization decisions. Deciding them without a complete inventory is how the
   repo ended up with 63 unguarded endpoints while several documents asserted a guard existed.
2. **It is safe.** A classification table and a CI script change no runtime behaviour, so it can
   ship immediately without a migration, a feature flag or an owner decision — and it makes the
   risk of every later change visible.
3. **It converts unknown risk into measured risk.** The gap analysis in §4 rests on counts
   (99 / 31 / 5 / 63) that only a repeatable script can keep honest; today they come from a manual
   scan that will silently rot as routes are added.
4. **It has a hard exit criterion.** "Every endpoint classified, gate green, unclassified new route
   fails CI" is falsifiable in one command, which is the standard AGENTS.md §18.6 demands before
   anything is called done.

Concretely: add `scripts/qa/verify-route-auth.mjs` that parses the route table in `server.ts`,
reads a committed classification manifest (`public | authenticated | tenant | admin`), and exits
non-zero on any unclassified route or any route whose actual middleware is weaker than its declared
class; wire it into the `validate` job; then work the manifest's unresolved rows in the order
mutating → cost-bearing → admin → read.

## PBI-014 amendment — conditional Deals Execution (2026-10-13)

The dated [PBI-014 plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md) is the detailed future execution surface for this scoped amendment, approved for authoring by [QDR-025](../engineering/DECISION-RECORDS.md#qdr-025--pbi-014-scoped-documentation-authorization). The original IMP task inventory and recommended-next-task census above remain historical evidence; dispatch comes from [15 Next Work Queue](../planning/15-NEXT-WORK-QUEUE.md).

**Status:** plan authored; implementation `BLOCKED`; feature maturity remains `PARTIAL`. [ADR-005](../decisions/ADR-005-deal-workflow-and-activity-atomicity.md) is **Proposed**, with no effective implementation commit. Documentation approval grants no product/test/rules/schema/deployment/Git action.

| Order | Future task / proof boundary |
|---|---|
| 0 | Accept/dispose ADR-005 open decisions; retain/narrow/remove IMP-012 with evidence; resolve commercial and RES-013/RES-017/MS-08 scope; obtain implementation and test/operational authorization. Stop here while a gate remains open. |
| 1–2 | Pure graph/checklist/authority policy and command service; independently specified unit cases for stage graph, missing/duplicate/waived requirements, replay, authorization, stale versions and preserved legacy/capacity failures. |
| 3–4 | Transaction/audit adapter and authenticated strict API; actual Firestore/rules emulator cases for atomic failure, retry, revocation, protected-write denial, delete/recreate, cross-tenant access and mixed bulk outcomes. |
| 5–6 | Route every existing UI path through commands; bounded same-tenant board and immutable activity; real authorized browser sessions prove rollback, recovery, accessibility, monotonic reconciliation and peer visibility. |
| 7 | Compatibility, applicable quality/security gates, header/docs synchronization, evidence and separately authorized release review. No automatic deployment. |

The original `IMP-016 → IMP-012` dependency at §9 is **retained pending disposition**. Firestore-only hook evidence cannot silently waive it. Existing enabler `CURRENT` labels do not prove operation-specific deal entitlements, transaction-safe audit or current membership consistency. The proposed architecture keeps routes in `server.ts`, reuses the current stack and avoids a second policy model.

Trace: PRD-FR-012 → FLOW-008 → DB-ENT-016 → IMP-016 / PBI-014; canonical FR-COLL-001..009 → AC-014-01..10 → plan Tasks 0–7. All runtime commands in the plan are future instructions and were **NOT RUN** in this assignment. See [09 Dependency Map](../planning/09-DEPENDENCY-MAP.md) for the unresolved gate owners.
