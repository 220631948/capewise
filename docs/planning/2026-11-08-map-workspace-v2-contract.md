<!--
FILE: docs/planning/2026-11-08-map-workspace-v2-contract.md
PURPOSE: Phase 0 architecture and design contract for the CapeWise Map Workspace v2 redesign. Freezes the decisions, store boundary, layout model, density scale and file ownership that all Phase 1 fan-out work must follow.
LAST-VERIFIED: 2026-11-08 against src/pages/app/MapPage.tsx, src/components/layout/WorkspacePanelLayout.tsx and src/components/map/** at commit 3f7ec8a0 (master, PR #583 merged).
CHANGE NOTES:
  - 2026-11-08: Authored after baseline capture at seven viewports and three read-only audits. Supersedes the 2026-11-07 plan's "visual-only" scope for the right-hand panel model.
-->

# Map Workspace v2 — Phase 0 Contract

Status: **CONTRACT — implementation may proceed within the ownership map in §7.**
This document is normative for Phase 1. Where it conflicts with an older plan, this file wins.

## 1. Confirmed product decisions

| # | Decision | Choice |
|---|---|---|
| D1 | Refactor depth | Full decomposition; `MapPage.tsx` becomes a shell. |
| D2 | State | Zustand, **intent-only**. No geometry, no API payloads, no map instance. |
| D3 | Right side | **One dock**, object rail + section tabs. No independent right-hand floating panels. |
| D4 | Mobile | **Full parity** at 360px. Map auto-mounts. |
| D5 | Density | Hybrid: dense chrome, calm map. |
| D6 | Sequencing | Phase 0 contract first, then parallel zones. |
| D7 | Audience | Mixed; neutral defaults. Dock closed on load. |
| D8 | Mobile map | Auto-mount + structural skeleton; no tap gate. |
| D9 | Left panel | Collapsed to the 56px icon rail by default; last state remembered. |
| D10 | QA data | Playwright route fixtures; no emulator, credentials or paid APIs. |
| D11 | Theme | Light is the pixel baseline; dark must pass AA contrast. |

## 2. Verified baseline (what is actually there)

- `src/pages/app/MapPage.tsx` — 6,373 lines, 118 `useState`, 52 `useEffect`, 32 `useRef`, 38 `useCallback`, 21 `useMemo`.
- `src/components/map/RightDetailDrawer.tsx` — 1,070 lines, **31 props**.
- `src/components/layout/WorkspacePanelLayout.tsx` — 1,037 lines. Already provides a resizable three-panel workbench, persisted layout (cookie + localStorage), `capewise:map:resize` dispatch, a `>=1024px` desktop split and a `<1024px` bottom sheet with peek/mid/full.
- Left panel is **22%**, not a fixed 424px: 318px at 1440, 424px at 1920. Correcting an earlier misreading.
- Two competing right-hand models coexist:
  1. `WorkspacePanelLayout` reserves width for the detail drawer (default 28% when open, min 20%, max 45%).
  2. `MapPage.tsx` also renders `MapRightRail` (`absolute right-4 z-50 w-80`), `SpatialSuitabilityStudioDrawer` (`fixed bottom-6 right-6 z-40`) and an inline panel (`absolute top-20 right-4 z-40 w-80`).
  They are kept apart by a `capewise:hud:exclusive-expand` window event instead of by layout.
- Z-index tokens exist (`--z-canvas:0 … --z-toast:200`) and are bypassed by raw `z-40`/`z-50` in 19 map components.
- Map is **gated on phones**: `isMobile ? "Load interactive map" : spinner + 800ms` (`MapPage.tsx:749–764`). No canvas at 390×844 or 360×800; canvas exists at 768×1024.
- SSR shell (`MapShell.tsx`) paints a 256px left panel while the client renders 22% (318px at 1440) — avoidable pre-hydration shift.
- UI primitives already exist in `src/components/ui`: Button, IconButton, Card, Tabs, Sheet, Drawer, Tooltip, Badge, Skeleton, EmptyState, ErrorState. **Do not add a component library.**

## 3. Invariants (must not change)

- GIS: EPSG:4326 `[lng, lat]` at the interchange boundary; no `[0,0]`; render via EPSG:3857; no change to Turf math, camera semantics, buffer geometry, parcel identity or selection resolution.
- Statutory values: delegated to `coctFY2025()`; never hardcoded.
- Auth/tenancy: unchanged. `/app/map` stays guest-capable.
- API contracts, DB schema, Firestore rules: untouched.
- No paid API calls in tests or QA. Block `maps.googleapis.com`, `places.googleapis.com`, `streetviewpixels-pa.googleapis.com`, `earthengine.googleapis.com`, `generativelanguage.googleapis.com`.
- Spatial-data symbology (layer paint colours) is exempt from UI colour tokens; UI chrome is not.

## 4. Layout contract

### 4.1 Breakpoints

| Token | Width | Layout |
|---|---|---|
| `compact` | `< 768px` | Full-bleed map; dock = bottom sheet; left panel = left sheet; tools = bottom tray |
| `medium` | `768–1023px` | Full-bleed map; dock = right overlay sheet (360px); left panel = left sheet |
| `expanded` | `1024–1535px` | Docked layout; left rail 56px collapsed / 320px expanded; dock 360px when open |
| `wide` | `>= 1536px` | Same as expanded; dock max 480px, left panel max 360px |

Width is not the only input for touch sizing: interactive targets are 44×44 when `@media (pointer: coarse)`, regardless of viewport width. Desktop chrome rows are 28–32px.

### 4.2 Dock anatomy (desktop)

```
┌──────┬──────────────────────────────────┐
│ 56px │ object header (title + close)    │  ← 48px
│object│──────────────────────────────────│
│ rail │ section tabs (Parcel only)       │  ← 44px
│      │──────────────────────────────────│
│      │ scrollable content               │
└──────┴──────────────────────────────────┘
```

- Object rail: `Parcel`, `Layers`, `Analysis`, `AI`. Vertical, 56px, 44×44 targets, icon + `aria-label`, tooltip on hover/focus.
- Object rail is a `role="tablist"` labelled "Workspace panels"; section tabs are a separate `role="tablist"` labelled "Parcel detail sections". Panel ids are prefixed `dock-object-*` and `parcel-section-*` to prevent duplicate ids.
- Dock starts **closed**. Selecting a parcel opens `Parcel`. The rail stays visible when open.
- Dock width: `defaultSize="360px"`, `minSize="320px"`, `maxSize="480px"`; drag-resizable and persisted.
- Opening/closing calls `map.resize()` (via the existing `capewise:map:resize` / `mapRefBridge`) and `map.easeTo({ padding: { right: width }, duration: 240 })` so the vanishing point follows the visible canvas.
- Focus: opening the dock moves focus to the object header; closing returns focus to the element that opened it. `Esc` closes the dock only when focus is inside it.

### 4.3 Mobile

- Map auto-mounts after first paint (`requestIdleCallback`, 1.2s max); a structural skeleton holds the exact final dimensions. `Save-Data` or `effectiveType` of `2g`/`slow-2g` shows a lite basemap, not a gate.
- Dock is a Vaul/Radix bottom sheet, **non-modal**, snap points `88px / 55% / 92%`, drag handle 44px, `env(safe-area-inset-bottom)` padding. Map gestures remain live at peek.
- Object rail becomes a horizontal 4-segment control at the top of the sheet.
- Left panel becomes a left sheet at 88vw, opened from the existing header button.
- Tools become a horizontal scroll tray above the status bar; no tool may be removed on mobile.

### 4.4 Z-order

Token utilities only. Raw `z-[0-9]+` is forbidden in `src/components/map/**` and `src/pages/app/map/**` (enforced by a Phase 0 guard script).

`canvas 0 < status 10 < controls 20 < tool-strip 30 < dock 40 < drawer 50 < dialog 100 < toast 200`

The dock participates in layout on `expanded`/`wide`, so it uses no z-index there.

## 5. Store contract

Path: `src/store/map/`. Zustand, one store, slice-shaped selectors. **Intent only.**

```ts
export type DockObject = 'parcel' | 'layers' | 'analysis' | 'ai';
export type ParcelSection = 'overview' | 'planning' | 'valuation' | 'environment' | 'deals';
export type MapTool = 'select' | 'draw' | 'buffer' | 'measure' | 'none';
export type BaseMapId = 'roadmap' | 'satellite' | 'hybrid' | 'streets' | 'terrain' | 'dark';

interface MapWorkspaceState {
  // selection — ids only
  selectedParcelId: string | null;
  selectedParcelIds: string[];
  hoveredParcelId: string | null;

  // dock
  dockOpen: boolean;
  dockObject: DockObject;
  parcelSection: ParcelSection;
  dockWidth: number;

  // left rail
  leftRailExpanded: boolean;

  // tools
  tool: MapTool;
  drawMode: string | null;

  // layers / basemap
  baseMap: BaseMapId;
  activeLayers: string[];
  layerOpacities: Record<string, number>;

  // search / filters
  searchQuery: string;
  filtersOpen: boolean;

  // actions
  selectParcel: (id: string, additive?: boolean) => void;
  toggleParcelSelection: (id: string) => void;
  clearSelection: () => void;
  setHoveredParcel: (id: string | null) => void;
  openDock: (object: DockObject) => void;
  closeDock: () => void;
  setParcelSection: (section: ParcelSection) => void;
  setDockWidth: (width: number) => void;
  setLeftRailExpanded: (expanded: boolean) => void;
  setTool: (tool: MapTool) => void;
  setDrawMode: (mode: string | null) => void;
  setBaseMap: (id: BaseMapId) => void;
  toggleLayer: (id: string) => void;
  setLayerOpacity: (id: string, opacity: number) => void;
  setSearchQuery: (q: string) => void;
  setFiltersOpen: (open: boolean) => void;
}
```

Non-goals, explicitly: `ErfRecord` payloads, GeoJSON, Turf results, map instance, camera `viewState`, derived metrics, buffer results, AI messages, server data. Those stay in hooks / refs / the map engine.

Persistence: `persist` with `partialize` = `{ dockWidth, leftRailExpanded, dockObject }`, key `capewise:map:workspace:v1`, `version: 1`.

Why so little: camera, `activeLayers` and `baseMap` are already persisted by `src/hooks/useMapSessionPersistence.ts` (`capewise_map_session_state`, schema-versioned, with `migrateLegacyLayerId`) and per-user by `useLayerPreferences` (Firestore wins over the local snapshot). The store is the **runtime** owner of those fields; the existing hook stays the durable writer until Phase 1 migrates it. Never add a third writer.

Rules:
- `selectParcel(id)` replaces the selection; `additive` toggles membership and updates `selectedParcelId` to the last clicked.
- `setTool` is exclusive: exactly one active tool. `none` means navigation-only.
- Opening a dock object does not change selection.
- Closing the dock preserves `dockObject`; reopening restores it.
- The store never imports `maplibre-gl`, React or any fetch layer.

## 6. Density and token contract

Spacing (4px grid): `4, 8, 12, 16, 20, 24, 32`.

| Role | Size / line-height | Notes |
|---|---|---|
| Metadata / uppercase label | 11 / 14 | `tracking-[0.04em]`, 600 |
| Chrome (buttons, tabs, table cells) | 12 / 16 | 500–600 |
| Body | 13 / 19 | 400 |
| Section title | 15 / 20 | 600 |
| Object title | 18 / 22 | 600, `font-display` |
| Parcel title | 22 / 26 | 650, `font-display` |

- Numeric values: `tabular-nums`. IDs, EPSG strings and coordinates: `font-mono` (JetBrains Mono).
- Control heights: 28 (dense desktop), 32 (default desktop), 44 (`pointer: coarse`).
- Radii: 4 control, 8 card, 12 panel/sheet, full pill.
- Panel padding 12; card padding 12; card gap 8. No `rounded-2xl` in chrome.
- Colour: `primary-*`, `surface-*`, `state-*`, `focus-ring` only. Raw `rose-`, `red-`, `emerald-`, `amber-`, `indigo-`, `slate-`, `zinc-` are defects in map UI. `surface-950` remains forbidden outside `.public-editorial`.
- Long text: identifiers and money wrap or truncate **with** `title` + accessible full value. Never truncate an erf number, address or statutory amount without a way to read it.

## 7. Ownership map (Phase 1 fan-out)

| Workstream | Owns | Must not touch |
|---|---|---|
| W0 Lead | `src/index.css`, `src/store/map/**`, `WorkspacePanelLayout.tsx`, `MapWorkspaceDock.tsx`, guard scripts | feature tab content |
| W1 Parcel | `RightDetailDrawer.tsx`, `drawer/**` | `MapPage.tsx`, `src/index.css` |
| W2 Chrome | `rail/LeftDiscoveryRail.tsx`, `controls/**`, `MapLegend.tsx`, top search + tool row | drawer content, store |
| W3 Analysis/AI | `analysis/**`, `SpatialSuitabilityStudioDrawer.tsx`, `rail/MapRightRail.tsx` | `MapPage.tsx`, drawer |
| W4 Map surface | `MapCanvas*.tsx`, `MapCanvasZone.tsx`, `MapStatusZone.tsx`, layering/z-order | drawer, store shape |
| W5 QA | `e2e-verification/map-*.spec.ts`, fixtures, guard scripts | product source |

Shared primitives in `src/components/ui` are **read-only** in Phase 1; W0 changes them centrally if needed.

## 8. Acceptance gates

- `npx tsc --noEmit`
- `npx eslint "src/" --quiet`
- `npm run test:quality` (must not regress the 516-test baseline)
- `npm run governance:gate -- --dir .`
- New: store unit tests under `src/store/map/__tests__/`.
- New: `scripts/qa/check-map-z-index.mjs` must pass.
- Playwright: composition spec at 1920×1080, 1440×900, 1280×720, 1024×768, 768×1024, 390×844, 360×800, asserting no unintended overlap, no horizontal document scroll, no clipped primary CTA, and a mounted map canvas on every viewport.
- Browser: real Chrome, light theme, fixtures; before/after screenshots retained outside the repo.

## 9. Open decisions (RESOLVED 2026-11-08 via interview)

1. **Parcel tab labels — RESOLVED:** short labels everywhere (`Planning`, `Valuation`, `Environment`, `Deals`) with full labels on hover/tooltip. Store values (`overview|planning|valuation|environment|deals`) unchanged; only render-layer strings shorten.
2. **Suitability studio ownership — RESOLVED:** fifth dock object `'suitability'`, persisted like other objects, its own rail tab + dock section. `DockObject` union extended; studio geometry stays in the GIS layer.
3. **Overview mini-map placement — RESOLVED:** map canvas overlay above the legend; must not obscure parcel selections; coordinates with `map.resize()`/`easeTo({ padding })`.
4. **800ms desktop mount delay — RESOLVED:** removed; skeleton covers the gap, map mounts immediately.
5. **Suitability with no parcel selected — RESOLVED:** empty state + 'select a parcel' nudge; dock opens, no auto-open on `selectParcel()`.
6. **Mini-map padding & reflow — RESOLVED:** pinned to a fixed map corner; map padding shrinks the canvas under it; default padding 96px.
7. **Skeleton composition — RESOLVED:** map canvas skeleton only; shell loads behind it. Mobile (<1024px): full-bleed map skeleton only; no bottom-sheet skeleton.
8. **Full label on touch devices — RESOLVED:** press-and-hold reveals the tooltip (touch equivalent of hover).

## 9a. Dock architecture (RESOLVED 2026-11-08 via interview)

1. **Rail tab ↔ dock open — RESOLVED:** clicking a rail tab sets `dockObject` AND `openDock(true)`; rail tabs are always-open navigation, no separate open/close toggle.
2. **Parcel section tabs — RESOLVED:** replace the 5-object rail inside the dock when `dockObject='parcel'`; short labels + press-and-hold tooltip.
3. **Mobile sheet height — RESOLVED:** always full-height bottom sheet below 1024px; no `sheetHeight` in store; no `peek/mid/full` snap.
4. **Left rail vs dock width — RESOLVED:** dock occupies full right width (`dockWidth`, 320–480, default 360); when left rail collapses to 56px the reclaimed strip returns to the map. `dockWidth` is independent of left rail.

## 10. Pending work items (from audits)

- Collect the 3 background read-only audit reports (inventory, drawer layout, accessibility) and convert into P0/P1 work items.
- Build `MapWorkspaceDock` on existing `WorkspacePanelLayout` (px panel sizes); move `MapRightRail`, suitability studio and inline right panel into dock objects; remove `capewise:hud:exclusive-expand` dependence.
- Extend `e2e-verification/map-*.spec.ts` with fixture-backed composition spec at all 7 viewports; capture after screenshots.
