<!--
FILE: docs/ui-ux/map-workspace-composition.md
PURPOSE: Contract documentation for how surfaces compose the /app/map workspace — the zone model, the placement record, the occupancy bus, dock mounting, Escape hierarchy and responsive/mobile behaviour. Lands the decision recorded in ADR 0011 and owns its forward-referenced §Deferred.
LAST-VERIFIED: 2026-10-02
CHANGE NOTES:
  - 2026-10-02: first authoring. Every table row is transcribed from source, not from ADR prose. See the per-section source pointers.
-->

# CapeWise — Map Workspace Composition

This document describes the **placement layer** of the `/app/map` GIS workstation: the single
authority that decides where every floating surface may live, how much of the canvas it may
claim, what it yields to, and how the docked panels reserve real width. It is the operative
contract behind **ADR 0011** (`docs/decisions/ADR/0011-map-workspace-occupancy-bus-and-dock-mounting.md`)
and the home of the `§Deferred` list that ADR 0011 forward-references.

The governing rule, stated once: **no surface may assume the whole viewport is available.**
A surface declares an id and gets placed; it never measures or repositions a sibling.

Primary sources (read in full to write this doc):

| Concern | File |
| :--- | :--- |
| Placement contract (pure) | `src/components/map/workspace/workspaceGeometry.ts` |
| Measured geometry store | `src/store/workspaceGeometryStore.ts` |
| Measurement hook | `src/components/map/workspace/useWorkspaceGeometry.ts` |
| Zone/overlay primitives | `src/components/map/workspace/MapOverlayZone.tsx` |
| Overlay lifecycle registry | `src/store/overlayRegistryStore.ts` |
| Escape dispatcher | `src/components/map/workspace/useWorkspaceEscapeDispatcher.ts` |
| Dock/collapsible panel layout | `src/components/layout/WorkspacePanelLayout.tsx` |
| Escape + palette shell mount | `src/layouts/AppLayout.tsx` |
| Portal search worked example | `src/components/search/OmniSearchPalette.tsx` |
| Token scale + shared search band | `src/index.css` (`--z-*` at 118–126 / 185–188; `.map-search-band` at 348–368) |

---

## 1. Zone model

A **zone** is a reserved sub-band of the map canvas that a floating surface may anchor to. There
are **nine placement regions** — seven canvas zones plus the two docks.

- Canvas zones (`OverlayZone`, `OVERLAY_ZONES`, `workspaceGeometry.ts:65–82`):
  `top-left`, `top-center`, `top-right`, `center`, `bottom-left`, `bottom-center`, `bottom-right`.
- Docks (`DOCK_IDS`, `workspaceGeometry.ts:131`): `left-dock`, `detail-drawer`. Docks are **not**
  placed in a canvas zone (`zone: null`); they reserve real width and therefore change everyone
  else's bounds.

```
+-------------------------------------------------------------------+
| header band (--map-safe-top = toolbarBandPx 72, desktop)          |
| [top-left]        [top-center]                [top-right]          |
|  map-compass       spatial-action-pill         draw-toolbar         |
|  traffic-status    omni-search                 buffer-panel         |
|  filter-panel      spatial-command-bar         intersection-panel   |
|  collaboration-…   canvas-status-overlay       measurement-hud      |
|                     (inset by corner rails)    valuation-appeal     |
|                                                  suitability/geo …  |
|  +--------------------- center ---------------------+              |
|  |  (declared zone; NO placement uses it — see §2)   |             |
|  +----------------------------------------------------+            |
| [bottom-left]     [bottom-center]              [bottom-right]      |
|  map-legend        spatial-action-hud          overview-minimap     |
|  layer-attribution time-series-hud             map-control-stack    |
|  map-status-hud    similar-parcels-hud         suitability-studio   |
|  recent-activity  (lifted by cornerBandPx;     (bottom-right zone) |
|  spatial-diagnostics inset by corner rails)                         |
|  geoprocessing-hud (bottom-left zone)                               |
|-------------------------------------------------------------------|
| status rail (--map-safe-bottom = statusBarPx 32 + gutter, desktop) |
+-------------------------------------------------------------------+
   ^ left dock          [ map-viewport canvas ]        ^ right dock
   (left-dock /            (flex sibling,                (detail-drawer,
    left-discovery)         already shrunk by            mounted only while
    reserves width          both docks)                  isDetailOpen) reserves
```

Reading the diagram as a rule, not a picture:

- A surface inside a zone gets its position from the zone, expressed entirely in `--map-safe-*`
  and `--map-corner-*` variables (`ZONE_STYLE`, `MapOverlayZone.tsx:72–107`).
- `top-center` and `bottom-center` are inset by `--map-corner-left` / `--map-corner-right`
  (`MapOverlayZone.tsx:74–100`) rather than being centred on the whole canvas, and `bottom-center`
  is additionally lifted by `--map-corner-band`. Consequence: a wide contextual surface cannot
  reach the MapLibre scale control, the bottom-right control column, the status rail, or a dock —
  regardless of its width.
- Zone containers are `pointer-events-none absolute z-auto` flex columns; each surface re-enables
  its own pointer events (`MapOverlayZone.tsx:124–131`). The gaps between floating panels stay
  draggable on the map.
- `ZONE_MAX_HEIGHT = calc(100% - --map-safe-top - --map-safe-bottom)` caps how much vertical space
  any one zone may claim (`MapOverlayZone.tsx:110`).
- `center` is a valid zone in the type, list and `ZONE_STYLE`, but **no entry in
  `OVERLAY_PLACEMENTS` places a surface there** (verified against the array in §2). It is available,
  currently unused.

---

## 2. `WORKSPACE_CHROME` — measured pixel values

`WORKSPACE_CHROME` (`workspaceGeometry.ts:377–406`) are the fixed chrome bands a floating surface
must never sit under. Every value below is transcribed from the object literal; the comment on each
states what it reserves.

| Key | px | What it reserves |
| :--- | ---: | :--- |
| `headerPx` | 64 | App header band above the workspace |
| `statusBarPx` | 32 | `ViewportStatusBar` height (`h-8`) |
| `gutterPx` | 16 | Breathing room between a dock edge and the nearest floating surface |
| `toolbarBandPx` | 72 | Reserve for the primary toolbar band so bottom zones never crowd it |
| `controlRailPx` | 518 | Height reserved by the bottom-right vertical control rail (zoom / 2D-3D / preset) |
| `scaleRailPx` | 64 | Height reserved by the MapLibre scale control in the bottom-left corner |
| `leftCornerRailPx` | 152 | Horizontal room reserved by MapLibre bottom-left corner utilities (scale control measured 136 px wide at 1920×1080) |
| `rightCornerRailPx` | 70 | Horizontal room reserved by the MapLibre bottom-right control column (measured 54 px wide) |
| `cornerBandPx` | 124 | Vertical clearance a bottom-center surface needs to sit above the corner utilities (bottom-right column measured 108 px tall, + one gutter) |

Related constant: `MIN_DOCK_OCCUPANCY_PX = 24` (`workspaceGeometry.ts:374`) — docked panels wider
than this count as occupying the canvas edge.

**How the values are consumed (accuracy note).** Only `gutterPx`, `toolbarBandPx` and `statusBarPx`
feed `computeSafeAreaInsets` (`workspaceGeometry.ts:445–459`). The corner rails, scale rail and
`cornerBandPx` do **not** shrink the safe area — they are published verbatim as CSS custom
properties (`buildWorkspaceCssVars`, `workspaceGeometry.ts:476–480`) and applied as insets in
`ZONE_STYLE` (`top-center`/`bottom-center`) and in `.map-search-band`. So ADR 0011 §3's "the bands
inset the center zones" is realised through the placement CSS, not through `computeSafeAreaInsets`.
`controlRailPx` / `scaleRailPx` are also exposed as `--map-control-rail` / `--map-scale-rail`;
`bottom-left` reads `--map-scale-rail` to clear the MapLibre scale control (`MapOverlayZone.tsx:88–93`).

These are **point-in-time measurements taken at 1920×1080 on 2026-10-02** (see the object doc header,
`workspaceGeometry.ts:46–52`). At other widths a stale value produces a gap or an overlap, not a
crash (ADR 0011 tradeoff). See §9 for how the QA matrix catches that.

---

## 3. `OVERLAY_PLACEMENTS` — reference table

Every row is copied from the `OVERLAY_PLACEMENTS` array (`workspaceGeometry.ts:143–365`). Fields
per `OverlayPlacement` (`:101–114`): `id`, `category`, `zone` (null for docked/modal), `priority`,
`yieldsTo`, `mobileMode`, optional `maxWidth`/`maxHeight`.

Legend for `yieldsTo`: **major** = the eight `MAJOR_OVERLAY_IDS`
(`gis-agent`, `market-chat`, `suitability-studio`, `valuation-appeal`, `geoprocessing-hud`,
`similar-parcels`, `compare-modal`, `osint-drawer`; `workspaceGeometry.ts:120–129`), spread as
`...YIELD_TO_MAJOR`. Priority semantics differ by context and are stated in §4: the placement
comment says a lower number wins the *stacking* argument (mirrors `--z-*`, `:106`); the *exclusive
band owner* is the highest-priority open member (`resolveExclusiveGroups`, `:507–520`).

| id | category | zone | priority | yieldsTo | maxWidth / maxHeight | mobileMode |
| :--- | :--- | :--- | ---: | :--- | :--- | :--- |
| left-dock | DOCK | (null) | 10 | modal | — | sheet |
| detail-drawer | DETAIL | (null) | 10 | modal | — | fullscreen |
| spatial-action-pill | PRIMARY_TOOL | top-center | 30 | omni-search, spatial-command-bar, major, modal | — | collapse |
| draw-toolbar | CONTEXTUAL_TOOL | top-right | 30 | major, modal | 288 / — | collapse |
| omni-search | SEARCH | top-center | 40 | modal | 672 / — | fullscreen |
| spatial-command-bar | SEARCH | top-center | 40 | omni-search, modal | 672 / — | sheet |
| buffer-panel | CONTEXTUAL_TOOL | top-right | 35 | major, omni-search, modal | 360 / — | sheet |
| intersection-panel | ANALYSIS | top-right | 35 | major, omni-search, modal | 380 / — | sheet |
| geoprocessing-hud | MAJOR_OVERLAY | bottom-left | 50 | modal | — | sheet |
| suitability-studio | MAJOR_OVERLAY | bottom-right | 50 | modal | — | fullscreen |
| valuation-appeal | MAJOR_OVERLAY | top-right | 50 | modal | — | fullscreen |
| spatial-action-hud | CONTEXTUAL_TOOL | bottom-center | 30 | major, modal | — | collapse |
| time-series-hud | CONTEXTUAL_TOOL | bottom-center | 32 | major, modal | — | collapse |
| similar-parcels-hud | ANALYSIS | bottom-center | 45 | modal | — | sheet |
| measurement-hud | CONTEXTUAL_TOOL | top-right | 30 | major, modal | — | sheet |
| map-compass | UTILITY | top-left | 20 | major, modal | — | collapse |
| traffic-status | STATUS | top-left | 20 | major, modal | — | hide |
| map-legend | UTILITY | bottom-left | 20 | major, modal | 285 / 420 | collapse |
| map-status-hud | STATUS | bottom-left | 20 | major, modal | — | hide |
| layer-attribution | STATUS | bottom-left | 20 | major, modal | — | hide |
| recent-activity | UTILITY | bottom-left | 20 | major, modal | — | hide |
| spatial-diagnostics | UTILITY | bottom-left | 20 | major, modal | — | hide |
| overview-minimap | UTILITY | bottom-right | 20 | major, modal | — | hide |
| map-control-stack | UTILITY | bottom-right | 20 | major, modal | — | collapse |
| filter-panel | ANALYSIS | top-left | 40 | major, modal | 320 / — | sheet |
| collaboration-panel | ANALYSIS | top-right | 40 | major, modal | 320 / — | sheet |
| viewport-status-bar | STATUS | (null) | 60 | modal | — | collapse |
| canvas-status-overlay | STATUS | top-center | 60 | modal | — | collapse |
| modal | MODAL | (null) | 50 | (none) | — | fullscreen |

Notes that are load-bearing and verifiable:

- `getPlacement(id)` (`:369–371`) is the read path used by `MapOverlay` and by `OmniSearchPalette`
  (`OmniSearchPalette.tsx:865`) so caps cannot drift between an in-canvas surface and a portal one.
- Several `MAJOR_OVERLAY_IDS` (`gis-agent`, `market-chat`, `similar-parcels`, `compare-modal`,
  `osint-drawer`) appear as yield **targets** and as `majorOverlay` band members but have **no
  `OVERLAY_PLACEMENTS` row** — they are reported-open by `MapPage`, not zone-placed surfaces.
  (`resolveYields` iterates placements and only needs the target to be present in the open set,
  `workspaceGeometry.ts:489–501`.)

---

## 4. Exclusive bands and invariants

`resolveExclusiveGroups` (`workspaceGeometry.ts:507–520`) enforces **at most one owner per band**.
For each band it filters the open ids to its membership, sorts by `priority` descending, and takes
`[0]` — so the **band owner is the highest-priority member that is currently open**; the registry
closes the losers. The four bands, exactly as coded:

| Band key | Membership (open → owner is highest priority) |
| :--- | :--- |
| `primaryTool` | spatial-action-pill, draw-toolbar |
| `search` | omni-search, spatial-command-bar |
| `contextualTool` | buffer-panel, measurement-hud, intersection-panel, spatial-action-hud, time-series-hud |
| `majorOverlay` | the eight `MAJOR_OVERLAY_IDS` |

Two quirks worth knowing when editing the array: `draw-toolbar` is in the `primaryTool` band even
though its `category` is `CONTEXTUAL_TOOL`; and `buffer-panel`/`intersection-panel` share top-right
with `valuation-appeal` but sit in the `contextualTool` band, not the major band.

Invariants that hold across the layer:

- **One owner per band** — as above, resolved in the registry (`exclusiveOwners`,
  `overlayRegistryStore.ts:110, 143, 118–125`).
- **At most one major overlay** — the `majorOverlay` band yields a single owner.
- **Search exclusivity** — `search` band picks one of `omni-search` / `spatial-command-bar`;
  `spatial-command-bar` additionally declares `yieldsTo: ['omni-search', …]`.
- **Yielding** — `resolveYields` (`workspaceGeometry.ts:489–501`) returns ids to hide: a surface
  yields when any open id is in its `yieldsTo` list, never to itself. The registry stores this as
  `yielding` (`overlayRegistryStore.ts:108–109`); `MapOverlay` reads `useIsYielding(id)` and returns
  `null` (`MapOverlayZone.tsx:135–137, 155, 158`).
- **Caller `hidden` is separate from registry yielding.** `MapOverlay` returns `null` on
  `hidden || yielding` (`MapOverlayZone.tsx:158`), so a parent can unmount a surface without asking
  the registry's permission (ADR 0011 §4).
- **Modal interaction lock** — a blocking surface paints a scrim tagged `data-overlay-modal-lock`
  so QA counts it as a lock, not a competing surface. The only in-source instance is the OmniSearch
  scrim (`OmniSearchPalette.tsx:899`, comment at `:60–61`).
- **Dock occupancy is authoritative** — a dock reserves real width; every other bound derives from
  it (see §7). `overlayRegistryStore` still owns a legacy `activeMajorOverlay` /
  `isAnyMajorOverlayActive` HUD-minimisation signal (`overlayRegistryStore.ts:58–66, 92–130`) that
  surfaces may subscribe to; this is separate from, and predates, the geometry `majorOverlay` band.
- **Map-mode FSM** — the registry also owns the map interaction mode
  (`MapMode = 'idle' | 'select' | 'draw' | 'measure' | 'buffer'`) behind the guarded
  `MAP_MODE_TRANSITIONS` table (`overlayRegistryStore.ts:68–76, 132–139`); it is not a placement
  concern but lives in the same store.

---

## 5. The occupancy bus, as a data-flow pipeline

```
workspaceGeometry.ts                     (pure contract: placements, chrome, insets, css var map)
        │  buildWorkspaceCssVars / computeSafeAreaInsets / resolveYields / resolveExclusiveGroups
        ▼
workspaceGeometryStore.ts                (zustand: leftDockWidth, rightDockWidth, viewport w/h,
        │                                  isDesktop, isDragging + memoised insets)
        │  publish() — recomputes insets on WRITE, ignores sub-pixel churn
        ▼
useWorkspaceGeometry.ts                  (the ONLY writer of the store. ResizeObserver on the
        │                                  [data-panel-id] panels + one-rAF coalescing + matchMedia
        │                                  '(min-width: 1024px)'. useLayoutEffect measures before
        │                                  first paint; also re-measures on 'capewise:map:resize'.)
        ▼
CSS custom properties — written on the WORKSPACE ROOT and mirrored on documentElement (:root)
        │  --map-safe-top/-right/-bottom/-left/-width/-height, --dock-left-width, --dock-right-width,
        │  --map-control-rail, --map-scale-rail, --map-corner-left, --map-corner-right, --map-corner-band
        ▼
consumers, three kinds:
  • MapOverlayZone / MapOverlay  (in-tree surfaces read the vars via ZONE_STYLE)
  • .map-search-band             (shared CSS primitive for the portal search band)
  • portal surfaces              (body-level portals read :root because they sit outside the root)
        ▼
map camera padding               (MapPage reads the store insets to pad the MapLibre camera)
```

The two facts that make this a single authority, both from `useWorkspaceGeometry.ts`:

- **Portal mirroring.** `applyVars` writes every custom property twice — once on the workspace root
  (`:79`) and once on `document.documentElement` (`:84`) — because portal-mounted surfaces (command
  palette, modals) render into `<body>` and cannot inherit from the root (`:80–83`). The header is
  explicit that removing the `documentElement` copy would force portals to invent their own offsets
  (`:44–48`).
- **Unmount cleanup.** On unmount, the effect removes the mirrored properties from `documentElement`
  (`:157–161`) so leaving `/app/map` does not leave stale dock widths that other pages' portals would
  compose against.

Churn threshold: `EPSILON_PX = 0.5` (`workspaceGeometryStore.ts:57`); `changed()` (`:82–90`) is the
guard, so resize jitter below half a pixel never re-renders. Insets are computed on write, not in
selectors (`:36–38`), giving consumers a stable object reference. The store deliberately holds **no
overlay identity/lifecycle** — that stays in `overlayRegistryStore` (`:20–21, 42–46`).

Panel contract (`useWorkspaceGeometry.ts:62–66`): `PANEL_IDS = { leftDock: 'left-discovery',
rightDock: 'detail-drawer', viewport: 'map-viewport' }`, observed via
`root.querySelector('[data-panel-id="…"]')`. This matches `WorkspacePanelLayout`'s `<Panel id>`
values because react-resizable-panels 2.1.7 mirrors each Panel's `id` prop to a `data-panel-id`
attribute on the rendered element (verified in `node_modules/react-resizable-panels/dist/…esm.js`,
`"data-panel-id": panelId`). If the detail drawer's `map-viewport` query misses, `viewport` falls
back to `root` (`:92`).

---

## 6. Escape hierarchy

`ESCAPE_PRIORITY` (`useWorkspaceEscapeDispatcher.ts:51–60`) — **lowest number wins** (the dispatcher
selects the minimum-priority active layer, `selectEscapeLayer` `:79–87`).

| Level | Value | Typical owner |
| :--- | ---: | :--- |
| `modal` | 10 | blocking modals / the interaction-lock scrim |
| `majorOverlay` | 20 | gis-agent, market-chat, studios, geoprocessing HUD |
| `search` | 30 | OmniSearchPalette, spatial-command-bar |
| `contextualTool` | 40 | buffer / measurement / intersection / HUDs |
| `primaryTool` | 50 | spatial-action-pill, draw-toolbar |
| `utility` | 60 | legend, compass, minimap |
| `detail` | 70 | right detail drawer content |
| `dock` | 80 | the docked panels |

The single-dispatcher rule:

- **Exactly one `window` `keydown` listener** is installed, regardless of how many layers register
  (`useWorkspaceEscapeDispatcher.ts:98–122`). The dispatcher calls `preventDefault` +
  `stopPropagation` on the winning layer so late-registered listeners cannot also react (`:107–109`).
- It is **reference-counted** (`dispatcherMounts`, `:95, 114–120`), so two mounts can never install
  two listeners and let two layers answer one Escape.
- **`AppLayout` owns the mount**, not `MapPage`. `useWorkspaceEscapeDispatcher()` is called in
  `AppLayout.tsx:110`, above the `isAuthReady` early return (`:116`). The reason is explicit
  (`:59–61, 108–109` and the dispatcher header `:38–41`): `OmniSearchPalette` is shell chrome
  available on **every `/app` route** and registers a `search` layer, so search dismissal must work
  off `/app/map` too.
- A surface registers via `useEscapeLayer(id, priority, handler, active)` (`:130–149`); `isActive`
  must be cheap and side-effect free (read on keypress, `:46`). Layers live outside React state so
  registration does not re-render the workspace (`:36–37`).

---

## 7. Dock mounting and real-width reservation

**Principle:** docked panels reserve real width; they never float over the map. The right detail
drawer is the reference implementation (ADR 0011 §1).

- `WorkspacePanelLayout` renders the right dock's `Panel` + resize handle **only while
  `isDetailOpen`** (`WorkspacePanelLayout.tsx:711–741` tri-panel and `:883–911` legacy). Because the
  dock is a flex sibling inside the `PanelGroup` (react-resizable-panels **2.1.7**, pinned in
  `package.json:92`), opening it subtracts real width from `map-viewport` and closing it hands that
  width back — `useWorkspaceGeometry` then measures the reclaimed `data-panel-id="map-viewport"`
  box and republishes the safe area. The header records that the *previous* design kept the panel
  permanently mounted and drove it from an imperative handle, but the effect never fired, so the dock
  held a dead 28 % grow with no content (`:52–58`, ADR 0011 §1 "Before 957 px / 537 px dead dock").
- **Collapse == close.** Dragging the dock to `collapsedSize` is translated into a close request
  through `onResize` (`:727–732`, `:899–902`) so the drag gesture and the drawer's own close button
  cannot diverge.
- **Panel constraints (from the rendered `Panel` props, not invented):**
  - Tri-panel (`leftPanelContent` supplied): `left-discovery` minSize 16 / maxSize 35 / defaultSize 22;
    `map-viewport` minSize 30; `detail-drawer` minSize 20 / maxSize 45 / defaultSize 28, collapsible
    `collapsedSize={0}`. Persisted group id `map-workbench-3panel-v1` (`:627–628, 673–675`).
  - Legacy 4-panel: `sidebar` (15/30/20), `layer-panel` (15/25/18), `map-viewport` (min 30),
    `detail-drawer` (20/45, defaultSize 30). Persisted group id `map-workspace-layout` (`:745–831`).
- **Collapsed left rail measurement.** The left dock is measured as the live pixel width of
  `[data-panel-id="left-discovery"]` (`useWorkspaceGeometry.ts:90, 98`); when collapsed the panel
  sits at `collapsedSize=0`, so its measured width is 0 and `--dock-left-width` collapses with it.
  A collapsed rail still shows an edge-affordance expand button inside the viewport
  (`WorkspacePanelLayout.tsx:689–704` tri-panel; `:842–877` legacy) — that affordance is a viewport
  overlay, not dock occupancy.
- **Recomposition on constrained viewports (Decision E).** On desktop with `window.innerWidth < 1280`,
  opening the detail dock collapses the layer panel (`:398–406`), and opening the layer panel requests
  the dock close (`:440–444`). The dock's own occupancy is expressed by mounting it, so these effects
  deliberately do **not** drive the detail handle (`:395–397`).
- **Settled-layout signal.** `triggerMapResize()` dispatches `capewise:map:resize` + a `resize` event
  on the next animation frame and again at 120 ms after CSS transitions (`:114–123`), fired on drag
  end, expand/collapse and layout change. `useWorkspaceGeometry` listens for `capewise:map:resize`
  and re-measures (`useWorkspaceGeometry.ts:143–145`) — the ResizeObserver entry may not be pending
  once widths have settled, so this is the belt-and-braces re-measure.
- **Mobile/tablet (<1024px).** Docks are not flex siblings at all — they render as slide-over sheets
  with a backdrop (`:499–614`); the narrow-mobile detail sheet is a Vaul drawer with snap points
  `[0.4, 0.75, 0.95]` (`:568–571`). The Group layout persistence is bypassed on this path.

---

## 8. Responsive strategy by breakpoint

The composition layer encodes **three** concrete breakpoint behaviours; everything else is
governed by the 1024 switch plus point-in-time chrome. The chrome constants in §2 are measured at
**1920×1080**, so at other widths they behave as documented there (gap/overlap risk, not a crash).

| Width | What actually happens (source-verifiable) |
| :--- | :--- |
| 1920 | Reference measurement width for `WORKSPACE_CHROME` (`workspaceGeometry.ts:50–52`). Docks real; all zones inset by the measured corner/scale rails. |
| 1600 / 1440 | No dedicated code. Same desktop branch as 1920 (`isDesktop` at `min-width:1024`); chrome constants are unchanged, so corner/scale reserves stay 1920-measured while the canvas narrows. QA sweeps these widths (§9) to catch stale-constant gaps. |
| 1280 | Decision E threshold: below `window.innerWidth < 1280`, opening the detail dock auto-collapses the layer panel and vice-versa (`WorkspacePanelLayout.tsx:400, 442`). At/above it both can coexist. |
| 1024 | The desktop breakpoint. `matchMedia('(min-width: 1024px)')` (`useWorkspaceGeometry.ts:68`) sets `isDesktop`; drives whether `computeSafeAreaInsets` reserves the toolbar/status bands or just a gutter (`workspaceGeometry.ts:449–450`), the `.map-search-band` dock-aware rule (`index.css:361–368`), and the dock-vs-sheet layout switch (`WorkspacePanelLayout.tsx:372, 499`). Below it, `MapOverlay` suppresses any surface whose `mobileMode === 'hide'`. |
| 768 | Tablet band. Vaul mobile drawer path keys off `max-width: 767px` (`isNarrowMobile`, `WorkspacePanelLayout.tsx:373`); at 768–1023 the detail/left panels use slide-over sheets (`:598–609`). |
| 390 | Smallest mobile. No 390-specific code in this layer; it is `<767` (Vaul bottom sheet, `snapPoints [0.4, 0.75, 0.95]`) and `<1024` (hide-mode surfaces suppressed). Header/`min-width` behaviour comes from Tailwind responsive utilities elsewhere. |

**What `mobileMode` does.** Declared values are `hide | collapse | sheet | dock | fullscreen`
(`MobileMode`, `workspaceGeometry.ts:99`). The **only** value the composition layer enforces is
`hide`: `MapOverlay` returns `null` when `!isDesktop && placement.mobileMode === 'hide'`
(`MapOverlayZone.tsx:168`). The other four are **declarative intent** the owning component must
honour itself (sheet/dock = render as a slide-over, collapse/fullscreen = compact/expand) — the
workspace records them and QA measures the result, but does not mechanically act on them. Rows
currently on `hide`: traffic-status, map-status-hud, layer-attribution, recent-activity,
spatial-diagnostics, overview-minimap.

---

## 9. Testing strategy

There is **no vitest, jsdom or React Testing Library** in this repo (verified: `package.json` has
only `tsx --test` scripts — `test:security` at `:14`, `test:cct` `:22`, `test:planning` `:23`; no
`vitest`/`jsdom`/`@testing-library` dependency). Geometry correctness is therefore proven two ways:

**a. Pure node tests via `tsx --test`.** The contract functions are pure and DOM-free
(`workspaceGeometry.ts` imports no React/store/map lib, `:31–32`), so `computeSafeAreaInsets`,
`buildWorkspaceCssVars`, `resolveYields` and `resolveExclusiveGroups` can be exercised in a
`tsx --test` file exactly like `test:security` runs its guardrail suite. This is the repo convention
for any logic that needs no browser.

**b. Browser composition matrix (the regression driver).**

- `scripts/qa/map-workspace-composition.mjs` — a Playwright collector (browser identity
  `chromium.launch({ channel: 'chrome', headless: true })`, script `:48, 285`). It navigates
  `BASE/app/map` with `waitUntil: 'domcontentloaded'` (`:296`) and waits for `#map-canvas`
  (`:298`) — it does **not** use `networkidle`. It reads each surface's `getBoundingClientRect()`
  (`collectSurfaces`, `:142, 183, 193`), computes **pairwise overlap collisions**
  (`:252–270`) and **canvas occlusion percentage** (`canvasOcclusionPct`, `:282`), preferring
  `data-overlay-id` for identity and falling back to `[data-panel-id="…"]` dock probes (`:33, 122`).
  Output is per-cell `surfaceCount / collisions / occlusion / consoleErrors` (`:327–328`).
- `scripts/qa/summarize-composition-matrix.mjs` — a read-only summariser over
  `artifacts/composition/**` that prints the state × viewport matrix and writes
  `artifacts/composition/matrix.json`. A cell is **PASS** only when the probe proved the state was
  reached: `stateReached !== true` ⇒ **BLOCKED** (not FAIL, because the geometry was never observed,
  `:34–38, 76`), `collisions.length > 0` ⇒ **FAIL** (`:77–81`). Console errors count toward FAIL.
  `collisions` is the measured overlap list, the single PASS/FAIL signal, not a CSS inference
  (`:44–45`).

**How to run.** Start the dev server on **port 3000** (`npx tsx server.ts`, `http://localhost:3000`;
the script defaults `BASE` to that and honours `BASE_URL`, `:20, 59`), then run the collector and the
summariser. Never switch the collector to `networkidle` — the SPA keeps long-lived Firestore /
map-tile connections open, so `networkidle` never settles and the run would hang or time out; the
`#map-canvas` selector wait is the real readiness gate.

---

## §Deferred

Open work the ADR 0011 acceptance explicitly carried, each verified against source on 2026-10-02.
Two of the initially-listed items were found **already resolved** and are noted as such rather than
kept open.

1. **Top-right column / compass / collapsed-left-rail collisions at 1024×768 and 1280×800 — in flight.**
   The chrome constants are single-measurement (1920×1080, §2), so the top-right stack, `map-compass`
   (top-left) and the collapsed-rail edge affordance have not been proven collision-free at those two
   widths. Resolution = run the §9 matrix at `1024×768` and `1280×800` and reconcile any FAIL cells.

2. **Surfaces still self-positioning instead of using `MapOverlayZone` — in flight.** Verified by
   grep: `MapOverlayZone` is rendered only twice in `MapPage.tsx` (`:6497` bottom-center, `:6605`
   bottom-left), so the following are still placed outside the zone layer (their files exist and
   self-position with `absolute`/`fixed`/`bottom-6`/`left-1/2`, or are rendered raw in `MapPage`):
   `UnifiedIntelligenceRail` (`src/components/agent/`), `ArcGisSpatialGeoprocessingHUD`,
   `SpatialSuitabilityStudioDrawer`, `ValuationAppealStudioDrawer` (`src/components/valuation/`),
   `MapRightRail` (`src/components/map/rail/`, rendered raw at `MapPage.tsx:7014`), `OverviewMiniMap`,
   `MapCompass`, `DrawToolbar`, `SelectionToolbar` (`src/components/map/selection/`),
   `ParametricBufferPanel` (`src/components/map/buffer/`), `IntersectionResultsPanel`
   (`src/components/map/intersection/`), `ViewportStatusBar`.
   **Dropped as already resolved (verified):** `MapLegend` and `SpatialActionHUD` — both are now
   wrapped in `MapOverlay` inside a `MapOverlayZone` (`MapPage.tsx:6606` `id="map-legend"`;
   `:6498` `id="spatial-action-hud"`), and `SpatialActionHUD`'s former `absolute bottom-6 left-1/2`
   offset survives only in a change-note comment (`SpatialActionHUD.tsx:51`), not in its rendered
   root. (`layer-attribution` and `recent-activity` are likewise already in the bottom-left zone.)

3. **Duplicated `--z-*` theme family in `src/index.css` — in flight.** Two families with overlapping
   values coexist: the canonical semantic scale `--z-canvas 0, --z-hud 10, --z-controls 20,
   --z-panel 30, --z-overlay 40, --z-modal 50, --z-toast 60, --z-emergency 70` (`index.css:118–126`)
   and a "Companion" set `--z-overlays 10, --z-rail 30, --z-drawer 40, --z-dialog 50`
   (`index.css:182–188`). Four of the companion values duplicate canonical levels (10/30/40/50).
   Consolidation candidate; until then the composition layer cites only the canonical scale.

4. **Remaining independent Escape listeners not yet migrated to `useEscapeLayer` — in flight.**
   Verified by grep: the **only** consumer of `useEscapeLayer` is `OmniSearchPalette.tsx` (call at
   `:250`). `useEscapeLayer` was built to replace "fourteen separate window-level keydown listeners"
   (`useWorkspaceEscapeDispatcher.ts:5–8`), and 17 files still own a `window.addEventListener('keydown'…)`
   Escape handler, including `UnifiedMapControlStack`, `MapLegend`, `MapController`, `TimeSeriesSliderHUD`,
   `FloatingMapFAB`, `SpatialActionPill`, `SaveMapDialog`, `AddLayerDialog`, `AddBookmarkDialog`,
   `OpenDataPortalExplorerModal`, `CadastreDataTableModal`, `DataAttributionModal`,
   `DealDossierDrawer`, and the Zen-Mode branch in `MapPage.tsx:3124`. (Some are element-level
   `onKeyDown` within an already-focused dialog and are legitimate; the window-level ones are the
   migration targets.)

5. **The `capewise:hud:exclusive-expand` DOM event bus — still live, retirement in flight.** The ADR
   §"Known limits" and the task framing treat this as the retired legacy expansion-exclusion channel.
   Source says otherwise: it is **actively dispatched and subscribed** in at least `MapLegend`,
   `TimeSeriesSliderHUD`, `MapController`, `FloatingMapFAB`, `OverviewMiniMap`,
   `SpatialDiagnosticsOverlay`, `DrawToolbar`, and `MapPage` (`:643, 4219, 4265`). It currently runs
   **in parallel** with the geometry `majorOverlay` band rather than having been replaced by it.
   Correct follow-up is to migrate these HUDs to the registry and then retire the bus — not to assume
   it is gone.

---

*Unaffected by design (carry-forward from ADR 0011 §Consequences):* this layer reaches none of the
EPSG:4326 `[longitude, latitude]` interchange, Null-Island rejection, parcel/zoning geometry,
`coctFY2025()`, tenant isolation or evidence-provenance contracts.
