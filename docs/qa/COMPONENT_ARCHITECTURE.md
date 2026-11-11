<!--
FILE: docs/qa/COMPONENT_ARCHITECTURE.md
PURPOSE: Source-backed review of selected map/workspace components, provider boundaries, lazy loading, and testability.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES:
  - 2026-11-02: Records static architecture findings for the map drawer, property workspace, panel layout, search palette, and MapPage orchestration; runtime behavior is explicitly unverified.
-->

# Component Architecture Audit

**Review date:** 2026-11-02  
**Method:** static inspection of current source and test-file inventory only. No source/test edits or tests were run.  
**Evidence labels:** `SOURCE FACT` is directly visible in code; `RISK TO VERIFY` is a plausible behavior inferred from that code, not a reproduced runtime failure.

## Scope and size

| Component | Current file size | Primary role |
|---|---:|---|
| `RightDetailDrawer` | 2,350 lines | Parcel detail/analysis drawer; local tab/form state, service calculations, query hooks and analytics views |
| `PropertyWorkspacePanel` | 2,617 lines | Parcel workspace/CRM surface; local relational data, Google Workspace integrations, exports and action state |
| `WorkspacePanelLayout` | 1,012 lines | Responsive map/panel composition, persisted resizable groups, panel state synchronization and map-resize dispatch |
| `OmniSearchPalette` | 1,398 lines | App-wide command/search modal combining offline cadastre, Algolia, Places, ERF suggestions, layers and AI queries |
| `MapPage` | 7,407 lines | Map route composition and orchestration for map, selection, layers, overlay state, drawers, dialogs and spatial workflows |

## Component boundaries and findings

### `RightDetailDrawer`

**SOURCE FACT:** The map page lazy-loads this subtree and gates its first mount with `drawerMounted`; the local comment estimates the drawer plus chart/PDF graph at about 680 KB. The latch becomes true after opening and remains true ([MapPage.tsx:1378-1386](../../src/pages/app/MapPage.tsx)); the subtree is wrapped in a nearby `Suspense` fallback ([MapPage.tsx:7128-7169](../../src/pages/app/MapPage.tsx)). `RightDetailDrawer` then returns `null` when closed and routes multi-parcel selection to a separate summary branch ([RightDetailDrawer.tsx:2308-2349](../../src/components/map/RightDetailDrawer.tsx)).

**SOURCE FACT:** The drawer content consumes annotations, projects, compare state, deals, rental estimate, property risk, transaction anomalies, market segments and price forecast hooks, alongside synchronous valuation/zoning/risk computations ([RightDetailDrawer.tsx:329-365](../../src/components/map/RightDetailDrawer.tsx), [RightDetailDrawer.tsx:397-435](../../src/components/map/RightDetailDrawer.tsx), [RightDetailDrawer.tsx:437-555](../../src/components/map/RightDetailDrawer.tsx)). It wraps the main analytics content in `DrawerErrorBoundary`, has a retry action, and nests a `Suspense` boundary for `SiteAssemblyStudio` ([RightDetailDrawer.tsx:267-292](../../src/components/map/RightDetailDrawer.tsx), [RightDetailDrawer.tsx:763-765](../../src/components/map/RightDetailDrawer.tsx), [RightDetailDrawer.tsx:1760-1772](../../src/components/map/RightDetailDrawer.tsx)). The elevation request uses primitive coordinate dependencies and an `isCancelled` guard before setting state ([RightDetailDrawer.tsx:352-395](../../src/components/map/RightDetailDrawer.tsx)).

**RISK TO VERIFY:** Only `SiteAssemblyStudio` is explicitly lazy inside this file; the many other drawer modules are static imports. Closing the drawer unmounts its component because of the early return, so its local analytics/form state is reset on close even though MapPage's externally controlled `rightDrawerTab` remains. The `drawerMounted` latch retains the already-loaded chunk; it does not preserve the drawer component instance. That differs from the adjacent comment's broad wording that the latch “keeps drawer state” ([MapPage.tsx:1379-1386](../../src/pages/app/MapPage.tsx), [MapPage.tsx:7143-7165](../../src/pages/app/MapPage.tsx), [RightDetailDrawer.tsx:2308-2349](../../src/components/map/RightDetailDrawer.tsx)). No open/close interaction test was run to assess the user impact.

### `PropertyWorkspacePanel`

**SOURCE FACT:** This 2,617-line component accepts a parcel/valuation/risk bundle and owns many independent local states for relational records, forms, Google contacts/chat, Drive/Sheets/Docs/Slides/Meet/Calendar/Tasks/Gmail actions, action success/errors and loading ([PropertyWorkspacePanel.tsx:87-137](../../src/components/workspace/PropertyWorkspacePanel.tsx), [PropertyWorkspacePanel.tsx:352-379](../../src/components/workspace/PropertyWorkspacePanel.tsx)). It is mounted by `ParcelDetailPage` ([ParcelDetailPage.tsx:76](../../src/pages/app/ParcelDetailPage.tsx), [ParcelDetailPage.tsx:725](../../src/pages/app/ParcelDetailPage.tsx)). It combines first-party `/api/db/*` calls with direct Google API fetches, including create/send operations ([PropertyWorkspacePanel.tsx:138-158](../../src/components/workspace/PropertyWorkspacePanel.tsx), [PropertyWorkspacePanel.tsx:479-537](../../src/components/workspace/PropertyWorkspacePanel.tsx), [PropertyWorkspacePanel.tsx:1131-1200](../../src/components/workspace/PropertyWorkspacePanel.tsx), [PropertyWorkspacePanel.tsx:1248-1335](../../src/components/workspace/PropertyWorkspacePanel.tsx)).

**SOURCE FACT — loading-state defect candidate:** `fetchDbData()` sets `isLoadingDbData(true)` at entry, but its `finally` calls `setLoadingAction(null)` and does not set `isLoadingDbData(false)` ([PropertyWorkspacePanel.tsx:160-190](../../src/components/workspace/PropertyWorkspacePanel.tsx)). The component initializes `isLoadingDbData` to false at line 120. This makes the DB-specific loading flag appear to remain true after a successful fetch unless another path changes it. This is a source-level control-flow finding; its visible rendering effect was not tested.

**RISK TO VERIFY:** The parcel effect depends on the entire `parcel` object and calls the non-memoized `fetchDbData()` sequentially for notes, observations and leads; there is no cancellation or request-generation check ([PropertyWorkspacePanel.tsx:160-196](../../src/components/workspace/PropertyWorkspacePanel.tsx)). A parcel switch while requests are in flight could allow old data to land after newer data, and equivalent parcel objects with new identity may refetch unnecessarily. The effect also closes over `user` without listing it as a dependency. Race behavior was not reproduced.

### `WorkspacePanelLayout`

**SOURCE FACT:** The layout adapts between mobile/tablet slide-over sheets and a desktop resizable panel group at 1024 px ([WorkspacePanelLayout.tsx:408-410](../../src/components/layout/WorkspacePanelLayout.tsx), [WorkspacePanelLayout.tsx:629-710](../../src/components/layout/WorkspacePanelLayout.tsx), [WorkspacePanelLayout.tsx:716-725](../../src/components/layout/WorkspacePanelLayout.tsx)). It normalizes persisted cookie/localStorage panel layouts, supports legacy formats, and caches reads for five seconds ([WorkspacePanelLayout.tsx:135-146](../../src/components/layout/WorkspacePanelLayout.tsx), [WorkspacePanelLayout.tsx:148-169](../../src/components/layout/WorkspacePanelLayout.tsx), [WorkspacePanelLayout.tsx:175-245](../../src/components/layout/WorkspacePanelLayout.tsx)). It uses two persisted layout IDs for the tri-panel and legacy layout variants ([WorkspacePanelLayout.tsx:453-462](../../src/components/layout/WorkspacePanelLayout.tsx)). It listens to pointer and breakpoint events with cleanup, and coalesces map resizes through a throttled custom event ([WorkspacePanelLayout.tsx:300-309](../../src/components/layout/WorkspacePanelLayout.tsx), [WorkspacePanelLayout.tsx:464-518](../../src/components/layout/WorkspacePanelLayout.tsx)).

**RISK TO VERIFY:** Multiple controlled layout effects call panel imperative handles and issue map resize events; a 50 ms delayed collapse is used for the detail panel ([WorkspacePanelLayout.tsx:520-547](../../src/components/layout/WorkspacePanelLayout.tsx)). Source shows cleanup for that effect timer and the layout's stored timer, but the module-level resize helper also schedules an animation frame plus trailing timeout ([WorkspacePanelLayout.tsx:117-133](../../src/components/layout/WorkspacePanelLayout.tsx), [WorkspacePanelLayout.tsx:467-475](../../src/components/layout/WorkspacePanelLayout.tsx)). Stress dragging, breakpoint changes, and unmount during the resize tail were not profiled.

### `OmniSearchPalette`

**SOURCE FACT:** This app-shell component is mounted via `AppLayout`, while `App.tsx` keeps `AppLayout` and its Algolia/Firebase-AI/Turf dependency chain out of the eager landing chunk ([App.tsx:86-90](../../src/App.tsx), [AppLayout.tsx:92-103](../../src/layouts/AppLayout.tsx)). It combines offline cadastre lookup, tenant-filtered Algolia with proxy fallback, Places autocomplete, ERF suggestions, layer search and AI spatial query; the cache key contains filter mode, tenant ID and normalized query, and the cache is capped at 100 entries ([OmniSearchPalette.tsx:287-340](../../src/components/search/OmniSearchPalette.tsx), [OmniSearchPalette.tsx:342-455](../../src/components/search/OmniSearchPalette.tsx), [OmniSearchPalette.tsx:457-539](../../src/components/search/OmniSearchPalette.tsx)). The modal is portaled and marked as an overlay lock ([OmniSearchPalette.tsx:935-947](../../src/components/search/OmniSearchPalette.tsx)). Its global key listener is removed during effect cleanup ([OmniSearchPalette.tsx:212-224](../../src/components/search/OmniSearchPalette.tsx)).

**RISK TO VERIFY:** The offline cadastre promise uses a cancellation flag, but the debounced Algolia and Places effects only clear pending timers; they do not abort in-flight requests or guard responses by query/tenant generation ([OmniSearchPalette.tsx:298-340](../../src/components/search/OmniSearchPalette.tsx), [OmniSearchPalette.tsx:363-455](../../src/components/search/OmniSearchPalette.tsx), [OmniSearchPalette.tsx:459-519](../../src/components/search/OmniSearchPalette.tsx)). `lastQueryRef` is keyed only by query text, while the cache is tenant-aware; results state is not explicitly cleared when `tenantId` changes. An older request or a same-query tenant switch could therefore leave stale results visible. This is a static race/isolation risk, not a confirmed cross-tenant disclosure; verify with delayed responses and two test tenants before any severity decision.

## `MapPage` orchestration and error boundaries

`MapPage` is a 7,407-line route component that passes large, callback-rich content trees into `WorkspacePanelLayout` ([MapPage.tsx:4127-4150](../../src/pages/app/MapPage.tsx), [MapPage.tsx:7128-7175](../../src/pages/app/MapPage.tsx)). It coordinates the lazy detail drawer and many route-local states. Its drawer chunk is gated until first open, while the module remains loaded after that open ([MapPage.tsx:1379-1386](../../src/pages/app/MapPage.tsx)). The parent resize event listener and several debounced preference writes have cleanup functions ([MapPage.tsx:2202-2211](../../src/pages/app/MapPage.tsx), [MapPage.tsx:2482-2497](../../src/pages/app/MapPage.tsx), [MapPage.tsx:2605-2687](../../src/pages/app/MapPage.tsx)).

`main.tsx` wraps the whole application in a root `ErrorBoundary` that reports to Sentry and offers a full-page reload recovery. Drawer analytics have a more local retry boundary; `Suspense` fallbacks cover route modules and map/drawer chunks ([main.tsx:96-146](../../src/main.tsx), [main.tsx:199-205](../../src/main.tsx), [App.tsx:200-214](../../src/App.tsx), [MapPage.tsx:7131-7169](../../src/pages/app/MapPage.tsx)). The root error boundary's recovery is page reload rather than subtree reset, and network failures in ordinary effects still need component-level handling.

## Testability and verification status

- No direct test file matching `RightDetailDrawer`, `PropertyWorkspacePanel`, `WorkspacePanelLayout`, or `OmniSearchPalette` was found. The single page-scoped MapPage test is `MapPageEagerImports.test.tsx`; its name and assertions cover deferred imports/geometry contracts rather than full map-page behavior ([src/pages/app/__tests__/MapPageEagerImports.test.tsx](../../src/pages/app/__tests__/MapPageEagerImports.test.tsx)).
- Tests were **NOT RUN**. This document does not claim a reproduced stale-search race, drawer-state reset impact, resize issue, or loading indicator behavior.
- Useful focused checks after test fixtures exist: delayed out-of-order Algolia/Places responses across query and tenant changes; parcel A→B request overlap and loader reset; drawer close/reopen preservation contract; panel breakpoint/drag/unmount cleanup; overlay toolbar/store/local state synchronization.

## Summary

The architecture has deliberate boundaries—route lazy loading, a single profile snapshot provider, an external overlay store, panel resize cleanup, local-first map search, and local drawer error recovery. The main maintainability pressure is concentrated in several multi-thousand-line orchestration components. The highest-confidence follow-up items are the `isLoadingDbData` reset path, consistency between `MapPage` local overlay state and `overlayRegistryStore`, and request ordering in async search and parcel data flows. These require focused interaction tests before assigning runtime impact.
