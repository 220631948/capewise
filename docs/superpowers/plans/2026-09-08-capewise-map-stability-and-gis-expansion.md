<!--
FILE: docs/superpowers/plans/2026-09-08-capewise-map-stability-and-gis-expansion.md
PURPOSE: Superpowers campaign spec, plan, or state document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Implementation Plan: CapeWise Map Stability & GIS Expansion (2026-09-08)

## 1. Goal
Permanently diagnose and eliminate the recurring `/app/map` reload, remount, refresh, reset, reinitialization, navigation, authentication, state, polling, subscription, or MapLibre lifecycle loop.
Subsequently, execute secondary enhancements:
- Responsive, non-obstructive Map UX (collapsible legend, left panel, drawers, dialogs, >=44px touch targets, a11y).
- Google Places & Street View integration for property/ERF coordinates with coverage detection.
- Authoritative Western Cape cadastral expansion via bounded BBOX / vector tiling.
- Complete demo data audit, replacement with source-backed feeds, or explicit `UNAVAILABLE` classification.

---

## 2. Current State & Forensic Findings
1. **Route Guard Interception**: In `src/App.tsx`, `<Route path="/app" element={<TenantAuthGuard><AppLayout /></TenantAuthGuard>}>` trapped `/app/map`. Unauthenticated visitors or probes visiting `http://127.0.0.1:3000/app/map` were immediately bounced to `/sign-in` with `Navigate replace`.
2. **Listener & Timeout Fanout in `useProfile`**: `useProfile()` is consumed by 36 components. Each callsite independently invoked `useState`, an `onSnapshot` listener to `user_profiles/{uid}`, and a 2500ms fallback `setTimeout`. When the fallback fired, 36 independent state updates rippled across the component tree.
3. **Vite Polling & Full Page Reloads**: `vite.config.ts` configured `usePolling: true, interval: 1000` without ignoring markdown files, scripts, or non-source directories (`docs/**`, `scripts/**`, `.agents/**`). Writes to these directories triggered Vite `page reload` events.
4. **MapLibre Style Invalidation**: `MapPage.tsx` passed an unmemoized `terrain` object to `<Map>` and lacked a synchronization barrier between `setStyle` and dynamic child `<Source>` mounts, causing style diff errors.
5. **Context Churn in `EnvironmentalContext` & `ConnectionHealthContext`**: Both providers passed unmemoized object literals as context values, triggering re-renders down the hierarchy on health polls and opacity syncs.

---

## 3. Architecture & Target State
1. **Public-First Route Hierarchy**:
   - `/app` routes are wrapped by `<AppLayout />`.
   - `/app/map` is mounted directly under `<AppLayout />` in public-guest mode.
   - Protected routes (`dashboard`, `planning`, `projects`, `admin-*`, `tenant-*`) are wrapped with `<RequireAuth><TenantAuthGuard>...</TenantAuthGuard></RequireAuth>`.
2. **Unified Profile State**:
   - Provide a shared `ProfileProvider` or memoized profile context so that all 36 consumers share a single subscription, reference, and state.
3. **Vite Watch Hardening**:
   - Limit watch scope strictly to `src/**` and `index.html`. Ignore `docs/**`, `scripts/**`, `.omg/**`, `.agents/**`, logs, and temporary files.
4. **MapLibre Stabilization**:
   - Memoize `terrain` and ensure all child `<Source>` and `<Layer>` components are gated strictly on `isMapReady`.
   - Debounce viewport updates to Firestore (`userPreferences`) with a 2000ms threshold and stable equality checks.

---

## 4. Task Graph & Milestones
- **T01 [M0]**: Workspace & capability discovery (Complete).
- **T02 [M1]**: Architectural clarification with user: Public-First with Hybrid Auth selected (Complete).
- **T03 [M2]**: Decouple `/app/map` from `TenantAuthGuard` in `src/App.tsx`.
- **T04 [M2]**: Consolidate `useProfile` into a single shared `ProfileProvider`.
- **T05 [M2]**: Harden Vite watcher in `vite.config.ts` and `server.ts` to prevent extraneous HMR reloads.
- **T06 [M3]**: Boot application on `http://127.0.0.1:3000/app/map` and verify stability for >=3x failure interval.
- **T07 [M4]**: Responsive Map UX audit: MapLegend, Left Panel, Drawer docking, and close/collapse actions.
- **T08 [M5]**: Google Places & Street View availability validation and integration.
- **T09 [M6]**: Western Cape cadastre source integration and BBOX pagination.
- **T10 [M7]**: Demo data audit, replacement, and provenance attribution.
- **T11 [M8]**: Verification suite: ESLint, TypeScript, Gitleaks, Lighthouse, git rebase & clean commits.

---

## 5. Risks & Mitigation
- **Risk**: Moving `/app/map` outside `TenantAuthGuard` might expose authenticated mutations to anonymous users.
  - **Mitigation**: Verify that actions like `saveMap`, `createDrawing`, `createAnnotation`, and `updatePreferences` check `user` and prompt for sign-in or no-op safely.
- **Risk**: MapLibre memory leaks if multiple map instances are created.
  - **Mitigation**: Enforce single instance lifecycle; keep `OverviewMiniMap` strictly isolated and memoized.
