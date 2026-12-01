<!--
FILE: docs/architecture/deep-init.md
PURPOSE: System or integration architecture document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
  - 2026-11-30: repository-location line rewritten to "this repository's working tree"; it named `/home/mr/Desktop/firebase-project`, an unrelated checkout not present on this machine. Wording only — dated findings below were not re-run.
-->

# Deep Init Summary — CapeWise Urban Property Intelligence

Repository: this repository's working tree.

Initialised: `2026-09-04` (reconciliation run; prior state 2026-08-19 superseded where contradicted below).

Local Firebase default (FACT, per `.firebaserc` + `firebase-applet-config.json`):
`capewise-fd-dev` / Firestore `(default)`. Legacy AI Studio provisioning
`studio-77615614-4629c` / `ai-studio-capetownurbanpro-43c07d7e-fcdf-4ab5-ac4d-7f5aa22d4570`
(us-west2) is retained for emulator/legacy reference; `server.ts` resolves the DB ID at
runtime from `firebase-applet-config.json`, so the local file wins for dev.

## Repository Scan Results

**Stack**
- Frontend: React 19 + TypeScript 5.8 + Vite ^8.3.5 (verified in `package.json`) + Tailwind CSS v4 (via `@tailwindcss/vite`, no `tailwind.config.*`) + MapLibre GL JS + Deck.gl + Google Maps (`@vis.gl/react-google-maps`).
- State: Zustand, 3 stores verified in `src/store/` — `appStore`, `mapFilterStore`, `overlayRegistryStore` (+ barrel `index.ts`). Prior claims of 7 stores (`workspaceStore`, `mapStore`, `authStore`, `telemetryStore`, `explainerStore`, `cctPropertyStore`) are STALE.
- Backend (local dev): Express 5 in `server.ts` (port 3000; `tsx` dev, esbuild bundle `dist/server.cjs` prod) — API proxy + SPA server. ~60 routes (search, gemini, spatial-analyze, places, streetview, property, tiles, cct-cadastre, proxy, earth-engine, planning×14, analytics, auth, admin, db, maps, workspaces).
- Cloud Functions: Separate `functions/` package (Firebase Functions, `nodejs24` runtime). Barrel exports `onPropertyCreated, onPropertyUpdated` (watchlistAlerts), `gisAgent`, `validateInviteCode` (invite).
- Database: PostgreSQL via Drizzle ORM (`src/db/`: users, propertyNotes, fieldObservations, propertyLeads) for structured/non-spatial data; Firestore for spatial/tenant/preferences data; BigQuery for analytics (read-only from client).
- Validation: NO direct `zod` dependency in root `package.json` (only transitive via lockfile). Prior "Zod everywhere" claim is CONTRADICTED — do not assert Zod gates.
- AI: Dual path — `/api/gemini` proxy (`@google/genai`; deprecated `@google/generative-ai@^0.24.1` still listed = removal debt) + Firebase AI Logic SDK (`firebase/ai`, on-device Nano preferred). Server models: `gemini-3-flash-preview` (parseQuery), `gemini-3.5-flash` (search-grounded), `gemini-2.5-flash` (spatial/chat default), `gemini-3.1-pro-preview` (thinking). Client default `gemini-2.5-flash` (+lite).
- Testing: Playwright, 3 specs in `e2e-verification/` (NOT `e2e/`); 1 unit test file (`capewise-quality.regression.test.ts`). No configured JS unit runner (no `tests/` dir).

**Entry Points**
- `src/main.tsx` — React root mount (+ ErrorBoundary, service worker, env banner).
- `src/App.tsx` — Routing shell (public `/sign-in`, `/sign-up`, `/register-tenant`, `/sources`; `/auth/onboard` interceptor; `/app/*` incl. `map`, `planning`, `map3d`, parcel/area, deals, compare, verification, library, team/roles, admin suites; lazy + `RequireAuth`/`TenantAuthGuard`).
- `server.ts` — Express bootstrap (port 3000; `tsx` dev, esbuild `dist/server.cjs` prod; NO Vite middleware — Vite dev server is separate, proxied via `vite.config.ts` `/api` → localhost:3000).
- `functions/src/index.ts` — Cloud Functions barrel (`onPropertyCreated/onPropertyUpdated`, `gisAgent`, `validateInviteCode`).

**Multi-Tenancy Model**
- Roles in `/users/{uid}` Firestore collection: `super_admin` (domain-global), `tenant_admin` (org-scoped), `standard_user` (org-scoped).
- Tenancy enforced via `tenantId` claim; Firestore security rules forbid self-role escalation (`request.resource.data.role == resource.data.role` unless writer is `super_admin`).

**Spatial Invariants (AGENTS.md §2)**
- Primary interchange: **EPSG:4326** — `[longitude, latitude]` ordering. Reject `[0,0]` (Null-Island guardrail). Range checks: lon `[-180,180]`, lat `[-90,90]`.
- Viewport render: **EPSG:3857** (Spherical Mercator) for MapLibre. Avoid `beforeId` overlays during tile resets.

**Design Tokens (AGENTS.md §9)**
- Single source of truth: `src/index.css` (Tailwind v4 `@theme` + `:root`/`.dark` variables).
- Canonical primary blue: `primary-500` = `#0e98d9`. `indigo-*` aliased to `primary-*`.
- Surfaces: `surface-*` only. Semantic: `state-success`/`state-warning`/`state-error`/`state-info` + `focus-ring`.
- Valid shades: `50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950`.
- Fynbos accents: `fynbos-green`, `fynbos-gold`.
- Archived dead (DO NOT restore): `src/theme/colors.ts`, `src/theme/capeTownPalette.ts`.

**CoCT Valuation Tiers (AGENTS.md §5)**
- `MunicipalValuationBand` interface: `residentialRateFactor`, `commercialRateFactor`, `rebatePercent`, fixed ZAR service tariffs (water, electricity, refuse).
- Zoning codes like `GB1`, `MU`, `SR2-Commercial` → commercial factor; otherwise residential.
- First R300,000 statutory deduction for residential; monthly rate = `(taxableValuation * rateFactor) / 12`.
- FACT (temporal, `SpatialComputationService.ts`): `COCT_TEMPORAL_VALUATION_BANDS` FY2024 `0.0061` / FY2025 `0.0063`+`0.0126` / FY2026 `0.0065`; `COCT_VALUATION_BANDS` aliases FY2025; `coctFY2025()` is canonical — never hardcode factors.

## Architecture Boundaries

- **Client SPA bundle** — Vite ^8.3.5 + React 19, all UI in `src/` (actual top-level: backend, components, contexts, contracts, db, fixtures, functions, hooks×53, jobs, layouts, lib, pages, registry, server, services, source_connectors, sources, store, types×22, utils; NO `src/config/`, NO `src/workers/`).
- **Express backend** — `server.ts` (top-level): API proxy for external services (Gemini, Algolia, CoCT ArcGIS, Google Maps, Google Earth Engine, Places, BigQuery). Also serves SPA in prod via esbuild bundle.
- **Cloud Functions package** — `functions/`: `gisAgent` (pending-report + out-of-band Gemini → `gis_reports`), `invite` (`validateInviteCode`), `watchlistAlerts` (`onPropertyCreated/onPropertyUpdated` triggers).
- **PostgreSQL via Drizzle** — `src/db/` (schema, client pool, operations). Non-spatial structured data only.
- **Firestore** — Spatial/tenant/role/preferences data only (`users`, `user_profiles`, `userPreferences`, `layer_preferences`, tenant-scoped drawings/annotations/projects/deals/jobs/gis_reports/participatory_submissions).

## High-Risk Zones & Known Gaps

- **Duplicate ESLint configs**: `eslint.config.js` + `eslint.config.ts` at root (NOT `.cjs` — prior claim STALE). Both carry generic headers; reconcile to one before lint CI confuses contributors. CI runs `npx eslint "src/" --quiet`.
- **Deprecated dependency**: `@google/generative-ai@^0.24.1` still in root + `functions/` package.json; no direct `src/`/`server.ts` import (verified by search) — removal debt, not active use. Canonical is `@google/genai` + `firebase/ai`.
- **Test coverage gap**: only 1 unit test file + 3 Playwright specs in `e2e-verification/` (no `e2e/`, no `tests/`). No Jest/Vitest runner configured. Treat critical services as undertested.
- **esbuild server bundle drift**: `server.ts` dev (`tsx`) vs prod (`dist/server.cjs`) — top-level import drift breaks silently.
- **Hardcoded dev seed accounts** in `server.ts` (`devLoginHandler` seeded trio) — must never be reachable in prod builds; guard via `NODE_ENV`.
- **Removed theme files must stay dead**: `src/theme/colors.ts` and `src/theme/capeTownPalette.ts` were removed 2026-08-04. Do not reintroduce parallel theme files.
- **Spatial warning debt**: `SpatialComputationService` and `SpatialAnalysisBus` carry accumulated `@typescript-eslint/no-explicit-any` warnings — documented tech debt, not blocker.
- **Non-authoritative doc**: `docs/ai/gemini-integration.md` describes FastAPI/Next.js/Ollama — does NOT match this repo (Express + React/Vite). Never implement from it.

## Validation Commands & Constraints

- `npm run lint` (= `eslint src/ && tsc --noEmit`) or `npx eslint --quiet "src/"` — zero unused imports rule (treated as build failure).
- `npx tsc --noEmit` — type-check gate.
- `npm run build` — `vite build` (→ `dist/`) + `esbuild server.ts --bundle --platform=node --format=cjs --external:vite --sourcemap --outfile=dist/server.cjs`.
- `npx playwright test` — E2E gate (config `playwright.config.ts`: testDir `e2e-verification/`, baseURL + webServer `http://localhost:3000` via `tsx server.ts`).
- CI (`.github/workflows/ci.yml`, push/PR on `master` / `main`): ESLint → tsc → build (Node 22). `codeql.yml`: CodeQL security analysis.

## Documentation Inconsistencies Found (2026-09-04 run)

1. Firebase identifiers: `AGENTS.md`/`HANDOVER.md`/master doc header said `studio-77615614-4629c` only; local config (`.firebaserc`, `firebase-applet-config.json`) says `capewise-fd-dev`/`(default)`. FIXED by recording both with local-wins semantics.
2. `GEMINI.md` omitted the Firebase AI Logic dual path and actual server model strings; claimed Vertex permissions. FIXED (§1/§2/§4/§5).
3. Master doc routes said `/auth/sign-in`; actual `/sign-in`, `/sign-up`, `/auth/onboard`. FIXED (§2.1).
4. Master doc §4.3 endpoints + §4.5 functions wiring were stale. FIXED (full route table; barrel exports).
5. Master doc §7.4 listed planning/AI panels as out-of-scope; they are partial/live. FIXED (status table).
6. Prior `.omg/state/*`: Vite 7→6, 7 stores→3, `.cjs`→`.ts`, `e2e/`→`e2e-verification/`, Zod claim, `tailwind.config.js`, `src/config|workers`. FIXED here + project-map + validation.

## Unresolved Questions (UNKNOWN — need owner input)

- Roadmap §8 phase statuses (awaiting-approval vs started?) — no repo evidence; left as-is.
- Whether legacy `studio-77615614-4629c` project should be decommissioned or kept for emulator — left both documented.
- `@google/generative-ai` removal timing — flagged as debt, not removed (out of docs-only scope).
- `eslint.config.js` vs `.ts` — which one CI/human should keep; content diff not yet done.

## Key Constraints to Respect

1. **EPSG:4326 only** at JSON/Firestore boundary; EPSG:3857 only for MapLibre render.
2. **Design tokens live in `src/index.css` only** — no parallel theme files.
3. **FILE: doc headers mandatory** on every source file (create OR edit).
4. **No raw Firestore writes** — always go through `src/lib/safeFirestore.ts`.
5. **Role escalation is `super_admin`-only** — security rules enforce this; never bypass.
6. **Multi-tenant isolation** — all queries/reads scoped by `tenantId`.
7. **Shade scale = 50–950** (no `surface-150` or `zinc-850` — they no-op).
