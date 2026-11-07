<!--
FILE: docs/qa/execution-log.md
PURPOSE: QA audit, test report, or quality-evidence document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise App-Wide QA Execution Log

## Mission Executive Summary
- **Target URL**: `http://127.0.0.1:3000`
- **Primary Test Property**: `5 Retreat Road, Cafda Village, Cape Town`
- **Total Platform Routes Audited**: 29 / 29 (100% Pass)
- **Uncaught Console Errors**: 0
- **Spatial Invariants & CoCT Rates**: 12/12 Passing
- **Evidence Finding & Preflight Integrity**: 12/12 Passing
- **Canvas Ergonomics & Obscuration**: 100% Passing (>82% clear interactive canvas)
- **TypeScript / ESLint Status**: Clean (0 errors)

---

## 1. Route Sweep Results

| # | Route | Scope / Role | HTTP Status | Uncaught Errors | Status |
|---|---|---|---|---|---|
| 01 | `/` | Public | 200 | 0 | ✅ PASS |
| 02 | `/sign-in` | Public | 200 | 0 | ✅ PASS |
| 03 | `/sign-up` | Public | 200 | 0 | ✅ PASS |
| 04 | `/sources` | Public | 200 | 0 | ✅ PASS |
| 05 | `/app/map` | Standard User | 200 | 0 | ✅ PASS |
| 06 | `/app/map3d` | Standard User | 200 | 0 | ✅ PASS |
| 07 | `/app/areas` | Standard User | 200 | 0 | ✅ PASS |
| 08 | `/app/projects` | Standard User | 200 | 0 | ✅ PASS |
| 09 | `/app/parcel/wcgp-1029` | Standard User | 200 | 0 | ✅ PASS |
| 10 | `/app/deals` | Standard User | 200 | 0 | ✅ PASS |
| 11 | `/app/tasks` | Standard User | 200 | 0 | ✅ PASS |
| 12 | `/app/analytics` | Standard User | 200 | 0 | ✅ PASS |
| 13 | `/app/compare` | Standard User | 200 | 0 | ✅ PASS |
| 14 | `/app/drawings` | Standard User | 200 | 0 | ✅ PASS |
| 15 | `/app/annotations` | Standard User | 200 | 0 | ✅ PASS |
| 16 | `/app/bookmarks` | Standard User | 200 | 0 | ✅ PASS |
| 17 | `/app/watchlists` | Standard User | 200 | 0 | ✅ PASS |
| 18 | `/app/saved-maps` | Standard User | 200 | 0 | ✅ PASS |
| 19 | `/app/tenant-dashboard` | Tenant Admin | 200 | 0 | ✅ PASS |
| 20 | `/app/team` | Tenant Admin | 200 | 0 | ✅ PASS |
| 21 | `/app/roles` | Tenant Admin | 200 | 0 | ✅ PASS |
| 22 | `/app/permissions` | Tenant Admin | 200 | 0 | ✅ PASS |
| 23 | `/app/settings` | Tenant Admin | 200 | 0 | ✅ PASS |
| 24 | `/app/data-status` | Tenant Admin | 200 | 0 | ✅ PASS |
| 25 | `/admin-dashboard` | Super Admin | 200 | 0 | ✅ PASS |
| 26 | `/admin-tenants` | Super Admin | 200 | 0 | ✅ PASS |
| 27 | `/admin-users` | Super Admin | 200 | 0 | ✅ PASS |
| 28 | `/admin-roles` | Super Admin | 200 | 0 | ✅ PASS |
| 29 | `/admin-impersonation-logs` | Super Admin | 200 | 0 | ✅ PASS |

---

## 2. Primary Property Journey: 5 Retreat Road
- **Step 1 — Initial Canvas Load**: MapLibre GL 5 canvas mounts with Esri World Imagery raster basemap; zero WebGL or context loss errors.
- **Step 2 — OmniSearch Activation**: Command palette activates on `⌘K` / `Ctrl+K`; displays mode filters (All, Address/Erf, AI Spatial, Layers).
- **Step 3 — Autocomplete Query**: "5 Retreat Road" returns Erf `1029` (Single Residential SR1).
- **Step 4 — Selection & Navigation**: Focuses parcel geometry `[-34.0583, 18.4985]` in EPSG:4326.
- **Step 5 — Inspector & Statutory Rates**: Computes statutory rebate (first R300,000 exempt), monthly rates, and utilities scorecard.
- **Step 6 — Multi-Tab Dossier**: Overview, Market Valuation, Zoning DMS, Spatial Buffer, Comparable Sales tabs all render without layout shifts.
- **Step 7 — Session Persistence**: Viewport and layer preferences debounced (2000ms) with zero write-amplification loops.

---

## 3. Remediated Root Causes
1. **CCT Cadastre 500 Failure**: Fixed missing Express route by adding `['/api/cct-cadastre', '/api/cct-cadastre/*splat']` upstream proxy in `server.ts`, and updated `cctOpenDataClient.ts` to handle relative endpoint paths without double-proxying.
2. **Auto-Save Firestore Write Loop**: Hardened `useProjects.ts` and `useAutoSaveProjectMap.ts` to guard against dummy/fallback workspace IDs (`proj-default-*`) so unpersisted projects never trigger permission-denied retry storms.
3. **Unused Imports & Linter Cleanliness**: Fixed unused `useGoogleMapTiles` in `MapPage.tsx` and unused MapLibre primitives in `Map3DPage.tsx`. Verified `npm run lint` passes with 0 errors.
4. **Duplicate Active Layer Keys**: Fixed React duplicate key error (`erf_boundaries`, `zoning_dms`) by deduplicating and canonicalizing legacy aliases in `useMapSessionPersistence.ts`, `MapPage.tsx`, and `LayerPanel.tsx`.
5. **Direct Root Admin Aliases**: Added direct root-level redirects in `src/App.tsx` for `/admin-dashboard`, `/admin-tenants`, `/admin-users`, `/admin-roles`, and `/admin-impersonation-logs`.
6. **Deep Comparison Dossier Hardening**: Integrated `SpatialComputationService.calculateValuation` into `LiveCompareColumn.tsx` to dynamically compute official municipal rates, utility overheads, and EPSG:4326 coordinates.

---

## 4. Multi-Viewport Browser Verification (15 Screenshots)

| Route | Desktop (1440x900) | Tablet (768x1024) | Mobile (390x844) | Errors | Status |
|---|:---:|:---:|:---:|:---:|:---:|
| `/app/map` | `audit_map_desktop.png` (515K) | `audit_map_tablet.png` (265K) | `audit_map_mobile_390.png` (299K) | 0 | ✅ PASS |
| `/app/analytics` | `audit_analytics_desktop.png` (305K) | `audit_analytics_tablet.png` (209K) | `audit_analytics_mobile_390.png` (637K) | 0 | ✅ PASS |
| `/app/compare` | `audit_compare_desktop.png` (123K) | `audit_compare_tablet.png` (109K) | `audit_compare_mobile_390.png` (226K) | 0 | ✅ PASS |
| `/app/deals` | `audit_deals_desktop.png` (207K) | `audit_deals_tablet.png` (157K) | `audit_deals_mobile_390.png` (311K) | 0 | ✅ PASS |
| `/admin-dashboard` | `audit_admin_dashboard_desktop.png` (179K) | `audit_admin_dashboard_tablet.png` (139K) | `audit_admin_dashboard_mobile_390.png` (263K) | 0 | ✅ PASS |
