# CapeWise Urban Property Intelligence — Technical Debt & Architectural Audit

**Date:** September 2026
**Auditor:** Jules (Principal Software Engineer / AI Agent)
**Target Architecture:** Vite + React 19 + Express (Node 22) + MapLibre GL + Tailwind CSS 4

---

## Executive Summary

A comprehensive repository-wide audit was conducted across code quality, component usage, bundle size, performance bottlenecks, and documentation alignment.

### Key Highlights & Baseline Status
- **Build Status:** Fixed build failures (`d3-scale`, `@turf/*` submodules missing) and TypeScript type errors across UI primitives and Map drawers. `pnpm build` now passes cleanly.
- **Root Hygiene:** Cleaned up 20 loose temporary scratch scripts and root artifacts (`temp_fix.py`, `replace.js`, `test_cct.js`, etc.).
- **Bundle & Server Size:** Frontend build output is well-split using dynamic `lazy()` imports. However, `dist/server.cjs` is **19.3 MB** because `esbuild` bundles Node server dependencies (like `@google/genai` and `@turf/turf`).
- **Lint Warnings:** 764 `@typescript-eslint/no-explicit-any` warnings remain across spatial computation and GIS service layers.
- **Documentation Drift:** `docs/ai/gemini-integration.md` retains outdated Next.js/FastAPI/Ollama references that drift from the active Express/React codebase.

---

## Impact × Effort Prioritization Matrix

Findings are ranked by **User Impact** (High, Medium, Low) and **Effort to Fix** (Low, Medium, High).

| Rank | Category | Finding Description | User Impact | Effort to Fix | Priority Score |
| :---: | :--- | :--- | :---: | :---: | :---: |
| **1** | **Bundle Size** | Backend bundle (`dist/server.cjs`) is 19.3MB due to bundled external node_modules | High | Low | **P0 (Immediate)** |
| **2** | **Documentation Drift** | `docs/ai/gemini-integration.md` specifies Next.js/FastAPI instead of Express/React | Medium | Low | **P0 (Immediate)** |
| **3** | **Type Safety** | 764 `@typescript-eslint/no-explicit-any` lint warnings in spatial computation services | Medium | Medium | **P1 (Sprint 1)** |
| **4** | **GIS Performance** | `vendor-gis` bundle is 1.05 MB (MapLibre + Mapbox Draw) causing potential main-thread lag on low-end mobile devices | Medium | High | **P1 (Sprint 1)** |
| **5** | **Dead Components** | Unused legacy mock/test scripts in `scripts/` requiring Playwright without `devDependencies` declaration | Low | Low | **P2 (Sprint 2)** |
| **6** | **Outdated Patterns** | Legacy CARTO basemap tiles watermarked with "API KEY REQUIRED" in older saved view definitions | Low | Medium | **P2 (Sprint 2)** |

---

## Detailed Audit Findings & Remediation Plans

### 1. Bundle Size & Server Artifacts

#### Finding
- Running `pnpm build` produces `dist/server.cjs` with a size of **19.3 MB**.
- **Root Cause:** `package.json` build script bundles `server.ts` into CJS without externalizing heavy Node dependencies like `@google/genai`, `@google-cloud/bigquery`, and `@azure/storage-blob`.
- **Frontend Asset Sizes:**
  - `vendor-gis`: 1,059 KB (289 KB gzipped)
  - `vendor-firebase`: 633 KB (193 KB gzipped)
  - `MapPage`: 456 KB (125 KB gzipped)

#### Remediation Plan
- Add `--external:@google/genai --external:@google-cloud/bigquery --external:@azure/storage-blob` to the esbuild server build command in `package.json`.
- Continue code-splitting heavy map drawers and analytics HUDs via `React.lazy()` to maintain fast initial LCP.

---

### 2. Documentation Drift

#### Finding
- `docs/ai/gemini-integration.md` describes a Next.js / FastAPI / Ollama backend architecture that does not match the actual codebase (`server.ts` Express + Vite React SPA).
- `AGENTS.md` correctly contracts Express + React + Azure App Service, but downstream AI integration docs need explicit synchronization.

#### Remediation Plan
- Update `docs/ai/gemini-integration.md` to reflect the active `@google/genai` integration running within Express `server.ts` (`POST /api/agent/run` and `POST /api/agent/stream`).

---

### 3. Type Safety & Linting Technical Debt

#### Finding
- Running `pnpm lint` yields **764 warnings**, predominantly `@typescript-eslint/no-explicit-any` inside:
  - `src/services/SpatialComputationService.ts`
  - `src/services/spatialAnalysisBus.ts`
  - `src/pages/app/MapPage.tsx`

#### Remediation Plan
- Progressively replace `any` with strict domain interfaces from `src/types/spatial.ts` and `src/types/domain.ts` (e.g. `ErfRecord`, `SpatialQueryResult`, `LngLatTuple`).

---

### 4. GIS Performance & Canvas Hierarchy

#### Finding
- `MapPage.tsx` exceeds 1,500 lines and coordinates 15+ lazy-loaded modals, HUDs, and layer sources.
- Frequent viewport moves trigger state updates that can cause frame drops if not debounced.

#### Remediation Plan
- Already applied: rAF coalescing for active layer opacity sliders and memoized terrain/interactive layer specifications.
- Next step: Extract floating toolbars and context panels into dedicated `src/components/map/` sub-components.

---

### 5. Root & Script Cleanup (Completed)

#### Action Taken
Deleted the following 20 non-production scratch files from the repository root:
`c.txt`, `temp_fix.py`, `replace.js`, `replace.cjs`, `replace-auth.js`, `patch-seed.cjs`, `test-express.cjs`, `test-express.js`, `test-key.cjs`, `test-router.cjs`, `test-router.js`, `test_arcgis2.cjs`, `test_arcgis3.cjs`, `test_cct.js`, `test_endpoints.cjs`, `test_endpoints.js`, `test_route.cjs`, `test_route.js`, `test_turf.js`, `update_task.js`.

---

## Conclusion & Verification Criteria

All builds now pass with zero TypeScript compilation errors. Regression testing should be executed to confirm stability across spatial computation, valuation rolls, and GIS map layers.
