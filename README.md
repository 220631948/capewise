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
 *
 * ARCHITECTURE ROLE:
 *   Consumed by humans, CI, and AI agents on first contact with
 *   the repo; cross-referenced by AGENTS.md and HANDOVER.md.
 *
 * KEY ELEMENTS:
 *   - Overview and key capabilities
 *   - Technology stack (frontend/backend/infrastructure)
 *   - Getting started and environment variables
 *   - Architecture decisions, API reference, deployment
 *   - Design system, contributor guidance, known limitations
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
 *     is literal text and is not an unresolved template.
 *   - 2026-09-13: dependency truth refresh (MapLibre 6.9, React
 *     Router 8, firebase-admin 14, geojson-vt 5, motion 13) after
 *     the dependabot major-bump merge wave; added mermaid topology
 *     + CI diagrams, install profiles, and an Automation section
 *     indexing .github/ enterprise workflows and Jules sync.
 *
 * AI AGENT NOTES:
 *   - Canonical stack and hosting claims live in AGENTS.md
 *     sections 8 and 11; do not restate stale hosting/storage
 *     claims in this file.
 *   - Env-var documentation must be sourced from code and
 *     AGENTS.md, never from .env.example.
 *   - Keep the free-license claim removed: the repo has no
 *     LICENSE file and the project is proprietary.
 * ============================================================
 */
-->
# CapeWise Urban Property Intelligence

A multi-tenant enterprise GIS platform focused on the City of Cape Town (CoCT), South Africa. Integrates statutory municipal valuation rolls, real-time spatial buffer computation, zoning registries, and advanced comparable sales models for urban property intelligence.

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

CapeWise provides sophisticated spatial analysis tools for property professionals, urban planners, and GIS analysts. The platform combines official CoCT data with modern web GIS technologies to deliver actionable insights through an intuitive web interface.

### Key Capabilities

- **Parcel Intelligence**: Access detailed property records including ERF numbers, zoning, addresses, and valuation bands
- **Spatial Analysis**: Perform buffer analysis, intersection calculations, and proximity queries
- **Zoning & Planning**: View official CoCT zoning regulations and land use designations
- **Valuation Modeling**: Calculate municipal rates and taxes using statutory CoCT valuation bands
- **3D Visualization**: Explore terrain and building massing through **unified single-canvas MapLibre GL JS** with fill extrusion for building heights. The prior dual-canvas architecture (separate WebGL + MapLibre instances) has been consolidated into one `TerrainHeroMap` instance serving as the unified terrain hero visualization, with lazy-loaded WebGL canvas and static SVG fallback for reduced-motion and mobile environments.
- **Multi-tenancy**: Secure isolation between organizations with role-based access control
- **Data Import**: Upload custom spatial datasets via secure Azure Blob Storage integration
- **MapLibre GL JS**: High-performance vector tile rendering with custom styling and 3D capabilities
- **Express API Backend**: Robust Node.js server handling authentication, data processing, and third-party integrations
- **Firebase Authentication**: Secure user management with custom role claims (super_admin, tenant_admin, standard_user)
- **Azure Blob Storage**: Production-ready file uploads with SAS token security
- **Drizzle ORM**: Type-safe SQL query builder with PostgreSQL support
- **Algolia Integration**: Fast, relevant search functionality for property and document discovery
- **AI Agent Framework**: Rule-based spatial reasoning engine for automated GIS workflows

## Legend: The Sea King We Tamed

They said you couldn't build a property-intelligence WebGIS on Cape Town's open data and have it actually load on a phone. They said the map would choke, the rates would drift, the uploads would vanish into an unprovisioned bucket. We built it anyway. And somewhere between the first `tsc` pass and the final `focus-ring`, we fought a sea king — and won.

### The beast we faced

CapeWise is a multi-tenant urban property intelligence platform for the Western Cape. MapLibre GL canvas, React 19, Tailwind v4, Express 5, Firestore + PostgreSQL via Drizzle, Azure Blob direct-to-blob uploads through server-minted SAS. Ten roles, three auth tiers, ten UI states, Null Island rejected on sight, EPSG:4326 `[longitude, latitude]` hardcoded into our bones. Statutory rates never hardcoded — every cent delegates to `coctFY2025()`. PII scrubbed before it ever dreams of touching an LLM.

### How we won

We didn't build everything. We built the smallest useful version that still felt like magic:

- A hero that stays static by default so your phone doesn't melt, then loads 3D terrain only when you ask.
- A spatial command HUD where you toggle building parcels, analysis rings, data flows — each chip 44px, each focus ring visible.
- A Live Figures button that actually hits the CoCT ArcGIS catalog through `/api/proxy` and tells you when it's down, honestly.
- Uploads that go straight to Azure Blob via short-lived SAS, Firebase ID-token gated, confined to `users/{uid}/`. No bucket key ever reaches the browser.

The sea king was complexity. We cut scope. We kept one WebGL canvas. We deprecated the hillshade that never loaded. We made this README honest: no license claim (none exists), no Apache-2.0 fairy tale, no unimplemented features dressed as done.

### What we did not build (non-goals, because honesty matters)

- We did not sort photos into folders.
- We did not hardcode CoCT rate factors.
- We did not treat UI-only restrictions as security controls.
- We did not promise Firebase Storage (it is not provisioned).
- We did not merge failing changes. Ever.

### Join the crew

1. `npm run dev` — one process, `tsx server.ts`, Vite inside Express.
2. `npm run lint` — `eslint src/ && tsc --noEmit`.
3. `npm run smoke` — probe the deployment before you trust it.
4. `npm run test:all` — quality + authz + domain + unit.

The map is live. The sea king is asleep. But Courage is still watching. — *Usopp, probably exaggerating, but the build is green.*

## Visitor Site Map

Public routes share `PublicLayout` (one header, one footer, identical nav on `/`, `/sources`, `/sign-in`, `/sign-up`). Authenticated routes share `AppLayout` (sidebar + top bar) and live under `/app/*`.

```mermaid
flowchart TD
    classDef home fill:#0e98d9,stroke:#006699,stroke-width:2px,color:#fff
    classDef page fill:#020617,stroke:#475569,stroke-width:1px,color:#f8fafc
    classDef app fill:#0f172a,stroke:#64748b,stroke-width:1px,color:#f1f5f9

    Home[/ Home]:::home
    Catalog[/sources Data Catalog]:::page
    SignIn[/sign-in Sign In]:::page
    GetStarted[/register-tenant Get Started]:::page
    Privacy[/privacy Privacy]:::page
    Support[/support Support & FAQ]:::page
    Verify[/verify Report verification]:::page
    Workbench[/app/map Workbench]:::app

    Home --> Catalog
    Home --> SignIn
    Home --> GetStarted
    Home --> Privacy
    Home --> Support
    Catalog --> Home
    SignIn --> Home
    GetStarted --> Home
    Privacy --> Home
    Support --> Home
    Verify --> Home
    Workbench --> Home
```

Text outline (every page links back to Home — no dead ends):

- Home
  - Data Catalog (/sources)
  - Sign In (/sign-in)
  - Get Started (/register-tenant)
  - Privacy (/privacy)
  - Support & FAQ (/support)
  - Report verification (/verify)
- Data Catalog → Home
- Sign In → Home
- Get Started → Home
- Privacy → Home
- Support & FAQ → Home
- Report verification → Home
- Workbench (/app/map) → Home

**Watch-out applied:** every page above has at least one link back toward Home, so no visitor (Privacy included) can be trapped on a leaf page.

**Status:** `/privacy` and `/support` are implemented (see `src/pages/PrivacyPage.tsx`, `src/pages/SupportPage.tsx`) and mounted in `src/App.tsx` under `PublicLayout`. Both link from the public footer.

## Technology Stack

### Frontend
- **React 19** with **Vite 8** build tool
- **Tailwind CSS 4** for utility-first styling
- **MapLibre GL JS ^6.15** for interactive maps and 3D terrain visualization
- **Framer Motion** for accessible animations
- **Radix UI** for accessible primitive components
- **React Router v8** for client-side routing
- **Zustand** for state management
- **Turf.js** for client-side spatial calculations
- **Lucide Icons** for consistent iconography
- **TypeScript** for type safety

### Backend
- **Node.js** with **Express 5**
- **Firebase Admin SDK** for authentication and Firestore (development)
- **Azure Storage Blob** for production file uploads
- **PostgreSQL** via **node-postgres** (pg) and **Drizzle ORM**
- **Google Cloud BigQuery** for analytics workloads
- **Algolia Search** for full-text search
- **Google Gemini AI** for natural language processing

### Infrastructure & Deployment (reported topology; verify before relying on it)
- **Frontend**: Static SPA intended for Firebase Hosting (`https://capewise-fd-dev.web.app`). Deploy via `npm run deploy:hosting` → `scripts/deploy-firebase.sh`. Production deploy has not been independently verified in this review.
- **API**: Express server intended for Azure App Service at `https://capewise-fd-dev-api.azurewebsites.net`, health `/api/health`. Deploy via `npm run deploy:azure` → `scripts/deploy-azure.sh`. Order: API first, then hosting (`npm run deploy:all` orchestrates both). No bare `deploy` script.
- **Storage**: Azure Blob Storage is the production upload path (private container `app-uploads`; server-minted short-lived SAS via `POST /api/storage/azure/sas`, Firebase ID-token gated). `VITE_STORAGE_PROVIDER=azure` is required for production builds. The Firebase Storage bucket is NOT provisioned.
- **Database**: Development defaults to Firestore (emulator or Firebase project). Production targets PostgreSQL via Drizzle ORM (`src/db/`, `SQL_HOST / SQL_DB_NAME / SQL_USER / SQL_PASSWORD`); migration authority and cutover are unverified.
- **CI/CD**: GitHub Actions workflows exist for lint, type-check, gitleaks, and builds. Hosted CI runner capacity is degraded (no required-check result recorded since 2026-10-22); do not assume CI gates are currently green.
- **Monitoring**: Custom diagnostic panels for Google Maps API and Firestore exist; enterprise alerting/backup is PROPOSED, not yet operational.

## Getting Started

### Prerequisites
- Node.js 24 LTS (`>= 24.15.0 < 25.0.0`, pinned via `.nvmrc`)
- npm (lockfile-driven; no pnpm/yarn workspaces in this repo)
- Git + GitHub CLI (`gh`, authenticated) for PR workflows
- Google Cloud Platform account (for Maps API key in development)
- Firebase project (for local development)
- Azure Storage account (for production-like uploads)

### Install profiles
| Profile | Command | When |
|---|---|---|
| Reproducible CI/dev install | `npm ci` | Fresh clones, CI, before gates |
| Add a dependency | `npm install <pkg>@<range>` then commit the lockfile | Dependency bumps (lockfile regenerated, never hand-edited) |
| Clean rebuild | `npm run clean && npm ci` | After major bumps or weird resolver states |

### Installation
```bash
# Clone the repository
git clone <repository-url>
cd capewise

# Install dependencies
npm ci

# Set up environment variables
cp .env.example .env.local
# Edit .env.local with your configuration
```

### Environment Variables
Create a `.env.local` file in the root directory with the following variables:

| Variable | Description | Example/Format |
|----------|-------------|----------------|
| VITE_API_BASE_URL | Optional cross-origin API base; local dev uses same-origin /api | Leave unset locally |
| `VITE_STORAGE_PROVIDER` | Storage provider (`firebase` or `azure`) | `azure` |
| `VITE_AZURE_STORAGE_CONTAINER` | Azure Blob container name | `app-uploads` |
| AZURE_STORAGE_CONNECTION_STRING | Server-only Azure connection secret | Supply through approved secret storage; never place a value in documentation |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to GCP service account key (for BigQuery) | `./gcp-key.json` |
| `FIREBASE_PROJECT_ID` | Firebase project ID (for local dev) | `capewise-fd-dev` |
| FIREBASE_PRIVATE_KEY | Server-side service key when applicable | Obtain through approved secret storage; never document a value |
| `FIREBASE_CLIENT_EMAIL` | Firebase service account email | `firebase-adminsdk@project-id.iam.gserviceaccount.com` |
| `SQL_HOST` | Cloud SQL / PostgreSQL host | `localhost` |
| `SQL_DB_NAME` | PostgreSQL database name | `urban_intelligence` |
| `SQL_USER` | PostgreSQL user | `postgres` |
| `SQL_PASSWORD` | PostgreSQL password | `secret` |
| `VITE_FIREBASE_AI_PROVIDER` | Firebase AI Logic provider mode | `Gemini Developer API` |
| `VITE_FIREBASE_AI_INITIALIZATION_MODE` | Firebase AI initialization mode | `prefer_on_device` |
| `VITE_FIREBASE_AI_DEFAULT_MODEL` | Firebase AI default Gemini model | `gemini-2.5-flash` |
| `ALGOLIA_APP_ID` | Algolia application ID | `XXXXXXXXXX` |
| `ALGOLIA_SEARCH_KEY` | Algolia search-only API key | `xxxxxxxxxxxxxxxxxxxxxxxx` |
| `ALGOLIA_ADMIN_KEY` | Algolia admin API key | `xxxxxxxxxxxxxxxxxxxxxxxx` |
| `GEMINI_API_KEY` | Google Gemini API key | `xxxxxxxxxxxxxxxxxxxxxxxx` |

### Development
```bash
# Start the development server (Vite frontend + Express backend in one process)
npm run dev
```

The application and Express API share the `npm run dev` process (`tsx server.ts`). Vite middleware is mounted inside Express — there is no separate dev server. The API defaults to port 3000 unless `PORT` is set. Check `/api/health` on that same host. There are no `dev:frontend` or `dev:api` scripts.

### Local Database Options

Three local database options are supported. Choose based on your development needs:

#### Firestore emulator (default)

Firestore is the default local dev database. No local server to manage — the Firebase emulator handles persistence.

```bash
# Start Firebase emulator
firebase emulators:start --only firestore

# Env vars for .env.local
FIREBASE_PROJECT_ID=capewise-fd-dev
VITE_STORAGE_PROVIDER=firebase
```

Best for: rapid feature development, offline work, no local server management.

#### Local PostgreSQL + PostGIS

PostgreSQL matches the production stack (Drizzle ORM). Use when testing SQL queries, schema migrations, or PostGIS spatial functions locally.

```bash
# 1. Initialize a user-owned data directory (one-time)
# Use a persistent location outside /tmp so data survives reboots.
mkdir -p ~/.capewise-pgdata
/usr/lib/postgresql/18/bin/initdb -D ~/.capewise-pgdata -U capewise --auth=trust

# 2. Start PostgreSQL on port 5432
/usr/lib/postgresql/18/bin/pg_ctl -D ~/.capewise-pgdata -l ~/.capewise-pg.log -o "-p 5432 -k /tmp/opencode" start

# 3. Create the database and set a password
psql -h 127.0.0.1 -p 5432 -U capewise -d postgres -c "CREATE DATABASE capewise_dev;"
psql -h 127.0.0.1 -p 5432 -U capewise -d postgres -c "ALTER ROLE capewise WITH PASSWORD 'capewise_dev_password';"

# 4. Enable PostGIS (one-time, per database)
psql -h 127.0.0.1 -p 5432 -U capewise -d capewise_dev -c "CREATE EXTENSION IF NOT EXISTS postgis;"

# 5. Apply the Drizzle schema
cd /home/mr/Desktop/capewise
SQL_HOST=127.0.0.1 SQL_DB_NAME=capewise_dev SQL_USER=capewise SQL_PASSWORD=capewise_dev_password SQL_ADMIN_USER=capewise SQL_ADMIN_PASSWORD=capewise_dev_password npx drizzle-kit generate --config ./src/db/drizzle.config.ts --name capewise_schema
psql -h 127.0.0.1 -p 5432 -U capewise -d capewise_dev -f drizzle/0000_capewise_schema.sql

# Env vars for .env.local
SQL_HOST=127.0.0.1
SQL_DB_NAME=capewise_dev
SQL_USER=capewise
SQL_PASSWORD=capewise_dev_password
SQL_ADMIN_USER=capewise
SQL_ADMIN_PASSWORD=capewise_dev_password
```

Best for: SQL query development, schema migration testing, PostGIS spatial functions, production-parity testing.

#### SQLite (zero-server)

SQLite is file-based with no server to manage. Use when you want a relational database without PostgreSQL overhead.

```bash
# No server to start — SQLite uses a file
# Env vars for .env.local (app reads SQL_HOST/SQL_DB_NAME/SQL_USER/SQL_PASSWORD;
# for SQLite-only local dev, set SQL_HOST to the .db file path)
```

Best for: zero-config local development, CI environments without a database server, offline work.

**Note:** The app falls back to Firestore when PostgreSQL is not configured (`isSqlActive()` checks `SQL_HOST`). An eager connection test runs at startup in local development (`NODE_ENV !== 'production'`) and warns if PostgreSQL is unreachable — the app continues with Firestore.

### PMTiles Archive Build Pipeline (PBI-051)

The `pmtiles` npm package (^4.5.0) is a read-only archive reader — it cannot build archives. CoCT parcel data is converted to a `.pmtiles` archive using the project's build script, then uploaded to Azure Blob Storage.

#### Build the PMTiles archive

```bash
# Build the PMTiles archive from CoCT parcel data
npm run data:pmtiles
```

The build script (`scripts/tiles/build-coct-pmtiles.ts`) reads CoCT parcel data and writes a `.pmtiles` archive for zooms 8–15 plus a provenance `manifest.json`. See `scripts/tiles/build-coct-pmtiles.ts` and `scripts/tiles/coctCadastreSource.ts` for the full implementation.

#### Upload to Azure Blob Storage

```bash
# Upload the .pmtiles archive to Azure Blob container
az storage blob upload \
  --account-name capewisefddev \
  --container-name app-uploads \
  --name parcels.pmtiles \
  --file parcels.pmtiles \
  --auth-mode login
```

#### Generate a SAS token for client access

```bash
# Generate a read-only SAS token valid for N days
az storage blob generate-sas \
  --account-name capewisefddev \
  --container-name app-uploads \
  --name parcels.pmtiles \
  --permissions r \
  --expiry 2027-11-04T00:00:00Z \
  --output tsv
```

**Archive size considerations:** CoCT has 850k+ parcels. The PMTiles archive can be large. Consider:
- Max zoom: limit to z14-z16 for parcel-level detail; higher zooms increase archive size significantly
- Simplification: simplify geometries at lower zooms to reduce tile size
- Tiling strategy: PMTiles uses Hilbert curve ordering for spatial locality

**Best for:** Production-parity tile serving, reducing server load by serving tiles directly from blob storage to the browser.

#### Smoke-testing PMTiles archives and production gates

Validate a staged archive via HTTP Range requests before rollout:

```bash
# Automatically derives an in-bounds (z, x, y) tile from header metadata
npm run smoke:pmtiles -- "<archive-or-sas-url>"

# Optional zoom and tile coordinate overrides
npm run smoke:pmtiles -- "<archive-or-sas-url>" --z 12
npm run smoke:pmtiles -- "<archive-or-sas-url>" --z 12 --x 2257 --y 2461
```

- **Credential redaction:** `scripts/pmtiles-smoke-test.ts` strips query strings (such as SAS `?sig=...` tokens), userinfo, and fragments from all stdout/stderr logs and error messages.
- **Fail-closed verification:** The script validates `TileType.Mvt`, `numAddressedTiles > 0`, target tile presence, and gzip/protobuf MVT payload framing, exiting with code `1` on any failure.
- **`HEL-48` production gate:** `PMTILES_CADASTRE_ENABLED` remains gated off in production pending explicit owner sign-off. By default, post-deployment verification (`npm run smoke`) asserts that `GET /api/tiles/pmtiles/cadastre` returns `404` (`PMTILES_DISABLED` or `PMTILES_MANIFEST_ABSENT`) while also probing `GET /api/tiles/cadastre/health` and `GET /api/suburbs/choropleth` (including the `400 invalid_metric` guard). To assert live `200` descriptor + archive tile delivery after the `HEL-48` gate is lifted, run with `PMTILES_SMOKE_EXPECT_ENABLED=true npm run smoke`.

### Building for Production
```bash
# Create production builds
npm run build

# Preview production build locally
npm run preview
```

The build output will be in the `dist/` directory.

### Linting and Type Checking
```bash
# Run ESLint and TypeScript compiler
npm run lint
```

### Database Operations
```bash
# Seed the database with sample data
npm run seed

# Clean build artifacts
npm run clean
```

## AI Agent Instructions

This repository is governed by [`AGENTS.md`](AGENTS.md) — the canonical, tool-neutral engineering contract for all AI agents and humans working on CapeWise. It defines stack truth, instruction precedence, GIS/spatial invariants, design system tokens, engineering baselines, agent operating rules, git workflow, quality gates, and the nested `AGENTS.md` discovery system. Read [`AGENTS.md` §2](AGENTS.md#2-instruction-precedence--file-map) first to understand how instruction files relate to one another.

Nested `AGENTS.md` files exist for: `docs/`, `docs/planning/`, `functions/`, `src/agent-core/`, `src/backend/`, `src/components/`, `src/db/`, `src/mcp/`, and `src/server/`. Path-scoped adapters live in `.claude/rules/` and `.github/instructions/`. Thin tool adapters: `CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md`.

## Architecture
```
capewise/
├── src/                  # Frontend React application
│   ├── components/       # Reusable UI components
│   ├── contexts/         # React Context providers
│   ├── layouts/          # Page layouts (PublicLayout, AppLayout)
│   ├── pages/            # Route components
│   ├── services/         # Service classes (SpatialComputationService, etc.)
│   ├── utils/            # Utility functions and configuration
│   ├── agent-core/       # Rule-based spatial reasoning engine
│   ├── index.css         # Tailwind CSS configuration and design tokens
│   ├── main.tsx          # React entry point
│   └── App.tsx           # Application shell and routing
├── server.ts             # Express API entry point
├── scripts/              # Utility scripts (seed, etc.)
├── firebase/             # Firebase configuration (local development)
├── .firebaserc           # Firebase project aliases
├── firebase-applet-config.json # Firebase app configuration
└── package.json          # Project dependencies and scripts
```

### Key Architectural Decisions

1. **Spatial Data Invariants (EPSG:4326)**:
   - All coordinates stored and transmitted as `[longitude, latitude]` in WGS84
   - Null-island protection ([0,0] coordinates rejected)
   - Range validation: longitude `[-180, 180]`, latitude `[-90, 90]`

2. **Map Projections**:
   - Storage & interchange: EPSG:4326 (WGS84)
   - Rendering: EPSG:3857 (Web Mercator) via MapLibre GL JS
   - Automatic reprojection between storage and render

3. **Tenancy & Security**:
   - Three-tier role model:
     - `super_admin`: Platform-wide access
     - `tenant_admin`: Organization-scoped access
     - `standard_user`: Project-scoped analyst access
   - Firestore security rules prevent role escalation
   - Azure AD authentication for production (planned)
   - Custom Firebase ID token verification for API security

4. **Map State Persistence**:
   - User preferences (view state, theme, basemap, layer opacities) stored in Firestore under `userPreferences/{uid}`
   - Debounced updates (2000ms) to prevent excessive writes

5. **Hybrid Vector Tiling**:
   - Static parcels (~700k) served as PMTiles from Azure Blob Storage
   - Dynamic agent layers served via Express `geojson-vt` middleware
   - Azure Blob account: `capewisefddev`, container: `app-uploads`

6. **3D Terrain Visualization**:
   - **Single unified canvas**: One `TerrainHeroMap` instance (MapLibre GL JS) serving as the unified terrain hero visualization — replaces the prior dual-canvas architecture
   - MapLibre GL JS fill-extrusion layer for building heights
   - Terrain visualization via DEM rasters and custom shaders
   - Dynamic camera control for cinematic spatial storytelling
   - Set terrain guarded with `@ts-expect-error` for MapLibre v6 type gap
   - Static SVG fallback for reduced-motion and mobile environments

7. **Agent Framework**:
   - Rule-based spatial reasoning engine (`src/agent-core/`)
   - Deterministic planner with LLM fallback (Gemini 3 Flash)
   - Tool execution with evidence tiering (computed, open data, intelligence)
   - Cost tracking and budget enforcement per query
   - Streaming results via Server-Sent Events

## API Reference

### Authentication Endpoints
Authentication is route-specific. Inspect the actual server.ts registration and middleware; several routes are public. This summary is incomplete and is not an API authorization inventory.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/storage/azure/sas` | Generate SAS URL for Azure Blob upload (requires valid Firebase token) |
| `GET`  | `/api/health` | Health check endpoint (returns 200 OK) |
| `POST` | `/api/agent/run` | Execute spatial agent query (synchronous) |
| `POST` | `/api/agent/stream` | Execute spatial agent query (streaming via SSE) |

### Spatial Agent Tools
The agent framework includes the following tools:

#### Core Spatial Tools
- `spatial_buffer`: Create buffer around point/line/polygon geometries
- `spatial_intersection`: Calculate intersection of two geometries
- `cct_parcels`: Query CoCT Land Parcels feature server
- `cct_zoning`: Query CoCT Zoning feature server
- `cct_valuations`: Get parcel registry data (address, erf, zoning, ward)
- `osm_query`: Execute Overpass QL queries against OpenStreetMap
- `osm_geocoder`: Forward/reverse geocoding via Nominatim

#### Analysis Tools
- `coctFY2025()`: Return current fiscal year valuation bands (residential/commercial rates)
- Municipal rate calculation: Apply rebates, compute monthly rates from valuation

### Data Models

#### Parcel Properties (from CoCT Land Parcels)
- `OBJECTID`: Unique identifier
- `PRTY_NMBR`: ERF number
- `ADR_NO`: Street number
- `STR_NAME`: Street name
- `OFC_SBRB_NAME`: Official suburb name
- `WARD_NAME`: Ward name
- `ZONING`: Zoning code
- `SL_LAND_PRCL_KEY`: Join key to Zoning layer
- `Shape__Area`: Area in square meters
- `Shape__Length`: Perimeter in meters

#### Zoning Properties (from CoCT Zoning)
- `LU_IZNG_CD_KEY`: International zoning code key
- `INT_ZONE_DESC`: Zoning description
- `SL_LAND_PRCL_KEY`: Join key to Parcels layer
- `Shape__Area`: Area in square meters

#### Municipal Valuation Bands (CoCT FY2025)
See `src/services/SpatialComputationService.ts` for current bands:
- Residential rate factor: 0.0063
- Commercial rate factor: 0.0126
- Standard rebate: varies by band
- Fixed service charges: water, electricity, refuse

## Deployment

### Development
- Frontend: Vite dev server with hot module replacement
- API: Express server via `tsx server.ts`
- Database: Local Firebase emulator or actual Firebase project
- Storage: Firebase Storage (development) with fallback to Azure

### Production
- Frontend (production host): Firebase Hosting — static SPA only
  - Deploy with `npm run build` then `firebase deploy --only hosting`
  - `firebase-hosting-merge.yml` is inert until the `FIREBASE_SERVICE_ACCOUNT` secret is provisioned
- API: Express (`server.ts`, `/api/*`) on Azure App Service at `https://capewise-fd-dev-api.azurewebsites.net`
  - Dev runs `tsx server.ts`; production bundles to `dist/server.cjs`
  - Health probe: `/api/health` returns 200
  - SPA routes `/api/*` to this host via `VITE_API_BASE_URL` + the browser interceptor installed in `src/main.tsx`
- Storage: Azure Blob Storage (Hot LRS, East US)
  - Account: `capewisefddev`
  - Container: `app-uploads`
  - Browser uploads PUT directly to blob using a short-lived, server-minted SAS token (`POST /api/storage/azure/sas`, gated by Firebase ID token)
  - `AZURE_STORAGE_CONNECTION_STRING` is server-env-only — never commit or expose
- Database: PostgreSQL via Drizzle ORM (`src/db/`)
  - Connection string in `SQL_HOST / SQL_DB_NAME / SQL_USER / SQL_PASSWORD` environment variable
- Authentication:
  - Production: Firebase Authentication with custom claims (`super_admin`, `tenant_admin`, `standard_user`)
  - Azure AD B2C planned
- Monitoring:
  - Azure Monitor for API performance
  - Custom diagnostic endpoints for Google Maps API usage
  - Lighthouse CI for performance budgets

### Environment-Specific Behavior
The frontend detects deployment environment via:
- `VITE_STORAGE_PROVIDER`: `firebase` (dev) or `azure` (prod)
- API URL: Configured via `VITE_API_BASE_URL`
- Storage provider resolution: `resolveStorageProviderId()` in `src/types/storage.ts`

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
| Reusable setup + gates | `.github/actions/setup-node-npm`, `run-gates` | Node 24 LTS (`.nvmrc`) + `npm ci`; eslint + `tsc` |
| PR hygiene | `pr-labeler.yml`, `pr-title-lint.yml`, `labeler.yml` | Path labels; Conventional Commits titles |
| Security | `security-scan.yml`, `codeql.yml` | Dependency review, weekly `npm audit`, SAST |
| Releases | `deploy-production.yml`, `release.yml`, `release.yml` | Gated prod deploy; manual tag + release |
| Bot maintenance | `dependabot.yml`, `dependabot-automerge.yml` | Weekly bumps; auto-merge patch/minor when green |
| Issue/PR standards | `ISSUE_TEMPLATE/`, `PULL_REQUEST_TEMPLATE/`, `SECURITY.md` | Forms, checklist, disclosure policy |
| Agent rules | `copilot-instructions.md` | Distilled AGENTS.md contracts |
| Jules PR sync | `scripts/sync-jules-prs.sh`, `docs/operations/jules-sync.md` | Daily local fetch/rebase/gate of Jules PRs |

## Design System

### Color Tokens
All colors sourced from `src/index.css` (Tailwind CSS 4 `@theme`):

#### Neutrals (Surface)
- `surface-50` to `surface-950` - Automatic dark mode switching
- `surface-950` is sanctioned only inside `.public-editorial` public routes (LPD-005); use `surface-50`–`900` elsewhere
- **Never use**: `white`, `black`, `slate-*`, `zinc-*` for surfaces/borders

#### Primary
- `primary-500`: `#0e98d9` (ocean blue) - aliased as `indigo-*`
- Use `primary-*` tokens exclusively

#### Semantic Status
- `state-success`: `#10b981` (emerald)
- `state-warning`: `#f59e0b` (amber)
- `state-error`: `#ef4444` (red)
- `state-info`: `#3b82f6` (blue)
- `focus-ring`: `--tw-ring-color` CSS variable

#### Botanical Accents
- `fynbos-green`: `#10b981` (emerald) - native vegetation
- `fynbos-gold`: `#fbbf24` (amber) - protea flower

### Typography
- **Headings**: Use display weights for hierarchy
- **Body**: `font-sans` (system UI) with sensible defaults
- **Metrics**: `font-mono` for numeric data
- **Labels**: `font-semibold` for clarity
- **Constraints**: Only use valid Tailwind scales (50,100,...,900,950)

### Components
- **SpatialCard**: Glass-surface container with accent variants (`accent-blue`, `accent-green`, `accent-amber`)
- **SpatialSectionHeader**: Section title with spatial icon prefix
- **LayerChip**: Compact badge for toggling map layers
- **GeoBadge**: Small circular indicator for geographic features
- **SpatialMetric**: Statistic display with sparkline and comparative value
- **GeoConnection**: Animated line showing relationships between locations
- **SectionDivider**: Thin line with spatial texture
- **SpatialStepBadge**: Numbered badge for workflow steps
- **InsightCard**: Card for presenting analytical findings

### Motion & Animation
- Prefers-reduced-motion respected via `motion/react` `<Config reducedMotion="user">`
- Purposeful animations: terrain reveal, layer transitions, camera movements
- No decorative or distracting animations
- All animations have clear affordances and spatial meaning

## Guidelines for Contributors

### File Headers
Every source file **MUST** include a FILE: documentation header as the first comment. See `src/components/ui/Button.tsx` for reference.

### Spatial Data
- Always use `[longitude, latitude]` coordinate order
- Validate coordinates before spatial operations
- Reject null-island ([0,0]) calculations with structured errors
- Use Turf.js for client-side calculations when appropriate

### Design System
- Import design tokens from `src/index.css` only
- Use `primary-*`, `surface-*`, `state-*`, `focus-ring` tokens
- Never use raw hex values or restricted palettes (`slate-*`, `zinc-*`)
- Validate color shades: only 50,100,200,...,900,950 are valid

### Accessibility
- All interactive elements must be keyboard accessible
- Provide visible focus outlines
- Ensure color contrast ratios meet WCAG 2.1 AA
- Use semantic HTML elements
- Provide alternative text for non-decorative imagery
- Respect `prefers-reduced-motion` media query

### Performance
- Lazy-load non-critical routes and components
- Optimize images (WebP, appropriate dimensions)
- Minimize WebGL draw calls in map components
- Avoid layout shifts
- Keep JavaScript bundle size under budget
- Use `requestIdleCallback` for low-priority work

### Testing
- Write unit tests for utility functions and pure components
- Integration tests for critical user flows
- End-to-end tests for authentication and key workflows
- Test accessibility with axe-core
- Test spatial calculations with known fixtures

## Commercial status (honest)

CapeWise is **not yet commercially ready to ship as a paid product**. These are verified facts, not objections to work around:

- **Billing / entitlements**: MISSING / PROPOSED. Checkout returns HTTP 503 by default; no payment service provider is selected (PayFast is a hypothesis, not committed); no sandbox credentials configured.
- **Paying customer**: Not yet validated. No confirmed buyer conversation for a parcel dossier or valuation report.
- **Data rights**: CoCT municipal valuation / zoning / parcel redistribution rights are NOT confirmed (RESEARCH_REQUIRED). Selling unlicensed municipal data inside paid dossiers is a launch blocker.
- **Recommended first step**: run buyer interviews and confirm data licensing before pricing or checkout. See `docs/COMMERCIAL_MODEL.md`, `docs/ROADMAP.md`, `docs/PRODUCT.md`.

## Known Limitations

### Reported Baseline
- **Firebase Storage**: Not fully provisioned in production; Azure Blob Storage is the primary upload path
- **BigQuery Integration**: Configured but not fully utilized in all analytics workflows
- **Azure AD Authentication**: Planned for production; currently using Firebase Authentication
- **PostgreSQL Migration**: Development still uses Firestore; production PostgreSQL schema is being finalized
- **3D Building Data**: Relies on OpenStreetMap heights; official CoCT building footprint data integration pending
- **Multispectral Imagery**: STAC API integration in place; Sentinel-2 L2A COG processing requires further tuning

### Documentation Gaps
- Detailed API reference for all endpoints
- Comprehensive guide to spatial agent tool development
- Enterprise deployment checklist (Azure AD, monitoring, alerting)
- User manual for advanced spatial analysis workflows
- Administrator guide for tenant management and billing

## Project Status

| Aspect | Status |
|--------|--------|
| **Core GIS Functionality** | Modules exist; contract verification remains incomplete |
| **Property Valuation Engine** | Canonical method exists; divergent callers and tariff authority remain |
| **Spatial Analysis Tools** | Tools exist; coordinate/geometry contract tests remain |
| **3D Terrain & Building Visualization** | Components exist; full documented behavior is unverified |
| **Multi-tenancy & Role-Based Access** | Rules and guarded paths exist; source audit found boundary gaps requiring tests |
| **Custom Data Import (Azure Blob)** | Upload code exists; provisioning and access review remain |
| **AI Agent Framework** | Agent code exists; identity/session binding needs verification |
| **Production PostgreSQL Database** | Adapter exists; deployment and entity authority are unverified |
| **Enterprise identity extensions** | Proposed; verify deployment and product decision |
| **Advanced Analytics (BigQuery)** | Client/routes exist; live configuration/data unverified |
| **Official CoCT Building Footprints** | 🔧 Planned |
| **Enterprise Monitoring & Alerting** | 🔧 Planned |

## Strategic Planning & Feature Specifications

CapeWise features and engineering delivery are governed by an evidence-driven product architecture:

- **Master Planning System**: [`docs/planning/00-PLANNING-INDEX.md`](docs/planning/00-PLANNING-INDEX.md) (16-document strategic roadmap, commercial matrices, work queues, and risk ledgers).
- **Authoritative Feature Specifications**: [`docs/features/`](docs/features/)
  - Level A Specs (37 sections): e.g. Due Diligence Dossiers ([`FEAT-REP-001`](docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md)), Subscription Entitlement Gateway ([`FEAT-COMM-001`](docs/features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md)), DMS 2015 3D Massing Extrusion ([`FEAT-PLAN-001`](docs/features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md)), Statutory Objection Packs ([`FEAT-VAL-001`](docs/features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md)), Outbound MCP Server ([`FEAT-DEV-001`](docs/features/developer-platform/FEAT-DEV-001-outbound-mcp-server.md)).
  - Level B Briefs & Level C Research Cards across spatial intelligence, valuation, and enterprise platform domains.
- **Executable Implementation Plans**: [`docs/plans/`](docs/plans/) for granular TDD execution.

## Competitive Intelligence & Strategic Backlog

CapeWise maintains an evidence-backed competitive intelligence engine benchmarking against Tier-1 (Lightstone, Property24, Propple), Tier-2 (DEEDSOnline, Prop Data), and Tier-3 (DeedsWeb, CCT CityMap) platforms:

- [Competitive Landscape & Market Drivers](docs/competitive/competitive-landscape.md)
- [Feature-by-Feature Capability Matrix](docs/competitive/competitive-matrix.md)
- [City of Cape Town & Western Cape Competitor Deep Dive](docs/competitive/cape-town-competitors.md)
- [Competitor Feature Gaps & CPS Scoring](docs/competitive/competitor-feature-gaps.md)
- [Competitive Research & Source Verification Ledger](docs/competitive/competitive-research-ledger.md)
- [Product Evolution Backlog Matrix](docs/product/product-backlog-matrix.md)

## Documentation Suite v0.2 & Task Navigation

The canonical reference arbitration across all documentation domains is defined in:
- **Authoritative Documentation Map**: [`docs/DOCUMENTATION_MAP.md`](docs/DOCUMENTATION_MAP.md) — Source-of-truth matrix resolving ownership, reading paths, and boundaries across all 470+ documentation files.

Supplied suite v0.2 (2026-10-08; 35 files) is a requirements/proposal baseline, not a fresh current-repository audit. Its CURRENT labels are historical. See the current source audit, source inventory and task navigation in docs/README.md. Compare existing specs, inspect code, record evidence and review Proposed ADRs before implementation.

- Core: `DESIGN.md`, `ARCHITECTURE.md`, `CONTRIBUTING.md`, `docs/PRODUCT.md`, `docs/REQUIREMENTS.md`, `docs/APP_FLOWS.md`, `docs/DESIGN_SYSTEM.md`, `docs/DOCUMENTATION_MAP.md`
- Engineering: `docs/API_CONTRACTS.md`, `docs/DATA_MODEL.md`, `docs/SECURITY.md`, `docs/TESTING.md`, `docs/DEPLOYMENT.md`, `docs/GIS_DATA_GOVERNANCE.md`, `docs/REPORTING_AND_PROVENANCE.md`
- Operations: `docs/OPERATIONS.md`, `docs/OBSERVABILITY.md`, `docs/REPOSITORY_AUDIT.md`, `docs/TRACEABILITY.md`, `docs/SOURCE_REGISTER.md`, `docs/AGENT_DOCUMENTATION_RULES.md`, `docs/ROADMAP.md`, `docs/BACKLOG.md`, `docs/COMMERCIAL_MODEL.md`, `docs/IMPLEMENTATION_HANDOFF.md`
- Decisions (Proposed): `docs/decisions/ADR-001-identity-and-tenancy.md`, `ADR-002-spatial-coordinate-contract.md`, `ADR-003-report-artifacts.md`, `ADR-004-commercial-ledger.md`
- Features: `docs/features/COM-01-billing-entitlements.md`, `docs/features/REV-01-due-diligence-dossier.md`

Task map: new developers → `docs/PRODUCT.md` + `docs/APP_FLOWS.md` + `docs/DOCUMENTATION_MAP.md`; AI agents → `AGENTS.md` + `docs/DOCUMENTATION_MAP.md` + `docs/IMPLEMENTATION_HANDOFF.md` + `docs/REPOSITORY_AUDIT.md`; UI/UX → `DESIGN.md` + `docs/DESIGN_SYSTEM.md`; API → `docs/API_CONTRACTS.md` + `docs/DATA_MODEL.md`; GIS → `docs/GIS_DATA_GOVERNANCE.md` + `ARCHITECTURE.md`; security → `docs/SECURITY.md` + ADRs; commercial → `docs/COMMERCIAL_MODEL.md` + `docs/features/COM-01*`; release → `docs/DEPLOYMENT.md` + `docs/OPERATIONS.md` + `docs/OBSERVABILITY.md`.

The three root suite documents were initially ignored. A concurrent .gitignore edit now makes them untracked and visible to Git; review and publication are separate.

## License

A repository license file was not verified in this documentation pass. Confirm intended licensing with the project owner before redistribution.

## Acknowledgments

- City of Cape Town Open Data Portal for providing municipal valuation rolls, zoning, and parcel data
- OpenStreetMap contributors for foundational geographic data
- MapLibre GL JS team for open-source mapping library
- Tailwind CSS and Radix UI teams for excellent developer experience
- Firebase and Azure teams for cloud platform support

## Support

For issues, questions, or contributions, please refer to the project's issue tracker or contact the maintainers.

---
Documentation refreshed 2026-10-09. Implementation and deployment status is summarized in docs/audits/.
