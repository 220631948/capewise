<!--
FILE: docs/superpowers/specs/2026-09-05-capewise-landing-3d-design.md
PURPOSE: Superpowers campaign spec, plan, or state document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Landing — 3D "Urban Intelligence Terrain" Design Spec

Date: 2026-09-05
Status: APPROVED (user gate round 2, option "Approve as written")
Supersedes: none (first 3D landing redesign spec)

## 1. Goal

Replace the decorative landing backdrop with a serious, data-true 3D GIS
experience: pitched terrain of Cape Town + curated urban-intelligence inspect
points, presented as a continuous spatial story across the landing page.

## 2. Locked decisions (question-tool round 1)

- Concept: **3D urban intelligence scene** (MapLibre terrain + pitched camera;
  extends existing stack, no new deps).
- Scope: **Full-page redesign** (hero → intelligence → layers → property →
  modules → CTA arc), executed incrementally (hero first).
- Perf bar: **Hard 100s on A11y/BP/SEO + honest Perf with documented
  blockers** — no gaming, all Perf blockers written into
  `docs/qa/lighthouse-baseline.md`.
- Interactivity: **Cinematic camera + 2-3 inspect points** (auto sweep +
  user-triggered fly-to + progressive data cards).

## 3. Tech approach (no new dependencies)

- `maplibre-gl` (locked 5.24.0) — terrain via raster-dem source +
  `terrain` style property + `hillshade` layer.
- Keyless sources only (LandingMiniMap precedent, no API keys):
  - Base: Esri World_Dark_Gray_Canvas raster tiles (attribution per existing
    lock-in) or Esri World_Imagery for satellite pass with required
    attribution.
  - DEM: `https://demotiles.maplibre.org/terrain-tiles/tiles.json`
    (terrarium encoding) — same landing-preview-only self-host note as the
    existing glyphs doc comment in LandingMiniMap.
- Fixture inspect points are real Cape Town coordinates with real CoCT
  valuation/planning copy consistent with `LiveMvpGisCard` fixtures
  (GV2025 roll, MPBL Observatory C3 hotspots).
- `three` / `@react-three/*` / `deck.gl`: NOT installed, NOT added for this
  concept (deck.gl removal `597c439` stands).
- Orphaned components `GlobeSection`/`InteractiveGlobe` (cobe) stay
  orphaned — globe concept rejected; no reintroduction without justification.

## 4. Phase slice architecture

### Phase 6 — Hero 3D map (this first implementation slice)

New components:
- `src/components/landing/TerrainHeroMap.tsx`
  - Full-bleed absolute background map behind hero copy.
  - Style: Esri dark-gray canvas base + hillshade + terrain
    (exaggeration ~1.6), pitch ~62, bearing sweep over Cape Point →
    Table Mountain → CBD basin.
  - `interactive: false`, role/aria: decorative background region with
    inspect-point overlay controls rendered as real `<button>`s outside the
    canvas (keyboard + pointer unified).
  - Lazy init: `IntersectionObserver` + `requestIdleCallback` fallback; a
    static gradient/"poster" layer renders first (no layout shift; fixed
    aspect height `min-h-screen` container already exists).
  - Three inspect points (real coords, EPSG:4326, null-island guard
    reused): CBD (valuation core), Khayelitsha corridor (C3 hotspots),
    Cape Point / coastal belt (zoning coverage). Click/Enter →
    `flyTo({ center, zoom, pitch, bearing })` + data card swap.
  - Props: `onActivePoint?: (id: string) => void` for the copy dock.
- `src/components/landing/HeroScen eFallback.tsx` (SVG isometric city panel;
  filename without space in actual code: `HeroSceneFallback.tsx`)
  - Static layered-polygon isometric skyline + labelled points; identical
    copy hierarchy to hero; hairline grid + `surface-*`/`primary-*` tokens.
- `HeroSection.tsx`: mounts `TerrainHeroMap` as background layer
  (`aria-hidden` canvas) + inspect-point chip row; keeps existing
  H1/badge/CTA (SEO/LCP eager) and lazy `LiveMvpGisCard`.
  - `prefers-reduced-motion` OR no WebGL OR `max-width: 768px` →
    HeroSceneFallback instead of MapLibre (decided once at mount; no
    runtime flash).

### Phase 7-8 — Section arc + interactivity

- `SpatialStorySection` rebuilt as scroll-synced camera states (reuses
  `FlythroughScrollScene` shell pattern where it fits; otherwise
  IntersectionObserver + framer-motion useScroll).
- Each downstream section gets a "source chip" (data provenance:
  CoCT open data / ArcGIS FeatureServer) — reinforces trust and documents
  the third-party blocker honestly.
- Ill-defined sections are reworked one at a time with per-phase
  question gates (as the todo list already encodes).

### Phase 9-13 — Fallbacks, perf, a11y, QA

- Perf: tile budget caps (maxTileCacheSize, conservative maxzoom),
  poster-first hero, `prefers-reduced-motion` disables camera animation.
- P7b: Firebase Auth deferral on public routes so `vendor-firebase`
  (921 729 B) leaves the landing critical path.
- Lighthouse: Landing Perf targets — desktop ≥95 honest, mobile ≥60
  documented (historical mobile LCP/TTI is profiler + ArcGIS proxy bound,
  not fixable in this scope; documented as blocker).
- Verification per phase: `npx tsc --noEmit`, `npm run build`,
  `npx eslint --quiet "src/"`, playwright browser smoke (NOT
  chrome-devtools MCP — profile conflict).

## 5. Guardrails

- Every visual element traces to GIS data or Cape Town geography; no
  decorative neon/orbital/globe ornament.
- AGENTS.md §10: every edited/created source file carries/updates the
  exact FILE header contract; CHANGE NOTES appended with date.
- `@turf/turf` buffer/geo math stays client-side exactly as today.
- Attribution control mandatory on every MapLibre surface (existing
  LandingMiniMap rule).

## 6. Risks / documented blockers (pre-registered)

- demotiles DEM is a preview endpoint — production self-host of DEM +
  glyphs remains follow-up work (already noted in LandingMiniMap).
- Mobile Lighthouse numbers remain proxy/profile-bound; hard-100 claim
  applies to A11y/BP/SEO only, honest Perf otherwise.
- package.json/lockfile drift (maplibre ^6.6.0 vs installed 5.24.0; vite
  ^8.2.2 vs 6.4.3) is external-actor state; not silently "fixed" here.
