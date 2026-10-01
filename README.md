<!--
/**
 * ============================================================
 * FILE: README.md
 * PURPOSE:
 *   Canonical onboarding and reference documentation for the
 *   CapeWise Urban Property Intelligence repository. Describes
 *   the product vision, technology stack, architecture,
 *   deployment topology, design system, and contributor
 *   guidelines for humans and AI agents.
 *
 * RESPONSIBILITIES:
 *   - Serve as the single entry-point document for the codebase
 *   - Document stack claims, deployment paths, and env contracts
 *   - Remain truthful to AGENTS.md and the verified codebase
 *   - Put quickstart, navigation, and first-run checks first
 *
 * ARCHITECTURE ROLE:
 *   Consumed by humans, CI, and AI agents on first contact with
 *   the repo; cross-referenced by AGENTS.md and HANDOVER.md.
 *
 * KEY ELEMENTS:
 *   - Quickstart and first-run checklist
 *   - Table of contents and quick links
 *   - Overview and key capabilities
 *   - Technology stack (frontend/backend/infrastructure)
 *   - Getting started and environment variables
 *   - Architecture decisions, API reference, deployment
 *   - Design system, contributor guidance, known limitations
 *   - Troubleshooting and repository verification status
 *
 * DEPENDENCIES:
 *   - AGENTS.md (system contract: stack, headers, governance)
 *   - Verified repository source (server.ts, src/types, package.json)
 *
 * DATA FLOW:
 *   Input: repository state and AGENTS.md invariants
 *   Output: onboarding truth for humans and AI agents
 *
 * CHANGE NOTES:
 *   - 2026-09-11: aligned with AGENTS.md sections 8 and 11
 *     (hosting topology, azure-only upload path, CI/CD gates);
 *     corrected the resolveStorageProviderId() reference to
 *     src/types/storage.ts; removed the Apache-2.0 claim (no
 *     LICENSE file exists); documented that the
 *     firebase-hosting-merge.yml workflow is inert pending the
 *     FIREBASE_SERVICE_ACCOUNT secret.
 *   - 2026-09-13: dependency truth refresh (MapLibre 6.9, React
 *     Router 8, firebase-admin 14, geojson-vt 5, motion 13) after
 *     the dependabot major-bump merge wave; added mermaid topology
 *     + CI diagrams, install profiles, and an Automation section
 *     indexing .github/ enterprise workflows and Jules sync.
 *   - 2026-09-28: comprehensive factual refresh against HEAD
 *     90d283a, package.json, server.ts, firebase.json, agent-core,
 *     and live SPA/API checks. Corrected Vite/MapLibre versions,
 *     local dev ports, API endpoint list, environment contract,
 *     claims-based authorization, Firestore create-guard status,
 *     competitive-doc links, and repository status/footer.
 *   - 2026-09-28: GitHub-readiness pass. Added quick links, table
 *     of contents, quickstart-first ordering, real clone URL,
 *     minimal environment path, first-run checklist, and
 *     troubleshooting; moved branch/verification internals lower;
 *     replaced the internal API author note with user-facing text.
 *   - The footer now records an actual verification date/commit;
 *     it no longer contains a shell-substitution placeholder.
 *
 * AI AGENT NOTES:
 *   - Canonical stack and hosting claims live in AGENTS.md
 *     sections 8 and 11; do not restate stale hosting/storage
 *     claims in this file.
 *   - Env-var documentation must be sourced from code and
 *     AGENTS.md, never from .env.example.
 *   - Keep the free-license claim removed: the repo has no
 *     LICENSE file and the project is proprietary.
 *   - This README describes HEAD 90d283a plus these README edits;
 *     it does not document unrelated uncommitted concurrent work.
 * ============================================================
 */
-->
# CapeWise Urban Property Intelligence

A multi-tenant enterprise GIS platform focused on the City of Cape Town (CoCT), South Africa. It integrates statutory municipal valuation rolls, spatial buffer computation, zoning registries, and comparable-sales-style property intelligence for urban property analysis.

## Quick links

- Live app: `https://capewise-fd-dev.web.app`
- API health: `https://capewise-fd-dev-api.azurewebsites.net/api/health`
- Repository: `https://github.com/220631948/capewise`
- Start here: [Quickstart](#quickstart-5-minutes) · [First-run checklist](#first-run-checklist) · [Troubleshooting](#troubleshooting)

## Contents

- [Quickstart (5 minutes)](#quickstart-5-minutes)
- [First-run checklist](#first-run-checklist)
- [Overview](#overview)
- [Technology stack](#technology-stack)
- [Getting started](#getting-started)
- [Architecture](#architecture)
- [API reference](#api-reference)
- [Deployment](#deployment)
- [Design system](#design-system)
- [Contributor guidelines](#contributor-guidelines)
- [Known limitations and documentation gaps](#known-limitations-and-documentation-gaps)
- [Project status](#project-status)
- [Competitive intelligence and backlog](#competitive-intelligence-and-backlog)
- [Troubleshooting](#troubleshooting)
- [Repository verification status](#repository-verification-status)
- [License](#license)
- [Acknowledgments](#acknowledgments)
- [Support](#support)

## Quickstart (5 minutes)

Prerequisites: Node.js 20+, npm, and Git.

```bash
git clone https://github.com/220631948/capewise.git
cd capewise
npm install
npm run dev
```

Then open:

- App: `http://localhost:3000`
- Health: `http://localhost:3000/api/health`

No environment file is required for a first boot. The server defaults to port `3000`, the frontend and API share that port through Vite middleware, and Firebase client defaults come from `firebase-applet-config.json`. Add keys only when you need maps, uploads, search, or AI features; see [Minimal environment path](#minimal-environment-path).

## First-run checklist

1. `npm run dev` starts without crashing.
2. `http://localhost:3000` loads the application shell.
3. `http://localhost:3000/api/health` returns HTTP 200.
4. If the map area shows a missing-key warning, set `VITE_GOOGLE_MAPS_PLATFORM_KEY` and restart.
5. Run `npm run lint` for ESLint plus TypeScript checks.
6. Run `npm run test:security` before touching authorization, roles, tenants, seeds, or credentials.

```mermaid
flowchart LR
    U[User browser] --> SPA[Firebase Hosting SPA<br/>Vite + React 19]
    U --> API[Azure App Service API<br/>Express 5 dist/server.cjs]
    SPA -->|/api/*| API
    API --> BLOB[Azure Blob app-uploads<br/>PMTiles + uploads via SAS]
    API --> FS[(Firestore dev<br/>PostgreSQL prod via Drizzle)]
    API --> COCT[CoCT open data<br/>ArcGIS FeatureServers]
    API --> OSM[Overpass + Nominatim<br/>Tier-1 ODbL evidence]
```

## Overview

CapeWise provides spatial analysis tools for property professionals, urban planners, and GIS analysts. The platform combines CoCT open-data records with web GIS technology through a React/Vite frontend and an Express API backend.

### Key capabilities

- **Parcel intelligence**: property records including ERF numbers, zoning, addresses, wards, and valuation bands
- **Spatial analysis**: buffer analysis, intersection calculations, and proximity queries
- **Zoning and planning**: CoCT zoning/land-use context and planning workflows
- **Valuation modeling**: municipal rates calculations using CoCT fiscal-year valuation bands
- **3D visualization**: MapLibre GL JS terrain/building visualization, including `src/components/landing/TerrainHeroMap.tsx`
- **Multi-tenancy**: organization isolation with `super_admin`, `tenant_admin`, and `standard_user` roles
- **Data import**: uploads through Azure Blob Storage using short-lived server-minted SAS tokens
- **Vector tiles**: MapLibre rendering backed by static and dynamic tile paths
- **Express API backend**: authentication, spatial processing, and third-party integrations
- **Firebase Authentication**: user management with verified custom role claims
- **Drizzle ORM**: PostgreSQL access layer present under `src/db/`
- **Algolia**: property/document search integration
- **AI agent framework**: rule-based spatial reasoning engine with evidence tiering and Gemini planning fallback

## Technology stack

Declared dependencies below are sourced from `package.json`; ranges use the repository’s declared semver ranges.

### Frontend

- **React 19**: declared as `^19.2.8`
- **Vite 8**: declared as `^8.2.2`
- **Tailwind CSS 4**: declared as `^4.1.14`
- **MapLibre GL JS 6**: declared as `^6.9.0`
- **React Router**: routing imports use `react-router` throughout `src/`; `package.json` also declares `react-router-dom`
- **Zustand**: client state management
- **Turf.js**: client-side spatial calculations
- **Framer Motion / motion**: animation
- **Radix UI**: accessible primitives
- **Lucide icons**: iconography
- **TypeScript**: declared as `~5.8.2`

### Backend

- **Node.js** with **Express 5**: declared as `^5.2.1`
- **Firebase Admin SDK**: declared as `^14.3.0`
- **Firebase client SDK**: declared as `^12.18.0`
- **Azure Storage Blob SDK**: declared as `^12.33.0`
- **PostgreSQL**: `pg` plus Drizzle ORM files under `src/db/`
- **Google Cloud BigQuery**: declared client dependency for analytics workloads
- **Algolia**: declared as `^5.57.0`
- **Gemini**: canonical server SDK is `@google/genai`; a deprecated `@google/generative-ai` entry remains in `package.json` as removal debt

### Infrastructure and deployment

- **Frontend production**: static SPA on Firebase Hosting at `https://capewise-fd-dev.web.app`
- **API production**: Express on Azure App Service at `https://capewise-fd-dev-api.azurewebsites.net`
- **Storage production**: Azure Blob Storage account `capewisefddev`, container `app-uploads`
- **Database development**: Firestore emulator or Firebase project `capewise-fd-dev`, database ID `(default)`
- **Database production direction**: PostgreSQL through Drizzle ORM
- **CI/CD**: GitHub Actions for lint/type checks, security tests, secret scanning, and builds
- **Monitoring/diagnostics**: Google Maps/Firestore diagnostic panels and Lighthouse artifacts

## Getting started

### Prerequisites
- Node.js 22 LTS recommended (`>= 20.x` minimum; CI pins 22)
- npm (lockfile-driven; no pnpm/yarn workspaces in this repo)
- Git + GitHub CLI (`gh`, authenticated) for PR workflows
- Google Cloud Platform account (for Maps API key in development)
- Google Maps Platform key for map functionality
- Firebase project (for local development)
- Azure Storage account (for production-like uploads)
- PostgreSQL connection string for Drizzle-backed workflows

### Install profiles
| Profile | Command | When |
|---|---|---|
| Reproducible CI/dev install | `npm ci` | Fresh clones, CI, before gates |
| Add a dependency | `npm install <pkg>@<range>` then commit the lockfile | Dependency bumps (lockfile regenerated, never hand-edited) |
| Clean rebuild | `npm run clean && npm ci` | After major bumps or weird resolver states |

### Installation

```bash
git clone https://github.com/220631948/capewise.git
cd capewise
npm install
```

Do not commit environment files. `.env*` files are ignored except for `.env.example`.

### Minimal environment path

For a first boot, skip environment files and run `npm run dev`. Add an ignored `.env` file only when enabling an integration:

```bash
PORT=3000
VITE_GOOGLE_MAPS_PLATFORM_KEY=<your-key>
```

Leave `VITE_API_BASE_URL` unset for local development; localhost uses same-origin API routes. Set it only for a deployed SPA build that must call the Azure API host.

### Full environment contract

Use ignored local env files for secrets. The authoritative contract comes from `server.ts`, `src/`, `setup-local.ts`, and AGENTS.md.

Important environment variables actually read by the code include:

| Variable | Used for |
|----------|----------|
| `PORT` | Express listen port; defaults to `3000` |
| `VITE_API_BASE_URL` | Deployed SPA backend host; local development uses same-origin and should leave this unset |
| `VITE_GOOGLE_MAPS_PLATFORM_KEY` | Browser map functionality |
| `VITE_STORAGE_PROVIDER` | `firebase` default or `azure` opt-in |
| `VITE_AZURE_STORAGE_CONTAINER` | Azure upload container |
| `VITE_ALGOLIA_APP_ID`, `VITE_ALGOLIA_SEARCH_KEY`, `VITE_ALGOLIA_INDEX_NAME` | Browser search configuration |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_DATABASE_ID` | Firebase client-config overrides; defaults come from `firebase-applet-config.json` |
| `VITE_USE_FIREBASE_EMULATOR`, `VITE_FIRESTORE_EMULATOR_PORT` | Local emulator behavior |
| `AZURE_STORAGE_CONNECTION_STRING`, `AZURE_STORAGE_ACCOUNT`, `AZURE_STORAGE_CONTAINER` | Server-only Azure configuration |
| `FIREBASE_SERVICE_ACCOUNT_KEY`, `GOOGLE_CLOUD_PROJECT`, `GCLOUD_PROJECT` | Server Firebase/Admin configuration |
| `GEMINI_API_KEY` | Server Gemini proxy |
| `GOOGLE_MAPS_PLATFORM_KEY` | Server Maps/Places proxy |
| `POSTGRES_URL` | PostgreSQL connection string for Drizzle workflows |
| `ALGOLIA_APP_ID`, `ALGOLIA_API_KEY`, `ALGOLIA_ADMIN_KEY`, `ALGOLIA_INDEX_NAME` | Server/search configuration |
| `ALLOW_DEV_LOGIN`, `DEV_AUTH_USERS` | Explicit opt-in development login surface |
| `ALLOW_DEV_SEED`, `BOOTSTRAP_SEED_USERS` | Explicit opt-in development seeding |
| `ADMIN_BOOTSTRAP_SECRET` | Server bootstrap secret |
| `CORS_ORIGINS` | Additional allowed origins |
| `CAPEWISE_MCP_API_KEY` | MCP access control |

Server secrets must never use a `VITE_` prefix and must never be committed.

### Development

`npm run dev` executes `tsx server.ts`. In non-production mode the same Express process mounts Vite middleware, so the frontend and API share the server port.

```bash
npm run dev
```

Local addresses:

- Application and API: `http://localhost:3000`
- Health check: `http://localhost:3000/api/health`
- Override the port with `PORT=<port> npm run dev`

There are no `dev:frontend` or `dev:api` npm scripts. Vite’s dev proxy forwards `/api` to `http://localhost:3000`; standalone Vite port `5173` is not the canonical full-stack local entry point.

### Useful scripts

From `package.json`:

```bash
npm run dev
npm run build
npm start
npm run preview
npm run seed
npm run clean
npm run lint
npm run test:security
npm run smoke
```

`npm run lint` runs ESLint and `tsc --noEmit`. `npm run test:security` runs the static security-guardrail suite. `npm run build` produces the Vite client bundle and `dist/server.cjs`.

### Building for production

```bash
npm run build
npm run preview
```

Build output goes to `dist/`. Production API startup uses:

```bash
NODE_ENV=production node dist/server.cjs
```

## Architecture

### High-level structure

```text
capewise/
├── src/                  # React/Vite frontend
├── server.ts             # Express API entry point
├── src/agent-core/       # Rule-based spatial reasoning engine
├── src/db/               # Drizzle ORM PostgreSQL layer
├── scripts/              # Seed, verification, emulator, and QA scripts
├── functions/            # Cloud Functions source
├── firebase.json         # Hosting, Firestore, Storage, emulator config
├── .firebaserc           # Firebase project alias
├── firebase-applet-config.json # Local Firebase client defaults
├── firestore.rules       # Firestore authorization boundary
├── storage.rules         # Storage authorization boundary
└── package.json          # Dependencies and scripts
```

### Spatial invariants

- Storage, interchange, JSON APIs, and Turf.js use EPSG:4326 as `[longitude, latitude]`
- Rendering uses EPSG:3857 through MapLibre GL JS
- Reject Null Island `[0, 0]` for spatial/geocoding calculations
- Validate longitude `[-180, 180]` and latitude `[-90, 90]`

### Tenancy and authorization

- Roles: `super_admin`, `tenant_admin`, `standard_user`
- Server authorization resolves verified Firebase custom claims first, then the server-maintained `/users/{uid}` profile, and defaults to least privilege.
- Firestore `isSuperAdmin()` authorizes only from verified `superadmin`/`role` claims.
- Firestore profile creation uses a least-privilege create guard: non-super-admin self-provisioning cannot assert a privileged role, privileged `roles`-array entry, `isSuperAdmin: true`, or a tenant ID.
- Email addresses are not authorization signals.
- The client still contains legacy email-derived admin helpers under review; they must not be treated as authority.

### Map-state persistence

- Map preferences are synchronized under `userPreferences/{uid}`
- Stored state includes view state, theme, basemap, active views/layers, and opacity settings
- Viewport updates are debounced by at least 2000ms before Firestore writes

### Hybrid vector tiling

- Static cadastral parcels are served as PMTiles from Azure Blob Storage
- Dynamic agent layers are served through Express tile endpoints
- Tile and geospatial proxy routes live under `/api/tiles/*`, `/api/maps/*`, and `/api/proxy`

### Municipal valuation

- CoCT fiscal-year valuation bands are implemented in `src/services/SpatialComputationService.ts`
- FY2025 is the canonical band set exposed through `coctFY2025()`
- Never hardcode valuation rate factors in UI, exports, or wrappers
- parcel registry fields come from the CoCT feature layers; statutory valuation behavior comes from the municipal valuation-roll logic

### Agent framework

- Pure TypeScript engine under `src/agent-core/`
- Shared by `POST /api/agent/run` and `scripts/poc6-demo.ts`
- Deterministic planner with Gemini JSON-DAG fallback
- Maximum 8 plan steps; missing step references fail fast
- Evidence tiers: computed, CoCT open data, OSM open data, and intelligence sources
- Registered tools include:
  - `spatial_buffer`
  - `cct_parcels`
  - `spatial_intersection`
  - `cct_zoning`
  - `cct_valuations`
  - `osm_query`
  - `osm_geocoder`
  - `evidence_compile`
- Live execution streams through `POST /api/agent/stream`
- Outbound MCP access is exposed through `/api/mcp/sse` and supporting MCP message routes

## API reference

This is a curated reference, not an exhaustive route list. All privileged routes require Firebase ID-token verification. For the complete inventory, `server.ts` is authoritative.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/health` | Service health probe |
| `GET` | `/api/auth/status` | Auth/service status |
| `POST` | `/api/agent/run` | Execute spatial agent query |
| `POST` | `/api/agent/stream` | Stream agent execution over SSE |
| `POST` | `/api/storage/azure/sas` | Mint short-lived Azure upload SAS token |
| `POST` | `/api/onboard` | Tenant/user onboarding flow |
| `POST` | `/api/add-member` | Add tenant member |
| `POST` | `/api/validateAccess` | Server-side access validation; request body carries only the target |
| `POST` | `/api/user/permissions` | Dataset permission operation |

## Deployment

### Development

- Express plus Vite middleware through `npm run dev`
- Local Firebase emulator or Firebase project `capewise-fd-dev`
- Firestore emulator port `18080`; Auth emulator port `9099`
- Storage behavior follows `VITE_STORAGE_PROVIDER`; Firebase Storage is not provisioned in production

### Production

- Frontend: `npm run build`, then `firebase deploy --only hosting`
- `firebase.json` serves `dist/` with SPA fallback and immutable `/assets/*` caching
- API: production bundle `dist/server.cjs` on Azure App Service
- Deployed SPA sends API traffic to Azure through `VITE_API_BASE_URL` and the browser interceptor in `src/utils/apiConfig.ts`
- Storage: Azure Blob Storage account `capewisefddev`, container `app-uploads`
- Browser uploads use `POST /api/storage/azure/sas`; uploads are confined to `users/{uid}/`
- `AZURE_STORAGE_CONNECTION_STRING` is server-only
- Database production direction: PostgreSQL via Drizzle ORM using `POSTGRES_URL`
- Authentication: Firebase Authentication with verified custom claims
- `firebase-hosting-merge.yml` remains inert until its required service-account secret is provisioned

### Environment-specific behavior

- Localhost uses same-origin API routes.
- Non-localhost deployed builds use `VITE_API_BASE_URL`.
- Storage provider resolution uses `resolveStorageProviderId()` in `src/types/storage.ts`.
- Production builds requiring uploads must set `VITE_STORAGE_PROVIDER=azure`.

## Automation & Scheduled Workflows

```mermaid
flowchart TB
    PR[Pull request] --> LINT[CI and Security Checks<br/>gitleaks + eslint + tsc + build]
    PR --> TITLE[PR Title Lint<br/>Conventional Commits]
    PR --> LABEL[PR Labeler<br/>area:* by path]
    PR --> SEC[Security Scan<br/>dependency review]
    LINT --> GATE{gate: CI and Security Checks}
    GATE -->|success| MERGE[Merge to main]
    MERGE --> DEPLOY[deploy-production.yml<br/>Azure API + Firebase SPA + smoke test]
    DB[Dependabot weekly] -->|patch/minor + green| AUTO[dependabot-automerge]
    CRON[Weekly schedule] --> AUDIT[npm audit high+]
    JULES[Jules scheduled tasks] --> SYNC[scripts/sync-jules-prs.sh daily<br/>local rebase + gates, never pushes]
```

| Piece | Lives in | What it does |
|---|---|---|
| Reusable setup + gates | `.github/actions/setup-node-npm`, `run-gates` | Node 22 + `npm ci`; eslint + `tsc` |
| PR hygiene | `pr-labeler.yml`, `pr-title-lint.yml`, `labeler.yml` | Path labels; Conventional Commits titles |
| Security | `security-scan.yml`, `codeql.yml` | Dependency review, weekly `npm audit`, SAST |
| Releases | `deploy-production.yml`, `release.yml`, `release.yml` | Gated prod deploy; manual tag + release |
| Bot maintenance | `dependabot.yml`, `dependabot-automerge.yml` | Weekly bumps; auto-merge patch/minor when green |
| Issue/PR standards | `ISSUE_TEMPLATE/`, `PULL_REQUEST_TEMPLATE/`, `SECURITY.md` | Forms, checklist, disclosure policy |
| Agent rules | `copilot-instructions.md` | Distilled AGENTS.md contracts |
| Jules PR sync | `scripts/sync-jules-prs.sh`, `docs/jules-sync.md` | Daily local fetch/rebase/gate of Jules PRs |

## Design system

The canonical source is `src/index.css` with Tailwind CSS 4 `@theme` and `:root`/`.dark` variables.

- Surfaces use only `surface-*` shades from `50` through `950`
- Primary color uses `primary-*`; canonical primary blue is `primary-500`
- Status uses semantic `state-*` variables and `focus-ring`
- Only standard Tailwind numeric shades are valid
- Botanical accents are `fynbos-green` and `fynbos-gold`
- Do not use raw hex values or `slate-*`/`zinc-*` for surfaces/borders

## Contributor guidelines

### File headers

Source files must carry the repository’s mandatory `FILE:` documentation header. New source files must include it on creation; edited files must keep the header truthful. The reference implementation is `src/components/ui/Button.tsx`.

### Branching and validation

- Do not commit directly to `main`
- Use feature/fix/chore branches
- Run ESLint and TypeScript checks before final builds
- Run the security gate before security-sensitive changes
- Stage only explicitly owned files; never use blanket `git add -A` or `git add -u`
- Production hosting changes require versioned release/rollback awareness

### Spatial data

- Use `[longitude, latitude]` order
- Validate coordinates before spatial operations
- Reject Null Island calculations with structured errors
- Prefer Turf.js for appropriate client-side calculations

### Accessibility

- Keyboard-accessible interactive controls
- Visible focus states
- WCAG 2.1 AA contrast
- Semantic HTML
- Text alternatives for meaningful imagery
- Respect reduced-motion preferences

### Performance

- Lazy-load non-critical routes/components
- Optimize images and map payloads
- Minimize WebGL/map draw work
- Avoid layout shifts
- Keep bundles within budget
- Defer low-priority work

### Testing

- Static security guardrails for authorization invariants
- Unit coverage for utilities and pure components
- Integration coverage for critical flows
- End-to-end coverage for authentication and key workflows
- Accessibility checks with axe-core
- Spatial fixtures for calculation tests

## Known limitations and documentation gaps

- Firebase Storage is not provisioned; Azure is effectively the only working upload path.
- PostgreSQL migration is in progress; development still uses Firestore.
- BigQuery integration is present but not uniformly used across analytics workflows.
- Azure AD authentication remains planned; Firebase Authentication is current.
- Deprecated `@google/generative-ai` remains declared as removal debt.
- `docs/ai/gemini-integration.md` describes a non-repository stack and is not authoritative.
- `.env.example` and `setup-local.ts` may be stale; code and AGENTS.md govern the environment contract.
- Detailed endpoint-by-endpoint API reference is incomplete.
- Enterprise deployment, tenant billing administration, and advanced agent-development guides are incomplete.

## Project status

| Aspect | Status |
|--------|--------|
| Core GIS functionality | Implemented |
| Property valuation engine | Implemented through FY2025 bands |
| Spatial analysis tools | Implemented |
| 3D terrain/building visualization | Implemented |
| Multi-tenancy and role-based access | Implemented; client legacy email helpers remain under review |
| Custom data import through Azure Blob | Implemented |
| AI agent framework | Implemented with deterministic and LLM-assisted planning |
| Firestore profile create-guard | Implemented and emulator-verified |
| Production PostgreSQL migration | In progress |
| Azure AD authentication | Planned |
| Advanced BigQuery analytics | Partial |
| Official CoCT building footprints | Planned |
| Enterprise monitoring/alerting | Planned |

## Competitive intelligence and backlog

- [Competitive landscape and market drivers](docs/competitive/competitive-landscape.md)
- [Feature-by-feature capability matrix](docs/competitive/competitive-matrix.md)
- [Cape Town competitor deep dive](docs/competitive/cape-town-competitors.md)
- [Competitor feature gaps and scoring](docs/competitive/competitor-feature-gaps.md)
- [Competitive research and source-verification ledger](docs/competitive/competitive-research-ledger.md)
- [Product evolution backlog matrix](docs/product/product-backlog-matrix.md)

## Troubleshooting

- **Port already in use**: set `PORT=<free-port>` before `npm run dev`, then open that port instead of `3000`.
- **Map shows a missing-key warning**: set `VITE_GOOGLE_MAPS_PLATFORM_KEY` in an ignored `.env` file and restart.
- **Local API calls go to the wrong host**: leave `VITE_API_BASE_URL` unset on localhost; it is only for deployed SPA builds calling Azure.
- **Uploads fail in production builds**: confirm `VITE_STORAGE_PROVIDER=azure` and `VITE_AZURE_STORAGE_CONTAINER=app-uploads`; Firebase Storage is not provisioned.
- **Emulator mismatch**: Firestore emulator listens on `18080` and Auth emulator on `9099` per `firebase.json`.
- **Stale build output**: run `npm run clean`, then `npm run build`.
- **Secrets in git**: never commit `.env`; keep service-account JSON and connection strings out of the repo and logs.

## Repository verification status

- Last verified: 2026-09-28
- HEAD at verification time: `90d283a`
- Branch at verification time: `fix/security-audit-and-api-authorization-7183198011399418672`
- Live checks on 2026-09-28: production SPA shell reachable at `https://capewise-fd-dev.web.app`; production API `GET /api/health` returned status `ok`, mode `production`.
- Local verification performed for the current security fix: static security gate 16/16; Firestore/Auth emulator allow-deny checks 7/7; ESLint, TypeScript, and production build green.

## License

This project is proprietary. All rights reserved. No license is currently provided.

## Acknowledgments

- City of Cape Town Open Data Portal for municipal valuation, zoning, and parcel data
- OpenStreetMap contributors for foundational geographic data
- MapLibre GL JS team for the open-source mapping library
- Tailwind CSS and Radix UI teams
- Firebase and Azure platform teams

## Support

Use the repository issue tracker or contact the maintainers. For bugs, include reproduction steps, expected versus actual behavior, branch/commit, relevant logs without secrets, and the affected tenant/role when applicable.

---

*Last verified: 2026-09-28*
*HEAD at verification time: `90d283a`*
*Live production checks: SPA shell reachable; `/api/health` returned status `ok` in production mode.*
