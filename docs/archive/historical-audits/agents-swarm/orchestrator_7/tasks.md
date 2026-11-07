<!--
FILE: docs/archive/historical-audits/agents-swarm/orchestrator_7/tasks.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise GIS — Verification & Task Register (Orchestrator 7)

## Workstream 1: Autonomous Multi-Viewport Browser Audits
- [x] **TASK-01A**: Chrome DevTools audits on primary route `/app/map`
  - **Evidence**: Desktop (1440x900), Tablet (768x1024), Mobile (390x844) viewports audited.
  - **Screenshots**: `audit_map_desktop.png`, `audit_map_tablet.png`, `audit_map_mobile_390.png`.
  - **Console Errors**: 0.
  - **Status**: VERIFIED & PASS
- [x] **TASK-01B**: Chrome DevTools audits on primary route `/app/analytics`
  - **Evidence**: Desktop, Tablet, Mobile 390px viewports audited.
  - **Screenshots**: `audit_analytics_desktop.png`, `audit_analytics_tablet.png`, `audit_analytics_mobile_390.png`.
  - **Console Errors**: 0.
  - **Status**: VERIFIED & PASS
- [x] **TASK-01C**: Chrome DevTools audits on primary route `/app/compare`
  - **Evidence**: Desktop, Tablet, Mobile 390px viewports audited.
  - **Screenshots**: `audit_compare_desktop.png`, `audit_compare_tablet.png`, `audit_compare_mobile_390.png`.
  - **Console Errors**: 0.
  - **Status**: VERIFIED & PASS
- [x] **TASK-01D**: Chrome DevTools audits on primary route `/app/deals`
  - **Evidence**: Desktop, Tablet, Mobile 390px viewports audited.
  - **Screenshots**: `audit_deals_desktop.png`, `audit_deals_tablet.png`, `audit_deals_mobile_390.png`.
  - **Console Errors**: 0.
  - **Status**: VERIFIED & PASS
- [x] **TASK-01E**: Chrome DevTools audits on primary route `/admin-dashboard`
  - **Evidence**: Direct root alias added in `src/App.tsx`; Desktop, Tablet, Mobile 390px viewports audited.
  - **Screenshots**: `audit_admin_dashboard_desktop.png`, `audit_admin_dashboard_tablet.png`, `audit_admin_dashboard_mobile_390.png`.
  - **Console Errors**: 0.
  - **Status**: VERIFIED & PASS

## Workstream 2: GIS Invariants & Spatial Computation Hardening
- [x] **TASK-02A**: Deduplicate active layers across storage and render tree
  - **Evidence**: `migrateLegacyLayerId` exported in `useMapSessionPersistence.ts`, `MapPage.tsx` active layers initialization & setter hardened, `LayerPanel.tsx` SortableContext deduplicated.
  - **Status**: FIXED & VERIFIED
- [x] **TASK-02B**: Automated GIS & Valuation Invariants Suite
  - **Evidence**: `scripts/test_gis_valuation_invariants.ts`: 12/12 passed (EPSG:4326/3857, Turf Null-Island [0,0] rejection, CoCT R300k rebate, commercial rate factors).
  - **Status**: VERIFIED & PASS
- [x] **TASK-02C**: Evidence Finding Preflight & Provenance Integrity
  - **Evidence**: `scripts/test_evidence_finding_preflight.ts`: 12/12 passed (SHA-256 sealing, tamper detection).
  - **Status**: VERIFIED & PASS
- [x] **TASK-02D**: Strategic Planning Services Suite (10 Services)
  - **Evidence**: `scripts/test-planning-services.ts`: 31/31 passed.
  - **Status**: VERIFIED & PASS

## Workstream 3: MVP Gap Discovery & Continuous Improvement
- [x] **TASK-03A**: Deep Property Dossier Comparisons
  - **Evidence**: Enriched `LiveCompareColumn.tsx` to compute statutory property rates and display EPSG:4326 coordinates.
  - **Status**: FIXED & VERIFIED
- [x] **TASK-03B**: Direct Root Admin Route Aliases
  - **Evidence**: Configured redirects in `src/App.tsx` for `/admin-dashboard` and related admin suites.
  - **Status**: FIXED & VERIFIED

## Workstream 4: Quality & Compliance Verification
- [x] **TASK-04A**: TypeScript clean typecheck (`npx tsc --noEmit`) ➔ 0 errors
- [x] **TASK-04B**: ESLint clean linting (`npx eslint "src/" --quiet`) ➔ 0 errors
- [x] **TASK-04C**: Lighthouse accessibility audit ➔ 100/100 score
- [x] **TASK-04D**: Mandatory file documentation headers verified on all edited source files per AGENTS.md Section 10.
