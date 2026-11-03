<!--
FILE: docs/qa/STATE_MANAGEMENT_AUDIT.md
PURPOSE: Map the current React context/store/local state ownership and identify unverified race and tenant-scoping risks.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES:
  - 2026-11-02: Static audit of provider tree, Zustand/external stores, localStorage/Firestore persistence, and async component effects; no runtime claims are made.
-->

# State Management Audit

**Review date:** 2026-11-02  
**Method:** static source inspection only. No tests, browser interactions, source edits, or external account actions were performed.  
**Status language:** `SOURCE FACT` is directly visible; `RISK TO VERIFY` is an inference that requires a focused test or interaction trace.

## Ownership map

| State owner | Current responsibilities | Persistence / subscription | Main consumers |
|---|---|---|---|
| `AuthContext` | Firebase user, claims, auth-ready/loading, Google access token, role helpers | Firebase `onIdTokenChanged`; periodic claims refresh every 30 seconds; mirrors selected fields to Zustand | guards, app layout, property/search workflows |
| `ProfileProvider` (`useProfile.ts`) | `user_profiles/{uid}`, role flags, browse mode, profile updates | One Firestore `onSnapshot` per signed-in user; 2.5 s fallback timer; `capewise_browse_mode` in localStorage | map, navigation, workspace panels, drawers |
| `WorkspaceContext` | Active project, active tenant, project loading and export | `workspace_active_project_id` and `workspace_active_tenant_id` in localStorage; projects through `useProjects` | map and project/workspace flows |
| `ThemeProvider` | Theme class, system preference, map fullscreen | localStorage + Firestore profile sync + OS color-scheme listener; mirrors theme/fullscreen into Zustand | all layouts and map pages |
| `overlayRegistryStore` (Zustand) | Major overlays, primary/contextual tools, search state, buffer and modal states | In-memory singleton; no persistence in this store | Docked toolbar, overlay context, parts of MapPage |
| Other stores | `appStore` mirrors user/theme/fullscreen; `mapFilterStore` is a `useSyncExternalStore` singleton; `agentScratchpadStore` owns ephemeral GeoJSON | In-memory except app theme initialization/setter and separate component persistence | safeFirestore, theme/auth adapters, map filters, agent rail/map |
| Route/component state | Selected parcel, drawer open, layers, buffers, transient forms, async results, action statuses | React component lifetime; some preferences separately write to Firestore/localStorage | MapPage, RightDetailDrawer, search palette, PropertyWorkspacePanel |
| `WorkspacePanelLayout` adapter | Resizable panel layouts | Cookie + localStorage through `workspaceLayoutStorage`, 5 s synchronous-read cache | MapPage panel composition |

## Provider graph and boundaries

The root provider order is `MotionConfig → AuthProvider → ProfileProvider → WorkspaceProvider → ConnectionHealthProvider → CompareProvider → EnvironmentalProvider → ImpersonationProvider → ThemeProvider → OverlayRegistryProvider → Toaster → BrowserRouter → Suspense/Routes` ([App.tsx:200-214](../../src/App.tsx)). `ProfileProvider` is inside `AuthProvider`, matching its use of `useAuth`; workspace similarly depends on auth ([App.tsx:202-209](../../src/App.tsx), [WorkspaceContext.tsx:68-70](../../src/contexts/WorkspaceContext.tsx)).

`main.tsx` mounts `<App />` inside React StrictMode and one root error boundary. The root fallback catches render errors, reports them to Sentry, and offers a full reload ([main.tsx:96-146](../../src/main.tsx), [main.tsx:195-205](../../src/main.tsx)). Route code is under root Suspense; MapPage adds local boundaries for the map chunk and detail drawer, while RightDetailDrawer has its own analytics boundary ([App.tsx:212-214](../../src/App.tsx), [MapPage.tsx:7131-7169](../../src/pages/app/MapPage.tsx), [RightDetailDrawer.tsx:267-292](../../src/components/map/RightDetailDrawer.tsx)). These boundaries handle render/lazy failures; they do not automatically catch rejected promises in effects or event handlers.

## Store/state findings

### Auth and profile mirroring

`AuthContext` owns reactive `user`, `claims`, readiness/loading, and Google token state, then also calls `useAppStore.getState().setAuth()` on auth updates and periodic claim refreshes ([AuthContext.tsx:138-145](../../src/contexts/AuthContext.tsx), [AuthContext.tsx:310-329](../../src/contexts/AuthContext.tsx), [AuthContext.tsx:331-355](../../src/contexts/AuthContext.tsx)). `safeFirestore` reads the store imperatively as a fallback when `auth.currentUser` is absent ([safeFirestore.ts:68-99](../../src/lib/safeFirestore.ts)).

The profile provider is a single listener shared through context. It marks loading, attaches one `onSnapshot` keyed by `user?.uid`, resolves a 2.5 s fallback, and clears both timer and listener on cleanup ([useProfile.ts:101-164](../../src/contexts/useProfile.ts)). This is a deliberate centralization boundary. The auth and profile listeners remain separate because they serve different Firebase records/claims; runtime subscription counts were not measured here.

### Duplicate / overlapping store surfaces

- `src/store/appStore.ts` is the active Zustand store. `src/store/index.ts` defines a second, separately instantiated `useAppStore` with the same export name and different state shape; the second file itself says it is legacy and retained pending audit ([appStore.ts:73-106](../../src/store/appStore.ts), [store/index.ts:44-60](../../src/store/index.ts)). Repository search found imports from the explicit `@/store/appStore` path and no import of `@/store/index`; this is an unused duplicate API surface, not evidence of a runtime collision.
- Theme and map fullscreen are held both in `ThemeProvider` React state and Zustand state, with explicit synchronization on writes ([ThemeContext.tsx:87-97](../../src/contexts/ThemeContext.tsx), [ThemeContext.tsx:157-198](../../src/contexts/ThemeContext.tsx)). Auth user/loading similarly have context and store mirrors. This creates multiple representations that future changes must keep aligned; no observed drift was established.
- `overlayRegistryStore` is the canonical Zustand model for major overlay/tool/search state and encodes exclusivity transitions ([overlayRegistryStore.ts:153-205](../../src/store/overlayRegistryStore.ts), [overlayRegistryStore.ts:279-345](../../src/store/overlayRegistryStore.ts)). `OverlayRegistryContext` adapts some of that store into a context API ([OverlayRegistryContext.tsx:63-79](../../src/contexts/OverlayRegistryContext.tsx)).
- `mapFilterStore` is a separate plain module singleton adapted through `useSyncExternalStore`; its municipality list is static and its `try/catch` does not currently wrap a network request ([mapFilterStore.ts:42-107](../../src/store/mapFilterStore.ts)). This is not the same state mechanism as Zustand or React contexts.

### MapPage local state versus overlay store

**RISK TO VERIFY — high priority:** `MapPage` keeps local `drawerOpen`, `showBuffer`, and `showSpatialBuilder` values ([MapPage.tsx:1167-1189](../../src/pages/app/MapPage.tsx), [MapPage.tsx:3879](../../src/pages/app/MapPage.tsx)). It pushes `drawerOpen` changes into `overlayRegistryStore` through an effect, but this section selects setter functions rather than reading `activeMajorOverlay` back ([MapPage.tsx:1167-1177](../../src/pages/app/MapPage.tsx)). The same store independently owns `showBuffer` and `showSpatialBuilder` ([overlayRegistryStore.ts:117-127](../../src/store/overlayRegistryStore.ts), [overlayRegistryStore.ts:208-255](../../src/store/overlayRegistryStore.ts)).

`DockedHUDToolbar` reads and writes the store versions, but MapPage passes local versions to render the buffer and spatial builder ([DockedHUDToolbar.tsx:107-117](../../src/components/map/DockedHUDToolbar.tsx), [DockedHUDToolbar.tsx:122-155](../../src/components/map/DockedHUDToolbar.tsx), [MapPage.tsx:4760-4775](../../src/pages/app/MapPage.tsx)). The buffer toolbar also calls a parent callback that flips local state, so some user paths update both representations while other paths (for example RightDetailDrawer's `setShowBuffer`) update local state only ([RightDetailDrawer.tsx:1217](../../src/components/map/RightDetailDrawer.tsx), [MapPage.tsx:7151-7152](../../src/pages/app/MapPage.tsx)). The AI builder toolbar setter updates the store, while MapPage's visible builder conditional reads the local variable. This is a source-confirmed split ownership; whether it produces a visible mismatch depends on the interaction path and was **NOT RUN**.

Recommended boundary: select a single canonical owner for each cross-component overlay and derive all views from it; preserve local state only for private form/transient details. Verify toolbar ↔ drawer ↔ Escape ↔ mobile sheet paths before changing state ownership.

### Tenant and project persistence

`WorkspaceProvider` initializes active tenant and project from localStorage and persists subsequent changes ([WorkspaceContext.tsx:68-83](../../src/contexts/WorkspaceContext.tsx), [WorkspaceContext.tsx:138-141](../../src/contexts/WorkspaceContext.tsx)). On a user change it resets only its project-init guard ([WorkspaceContext.tsx:91-95](../../src/contexts/WorkspaceContext.tsx)); the active tenant state is not explicitly cleared there. **RISK TO VERIFY:** switching to another user/tenant in the same browser may temporarily retain the previous `workspace_active_tenant_id` until another path updates it. This is client UI state evidence only; the report does not claim a server authorization bypass. Test account A → sign out → account B in one browser and verify both the displayed tenant and all resulting queries.

Map preferences have a separate Firestore owner: MapPage syncs active layers, opacity, theme, basemap and viewport after a two-second debounce, and cancels each pending timer on dependency change/unmount ([MapPage.tsx:2482-2497](../../src/pages/app/MapPage.tsx), [MapPage.tsx:2605-2687](../../src/pages/app/MapPage.tsx)). The preferences hook and auth/tenant scope should be exercised together; a static pass cannot prove the remote document selected at runtime.

## Effects, races and async state

| Area | Source fact | Risk / verification needed |
|---|---|---|
| `PropertyWorkspacePanel` relational reads | Effect depends on `[parcel]`, runs three sequential reads, and has no cancellation/generation guard ([PropertyWorkspacePanel.tsx:160-196](../../src/components/workspace/PropertyWorkspacePanel.tsx)). | Parcel A response can race a later parcel B selection. `isLoadingDbData` is set true but the fetch `finally` clears `loadingAction`, not the DB loading flag ([PropertyWorkspacePanel.tsx:160-190](../../src/components/workspace/PropertyWorkspacePanel.tsx)). The apparent stuck-loader path is source-confirmed, but rendered behavior is **NOT RUN**. |
| `OmniSearchPalette` offline lookup | Uses `isCancelled` before publishing results ([OmniSearchPalette.tsx:287-340](../../src/components/search/OmniSearchPalette.tsx)). | Good local cancellation pattern; no runtime ordering test was run. |
| `OmniSearchPalette` Algolia/Places | Debounce timers are cleared, but fetch/search responses have no cancellation or query-generation check ([OmniSearchPalette.tsx:342-455](../../src/components/search/OmniSearchPalette.tsx), [OmniSearchPalette.tsx:457-519](../../src/components/search/OmniSearchPalette.tsx)). | Out-of-order response may overwrite newer results. The Algolia `lastQueryRef` ignores tenant ID even though cache keys include it ([OmniSearchPalette.tsx:357-367](../../src/components/search/OmniSearchPalette.tsx)); tenant-switch same-query behavior needs an isolated test. |
| Drawer elevation | `isCancelled` prevents late state updates after coordinate change/unmount ([RightDetailDrawer.tsx:352-395](../../src/components/map/RightDetailDrawer.tsx)). | Fetch is not aborted at transport level, but state updates are guarded. Runtime network cost was not measured. |
| Workspace panel layout | Media query and pointer listeners are removed; layout-owned timeout is cleared on unmount ([WorkspacePanelLayout.tsx:300-309](../../src/components/layout/WorkspacePanelLayout.tsx), [WorkspacePanelLayout.tsx:464-475](../../src/components/layout/WorkspacePanelLayout.tsx), [WorkspacePanelLayout.tsx:500-511](../../src/components/layout/WorkspacePanelLayout.tsx)). | Resize animation-frame/trailing-timeout helper is module-scoped; stress/unmount timing was not profiled ([WorkspacePanelLayout.tsx:117-133](../../src/components/layout/WorkspacePanelLayout.tsx)). |
| Auth and profile providers | Auth claims refresh interval is cleared on dependency change/unmount; profile snapshot and fallback timer are cleaned up ([AuthContext.tsx:331-355](../../src/contexts/AuthContext.tsx), [useProfile.ts:130-164](../../src/contexts/useProfile.ts)). | No memory-leak conclusion follows from static cleanup inspection; repeat auth switching and listener counts if lifecycle evidence is needed. |

## Testability and execution status

- Current direct component-level test matches include `src/pages/app/__tests__/MapPageEagerImports.test.tsx`; no dedicated test files were found for the four named components. `MapPageEagerImports` is not an end-to-end map behavior test.
- The repository has Node/tsx unit and contract suites, but these target areas' async race behavior needs controlled deferred promises and assertions on displayed parcel/search identity.
- Tests and browser interactions were **NOT RUN** for this audit. Every race/interaction behavior above is unverified unless explicitly called a source control-flow finding.

## Focused verification matrix

| Scenario | Expected invariant to test | Current status |
|---|---|---|
| Toolbar/drawer/Escape/mobile interactions for buffer, AI builder and detail drawer | Exactly one visible overlay state; local and global store agree through open/close and competing overlay transitions | `NOT RUN` |
| Search query A then B, with A delayed until after B | Only B results remain visible | `NOT RUN` |
| Change tenant while same search query is in flight or cached | Results match only the new tenant's allowed scope and old results clear | `NOT RUN` |
| Parcel A then B with delayed A API responses | B notes/observations/leads remain visible; loading state returns to false | `NOT RUN` |
| Switch tenant/user in one browser session | Active tenant/project display and queries re-resolve under the new identity | `NOT RUN` |
| Open drawer, change tabs/forms, close and reopen | Document which state is intentionally preserved and verify it | `NOT RUN` |
| Repeated panel drag, mobile breakpoint changes, then unmount | No listeners/timers remain; map resize dispatches are bounded and safe | `NOT RUN` |

**Conclusion:** The app uses several valid state tools for different lifetimes, but some high-level map overlay state is represented both in component-local state and the overlay store. The relational property panel has a concrete loading-flag reset omission in source and async parcel/search flows without generation guards that deserve focused reproduction. These findings are not evidence that a race or tenant isolation failure was observed in a running app.
