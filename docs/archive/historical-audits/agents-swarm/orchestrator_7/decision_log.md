<!--
FILE: docs/archive/historical-audits/agents-swarm/orchestrator_7/decision_log.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Decision Log — CapeWise GIS MVP Orchestration

## DECISION-01: Canonical Layer ID Deduplication & Alias Migration
- **Context**: On mounting `/app/map`, React reported `Encountered two children with the same key, erf_boundaries` and `zoning_dms` inside `SortableActiveLayerItem` in `LayerPanel.tsx`.
- **Root Cause**: `getSavedMapSessionState()` and `useMapSessionPersistence` persisted and loaded un-deduplicated active layers where legacy aliases (`wcgp-cadastre-vector`, `wcgp-zoning`) coexisted with canonical IDs (`erf_boundaries`, `zoning_dms`).
- **Resolution**:
  - Exported `migrateLegacyLayerId` from `src/hooks/useMapSessionPersistence.ts` and wrapped `activeLayers` in `Array.from(new Set(...))` both upon loading from localStorage and saving to localStorage.
  - Hardened `MapPage.tsx` state initializer and `setActiveLayers` to enforce alias migration and uniqueness.
  - Wrapped `SortableContext` items and child mapping in `LayerPanel.tsx` in `Array.from(new Set(activeLayers.map(resolveCanonicalId)))`.
- **Level**: L0 (autonomous bug fix).
- **Result**: Zero duplicate key warnings, zero console errors on `/app/map`.

## DECISION-02: Direct Root Aliases for Admin Routes
- **Context**: Direct navigation to `/admin-dashboard`, `/admin-tenants`, etc., was redirected to `/` via the catch-all `*` route, whereas the internal paths are located under `/app/admin-*`.
- **Resolution**:
  - Added direct redirect routes in `src/App.tsx`:
    - `/admin-dashboard` -> `/app/admin-dashboard`
    - `/admin-tenants` -> `/app/admin-tenants`
    - `/admin-users` -> `/app/admin-users`
    - `/admin-roles` -> `/app/admin-roles`
    - `/admin-impersonation-logs` -> `/app/admin-impersonation-logs`
- **Level**: L0/L1 (non-breaking route aliases).
- **Result**: Seamless direct navigation to all admin routes across browser audits and external links.

## DECISION-03: Deep Property Dossier Comparison Hardening
- **Context**: In `LiveCompareColumn.tsx`, the "Market" and "Context" cards were displaying static placeholder strings ("No market data connected yet", "Context data not loaded").
- **Resolution**:
  - Integrated `SpatialComputationService.calculateValuation` into `LiveCompareColumn.tsx`.
  - When live cadastre records are loaded, the card dynamically calculates and displays:
    - Official Municipal Valuation (GV2025)
    - Monthly Municipal Rates (ZAR) incorporating statutory residential rebates and commercial rate factors
    - Total Utility + Rates Estimate (water, electricity grid, refuse charges)
    - Accurate Suburb / Allotment and EPSG:4326 spatial coordinates.
- **Level**: L0 (MVP gap discovery & continuous improvement).
- **Result**: Deep, rich property comparison dossier fully connected to municipal calculations.
