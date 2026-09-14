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

*   **Last Verified:** `2026-09-06` — package/lock (typescript `~5.8.2`), firebase/vite/ts configs, `src/types/spatial.ts`, `SpatialComputationService.ts`, `index.css`, `App.tsx`, `server.ts`, `functions/`, `src/agent-core/**`, `scripts/poc6-demo.ts`, `ci.yml` (checkout@v7 + gitleaks); live SPA + Azure probes re-verified.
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
