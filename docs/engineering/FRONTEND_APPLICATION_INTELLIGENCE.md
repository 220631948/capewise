<!--
FILE: docs/engineering/FRONTEND_APPLICATION_INTELLIGENCE.md
PURPOSE: Engineering baseline, checklist, or governance document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES:
  - Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
  - 2026-11-30: §3 repository-layout root renamed `firebase-project/` → `capewise/`; the old name was an unrelated checkout, not this repository. Directory tree below it was not re-verified against the current working tree.
-->

# FRONTEND_APPLICATION_INTELLIGENCE

**CapeWise Urban Property Intelligence — Frontend Architecture Spec**

- **Last Verified:** 2026-09-22 (repo inspection on `feat/property-decision-coherence-sdd`, HEAD `e399056`; `origin/main` merged in)
- **Target Framework:** Vite ^8.3.5 + React 19 + TypeScript ~5.8 + Tailwind CSS v4
- **Audience:** Tool-agnostic (agents and humans). Where a fact is inferred rather than confirmed by direct source inspection it is labelled `(Inferred)`; everything else is `(Confirmed)` via a `src/` reference below.
- All paths are repo-relative.

---

## 1. Mission & Problem Space

CapeWise is a multi-tenant enterprise Urban Property Intelligence and GIS analysis application focused on the City of Cape Town (CoCT), South Africa. It produces a *decision-coherent* property intelligence surface: analysts query an ERF (Erf — the South African stand/parcel number), see statutory valuation roll data, zoning, and comparable sales, then run spatial computations (buffers, rates modelling) inside an interactive map-driven workspace.

| Dimension | Statement |
| :--- | :--- |
| User | Municipal valuation analyst, property analyst, planning professional, tenant admin |
| Core value | ERF → valuation roll + zoning + comparable sales + spatial buffers in one decision unit |
| Primary interaction loop | Search ERF → view parcel on map → inspect valuation & zoning → run spatial/rates analysis |
| Theme | City of Cape Town statutory data (valuation rolls FY2024–FY2026, ArcGIS land parcels/zoning) |

---

## 2. Tech Stack & Version Matrix

| Layer | Tech | Version evidence |
| :--- | :--- | :--- |
| Bundler/dev server | Vite | `vite.config.ts` (root), `devDependencies.vite` |
| Framework | React | `react ^19.x` + `react-dom` in `package.json` |
| Language | TypeScript | `~5.8.2` per lockfile; `tsconfig.json` |
| Styling | Tailwind CSS | v4 (`@theme` block, `@import "tailwindcss"`, `@custom-variant dark`) in `src/index.css` |
| Routing | React Router | **Discrepancy:** `package.json` declares both `react-router ^8.x` and `react-router-dom ^7.x`; `src/App.tsx` imports from `react-router` `(Confirmed)` |
| Map | MapLibre GL | `src/components/map/**`, layer management modules `(Confirmed)` |
| Google maps (3D / streetview / places) | `@vis.gl/react-google-maps` | `APIProvider` wraps map-dependent pages in `src/App.tsx:238+` `(Confirmed)` |
| Animation | `motion/react` (Motion) | `MotionConfig reducedMotion="user"` in `src/App.tsx` `(Confirmed)` |
| State | Zustand stores | `src/store/` (4 stores) `(Confirmed)` |
| Backend API | Express (Node) | `server.ts` at repo root (see §7) |
| Analytics | GA4 helper | `src/services/analytics/ga4AnalyticsHelper.ts` (§15) |
| E2E | Playwright | `playwright.config.ts` + `e2e-verification/` |
| Unit test | — | **No unit-test runner config found.** Only 2 test files exist; no `test` script in `package.json` (§12) |

Formatting/ESLint: `eslint.config.js` present; repo mandates `npx eslint --quiet "src/"` as a pre-build gate (AGENTS.md §6).

---

## 3. Repository Layout

```
capewise/
├── index.html
├── server.ts                  # Express API (repo root, not src/)
├── vite.config.ts
├── playwright.config.ts
├── eslint.config.js
├── tsconfig.json / tsconfig.app.json / tsconfig.node.json
├── firestore.rules / storage.rules
├── dist/                      # build output
├── e2e-verification/          # Playwright specs
├── scripts/                   # poc6-demo.ts et al.
├── functions/                 # legacy Firebase Cloud Functions (ref only)
├── docs/
│   ├── product/ (feature-registry.md, features/CW-*.md)
│   ├── architecture/ (9 specs)
│   └── ai/
├── src/
│   ├── main.tsx               # entry, ErrorBoundary, interceptor, GA init
│   ├── App.tsx                # route table (see §5)
│   ├── index.css              # single source of truth for design tokens
│   ├── types/spatial.ts       # canonical spatial/valuation contracts
│   ├── contexts/AuthContext.tsx
│   ├── components/            # ui/, map/, drawer/, common/, export/, search/, __tests__/ ...
│   ├── layouts/               # AppLayout.tsx, PublicLayout.tsx
│   ├── pages/                 # LandingPage + /pages/app/* (35 pages)
│   ├── pages/app/             # PlanningPage.tsx, MapPage.tsx, TenantSettingsPage.tsx, ...
│   ├── hooks/                 # 52 hooks (useErfSearch.ts, useAuth.ts, ...)
│   ├── store/                 # Zustand stores
│   ├── services/              # api/, analytics/, planning/, geospatial/, SpatialComputationService.ts, ...
│   ├── agent-core/            # pure-TS agent contract (server-shared)
│   ├── utils/
│   └── contexts/
└── (repo-root experiments)    # test-router.js, test-express.js, test-express.cjs, test-router.cjs
```

`(Confirmed)` by directory listings.

---

## 4. Build & Runtime Entry

**`src/main.tsx`** `(Confirmed)`:
1. `installApiFetchInterceptor()` — injects Auth token + routes `/api/*` to `VITE_API_BASE_URL` (Azure live, localhost dev).
2. `initAnalytics()` — GA4 bootstrap, consent-denied by default (POPIA), no-op without `VITE_GA4_MEASUREMENT_ID`.
3. Renders `<App/>` wrapped by `<ErrorBoundary>` (opens at `main.tsx:92`) and the auth/analytics providers.
4. Everything is inside `StrictMode`.

**`src/App.tsx`** `(Confirmed)`:
- `<MotionConfig reducedMotion="user">` — respects OS reduced-motion; anims degrade gracefully.
- `<APIProvider>` from `@vis.gl/react-google-maps` (Google Maps API key from `VITE_GOOGLE_MAPS_API_KEY`) — wraps only map-dependent pages to keep the public bundle Google-free.
- Suspense + `LoadingFallback` around lazy route pages.
- Route tree: Public routes in `PublicLayout`, then `/app` pages nested in `AppLayout`, with a `TenantAuthGuard` gate around tenant-scoped routes and `RequireAuth` per sensitive page.

---

## 5. Routing & Navigation (Canonical Route Table)

`(Confirmed)` `src/App.tsx` (lines cited):

### Public — wrapped in `PublicLayout` (`App.tsx:203`)
| Path | Component | Guard |
| :--- | :--- | :--- |
| `/` | `LandingPage` | public |
| `/sign-in` | `SignInPage` | public |
| `/signin` | → redirect `/sign-in` | public |
| `/sign-up` | `SignUpPage` | public |
| `/signup` | → redirect `/sign-up` | public |
| `/register-tenant` | `RegisterTenantPage` | public |
| `/sources` | `SourcesPage` | public |
| `/sources/:sourceId` | `SourceDetailPage` | public |

### Standalone
| Path | Component | Guard |
| :--- | :--- | :--- |
| `/auth/onboard` | `OnboardPage` | `RequireAuth` |

### Authenticated shell — `AppLayout` (`App.tsx:218`)
Index route → `IndexRedirect` (role-based default landing). The shell also hosts the map, which is public-first with guest access (no `RequireAuth`/`TenantAuthGuard` wrap; `App.tsx:217-220`).

| Path | Component | Guard |
| :--- | :--- | :--- |
| `map` | `MapPage` | public-first (guest access) |

### Tenant-scoped — wrapped in `TenantAuthGuard` (`App.tsx:223`)
| Path | Component |
| :--- | :--- |
| `dashboard` | `DashboardPage` |
| `planning` | `PlanningPage` |
| `admin-dashboard` | `SuperAdminDashboard` |
| `admin-tenants` | `TenantsPage` |
| `admin-users` | `SuperAdminUsersPage` |
| `admin-roles` | `SuperAdminRolesPage` |
| `admin-impersonation-logs` | `ImpersonationLogsPage` |
| `tenant-dashboard` | `TenantDashboard` |
| `map3d` | lazy `Map3DPage` (multi-line element at `App.tsx:236`) |
| `projects` | `ProjectsPage` |
| `projects/:projectId` | `ProjectDetailPage` |
| `tasks` | `TasksPage` |
| `team` | `TenantUsersPage` |
| `team/invite` | `TenantAddUserPage` |
| `team/:uid/edit` | `TenantUserRolePage` |
| `roles` | `TenantRolesPage` |
| `roles/new` / `roles/:roleId/edit` | `TenantRoleEditPage` |
| `permissions` | `TenantPermissionsPage` |
| `settings` | `TenantSettingsPage` (contains Privacy & Analytics tab) |
| `drawings` | `DrawingsPage` |
| `annotations` | `AnnotationsPage` |
| `bookmarks` | `BookmarksPage` |
| `watchlists` | `WatchlistsPage` |
| `saved-maps` | `SavedMapsPage` |
| `parcel/:parcelId` | `ParcelDetailPage` |
| `deals` | `DealsPage` |
| `areas` | `AreaIndexPage` |
| `areas/:areaId` | `AreaDetailPage` |
| `analytics` | `AnalyticsPage` |
| `compare` | `ComparePage` |
| `verification` | `FeatureVerificationPage` |
| `profile` | `ProfilePage` |
| `data-status` | `DataStatusDashboard` |
| `feature-verification` | → redirect `../verification` |
| `library` | `LibraryPage` |

### Legacy redirect shims (`App.tsx:284+`)
`/admin-dashboard`, `/admin-tenants`, `/admin-users`, `/admin-roles`, `/admin-impersonation-logs` → their `/app/*` equivalents.

### Fallback
`*` → redirect `/` `(App.tsx:291)`.

---

## 6. Layouts & App Shell

### `src/layouts/AppLayout.tsx` — authenticated shell `(Confirmed)`
- Declares `'use client'` (line 1).
- **Sidebar:** collapsible, role-aware nav (tenant vs super-admin section).
- **Header:** brand, **Omni-Search** global palette (keyboard: `Cmd`/`Ctrl`+`K`), connectivity indicator, notifications trigger, profile trigger.
- **Graceful-degradation strips:** connectivity/offline banner, impersonation banner, profile-error banner.
- **Global affordances:** `OnboardingModal`, `CompareTray` (persistent compare-to-cart tray), mobile drawer variant.
- Renders nested tenant pages via `<Outlet/>`.

### `src/layouts/PublicLayout.tsx` — public shell `(Confirmed)`
- Sticky header: brand + nav + auth CTAs.
- Footer with legal columns.
- **A11y contract:** WCAG 2.2 AA — measured text contrast 5.85:1; interactive targets ≥ 44px; `:focus-visible` ring.
- Integrated **Beta** badge in brand header.
- Uses only `surface-*` (auto dark-flip) + `primary-*` tokens; AI AGENT NOTES in-file warn: *public shell wraps landing — do not mount GIS vendor chunks here* (keeps Google Maps & MapLibre out of the public bundle).

---

## 7. Backend API surface referenced by the browser

`(Confirmed)` `server.ts` line map (Express, repo root):

| Route | Line | Notes |
| :--- | :--- | :--- |
| `POST /api/agent/run` and `/api/agent/stream` | agent-core engine | SSE stream → `UnifiedIntelligenceRail.tsx` |
| `POST /api/process-geojson` | 777 | analysis payload pipeline |
| `POST /api/recompute-tiles` | 818 | tile recompute (lio) |
| `GET /api/search` | 872 | Omni-Search backend |
| `POST /api/gemini` | 1073 | Gemini proxy, `geminiLimiter` rate limit |
| `POST /api/spatial-analyze` | 1596 | spatial computation entry |
| `POST /api/storage/azure/sas` | — | Azure Blob SAS issuance (ID-token gated) |
| `/api/places/nearby`, `/api/places/nearbySearch`, `/api/places/details/:placeId` | — | Google Places proxying |
| `/api/streetview/static`, `/api/map/static-thumbnail` | — | static imagery proxying |
| `/api/health` | 689 | health probe (~200) |
| `/api/auth/dev-login`, `/api/dev-login` | 768–771 | dev-only auth |

**Middleware:** `compression` filter (254), CORS (437), `express.json`/`urlencoded` `limit: 10mb` (447–448). The SPA's fetch interceptor rewrites `/api/*` to `VITE_API_BASE_URL`; **no Firebase backend on live** — Azure App Service hosts the Express API; Firebase is local emulator (`capewise-fd-dev`) + hosting only (§8).

---

## 8. Data & External Services Contract

| Service | Identity | Access mode |
| :--- | :--- | :--- |
| Firebase (local default) | project `capewise-fd-dev`, DB `(default)` via emulator | Firestore SDK + local rules |
| Firebase Hosting (live) | `https://capewise-fd-dev.web.app` | SPA fallback, immutable `/assets/*` |
| Express API (live) | `capewise-fd-dev-api.azurewebsites.net` | `/api/*` via interceptor |
| Azure Blob (prod uploads) | account `capewisefddev`, container `app-uploads`, East US | browser PUT with SAS from `/api/storage/azure/sas`; Azure-managed CORS |
| CoCT ArcGIS | `services6.arcgis.com/nyYfO9SxHU2ChQd9` Land Parcels + Zoning | esri `rings` queries, WGS84 in/out, ≤200 records |
| OSM Overpass / Nominatim | `overpass-api.de` + `kumi.systems`, Nominatim | agent-core tools (`osm_query`, `osm_geocoder`) |
| Legacy AI Studio (ref only) | project `studio-77615614-4629c`, `us-west2` | emulator/legacy per `HANDOVER.md` — divergence documented, not authoritative |

**Security invariants** `(Confirmed)` `firestore.rules` + `storage.rules`:
- `request.resource.data.role == resource.data.role` unless `super_admin` (no self write-escalation).
- Storage confined to `users/{uid}/`.
- Reading rules require `request.auth != null`.

---

## 9. Design System & Token Contract

`(Confirmed)` `src/index.css` (single source of truth; `src/theme/*` removed — do not restore):

- **Tailwind v4 architecture:** `@import "tailwindcss"` + `@theme { … }` + `@custom-variant dark` + `:root`/`.dark` CSS vars.
- **Fonts:** `Inter` (sans), `Space Grotesk` (display), `JetBrains Mono` (mono).
- **Primary scale:** `primary-500: #0e98d9` (ocean blue); full 50–950 ramp.
- **Surfaces:** `surface-*` referencing runtime CSS vars for automatic dark-mode flip (no raw white/black/slate/zinc).
- **Status:** `state-success|warning|error|info`; **Focus:** `focus-ring`. Only standard 50–950 shades exist.
- **Accents:** `fynbos-green #15803d`, `fynbos-gold #ca8a04` (aligned with a slightly blue-tinted `indigo-*` alias ramp).
- **Type scale:** `display-xl/lg/md` + `h1/h2/…` text tokens with explicit line-height/letter-spacing.
- No `blue-*`/raw hex usage in components; `primary-*` and `surface-*` only.

---

## 10. Component Inventory (`src/components/`)

36 directory groups under `src/components/` `(Confirmed)`; notable:
- `ui/`: Button, Badge, Input, Label, Table, Tabs, Drawer, Dialog, AlertDialog, DropdownMenu, Switch, Toggle, Skeleton, Spinner, EmptyState, ConfirmDialog, Toast + `useToast`, ErrorState, StyledTooltip, TiltCard, AnimatedSection, ScrollScene, WebGLBackground, MapFlythrough, ProvenanceCard, ConfidenceBadge, DepthCard, ConnectionDashboard, DataStatusBanner, OnboardingFlow, GuidedTour, Progress, DivideList, … (truncated glob confirms 36+ files)
- `map/`: MapLibre layer modules, `MapPage.tsx`-adjacent renderers (dynamic layers via `geojson-vt`) `(Confirmed)` planning/hardening commit `7652314` "defer maplibre config to map modules").
- `drawer/`: ERF detail drawer set (uncommitted working-tree files are the doc source for AIX-004).
- `export/`: `ExportChoiceDialog.tsx` (a11y `role="dialog"` evidence at line 470).
- `search/`: `OmniSearchPalette.tsx`.
- `common/`, `auth/`, `gauge/`, `flyouts/`, `breadcrumbs/`, `GoalChip/`, `parcelPopover/`, `__tests__/` (`TenantAuthGuard.security.test.ts` unit test).

---

## 11. State Management

`(Confirmed)` `src/store/` — 4 Zustand stores (names redacted to avoid stale inference). The system favours:
- Zustand stores for cross-cutting UI (map, compare tray, preference persistence).
- React context (`AuthContext`) for auth/tenant session.
- Local component state + hooks for page-scoped logic.
- `userPreferences/{uid}` Firestore collection persists `viewState`, `mapTheme`, `baseMap`, `defaultViews`, `opacities` (debounced 2000ms+ pushes).

---

## 12. Testing & Verification Landscape

`(Confirmed)`:
| Kind | Where | Status |
| :--- | :--- | :--- |
| Unit | `src/components/__tests__/TenantAuthGuard.security.test.ts` | exists (1 file) |
| Unit (regression) | `src/services/planning/capewise-quality.regression.test.ts` | exists (1 file) |
| E2E | `e2e-verification/` spec files + `playwright.config.ts` | exists |
| API/agent smoke | `scripts/poc6-demo.ts` | gate runs it (`npx tsx scripts/poc6-demo.ts`) |
| **Config** | **No `vitest.config` / no `test` script in `package.json`** | **Gap** — unit tests have no wired runner; treated as aspirational. Do not claim a coverage number. |

Static gates (AGENTS.md §12/§14): `npx eslint --quiet "src/"` + `npx tsc --noEmit` (+ gitleaks in CI).

---

## 13. Accessibility & Error-State Contract

`(Confirmed)` grep evidence:
- `role="status"`/`aria-live="polite"`/`role="alert"` appear across 63 matches — global pattern for live region feedback.
- Map page: `MapPage.tsx:6796` Suspense fallback — loading feedback during map bundle load.
- Export dialog: `ExportChoiceDialog.tsx:470` `role="dialog"`.
- PublicLayout: 5.85:1 contrast + 44px targets + focus-visible ring (WCAG 2.2 AA).
- Error fallback: `ErrorBoundary` (renders graceful UI, not the React crash screen).
- **No raw `native alert();`** — standardized via toast/styled FeedbackCard per AGENTS.md §6.

---

## 14. Accessibility & Responsive Bounds (continuation)

- Mobile: AppLayout collapses sidebar → drawer; map rail touch targets ≥ 44px (commit `7652314` "enlarge GIS rail touch targets to 44px").
- Public pages: full responsiveness with sticky header collapse.
- Motion respects `prefers-reduced-motion` (`MotionConfig reducedMotion="user"`).
- Dark mode is token-driven (`surface-*` flips), no hardcoded colors.

---

## 15. Analytics & Consent (GA4, POPIA)

`(Confirmed)` `src/services/analytics/`:
- `ga4AnalyticsHelper.ts` exports `initAnalytics`, `setAnalyticsConsent`, `getAnalyticsConsent`, `isAnalyticsEnabled`.
- `ga4EventCatalog.ts`, `parcelHashSalt.ts` (PII-safe parcel hashing), `src/types/analytics.ts`.
- `initAnalytics()` runs in `main.tsx` after the API interceptor.
- **Consent invariant:** consent defaults to `denied`; only explicit user grant flips to `granted`; gtag defaults deny `ad_storage`/`ad_user_data`/`ad_personalization`/`analytics_storage`; `allow_google_signals:false`; `allow_ad_personalization_signals:false`.
- **UI surface:** "Privacy & Analytics" tab in `TenantSettingsPage.tsx`.
- Environment-gated: silent no-op without `VITE_GA4_MEASUREMENT_ID`. No raw `gtag()` calls outside the helper.

---

## 16. AuthN / AuthZ Flow

`(Confirmed)`:
1. Firebase Auth session in `AuthContext` (`src/contexts/AuthContext.tsx`).
2. Route guards: `RequireAuth` (redirect to `/sign-in`) + `TenantAuthGuard` (validates tenant membership) — `src/components/TenantAuthGuard.tsx`, `src/components/RequireAuth.tsx`.
3. Role resolution from custom claims (`super_admin | tenant_admin | standard_user`).
4. API interceptor attaches ID token to `/api/*`; dev login via `/api/auth/dev-login`.
5. Invariant: `request.resource.data.role == resource.data.role` unless `super_admin` (firestore.rules) — no self write-escalation.

---

## 17. Data Flows — Primary Journey (ERF Search → Parcel → Valuation)

`(Confirmed)` `src/hooks/useErfSearch.ts` + `src/services/SpatialComputationService.ts` + `src/types/spatial.ts`:

```mermaid
sequenceDiagram
    participant U as User
    participant S as useErfSearch
    participant A as ArcGIS (Land Parcels)
    participant R as cct_valuations
    participant C as SpatialComputationService
    participant D as Drawer/UI
    U->>S: query ERF / address
    S->>A: queryForFeatures by lngLat coordinates or parcel key
    A-->>S: GeoJSON parcels (<=200 records, WGS84 lngLat)
    S->>R: resolve registry record
    R-->>S: valuation metadata
    S->>C: compute valuation monotonicity + rates
    C-->>S: taxableValuation -> monthlyPropertyRatesZar
    S-->>D: parcel, zoning, rates summary
```

The service applies: zoning selects `commercialRateFactor` (`GB1`, `MU`, `SR2-Commercial`, …) else residential; R300,000 residential exclusion; rebates; then `(taxableValuation * rateFactor) / 12`; adds fixed service overheads (water/electricity/refuse). Temporal bands: FY2024 `0.0061/0.0122`, FY2025 `0.0063/0.0126`, FY2026 `0.0065/0.0130` (res/commercial). **P0 TRUST:** never hardcode rates in UI/export/wrappers — single source is `coctFY2025()`.

> **Band/rate figures come from AGENTS.md §5, which is the authoritative inline contract for this spec.**

---

## 18. Spatial Computation Engine

`(Confirmed)` `src/services/SpatialComputationService.ts` + `SpatialAnalysisBus`:
- Buffers, intersections, ring/crossing topology validation before updates.
- Interchange & DB boundary: **WGS84 `[longitude, latitude]`**; reject `[0,0]` (Null-Island guardrail); lng `[-180,180]`, lat `[-90,90]`.
- Viewport render boundary: EPSG:3857 — MapLibre reprojects GeoJSON; raster tiles under vector overlays; avoid `beforeId` positioning during tile resets (flicker).
- Agent tiering: T0 computed, T1 CoCT open data, T2 ana-intelligence (label or `[general knowledge]`).

---

## 19. Agent Core & POC-6 Contract

`(Confirmed)` `src/agent-core/**` (pure TS, shared by `server.ts` and `scripts/poc6-demo.ts`):
- `createEngine({ fetch, now, newId, parcelLookup? })`, per-request `ctx = { userId, tenantId, sessionId, traceId, budgetRemainingCent }`.
- `MAX_STEPS = 8`; `$step` refs resolve in-loop, missing ref fails fast.
- `osm_query` (Overpass data= POST, ≤500 elements, ≤180s), `osm_geocoder` (Nominatim fwd/rev, limit ≤5, rejects `[0,0]`/range, empty throws).
- Result shape: `{ steps, evidence, costs, badges, converged, answer }`. Tiers label answers.

---

## 20. UI Journey Map

1. **Anonymous** → LandingPage → Sign in / Sign up.
2. **Tenant member** → `/app/dashboard`. Global Omni-Search (`Cmd/Ctrl+K`).
3. **ERF lookup** → map center on parcel → parcel detail drawer (valuation, zoning, comparable sales) → run spatial analysis.
4. **Planning** → draw buffer / annotation / drawing → save to project → compare in `ComparePage`/tray.
5. **Super admin** → `/app/admin-dashboard`, tenants, users, roles, impersonation logs.
6. **Analytics** → HIP metrics, plan drawings, per-feature provenance (`ProvenanceCard`, `ConfidenceBadge`).
7. **Settings** → privacy & analytics consent, theme, saved maps, library.

---

## 21. Feature Registry Summary

`(Confirmed)` `docs/product/feature-registry.md` + `docs/product/features/CW-*.md`:
- 12 feature domains; canonical `CW-*` capability index.
- Statuses observed: **AIX-001, AIX-002 = COMPLETE/PRODUCTION**; **AIX-003, AIX-004 = PARTIAL**. Last verified 2026-09-21/22.
- Untracked `CW-*.md` files in working tree are the doc source for the drawer/risk features (AIX-004).

---

## 22. Risk & Accuracy Controls

- PII: GA4 parcel hashing (`parcelHashSalt.ts`); uploads `users/{uid}/`-confined.
- 0,0/out-of-range coordinate rejection at every boundary (agent + spatial service + Nominatim wrapper).
- Valuation band changes are temporal (FY2024→FY2026) — must be read from `coctFY2025()` source of truth, never UI-cached.
- Tiers label provenance; `[general knowledge]` answers are flagged.
- Azure SAS issued per-request, ID-token gated, path-confined.

---

## 23. Performance Budget & Optimizations

Evidence-based (no invented numbers):
- Lazy route pages + Suspense (`App.tsx`).
- MapLibre layer config deferred to map modules; static cadastre via PMTiles on Azure Blob; dynamic layers via `geojson-vt`.
- Viewport write debounce ≥ 2000ms.
- Compression middleware on Express; immutable `/assets/*` hashing for cacheability on Firebase Hosting.
- **No Core Web Vitals measurements are captured in-repo** — do not claim LCP/INP/CLS numbers.

---

## 24. Accessibility Regression Notes

- Monitor contrast against eroding false on surface tokens (5.85:1 in Public shell).
- Automated axe in Playwright E2E exists but frequency unknown `(Inferred)`.

---

## 25. Reference & Contribution Model

- New shared types go in `src/types/spatial.ts` (canonical); never duplicate inside component declarations.
- New outputs get FILE documentation headers (AGENTS.md §10 skeleton) — PURPOSE/RESPONSIBILITIES/ARCHITECTURE ROLE/KEY ELEMENTS/DEPENDENCIES/DATA FLOW/CHANGE NOTES/AI AGENT NOTES.
- Zero unused imports — `npx eslint --quiet "src/"` is a compilation gate.
- Branch hygiene: feat/*, fix/*, chore/*; no direct trunk writes; rebase-merge via `git pull --rebase origin main`; gitleaks + eslint + tsc before merge.

---

## 26. Deployment Pipeline

1. `npm run build` (vite build → `dist/`).
2. `firebase deploy --only hosting` → `dist/` to `capewise-fd-dev.web.app` (SPA fallback, immutable hashed assets).
3. `server.ts` deploys separately to **Azure App Service** (`capewise-fd-dev-api.azurewebsites.net`) — **not** via Firebase function deploy.
4. Prod builds set `VITE_STORAGE_PROVIDER=azure` + `VITE_API_BASE_URL` in `.env` (gitignored). `AZURE_STORAGE_CONNECTION_STRING` is server-env-only — never commit.
5. No App Hosting / Cloud Run planned (no Blaze upgrade).

---

## 27. Known Gaps & Discrepancies

1. **Router types:** `react-router ^8` + `react-router-dom ^7` both declared; `App.tsx` imports `react-router` — pick one to avoid dual-version drift.
2. **Unit-test wiring:** no vitest config, no `test` script — 2 test files run nowhere in CI.
3. **`docs/ai/gemini-integration.md` is non-authoritative** (wrong stack) — do not cite.
4. **Cloud SQL connection strings in docs are UNVERIFIED** — treat as placeholders.
5. **HANDOVER.md diverges** (Antigravity legacy infra, us-west2 DB) vs actual `capewise-fd-dev` (Firebase emulator-local + Azure) — document, don't merge.
6. **Repo-root Express experiment files** (`test-router.js`, `test-express.*`) — legacy scratch, safe to ignore/delete.

---

## 28. Mermaid Galleries

### 28.1 Navigation graph

```mermaid
flowchart TD
    Pub["PublicLayout"] --> L["Landing /"]
    Pub --> SI["Sign-in /sign-in"]
    Pub --> SU["Sign-up /sign-up"]
    Pub --> RT[RegisterTenant]
    Pub --> SRC["Sources & SourceDetail"]
    App[AppLayout] --> IR[IndexRedirect]
    App --> MAP["/app/map"]
    App --> TG((TenantAuthGuard))
    TG --> DASH["/app/dashboard"]
    TG --> PLAN["/app/planning"]
    TG --> P["projects/:projectId"]
    TG --> PCL["/app/parcel/:parcelId"]
    TG --> CMP["/app/compare"]
    TG --> ST["/app/settings"]
    TG --> ADMIN["admin-* super-admin"]
    APP3D["/app/map3d Google"] --> GAPI[("Google Maps API")]
    %% Fallback route: * -> / redirect

```

### 28.2 Component / state-flow graph

```mermaid
flowchart LR
    Auth[AuthContext] --> AppShell[AppLayout]
    AppShell --> Side[Sidebar]
    AppShell --> OMN[OmniSearchPalette]
    OMN --> API[(Express /api/search)]
    AppShell --> Tray[CompareTray]
    MapC[MapPage] --> Tile[PMTiles cadastre]
    MapC --> Draw[Drawing / Buffer]
    Planning[PlanningPage] --> SVC[SpatialComputationService]
    SVC --> Rates[coctFY2025 rates]
    Draw --> Store[(Zustand)]
    Store --> UI[Drawer/Compare render]
```

### 28.3 ERF-search → valuation sequence

_(See §17 sequenceDiagram — canonical.)_

---

## 29. Page → Component Matrix (representative)

| Page | Primary components |
| :--- | :--- |
| `/app/map` | `MapPage`, map layers, parcel popover, erase drawer, Omni-search |
| `/app/planning` | `PlanningPage`, drawings, buffers, export |
| `/app/projects/:projectId` | `ProjectDetailPage`, tasks, drawings |
| `/app/dashboard` | `DashboardPage`, gauges, `ConnectionDashboard` |
| `/app/analytics` | `AnalyticsPage`, metrics cards, `ProvenanceCard`, `ConfidenceBadge` |
| `/app/verification` | `FeatureVerificationPage` |
| `/app/data-status` | `DataStatusDashboard`, `DataStatusBanner` |
| `/app/settings` | `TenantSettingsPage` incl Privacy & Analytics tab |
| `/app/compare` | `ComparePage`, `CompareTray` |
| `/app/library` | `LibraryPage` |

---

## 30. Feature Dependency Matrix

| Capability | Depends on |
| :--- | :--- |
| AIX-001 (map/cadastre) | ArcGIS parcels, PMTiles, MapLibre |
| AIX-002 (valuation) | `cct_valuations` registry, `coctFY2025()`, zoning service |
| AIX-003 (drawings/buffers) | SpatialComputationService, Store, Firestore perms |
| AIX-004 (decision drawer/risk) | drawer components, riskService, provenance rail |
| GA4 analytics | consent helper, event catalog, TenantSettings |
| Agent answers | agent-core engine, ArcGIS/OSM tools, budgets |

---

## 31. Journeys (numbered)

1. Anonymous → sign-in → dashboard.
2. Omni-search ERF → map center → parcel drawer.
3. Parcel drawer → run spatial buffer → save drawing → compare.
4. Analyst → planning → export choice dialog → azure SAS upload/report.
5. Admin → impersonation → audit logs.
6. Settings → analytics consent toggle (POPIA).
7. Super-admin → tenants → role matrix → permissions.

---

## 32. Accuracy Risks & Mitigations

| Risk | Mitigation |
| :--- | :--- |
| Valuation drift (FY band change) | Read all figures from `coctFY2025()`; no hardcoded UI/export rates (P0 TRUST) |
| Coordinate-system swap | WGS84 in/out; 3857 only at render; reject `[0,0]`/range at every boundary |
| Confidential/resource sprawl | `users/{uid}/` storage confinement; `role==role` rules |
| Data-staleness in docs | `git log` currency: mark `Last Verified` date top-line |
| Agent hallucination | Tiers label + `[general knowledge]`; OSM tool rules + host allowlist |

---

## 33. Environment & Credential Hygiene

- `.env` (root) is gitignored; prod sets `VITE_STORAGE_PROVIDER=azure`, `VITE_API_BASE_URL`, `VITE_GOOGLE_MAPS_API_KEY`, `VITE_GA4_MEASUREMENT_ID`.
- `AZURE_STORAGE_CONNECTION_STRING` only in server env (Azure App Service settings). Never in chat, logs, or code.
- No Firebase backend secrets in frontend; Firebase Storage unprovisioned → Azure is the only working path.

---

## 34. Onboarding Checklist for a New Engineer/Agent

1. `npm install`, run Firebase emulators (local `capewise-fd-dev`, db `(default)`).
2. `npm run dev` → SPA on Vite; `tsx server.ts` → API on localhost (CORS allows local).
3. Read `AGENTS.md` (173 lines) — contracts, token system, file-header rule, gates.
4. Read `HANDOVER.md` — note it's Antigravity-flavoured/legacy divergent infra.
5. Explore `src/pages/app/` — 35 pages; `MapPage.tsx` is large (SPLIT-WORTHY — suspension boundary at 6796 already).
6. Run gates: `npx eslint --quiet "src/"`, `npx tsc --noEmit`, agent smoke `npx tsx scripts/poc6-demo.ts`.
7. Verify with Playwright E2E in `e2e-verification/` for any route you change.

---

## 35. QA Pass & Validation Checklist

- [ ] Mermaid blocks parse (no unquoted `→`, `lng/lat` breaks, `&` unescaped).
- [ ] No secrets: no `.env` values, AZURE connection strings, SAS keys, GA4 IDs, Google Maps API keys in this file.
- [ ] All citations are repo-relative `src/…` or `docs/…` references.
- [ ] Confirmed/Inferred markers truthful (inference only where noted).
- [ ] No invented coverage/core-vitals/benchmark numbers.
- [ ] React Router dual-version discrepancy flagged (§27) not "resolved".
- [ ] No `main`-branch writes — content authored from feature branch working tree.

---

## 36. Versioned Support & Deprecations

- Tailwind v3→v4: token system is v4-native (`@theme`). Do not reintroduce `tailwind.config.*` theme files.
- `src/theme/*.ts` obsolete since 2026-08-04 — removed; do not restore.
- `react-router-dom` legacy imports migrated to `react-router` (App/AppLayout) `(Confirmed)`.
- Google Maps provider isolated to `map3d`-family pages — public pages must remain Google-free.
- Legacy `/admin-*` redirect shims retained for bookmarked URLs; can remove after grace period `(Inferred)`.

---

*Documentation intent: this spec reflects observed repository state at HEAD + working tree. Accuracy rule: when in doubt, re-inspect source before acting.*