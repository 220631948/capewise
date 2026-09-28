# CapeWise /app/map — P0 Recovery Design Spec
**Date:** 2026-09-28  
**Author:** Antigravity (AI pair-programmer)  
**Status:** Approved  
**Campaign:** Map Canvas Resilience, State Persistence, Responsive Component Orchestration  
**Branch:** `feat/map-canvas-p0-recovery`

---

## 0. Scope & Non-Goals

### In Scope (P0 — must ship)
- Persistent layer state race condition fix (parcels reset on reload/logout)
- Logout security: clear all local map state on sign-out
- Canvas flexbox zero-collapse guarantee
- Z-index semantic contract
- "No Layers Visible" modal → toast migration
- Panel coexistence orchestration (one-major-panel-at-a-time on <1280px)
- Reset Map Layout escape hatch
- Escape key progressive close hierarchy
- MapLibre `map.resize()` synchronisation on panel change

### In Scope (P1 — same branch, lower priority)
- WCAG 2.1 AA contrast fixes (badges, dark-mode muted labels)
- `tabular-nums` on all numeric display fields
- Viewport clamping of open panels on resize/orientation change

### Out of Scope (Backlog)
- New feature modules (DAMs tracker, infrastructure overlays, isochrones, PDF export)
- MapLibre replacement
- New state management library
- Pro Forma financial engine
- Earth AI / Google research feature adoption

---

## 1. Decisions from Interview

| # | Decision | Outcome |
|---|----------|---------|
| A | Logout persistence | Server-side restore only — clear ALL local state on sign-out |
| B | Source of truth | Firestore canonical; localStorage = instant-seed cache with intelligent merge |
| C | Viewport persistence | localStorage only (device-specific). Layers/opacities/basemap/theme → Firestore |
| C | Selected parcel | Ephemeral — lost on reload, never persisted |
| C | Right drawer open/tab | Ephemeral — lost on reload |
| C | Panel resize % | localStorage via react-resizable-panels `autoSaveId` (existing, keep) |
| C | Sidebar collapse | localStorage only |
| D | Escape hierarchy | Progressive topmost-first; never destroys GIS analysis state |
| E | Panel coexistence | One major panel at a time on <1280px; both allowed on ≥1440px with sidebar collapsed |
| F | Reset Layout | Yes — resets panel geometry only, not workspace/analysis state |

---

## 2. P0.5 — Persistence Race Condition (Root Cause & Fix)

### Root Cause (Traced)

```
T=0    MapPage mounts
       activeLayers = getSavedMapSessionState().activeLayers  ← localStorage
       e.g. ['erf_boundaries', 'zoning_dms']  ✅

T=0    useLayerPreferences async loads
       Reads IndexedDB → Firestore userPreferences/{uid}
       New user or missing doc → defaultViews = []            ← EMPTY

T=~200–800ms  Firestore resolves, layerPrefs arrives
       hydration effect at MapPage:1870 fires:
         if (layerPrefs?.defaultViews || profile?.preferredLayers)
           allDesiredLayers = layerPrefs.defaultViews  ← []
           if (allDesiredLayers.length > 0) setActiveLayers(...)
         // ELSE: no setActiveLayers call — leaves localStorage value ✅?

T=~1000ms  useMapSessionPersistence 1s debounce fires
       Writes current activeLayers to localStorage
       If activeLayers is still ['erf_boundaries'] — OK
       But if layerPrefs was non-empty with wrong layers — overwrites ❌
```

**Actual failure path:** The race fires when `layerPrefs.defaultViews` is a non-empty array containing stale/empty layer IDs that differ from what localStorage has — or when a prior bad write set `defaultViews: []` in Firestore, and any subsequent `updatePreferences({ defaultViews: [] })` call writes that back to localStorage via the 1s debounce.

The secondary failure: `logout()` in `AuthContext.tsx` does NOT clear `capewise_map_session_state` or `capewise_layer_prefs_{uid}`. A subsequent user signing in on the same device boots from the previous user's localStorage snapshot until Firestore overrides it.

### Fix: Intelligent Merge + Hydration Gate

**File: `src/hooks/useMapSessionPersistence.ts`**
- Add `schemaVersion: 1` to `MapSessionState` and persisted payload
- Add `clearAllMapLocalState()` export — clears `capewise_map_session_state` and all `capewise_layer_prefs_*` keys and IndexedDB entries

**File: `src/contexts/AuthContext.tsx`**
- Call `clearAllMapLocalState()` inside `logout()` after `signOutUser()`

**File: `src/pages/app/MapPage.tsx` — hydration effect (lines 1848–1898)**

Replace the current unconditional `setActiveLayers(criticalLayers)` with a merge:

```
MERGE RULE for activeLayers on Firestore hydration:
  firestoreLayers = layerPrefs?.defaultViews ?? []
  localLayers     = initialSavedSessionRef.current.activeLayers (captured once at mount)

  if firestoreLayers.length > 0:
    → use firestoreLayers (Firestore is canonical)
    → if localLayers has layers NOT in firestoreLayers, write up to Firestore
  else:
    → use localLayers (Firestore is empty/new doc — trust local seed)
    → immediately write localLayers up to Firestore via updatePreferences
```

Add a `hydrationCompleteRef = useRef(false)`. The `useMapSessionPersistence` hook skips writing until `hydrationCompleteRef.current === true`. Set it after the merge effect finishes.

**Prevents:**
- Firestore empty doc wiping localStorage-restored layers
- localStorage debounce writing back a stale empty array
- Cross-user bleed (logout clears local state)

### Persistence Tier Matrix

| State | Runtime | Local Persist | Remote Persist | Scope | Restore Precedence | Reset On |
|-------|---------|--------------|----------------|-------|-------------------|----------|
| activeLayers | MapPage useState | localStorage (seed) | Firestore defaultViews | UID | Firestore > local seed | Logout |
| layerOpacities | MapPage useState | localStorage (seed) | Firestore opacities | UID | Firestore | Logout |
| baseMap | MapPage useState | localStorage (seed) | Firestore baseMap | UID | Firestore | Logout |
| mapTheme | MapPage useState | localStorage (seed) | Firestore mapTheme | UID | Firestore | Logout |
| viewport (lat/lng/zoom/pitch/bearing) | MapPage useState | localStorage only | ❌ Never | Device | localStorage | Logout |
| panel resize % | WorkspacePanelLayout | cookie + localStorage (autoSaveId) | ❌ Never | Device | cookie > localStorage | Reset Layout |
| sidebar collapse | MapPage useState | localStorage (if implemented) | ❌ Never | Device | localStorage | Reset Layout |
| selectedParcel | MapPage useState | ❌ Ephemeral | ❌ Never | Session | N/A | Any reload |
| drawerOpen/tab | MapPage useState | ❌ Ephemeral | ❌ Never | Session | N/A | Any reload |
| analysis state (buffers) | MapPage useState | ❌ Ephemeral | ❌ Never | Session | N/A | Explicit clear |
| drawn geometry | Firestore drawings | N/A | Firestore (via useDrawings) | Project | Firestore | Never |
| map theme (light/dark) | appStore | localStorage vite-ui-theme | ❌ (separate) | Device | localStorage | Never |

**Sensitive fields — never persisted:** owner name, parcel owner type/category, raw property valuation data (only anonymous IDs), selected parcel ERF (ephemeral), any token or credential.

---

## 3. P0.1 — Canvas Flexbox Zero-Collapse Contract

### Root Cause (Hypothesis)
`react-resizable-panels` Panel components use percentage sizing. The map viewport panel (`id="map-viewport"`) has `minSize={30}` but when:
1. `autoSaveId` deserialises a corrupted stored layout where percentages sum correctly but map was compressed to `minSize`, AND
2. The panel SSR skeleton renders with static `flex-1` until `isMounted` is true — during this brief window MapLibre initialises against a zero-height container

### Fix

**`WorkspacePanelLayout.tsx`** — map panel container:
```tsx
// Before:
<div className="relative h-full w-full overflow-hidden">
// After:
<div className="relative h-full w-full overflow-hidden flex flex-col min-h-0 min-w-0">
```

Ensure the chain from `html > body > #root > AppLayout > WorkspacePanelLayout > Panel[map-viewport] > div` has no ancestor missing `min-h-0`.

**`MapPage.tsx`** — MapLibre resize synchronisation:
```tsx
// Attach ResizeObserver to the map container div ref
// Call mapRef.current?.resize() within 16ms (one frame) of any dimension change
// Triggered by: sidebar collapse, layer panel collapse, drawer open/close, window resize
```

Use the existing `map.easeTo({ padding })` pattern (already implemented in MapPage for `dynamicCameraPadding`) rather than raw `map.resize()` where padding is also needed.

**`WorkspacePanelLayout.tsx`** — SSR skeleton:
The pre-mount skeleton must include the map canvas placeholder at full available height to prevent MapLibre from initialising against zero height. Ensure `flex-1 h-full` on the skeleton map div.

---

## 4. P0.2 — Z-Index Semantic Contract

### Current State
19 arbitrary `z-[N]` values ranging from `z-[-1]` to `z-[99999]` with no documented contract.

### Semantic Scale (to be defined in `src/index.css` as CSS custom properties)

| Token | Value | Purpose | Files to migrate |
|-------|-------|---------|-----------------|
| `--z-canvas` | 0 | MapLibre WebGL canvas | (implicit) |
| `--z-hud` | 10 | Persistent floating HUDs (status bar, compass, draw toolbar) | MapPage |
| `--z-controls` | 20 | Map controls, legend, minimap | MapPage |
| `--z-panel` | 30 | Docked panels (sidebar, layer, drawer), resize handles | WorkspacePanelLayout |
| `--z-overlay` | 40 | Search palette, floating analysis panels, ArcGIS HUD | OmniSearch, ArcGisHUD |
| `--z-modal` | 50 | Confirmation dialogs, export modals, CadastreDataTable | FeaturePopup, CadastreDataTableModal |
| `--z-toast` | 60 | System notifications, non-modal status | Toast |
| `--z-emergency` | 70 | Error boundaries, WebGL unavailable | main.tsx, OnboardingModal |

**Tailwind mapping** (add to `tailwind.config`):
```
z-hud: 10, z-controls: 20, z-panel: 30, z-overlay: 40, z-modal: 50, z-toast: 60, z-emergency: 70
```

**Files requiring migration:**
- `FeaturePopup.tsx`: `z-[9999]` → `z-modal`
- `StreetViewCard.tsx`: `z-[999]` → `z-modal`  
- `CadastreDataTableModal.tsx`: `z-[150]` → `z-modal`
- `ArcGisSpatialGeoprocessingHUD.tsx`: `z-[120]` → `z-overlay`
- `ActiveVectorLayer.tsx`: `z-[100]` → `z-overlay`
- `OnboardingModal.tsx`: `z-[9999]` → `z-emergency`
- `GuidedTour.tsx`: `z-[200]` → `z-emergency`
- `OmniSearchPalette.tsx`: `z-[100]` → `z-overlay`
- `Toast.tsx`: `z-[100]` → `z-toast`
- `MapPage.tsx` context menu: `z-[999]` → `z-overlay`
- `MapPage.tsx` draw indicator: `z-[60]` → `z-toast`
- `MapPage.tsx` error banner: `z-[60]` → `z-toast`
- `main.tsx` error boundary: `z-[99999]` → `z-emergency`

---

## 5. P0.3 — "No Layers Visible" → Toast Migration

### Current
`MapCanvas.tsx:353` renders an empty-state UI block in the center of the canvas when no layers are active.

### Fix
Replace with a top-right toast notification:
```
"Basemap view only — Enable Recommended Layers"
[Enable] button → toggles erf_boundaries + zoning_dms
```
The toast should use the existing `useToast()` system. Fire it once when the layer count first drops to 0, not on every render.

---

## 6. Panel Coexistence Orchestration (Decision E)

### Rule
- **Viewport < 1280px OR sidebar expanded:** Opening `RightDetailDrawer` auto-collapses `LayerPanel`. Opening `LayerPanel` while drawer is open auto-collapses drawer.
- **Viewport ≥ 1440px with sidebar collapsed:** Both can coexist.
- **Always:** Map viewport panel never shrinks below `minSize={30}` (enforced by react-resizable-panels).

### Implementation
Add `useViewportCoordinator` hook or logic in `WorkspacePanelLayout`:
- Track `window.innerWidth` via existing `matchMedia`
- When `isDetailOpen` transitions to `true` and `isDesktop && window.innerWidth < 1280`: call `activeLayerPanelRef.current?.collapse()`
- When `isLayerOpen` transitions to `true` and `isDesktop && window.innerWidth < 1280 && !detailCollapsed`: call `activeDetailDrawerRef.current?.collapse()`
- Emit `onToggleLayer(false)` / `onToggleDetail(false)` callbacks to keep MapPage state in sync

---

## 7. Reset Map Layout (Decision F)

### Implementation
**`WorkspacePanelLayout.tsx`** — export `resetLayout()` function:
```tsx
export function resetWorkspaceLayout() {
  try {
    localStorage.removeItem('map-workspace-layout'); // autoSaveId key
    document.cookie = 'map-workspace-layout=; path=/; max-age=0';
  } catch { /* storage unavailable */ }
  // Programmatically reset all panel refs to default sizes
  sidebarRef.current?.resize(20);
  layerPanelRef.current?.resize(18);
  detailDrawerRef.current?.collapse();
}
```

**MapPage.tsx** — expose via a small "Reset Layout" button in the map controls area (or floating settings menu). Requires `useRef` to the `WorkspacePanelLayout` or direct panel refs.

---

## 8. Escape Key Progressive Hierarchy (Decision D)

### Stack (topmost closes first)
1. Context menu (`popupInfo` → `setPopupInfo(null)`)
2. Floating popover (hover tooltip)
3. Modal dialogs (export, spreadsheet, save map)
4. Drawers (OsintDrawer, SuitabilityStudio, ValuationAppeal)
5. Search palette (OmniSearch `Cmd+K`)
6. `RightDetailDrawer` (`setDrawerOpen(false)`)
7. Tool mode exit (draw/buffer/measure → `setDrawMode(null)`)
8. Deselect parcel (`setSelectedErf(null)`)

**Never destroys:** drawn geometry, buffer analysis, intersection results, planning overlays.

### Implementation
Centralise Escape handling in a single `useEscapeHierarchy` hook in `MapPage.tsx`. Remove ad-hoc Escape listeners scattered across individual components (verify none remain after centralisation).

---

## 9. P1 — WCAG 2.1 AA Contrast Fixes

### Failures (from evidence)
| Element | Current | Required | Fix |
|---------|---------|---------|-----|
| DEMO NATURE badge | ~2.4:1 (orange on peach) | 4.5:1 | `bg-amber-100 text-amber-900 border border-amber-400` |
| OUTSIDE UDZ badge | ~2.0:1 (gray on white) | 4.5:1 | `bg-surface-100 text-surface-700 border border-surface-300` |
| Dark mode muted labels (#64748B on #0B0F19) | 3.8:1 | 4.5:1 | Replace with `text-surface-300` (#CBD5E1) or `text-surface-400` (#94A3B8) |

**Rule:** All text must consume `src/index.css` semantic tokens. No raw hex or arbitrary slate/zinc classes.

### Tabular Numerics
Add `tabular-nums` Tailwind class to:
- All ERF/parcel ID displays
- Coordinate displays (`[18.472, -33.951]`)
- Area displays (m², ha)
- Currency (ZAR)
- GV roll year numbers
- Zoom level display

---

## 10. Acceptance Criteria

### P0 Gate (must pass before merge)
- [ ] Enable `erf_boundaries` → reload → layer still enabled
- [ ] Enable `erf_boundaries` → sign out → sign in same UID → layer still enabled (from Firestore)
- [ ] Sign out → sign in different UID → sees no previous user's layers
- [ ] Map viewport never collapses to < 30% on any desktop resize
- [ ] All 19 `z-[N]` values migrated to semantic tokens
- [ ] "No Layers Visible" toast fires; no center-blocking modal
- [ ] On <1280px: opening drawer collapses layer panel (and vice versa)
- [ ] Reset Layout button present and functional
- [ ] Escape closes overlays progressively without losing analysis state
- [ ] `npx tsc --noEmit` → 0 errors
- [ ] `npx eslint --quiet "src/"` → 0 errors
- [ ] `vite build` → succeeds

### P1 Gate (same branch, before merge)
- [ ] DEMO NATURE badge ≥ 4.5:1 contrast
- [ ] Dark-mode muted labels ≥ 4.5:1 contrast
- [ ] `tabular-nums` on all numeric fields listed above
- [ ] MapLibre `map.resize()` fires within 16ms of any panel dimension change

---

## 11. Files to Change

| File | Change | Risk |
|------|--------|------|
| `src/hooks/useMapSessionPersistence.ts` | Add `schemaVersion`, export `clearAllMapLocalState()`, add hydration gate | Low |
| `src/contexts/AuthContext.tsx` | Call `clearAllMapLocalState()` in `logout()` | Low |
| `src/contexts/useLayerPreferences.ts` | No change needed (merge logic goes in MapPage) | None |
| `src/pages/app/MapPage.tsx` | Fix hydration merge (lines ~1848–1898), add `hydrationCompleteRef`, add Escape hook, add ResizeObserver | Medium |
| `src/components/layout/WorkspacePanelLayout.tsx` | Add `min-h-0 min-w-0` chain, panel coexistence logic, `resetLayout` export | Low |
| `src/components/map/MapCanvas.tsx` | Remove/gate center empty-state, trigger toast instead | Low |
| `src/index.css` | Add CSS custom property z-index scale | Low |
| `tailwind.config.*` | Add semantic z-index tokens | Low |
| 14 component files | Migrate `z-[N]` to semantic tokens | Low (mechanical) |
| Badge/label components | WCAG contrast fixes | Low |
| Numeric display components | Add `tabular-nums` | Low |
| `src/contexts/AuthContext.tsx` | Logout clears local storage | Low |

---

## 12. What We Are NOT Doing

- No MapLibre replacement
- No new state management library (Zustand is fine)
- No second persistence system (dual-write stays, race is fixed by merge logic)
- No Lighthouse score optimisation changes (beyond what's already in place)
- No new feature modules
- No GIS projection changes (EPSG:4326 ↔ 3857 contract untouched)
- No existing layer IDs renamed
- No CSS framework migration
