<!--
FILE: docs/ui-ux/agent-ui-ux-audit.md
PURPOSE: UI/UX design document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# UI/UX Audit — CapeWise Landing + Map (2026-09-05)

Sources: parallel explore forensics (landing 17 files; map 74/74 files incl.
`MapPage.tsx` 6368 lines), browser snapshots/screenshots (desktop + 500px),
Lighthouse MCP audits. All claims cite file:line.

## Landing (`/` — `src/pages/Landing.tsx` + `src/components/landing/`)

Structure (FACT): `App.tsx:193-194` mounts `LandingPage` in `PublicLayout`;
`Landing.tsx:60-87` composes Banner → 3D bg → Hero → CustomerSolutions →
FeatureCards → Pricing → SpatialStory → Analytics(lazy) → Workflow → CTA.
`GlobeSection`/`InteractiveGlobe`/`FlythroughScrollScene`/`FlyoutPanels` are
UNMOUNTED (zero live cost — kept, never delete per constraint).
LCP candidate: hero H1 text (`HeroSection.tsx:84-94`).

Issues found → disposition:
- Nested `<main>` (`Landing.tsx:62` inside `PublicLayout.tsx:126`) → FIXED
  (root is now `<div>`; single `main#main-content` verified in browser).
- Remote noise texture (`transparenttextures.com`, `Landing.tsx:84`) → FIXED
  (same-origin inline SVG via `.landing-noise` in `src/index.css`).
- CTA row overflow at 320px (`CustomerSolutionsSection.tsx:260`) → FIXED
  (`flex-wrap`).
- Minimap HUD collision <340px, 3D-chip crowding at 768–1024px, chart tick
  crowding <420px → documented risks; HUD/panel width caps applied to map
  panels; landing HUD accepted (cosmetic, no overlap at ≥360px).
- Pricing knob `w-4.5/translate-x-5.5` non-standard utilities → left as-is,
  renders correctly in Tailwind v4 (verified visually via snapshot).

## Map (`/app/map` — `MapPage.tsx` + `src/components/map/` 73 files)

Viewer hierarchy (FACT): `MapPage` → left rail (lookup/LayerPanel/Filter/
Environmental) + center `UnifiedMapContainer` (relative host, ResizeObserver)
→ react-map-gl MapLibre canvas + `SourceManager` (raster-under-vector, no
`beforeId`) → thematic/buffer/selection/draw layers → absolute HUDs →
`RightDetailDrawer` (fixed right, `w-full` mobile / 400px desktop) + fullscreen
modals. `CoreMapViewer` (Google 3D) mounts only when `is3DMap`.

Control-positioning map: top-center pill stack (SelectionToolbar +
status/loading pills + Similar Parcels HUD); top-left compass + Draw chrome;
top-right GIS Tools + Radius/Buffer/Measurement/GisAgent panels;
bottom-center Context bar + TimeSeries + Parcel dashboard (show-one-at-a-time);
bottom-left legend + attribution + scale + activity; bottom-right FAB +
MapController + minimap + Suitability + MarketChat; footer ViewportStatusBar.

Obstruction findings → disposition (all controls preserved; collapse/defer/
reposition only):
- Fullscreen modals (Cadastre z-150, StreetView z-999/9999, dialogs z-50) →
  kept; all `isOpen`-gated, never auto-open (verified).
- Bottom-right pile-up → mitigated: `capewise:hud:exclusive-expand` bus
  extended one-way — opening Suitability/MarketChat/GisAgent collapses
  transient HUDs; task panels never auto-close (`MapPage.tsx` 3 dispatch sites).
- Right drawer covers map on mobile → kept (drawer pattern + drag-handle
  dismiss); offsets apply ≥768px only.
- Fixed-width cards (`RadiusResultsPanel` 360px, `SiteMeasurementHUD` 320px,
  `DrawingStyleEditor`/`RecentActivityPanel` w-80) → all capped with
  `max-w-[calc(100vw-2rem)]`.
- Parcel dashboard vs Context bar vs TimeSeries triple-stack → kept with
  show-one-at-a-time gating (verified in code).

Per-component verdicts: 74/74 classified (keep / improve / consolidate /
split / replace) — full tables live in subagent reports (this run). No
component removed. `MapPage.tsx` 6368-line split recommended but NOT attempted
(risk > benefit; header records extraction direction).
