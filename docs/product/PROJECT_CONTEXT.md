<!--
FILE: docs/product/PROJECT_CONTEXT.md
PURPOSE: Product planning or feature document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# PROJECT_CONTEXT

**CapeWise Urban Property Intelligence — Project Context & Operating Brain**

- **Last Verified:** 2026-09-22 (repo inspection on `feat/property-decision-coherence-sdd`, HEAD `e399056`; `origin/main` merged in)
- **Target Framework:** Vite ^8.3.5 + React 19 + TypeScript ~5.8 + Tailwind CSS v4
- **Audience:** Tool-agnostic (agents and humans). Facts confirmed by direct source inspection carry `(Confirmed)` + a repo-relative reference; everything else is labelled `(Inferred)` or `(Planned)`. Do not treat unlabelled prose as verified.
- **Companion document:** `docs/engineering/FRONTEND_APPLICATION_INTELLIGENCE.md` (36-section frontend architecture spec — routes, tokens, API surface, matrices, QA checklist).
- All paths are repo-relative.

---

## 1. Overview

CapeWise is a multi-tenant enterprise Urban Property Intelligence and GIS analysis application focused on the City of Cape Town (CoCT), South Africa. Analysts search an ERF (South African stand/parcel number), inspect statutory valuation-roll data, zoning and comparable sales, then run spatial computations (buffers, property-rates modelling) inside an interactive map-driven workspace.

| Dimension | Statement |
| :--- | :--- |
| User | Municipal valuation analyst, property analyst, planning professional, tenant admin |
| Core value | ERF → valuation roll + zoning + comparables + spatial buffers in one decision unit |
| Primary loop | Search ERF → parcel on map → valuation & zoning → spatial/rates analysis |
| Data theme | CoCT statutory data: valuation rolls FY2024–FY2026, ArcGIS land parcels/zoning, Overpass/Nominatim |

Governance contracts live in `AGENTS.md` (trunk protection, §10 file-doc headers, lint gate, tenancy invariants, valuation-rate rules) and `HANDOVER.md` (component/invariant/equations/handover notes).

---

## 2. Architecture Overview

Three deployed surfaces `(Confirmed)` per `AGENTS.md` §8 + `HANDOVER.md`:

1. **SPA (Firebase Hosting):** `capewise-fd-dev.web.app` — Vite ^8.3.5 SPA, `dist/` with SPA fallback, immutable `/assets/*`. Local dev: `src/main.tsx` → `installApiFetchInterceptor()` routes `/api/*` to `VITE_API_BASE_URL`.
2. **Express API (Azure App Service):** `capewise-fd-dev-api.azurewebsites.net` — `server.ts` at repo root `/api/health` (200), SAAS/geospatial/gemini/agent routes. The SPA talks to this API only; there is no Firebase backend on the live site.
3. **Azure Blob (prod uploads):** account `capewisefddev` (East US), private `app-uploads` — browser PUTs direct-to-blob using SAS tokens from `POST /api/storage/azure/sas` (ID-token gated, confined to `users/{uid}/`). Prod builds set `VITE_STORAGE_PROVIDER=azure` in `.env` (gitignored); Firebase Storage is unprovisioned — Azure is the only working upload path.

Local Firebase emulator project is `capewise-fd-dev`, Firestore DB `(default)`. A legacy AI Studio DB id is referenced by `HANDOVER.md` for emulator/legacy purposes only; `server.ts` resolves it from `firebase-applet-config.json` (local file wins for dev) `(Confirmed)`.

```mermaid
flowchart LR
  subgraph Web["SPA (Vite + React)"]
    UI["App.tsx routes / pages"] --> APICLIENT["API fetch interceptor src/main.tsx"]
    UI --> MAP["MapLibre + @vis.gl/react-google-maps"]
  end
  APICLIENT --> EXPRESS["Express: server.ts"]
  EXPRESS --> AZURE["Azure Blob app-uploads (SAS)"]
  EXPRESS --> ARCGIS["CoCT ArcGIS REST (parcels/zoning)"]
  EXPRESS --> OSM["Overpass / Nominatim"]
  EXPRESS --> GEMINI["Gemini proxy"]
```

---

## 3. Tech Stack & Dependencies

| Layer | Tech | Evidence |
| :--- | :--- | :--- |
| Framework | React `^19.x` | `package.json` |
| Language | TypeScript `~5.8.2` | lockfile, `tsconfig*.json` |
| Bundler | Vite ^8.3.5 | `vite.config.ts` |
| Styling | Tailwind CSS v4 | `@theme` + `@custom-variant dark` in `src/index.css` |
| Routing | React Router | **Discrepancy `(Confirmed):`** `package.json` declares `react-router ^8.x` AND `react-router-dom ^7.x`; `App.tsx`/`AppLayout.tsx` import from `react-router`. Flagged, not resolved. |
| Maps | MapLibre GL + Google Maps (`@vis.gl/react-google-maps`) | `src/components/map/**`, `App.tsx` `APIProvider` wraps map3d pages only |
| Motion | `motion/react` (`MotionConfig reducedMotion="user"`) | `App.tsx` |
| State | Zustand (4 stores) | `src/store/` |
| Analytics | GA4 helper (POPIA consent-gated) | `src/services/analytics/` |
| Backend | Express (Node) | `server.ts` |
| E2E | Playwright | `playwright.config.ts` + `e2e-verification/` |
| Unit testing | **None wired** `(Confirmed)` | only `src/components/__tests__/TenantAuthGuard.security.test.ts` + `src/services/planning/capewise-quality.regression.test.ts`; no `test` script |

Lint gate: `npx eslint --quiet "src/"` (AGENTS.md §6) treated as compilation failure. Known documented debt: `@typescript-eslint/no-explicit-any` warnings concentrated in `SpatialComputationService` and `SpatialAnalysisBus` (AGENTS.md §7).

---

## 4. Key Features & Application Behavior

Primary capability index: `docs/product/features/CW-*.md` + `docs/product/feature-registry.md`. Highlights `(Confirmed)` from route table in `src/App.tsx` and page inventory:

- **ERF search → parcel → valuation** canonical journey (`useErfSearch`, `OmniSearchPalette`); SG26 codes, ERF lookup.
- **Map workspace (`/app`)**: MapLibre layers, `RightDetailDrawer` with statutory badges, zoning tab, environment tab (`src/components/map/drawer/`).
- **Spatial analysis**: buffers, rates modelling via `SpatialComputationService` (CoCT FY bands, see §5).
- **Projects / drawings / annotations / bookmarks / saved maps / watchlists**: tenant-scoped collaboration surfaces (`CW-COL-*`).
- **Deals pipeline / scenario comparison / areas**: decision-support (`CW-DEC-*`).
- **Multi-tenant RBAC**: `TenantAuthGuard`, roles & permissions, tenant admin & super admin dashboards (`CW-ENT-*`).
- **Agent core (POC-6)**: pure-TS engine `src/agent-core/` shared by `server.ts` (`POST /api/agent/run`) and `scripts/poc6-demo.ts`. `MAX_STEPS = 8`; answers labelled by tier (0 computed, 1 CoCT open data, 2 ana-intelligence, else `[general knowledge]`).
- **GA4 analytics** with POPIA consent-denied-by-default (see §6).

---

## 5. Business Logic, Data Models & Conventions

### Tenancy & roles
Profiles at `/users/`; custom-claim roles `super_admin` / `tenant_admin` / `standard_user`. Invariant: `request.resource.data.role == resource.data.role` unless writer is `super_admin` (AGENTS.md §3). Tenant admins and standard users are confined to their `tenantId`.

### Valuation bands (CoCT statutory)
- `COCT_TEMPORAL_VALUATION_BANDS`: 2024 `0.0061/0.0122`, 2025 `0.0063/0.0126`, 2026 `0.0065/0.0130` residential/commercial; `COCT_VALUATION_BANDS` aliases 2025; `coctFY2025()` is the sole FY2025 entry `(Confirmed)`.
- Zoning selects `commercialRateFactor` (`GB1`, `MU`, `SR2-Commercial`, …); else residential. Apply rebates + R300,000 residential exclusion; `monthlyPropertyRatesZar = (taxableValuation * rateFactor) / 12` + fixed service overheads (AGENTS.md §5, `src/services/SpatialComputationService.ts`).
- **P0 TRUST rule:** never hardcode rates in UI, export, or wrappers.

### Spatial data contracts
- Interchange/DB boundary EPSG:4326 `[lng, lat]`; viewport render EPSG:3857 (MapLibre reprojects). Reject `[0,0]`; enforce lng/lat ranges. Topology checks before parcel updates (AGENTS.md §2).
- Canonical types: `src/types/spatial.ts` — do not duplicate domain interfaces inside components.
- CoCT ArcGIS REST (verified live): `services6.arcgis.com/nyYfO9SxHU2ChQd9` — "Land Parcels" + "Zoning"; polygon queries use esri `{"rings":[],"spatialReference":{"wkid":4326}}`, `where=1=1`, `outSR`/`inSR` 4326, ≤200 records, `f=geojson`. Property layer has NO valuation fields (real fields listed in AGENTS.md §12). Valuation figures come from the roll via `coctFY2025()`.
- OSM tools (Phase 2): Overpass `osm_query` (data= POST, mirrors, ≤500 elements, ≤180s), Nominatim `osm_geocoder` (fwd/rev, `User-Agent`+`Referer`). Tier-1 `source:'osm'` + ODbL assertion; hosts must match `/api/proxy` allowlist.

### Persistence
- User prefs at `userPreferences/{uid}` (`viewState`, `mapTheme`, `baseMap`, `defaultViews`, `opacities`); viewport pushes debounced ≥2000 ms.

---

## 6. Common Tasks & Development Workflows

### Entry points
- `npm run dev` — Vite dev server + `tsx server.ts` (Express on localhost; dev API via `VITE_API_BASE_URL`). Verify with `curl <dev>/api/health`.
- `npm run build` — lint/typecheck/build for deploy.
- Release: `npm run build` + `firebase deploy --only hosting` (SPA fallback, immutable `/assets/*`). Express ships separately to Azure App Service.

### Quality gates (AGENTS.md §14)
1. `gitleaks` secret scan (CI).
2. `npx eslint --quiet "src/"`.
3. `npx tsc --noEmit`.
4. Agent-core extra: `npx eslint --quiet src/agent-core server.ts scripts/poc6-demo.ts` + `npx tsx scripts/poc6-demo.ts`.
5. Merge only after rebase on `origin/main` with clean integration.

### Branch rules (hard invariant)
- No direct writes/commits/merges to `main` or `master`. Work on `feat/*` / `fix/*` / `chore/*` worktrees; merge via `git pull --rebase origin main` → resolve → lint/typecheck/build.

### File header contract (AGENTS.md §10)
Every created/edited source file carries the exact `FILE:` header skeleton (PURPOSE / RESPONSIBILITIES / ARCHITECTURE ROLE / KEY ELEMENTS / DEPENDENCIES / DATA FLOW / CHANGE NOTES / AI AGENT NOTES). Reference: `src/components/ui/Button.tsx`. Never document `functions/lib/*.js`, `node_modules/`, `dist/`.

### Analytics (POPIA)
Consent denied by default; grant only after explicit user action via `setAnalyticsConsent('granted')`. Use the helper `src/services/analytics/ga4AnalyticsHelper.ts` exports; no raw `gtag()` outside the helper. No-op without `VITE_GA4_MEASUREMENT_ID`.

---

## 7. Troubleshooting & Known Gotchas

- **Router dual version:** both `react-router ^8` and `react-router-dom ^7` in `package.json`, imports from `react-router`. Before touching routing, verify which package resolves; do not "fix" blindly.
- **No unit-test runner:** the two existing test files are not wired into any `test` script. Do not claim test coverage; use Playwright (`e2e-verification/`) for verification.
- **`HANDOVER.md` infra drift:** handover references Antigravity-provisioned infra; actual live surfaces are `capewise-fd-dev` (Hosting) + Azure App Service API + Azure Blob. Document discrepancies; do not restore handover-only infra.
- **Azure is the only upload path in prod;** Firebase Storage unprovisioned. `AZURE_STORAGE_CONNECTION_STRING` is server-env-only — never commit, never log, never paste into chat/documents.
- **MapLibre tile resets:** avoid `beforeId` positioning during raster tile resets (flicker). Mount rasters under vector overlays.
- **Spatial services carry `no-explicit-any` debt** (AGENTS.md §7) — expect lint `--quiet` to still pass because these are warnings; do not introduce new ones.
- **ESLint `--quiet` = compile failure** on unused/stray imports; keep imports clean.
- **GA4 no-op environment gating:** without `VITE_GA4_MEASUREMENT_ID` analytics silently does nothing — check env, not code, when GA events "don't fire".
- **Valuation figures must not be hardcoded** anywhere in UI/export/wrappers (P0 TRUST); always resolve via band tables + `coctFY2025()`.
- **10 MB JSON body limit + CORS** on `server.ts` — large GeoJSON uploads can hit these; check server logs on 413/blocked-preflight.

---

*Documentation intent: this brain dump reflects observed repository state at HEAD + working tree. Accuracy rule: when in doubt, re-inspect source before acting; label `(Inferred)` rather than asserting.*