<!--
FILE: docs/archive/historical-audits/chatgpt-export/01-capewise-feature-dev-brief.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# 01 — CapeWise Feature-Dev Brief, Stack, Repo Map + Decisions/ADRs

> ChatGPT Project Source 1/5 — authoritative onboarding for feature development.
> Trust `package.json` + `README.md HEAD 90d283a (2026-09-28)` over stale mentions (Vite ^8.3.5/MapLibre 5 in overview.md, Next.js/Laravel in system-overview.md, FastAPI/Ollama in docs/ai/gemini-integration.md, studio-776* in HANDOVER.md).
> Live: SPA https://capewise-fd-dev.web.app + API https://capewise-fd-dev-api.azurewebsites.net/api/health

## 1. Vision + Success Criteria S1-S7

CapeWise Urban Property Intelligence is a multi-tenant enterprise GIS for City of Cape Town (CoCT), South Africa. Integrates statutory municipal valuation rolls, real-time Turf.js buffers, CoCT ArcGIS zoning registries, comparable-sales (CMA) models, 3D terrain/Street View, PDF reports, rule-based spatial agent with Gemini fallback.

From `docs/product/CAPEWISE_PROJECT_DOCUMENTATION.md`:

- S1 Searchable City: Algolia autocomplete + Firestore resolves "5 Retreat Road, Cafda Village" <2s tenant-isolated
- S2 Valuable Parcel: median ZAR/sqm x area OR roll fallback + ConfidenceCategory
- S3 Stationary Analysis: Turf in-browser EPSG:4326 [lng,lat] Null-Island [0,0] rejected
- S4 Statutorily Correct: (taxableValuation x rateFactor)/12 via coctFY2025()
- S5 Tenancy-Secure: request.resource.data.role == resource.data.role (no self-escalation)
- S6 Cross-Device: userPreferences/{uid} viewState/mapTheme/baseMap/defaultViews/opacities, >=2000ms debounce
- S7 Clean Deploy: npx eslint --quiet "src/" zero unused imports, toasts not alert()

Primary journey (test parcel): Search "5 Retreat Road" or "1029" via SearchBar/OmniSearchPalette -> fly to [18.4720,-34.0580] Erf 1029 -> RightDetailDrawer GV2025 R1,450,000 R513/mo (R300k exempt) + R978 utility SR1 (10m/1.0/50% + §21 2nd dwelling) -> 500m catchment Turf buffer + intersected parcels/transit -> 1-click Ask AI -> GisAgentPanel/UnifiedIntelligenceRail.

IA routes (`docs/product/overview.md` + `src/App.tsx`):
`/` Landing single-canvas TerrainHeroMap (one WebGL via HeroCanvasBridge, no dual mount, ReducedMotionFallback SVG) -> `/sign-in` (Google, NOT under /auth/) `/sign-up` `/register-tenant` (creates tenant_admin) -> `/app/map` core -> `/app/planning` (10 live modules: isochrones/floodlines/C3 hotspots/zoning) `/app/map3d` `/app/projects/:projectId` `/app/parcel/:parcelId` `/app/areas` `/app/compare` `/app/analytics` `/app/deals` `/app/verification` (feature-verification redirects) `/app/library` (5 Studios deep-links) `/app/drawings|annotations|bookmarks|watchlists|saved-maps|tasks` -> tenant `/app/team|roles|permissions|settings|tenant-dashboard` -> super_admin `/app/admin-dashboard|admin-tenants|admin-users|admin-roles|admin-impersonation-logs` (also aliased /*). `/auth/onboard` standalone interceptor outside AppLayout. `/sources|/sources/:sourceId` open-data catalog.

## 2. Stack (verified package.json)

Frontend: React ^19.2.8, Vite ^8.2.2, Tailwind ^4.1.14 (@tailwindcss/vite), MapLibre ^6.9.0 + react-map-gl ^8 + deck.gl 9 + @vis.gl/react-google-maps, Turf ^7.4.0 (modular @turf/* tree-shaken), supercluster, geojson-vt, vt-pbf, Zustand, Radix, motion/react, lucide, TS ~5.8.2, recharts/d3, pdf-lib, vaul/use-debounce.
Backend: Node 22+ Express ^5.2.1 (server.ts 7753L — NEVER upload raw), Firebase Admin ^14.3.0 + client ^12.18.0, Azure Blob ^12.33.0, pg + Drizzle ORM src/db/, BigQuery client, Algolia ^5.57.0, @google/genai ^2.20.0 canonical (debt @google/generative-ai ^0.24.1 remains, no src/ import — removal debt).
Infra: Firebase Hosting dist/ SPA fallback + /assets/* immutable, Azure App Service dist/server.cjs, Blob capewisefddev/app-uploads private, Firestore (default) dev + emulator (hosting 5000/auth 9099/firestore 18080/UI 4000), PostgreSQL via POSTGRES_URL (migration in-progress), CI lint/type/security/gitleaks/CodeQL.

Scripts: dev `tsx server.ts` (:3000 shared frontend+API, Vite middleware, /api proxy to :3000, NOT :5173), build `vite build + esbuild server`, start `NODE_ENV=production node dist/server.cjs`, preview, seed `scripts/seed.ts`, clean, lint `eslint src/ && tsc --noEmit`, test:security (16 guards static), smoke `tsx scripts/poc6-demo.ts` + smoke-test-deployment.ts.

Env contract (names only, from server.ts+README, NOT .env.example values): PORT, VITE_API_BASE_URL (unset localhost, set Azure for deployed SPA), VITE_GOOGLE_MAPS_PLATFORM_KEY, VITE_STORAGE_PROVIDER (firebase default / azure prod-only) + VITE_AZURE_STORAGE_CONTAINER=app-uploads, VITE_ALGOLIA_*, VITE_FIREBASE_* (defaults firebase-applet-config.json capewise-fd-dev), VITE_USE_FIREBASE_EMULATOR, server-only AZURE_STORAGE_CONNECTION_STRING / FIREBASE_SERVICE_ACCOUNT_KEY / GEMINI_API_KEY / GOOGLE_MAPS_PLATFORM_KEY / POSTGRES_URL / ALGOLIA_ADMIN_KEY / ADMIN_BOOTSTRAP_SECRET / CAPEWISE_MCP_API_KEY / ALLOW_DEV_LOGIN+DEV_AUTH_USERS / ALLOW_DEV_SEED+BOOTSTRAP_SEED_USERS. Never VITE_ prefix secrets, never commit .env* (except .example).

## 3. Repo map + docs/ inventory

```
src/pages/app/MapPage.tsx 7109L — workspace (see 02)
src/components/map/ 78 files — drawer/panels/HUDs (see 02-03)
src/agent-core/ index.ts 69L loop.ts 359L planner/ tools/14 types.ts 237L
src/services/SpatialComputationService.ts 955L + spatialAnalysisBus + valuation/forecast/risk/rental/segment/anomaly + geminiService.ts + AuditService
src/types/spatial.ts 347L canonical + domain + storage.ts resolveStorageProviderId()
src/hooks/ ~50 (useErfSearch/useDrawings/useSpatialSelection/useParametricBuffer/useVectorLayer/useMapSessionPersistence etc)
src/contexts/ Auth/Workspace/Theme/Compare/Environmental/ConnectionHealth/Impersonation + useProfile/useLayerPreferences
src/store/ appStore + mapFilterStore + overlayRegistryStore
src/sources/ ALL_SOURCES + source_connectors/cctOpenDataClient.ts getLiveErfRecord + CADASTRE_PARCELS_STORE
src/utils/ maplibreConfig (maplibregl+workerUrl) apiConfig.ts (VITE_API_BASE_URL interceptor in main.tsx) getViewportBBox spatialFilter capeTownMunicipalSearch webgl
server.ts routes (see 05), functions/ gisAgent/validateInviteCode/onPropertyCreated, firebase.json/.firebaserc/firestore.rules/storage.rules
scripts/ seed/verify/emulator/QA, artifacts/screenshots/2026-09-30-audit/
```

docs/ (find docs -type f = 121 on disk, 26 top entries): product/ (CAPEWISE_PROJECT_DOCUMENTATION 254L master, overview.md 288L inventory, implementation-roadmap.md 145L POC6 ledger, product-backlog-matrix.md), architecture/ 9 specs (spatial-intelligence 72L + agent-architecture 59L current — MERGE for pack; system-overview.md STALE Next.js/Laravel BAN), decisions/ ADR-0001..0010 + decision-log.md + research-decisions.md D1-D23, security/ (2026-09-27 authorization hardening plan, Branch fix/security-audit... Phase0 Track B done Phases1-4 pending, ruleset 22940676), ai/ (gemini-integration.md 104L STALE BAN), competitive/ 5 files, gis/data/deployment/operations/qa/research/ui-ux/, gods-eye-view-*.md + .omg/state/ 12 deliverables (pointer-only), performance-track-hardening.md, ui-ux-mvp-modernization.md. .ai-memory 66 dirs 280 files untracked gitignored since 1f6e009 = history only.

## 4. Decisions + hard rules for feature dev

ADR register docs/decisions/: ADR-<4digit>-kebab.md PROPOSED/ACCEPTED/IMPLEMENTED/SUPERSEDED/DEPRECATED/REJECTED. D2 Express loop (zero cross-cloud), D11 STAC-first Element84/PC Sentinel-2 L2A COGs (GEE swappable), D16 SSE stream to UnifiedIntelligenceRail, D17 dual planner regex <5ms + gemini-3-flash-preview DAG, D18 PMTiles Range + geojson-vt, D19 capewise-mcp SSE + stdio bin/capewise-mcp.ts, D5 evidence ladder. tools_list: web_search_exa + web_fetch_exa ENABLED only, rest deprecated/disabled.

Rules: FILE: header every src create/edit (ref src/components/ui/Button.tsx) prepend-only truthful, 35-60L components; trunk NEVER main use feat/* fix/* chore/* + git pull --rebase origin main + lint+tsc+build+gitleaks+CI; interactive grilling ask_question before multi-file refactor/arch/git; zero unused imports; modular types src/types/; toasts not alert(); EPSG [lon,lat] + Null-Island reject; coctFY2025() only; surface-*/primary-* shades 50-950 only; scrubParcelData before LLM; SSE fallback:true = deterministic path.
