<!--
FILE: docs/archive/historical-audits/agents-swarm/orchestrator_7/qa_execution_log.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise App-Wide QA Execution Log — Multi-Viewport Verification

## Mission Executive Summary
- **Target URL**: `http://127.0.0.1:3000`
- **Primary Routes Audited**: `/app/map`, `/app/analytics`, `/app/compare`, `/app/deals`, `/admin-dashboard`
- **Audited Viewports**:
  - Desktop: 1440x900
  - Tablet: 768x1024
  - Mobile: 390x844 (Mobile 390px with touch emulation)
- **Uncaught Console Errors**: 0 across all audited routes
- **Unhandled Promise Rejections**: 0 across all audited routes
- **Lighthouse Scores (Snapshot mode, Desktop)**:
  - Accessibility: 100 / 100
  - Best Practices: 100 / 100
  - SEO: 100 / 100
  - Agentic Browsing: 100 / 100
- **Spatial Invariants (EPSG:4326/EPSG:3857, Null-Island rejection)**: 100% Passing (12/12 test assertions)
- **Statutory Municipal Valuation & Rates**: 100% Passing (12/12 test assertions)
- **TypeScript / ESLint Status**: Clean (0 errors, 0 warnings)

---

## 1. Multi-Viewport Route Audit Results

| Route | Desktop (1440x900) | Tablet (768x1024) | Mobile (390x844) | Console Errors | Unhandled Rejections | Status |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `/app/map` | ✅ PASS (515K) | ✅ PASS (265K) | ✅ PASS (299K) | 0 | 0 | ✅ PASS |
| `/app/analytics` | ✅ PASS (305K) | ✅ PASS (209K) | ✅ PASS (637K) | 0 | 0 | ✅ PASS |
| `/app/compare` | ✅ PASS (123K) | ✅ PASS (109K) | ✅ PASS (226K) | 0 | 0 | ✅ PASS |
| `/app/deals` | ✅ PASS (207K) | ✅ PASS (157K) | ✅ PASS (311K) | 0 | 0 | ✅ PASS |
| `/admin-dashboard` | ✅ PASS (179K) | ✅ PASS (139K) | ✅ PASS (263K) | 0 | 0 | ✅ PASS |

---

## 2. Visual Artifacts Register (`artifacts/screenshots/`)

| Screenshot File | Viewport | Route | Description |
| :--- | :---: | :---: | :--- |
| `audit_map_desktop.png` | 1440x900 | `/app/map` | MapLibre canvas with layer panel, HUD, and vector sources |
| `audit_map_tablet.png` | 768x1024 | `/app/map` | Tablet responsive layout with drawer and FAB |
| `audit_map_mobile_390.png` | 390x844 | `/app/map` | Mobile 390px view with touch-optimized controls |
| `audit_analytics_desktop.png` | 1440x900 | `/app/analytics` | Municipal analytics dashboard with region selector |
| `audit_analytics_tablet.png` | 768x1024 | `/app/analytics` | Tablet grid layout for analytical KPI cards |
| `audit_analytics_mobile_390.png` | 390x844 | `/app/analytics` | Mobile responsive stacked analytics panels |
| `audit_compare_desktop.png` | 1440x900 | `/app/compare` | Multi-column property dossier comparison with live rates |
| `audit_compare_tablet.png` | 768x1024 | `/app/compare` | Tablet scrollable comparison columns |
| `audit_compare_mobile_390.png` | 390x844 | `/app/compare` | Mobile card-based comparison views |
| `audit_deals_desktop.png` | 1440x900 | `/app/deals` | 10-stage Kanban property deal pipeline |
| `audit_deals_tablet.png` | 768x1024 | `/app/deals` | Tablet Kanban board with draggable cards |
| `audit_deals_mobile_390.png` | 390x844 | `/app/deals` | Mobile Kanban/list pipeline view |
| `audit_admin_dashboard_desktop.png` | 1440x900 | `/admin-dashboard` | SuperAdmin dashboard with tenant telemetry & metrics |
| `audit_admin_dashboard_tablet.png` | 768x1024 | `/admin-dashboard` | Tablet SuperAdmin dashboard view |
| `audit_admin_dashboard_mobile_390.png` | 390x844 | `/admin-dashboard` | Mobile SuperAdmin dashboard responsive layout |

---

## 3. Remediations & Hardening Summary
1. **Deduplicated Active Layer Keys**: Eliminated React warning `Encountered two children with the same key, erf_boundaries / zoning_dms` by canonicalizing aliases and deduplicating layer arrays in `useMapSessionPersistence.ts`, `MapPage.tsx`, and `LayerPanel.tsx`.
2. **Admin Route Aliases**: Added direct root-level redirects in `src/App.tsx` (`/admin-dashboard`, `/admin-tenants`, `/admin-users`, `/admin-roles`, `/admin-impersonation-logs`) to prevent catch-all landing redirects.
3. **Deep Property Dossier Comparisons**: Enriched `LiveCompareColumn.tsx` to dynamically compute and display City of Cape Town statutory municipal rates, utility overheads, and EPSG:4326 coordinates.
