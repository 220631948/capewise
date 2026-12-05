<!--
FILE: docs/specifications/02-TECHNICAL-REQUIREMENTS.md
PURPOSE: Describes how CapeWise is actually built today, the architecture decisions that follow
  from that reality, and the technical requirements needed to satisfy the product contract.
LAST-VERIFIED: 2026-10-08 against package.json, src/App.tsx, src/main.tsx, server.ts,
  src/db/*, src/index.css, firebase.json, .github/workflows, vite.config.ts.
CHANGE NOTES:
  - 2026-11-29 (TRD-A11Y-001 factual correction): the landmark status changed from
    "partially present (`LoadingFallback` sets `role="main"`)" to CURRENT. The
    duplicate-<main> defect was in `src/App.tsx`'s outer Suspense fallback, which
    mounted inside the layout's landmark on every public-route lazy swap; the
    fallback now renders a plain `<div role="status" aria-live="polite">`.
    No requirement or design decision changed. Evidence:
    `src/App.tsx`, `src/layouts/AppLayout.tsx:475`, `src/layouts/PublicLayout.tsx:172`,
    `scripts/qa/verify-main-landmark-contract.test.mjs` (4/4 pass 2026-11-29).
  - 2026-10-08 (Task #6 factual re-derivation only — no requirement or design decision changed):
    §3 stack table — `@radix-ui/*` is 13 packages (was 14), `@turf/*` is 17 (was 20), and
    `tailwind-merge` `^3.7.0` now has a stated version (the row gave three names, two versions).
  - 2026-10-08 §3 evidence pointer `package.json:7` → `:8` for the `build` script (line 7 is `dev`).
  - 2026-10-08 §12.1/§12.2/§17 — endpoint arithmetic re-derived and both counting bases now stated
    explicitly: 105 `/api/*` path patterns registered via `app.<verb>()` → 99 unique path strings.
    "(44 GET · 56 POST · 2 DELETE)" summed to 102, omitted the `all` verb and mis-stated GET; measured
    43 GET · 56 POST · 4 ALL · 2 DELETE. The "31 guarded" figure is 31 of the 105 patterns = 28 of the
    99 unique paths (three `/api/db/*/:propertyId` paths register under GET *and* POST,
    `server.ts:5673,5750,5797`) — "31 of 99" mixed denominators. "Rate limiters referenced 57" → 51
    limiter-bearing registrations. §12.2 rows: `/api/maps` 11 (was 10), `/api/earth-engine` 4 (was 2),
    plus the three omitted prefixes `/api/proxy` 1 (`:647`), `/api/dev-login` 1 (`:1033`),
    `/api/cct-cadastre` 2 (`:824`) so the table reconciles to 105.
  - 2026-10-08 §20/§23/§24 — "axe-puppeteer" replaced with the real dependency `@axe-core/playwright`
    (`package.json:148`; no puppeteer package exists), and the "runs in CI (CURRENT)" status corrected
    to ABSENT — `grep -rn "playwright\|axe" .github/workflows/` returns nothing. The "two configs,
    intentionally split" claim was re-verified as CORRECT (`playwright.config.ts` +
    `playwright.appmap.config.ts`, both `testDir: 'e2e-verification'`) and left unchanged.
  - 2026-10-08 re-verified as already correct (left untouched): Vite `^8.3.5` at `package.json:155`,
    maplibre-gl `^6.11.2`, React `^19.3.0`, Express `^5.2.1`, `@mapbox/mapbox-gl-draw` `^1.5.2`,
    15 agent-core tools (registry constructed at runtime), `test:quality` with 40 `check(` cases in
    1,020 L, 10 workflows, `verification.spec.ts` 1,244 L, `verifyIdToken` 13, `server.ts` 8,060 L,
    the `SQL_*` contract and `POSTGRES_URL` non-existence, and every `authGuard.ts` line pointer.
  - First version. Owns TRD-* identifiers. Endpoint inventory computed from server.ts, not copied from prose.
  - 2026-10-28: Fixed mermaid sequenceDiagram parse error in §13 auth-flow block — semicolon in Note message text broke the parser; replaced with comma.
-->

# Capewise Technical Requirements Document

## Document Control

| Field | Value |
|---|---|
| Status | Draft. Current-state statements are cited; target-state statements are labelled PROPOSED |
| Version | 0.1 |
| Audience | Backend and frontend engineers, DevOps, security reviewer, QA, coding agents |
| Last updated | 2026-10-07 (Africa/Johannesburg) |
| Related documents | [01 PRD](./01-PRODUCT-REQUIREMENTS.md) · [03 App Flow](./03-APP-FLOW.md) · [04 Design Brief](./04-DESIGN-BRIEF.md) · [05 Backend Schema](./05-BACKEND-SCHEMA.md) · [06 Implementation Plan](./06-IMPLEMENTATION-PLAN.md) |

## 1. Purpose

Give an engineer enough truth to change the system safely: what runs where, which contract each
boundary uses, what is enforced, what is merely conventional, and what the constraints on change
are. It complements [05](./05-BACKEND-SCHEMA.md), which owns data structure.

## 2. Technical Scope

In scope: the React SPA in `src/`, the Express process in `server.ts` (and its `src/server`,
`src/backend`, `functions/` satellites), Firestore/Postgres/Algolia/Azure Blob/Gemini/agent-core
integrations, the build and release path, and CI gates. Out of scope: any mobile client,
third-party internal systems (CoCT back office, Deeds Office), and the PostGIS layer except as a
decision ([§8 ADR-004](#adr-004)).

## 3. Current Technology Stack

Versions read from `package.json` (100 dependencies, 20 devDependencies; `name` is still the
template value `react-example`, `version` `0.0.0`, no `engines` pin).

| Concern | Technology | Version | Evidence | Purpose |
|---|---|---|---|---|
| UI library | React | ^19.3.0 | `package.json` | Component model; no `forwardRef` (React 19) |
| Router | react-router | ^8.4.0 | `package.json`; `src/App.tsx:67` | Client routing |
| Router (legacy) | react-router-dom | ^7.18.4 | `package.json` | **Coexists at a different major** — dependency risk (TD-11) |
| Build | Vite | ^8.3.5 | `package.json` | Dev server + production bundle |
| React plugin | @vitejs/plugin-react | ^6.1.1 | `package.json` | Fast refresh |
| Styling | tailwindcss + @tailwindcss/vite | ^4.1.14 / ^4.3.3 | `package.json`; `src/index.css:59` | v4 `@theme` tokens, no config file |
| Class variants | class-variance-authority, clsx, tailwind-merge | ^0.7.1 / ^2.1.1 / ^3.7.0 | `package.json:74,75,113` | Component variant composition |
| Primitives | @radix-ui/* (13 packages) | dialog, select, toast, tabs, tooltip, … | `package.json` (FACT 2026-10-08: 13 `@radix-ui/*` keys across dependencies + devDependencies) | Accessible headless UI |
| Icons | lucide-react | ^1.49.0 | `package.json` | Icon set |
| Animation | motion | ^13.4.6 | `package.json`; `App.tsx:66` | Motion + `reducedMotion="user"` |
| Animation (dup) | framer-motion | ^13.4.6 | `package.json` | **Declared alongside `motion`** (TD-11) |
| Maps | maplibre-gl | ^6.11.2 | `package.json` | Vector rendering (primary) |
| Maps | @vis.gl/react-google-maps | ^1.10.1 | `App.tsx:163` `APIProvider` | Google Places/Street View/Routes surfaces |
| Maps | @mapbox/mapbox-gl-draw | ^1.5.2 | `package.json` | Draw tooling |
| Tiling | pmtiles, geojson-vt, supercluster | ^4.5.0 / ^5.0.3 / ^9.0.0 | `package.json` | Client tiling + clustering |
| Geometry | @turf/* (17 packages incl. `@turf/turf`) | ^7.4.0 | `package.json:50-66` (FACT 2026-10-08: 17 `@turf/*` keys, `package.json:50` through `:66`) | All live spatial computation |
| Charts | recharts, d3 | ^3.10.1 / ^7.9.0 | `package.json` | Analytics visualisation |
| Virtualisation | @tanstack/react-virtual | ^3.14.13 | `package.json` | Long lists |
| Drag/drop | @dnd-kit/core + sortable | ^6.3.1 / ^10.0.0 | `package.json` | Reorderable panels |
| Client state | zustand | ^5.0.15 | `package.json`; `src/store/` | Stores (e.g. `overlayRegistryStore`) |
| Validation | zod | ^4.6.5 | `package.json` | Schema validation (coverage per endpoint TBD) |
| Dates / numerics | date-fns, numeral-style formatting | ^4.4.0 | `package.json` | Formatting |
| Backend | express | ^5.2.1 | `server.ts` | Single API process |
| Backend bundling | esbuild (via `build` script) | — | `package.json:8` (FACT 2026-10-08: `build` is line 8; line 7 is `dev: tsx server.ts`) | `dist/server.cjs` |
| Firebase SDK | firebase | ^12.19.0 | `src/lib/firebase.ts` | Auth, Firestore, Functions, AI Logic |
| Admin SDK | firebase-admin | ^14.5.0 | `server.ts` | Token verification, custom claims |
| DB access | pg + drizzle-orm | ^8.23.0 / ^0.45.3 | `src/db/` | Postgres pool + typed queries |
| DB tooling | drizzle-kit | ^0.31.11 (dev) | `src/db/drizzle.config.ts` | Migrations (no generated migrations present) |
| Search | algoliasearch | ^5.59.0 | `src/backend/algolia.ts` | Property search index |
| Object storage | @azure/storage-blob | ^12.34.0 | `server.ts` SAS route | Uploads |
| AI | @google/genai | ^2.24.0 | `server.ts`, `geminiService.ts` | Server proxy path |
| AI (dead) | @google/generative-ai | ^0.24.1 | `package.json`, zero imports | Removal debt TD-06 |
| Agent protocol | @modelcontextprotocol/sdk | ^1.31.0 | `src/mcp/` | Outbound MCP server |
| Warehousing | @google-cloud/bigquery | ^9.1.0 | `/api/analytics/bigquery` | Batch analytics |
| HTTP middlewares | cors, compression, dotenv, express-rate-limit | ^2.8.6 / ^1.8.2 / ^18.0.4 / ^8.7.0 | `server.ts:288-636` | Transport, size limits, throttling |
| **Absent** | helmet | — | verified absent | No security headers on the API host (TRD-SEC-009) |
| **Absent** | vitest / jest / @testing-library/react | — | verified absent | No unit or component test runner |
| **Absent** | node-cron / bullmq / ioredis / lru-cache | — | verified absent | No scheduler, queue, or server cache |
| **Absent** | axios / react-query / swr | — | verified absent | Plain `fetch` + interceptors, hand-rolled server state |
| **Absent** | react-hook-form | — | verified absent | Hand-rolled forms + zod |
| Test/QA | @playwright/test, @axe-core/playwright, lighthouse, chrome-launcher | ^1.63.0 / ^4.13.0 / ^13.5.0 / ^1.2.2 | `package.json` | Browser, accessibility, performance |
| Language/quality | typescript ~5.8.2, eslint ^10.11.0, typescript-eslint ^8.71.0, tsx ^4.23.15 | — | `package.json` | Types, lint, TS runner |

## 4. System Context

```mermaid
flowchart TB
  USER["Analyst / admin / guest browser"]
  subgraph CAPEWISE["CapeWise"]
    SPA["React 19 SPA (src/)"]
    API["Express 5 API (server.ts)"]
    AC["agent-core (pure TS engine + 15 tools)"]
    MCP["MCP server (src/mcp)"]
  end
  subgraph GOOGLE["Google / Firebase"]
    AUTH["Firebase Auth (custom claims role, tenantId)"]
    FS["Cloud Firestore (system of record)"]
    AI["Firebase AI Logic (VITE_FIREBASE_AI_*)"]
    GEM["Gemini API"]
    GMP["Google Maps Platform (Places, Street View, Routes)"]
    BQ["BigQuery"]
    EE["Earth Engine (terrain: not implemented)"]
  end
  subgraph AZURE["Azure"]
    APPS["App Service (hosts API in prod)"]
    BLOB["Blob Storage app-uploads (SAS)"]
  end
  subgraph OTHER["Other data"]
    COCT["CoCT ArcGIS / Open Data"]
    OSM["OpenStreetMap"]
    STAC["Sentinel-2 STAC"]
    ALG["Algolia index"]
    OC["OpenCage"]
  end
  HOST["Firebase Hosting (dist/, SPA fallback)"]
  PG[("PostgreSQL via pg + Drizzle")]
  PGIS[("PostGIS schema — defined, NOT loaded")]

  USER --> SPA
  SPA --> HOST
  SPA -->|"/api/* via apiConfig interceptor"| API
  SPA -->|direct SDK| FS
  SPA -->|direct SDK| AUTH
  SPA --> ALG
  API --> AUTH
  API --> FS
  API --> PG
  API -.->|planned only| PGIS
  API --> AC
  AC --> API
  API --> MCP
  API --> GEM
  API --> GMP
  API --> COCT
  API --> OSM
  API --> STAC
  API --> BQ
  API --> EE
  API --> OC
  API --> BLOB
  SPA --> AI
```

## 5. Current Architecture

**One SPA, one API process, three write planes.** The SPA is served by Firebase Hosting; the API
is an Express process that also serves the built client in production and mounts Vite middleware in
development — there is exactly one server process (`npm run dev` = `tsx server.ts`), which is the
fact most often mis-stated by older documents. The client writes directly to Firestore under
security rules, and also calls `/api/*` for anything needing secrets, third-party keys, or
computation. Both paths must agree on tenancy; when they do not, rules are the weaker wall
([§14](#14-authorization)).

```
src/
├── App.tsx, main.tsx      entry: provider tree, routes, fetch interceptor, GA4 init, error boundary
├── layouts/               PublicLayout, AppLayout (nav shell)
├── pages/                 49 files: public, auth, app/*, admin/*, planning/*
├── components/            273 files: map (largest), ui primitives, workspace, search, landing, …
├── contexts/             10 providers: Auth, Profile, Workspace, Theme, Compare, ConnectionHealth,
│                          Impersonation, Environmental, OverlayRegistry
├── store/                 zustand stores incl. overlayRegistryStore
├── hooks/                 59 files
├── services/              72 files: SpatialComputationService, geminiService, offlineCadastre, …
├── agent-core/            24 files: engine, planner, tools/registry (15 tools) — framework-free
├── registry/              mapLayerRegistry (1471 L), layerCapabilityRegistry (duplicate)
├── db/                    Drizzle schema + pool + operations + the dormant PostGIS SQL
├── backend/               firebase init, algolia, searchApi, indexingTrigger, vectorTiles
├── server/                authGuard.ts (requireAuth/createRequireRole/enforceSearchAccess)
├── sources/ + source_connectors/  CoCT open data client (904 L) and dataset metadata
├── types/                 31 files of domain contracts (PropertyDetail, Deal, Zoning, evidence…)
├── jobs/ + workers/       single job system file + 2 worker files (wiring TBD — see §11)
├── mcp/                   outbound MCP server
└── data/, fixtures/       ~27k lines of baked datasets and mock fixtures
```

Structural properties worth naming, because they govern change cost:

- **Two megafiles.** `server.ts` (8,060 L) and `src/pages/app/MapPage.tsx` (7,210 L — corrected from
  7,183; FACT 2026-10-08 `wc -l src/pages/app/MapPage.tsx`, clean at HEAD) hold the API
  surface and the workstation respectively. The plan of record already requires serialized edits
  on both; any parallel agent work must treat them as exclusive-write resources.
- **Logic placement is inconsistent.** Spatial and valuation math exists both in `src/services`
  (client) and inline in `server.ts` handlers (e.g. duplicated statutory rate factors).
- **A clean core exists.** `src/agent-core` is deliberately framework-free (no Express/Firebase
  imports, injected `fetch`/`now`/`newId`), which is the pattern the rest of the codebase could
  follow.

## 6. Target Architecture

The target is **not** a redesign; it is four deltas on the current shape:

| # | Delta | Why | Related |
|---|---|---|---|
| T-1 | Every `/api/*` route declares its trust level in one place (a route table consumed by a middleware) | 71 of 99 endpoint paths currently carry no registration-level identity check (FACT 2026-10-08, `server.ts`: 99 unique `/api` paths − 28 registration-guarded); the previously quoted "63" is arithmetic on a mixed basis — see §12.1 | TRD-SEC-001, IMP-001 |
| T-2 | One authoritative store per entity | Three entities are dual-written with no transaction | [05 SC-01](./05-BACKEND-SCHEMA.md) |
| T-3 | Statutory and spatial math in exactly one module per concern | Rate factors exist at nine sites today | PRD-BR-002 |
| T-4 | A real verification layer (component + E2E + isolation tests) | Breadth of 40 screens rests on one 40-check script | §24, TRD-TEST-001..005 |

Everything else — one SPA, one Express process, Firestore as system of record, Azure hosting —
stays. Deliberately boring; see §20.

## 7. Architectural Drivers

**Business drivers:** a defensible single decision unit per erf (PRD-GOAL-001); trustworthiness as
the differentiator (PRD-GOAL-003); enterprise tenancy isolation (PRD-GOAL-004); a demo-able public
map that converts guests (PRD-GOAL-007); delivery by one builder plus agents on a 1–3 month
clock.

**Constraints:** §21 of [01](./01-PRODUCT-REQUIREMENTS.md) — no Blaze upgrade, no Docker, npm-only,
Azure hosts the API, no Firebase Storage bucket, single `tenantId` per user, CoCT-specific law and
data.

**Quality attributes, ranked** (rank 1 = most sensitive to change):
correctness of statutory/geometric output · security of tenant boundaries · availability of the map
session · performance of parcel-to-insight · maintainability of UI surfaces · accessibility.
Cost and throughput are deliberately lower-ranked; there is no evidence of scale pressure
(single-tenant-per-user model, one API host, no queue).

**Architecturally significant requirements:** PRD-FR-008/010/011 (correctness), PRD-FR-028
(provenance), PRD-NFR-005 (authorization parity), PRD-FR-020/021 (bounded agent + MCP),
PRD-FR-024 (direct-to-blob uploads), PRD-NFR-004 (map performance), PRD-NFR-015 (recoverability,
currently unevidenced).

## 8. Architecture Decisions

Format: Context · Decision · Rationale · Alternatives · Trade-offs · Consequences · Status.
These are this document's reconstruction from evidence; the repo's own register is
`docs/decisions/research-decisions.md` (`D1`–`D23`, with `D15` referenced but never written, and
no single document enumerating the set — a real gap).

### ADR-001 — Single Express process as the API host

**Context.** A Vite SPA needs privileged calls (keys, admin SDK, third-party proxies).
**Decision.** One Express 5 file (`server.ts`) hosts all `/api/*`, also serves `dist/` in
production and mounts Vite middleware in dev; deployed to Azure App Service bundling to
`dist/server.cjs`.
**Rationale.** One artifact, one deploy, no CORS for same-origin dev, no second runtime.
**Alternatives.** Firebase Cloud Functions (exists for some triggers, `nodejs24`), App Hosting /
Cloud Run (ruled out: no Blaze), a separate FastAPI/Node service (docs describe a retired one).
**Trade-offs.** 8,060 lines in one file; cold-start and one-process concurrency limits; every
handler shares one trust context, which is exactly how the auth-coverage drift in §14 happened.
**Consequences.** Route-table discipline and middleware policy become mandatory, not optional.
**Status:** CURRENT.

### ADR-002 — Firestore as system of record; Postgres as a side store

**Context.** Document-shaped, listener-driven work objects + occasional relational needs.
**Decision.** Firestore holds ~38 collections; Postgres holds 4 tables (notes, observations,
leads, user mirror) via Drizzle.
**Rationale.** Real-time listeners, per-document security rules, no-ops schema velocity.
**Alternatives.** Postgres-only (loses listeners, needs a sync layer), dual-write "read model"
(the current accidental state for three entities).
**Trade-offs.** No cross-store transactions, no joins, composite-index management burden, and the
duplication now visible in [05 §9](./05-BACKEND-SCHEMA.md).
**Consequences.** SC-01 must pick a winner per entity. **Status:** CURRENT, partially contested.

### ADR-003 — Client-side geometry with Turf.js

**Context.** Buffers, intersections, and measurements must update as the user drags.
**Decision.** Compute in the browser; render via MapLibre; no server spatial dependency.
**Rationale.** Latency, no round-trip, offline reuse, and Azure-hosting independence.
**Alternatives.** PostGIS pushdown (documented as D4/D21 but **not loaded**), tile-server
precompute, deck.gl (not a dependency despite docs claiming it).
**Trade-offs.** Main-thread jank and bundle weight (`vendor-gis` 1,040 kB, `vendor-turf` 363 kB
measured chunks); no spatial index for large-N queries; correctness rests on hand-written
reprojection helpers — one of which has a mirrored-longitude defect (`SP-03`).
**Consequences.** N>250 feature thresholds (D21) are aspirational; a worker or server path is
needed before "portfolio-scale" claims. **Status:** CURRENT.

### ADR-004 — PostGIS schema exists but is not applied <a id="adr-004"></a>

**Context.** A 366-line PostGIS file declares tables, enums, GiST indexes, RLS policies and four
functions, and `docs/gis/postgis.md` + D4/D21 describe it as the operational store.
**Decision (as implemented, not as chosen).** It is not loaded at runtime; no code references its
tables; all spatial math is Turf (ADR-003).
**Rationale for documenting it this way.** Three sources disagree; a dated probe in
`implementation-roadmap.md` (P0.12, 2026-09-06) and this suite's own grep agree it is dormant.
**Alternatives.** Treat it as live (would misdirect work) or delete it (loses intended design).
**Trade-offs.** A plausible-looking second source of truth invites accidental dependence.
**Consequences.** Decide explicitly: activate with SC-07's prerequisites (role split so RLS bites,
`erf_number` uniqueness, rename the misleading `user_id`) or retire the file.
**Status:** PLANNED / contested — **owner decision required** (OQ-P05, OQ-P06).

### ADR-005 — Dual-mode AI: server proxy plus Firebase AI Logic

**Context.** Some AI needs a secret key; some can run client-side; some needs search grounding.
**Decision.** `@google/genai` behind `POST /api/gemini` (actions `parseQuery`, `chat`, `insights`,
`areaSummary`) plus `/api/spatial-analyze`, **and** a client path via `src/lib/firebaseAi.ts`
using `VITE_FIREBASE_AI_*`. Models in use: `gemini-2.5-flash` default, `gemini-3-flash-preview`
planner, `gemini-3.5-flash` search-grounded, `gemini-3.1-pro-preview` high-thinking.
**Rationale.** Never ship `GEMINI_API_KEY` to the client; keep a no-key fallback.
**Alternatives.** All-server (cost + latency), all-client (key exposure).
**Trade-offs.** Two paths to audit; model names drift; `gemini-2.5-pro` is documented as a tier
with no call site — do not describe it as active.
**Consequences.** Missing key must return `{fallback:true}` 200, not an error.
**Status:** CURRENT. Authoritative detail: `docs/ai/gemini-integration.md`.

### ADR-006 — Framework-free agent core

**Context.** Agent logic must be testable and reusable by both the HTTP API and a CLI demo.
**Decision.** `createEngine({fetch, now, newId, parcelLookup?})` in `src/agent-core`, `MAX_STEPS = 8`,
deterministic slot/regex planner with an LLM JSON-DAG fallback (D17), evidence tiers 0/1/2 (D5),
fail-fast on a missing `$step` reference.
**Rationale.** No framework lock-in, injectable seams, no fabricated inputs.
**Alternatives.** A hosted agent framework.
**Trade-offs.** Egress allowlisting is maintained in two places (agent tool `egress` +
`/api/proxy` `allowedDomains`) and can silently diverge.
**Consequences.** Tool count must be cited by pointer, never by line count, because
`createCctFeatureTools()` is spread in. **Status:** CURRENT.

### ADR-007 — Uploads go direct-to-Azure with a server-minted SAS

**Context.** The Firebase Storage bucket is not provisioned; large files must not transit the API.
**Decision.** `POST /api/storage/azure/sas` (authenticated + `azureStorageLimiter`) issues a short
SAS confined to `users/{uid}/`; the browser PUTs directly.
**Trade-offs.** CORS is managed outside the app (ARM); path prefix is per-user, not per-tenant;
metadata and object are not atomic (DB-TXN-003).
**Status:** CURRENT, with `VITE_STORAGE_PROVIDER=azure` required in production builds.

### ADR-008 — Public-first map with claim-based tenancy behind it

**Decision.** `/app/map` is reachable unauthenticated (D-01); everything tenant-scoped sits behind
`TenantAuthGuard` + `RequireAuth`.
**Trade-offs.** The guest path needs honest gating of save actions; the same screen must work in
two identity states, which multiplies state cases (§16). **Status:** CURRENT.

## 9. Component Architecture

| Component | Responsibility | Key files | Consumers |
|---|---|---|---|
| Routing shell | Provider order, lazy routes, role redirect, catch-all | `src/App.tsx` | everything |
| Auth/Profile context | Session, claims, profile snapshot (one shared listener) | `contexts/AuthContext.tsx`, `contexts/useProfile.ts` | all app pages |
| Workspace/Compare/Environmental contexts | Selection, comparison set, environment data | `contexts/` | map, deals, analytics |
| Map workstation | Map instance, layers, selection, tools, panels, drawers | `pages/app/MapPage.tsx`, `components/map/**`, `registry/mapLayerRegistry.ts` | analysts, guests |
| Search | Command palette + providers (Algolia, Places, erf registry) | `components/search/OmniSearchPalette.tsx` (1,388 L) | shell |
| Agent engine + rail | Plan→tools→answer, SSE streaming, evidence labels | `src/agent-core/**`, `UnifiedIntelligenceRail.tsx` | copilot UI |
| API layer | 99 endpoints, guards, limiters, proxy allowlist, SSE | `server.ts`, `src/server/authGuard.ts` | SPA, external MCP clients |
| Data layer | Firestore collections; Drizzle pool + operations | `src/db/*` | API + SPA |
| Search index | Algolia client, indexing trigger, tenant filters | `src/backend/*` | search API |
| Storage | Azure Blob SAS + provider selection | `src/types/storage.ts`, SAS route | uploads |
| Diagnostics/QA | Maps + Firestore diagnostics, health, smoke | `src/utils/*Diagnostics.ts`, `scripts/smoke-test-deployment.ts` | `/app/*` only |

```mermaid
flowchart LR
  subgraph CLIENT["Browser"]
    R["Router + providers"] --> W["Map workstation"]
    R --> S["OmniSearch palette"]
    R --> P["Pages: deals, planning, analytics, admin"]
    ST["zustand stores"] --- W
    CTX["contexts (profile, workspace, compare, connection)"] --- R
    W --> ML["MapLibre renderer"]
    W --> TF["Turf computation"]
    P --> SV["services layer"]
    SV --> APIC["fetch + apiConfig interceptor"]
    FS2["Firestore SDK direct"] --- W
  end
  APIC --> EXP["Express server.ts"]
  subgraph SERVER
    EXP --> AG["authGuard requireAuth / adminRequireRole"]
    EXP --> AC2["agent-core engine + 15 tools"]
    EXP --> MCPS["MCP server"]
    EXP --> DRZ["Drizzle + pg pool"]
    EXP --> BACK["backend: algolia, indexingTrigger, vectorTiles"]
  end
  EXP --> FS2
  EXP --> EXT["CoCT ArcGIS · OSM · STAC · GMP · Gemini · BigQuery · Azure Blob"]
```

## 10. Frontend Architecture

**Routing.** `BrowserRouter`; every page below the landing is `React.lazy` with one `Suspense`
fallback; routes are never deleted for de-duplication, only redirected (`feature-verification` →
`verification`; five Studio routes kept as deep links beside the unified `library`). Full
inventory: [03 §4](./03-APP-FLOW.md). Unknown paths redirect to `/` — **there is no 404 screen**
(PROPOSED UX-0xx in [04 §18](./04-DESIGN-BRIEF.md)).

**Server/client boundary.** No React Server Components — this is a SPA. "Server" means the Express
process. The client owns all rendering; the API owns secrets and writes the client must not make.

**State.** Local `useState`/refs · global via ten providers + zustand stores · server state via
Firestore `onSnapshot` listeners plus hand-rolled fetch hooks · persistence via `userPreferences`,
`localStorage`, IndexedDB, and the service worker. There is **no** react-query/SWR, so cache
invalidation is manual and per-hook — a recurring source of stale-data defects and the main
argument for a data-layer convention (TRD-ARCH-002 follow-up).

**Forms and validation.** No form library. `zod` is available; per-endpoint validation coverage is
**TBD** and is the practical security question (§18). Duplicate-submit protection is not evident;
see [05 §13](./05-BACKEND-SCHEMA.md).

**API integration.** `installApiFetchInterceptor()` runs before render (`src/main.tsx:58`) so
`/api/*` resolves to the Azure host in production; `src/utils/apiConfig.ts` owns base-URL logic.
This is the single most important cross-environment behaviour a new developer must understand,
because it is invisible in dev.

**Loading/error states.** Root `Suspense` fallback + one top-level class `ErrorBoundary` that
special-cases dynamic-import chunk failures as "Network Error" and offers Reload; per-page
skeletons exist in the map workstation. The boundary renders with hard-coded hex colours, which
violates the token contract ([04 §9](./04-DESIGN-BRIEF.md)).

**Styling/responsive.** Tailwind v4 with tokens in `src/index.css` only; `.dark` variant via
`@custom-variant`; panel widths and z-index scale are tokenised; breakpoints verified at 390 px
and 768 px in map controls. Detail in [04 §8–§9](./04-DESIGN-BRIEF.md).

**Accessibility tech.** `MotionConfig reducedMotion="user"`, `focus-visible` ring token, 44 px map
control targets, `@axe-core/playwright` in the `e2e-verification/` specs. Not a WCAG conformance claim (§23).
**Correction (FACT 2026-10-08):** this line previously said "axe-puppeteer in CI". No puppeteer package
exists in `package.json` — the dependency is `@axe-core/playwright` `^4.13.0` (`package.json:148`), used
in `e2e-verification/app-map-probe.spec.ts` and `e2e-verification/landing-3d.spec.ts`. And it is **not in
CI at all**: `grep -rn "playwright\|axe" .github/workflows/` returns nothing, so no workflow executes
these specs.

## 11. Backend Architecture

**Request pipeline (order matters).** `compression` (`server.ts:288`) → `cors` scoped to `/api`
(`:625`) → `express.json()` (`:635`) → `express.urlencoded({limit:'10mb'})` (`:636`) → routes.
In production the same process serves hashed `/assets` and the static SPA (`:8006-8025`); in
development it mounts Vite middleware.

**Route registration style.** Handlers are declared as `app.<verb>(path, ...maybeLimiter,
maybeGuard, handler)` **inside** a setup function — there is no router-per-domain split, no
controller layer, and no repository abstraction below the handlers. `src/backend/*` and
`src/server/authGuard.ts` are the only extractions.

**Domain logic.** Mixed: `SpatialComputationService` (canonical valuation bands),
`ZoningEnvelopeMassingService`, `PlanningScreeningService`, `avmService`, `floodRiskService`,
`osmQueryService`, `sentinelStacService`, `dossierPdfService`, `coordinateTransformService`,
`geminiService` (with `scrubParcelData`), `agent-core`. Several `/api/planning/*` handlers
nonetheless re-implement rate math inline (PRD-BR-002 violation, five `server.ts` sites).

**Validation.** `zod` present; per-route coverage TBD. `express-rate-limit` is applied widely
(57 limiter references). Body size is bounded to 10 MB by urlencoded — note `express.json()` is
registered **without** an explicit limit, so JSON bodies use the Express 5 default; that should be
pinned explicitly (TRD-SEC-006).

**Background work.** `jobs/{jobId}` documents exist and `/api/process-geojson`,
`/api/recompute-tiles` are long-running authenticated POSTs. There is **no queue and no
scheduler dependency** (`node-cron`, `bullmq`, `ioredis` all absent), so `src/jobs/job-system.ts`
and `src/workers/` are either invoked inline or dead — **TBD**, and it changes the reliability story
(TRD-REL-002).

**File handling.** Direct-to-blob uploads with SAS (ADR-007); PDF via `pdf-lib`
(`pdfGenerator.ts:50` — the docs' `pdfmake` claim is a phantom); GeoJSON import to
`imported_geojson` + `features`.

## 12. API Architecture

Inventory computed from `server.ts` on 2026-10-08 (re-derived; originally 2026-10-07) by parsing every
`app.<verb>()` registration. "Guarded" means the registration line includes `requireAuth()`,
`adminRequireRole()`, `createRequireRole`, or `enforceSearchAccess`; "handler check" means a token
verification appears inside the handler body before the next route. **No global auth middleware exists**
— the only `app.use()` calls are compression, `/api` cors, json, urlencoded, and static/Vite (FACT
2026-10-08, `grep -oE "app\.use\(" server.ts`: `/api` cors, `compression`, `express.json`,
`express.urlencoded`, `express.static(distPath)`, `/assets` static, Vite middleware).

### 12.1 Coverage summary

Two counting bases exist in `server.ts` and conflating them produced arithmetic that never summed.
**FACT (verified 2026-10-08, `server.ts`)** — parse every `app.<verb>()` registration and take the
quoted leading path literals beginning `/api`: there are **105 path patterns**, which collapse to
**99 unique path strings** (105 − 1 duplicate `cct-cadastre/*splat` companion at `:824` − 5 paths
registered under both GET and POST). Per-verb over the 105 patterns: **43 GET · 56 POST · 4 ALL ·
2 DELETE**. Over the 99 unique paths: 38 GET-only · 51 POST-only · 5 GET+POST · 3 ALL · 2 DELETE.
Commands: `grep -cE "^\s*app\.(get|post|put|patch|delete|all)\(" server.ts` → 105 registrations
(4 carry array paths: `:824`, `:5282`, `:8031`, `:8037`; the last two are non-`/api` dev-proxy and
SPA-fallback passthroughs).

| Metric | Value |
|---|---|
| `/api/*` path patterns registered | **105** (43 GET · 56 POST · 4 ALL · 2 DELETE) |
| Unique `/api/*` endpoint paths | **99** (38 GET · 51 POST · 5 GET+POST · 3 ALL · 2 DELETE) |
| Guarded at registration (pattern basis) | **31 of 105** — equivalently **28 of 99** unique paths; the three collapsing patterns are `/api/db/property-notes/:propertyId` `:5673`, `/api/db/field-observations/:propertyId` `:5750`, `/api/db/property-leads/:propertyId` `:5797`, each registered GET **and** POST. **Correction:** the previous "31 of 99" mixed a pattern numerator against a unique-path denominator |
| Token check inside handler | **5** — **UNRESOLVED**: this figure could not be re-derived by a reproducible parse (a scan for `verifyIdToken`/`getAuth()` between consecutive registrations yields 7 unique paths, but that window also captures nested helper code, so neither 5 nor 7 is defensible). Settle with `npx tsx scripts/qa/verify-route-auth.mjs` once `IMP-001` writes it, or per-route manual review |
| **No detectable identity check** | **63** as previously stated is arithmetic on the mixed basis (99 − 31 − 5). On the defensible unique-path basis the ceiling is **71 of 99** with no registration-level guard (`99 − 28`); the true figure lands between 64 and 71 depending on the unresolved handler-check count above. Flagged rather than silently rewritten: the "63" is quoted in 01 §3/§16/§20, 02 §17, 05 §14 and 06 §5/§14 and must be restated once `IMP-001` classifies every route |
| Rate limiters referenced | **51** registrations carry a `*Limiter` (was 57). 7 distinct limiter identifiers exist, 60 `*Limiter` token occurrences file-wide including declarations — `devLoginLimiter`, `geminiLimiter`, `mapsLimiter`, `devSeedLimiter`, `azureStorageLimiter`, `planningLimiter`, `impersonateLimiter` |
| `verifyIdToken` / admin-token calls present | 13 (FACT 2026-10-08: `grep -c verifyIdToken server.ts` → 13) |

### 12.2 By family (counts from the parse; line numbers per endpoint in §12.3)

**FACT (verified 2026-10-08).** Every row below is on the **105 path-pattern basis**, not the 99
unique-path basis. The previous table summed to 98 and therefore could not reconcile with either
summary figure: `/api/maps` was understated by 1 (the `app.all` `/api/maps/elevation` at `:4107` was
not counted), `/api/earth-engine` was understated by 2 (the two tile aliases at `:5282` were not
counted), and three prefixes were absent entirely — `/api/proxy` (`:647`), `/api/dev-login` (`:1033`)
and `/api/cct-cadastre` (`:824`, base + `/*splat`). The columns now reconcile with §12.1 exactly:
**105 endpoints · 31 guarded · 51 limited**.

| Prefix | Endpoints | Guarded | Limited | Assessment |
|---|---|---|---|---|
| `/api/planning` | 15 | 0 | 15 | Rate-limited but unauthenticated; includes submissions POST, `agent/execute`, `suitability/evaluate`, `dossier/generate`, `simulate-infrastructure` |
| `/api/maps` | 11 | 0 | 11 | Google Platform proxies — quota/cost exposure to anonymous callers. Corrected from 10/10: `/api/maps/elevation` `:4107` was missing |
| `/api/admin` | 9 | 8 | 4 | **Well guarded** (`adminRequireRole`); `/api/admin/bootstrap` gained `requireAuth()` + `adminRequireRole` + a limiter under VQ-002 |
| `/api/db` | 8 | 7 | 0 | Notes/observations/leads CRUD; the DELETE on `property-notes/:noteId` is unguarded. Three of these 8 patterns are the GET+POST twins on `:propertyId` that collapse to 5 unique paths |
| `/api/context` | 7 | 0 | 0 | Weather/air/fires/seismic/EO/dossier/enrich; reads are plausibly public, the two POSTs are not |
| `/api/auth` | 6 | 3 | 5 | Includes `dev-login` handler pair and `seed-if-empty` |
| `/api/mcp` | 3 | 0 | 0 | SSE + two message POSTs — no identity check |
| `/api/agent` | 2 | 0 | 0 | `run`, `stream` — tool execution with budget field but no auth |
| `/api/analytics` | 2 | 0 | 0 | `area-summary`, `bigquery` (a warehouse query with no auth) |
| `/api/valuation` | 2 | 0 | 2 | `anomaly-scan`, `appeal/generate-packet` |
| `/api/tiles` `/api/map` `/api/layers` | 6 | 0 | 1 | Consistent with public-first map (D-01) — **intended public** |
| `/api/streetview` `/api/places` `/api/property` | 8 | 0 | 6 | GMP proxies + enrichment |
| `/api/earth-engine` | 4 | 0 | 0 | Status `:5222`, catalog `:5244`, plus the two tile aliases `:5282` (`:layerOrYear` and `:layerId`). Corrected from 2; terrain remains explicitly "not implemented" |
| `/api/storage` | 2 | 2 | 2 | SAS mint correctly authenticated |
| `/api/gemini` `/api/spatial-analyze` `/api/gisAgent` `/api/search` | 4 | 0 | 2 | AI + search surfaces |
| `/api/proxy` | 1 | 0 | 0 | `app.all` `:647` — the outbound egress allowlist surface (AGENTS §13 dual-write partner) |
| identity + workflow singletons | 12 | **11** | 2 | `register-tenant`, `workspaces`, `onboard`, `invite`, `add-member`, `validateAccess`, `user`, `impersonate`, `stop-impersonation`, `process-geojson`, `recompute-tiles`, plus `/api/health`. **Correction:** Guarded was stated as 12 (= the row total); `/api/health` `:877` is deliberately unguarded and public, so 11. This single row was why the old table summed to 32 guarded while §12.1 said 31 |
| `/api/dev-login` | 1 | 0 | 1 | Standalone `app.post` `:1033` twin of `/api/auth/dev-login` `:1032`; `devLoginLimiter`, no guard |
| `/api/cct-cadastre` | 2 | 0 | 0 | `app.all` `:824` base + `/*splat` (Express 5 requires the paired literal) |

### 12.3 Endpoints with no detectable identity check (the working list)

Grouped, all cited to `server.ts`:
`/api/health:877` (intended public) · `/api/auth/dev-login:1032` + `/api/dev-login:1033` ·
`/api/places/nearby:2010` · `/api/places/nearbySearch:2098` · `/api/streetview/static:2570` ·
`/api/map/static-thumbnail:2773` · `/api/property/streetview-availability:2809` ·
`/api/admin/bootstrap:2851` · `/api/auth/status:2942` · `/api/auth/seed-if-empty:3234` ·
`/api/property/context/enrich:3457` · `/api/context/property-dossier:3508` ·
`/api/context/weather:3559` · `air-quality:3588` · `fires:3719` · `seismic:3786` ·
`earth-observation:3820` + `POST:3851` · `/api/map/style-config:3895` · `/api/maps/session:3909` ·
`/api/maps/tiles/:session/:z/:x/:y:3969` · `/api/streetview/metadata:3998` ·
`/api/maps/solar:4030` · `placesNearby:4158` · `autocomplete:4243` · `addressvalidation:4289` ·
`places:4336` · `places/:placeId:4362` · `places/photo/:photoName:4412` · `routes:4437` ·
`/api/property/enrichment/:propertyId:4465` · `/api/tiles/traffic:4485` ·
`/api/tiles/properties/:z/:x/:y.pbf:4492` · `/api/tiles/:layerId/:z/:x/:y.pbf:4680` ·
`/api/layers/udz:4740` · `/api/gisAgent:4745` · `/api/agent/run:4877` · `/api/agent/stream:4958` ·
`/api/mcp/sse:5167` · `/api/mcp/messages:5211` · `/api/mcp/message:5212` ·
`/api/earth-engine/status:5222` · `catalog:5244` · `/api/analytics/area-summary:5319` ·
`/api/analytics/bigquery:5419` · `/api/planning/parcel/:id/pre-screen:6021` · `potential:6049` ·
`accessibility/:id:6065` · `resilience/:id:6079` · `changes:6091` · `hotspots:6108` ·
`simulate-infrastructure:6120` · `participatory/submissions GET:6140` `POST:6151` ·
`observatory/metrics:6165` · `observatory/report:6177` · `agent/execute:6197` ·
`suitability/evaluate:6229` · `dossier/generate:6302` · `dossier/verify/:sha256:6514` ·
`/api/valuation/anomaly-scan:6562` · `appeal/generate-packet:6634`.

Triage for the plan (this distinction matters — do not flatten it):
**intended public** (health, tiles, style-config, weather/air/fires/seismic, static imagery,
`dossier/verify/:sha256` seal check) · **must authenticate** (everything mutating or
tenant-scoped, the `/api/maps/*` and `/api/places/*` quota-bearing proxies, `/api/agent/*`,
`/api/mcp/*`, `/api/analytics/bigquery`, `/api/valuation/*`) · **must be removed or
environment-gated** (`dev-login`, `seed-if-empty`, `admin/bootstrap`).

### 12.4 Contract shape

Auth: `Authorization: Bearer <Firebase ID token>`; extracted by `extractBearerToken`
(`authGuard.ts:82`), verified by `requireAuth()` (`server.ts:502`). Errors are JSON with a `code`
and `message`; user-safe messages with server-only stack traces (repo convention). AI absence
returns `200 {fallback:true}`. SSE endpoints emit an event stream consumed by
`UnifiedIntelligenceRail.tsx`. Request/response field-level schemas per endpoint are **TBD**: they
are not declared as shared types, which is itself a finding — the contracts live implicitly in
handler bodies. PROPOSED: derive a typed contract per route family and assert it in
`test:quality`.

### 12.5 Proposed endpoints

Only where a requirement needs them, and labelled: `GET /api/me/capabilities` (capability matrix
without leaking role strings), `POST /api/agent/run` **with auth + budget enforcement** (fixing an
existing gap rather than adding a surface), `DELETE /api/tenants/{id}` (admin lifecycle), and
`GET /api/reports/{id}.pdf` (dossier retrieval). Anything else in [06 §11](./06-IMPLEMENTATION-PLAN.md).

## 13. Authentication

Email/password Firebase Auth; identity learned twice — custom claims (`role`, `tenantId`,
`superadmin`) and the `users/{uid}` document, **claims first, profile second**, precisely because
the profile is client-writable within limits.

```mermaid
sequenceDiagram
  participant B as Browser
  participant FA as Firebase Auth
  participant FS as Firestore
  participant API as Express
  B->>FA: signInWithEmailAndPassword
  FA-->>B: ID token (claims: role, tenantId)
  B->>FS: onSnapshot users/{uid} (owner read allowed)
  FS-->>B: profile (role, tenantId, browseMode)
  Note over B: claims trusted, profile reconciles display and extra fields
  B->>API: POST /api/... Authorization: Bearer <token>
  API->>FA: verifyIdToken (requireAuth)
  API-->>B: 200 payload or 401
  Note over B,API: Token expires ~1 h, SDK refreshes silently
  B->>FA: onAuthStateChanged(null) on signOut
  FA-->>B: session cleared → route guard redirects to /sign-in
```

Lifecycle details and gaps: silent refresh is handled by the SDK; there is no server session, so
"expired session" surfaces as a 401 from `/api/*` and a rules denial in Firestore. Admin claims
are minted server-side (`firebase-admin` in the `auth`/`admin` flows) — the exact mechanism and
its trigger points are **TBD** (needs `src/pages/SignInPage.tsx`, `RegisterTenantPage.tsx`, and the
`/api/auth/*` handlers read in full; `setCustomUserClaims` is the search key).
`src/main.tsx` also registers `/sw.js` and shows an `EnvWarningBanner` when
`VITE_GOOGLE_MAPS_PLATFORM_KEY` is absent, with a "Bypass Warning" escape.

## 14. Authorization

Three planes; **the weakest one determines actual behaviour**:

| Plane | Where | Coverage today |
|---|---|---|
| Firestore/Storage rules | `firestore.rules` (463 L), `storage.rules` (26 L) | Mature for the collections it names: claim-only super-admin, anti-escalation on create/update, tenant match on writes. Detail: [05 §14](./05-BACKEND-SCHEMA.md) |
| Server middleware | `requireAuth()` `server.ts:502`; `adminRequireRole()` `:484`; `authGuard.ts` `createRequireAuth:89`, `createRequireRole:113`, `enforceSearchAccess:148` | **31 of the 105 `/api` path patterns are guarded at registration — 28 of the 99 unique endpoint paths (FACT 2026-10-08, `server.ts` parse); handler-level token checks remain UNRESOLVED (see §12.1).** The previous "31 of 99 endpoints + 5 handler checks; 63 with no check" mixed a pattern numerator with a path denominator and did not survive re-derivation. Also: the server uses admin credentials, so an unguarded route can bypass rules entirely |
| Client guards | `RequireAuth`, `TenantAuthGuard`, nav hiding, `ImpersonationProvider` | UX only |

Custom per-tenant roles stored in `tenants/{t}/roles` are **not read by rules** — so "permissions"
in the tenant UI are, so far, data rather than enforcement (PRD-FR-005 gap). RLS exists only in
the unapplied PostGIS schema, and the current single-owner `pg` pool would bypass it anyway.

**TRD-SEC-001** (required): every state-changing endpoint authenticates and authorises
tenant-and-owner, declared in one route table, and proven by an automated isolation test.
**TRD-SEC-002** (current): claims-first resolution order.
**TRD-SEC-003**: no self role/tenant mutation, enforced in rules today; must also be enforced in
the admin write path.
**TRD-SEC-004**: object-storage writes confined to `users/{uid}/`.
**TRD-SEC-005**: agent and MCP surfaces authenticate before tool execution and honour budget.
**TRD-SEC-006**: explicit JSON body size limit.
**TRD-SEC-007**: provenance present on every statutory/derived figure at the API boundary, so the
UI cannot be the only place that knows.
**TRD-SEC-008**: analytics initialised only after consent.
**TRD-SEC-009**: transport hardening — HSTS/CSP/X-Content-Type-Options/frame-ancestors on the API
host (absent: no `helmet`, and no manual header strings in `server.ts`).

## 15. Data Flow

Canonical loop (erf → decision), the sequence a QA test should mirror:

```mermaid
sequenceDiagram
  participant U as Analyst
  participant MP as MapPage
  participant API as server.ts
  participant SRC as CoCT ArcGIS / OSM
  participant FS as Firestore
  U->>MP: type "Erf 1029 Retreat"
  MP->>API: GET /api/places/... or erf lookup
  API->>SRC: HTTP fetch (timeout + allowlist)
  SRC-->>API: feature + attributes
  API-->>MP: PropertyDetail-ish payload (EPSG:4326 [lng,lat])
  MP->>FS: read cached erfs / userPreferences
  U->>MP: buffer 500 m
  MP->>MP: Turf buffer + intersect (client)
  MP->>API: POST /api/spatial-analyze (optional server compute)
  API-->>MP: result + provenance
  MP->>U: render + source chips + rates
  U->>MP: save to project
  MP->>FS: drawings / annotations / saved_projects write (rules enforced)
```

Other flows: agent run/stream ([03 FLOW-014](./03-APP-FLOW.md)), upload
(`FLOW-016`), tenant admin (`FLOW-012`).

## 16. State Management

| Kind | Mechanism | Notes |
|---|---|---|
| Local | `useState`/refs in components | MapPage holds a large amount of transient map state |
| Global client | 10 React contexts + zustand stores | Provider order is load-bearing (auth → profile → workspace → connection → compare → environmental → impersonation → theme → overlay registry) |
| Server state | Firestore `onSnapshot` + `fetch` hooks | No react-query; manual invalidation |
| Persistence | `userPreferences/{uid}`, `layer_preferences/{uid}`, `localStorage`, IndexedDB, `/sw.js` | Debounce floors ≥2000 ms Firestore / 1000 ms localStorage (policy; verify in `MapPage.tsx`, `useMapSessionPersistence.ts:128`) |
| Cache invalidation | Ad hoc | The clearest architectural weakness in the frontend: a rule ("never show a figure whose source is older than X") needs one place to enforce it |

## 17. Integration Requirements

| ID | Integration | Purpose | Auth | Data | Failure/retry | Env var names |
|---|---|---|---|---|---|---|
| TRD-INT-001 | CoCT ArcGIS / Open Data | Parcels, zoning, valuation roll | public REST, no key; `allowedDomains` on `/api/proxy` | geometry + attributes | timeout required; `{fallback:true}`; pagination bounded | — |
| TRD-INT-002 | Gemini (`@google/genai`) | parseQuery/chat/insights/areaSummary, planner | server key | scrubbed PII only | missing key → 200 fallback | `GEMINI_API_KEY` |
| TRD-INT-003 | Firebase AI Logic | on-device-preferred client AI | client env trio | prompts | degrade to server path | `VITE_FIREBASE_AI_*` |
| TRD-INT-004 | Algolia | parcel search | admin key server / search key client | indexed property docs | search failure → local erf fallback | `ALGOLIA_*`, `VITE_ALGOLIA_*` |
| TRD-INT-005 | Google Maps Platform | Places, Street View, Routes, Solar, Tiles session | key server-side, `mapsLimiter` | queries + photo refs | quota errors must not surface as empty data | `VITE_GOOGLE_MAPS_PLATFORM_KEY` |
| TRD-INT-006 | Azure Blob | uploads | SAS minted per user | files under `users/{uid}/` | provider falls back to an unprovisioned bucket — a trap | `AZURE_STORAGE_*`, `VITE_AZURE_STORAGE_*`, `VITE_STORAGE_PROVIDER` |
| TRD-INT-007 | Firebase Auth/Firestore/Functions | identity, data, some triggers | SDK | everything | rules denials surfaced to user | `VITE_FIREBASE_*` |
| TRD-INT-008 | BigQuery | batch analytics | service account | aggregates | unauthenticated route today — must be fixed before exposure | `BIGQUERY_PROJECT_ID`, `GOOGLE_APPLICATION_CREDENTIALS` |
| TRD-INT-009 | Earth Engine | terrain/EO | key | NDVI, elevation | explicitly "not implemented" for terrain | `GOOGLE_EARTH_ENGINE_API`, `VITE_EE_API_KEY`, `VITE_EARTH_ENGINE_*` |
| TRD-INT-010 | STAC / Sentinel-2 | imagery, NDVI | public + tokens | COG refs | pilot-stage | — |
| TRD-INT-011 | OpenCage | geocoding fallback | key | queries | fallback to OSM | `VITE_OPENCAGE_API_KEY` |
| TRD-INT-012 | GA4 | product analytics | client id | consented events only | default denied | `VITE_GA4_MEASUREMENT_ID` |
| TRD-INT-013 | MCP (outbound) | expose tools to external agents | **TBD — none detected today** | tool calls | must not execute tools unauthenticated | — |

Rate limits are expressed as `express-rate-limit` limiter instances per family (§12.2); numeric
windows are TBD per limiter definition and should be pinned into this table.

## 18. Security Requirements

**Verified today:** ID-token verification where guards exist; claim-only super-admin in rules with
an email-based grant removed (46 rule sites); anti-self-escalation on create/update; per-user SAS
confinement; CORS scoped to `/api`; 57 rate limiters; PII scrub at the LLM boundary;
consent-denied analytics; gitleaks `security:scan`/`security:protect` + a security-scan workflow;
body-size bound on urlencoded; `dist/` immutable asset caching.

**Gaps / required (PROPOSED unless marked CURRENT-failing):**

| Concern | Requirement |
|---|---|
| Authorization parity | TRD-SEC-001 — route-table guard policy + isolation tests (currently failing, P0) |
| Dev-only endpoints | Environment-gate or delete `dev-login`, `seed-if-empty`, `admin/bootstrap`; a `NODE_ENV` check must be *proven*, not assumed |
| Security headers | TRD-SEC-009 — HSTS, CSP, `X-Content-Type-Options: nosniff`, frame-ancestors on the API host (`helmet` absent, no manual equivalent found) |
| CSRF | Not applicable while auth is `Bearer` header-based; becomes applicable the moment any cookie session is introduced — record this so nobody adds cookie auth casually |
| XSS | React escapes by default; risk concentrates in `dangerouslySetInnerHTML`, AI-rendered markdown, and Street View/tile `src` interpolation — audit needed (TBD) |
| Injection | Drizzle parameterised queries; ESRI `where` clauses must be server-composed; audit string-concatenated ArcGIS queries (TBD) |
| SSRF | `/api/proxy` uses an `allowedDomains` allowlist. Browser-gateway hosts must land in both `tool.egress` and the proxy list. Direct server-side hosts (solar/places) are declared in `tool.egress` only and inventoried in `docs/engineering/domains/agent-core.md` § Egress enforcement — adding them to the proxy would widen client-reachable egress |
| Uploads | MIME + size validation before accepting metadata records; SAS must not be re-usable across users |
| Secrets | Names documented here, values never; no `VITE_`-prefixed secret (SC-04 review); `FIREBASE_SERVICE_ACCOUNT_KEY` must stay server-only |
| Dependency | `@google/generative-ai` unused (remove); duplicate router/animation majors reconcile; Dependabot + CodeQL + gitleaks workflows exist (CURRENT) |
| Least privilege | Postgres: single owner role bypasses RLS; SC-07 requires a second role that sets `app.tenant_id` |
| Logging/PII | No structured log format found; ensure no parcel owner fields in logs (TBD) |
| Encryption | TLS in transit everywhere (platform); no field-level encryption at rest documented — acceptable at current risk, must be a stated decision if enterprise buyers appear |

## 19. Performance Requirements

Measured today: Lighthouse Landing 33 / Map 58 in `docs/qa/lighthouse-baseline.md`; desktop
performance 82 against a ≥80 target in the app-map QA report (two different instruments and dates —
one budget must be adopted). Bundle: server bundle 21 MB (+35 MB map); client chunks
`vendor-gis` 1,040 kB, `vendor-firebase` 621 kB, `MapPage` 387 kB, `vendor-turf` 363 kB.

| ID | Requirement |
|---|---|
| TRD-PERF-001 | Tile/layer fetch: mount raster under vector, dedupe identical in-flight requests, no per-layer fetch storm at a given zoom |
| TRD-PERF-002 | Parcel identification to first render < 2 s warm, < 4 s cold (PROPOSED target) |
| TRD-PERF-003 | Spatial computation off the main thread or bounded by feature count; large-N portfolio analysis must not block interaction (currently unbounded — ADR-003) |
| TRD-PERF-004 | Preference writes stay debounced ≥2000 ms with `clearTimeout` cleanup; instant-feedback inputs (draw, pan, zoom, sliders) must **not** be debounced |
| TRD-PERF-005 | 3D/massing budget: lazy-load, no GMP cost without a key |
| TRD-PERF-006 | Route-level code splitting preserved; landing chunk stays free of firebase/maplibre imports (an existing, deliberate optimisation — keep it) |
| TRD-PERF-007 | Server: every upstream fetch has a timeout; every list query has a `LIMIT`; no N+1 across parcel lookups |

## 20. Scalability Requirements

Evidence says: one tenant per user, one API host on App Service, a 25-connection pool, no queue,
no cache, no server-side spatial index. There is **no** current need for horizontal scale, and
this document explicitly rejects speculative architecture. The scalability requirements that are
real:

1. **Cost scale** — quota-bearing proxies (Maps, BigQuery, Gemini) must be attributed per tenant,
   not per process, before user count grows (D8/D20).
2. **Data scale** — the 700k-parcel cadastre archive (D18 PMTiles) is the only credible
   large-data path; per-feature Firestore writes will not scale to it.
3. **Compute scale** — when N>250 features enter a computation, a server path is required
   (D21), which is exactly what the dormant PostGIS/BigQuery decisions assumed.
4. **Operational scale** — a 240-file, 8.6k-line commit on an unpushed local `master` is a
   delivery-scalability problem before it is anything else ([06 §17](./06-IMPLEMENTATION-PLAN.md)).

## 21. Reliability and Failure Handling

| ID | Requirement | Status | Evidence / gap |
|---|---|---|---|
| **TRD-REL-001** | Every upstream dependency degrades to an explicit, labelled fallback rather than an error state — AI returns `{fallback:true}` with HTTP 200, quota and unavailability are surfaced as `isQuotaExceeded`/`isUnavailable` without hot-looping, and the connection layer reports offline/slow to the shell | **CURRENT (partial)** | `server.ts` AI routes, `ConnectionHealthProvider`, [03 §16](./03-APP-FLOW.md); tile and ArcGIS paths have no equivalent contract |
| **TRD-REL-002** | Requests that outlive a process restart are either queued or forbidden: long-running work (`/api/recompute-tiles`, import, dossier generation) has a durable job record with a state machine, retry policy, and dead-letter path | **ABSENT (PROPOSED)** | `jobs/{jobId}` records are written but no worker reads them; a deploy mid-request loses the work silently — see IMP-018 |
| **TRD-REL-003** | Bounded retries with backoff and a circuit breaker on upstream fetches, plus a documented budget per caller so one tenant cannot exhaust a shared quota | **ABSENT (PROPOSED)** | no retry helper found around upstream `fetch`; only the client-side claims-resolution loop retries (30 × 200 ms) |
| **TRD-REL-004** | Failed lazy-loaded chunks and crashed routes are contained by the error boundary and offered a reload path rather than a blank panel | **CURRENT** | `main.tsx` `ErrorBoundary`, `LoadingFallback` |

The gap that matters operationally is TRD-REL-002: without a queue, the only honest reliability
statement for the app is "the process must not restart while work is in flight". Alerting is absent
(TRD-OBS-003), so a failure of this kind is discovered by a user, not by the team.

## 22. Observability

| ID | Requirement | Status |
|---|---|---|
| TRD-OBS-001 | Dependency-free `GET /api/health` + post-deploy smoke (`npm run smoke`) | CURRENT |
| TRD-OBS-002 | `traceId` propagated through request context and agent context (`ctx.traceId`); structured logs | PARTIAL — traceId convention exists; log format/level policy **TBD** |
| TRD-OBS-003 | Metrics per API family (latency, error rate, upstream quota), plus alerting on 5xx and budget exhaustion | **ABSENT** — no APM/crash dependency found |
| TRD-OBS-004 | Durable audit for identity, tenancy, statutory-data edits, AI writes | PARTIAL — see [05 §17](./05-BACKEND-SCHEMA.md) |
| TRD-OBS-005 | Client diagnostics (maps diagnostics, Firestore diagnostics) restricted to `/app/*` | CURRENT (deliberately excluded from public routes for paint cost) |

## 23. Accessibility Technical Requirements

**TRD-A11Y-001** semantic landmarks and headings, a real skip link, and one `<main>` per route —
CURRENT as of 2026-11-29. The landmark is owned by the layouts
(`src/layouts/AppLayout.tsx:475`, `src/layouts/PublicLayout.tsx:172`, both
`id="main-content"`); the outer `<Suspense>` fallback in `src/App.tsx` no longer
renders a `<main>`, so a public-route lazy swap no longer nests a second
`role="main"` inside the layout's landmark. Guarded by
`scripts/qa/verify-main-landmark-contract.test.mjs`. **TRD-A11Y-002** visible `focus-ring`
token, keyboard operability of the map tools and dialogs, focus returned on close, and error
summaries tied to fields via `aria-describedby`. **TRD-A11Y-003** contrast in both themes,
`prefers-reduced-motion` respected (CURRENT via `MotionConfig`), 44 px targets (CURRENT in map
controls). Target **WCAG 2.2 AA (PROPOSED)**; `@axe-core/playwright` assertions exist in the
`e2e-verification/` specs, which means the claim is at least machine-checkable — **but they do not run
in CI** (CORRECTION 2026-10-08: the prior text said "axe-puppeteer runs in CI (CURRENT)"; no puppeteer
dependency exists and `grep -rn "playwright\|axe" .github/workflows/` returns nothing, so the CURRENT
status of the automated a11y gate is **ABSENT**, not CURRENT). Non-visual equivalence for spatial data
(attribute table and text descriptions of map state) is the hard problem here and is currently unmet.

## 24. Testing Strategy

**Exists (CURRENT):** `npm run test:quality` → `tsx src/services/planning/capewise-quality.regression.test.ts`
(1,020 L, **40 checks**, `SUMMARY passed=40 failed=0` recorded) — CI runs it directly
(`ci.yml:87-96`); ESLint + `tsc --noEmit` + build in the `validate` job; CodeQL and security-scan
workflows; 10 GitHub workflows total; Playwright suites in `e2e-verification/` (1,244 L
`verification.spec.ts` plus map probes, two configs, intentionally split) using
`@axe-core/playwright` — **not axe-puppeteer, and not in CI** (CORRECTION 2026-10-08: the text asserted
"axe-puppeteer", a package that does not exist in `package.json`; the real dependency is
`@axe-core/playwright` `^4.13.0` at `package.json:148`, and `grep -rn "playwright\|axe"
.github/workflows/` returns nothing, so no workflow runs these specs. The two configs are
`playwright.config.ts` and `playwright.appmap.config.ts`, both `testDir: 'e2e-verification'`;
`verification.spec.ts` itself is 1,244 L of 2,580 L across 6 specs);
Lighthouse CI; `scripts/qa/*` harnesses including `verify-documented-scripts.mjs`; smoke script;
`src/fixtures/mockParcelFixtures.ts`.

**Structurally absent:** any unit or component test runner; database/migration tests; isolation
(authorization) tests; contract tests for the implicit API schemas; coverage measurement (none is
configured — do not quote a coverage number).

**Recommended (PROPOSED)** — gates 1-2 already exist and are CI-wired; gates 3-7 are the missing
layer. Each is stated as an executable check, not an aspiration.

| ID | Requirement | Gate | Status |
|---|---|---|---|
| **TRD-TEST-001** | Static gate stays first and cheap: `eslint --quiet`, `tsc --noEmit`, plus the authorization-parity and documented-script verifiers from §28 so a new unclassified route cannot merge | G1 | PARTIAL — lint/tsc wired, parity verifier absent |
| **TRD-TEST-002** | Behavioural gate for pure logic: a component/unit runner (Vitest — one dev dependency, no runtime cost) covering value formatting, geometry helpers, guards, and forms. Every fix in [06 §9](./06-IMPLEMENTATION-PLAN.md) that claims a numeric or contractual behaviour needs a home for its test here | G3 | **ABSENT** — no runner configured |
| **TRD-TEST-003** | Isolation gate: the §14 authorization matrix executed as cross-tenant tests (A's id, B's token → 403; no token → 401) for every route classified tenant-scoped. This is the only way TRD-SEC-001 can be called done | G7 | **ABSENT** |
| **TRD-TEST-004** | Journey gate: Playwright specs mirroring [03 §9](./03-APP-FLOW.md) flows, each asserting the observed end state rather than the absence of an error, with axe on every journey plus one reduced-motion pass | G5, G6 | PARTIAL — specs exist in `e2e-verification/`, not mapped to flow IDs |
| **TRD-TEST-005** | Data gate: migrations and PostGIS DDL applied against an ephemeral database in CI before the schema-dependent suites run, so a broken migration fails the build instead of the deploy | G4 | **ABSENT** (see SC-06, D1 in [05 §22](./05-BACKEND-SCHEMA.md)) |

The 40-check `test:quality` suite stays the fast regression layer; the proposal adds the two layers
it cannot cover — per-behaviour tests (TRD-TEST-002) and tenant isolation (TRD-TEST-003). Coverage
percentage remains unmeasured and must not be quoted.

## 25. Development Environment

```bash
nvm use 22                      # Node 22 is the repo convention
npm ci                          # npm + package.json only; never pnpm/yarn
cp .env.example .env            # fill NAMES as documented in §26 — values are yours
npm run dev                     # tsx server.ts → Vite middleware + /api in one process
npm run build                   # vite build + esbuild → dist/server.cjs
npm run lint                    # eslint src/ && tsc --noEmit
npm run test:quality            # the 40-check regression harness
npm run security:scan           # gitleaks
npm run seed                    # tsx scripts/seed.ts (local dev accounts)
npx playwright test             # e2e-verification/ suites
```
Firebase emulator config exists (`apphosting.emulator.yaml`, `firebase-blueprint.json`); the
Azure-hosted API and the CoCT/OSM/GMP upstreams cannot be emulated, so several paths are only
verifiable in a deployed environment — say so rather than claiming a local pass
([AGENTS §18.6](../../AGENTS.md) discipline; see [06 §21](./06-IMPLEMENTATION-PLAN.md)).

## 26. Configuration and Environment Variables

**Names and purpose only. No values appear in this suite.** `.env*` is gitignored
(`!.env.example`); `seeded_credentials.json` and `credentials_export.md` are also ignored.

Server: `SQL_HOST` `SQL_DB_NAME` `SQL_USER` `SQL_PASSWORD` (+ `SQL_ADMIN_USER`
`SQL_ADMIN_PASSWORD` for migration tooling — note `POSTGRES_URL` **does not exist** in code,
despite README claims) · `GEMINI_API_KEY` · `FIREBASE_SERVICE_ACCOUNT_KEY` ·
`GOOGLE_APPLICATION_CREDENTIALS` · `BIGQUERY_PROJECT_ID` · `GOOGLE_EARTH_ENGINE_API` ·
`ALGOLIA_APP_ID` `ALGOLIA_INDEX_NAME` `ALGOLIA_ADMIN_KEY` · `AZURE_STORAGE_ACCOUNT`
`AZURE_STORAGE_CONTAINER` `AZURE_STORAGE_CONNECTION_STRING` · `APP_URL` `MY_APP_URL` ·
`ADMIN_EMAILS` · legacy `MY_GEMINI_API_KEY` (AI-Studio era, should be retired).
Runtime extras seen in code: `CLOUD_SQL_CONNECTION_NAME` (with a hardcoded legacy
`studio-…:asia-southeast1:urban-property-db` default and a `host === 'production-cloud-sql'`
magic-string branch — both must be removed; fail closed instead), `NODE_ENV`.

Client (build-time inlined, therefore public): `VITE_FIREBASE_*` ( nine `API_KEY`, `AUTH_DOMAIN`,
`PROJECT_ID`, `STORAGE_BUCKET`, `MESSAGING_SENDER_ID`, `APP_ID`, `DATABASE_ID`),
`VITE_FIREBASE_AI_PROVIDER` `VITE_FIREBASE_AI_DEFAULT_MODEL` `VITE_FIREBASE_AI_INITIALIZATION_MODE`,
`VITE_GOOGLE_MAPS_PLATFORM_KEY`, `VITE_ALGOLIA_APP_ID` `VITE_ALGOLIA_SEARCH_KEY`
`VITE_ALGOLIA_INDEX_NAME`, `VITE_AZURE_STORAGE_ENDPOINT` `VITE_AZURE_STORAGE_CONTAINER`,
`VITE_STORAGE_PROVIDER` (`azure` required in production), `VITE_ADMIN_EMAILS`,
`VITE_GA4_MEASUREMENT_ID`, `VITE_OPENCAGE_API_KEY`, `VITE_EE_API_KEY`,
`VITE_EARTH_ENGINE_CLIENT_EMAIL` / `VITE_EARTH_ENGINE_PRIVATE_KEY` (**review: a `VITE_`
private key is a category error — SC-04**).

## 27. Build and Deployment

`npm run build` produces the static client plus a bundled `dist/server.cjs`
(esbuild, `--define:import.meta.env=process.env`). Release paths: `npm run deploy:hosting`
(`scripts/deploy-firebase.sh`), `deploy:azure` (`deploy-azure.sh`), `deploy:all`, and `smoke`.
`firebase.json` serves `dist/` with SPA fallback, immutable hashed `/assets` caching, security
headers for the static origin, and Cloud Functions on runtime `nodejs24` deployed separately.
**Order matters:** deploy the API before the client when the client calls a new endpoint; deploy
rules before either when a new collection appears; run migrations before code that expects them
(expand → migrate → contract).

| ID | Requirement | Status |
|---|---|---|
| **TRD-DEP-001** | A release is reproducible from a committed lockfile and one build command per artifact (`npm ci && npm run build` → `dist/` + `dist/server.cjs`); no deploy step edits source or installs a package at release time | CURRENT (npm + `package-lock.json` only; no Docker/monorepo) |
| **TRD-DEP-002** | Deploy order is declared, not remembered: rules → migrations → API → client → smoke probe, with the order encoded in the release workflow rather than in prose | **PARTIAL (PROPOSED)** — `deploy:all` exists, ordering is documented convention only; see [06 §17](./06-IMPLEMENTATION-PLAN.md) |
| **TRD-DEP-003** | Every release is reversible within minutes: hosting serves a prior immutable build, the API rolls back to the previous App Service slot/image, and a schema change ships expand-first so the rollback never strands data | **PARTIAL** — content-hashed `/assets/*` make the client rollback real; the Postgres side has no migration state to roll back to (§29, SC-06) |

## 28. CI/CD

Ten workflows: `ci.yml` (push/PR on `[master, main]`; `validate` = eslint `--quiet`,
`tsc --noEmit`, build, `npx tsx …capewise-quality.regression.test.ts`), `codeql.yml`,
`security-scan.yml`, `lighthouse-ci.yml`, `deploy-production.yml`, `firebase-hosting-merge.yml`,
`pr-labeler.yml`, `pr-title-lint.yml`, `dependabot-automerge.yml`, `release.yml`. Local gate:
`.githooks` via `npm run prepare` (`core.hooksPath`). `AGENTS.md §11` still references a composite
`run-gates` action that `ci.yml` does not use — reconcile rather than restate.

**CI gap:** nothing in CI enforces the authorization matrix (§14), bundle size, or the documented
route table, so the two most likely regressions (an unauthenticated route; a grown chunk) are
invisible to the pipeline.

## 29. Backup / Restore / Disaster Recovery

No backup or restore tooling, schedule, or runbook exists in the repository. Native
point-in-time recovery may be enabled at the platform level and is **TBD — external state**. Until
verified: any destructive schema or data change requires a manual export first, and the plan's
Phase gates must include a restore rehearsal ([06 §17](./06-IMPLEMENTATION-PLAN.md)). Single-region
topology and one unpushed trunk commit are the current disaster scenarios
([01 §22 R-11](./01-PRODUCT-REQUIREMENTS.md)).

## 30. Technical Debt Register (prioritised)

| # | Debt | Impact | Priority |
|---|---|---|---|
| TD-01 | 63 endpoints without a detectable identity check, incl. admin bootstrap and BigQuery | tenant exposure, quota abuse | **P0** |
| TD-02 | Fabricated statutory/geometric defaults (`'SR1'`, `500`, `2100000`, `'2023 GV Roll'`, `statutory_verified`, synthetic SG26) | destroys the trust claim | **P0** |
| TD-03 | CRS reprojection correctness (mirrored longitude; no `proj4` dependency despite docs) | wrong geometry | **P0** |
| TD-04 | Nine duplicated statutory rate factors | wrong rates after a roll change | **P0** |
| TD-05 | No security headers on the API host; no helmet | click-jacking/MIME sniffing | P1 |
| TD-06 | Dual-store entities without a transaction | ghost rows | P1 |
| TD-07 | No unit/component test layer; no isolation tests | regressions ship silently | P1 |
| TD-08 | PostGIS schema described as live, dormant in fact | misdirected architecture work | P1 |
| TD-09 | Documentation drift (28 verified divergences; phantom scripts `test:security`, `dev:frontend`, `dev:api`; phantom deps `deck.gl`, `cobe`, `pdfmake`, `proj4`) | wrong decisions by humans and agents | P1 |
| TD-10 | No migrations under version control; `drizzle/` absent | unreproducible schema | P1 |
| TD-11 | Duplicate runtime deps: `react-router` 8 + `react-router-dom` 7, `motion` + `framer-motion`, two eslint configs, two layer registries, three deprecated search components | build fragility, confusing imports | P2 |
| TD-12 | `@google/generative-ai` declared, zero imports | dead weight, wrong-doc signal | P2 |
| TD-13 | 21 MB server bundle + 1 MB `vendor-gis` chunk | deploy and first-load cost | P2 |
| TD-14 | Legacy Cloud SQL default + magic-string host branch | silent cross-region targeting | P2 |
| TD-15 | No observability (metrics/alerting) or documented retry policy | undiagnosed incidents | P2 |
| TD-16 | `src/jobs`/`src/workers` wiring unclear with no queue/scheduler | false reliability | P2 |
| TD-17 | Trunk hygiene: 240-file commit unpushed on local `master`; `main` diverged; 28 stash refs | recovery risk | P1 |

## 31. Technical Risks

Beyond §30: the single-process API is both the static host and every privileged boundary, so one
middleware mistake is global; Firestore rules and server middleware can disagree with no test that
notices; implicit API contracts mean a handler change can break a caller with no type error; and
the agent/MCP surface executes tools — an unauthenticated one is a remote-cost and remote-data
risk, not merely a data leak.

## 32. Technical Requirement Matrix

| TRD | Requirement | Satisfies PRD | Gate |
|---|---|---|---|
| TRD-ARCH-001 | One SPA + one Express process, `/api` rebase via interceptor | FR-008, FR-011 | build + smoke |
| TRD-ARCH-002 | Firestore-first state model with explicit server-state ownership rules | FR-013..019, NFR-011 | code review + component tests |
| TRD-ARCH-003 | One canonical module per computation (statutory, spatial, zoning) | FR-010, FR-011, BR-002 | Gate 2 assertion + grep gate |
| TRD-ARCH-004 | Declared single authoritative store per entity | FR-019, NFR-011 | Gate 3 |
| TRD-ARCH-005 | Registry-driven layers (no per-layer code paths) | FR-007, FR-023 | Gate 5 |
| TRD-SEC-001..009 | §14, §18 | FR-001..007, NFR-005, NFR-007 | Gate 7 (isolation + gitleaks) |
| TRD-INT-001..013 | §17 per-integration contract | FR-008..011, 020, 024 | Gate 5 + timeout assertions |
| TRD-PERF-001..007 | §19 | NFR-004, FR-009, FR-035 | lighthouse-ci + bundle budget |
| TRD-OBS-001..005 | §22 | NFR-013, NFR-006 | deploy checklist |
| TRD-REL-001..004 | §21 | NFR-008, FR-037 | fault-injection walkthrough |
| TRD-TEST-001..005 | §24 | NFR-012, GOAL-008 | all gates |
| TRD-DEP-001..003 | §26..§28 | NFR-009, NFR-015 | release runbook |
| TRD-A11Y-001..003 | §23 | NFR-002 | axe in CI |
