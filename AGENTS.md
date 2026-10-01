# CapeWise Urban Property Intelligence — AI Agent Handbook (`AGENTS.md`)

This handbook serves as the structural contract and persistent system memory for AI Agents operating on the CapeWise GIS platform. It governs software design, spatial data boundaries, database structures, and analytical schemas.

---

## 1. System Vision & Purpose

CapeWise is a multi-tenant enterprise Urban Property Intelligence and GIS analysis application focused on the City of Cape Town (CoCT), South Africa. It integrates statutory municipal valuation rolls, real-time spatial buffer computation, zoning registries, and advanced comparable sales models.

---

## 2. Spatial Data Interchange & Projection Mandates

*   **Interchange & DB boundary (EPSG:4326):** All stored, transmitted, or Turf.js-computed coordinates are WGS84 `[longitude, latitude]`. Reject `[0,0]` (Null-Island guardrail) with structured errors; enforce lng `[-180, 180]`, lat `[-90, 90]`.
*   **Viewport render boundary (EPSG:3857):** MapLibre reprojects GeoJSON on the fly. Mount raster tiles under vector overlays; avoid `beforeId` positioning during tile resets (flicker risk).
*   **Topology:** validate parcel geometries for crossings, self-intersecting rings, and orphan vertices before updates.

---

## 3. Security, Role Mapping & Tenancy Boundaries

Profiles live in `/users/`:

| Custom Claim Role | Description | Tenancy Constraints |
| :--- | :--- | :--- |
| **`super_admin`** | Platform administrator | Domain-global access. |
| **`tenant_admin`** | Organization lead | Confined to their `tenantId`. |
| **`standard_user`** | General analyst | Locked to their `tenantId`; drawings/buffers in active projects. |

*   **Database Invariant:** `request.resource.data.role == resource.data.role` unless the writer is `super_admin` — no self write-escalation.

---

## 4. User Preference & Map State Persistence

Persisted at `userPreferences/{uid}`: `viewState` (`latitude, longitude, zoom, pitch?, bearing?`), `mapTheme`, `baseMap`, `defaultViews: string[]`, `opacities: Record<string, number>`. Debounce viewport pushes by `2000ms+`.

---

## 5. Municipal Valuation Tiers & Rate Formulas (CoCT Statutory Calculations)

```typescript
export interface MunicipalValuationBand {
  id: string; name: string; minValZar: number; maxValZar: number; tier: string;
  residentialRateFactor: number; commercialRateFactor: number; rebatePercent: number;
  fixedWaterTariffZar: number; fixedElectricityServiceZar: number; fixedRefuseChargeZar: number;
  description: string;
}
```

*   **Logic (`src/services/SpatialComputationService.ts`):** zoning selects `commercialRateFactor` (`GB1`, `MU`, `SR2-Commercial`, …), else residential; apply rebates + R300,000 residential exclusion; `monthlyPropertyRatesZar = (taxableValuation * rateFactor) / 12`; add fixed service overheads.
*   **Temporal bands:** `COCT_TEMPORAL_VALUATION_BANDS` (`2024`: `0.0061`/`0.0122`, `2025`: `0.0063`/`0.0126`, `2026`: `0.0065`/`0.0130` residential/commercial); `COCT_VALUATION_BANDS` aliases `2025`; `coctFY2025()` is the sole FY2025 entry — never hardcode rates in UI, export, or wrappers (P0 TRUST rule).

---

## 6. Code Craftsmanship & Quality Standards

*   **Zero Unused Imports:** Always run `npx eslint --quiet "src/"` prior to final builds. Unused or stray imports are treated as compilation failures.
*   **Modular Types:** Shared domain interfaces, contracts, and enums reside under `src/types/` (`src/types/spatial.ts` is canonical for spatial/valuation contracts). Do not duplicate definitions inside component declarations.
*   **No Raw Native Alerts:** Standardize warning feedback on the UI using tailwind-styled toast triggers or visual fallback cards (`AlertTriangle`).

## 7. Technical Debt & Quality Standards

*   **Linting Warnings**: The project maintains a significant number of `@typescript-eslint/no-explicit-any` warnings, primarily within spatial service utilities (`SpatialComputationService`, `SpatialAnalysisBus`). These are documented for resolution in upcoming sprints.

---

## 8. Provisioned Cloud Services & Antigravity Handover

*   **Firebase (local default):** `capewise-fd-dev`, DB `(default)`; live `https://capewise-fd-dev.web.app`. Release: `npm run build` + `firebase deploy --only hosting` (`dist/` SPA fallback, immutable `/assets/*`).
*   **Express API (live):** `server.ts` on Azure App Service `https://capewise-fd-dev-api.azurewebsites.net/` (`/api/health` → 200). The SPA routes `/api/*` there via `VITE_API_BASE_URL` + interceptor (`src/main.tsx`); no Firebase backend on live. No App Hosting/Cloud Run move planned (no Blaze upgrade).
*   **Azure Blob (prod uploads):** account `capewisefddev` (East US), private `app-uploads`; browser PUTs direct-to-blob via SAS from `POST /api/storage/azure/sas` (ID-token gated, `users/{uid}/` confined). Prod builds set `VITE_STORAGE_PROVIDER=azure` in `.env` (gitignored); Firebase Storage is unprovisioned, so azure is the only working path. `AZURE_STORAGE_CONNECTION_STRING` is server-env-only — never commit. CORS verified 2026-09-05/06; manage via ARM, never keys in chat/logs.
*   **Legacy AI Studio (emulator/legacy ref only):** project `studio-77615614-4629c`, DB `ai-studio-capetownurbanpro-43c07d7e-fcdf-4ab5-ac4d-7f5aa22d4570`, region `us-west2` (per `HANDOVER.md`). `server.ts` resolves the DB id from `firebase-applet-config.json` (local file wins for dev).
*   **Handover:** root `HANDOVER.md` (components, invariants, tax equations, Gemini proxy, Antigravity procedures).

---

## 9. Design System & Token Contract

*   Source of truth: **`src/index.css`** (Tailwind v4 `@theme` + `:root`/`.dark`). No parallel theme files (`src/theme/*.ts` removed 2026-08-04, do not restore).
*   `primary-500` = `#0e98d9` (use `primary-*`, never raw hex or `indigo-*`). Surfaces: `surface-*` only (auto dark-mode flip; never `white`/`black`/`slate-*`/`zinc-*`). Status: `state-success|warning|error|info` + `focus-ring` vars. Only standard `50–950` shades exist. Accents: `fynbos-green`, `fynbos-gold`.

---

## 10. Mandatory File Documentation Headers (MUST for Every File Edit/Create)

Every source file **MUST carry a detailed `FILE:` documentation header block** as its first code comment — hard rule for ALL agents and humans, on every create and every edit. New files ship the header in their first commit; edits must keep `PURPOSE`/`KEY ELEMENTS`/`DEPENDENCIES`/`DATA FLOW`/`CHANGE NOTES`/`AI AGENT NOTES` truthful; missing/stale headers are repaired as part of the edit, not later.

### Header skeleton (exact)

```
/**
 * ============================================================
 * FILE: <path relative to repo root>
 * PURPOSE:
 *   <2-4 sentence purpose statement. What is this file, why does it exist?>
 *
 * RESPONSIBILITIES:
 *   - <bullet>
 *
 * ARCHITECTURE ROLE:
 *   <Where this sits in the app; who consumes it; what consumes it.>
 *
 * KEY ELEMENTS:
 *   - <named exports / components / functions / types>
 *
 * DEPENDENCIES:
 *   - <real import names from this file's imports, grouped>
 *   - <env vars / external services if relevant>
 *
 * DATA FLOW:
 *   Input:
 *     <what comes in: props, args, collections, API responses>
 *   Output:
 *     <what goes out: render, return values, Firestore writes, HTTP responses>
 *
 * CHANGE NOTES:
 *   - <2-4 behaviors that are non-obvious or easy to break>
 *
 * AI AGENT NOTES:
 *   - <2-4 guardrails: invariants, contracts, pitfalls, conventions to respect>
 * ============================================================
 */
```

### Header rules

*   **Skeleton is mandatory**: section names and the `* ============` border must match exactly; prose may vary. ~35–60 lines for components/services; 25–45 types/config; 20–35 scripts.
*   **Truthful & specific**: actual exports, imports, and flows — no boilerplate. Prepend-only: never reformat code in a doc edit. Pragmas/shebang/`"use strict"` stay first, header after.
*   **Never document**: `functions/lib/*.js`, `node_modules/`, `dist/`. No emojis, trailing whitespace, or tabs. Domain facts accurate where relevant.
*   **Verification**: read the first 12 lines after editing; `git diff -- <file>` must show header-only changes. Reference: `src/components/ui/Button.tsx`.

---

## 11. Documentation Freshness

*   **Last Verified:** `2026-09-06` — package/lock (typescript `~5.8.2`), firebase/vite/ts configs, `src/types/spatial.ts`, `SpatialComputationService.ts`, `index.css`, `App.tsx`, `server.ts`, `functions/`, `src/agent-core/**`, `scripts/poc6-demo.ts`, `ci.yml` (checkout@v7 + gitleaks); live SPA + Azure probes re-verified; `2026-09-20` — GA4 consent flow (`src/services/analytics/**`, §15) and agent-harness docs (AGENTS.md/CLAUDE.md/GEMINI.md/copilot-instructions + §16 MCP/skills reference).
*   **Repository State:** Vite 6 + React 19 + Tailwind v4; local Firebase `capewise-fd-dev` / `(default)`; FY2024–2026 bands with `coctFY2025()`; agent-core POC 6 + OSM tools green; prod storage azure-mode.
*   **Known Gaps:** `docs/ai/gemini-integration.md` is non-authoritative (wrong stack); Cloud SQL strings UNVERIFIED.

---

## 12. Agent Core & POC 6 Contracts

*   Pure TypeScript under `src/agent-core/`, shared by `server.ts` (`POST /api/agent/run`) and `scripts/poc6-demo.ts`. `createEngine({ fetch, now, newId, parcelLookup? })`, constructed per request; `ctx = { userId, tenantId, sessionId, traceId, budgetRemainingCent }`.
*   `MAX_STEPS = 8`; `$step` refs resolve in-loop, missing ref fails fast. Result: `steps[]`, `evidence[]`, `costs`, `badges`, `converged`, `answer`. Tiers: 0 computed, 1 CoCT open data, 2 ana-intelligence; label answers or `[general knowledge]`.
*   **CoCT ArcGIS (verified live 2026-09-06):** `services6.arcgis.com/nyYfO9SxHU2ChQd9` ("Land Parcels" + "Zoning"). Polygon queries need esri `{"rings":[],"spatialReference":{"wkid":4326}}` + `where=1=1`, `outSR`/`inSR` 4326, ≤200 records, `f=geojson`. Property layer has NO valuation fields — real fields: `OBJECTID, SG26_CODE, SL_LAND_PRCL_KEY, ADR_NO(-_SFX), STR_NAME, LU_STR_NAME_TYPE, OFC_SBRB_NAME, ALT_NAME, WARD_NAME, LU_LGL_STS_DSCR, PRTY_NMBR` (= ERF), `ZONING, SUB_CNCL_NMBR, Shape__Area/Length`. Zoning adds `LU_IZNG_CD_KEY, INT_ZONE_VALUE/CODE/DESC, LU_LGL_STS_KEY`. `cct_valuations` resolves registry records only; figures come from the roll via `coctFY2025()`.
*   **OSM tools (Phase 2):** `osm_query` (Overpass `data=` POST, `overpass-api.de` + `kumi.systems` mirror, ≤500 elements, ≤180s, remarks throw); `osm_geocoder` (Nominatim fwd/rev with `User-Agent`+`Referer`, rejects `[0,0]`/out-of-range, limit ≤5, empty throws). Tier-1 `source:'osm'` + ODbL assertion; hosts must match the `/api/proxy` allowlist.
*   Planner refs `{ parcels: { $step: '2' } }` with `field` subselect. Gates: `npx eslint --quiet src/agent-core server.ts scripts/poc6-demo.ts` + `npx tsc --noEmit` + `npx tsx scripts/poc6-demo.ts`. §10 headers on all agent-core files; update `docs/product/implementation-roadmap.md` on contract change.

---

## 13. Geospatial Intelligence Expansion Architecture (2026-09-07)

*   Suite: `docs/architecture/` (9 specs) + `.omg/state/` (12 deliverables).
*   Agent loop runs in Express on Azure (`POST /api/agent/run|stream`, SSE → `UnifiedIntelligenceRail.tsx`); dev `tsx server.ts`, prod `dist/server.cjs` (D2/D16).
*   EO is STAC-first public catalogs (Sentinel-2 L2A COGs), GEE as swappable accelerator (D11). Planner: sub-5ms deterministic + `gemini-3-flash-preview` DAG fallback (D17).
*   Tiles: static cadastre via PMTiles on Azure Blob (`app-uploads/tiles/`); dynamic layers via `geojson-vt` (D18). Outbound MCP `capewise-mcp`: Express SSE (`/api/mcp/sse`) + stdio CLI (`bin/capewise-mcp.ts`) (D19).

---

## 14. Git Branching & Interactive Scoping Protocol

*   **Tiered Interactive Scoping Gate**:
    - All AI agents must initiate tasks by grilling the prompt: clarifying scope, identifying trade-offs, and confirming execution plans via interactive question tools (`ask_question`) before executing multi-file refactors, architectural modifications, or git actions.
*   **Trunk Protection Invariant**:
    - Direct writes and direct commits to `main` (or `master`) are strictly forbidden.
    - All modifications must take place on dedicated feature branches or worktrees (`feat/*`, `fix/*`, `chore/*`).
    - Merging into trunk requires rebasing (`git pull --rebase origin main`), resolving any conflicts, running lint/typecheck/build, and clean integration.
*   **Security & CI Validation**:
    - Every branch merge must pass Gitleaks secret scanning, ESLint (`npx eslint --quiet "src/"`), and TypeScript compilation (`npx tsc --noEmit`).
    - Trigger and verify GitHub Actions workflows (`CI & Security Checks`, CodeQL) via `gh` CLI.

---

## 15. Analytics & Consent (GA4, POPIA)

*   **Data Layer:** `src/services/analytics/ga4AnalyticsHelper.ts` (exports `initAnalytics` / `setAnalyticsConsent` / `getAnalyticsConsent` / `isAnalyticsEnabled`), `ga4EventCatalog.ts`, `parcelHashSalt.ts`, `src/types/analytics.ts`; `initAnalytics()` bootstrapped in `src/main.tsx` after `installApiFetchInterceptor()`.
*   **Consent Invariant (POPIA):** consent denied by default; `setAnalyticsConsent('granted')` only after explicit user grant; gated event dispatch.
*   **Public API:** four helper exports; consent union `'granted' | 'denied' | 'unknown'`.
*   **Environment Gating:** silent no-op without `VITE_GA4_MEASUREMENT_ID`; gtag consent 'default' denies `ad_storage`/`ad_user_data`/`ad_personalization`/`analytics_storage`; `allow_google_signals: false`; `allow_ad_personalization_signals: false`; `restoreConsent()` restores persisted grant; no raw `gtag()` calls outside the helper.
*   **UI Surface:** Privacy & Analytics tab in `src/pages/app/TenantSettingsPage.tsx`.
*   **Provenance:** untracked working-tree files restored from commit `42e45c8`; not yet on trunk.

---

## 16. Antigravity Nerve Center, Metacognition & Agent Extensions

*   **Scope boundary:** This section governs the agent's INBOUND configured MCP servers, plugins, loadable skills, and custom subagents. The OUTBOUND product MCP server (`capewise-mcp`, Express SSE `/api/mcp/sse` + stdio CLI `bin/capewise-mcp.ts`) is a separate product API — see §13.
*   **Extension surfaces (three separate layers):**
    1.  **Skills** — Prompt-injected capability packs (`~/.gemini/config/skills/` and project `.agents/skills/`).
    2.  **Plugins** — Installable capability bundles (`~/.gemini/config/plugins/` containing skills, agents, commands, hooks).
    3.  **MCP Servers** — Protocol-level tool providers (`~/.gemini/antigravity/mcp/` and `~/.gemini/antigravity-cli/mcp/`).
*   **Canonical References:**
    - Full Index: `~/.gemini/antigravity-shared/docs/nerve-center-directory.md`
    - SkillOpt Routing: `~/.gemini/antigravity-shared/docs/skillopt-integration-context.md`
    - Antigravity Platform Guide: `/antigravity-guide` (`~/.gemini/config/skills/antigravity_guide/SKILL.md`)

---

### 16.1 Inbound Model Context Protocol (MCP) Server Directory

The agent environment provides 31 configured MCP servers. Call tools using `call_mcp_tool` for lazy-loaded tools, or direct invocation where registered:

| MCP Server | Domain / Surface | Key Tools & Capabilities | Prompt Context / Triggers |
| :--- | :--- | :--- | :--- |
| **`context7`** | Documentation | `resolve-library-id`, `query-docs` | Up-to-date framework & library documentation (React 19, Vite, Tailwind v4, Drizzle, Turf.js, MapLibre). Scoped to single concepts (≤3 calls/question). Always prefer over training data. |
| **`chrome-devtools`** | Browser Diagnostics | `navigate_page`, `take_snapshot`, `list_console_messages`, `list_network_requests`, `evaluate_script`, `lighthouse_audit` | Real-browser DOM inspection, CSS debugging, performance profiling, network payload inspection, and Lighthouse audits. |
| **`playwright-automation`** | E2E Browser Testing | `browser_navigate`, `browser_click`, `browser_type`, `browser_snapshot`, `browser_take_screenshot`, `browser_network_requests` | Browser interaction testing and automated user journeys. Prefers accessibility tree (`browser_snapshot`) over raw screenshots for selector determination. |
| **`ComputerUse_computerUse`** | Browser Automation | `initialize_browser`, `execute_action`, `capture_state`, `click_selector`, `fill_selector`, `close_browser` | System-level browser automation and visual verification tasks. |
| **`github`** | Repository Operations | `search_repositories`, `get_file_contents`, `create_pull_request`, `list_pull_requests`, `merge_pull_request`, `list_issues`, `create_issue` | GitHub issue and PR management, review comments, and remote repository state queries. Use `gh` CLI for workflow/run inspection. |
| **`firecrawl`** | Web Scrape & Research | `firecrawl_scrape`, `firecrawl_map`, `firecrawl_search`, `firecrawl_crawl`, `firecrawl_extract`, `firecrawl_agent`, `firecrawl_research_*` | Deep web data gathering, municipal spatial dataset discovery, documentation crawling, and multi-source research extraction. |
| **`exa-mcp-server_exa`** | Semantic Web Search | `web_search_exa`, `web_fetch_exa` | Neural web search and document retrieval for technical libraries, architecture articles, and current events. |
| **`firebase-mcp-server`** | Firebase Platform | `firebase_deploy`, `firestore_query_collection`, `firestore_*` (CRUD, index, backup schedules), `auth_*`, `functions_*`, `storage_*`, `remoteconfig_*` | Live Firebase configuration inspection, security rules validation, Firestore document operations, and deployment status checks. |
| **`google-cloud-firestore`** | Firestore Cloud DB | `get_document`, `list_documents`, `create_database`, `create_index`, `get_backup_schedule` | Direct Firestore database management, schema checks, and query execution. |
| **`supabase`** | Managed Postgres | Managed PostgreSQL queries, table listing, and schema advisory. | PostgreSQL schema inspection, RLS audits, and migration checks. Destructive DDL requires explicit user approval. |
| **`cloudrun`** | GCP Serverless | `list_services`, `get_service`, `get_service_log`, `deploy_container_image` | Google Cloud Run service health, container logs, and deployment verification. |
| **`vercel`** | Frontend Platform | `list_projects`, `get_deployment`, `get_runtime_logs`, `list_domains`, `put_firewall_config` | Vercel deployment observability, edge config management, and runtime error investigation. |
| **`terraform`** | Infrastructure Registry | `resourceArgumentDetails`, `resourceUsage`, `moduleSearch`, `providerGuides` | HashiCorp provider argument specifications, module schema verification, and upgrade guides. |
| **`clerk`** | Identity & Auth | `getUser`, `updateUser`, `getOrganization`, `createOrganization` | Multi-tenant auth configuration and user metadata auditing. |
| **`datacloud_bigquery_remote`** | Analytics Warehouse | `list_dataset_ids`, `get_table_info`, `execute_sql_readonly`, `execute_sql` | BigQuery dataset schemas, municipal data exports, and spatial analytical queries. |
| **`datacloud_cloud-sql_remote`** | Managed Cloud SQL | `list_instances`, `execute_sql_readonly`, `execute_sql`, `create_backup` | Cloud SQL instance monitoring and relational query verification. |
| **`datacloud_alloydb_remote`** | Enterprise Postgres | `list_clusters`, `execute_sql_read_only`, `execute_sql` | AlloyDB high-throughput geospatial query validation. |
| **`datacloud_spanner_remote`** | Distributed SQL | `list_instances`, `execute_sql_readonly`, `get_database_ddl` | Spanner multi-region database operations. |
| **`datacloud_dataproc_remote`** | Batch & Spark | `list_clusters`, `list_jobs`, `create_batch` | Big data processing jobs and spatial dataset ETL pipelines. |
| **`datacloud_knowledge_catalog_remote`** | Data Governance | `search_entries`, `lookup_context`, `lookup_entry` | Enterprise data discovery and catalog lineage tracking. |
| **`gmp-code-assist`** | Google Maps Platform | `retrieve-instructions`, `retrieve-google-maps-platform-docs` | Google Maps Platform JavaScript SDK, Photorealistic 3D, and Street View implementation docs. |
| **`gemini-cli-security_osvScanner`** | Dependency Security | `scan_vulnerable_dependencies`, `get_vulnerability_details` | Open Source Vulnerabilities (OSV) scanning and CVE remediations. |
| **`gemini-cli-security_securityServer`** | Security Audit | `find_line_numbers`, `get_audit_scope`, `run_poc` | Security vulnerability proof-of-concept testing and AST auditing. |
| **`gemini-kit_kit-agents`** | Workflow Orchestration | `kit_create_checkpoint`, `kit_restore_checkpoint`, `kit_save_learning`, `kit_run_workflow`, `kit_smart_route` | Checkpointing, session rollback, and cross-agent learning persistence. |
| **`gopls-mcp-server`** | Go Language Server | `go_diagnostics`, `go_package_api`, `go_symbol_references`, `go_vulncheck` | Go microservice AST analysis and vulnerability checking. |
| **`notion`** | Workspace Docs | `API-get-block-children`, `API-retrieve-a-page`, `API-create-a-comment` | Knowledge base synchronization and project spec export. |
| **`google-workspace_google-workspace`** | Workspace Suite | `docs.*`, `sheets.*`, `slides.*`, `drive.*`, `calendar.*`, `gmail.*` | Collaborative document generation, spreadsheet analysis, and communications. |
| **`sequential-thinking`** | Deep Reasoning | `sequentialthinking` | Step-by-step paradox resolution, complex mathematical logic, and multi-variable trade-off analysis. |
| **`serena`** | Semantic Code Engine | `find_symbol`, `get_symbols_overview`, `replace_symbol_body`, `write_memory` | Codebase AST navigation, symbol body refactoring, and code graph indexing. |
| **`sonarqube`** | Code Quality & SAST | `projects`, `metrics`, `issues`, `hotspots`, `quality_gates` | Static code analysis, security hotspots, code smell audits, and quality gate verification. |
| **`supermemory`** | Persistent Memory | `search_memory`, `add_memory`, `list_memories`, `memory-graph` | Long-term cross-session knowledge storage and durable architectural decision graphs. |
| **`StitchMCP`** | UI Design System | `create_project`, `generate_screen_from_text`, `create_design_system`, `apply_design_system` | Visual UI screen generation, design system extraction, and variant exploration. |

---

### 16.2 Ecosystem Plugin Packs & Key Skill Suites

The agent has access to 35 pristine plugin packages located in `~/.gemini/config/plugins/` providing over 250 modular skills:

1.  **Enterprise Codebase Companion (`ecc`) (57 active skills):**
    - **Architecture & Workflow**: `agentic-engineering`, `tdd-workflow`, `benchmark`, `skill-stocktake`, `ecc-cmd-skill-create`.
    - **Frontend & Fullstack**: `frontend-patterns`, `frontend-a11y`, `react-patterns`, `react-performance`, `react-testing`, `nextjs-turbopack`, `motion-patterns`.
    - **Data & Backend**: `postgres-patterns`, `prisma-patterns`, `docker-patterns`, `fastapi-patterns`.
    - **Security & Quality**: `security-review`, `security-scan`, `lint-and-validate`.

2.  **`superpowers` Skill Suite (Core Engineering Workflows):**
    - **Discovery & Scoping**: `brainstorming`, `using-superpowers`, `interview-me`.
    - **Planning & Execution**: `writing-plans`, `executing-plans`, `subagent-driven-development`.
    - **Coordination & Safety**: `dispatching-parallel-agents`, `using-git-worktrees`, `systematic-debugging`.
    - **Verification & Review**: `test-driven-development`, `verification-before-completion`, `requesting-code-review`, `receiving-code-review`, `finishing-a-development-branch`.

3.  **`gemini-kit` Plugin (58 skills):**
    - Core shortcuts: `kit:chat`, `kit:do`, `kit:fix`, `kit:plan`, `kit:research`, `kit:test`, `kit:status`, `scout`, `fullstack`.

4.  **`core-pack` & `ralph`:**
    - `core-pack`: PRAR cycle, `/goal` loop, `/grill-me` protocol.
    - `ralph` (21 skills): Quality-gated autonomous loop execution (`ralph:status`, `ralph:resume`, `ralph:help`).

5.  **Specialized Plugins:**
    - **`ComputerUse` (15 skills)**: Direct browser manipulation via Playwright.
    - **`firebase` (11 skills)**: App Hosting, Auth, Firestore, and Security Rules.
    - **`gemini-deep-research` (8 skills)**: Deep research synthesis, multi-source citations, and structured reporting.
    - **`web-pack`, `backend-pack`, `cloud-pack`, `quality-pack`, `hooks-pack`**: Framework-specific gates and generators.

---

### 16.3 Custom Agent Hierarchy & Subagent Routing Matrix

Delegate specialized tasks to dedicated subagents (`invoke_subagent`):

| Agent Role | System File / Identifier | Primary Responsibilities | When to Invoke |
| :--- | :--- | :--- | :--- |
| **Architecture Lead** | `config/agents/architect.md` | System boundaries, ADRs, module interfaces, cross-subsystem contracts. | New subsystem design, structural refactoring, database schema planning. |
| **Planner Agent** | `config/agents/planner.md` / `ultraplan.md` | Step-by-step execution blueprints, dependency graphs, risk analysis. | Large-scale multi-file features before any code modifications. |
| **Coder / Dev Agent** | `config/agents/dev.md` / `coder` | Clean code production, feature implementation, refactoring. | Implementing plan steps, component building, API development. |
| **Debugger Agent** | `config/agents/debugger.md` | Systematic trace-to-root-cause debugging, log analysis, error fixing. | Test failures, unhandled exceptions, build breakages, network regressions. |
| **Reviewer Agent** | `config/agents/reviewer.md` / `ultrareview.md` | Code review, diff inspection, quality gate enforcement, style compliance. | Pre-merge verification, PR analysis, refactor safety audits. |
| **Security Auditor** | `config/agents/security-reviewer.md` | Secret scanning, RBAC auditing, OWASP checks, Firestore security rules. | Auth endpoints, permissions, API proxies, payment/secrets handling. |
| **GIS Specialist** | `config/skills/agy-gis-specialist-room/` | PostGIS queries, Turf.js spatial math, GeoJSON/PMTiles, CoCT zoning. | Buffer operations, spatial intersections, cadastre layers, CRS transformations. |
| **QA / Tester Lead** | `tester` / `quality-pack` | Unit, integration, E2E test suites, edge case fuzzing, Playwright tests. | Writing test specs, regression suites, automated test execution. |
| **DevOps Engineer** | `config/agents/devops-engineer.md` | GitHub Actions CI/CD, Docker configurations, Cloud Run deployments. | CI failures, Dockerfile optimization, release tagging, secrets config. |
| **Scout Agent** | `config/plugins/gemini-kit/skills/scout/` | Fast exploratory codebase scans, symbol searches, dependency mapping. | Exploring unfamiliar directories, tracing call sites, inventorying files. |

*Subagent Constraints: Maximum spawning depth: 3. Maximum concurrent subagents: 6.*

---

### 16.4 Metacognitive Protocol & Dynamic Skill Discovery

The agent operates under a continuous **Metacognitive Reflection Loop**:

$$\text{Goal} \longrightarrow \text{Plan} \longrightarrow \text{Execute} \longrightarrow \text{Monitor} \longrightarrow \text{Evaluate} \longrightarrow \text{Detect Mistakes} \longrightarrow \text{Revise} \longrightarrow \text{Verify} \longrightarrow \text{Continue}$$

#### Metacognitive Directives:
1.  **Context-Driven Tool Matching**: Before executing an operation, examine the user's prompt against the **Prompt Context Trigger Matrix**:
    - *Planning / Architecture* $\to$ Invoke `/writing-plans`, `/ultraplan`, or `architect` agent.
    - *Testing / TDD* $\to$ Invoke `/tdd-workflow` or `/test-driven-development`.
    - *Library / API Questions* $\to$ Invoke `context7` (`resolve-library-id` $\to$ `query-docs`).
    - *Web Research* $\to$ Invoke `firecrawl` or `exa-mcp-server_exa`.
    - *Browser UI / UX Verification* $\to$ Invoke `chrome-devtools` or `playwright-automation`.
    - *Security / Auth Changes* $\to$ Invoke `/security-review`, `/security-and-hardening`, and `gemini-cli-security`.
    - *Refactoring / Debugging* $\to$ Invoke `/systematic-debugging` and `debugger` agent.
2.  **Load-Skill-Before-Acting Mandate**: When a matching skill exists in the inventory, the agent **MUST load and adhere to the skill's instructions** prior to writing code or running modifying commands.
3.  **Dynamic Information Retrieval (DIR)**: Internal model memory is a starting point, not the authority. Always query Context7 or search documentation for up-to-date APIs, flags, and library conventions.
4.  **Verification Before Completion**: Never declare completion without proven empirical evidence: clean test output, green ESLint/TypeScript compilation, and zero secret leaks.

---

### 16.5 Tool Discipline & Safety Constraints

- **Read Before Write**: Always inspect files using `read_file` / `view_file` or `grep_search` before modifying.
- **Atomic Modifications**: Prefer targeted patching (`replace_file_content`) over broad rewrites.
- **Process REPLs for Data Analysis**: Use local REPLs (`python3 -i`, `node -i`) for analyzing local CSV/JSON/GeoJSON datasets.
- **Memory Hygiene**: Persist only durable decisions and architecture facts via `supermemory` or `.ai-memory/`; never store transient state, credentials, or raw tokens.
- **Pre-Push Security Invariant**: Adhere strictly to §17 — run `npm run security:scan`, `npm run lint`, and the quality regression suite before pushing any branch.

---

## 17. Mandatory Pre-Push Security & Secrets Protocol (GitGuardian & Gitleaks Gate)

*   **Zero Credentials Invariant:** Absolutely zero passwords, private API keys, bearer tokens, service account credentials, secret keys, or `.env` files may ever be committed or pushed.
*   **Mandatory Security Skills Invocation:**
    - Any changes touching authentication, authorization, API endpoints, payment logic, environment configuration, or secrets MUST invoke the `/security-review` and `/security-and-hardening` skills before execution.
    - Destructive infrastructure or database operations MUST follow the `/accidental-data-loss-prevention` stop-and-verify protocol with explicit user consent.
*   **Automated Pre-Commit & Pre-Push Hooks:**
    - Git hooks are maintained in `.githooks/` and configured via `git config core.hooksPath .githooks` (or `npm run prepare`).
    - `.githooks/pre-commit` runs `npm run security:protect` (`gitleaks protect --staged --verbose --redact`) and blocks forbidden files.
    - `.githooks/pre-push` executes `npm run security:scan` (`gitleaks detect`), `npx eslint --quiet "src/"`, and `npx tsc --noEmit`.
*   **Pre-Push Verification Standard:**
    - Prior to running `git push`, the agent or developer MUST run:
      1. `npm run security:scan` — verifying 0 leaks across history and outgoing commits.
      2. `npm run lint` (`eslint "src/" --quiet && tsc --noEmit`).
      3. `npx tsx src/services/planning/capewise-quality.regression.test.ts`.
    - If any incident or leak is reported (e.g. by GitGuardian or Gitleaks), immediately redact the secret, revise `.gitignore` / `.gitleaks.toml`, and resolve the incident locally BEFORE pushing to remote.

