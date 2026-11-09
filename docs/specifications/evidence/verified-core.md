<!--
FILE: docs/specifications/evidence/verified-core.md
PURPOSE: Working contract/registry captured during the 2026-10-07 specification audit.
LAST-VERIFIED: 2026-10-07 (imported verbatim from the /tmp/capewise-spec forensic scratch tree on 2026-10-07; secret values redacted at import, nothing else altered.) Security-header statement at lines 155-156 updated 2026-11-09 for commit 9f842d19 (CSP headers added to server.ts and firebase.json).
CHANGE NOTES: No secret patterns found; unchanged. 2026-11-09: security-header lines corrected — server.ts startServer() now sets X-Content-Type-Options, X-Frame-Options, CSP, Referrer-Policy, and Permissions-Policy; firebase.json mirrors CSP/X-Content-Type-Options/X-Frame-Options on /**; guarded by scripts/qa/verify-csp-contract.test.mjs in test:quality.
-->

# Verified Core Facts (first-hand, main agent) — 2026-10-07

These are facts I personally verified with Read/Bash. Forensic agents will add depth;
on conflict, these stand unless an agent cites a better file:line.

## Repo shape
- 1956 tracked files; 678 TS/TSX; 725 markdown. `src/` totals ~186,712 lines.
- Largest: `server.ts` 8060, `src/pages/app/MapPage.tsx` 7183,
  `src/components/workspace/PropertyWorkspacePanel.tsx` 2617,
  `src/components/map/RightDetailDrawer.tsx` 2326, `src/pages/app/AnalyticsPage.tsx` 1960,
  `src/pages/auth/OnboardPage.tsx` 1557, `src/registry/mapLayerRegistry.ts` 1471,
  `src/components/search/OmniSearchPalette.tsx` 1388.
- `src/` subdirs with counts (files/lines): components 273/71567, pages 49/28704,
  services 72/22838, data 4/26916, agent-core 24/4088, hooks 59/8512, types 31/5672,
  lib 15/3037, utils 19/3747, sources 9/1303, db 5/1197, contexts 10/2446, registry 2/1543,
  mcp 1/583, backend 6/821, store 5/723, layouts 2/536, server 2/451, source_connectors 1/904,
  config 1/39, contracts 2/137, functions 2/265, fixtures 1/338, jobs 1/354, workers 2/298.

## package.json scripts (exact, FACT)
dev=`tsx server.ts` · build=`vite build && esbuild server.ts --bundle --platform=node
--format=cjs --external:vite --sourcemap --define:import.meta.env=process.env
--outfile=dist/server.cjs` · start=`NODE_ENV=production node dist/server.cjs` · preview ·
seed=`tsx scripts/seed.ts` · clean · lint=`eslint src/ && tsc --noEmit` ·
test:quality=`tsx src/services/planning/capewise-quality.regression.test.ts` ·
security:scan=`gitleaks detect --verbose --redact` · security:protect ·
prepare=`git config core.hooksPath .githooks` · deploy:hosting/deploy:azure/deploy:all
(./scripts/*.sh) · smoke=`tsx scripts/smoke-test-deployment.ts`.
`name` is still the template value `react-example`, `version` 0.0.0, no `engines` field.

## Stack versions (FACT from package.json, 100 deps + 20 devDeps)
react ^19.3.0 · react-dom ^19.3.0 · react-router ^8.4.0 · vite ^8.3.5 ·
@vitejs/plugin-react ^6.1.1 · tailwindcss ^4.1.14 · @tailwindcss/vite ^4.3.3 ·
express ^5.2.1 · firebase ^12.19.0 · firebase-admin ^14.5.0 · drizzle-orm ^0.45.3 ·
drizzle-kit ^0.31.11 · pg ^8.23.0 · @google/genai ^2.24.0 · @google/generative-ai ^0.24.1 ·
algoliasearch ^5.59.0 · @azure/storage-blob ^12.34.0 · @mapbox/mapbox-gl-draw ^1.5.2 ·
maplibre-gl ^6.11.2 · @vis.gl/react-google-maps ^1.10.1 · @turf/turf ^7.4.0 ·
@modelcontextprotocol/sdk ^1.31.0 · zod ^4.6.5 · lucide-react ^1.49.0 · motion ^13.4.6 ·
recharts ^3.10.1 · d3 ^7.9.0 · @tanstack/react-virtual ^3.14.13 · express-rate-limit ^8.7.0 ·
tsx ^4.23.15 · typescript ~5.8.2 · eslint ^10.11.0 · compression · cors · dotenv ·
supercluster ^9.0.0 · geojson-vt ^5.0.3 · pmtiles ^4.5.0 · class-variance-authority ^0.7.1 ·
date-fns ^4.4.0 · @dnd-kit/core ^6.3.1 · lighthouse ^13.5.0 · zustand ^5.0.15.
devDeps also: @axe-core/playwright ^4.13.0, @playwright/test ^1.63.0, chrome-launcher ^1.2.2,
@firebase/eslint-plugin-security-rules, eslint-plugin-react-hooks ^7.1.1,
eslint-plugin-unused-imports, typescript-eslint ^8.71.0, autoprefixer.

## ABSENT dependencies (FACT — absence is itself a finding)
helmet (no Express security-headers middleware) · vitest / jest / @testing-library/react
(**no unit or component test runner exists at all**) · react-hook-form (validation is
hand-rolled + zod) · axios (fetch only) · @tanstack/react-query / swr / jotai / redux
(client state = zustand + React context) · node-cron / bullmq / ioredis / redis / lru-cache
(**no queue, no scheduler, no server cache**) · exceljs / pdfkit / papaparse / sharp
(so "export" is likely CSV/print/manual, and image processing is not server-side).

## Runtime root (src/main.tsx, read in full)
- `installApiFetchInterceptor()` from `src/utils/apiConfig` runs before render (rewrites
  `/api/*` to the Azure host in production).
- `initAnalytics()` from `src/services/analytics/ga4AnalyticsHelper` runs next; GA4 is a
  no-op unless `VITE_GA4_MEASUREMENT_ID` exists and defaults to consent-denied.
- Global `unhandledrejection` + `error` listeners swallow any message containing
  "websocket" (dev HMR noise) — a real "silenced error" surface to document as risk.
- One top-level class `ErrorBoundary` renders a red full-viewport fallback with a Reload /
  Try Again button and `<details>` stack; it special-cases
  "Failed to fetch dynamically imported module" as "Network Error". Inline hex colors
  (#fee2e2, #991b1b, #dc2626) violate the token contract (§7).
- Registers `/sw.js` service worker on window load.
- `EnvWarningBanner` blocks the app when `VITE_GOOGLE_MAPS_PLATFORM_KEY` is missing, with a
  "Bypass Warning" escape.
- Rendered inside `StrictMode`.

## Route tree (src/App.tsx:204-300, read in full — canonical list)
Public under `PublicLayout`: `/` Landing · `/sign-in` · `/signin`→redirect · `/sign-up` ·
`/signup`→redirect · `/register-tenant` · `/sources` · `/sources/:sourceId`.
Standalone guarded: `/auth/onboard` (RequireAuth, outside AppLayout).
`/app` under `AppLayout`: index → `IndexRedirect` (super_admin + browseMode=admin →
`admin-dashboard`; tenant_admin + admin → `tenant-dashboard`; else `map`), `map` (public-first,
NOT inside TenantAuthGuard), then inside `TenantAuthGuard` + per-route `RequireAuth`:
dashboard, planning, admin-dashboard, admin-tenants, admin-users, admin-roles,
admin-impersonation-logs, tenant-dashboard, map3d, projects, projects/:projectId, tasks,
team, team/invite, team/:uid/edit, roles, roles/new, roles/:roleId/edit, permissions,
settings, drawings, annotations, bookmarks, watchlists, saved-maps, parcel/:parcelId, deals,
areas, areas/:areaId, analytics, compare, verification, profile, data-status,
feature-verification→redirect to verification, library, heritage, rezoning-wizard,
planning/wizard, workspaces, admin-workspaces.
Root aliases → /app/*: admin-dashboard, admin-tenants, admin-users, admin-roles,
admin-impersonation-logs. Catch-all `*` → `/` (NOTE: unknown /app/* URLs silently land on
the public landing — no 404 screen).
Provider tree order (outermost→innermost): MotionConfig(reducedMotion="user") → AuthProvider
→ ProfileProvider → WorkspaceProvider → ConnectionHealthProvider → CompareProvider →
EnvironmentalProvider → ImpersonationProvider → ThemeProvider(defaultTheme light,
storageKey "vite-ui-theme") → OverlayRegistryProvider → Toaster → BrowserRouter → Suspense.
Diagnostics (maps + firestore) only initialize when pathname starts with `/app`.

## Roles / tenancy (from App.tsx + AGENTS.md, pending agent 1 verification)
`super_admin`, `tenant_admin`, `standard_user`; profile carries `browseMode` ('admin' vs
analyst) and impersonation exists (`ImpersonationProvider`, `admin-impersonation-logs`).

## Deliverable plumbing (FACT)
- `.gitignore:77` blanket `*.md` but `.gitignore:82` `!docs/**/*.md` →
  `git check-ignore -v docs/specification/01-PRODUCT-REQUIREMENTS.md` resolves to the
  negation, so the new spine IS trackable with no .gitignore edit.
- Secrets policy: `.env*` ignored except `.env.example`; `seeded_credentials.json` and
  `credentials_export.md` are gitignored (not committed) but contain 3 records with
  `email/password/uid/role/tenantId` — local dev seed logins; never quote values.
- No mermaid CLI offline → structural validation via /tmp/capewise-spec/validate-spec.mjs.
- Concurrent foreign edits exist in this worktree (e2e-verification/*, playwright.appmap.*,
  qa_artifacts/*). My deliverables must stay confined to docs/specification/.

## Environment variable NAMES (from .env.example, names only — 44 total)
Server: ADMIN_EMAILS, ALGOLIA_ADMIN_KEY, ALGOLIA_APP_ID, ALGOLIA_INDEX_NAME, APP_URL,
AZURE_STORAGE_ACCOUNT, AZURE_STORAGE_CONNECTION_STRING, AZURE_STORAGE_CONTAINER,
BIGQUERY_PROJECT_ID, FIREBASE_SERVICE_ACCOUNT_KEY, GEMINI_API_KEY,
GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_EARTH_ENGINE_API, MY_APP_URL, MY_GEMINI_API_KEY,
SQL_ADMIN_PASSWORD, SQL_ADMIN_USER, SQL_DB_NAME, SQL_HOST, SQL_PASSWORD, SQL_USER.
Client (VITE_): ADMIN_EMAILS, ALGOLIA_APP_ID, ALGOLIA_INDEX_NAME, ALGOLIA_SEARCH_KEY,
AZURE_STORAGE_CONTAINER, AZURE_STORAGE_ENDPOINT, EARTH_ENGINE_CLIENT_EMAIL,
EARTH_ENGINE_PRIVATE_KEY, EE_API_KEY, FIREBASE_AI_DEFAULT_MODEL,
FIREBASE_AI_INITIALIZATION_MODE, FIREBASE_AI_PROVIDER, FIREBASE_API_KEY, FIREBASE_APP_ID,
FIREBASE_AUTH_DOMAIN, FIREBASE_DATABASE_ID, FIREBASE_MESSAGING_SENDER_ID,
FIREBASE_PROJECT_ID, FIREBASE_STORAGE_BUCKET, GOOGLE_MAPS_PLATFORM_KEY,
OPENCAGE_API_KEY; GA4_MEASUREMENT_ID (per main.tsx), STORAGE_PROVIDER.
Note `MY_APP_URL` / `MY_GEMINI_API_KEY` are AI-Studio-era leftovers;
`VITE_EARTH_ENGINE_PRIVATE_KEY` is a private key in a VITE_ var = secret-in-client risk
(AGENTS.md §G says zero VITE_ private keys — flag as a real finding once confirmed).

## AuthN/AuthZ enforcement (FACT, verified by grep 2026-10-07)
- firestore.rules = 463 lines; storage.rules = 26 lines. Helpers `isSuperAdmin()` (:82),
  `isTenantAdmin(tenantId)` (:107). `match /users/{uid}` (:202) with subcollection
  `users/{userId}/mapPresets/{presetId}` (:276).
- server.ts registers **99 inline endpoints** (44 GET / 56 POST / 2 DELETE, all `app.<verb>(`
  form, indented inside a setup function).
- Only **23** endpoint registrations include `requireAuth()` on the same line.
- Other guards present: `createRequireAuth`/`createRequireRole`/`enforceSearchAccess`
  (src/server/authGuard.ts:89/:113/:148, exports `extractBearerToken` at :82),
  `adminRequireRole` (used on /api/admin/create-user, /invite, /force-password-reset),
  57 rate-limiter references (`*Limiter`, incl. devLoginLimiter, geminiLimiter, mapsLimiter,
  planningLimiter, azureStorageLimiter), `verifyIdToken` appears 13x.
- **MUTATING ENDPOINTS WITH NO INLINE requireAuth** (must be reconciled against any global
  app.use guard before being stated as unprotected): `/api/agent/run`, `/api/agent/stream`,
  `/api/analytics/bigquery`, `/api/analytics/area-summary`, `/api/db/property-notes/:noteId`
  (DELETE), `/api/db/property-notes/:propertyId` is guarded, `/api/planning/simulate-infrastructure`,
  `/api/property/context/enrich`, `/api/context/property-dossier`,
  `/api/context/earth-observation`, `/api/spatial-analyze`, `/api/gisAgent`,
  `/api/mcp/messages`, `/api/mcp/message`, `/api/gemini`, `/api/places/nearbySearch`,
  `/api/maps/*` (session/solar/placesNearby/autocomplete/addressvalidation/routes),
  `/api/admin/bootstrap`, `/api/auth/seed-if-empty`, `/api/auth/dev-login`, `/api/dev-login`.
- `dev-login` exists at TWO paths with a limiter — a dev-only backdoor shape shipping in the
  same server module; whether it is gated by NODE_ENV is TBD (agent 2 to confirm).
- No `helmet` dependency, but `server.ts` `startServer()` now sets `X-Content-Type-Options`,
  `X-Frame-Options`, `Content-Security-Policy` (incl. `frame-ancestors 'none'`), `Referrer-Policy`,
  and `Permissions-Policy` via response-header middleware (`server.ts:464-485`). `firebase.json`
  mirrors `X-Content-Type-Options`, `X-Frame-Options`, and `CSP` on `/**` hosting headers
  (`firebase.json:60-71`). CSP parity is guarded by `scripts/qa/verify-csp-contract.test.mjs`
  (wired into `test:quality`). Commit `9f842d19` on `feat/map-redesign-live-qa`.

## HEADLINE FINDING — API authorization coverage (FACT, computed 2026-10-07 over server.ts)
Method: parsed all `app.<verb>('<path>'` registrations; classified by (a) guard on the
registration line, (b) token check within the handler body before the next route.
- **No global auth middleware exists.** The only `app.use()` calls are: compression (:288),
  cors on /api (:625), express.json (:635), urlencoded limit 10mb (:636), and static/vite
  (:8006, :8018, :8025). Therefore an endpoint is protected only if its own registration or
  handler says so.
- 99 endpoints total: **31** carry a guard at registration (`requireAuth()` defined :502,
  `adminRequireRole()` defined :484, plus createRequireRole/enforceSearchAccess),
  **5** verify a token inside the handler body,
  **63** show NO detectable identity check.
- Of the 63, some are plausibly intentional public reads consistent with Decision D-01
  guest map: `/api/health`, `/api/tiles/*`, `/api/map/style-config`, `/api/context/weather`,
  `air-quality`, `fires`, `seismic`, `/api/earth-engine/status|catalog`, streetview metadata.
- Of the 63, these are **mutating or third-party-quota-burning** and are the P0 security
  finding for the suite: `/api/admin/bootstrap` (:2851), `/api/auth/seed-if-empty` (:3234),
  `/api/auth/dev-login` + `/api/dev-login` (:1032-:1033), `/api/agent/run` (:4877),
  `/api/agent/stream` (:4958), `/api/gisAgent` (:4745), `/api/mcp/sse` (:5167),
  `/api/mcp/messages|message` (:5211-:5212), `/api/analytics/bigquery` (:5419),
  `/api/analytics/area-summary` (:5319), `/api/planning/participatory/submissions` POST
  (:6151), `/api/planning/agent/execute` (:6197), `/api/planning/suitability/evaluate`
  (:6229), `/api/planning/dossier/generate` (:6302), `/api/valuation/anomaly-scan` (:6562),
  `/api/valuation/appeal/generate-packet` (:6634), `/api/planning/simulate-infrastructure`
  (:6120), all `/api/maps/*` proxies (session :3909, solar :4030, placesNearby :4158,
  autocomplete :4243, addressvalidation :4289, places :4336, routes :4437) and
  `/api/places/nearbySearch` (:2098).
- Rate limiters exist on several of these (`mapsLimiter`, `planningLimiter`, `devLoginLimiter`)
  and CORS is restricted to /api (:625), so the exposure is "unauthenticated caller", not
  necessarily "unmetered". Whether `dev-login`/`seed-if-empty`/`admin/bootstrap` are gated by
  NODE_ENV is still TBD — pack 02 must confirm before we call them production-open.
