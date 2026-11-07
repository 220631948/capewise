<!--
FILE: docs/engineering/archive/2026-10-02-instruction-refactor/AGENTS.pre-refactor.md
PURPOSE: Engineering baseline, checklist, or governance document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Urban Property Intelligence — AI Agent Handbook (`AGENTS.md`)

This handbook serves as the structural contract and persistent system memory for AI Agents operating on the CapeWise GIS platform. It governs software design, spatial data boundaries, database structures, and analytical schemas.

---

## 1. System Vision & Purpose

CapeWise is a multi-tenant enterprise Urban Property Intelligence and GIS analysis application focused on the City of Cape Town (CoCT), South Africa. It integrates statutory municipal valuation rolls, real-time spatial buffer computation, zoning registries, and advanced comparable sales models.

---

## 2. Spatial Data Interchange & Projection Mandates

To ensure maximum precision and mathematical consistency across API boundaries, external geo-services, and client rendering viewports, all code must respect the following **EPSG Spatial Invariants**:

*   **Primary Interchange & Database Boundary (EPSG:4326):**
    *   All coordinates stored in Firestore database collections, passed through JSON endpoints, proxy servers, or computed offline using Turf.js **MUST** be expressed as standard WGS84 coordinates: `[longitude, latitude]`.
    *   *Null-Island Guardrails:* Reject any spatial buffer or analytic calculation centering precisely around `[0,0]`. Throw structured exceptions explaining geographic threshold failure.
    *   *Range Boundaries:* Verify that longitude conforms to `[-180, 180]` and latitude conforms to `[-90, 90]`.
*   **Visual Viewport Render Boundary (EPSG:3857):**
    *   MapLibre GL and base canvas rendering elements utilize Spherical Mercator projections natively. All GeoJSON features fed into interactive vector or raster sources are reprojected on-the-fly.
    *   *Basemap Layering Order:* Avoid relative layer index positioning (`beforeId` overlays) during rapid tile state resets to prevent visual canvas flickering or breaking. Mount raster tiles underneath vector overlay definitions.
*   **Topology Integrity Checks:**
    *   Before updating parcel geometries, run spatial validation suites to detect crossing boundary lines, self-intersecting polygon rings, or orphan vertices.

---

## 3. Security, Role Mapping & Tenancy Boundaries

A strict three-tiered access model governs CapeWise GIS. Profiles are stored in the `/users/` Firestore collection:

| Custom Claim Role | Description | Tenancy Constraints |
| :--- | :--- | :--- |
| **`super_admin`** | Platform administrator | Domain-global access. Can view/operate on any tenant organization or workspace. |
| **`tenant_admin`** | Dedicated organization lead | Confined to their respective `tenantId` container. Controls memberships, billing preferences, and custom imported maps. |
| **`standard_user`** | General analyst profile | Locked to their `tenantId`. Can create drawings, workspace views, annotations, and run spatial buffers within designated active projects. |

*   **Database Invariant:** Users are forbidden from write-escalation of their own roles. In Firestore security rules, verify `request.resource.data.role == resource.data.role` unless the writer possesses `super_admin` credentials.

---

## 4. User Preference & Map State Persistence

To provide full cross-device state preservation, MapView settings are persistently synchronized under the Firestore `userPreferences/{uid}` path:

*   **State Matrix:** The document schema must store the following properties continuously:
    *   `viewState`: `{ latitude: number, longitude: number, zoom: number, pitch?: number, bearing?: number }`
    *   `mapTheme`: `string` (e.g., `'analyst-neutral'`, `'dark-intelligence'`)
    *   `baseMap`: `string` (e.g., `'satellite'`, `'roadmap'`, `'hybrid'`)
    *   `defaultViews`: `string[]` (active layer identifier strings)
    *   `opacities`: `Record<string, number>` (per-layer sliding transparency values)
*   **Performance Guard:** Debounce viewport state updates locally by at least `2000ms` before pushing adjustments to Firestore to prevent network degradation or connection-loop cascades.

---

## 5. Municipal Valuation Tiers & Rate Formulas (CoCT Statutory Calculations)

Calculations regarding municipal property taxes, utilities, and services must align with the official City of Cape Town sliding-tier frameworks:

```typescript
export interface MunicipalValuationBand {
  id: string;
  name: string;
  minValZar: number;
  maxValZar: number;
  tier: string;
  residentialRateFactor: number;  // Tariff factor as decimal percentage (e.g., 0.0063)
  commercialRateFactor: number;   // Business tariff factor as decimal percentage (e.g., 0.0126)
  rebatePercent: number;          // Standard percentage discount for registered exemptions or pensioners
  fixedWaterTariffZar: number;    // Basic access rate ZAR
  fixedElectricityServiceZar: number; // Access service grid charge ZAR
  fixedRefuseChargeZar: number;   // Garbage retrieval service base index ZAR
  description: string;
}
```

*   **Calculation Logic (implemented in `src/services/SpatialComputationService.ts`):**
    1.  Determine zoning type from property properties. If the code matches commercial (`GB1`, `MU`, `SR2-Commercial` etc.), apply `commercialRateFactor`. Otherwise, default to `residentialRateFactor`.
    2.  Check for default rebates or minimum valuation exclusions (e.g., statutory deduction of first R300,000 for residential properties).
    3.  Compute `monthlyPropertyRatesZar = (taxableValuation * rateFactor) / 12`.
    4.  Aggregate fixed service overheads to compile the `totalMonthlyUtilityEstimateZar`.
*   **Temporal bands (domain specification vs implemented logic):** the service carries
    fiscal-year band tables `COCT_TEMPORAL_VALUATION_BANDS` (`2024`: `0.0061`/`0.0122`,
    `2025`: `0.0063`/`0.0126`, `2026`: `0.0065`/`0.0130` — residential/commercial per band;
    see `src/services/SpatialComputationService.ts`); `COCT_VALUATION_BANDS` aliases the
    `2025` set and `coctFY2025()` is the single canonical FY2025 entry point.
    Never hardcode `0.0063`/`0.0126` in UI, export, or service wrappers — always
    delegate to `coctFY2025()` (P0 TRUST rule, verified in source).

---

## 6. Code Craftsmanship & Quality Standards

*   **Zero Unused Imports:** Always run `npx eslint --quiet "src/"` prior to final builds. Unused or stray imports are treated as compilation failures.
*   **Modular Types:** Shared domain interfaces, contracts, and enums reside under `src/types/` (`src/types/spatial.ts` is canonical for spatial/valuation contracts). Do not duplicate definitions inside component declarations.
*   **No Raw Native Alerts:** Standardize warning feedback on the UI using tailwind-styled toast triggers or visual fallback cards (`AlertTriangle`).

## 7. Technical Debt & Quality Standards

*   **Linting Warnings**: The project maintains a significant number of `@typescript-eslint/no-explicit-any` warnings, primarily within spatial service utilities (`SpatialComputationService`, `SpatialAnalysisBus`). These are documented for resolution in upcoming sprints.

---

## 8. Provisioned Cloud Services & Antigravity Handover

*   **Firebase Project (local default config):** `capewise-fd-dev` (per `.firebaserc` + `firebase-applet-config.json`; Firestore Database ID `(default)`). Live site: `https://capewise-fd-dev.web.app`.
*   **Hosting release (static SPA only):** `npm run build` then `firebase deploy --only hosting` (versioned; rollback via console). `firebase.json` serves `dist/` with SPA fallback + immutable `/assets/*` caching.
*   **Express API host (live):** `server.ts` (Express, `/api/*`) runs on Azure App Service at `https://capewise-fd-dev-api.azurewebsites.net/` (health probe `/api/health` returns 200). The deployed SPA routes `/api/*` to that host via `VITE_API_BASE_URL` + `src/utils/apiConfig.ts` browser interceptor (installed in `src/main.tsx`), so the live site is full-stack with no Firebase backend. Cloud Functions deploy separately (`--only functions`, `nodejs24`) and are independent of the Azure host. Deploying the Express API to Firebase App Hosting/Cloud Run is NOT planned (no Blaze billing upgrade).
*   **Azure Blob offload (active in production):** account `capewisefddev` (StorageV2 Hot LRS, East US; subscription `Azure for Students` `8257a4f5…` — the Starter sub blocks `Microsoft.Storage`), private container `app-uploads`, blob endpoint `https://capewisefddev.blob.core.windows.net/`. Browser PUTs direct-to-blob via short-lived server-minted SAS (`POST /api/storage/azure/sas`, Firebase ID-token gated, `users/{uid}/` confined). The production SPA build is azure-mode: `.env` (gitignored) sets `VITE_STORAGE_PROVIDER=azure` (+ `VITE_AZURE_STORAGE_CONTAINER=app-uploads`), so `resolveStorageProviderId()` returns `'azure'` with auto-fallback to the Firebase provider on upload failure — but the Firebase Storage bucket is NOT provisioned, so azure is effectively the only working path. Keep the flag set in `.env` for all production builds; the code default (flag absent) remains `'firebase'`. `AZURE_STORAGE_CONNECTION_STRING` is server-env-only — never commit, never expose. Account CORS (verified 2026-09-05; SAS gate re-verified live 2026-09-06) allows `PUT` from the two prod origins + localhost dev ports; manage via ARM (`az rest .../blobServices/default`), never via account keys in chat/logs.
*   **Legacy AI Studio provisioning (retained for emulator/legacy reference):** project `studio-77615614-4629c`, Firestore Database ID `ai-studio-capetownurbanpro-43c07d7e-fcdf-4ab5-ac4d-7f5aa22d4570`, region `us-west2` (per `HANDOVER.md`; no region in local `.firebaserc`/`firebase-applet-config.json`). `server.ts` resolves the database ID at runtime from `firebase-applet-config.json`, so the local file wins for dev.
*   **Full Handover Guide**: See `HANDOVER.md` in root for detailed component lists, spatial invariants, CoCT tax equations, Gemini proxy endpoints, and step-by-step Antigravity developer procedures.

---

## 9. Design System & Token Contract

The single source of truth for the design system is **`src/index.css`** (Tailwind CSS 4 `@theme` + `:root`/`.dark` CSS variables). Do not create parallel theme/color files.

*   **Canonical primary blue**: `primary-500` = `#0e98d9` (ocean blue). `indigo-*` is aliased to the same scale. Use `primary-*` tokens, not raw hex, not `indigo-*`.
*   **Surfaces**: use `surface-*` (50–900) ONLY — they flip automatically in dark mode. Do not use `white`/`black`/`slate-*`/`zinc-*` for surfaces or borders.
*   **Semantic status**: use `state-success`/`state-warning`/`state-error`/`state-info` and `focus-ring` CSS variables (defined in `:root`, overridden in `.dark`).
*   **Valid shades**: only `50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950` are valid for any color family. Non-standard shades (e.g. `surface-150`, `zinc-850`) do not exist and silently no-op — never introduce them.
*   **Fynbos accents**: `fynbos-green` / `fynbos-gold` are the two named botanical accents.
*   **Archived dead theme files**: `src/theme/colors.ts` and `src/theme/capeTownPalette.ts` were dead code and were removed (2026-08-04). Do not restore them.

---

## 10. Mandatory File Documentation Headers (MUST for Every File Edit/Create)

Every source file in this repository **MUST carry a detailed `FILE:` documentation header block** as its first code comment. This is a hard, non-negotiable rule for ALL AI agents (and humans) — **applies to every file create and every file edit**:

*   **On file creation**: The header block MUST be written as part of the first commit of the file. Never commit a new source file without its header.
*   **On file edit**: If the file already has a header, you MUST update the affected sections (`PURPOSE`/`KEY ELEMENTS`/`DEPENDENCIES`/`DATA FLOW`/`CHANGE NOTES`/`AI AGENT NOTES`) to remain truthful to the file's current state. Never edit a file's code and leave its header stale or lying.
*   **If a file is missing its header entirely** (or the header is stale), adding/refreshing the header is a required part of that edit — not optional cleanup.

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

*   **Skeleton is mandatory**: section names and the `* ============` border must match exactly. Prose may vary; the block skeleton may not.
*   **Size**: ~35–60 lines for components/services; 25–45 for types/config; 20–35 for scratch/test scripts.
*   **Truthful & specific**: read the whole file before writing. Describe ACTUAL exports, ACTUAL imports, ACTUAL data flows. No copied boilerplate.
*   **Prepend-only discipline**: you only prepend/update the comment block. Never modify, delete, reorder, or reformat existing code as part of a doc-header change.
*   **Pragma placement**: if the first lines are `/// <reference ...>`, `// @ts-...`, a shebang (`#!`), or `"use strict";`, keep those at the very top and insert the header AFTER them.
*   **Never document**: `functions/lib/*.js` (compiled build output), `node_modules/`, `dist/`.
*   **No emojis, no trailing whitespace, no tabs** inside the block.
*   **Domain facts** (EPSG invariants, tenancy roles, CoCT rates, design tokens, etc.) must be accurate to AGENTS.md — only include when actually relevant to the file.
*   **Verification**: after any edit, read the first 12 lines to confirm header placement, and run `git diff -- <file>` to confirm the header diff is additions only (or updates only to the header block).

Reference implementation: `src/components/ui/Button.tsx`.

---

## 11. Documentation Freshness

*   **Last Verified:** `2026-10-01` (agent-config consolidation; see §15 — retired `.continue`/`.qoder`/`.junie`/`.codebuddy`/`.hermes`/`.jules`/`.kilo`/`.superpowers` dirs, merged into `.agents/` + `docs/superpowers/`)
*   **Verification Scope:** `package.json`, `package-lock.json` (regenerated, typescript reconciled `~5.8.2`), `firebase.json`, `.firebaserc`, `firebase-applet-config.json`, `firestore.rules`, `vite.config.ts`, `tsconfig.json`, `src/types/spatial.ts`, `src/services/SpatialComputationService.ts`, `src/index.css`, `src/App.tsx`, `server.ts` (route/API surface scan), `functions/` package, `src/agent-core/**` (incl. `osm_query`/`osm_geocoder`), `scripts/poc6-demo.ts`, `.github/workflows/ci.yml` (checkout@v7 + gitleaks step); live SPA bundle + Azure App Service probes (health, SAS config gate) re-verified 2026-09-06. Agent-config tree (`.agents/`, `docs/superpowers/sdd/` 73 files, `.claude/` symlink validity) verified 2026-10-01.
*   **Repository State:** Vite ^8.3.5 + React 19 + Tailwind v4; local Firebase default `capewise-fd-dev` / `(default)` DB; CoCT FY2024–2026 temporal bands with `coctFY2025()` canonical; rule-based agent-core (POC 6) green end-to-end + Phase 2 OSM tools (`osm_query`, `osm_geocoder`) registered. Production hosting is azure-mode storage (`.env` sets `VITE_STORAGE_PROVIDER=azure`; Firebase Storage bucket unprovisioned — azure is the only working upload path). Agent configuration is single-sourced in `.agents/` (§15).
*   **Known Documentation Gaps:** `docs/ai/gemini-integration.md` still describes a FastAPI/Next.js/Ollama stack that does not match this repo (Express + React/Vite) — do not treat it as authoritative; Cloud SQL instance/region strings in downstream docs are UNVERIFIED against local config. `.claude/rules/*.md` are mirrors of this handbook and can drift — reconcile against §1–§15, never the reverse.

---

## 12. Agent Core & POC 6 Contracts

The rule-based spatial agent is pure TypeScript under `src/agent-core/` (no framework, no global fetch). It is shared by `server.ts` (`POST /api/agent/run`) and `scripts/poc6-demo.ts`.

### Entry point & injection

*   `createEngine({ fetch, now, newId, parcelLookup? })` → `{ run(nlQuery, ctx) }` builds a stateless engine; construct per request (registry is cheap). Deps are injected so no Node/global assumptions leak into the package.
*   `ctx = { userId, tenantId, sessionId, traceId, budgetRemainingCent }`. The server route passes `userId:'anonymous'`, `tenantId:'default'`, `sessionId:'cli'`, fresh `traceId`, `budgetRemainingCent:200`.

### Loop semantics

*   `MAX_STEPS = 8`; the deterministic planner emits steps with `$step` input references resolved by the loop; a missing referenced step fails fast (do not fabricate input).
*   Result JSON: `steps[] {toolName, status, content}`, `evidence[]`, `costs`, `badges` (e.g. `'partial'` on step failure, `'budget-limited'`), `converged` (all steps ok), `answer` (text citations per step).
*   Evidence tiers: `0` = computed locally (buffer/intersection, `source:'computed'`), `1` = CoCT open data (`source:'cct-open-data'`), `2` = ana-intelligence. Label answers evidence-or-`[general knowledge]`.

### CoCT ArcGIS REST contracts (verified live 2026-09-06)

*   Property layer = "Land Parcels", Zoning layer = "Zoning", both under `services6.arcgis.com/nyYfO9SxHU2ChQd9` (endpoints in `arcGisQuery.ts` `COCT_FEATURE_ENDPOINTS`).
*   Polygon queries MUST pass `geometry` as esri `{"rings":[...],"spatialReference":{"wkid":4326}}` (raw GeoJSON → HTTP 400 `'geometry' parameter is invalid`) and `where=1=1` (omitting it → "No where clause specified."). `outSR`/`inSR` = 4326, `resultRecordCount` capped at 200, `f=geojson`.
*   Property layer carries NO valuation fields. Real fields: `OBJECTID, SG26_CODE, SL_LAND_PRCL_KEY, ADR_NO, ADR_NO_SFX, STR_NAME, LU_STR_NAME_TYPE, OFC_SBRB_NAME, ALT_NAME, WARD_NAME, LU_LGL_STS_DSCR, PRTY_NMBR, ZONING, SUB_CNCL_NMBR, Shape__Area, Shape__Length`. ERF number = `PRTY_NMBR`; `SL_LAND_PRCL_KEY` is the join key to Zoning.
*   Zoning layers fields (zoning): `OBJECTID, SL_LAND_PRCL_KEY, SG26_CODE, LU_IZNG_CD_KEY, INT_ZONE_VALUE, INT_ZONE_CODE, INT_ZONE_DESC, LU_LGL_STS_KEY, Shape__Area, Shape__Length`.
*   Tool `cct_valuations` intentionally resolves only the parcel registry record (erf/zoning/address/ward). Statutory/market valuation figures are NOT published on the Property FeatureServer — they must come from the municipal valuation roll via `coctFY2025()` (AGENTS.md §5). Do NOT re-add `VALUATION`/`MARKET_VALUATION` to outFields.

### OSM open-data tools (Phase 2, verified contracts)

*   **`osm_query`** (Overpass QL): POST the query string as `data=` form body to `https://overpass-api.de/api/interpreter`, fallback mirror `https://overpass.kumi.systems/api/interpreter`. Response is Overpass JSON `{"version":0.6,"elements":[...]}`; `out:json` chosen by the caller. Element count capped at 500, timeout clamped to `<= 180s`. A `remark` ("runtime error: Query timed out", etc.) with no `elements` throws a structured error.
*   **`osm_geocoder`** (Nominatim): forward `/search?format=jsonv2&q=...` or reverse `/reverse?format=jsonv2&lat=..&lon=..`. Both MUST send identifying `User-Agent` + `Referer` headers (Nominatim usage policy). Reverse mode rejects `[0,0]` (Null-Island) and out-of-range lat/lon. Result `limit` clamped to 5; empty result sets throw (no fabricated coordinates ever).
*   Both tools emit **Tier-1** `EvidenceItem` rows with `source: 'osm'` and ODbL attribution assertion `OSM data is © OpenStreetMap contributors (ODbL)`. OSM evidence tiers follow the same 0/1/2 ladder as `cct-open-data` — external wire data is Tier 1, never Tier 0.
*   Egress: both tools declare hosts via `tool.egress` (`overpass-api.de`, `overpass.kumi.systems`, `nominatim.openstreetmap.org`). These MUST stay in sync with the `server.ts` `/api/proxy` `allowedDomains` allowlist (the enforcement boundary for browser-gateway traffic); OSINT constraint #4.

### Adjusting the plan & gate

*   Planner emits refs shaped `{ parcels: { $step: '2' }, buffer: { $step: '1' } }` for the POC 6 chain `spatial_buffer → cct_parcels → spatial_intersection → evidence_compile`; `field` selects a subfield (e.g. `{ $step: '1', field: 'geometry' }`).
*   Build gate for agent-core changes: `npx eslint --quiet src/agent-core server.ts scripts/poc6-demo.ts` and `npx tsc --noEmit` (must be 0). Demo smoke: `npx tsx scripts/poc6-demo.ts`.
*   All agent-core files MUST carry the FILE: header (AGENTS.md §10) and, when they change runtime contracts, update `docs/product/implementation-roadmap.md` statuses.

---

## 13. Geospatial Intelligence Expansion Architecture (2026-09-07)

*   **Master Architecture Suite:** Documented under `docs/architecture/` (9 specifications) and `.omg/state/` (12 persistent research deliverables).
*   **Production Agent Runtime (Decision D2):** The multi-step agent loop runs natively inside Express on Azure App Service (`POST /api/agent/run` and `POST /api/agent/stream`). Dev runs `tsx server.ts`; prod bundles to `dist/server.cjs`. Zero cross-cloud latency.
*   **Earth Observation (Decision D11):** STAC-first architecture using public cloud catalogs (Element84 Earth Search / MS Planetary Computer) for real Sentinel-2 10m L2A COGs (NDVI/multispectral), with Google Earth Engine acting as a swappable accelerator when enterprise credentials are supplied.
*   **Agent Execution Streaming (Decision D16):** Live plan steps, tool start/complete ticks, cost increments, and reasoning tokens stream via Server-Sent Events (`POST /api/agent/stream`) directly to the Unified Intelligence Rail (`UnifiedIntelligenceRail.tsx`).
*   **Dual-Mode Hybrid Planner (Decision D17):** Sub-5ms deterministic slot/regex parser for high-frequency queries; `gemini-3-flash-preview` JSON DAG fallback for complex multi-criteria planning.
*   **Hybrid Vector Tiling (Decision D18):** Static master cadastre (~700k parcels) served via PMTiles over HTTP Range Requests from Azure Blob Storage (`capewisefddev/app-uploads/tiles/`); dynamic agent layers served via Express `geojson-vt`.
*   **Outbound MCP Server (Decision D19):** `capewise-mcp` exposed via Dual-Transport: remote SSE/HTTP on Express (`/api/mcp/sse`) and local stdio CLI (`bin/capewise-mcp.ts`) for desktop AI tools.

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

## 15. Agent Configuration Layout (Single-Source `.agents/` Contract)

Consolidated 2026-10-01. **`.agents/` is the single source of truth** for all agent configuration, rules, workflows, skills, and state in this repository. Per-tool sibling directories are retired.

### Canonical layout

```
.agents/                      <- THE single agent config root (gitignored state, tracked skills)
  skills/                     <- skill definitions (canonical, real files)
  rules/                      <- agent rules
  workflows/                  <- reusable workflow definitions
  commands/                   <- slash/command definitions
  custom-agents/              <- agent persona definitions (*.toml, *.md)
  hermes/plans/               <- migrated Hermes plan/summary pair (landing 3D redesign)
  jules/sentinel.md           <- migrated Jules authz sentinel learning
  qoder/settings.local.json   <- migrated Qoder local permission allowlist

docs/superpowers/             <- git-tracked SDD campaign artifacts (see its README.md)
  specs/ plans/ sdd/ state/
```

### Hard rules

*   **Never create a per-tool agent directory.** `.continue/`, `.qoder/`, `.junie/`, `.codebuddy/`, `.hermes/`, `.jules/`, `.kilo/`, `.superpowers/` are all retired. If a tool recreates its own state dir, it stays gitignored (`.gitignore` guard rails) and must never be treated as a config source.
*   **Skills live once, in `.agents/skills/`.** Tool-specific directories previously held *symlink farms* pointing back into `.agents/skills/` — that indirection is removed. If a new tool needs skills, symlink *from* the tool dir *to* `.agents/skills/<name>`, never copy.
*   **Durable, reviewable artifacts go in `docs/`, not `.agents/`.** `.agents/` is gitignored working state (session output, ledgers, local allowlists). Anything that must survive a clone — specs, plans, campaign ledgers, architecture notes — belongs under `docs/`. `docs/superpowers/` is the canonical SDD archive; its `README.md` documents campaign anatomy and the resume-from-`progress.md` rule.
*   **`.claude/` is a consumer, not a source.** It is retained (Claude Code reads it natively) and its `skills/`, `agents/`, and `commands/` entries are symlinks into `.agents/skills/` and `~/.agents/{custom-agents,commands}/`. Real content must never be authored directly under `.claude/`. `.claude/rules/` holds the 8 project rule files (`agent-core`, `design-tokens`, `spatial-and-projections`, `municipal-valuation`, `tenancy-and-authorization`, `git-and-ci`, `cloud-and-deployment`, `documentation-headers`) — treat them as derived mirrors of this handbook, and update this handbook first.
*   **Global vs project scope.** Project-level agent config is `.agents/` in the repo root. User-global config lives at `~/.agents/` (skills symlink to `~/.gemini/config/skills`). Never mix the two; document cross-references instead of duplicating files.

### Change protocol for agent config

1. Edit the canonical file under `.agents/` (or `docs/` for durable artifacts).
2. Re-create any tool symlinks that point at it — do not edit through the symlink farm.
3. Run `git status` and confirm no retired directory reappeared as untracked.
4. If you add a new tool directory, add a matching `.gitignore` guard rail in the same commit.

---

