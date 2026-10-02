# ADR 0011: Map Workspace Occupancy Bus, Zone Composition, and Dock Mounting

## Status
**ACCEPTED** (2026-10-02)

## Context
`/app/map` (`src/pages/app/MapPage.tsx`) had accumulated roughly a dozen independently
positioned surfaces — docks, toolbars, HUDs, legend, status rails, drawers — each of
which computed its own `absolute bottom-6 left-1/2` style offsets against the full
viewport. Nothing in the codebase knew what any other surface occupied, so:

- the right property drawer sat **on top of** the map instead of reserving width, so
  controls stayed centred under it;
- a 710px contextual HUD overlapped the MapLibre scale control, the bottom-right
  navigation column and the coordinate rail simultaneously;
- "fixing" a collision meant editing the offending component, which moved the problem
  rather than resolving it.

A prior `OverlayRegistryContext` existed (ADR 0007) but governed only
*expansion* mutual-exclusion, not geometry. The remediation had to solve composition
at a layer above the components without rewriting `MapPage.tsx`, without a second
overlay store, and without touching any GIS, valuation, or tenancy contract.

## Decisions

### 1. Dock occupancy is mounted, not styled
`WorkspacePanelLayout` renders the right dock's `Panel` + resize handle **only while
`isDetailOpen`**. `react-resizable-panels` then treats the drawer as a real flex
sibling, so `map-viewport` reclaims the width on close. Dragging a dock to
`collapsedSize` is translated into a close request through `onResize`, so the collapse
gesture and the drawer's own close button cannot diverge.

The previous design kept the panel permanently mounted and tried to drive it from an
imperative handle. Measurement showed that effect never fired: the dock held its
default 28% grow with no content in it.

### 2. One placement contract, published as CSS custom properties
`src/components/map/workspace/workspaceGeometry.ts` is the only file that knows
workspace geometry. It exports `WORKSPACE_CHROME` (measured chrome heights and rails),
`OVERLAY_PLACEMENTS` (every floating surface's zone, category, priority, `yieldsTo`,
`maxWidth` and `mobileMode`), and `computeSafeAreaInsets`. The chain is:

```
workspaceGeometry.ts  (pure contract)
  -> workspaceGeometryStore  (measured dock widths, isDesktop)
  -> useWorkspaceGeometry    (ResizeObserver + rAF coalescing + matchMedia)
  -> --map-safe-* / --map-corner-* custom properties
  -> MapOverlayZone / MapOverlay   (the only consumers of geometry)
```

A surface never reads a sibling's DOM. It declares an id and gets placed.

### 3. Corner rails are reserved bands, not component offsets
`WORKSPACE_CHROME` encodes rails **measured at 1920×1080**:
`scaleRailPx 64`, `controlRailPx 518`, `leftCornerRailPx 152`, `rightCornerRailPx 70`,
`cornerBandPx 124`. `top-center` and `bottom-center` are inset by these bands instead of
being centred on the canvas, so a wide contextual surface cannot reach the scale control,
the MapLibre control column, the status rail, or the right dock — regardless of its width.

### 4. Yielding stays in the existing registry
`MapOverlay` returns `null` when `overlayRegistryStore` says the surface must yield, and
when its declared `mobileMode` is `hide` below the desktop breakpoint. Caller-driven
`hidden` is kept separate from registry-driven yielding so a parent can unmount a surface
without asking the registry's permission.

### 5. Stacking is semantic and last
`z-index` comes only from the existing token scale (`--z-hud` … `--z-toast`). Composition
is settled spatially first; no raw large integer is permitted to win a stacking argument.

## Evidence (measured in-browser, 1920×1080, `channel: chrome`)

| Observation | Before | After |
| --- | --- | --- |
| `map-viewport` width, drawer closed | 957 px (537 px dead dock) | 1495 px |
| `map-viewport` width, drawer open | 957 px | 957 px |
| `detail-drawer` present when closed | yes, empty | not mounted |
| S2 collisions / console errors | 3 / 4 | 0 / 0 |
| Canvas occlusion, S2 | 16% | 11% |
| HUD geometry | 710 px bar over 3 rails | 678×66 in `bottom-center` |
| HUD interactivity | untested | 4 buttons, `pointer-events: auto`, all `elementFromPoint` hits land in-toolbar |

Regression driver: `scripts/qa/map-workspace-composition.mjs` (state × viewport, writes
per-cell JSON + PNG) summarised by `scripts/qa/summarize-composition-matrix.mjs`.
A cell counts as PASS only when the probe itself proved the state was reached.

## Consequences & Tradeoffs

- **Positives:** adding a floating surface now means adding one entry to
  `OVERLAY_PLACEMENTS` and wrapping it in `MapOverlayZone`/`MapOverlay`. No component may
  reposition a sibling, so the class of bug cannot silently return.
- **Tradeoff:** the chrome constants are point-in-time measurements. If a rail's height
  changes, `WORKSPACE_CHROME` must be re-measured — a stale value produces a gap or an
  overlap, not a crash. Screenshots in `artifacts/composition/` are the reference.
- **Tradeoff:** mounting the drawer on open costs one React mount per selection. This is
  already lazy-loaded (`React.lazy`) and is cheaper than the dead 537 px region it
  replaces.
- **Known limits at acceptance:** zone adoption is partial — several surfaces still
  self-position (`fixed` studios, the right rail, top-center toolbars), and the Escape
  hierarchy is still served by ~14 independent `window` listeners rather than the
  `useEscapeLayer` dispatcher. Tracked in
  `docs/ui-ux/map-workspace-composition.md` §Deferred.
- **Unaffected by design:** EPSG:4326 `[longitude, latitude]` interchange, Null-Island
  rejection, parcel/zoning geometry, `coctFY2025()`, tenant isolation and evidence
  provenance are not reachable from this layer and were not modified.
