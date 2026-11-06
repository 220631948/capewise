<!--
FILE: docs/architecture/hero-unified-canvas.md
PURPOSE: System or integration architecture document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Unified Hero Canvas Architecture

**File:** `docs/architecture/hero-unified-canvas.md`
**Version:** 2.0
**Status:** APPROVED — implementation reference (2026-09-09)
**Created:** 2026-09-09
**Approved decisions (interview round 2):**
- Parcel data: **Static GeoJSON** module constant (~50–100 CoCT CBD parcels), zero network dependency
- Hero interaction: **Full sandbox overlay** — LiveMvpGisCard behavior (search, buffer toggle, zone overlay, erf details) moves INTO the unified canvas as an overlay panel
- Sandbox default: **Collapsed, expand-on-hint** — shows "Inspect properties" hint; expands on click (progressive disclosure)
- Section changes: Delete `AnnouncementBanner`, Replace `WorkflowSection` (spatial workflow strip: Buffer → Parcels → Intersect → Valuations → Export), Delete/ground `AnalyticsPreview`

---

## 1. Executive Summary

Replace the current split-hero pattern (dual WebGL contexts: TerrainHeroMap backdrop + LiveMvpGisCard sandbox) with a **single unified MapLibre GL canvas** that renders terrain, 3D buildings, parcel polygons, analysis buffers, and animated data flows — all composited in one WebGL context.

**Core message:** "CapeWise is a professional GIS tool" — capability-first, not decoration-first.

---

## 2. Problem Statement

### Current Hero Issues
| Issue | Detail |
|-------|--------|
| Dual WebGL contexts | TerrainHeroMap (background canvas) + LiveMvpGisCard (sandbox overlay) = 2 GPU contexts, ~40% memory overhead |
| 3 competing CTAs | "Explore the Map" / "Explore the Dashboard" / "Try GIS Sandbox" — no clear hierarchy |
| Verbose copy | 18-word H1 with line-break penalty on tablet |
| Dead visual weight | 5 unused 3D components (ThreeDMapBackground, FlythroughScrollScene, FlyoutPanels, GlobeSection, InteractiveGlobe) consuming bundle space |
| No visual progression | No scroll-synced narrative — all 3 hero elements fight for attention on load |

---

## 3. Design Principles

1. **Single WebGL context** — one MapLibre instance, all layers composited
2. **Capability-first** — show what CapeWise does (spatial analysis) before asking for action
3. **Cinematic not gimmicky** — camera tells a story, not a showreel
4. **Progressive reveal** — scroll-synced section progression, each beat adds meaning
5. **Dead code elimination** — remove 5 unused components, remove `cobe` dependency

---

## 4. Unified Canvas Architecture

### 4.1 Component Hierarchy

```
HeroSection (root, full-viewport)
├── TerrainHeroMap              (unified MapLibre instance — single WebGL)
│   ├── Terrain RGB DEM        (existing — elevation shading)
│   ├── Terrain hillshade       (existing — shadow relief)
│   ├── Terrain contour lines   (existing — zoom-dependent visibility)
│   ├── Buildings fill-extrusion (NEW — OpenFreeMap vector tiles, z15+)
│   ├── Parcels GeoJSON fill    (NEW — Cape Town parcels, animated opacity)
│   ├── Analysis buffers        (NEW — Turf.js ring polygons, dashed stroke)
│   ├── Data flow lines         (NEW — animated arc/path layers)
│   └── Labels                   (existing — road/place labels, z10+)
├── HeroCopy                     (NEW — text overlay, left-aligned)
│   ├── Pre-headline badge      ("Urban Property Intelligence")
│   ├── H1                      (max 8 words, responsive line-breaks)
│   ├── Subtext                 (1 sentence, capability statement)
│   └── CTA group               (1 primary + 1 ghost — max 2)
├── LayerToggles                 (NEW — bottom-right pill group)
│   ├── "Buildings" toggle
│   ├── "Parcels" toggle
│   └── "Analysis" toggle
├── SandboxPanel                  (evolved FROM LiveMvpGisCard — full sandbox overlay)
│   ├── Collapsed default: "Inspect properties" hint pill
│   ├── Expanded: search, buffer toggle, zone overlay, erf details
│   ├── Buffer creation triggers camera pullback (sandbox-driven camera)
│   └── Closes to hint pill without losing state
└── ReducedMotionFallback       (static SVG — replaces HeroSceneFallback)
```

### 4.2 MapLibre Layer Stack

| # | Layer ID | Type | Source | Zoom Range | Purpose |
|---|----------|------|--------|------------|---------|
| 0 | `terrain-rgb` | Raster DEM | MapTiler terrain-rgb | 0–22 | Elevation shading (existing) |
| 1 | `hillshade` | Hillshade | Derived from DEM | 0–22 | Shadow relief (existing) |
| 2 | `contour` | Line | OpenFreeMap tiles | 6–18 | Topographic contour (existing) |
| 3 | `buildings` | Fill-extrusion | OpenFreeMap vector (`building`) | 15–22 | 3D buildings — **NEW** |
| 4 | `parcels-fill` | Fill | GeoJSON inline (erf polygons) | 14–22 | Parcel boundaries — **NEW** |
| 5 | `parcels-stroke` | Line | Same GeoJSON | 14–22 | Parcel edge lines — **NEW** |
| 6 | `analysis-ring` | Fill | Turf.js buffer GeoJSON | 12–22 | Analysis buffer ring — **NEW** |
| 7 | `analysis-ring-stroke` | Line | Same GeoJSON | 12–22 | Dashed ring boundary — **NEW** |
| 8 | `data-flows` | Line | GeoJSON (animated coords) | 8–22 | Animated arc paths — **NEW** |
| 9 | `labels` | Symbol | OpenFreeMap | 10–22 | Road/place labels (existing) |

### 4.3 Fill-Extrusion Buildings (Layer 3)

**Source:** OpenFreeMap vector tiles — `building` source-layer.

```typescript
// Pseudo-spec for the buildings layer
{
  id: 'buildings',
  type: 'fill-extrusion',
  source: 'openfreemap',
  'source-layer': 'building',
  minzoom: 15,
  paint: {
    // Ramp from 0 at z15 → full height at z15.05 (known MapLibre behavior)
    'fill-extrusion-height': [
      'interpolate', ['linear'], ['zoom'],
      15, 0,
      15.05, ['get', 'render_height'],
      22, ['get', 'render_height']
    ],
    'fill-extrusion-base': [
      'interpolate', ['linear'], ['zoom'],
      15, 0,
      15.05, ['coalesce', ['get', 'render_min_height'], 0]
    ],
    'fill-extrusion-opacity': [
      'interpolate', ['linear'], ['zoom'],
      15, 0,
      16, 0.7
    ],
    // CapeWise ocean blue palette — buildings become semi-transparent accents
    'fill-extrusion-color': [
      'match', ['get', 'render_colour'],
      // Match prominent buildings, rest in ocean blue
      'default', '#0e98d9'  // primary-500 from design tokens
    ]
  }
}
```

**Key behaviors:**
- Buildings invisible below z15, fade in from z15–z16
- At hero camera altitude (~z14–z15), buildings appear as subtle silhouettes rising from terrain
- As user scrolls down (camera zooms to z15.5+), buildings gain full height and become prominent
- Ocean blue color family — no competing colors

### 4.4 Parcel Polygons (Layers 4–5)

**Source:** Pre-computed GeoJSON (loaded async, small CoCT parcel set for hero viewport).

```typescript
{
  id: 'parcels-fill',
  type: 'fill',
  source: 'parcels-geojson',
  paint: {
    'fill-color': '#0e98d9',           // primary-500
    'fill-opacity': [
      'interpolate', ['linear'], ['zoom'],
      14, 0,
      16, 0.15
    ]
  }
}
```

**Parcel data strategy:**
- Load ~50–100 Cape Town central parcels as static GeoJSON (lat/lon bounded)
- Fetched once on hero mount, cached in module scope
- Light enough for instant render (no server request needed)

### 4.5 Analysis Buffer Rings (Layers 6–7)

**Source:** Turf.js `buffer()` + `destination()` computed on mount.

```typescript
{
  id: 'analysis-ring',
  type: 'fill',
  source: 'analysis-geojson',
  paint: {
    'fill-color': '#0e98d9',
    'fill-opacity': 0.08
  }
}
// Stroke layer
{
  id: 'analysis-ring-stroke',
  type: 'line',
  source: 'analysis-geojson',
  paint: {
    'line-color': '#0e98d9',
    'line-width': 1.5,
    'line-dasharray': [4, 2]  // dashed pattern
  }
}
```

**Computation:** Pre-compute 2–3 concentric buffer rings around a reference point (e.g. Cape Town CBD center). Store as GeoJSON in a module-level constant — no runtime Turf.js call during render.

### 4.6 Animated Data Flow Lines (Layer 8)

**Source:** GeoJSON LineString features with animated `line-offset` or custom `LineGradientMethod`.

```typescript
// Two approaches — pick based on performance testing:

// Approach A: Animated dash offset (MapLibre native)
{
  id: 'data-flows',
  type: 'line',
  source: 'dataflows-geojson',
  paint: {
    'line-color': '#0e98d9',
    'line-width': 1.5,
    'line-dasharray': [0, 4, 2],  // dash pattern
    'line-opacity': 0.5
  }
}
// Animate via requestAnimationFrame → setPaintProperty('line-dasharray', [offset, 4, 2])

// Approach B: Gradient line with moving endpoint
{
  id: 'data-flows',
  type: 'line',
  source: 'dataflows-geojson',
  paint: {
    'line-color': ['step', ['line-progress'], '#0e98d9', 0.8, 'transparent'],
    'line-width': 1.5,
    'line-opacity': 0.6
  }
}
// Update GeoJSON coordinates on rAF to animate endpoint
```

**Chosen:** Approach A (dash offset) — lower CPU, no GeoJSON mutation. Offset increments by `deltaTime / 1000 * speed` on each rAF frame.

### 4.7 Camera Choreography

**Phase 1: Cinematic fly-in (0–4s, on mount)**
```
1. Start: [33.92, -33.95, 13.5] — high altitude, looking south-east
2. flyTo: [33.9217, -33.9249, 15.2] — zoom to Cape Town center
   - duration: 4000ms
   - curve: 1.5
   - essential: true (respects prefers-reduced-motion via config)
   - maplibre-preload: enabled (preloads tiles along path)
3. At t=3s: fade in HeroCopy text (opacity 0→1, 500ms ease-out)
4. At t=3.5s: fade in InsightCard (slideUp 20px, 500ms ease-out)
5. At t=4s: buildings fully rendered, parcels at 15% opacity
```

**Phase 2: Idle state (4s+)**
```
- Subtle rotation: map.rotateTo(0.02) — ~1 rotation per 5 minutes
- Buildings at full z-level opacity
- Analysis rings at 8% opacity
- Data flow lines animating continuously
- Layer toggles visible
```

**Phase 3: Scroll-synced zoom (Section 2 → Section 3)**
```
- As HeroSection scrolls out → camera slowly zooms out to z14.5
- Buildings fade out (opacity 0.7 → 0 over z15→z14)
- Parcels fade out
- Smooth transition to SpatialStorySection map
```

**ReducedMotion path:**
```typescript
// In TerrainHeroMap constructor:
canvasContextAttributes: { antialias: true }
// Detect preference:
const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// Skip flyTo, skip rotation, skip data flow animation
// Show static SVG fallback immediately
```

### 4.8 Interactivity

**Sandbox overlay (full LiveMvpGisCard behavior, collapsed by default):**
```
Collapsed state:
  - "Inspect properties" hint pill (bottom-center or right edge)
  - Subtle pulse on first parcel highlight

Expand on hint click:
  1. SandboxPanel slides in from right (320px on xl, 280px on md)
  2. Shows search field + property details + layer toggles
  3. Any parcel click → panel populates (erf, address, zoning, ward)

Buffer interaction:
  1. User activates "Buffer" toggle in panel
  2. Click parcel or search → Turf.js buffer ring appears around target
  3. Camera pulls back slightly to reveal ring extent (sandbox-driven camera)
  4. Toggle off → ring fades, camera returns to base

Close:
  - X button or outside click → panel collapses to hint pill, state preserved
```

**Layer toggles:**
- Position: bottom-right, above attribution
- Style: pill buttons with dot indicator
- State: React useState synced with map layer visibility
- Toggles `map.setLayoutProperty(layerId, 'visibility', 'visible'|'none')`

---

## 5. Hero Layout (Screen Composition)

### 5.1 New H1 Options

Option A (recommended): **"Cape Town, mapped."**
- 3 words, 2 line-breaks on mobile
- Professional, confident, location-anchored
- "mapped" is both past-tense (done) and gerund (being mapped)

Option B: **"Urban property intelligence."**
- 3 words, 1 line-break
- Direct capability statement
- Slightly generic

Option C: **"See the city. Know the value."**
- 6 words, 2 lines
- Action → outcome pattern
- More marketing than tool

### 5.2 Layout Structure

```
┌─────────────────────────────────────────────────────────┐
│  NAVBAR (fixed, backdrop-blur)                          │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  ┌───────────────┐                                      │
│  │ CAPewise      │ ← brand wordmark (top-left)          │
│  │               │                                      │
│  │ Cape Town,    │ ← H1 — bold, white, text-shadow     │
│  │ mapped.       │                                      │
│  │               │                                      │
│  │ Professional  │ ← subtext — 1 sentence               │
│  │ GIS spatial   │                                      │
│  │ analysis.     │                                      │
│  │               │                                      │
│  │ [Explore Map] │ ← primary CTA (blue pill)            │
│  │ [Dashboard →] │ ← ghost CTA (white border)           │
│  └───────────────┘                                      │
│                                                         │
│                            ┌──────────────┐             │
│                            │ ┌──────┐      │             │
│                            │ │Erf...│      │ ← SandboxPanel
│                            │ │Ward 5│      │   (collapsed: "Inspect
│                            │ └──────┘      │    properties" hint pill)
│                            └──────────────┘             │
│                                                         │
│  ┌──────────────┐                                       │
│  │ 🏢 🟦 ◎     │ ← LayerToggles (bottom-left)         │
│  └──────────────┘                                       │
│                                                         │
│          TerrainHeroMap (full viewport behind all)      │
│          — terrain + buildings + parcels + buffers —     │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

### 5.3 Responsive Breakpoints

| Viewport | Copy Position | InsightCard | LayerToggles | Notes |
|----------|---------------|-------------|--------------|-------|
| ≥1280px (xl) | Left-aligned, 40% width | Right side, 320px | Bottom-left | Full layout |
| 768–1279px (md) | Left-aligned, 50% width | Below copy, 280px | Bottom-center | Stacked |
| <768px (sm) | Centered, bottom third | Full-width, 200px | Hidden (toggle via button) | Mobile-first |

---

## 6. Dead Code Removal Plan

### 6.1 Components to Delete

| File | Lines | Status | Action |
|------|-------|--------|--------|
| `ThreeDMapBackground.tsx` | 145 | Imported nowhere, ZeroRenders | Delete |
| `FlythroughScrollScene.tsx` | 287 | Imported nowhere, ZeroRenders | Delete |
| `FlyoutPanels.tsx` | 301 | Imported nowhere, ZeroRenders | Delete |
| `GlobeSection.tsx` | 302 | Imported nowhere, ZeroRenders | Delete |
| `InteractiveGlobe.tsx` | 331 | Imported nowhere, ZeroRenders | Delete |

**Total:** ~1,366 lines removed from bundle.

### 6.2 Dependencies to Remove

```bash
npm uninstall cobe        # Globe renderer — only used by deleted InteractiveGlobe
npm uninstall @types/cobe # Type definitions
```

### 6.3 DataSourceChip Dedup

**Current state (verified 2026-09-09):** No standalone DataSourceChip file exists. 5 landing components each define an identical inline `DataSourceChip` component (CoCT Open Data / ArcGIS FeatureServer pill).

| File | Action |
|------|--------|
| `src/components/landing/DataSourceChip.tsx` | **Create canonical** — extract from inline definitions, add FILE header |
| `src/components/landing/CustomerSolutionsSection.tsx` | Replace inline def with import |
| `src/components/landing/CTASection.tsx` | Replace inline def with import |
| `src/components/landing/FeatureCards.tsx` | Replace inline def with import |
| `src/components/landing/PricingSection.tsx` | Replace inline def with import |
| `src/components/landing/WorkflowSection.tsx` | Replaced by SpatialWorkflowStrip (imports canonical chip) |

### 6.4 Scan for Orphaned Data Files

Files to verify still have consumers after deletions:
- `src/data/tiles/tileManifest.ts` — check imports
- `src/data/spatialIndexManifest.json` — check imports
- `src/lib/parquetLoader.ts` — check imports
- `src/lib/parquetSchema.ts` — check imports
- `src/hooks/useDatasetManifest.ts` — check imports

---

## 7. Section Restructure Plan (Approved)

### 7.1 Landing Flow (post-redesign)

```
Navbar (with Beta badge) — replaces AnnouncementBanner
HeroSection (unified canvas + sandbox overlay)
CustomerSolutionsSection (unchanged)
FeatureCards (unchanged)
PricingSection (unchanged)
SpatialStorySection (unchanged — hero camera choreography hands off to this map)
SpatialWorkflowStrip (REPLACES WorkflowSection)
CTASection (unchanged)
```

### 7.2 Changes

| Section | Action | Detail |
|---------|--------|--------|
| AnnouncementBanner | **Delete** | Beta badge folds into navbar; remove component + import |
| WorkflowSection | **Replace** | New `SpatialWorkflowStrip`: Buffer → Parcels → Intersect → Valuations → Export (real tool names, GIS verbs, visual connector line) |
| AnalyticsPreview | **Delete or ground** | Verify data source first. If mock → remove. If real derived stats (parcel counts, valuation band distribution) → keep, label provenance |
| LiveMvpGisCard | **Evolve** | Becomes `SandboxPanel` inside unified TerrainHeroMap; overlay + camera collab, collapsed-by-default |

---

## 8. Performance Budget

| Metric | Target | Current | Delta |
|--------|--------|---------|-------|
| WebGL contexts | 1 | 2 | -1 (40% GPU memory saved) |
| Hero JS bundle (gzip) | <85KB | ~120KB (incl. dead code) | -35KB |
| Time to interactive | <2.5s | ~3.8s | -1.3s |
| First contentful paint | <1.2s | ~1.8s | -0.6s |
| Largest contentful paint | <2.5s | ~4.1s | -1.6s |
| Cumulative layout shift | 0 | 0.02 | 0 |

**Key optimizations:**
- Tile preloading via `maplibre-preload` (eliminates flyTo stutter)
- Debounced resize handler (200ms, existing pattern in TerrainHeroMap)
- Parcel GeoJSON loaded async, not blocking initial render
- Analysis rings pre-computed (no runtime Turf.js during render)
- ReducedMotion path skips all animation, shows static fallback

---

## 9. Shared Style Consistency

The new hero must maintain visual continuity with SpatialStorySection:

- **Shared MapLibre style:** Both use OpenFreeMap vector tiles + terrain RGB DEM
- **Shared color palette:** Ocean blue (`#0e98d9`) for all GeoJSON layers
- **Shared fill-opacity patterns:** Fade in/out on zoom transitions
- **Shared typography:** `Geist` font family (already used across landing)
- **Shared animation library:** `motion/react` (already in HeroSection)

---

## 10. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Fill-extrusion performance on low-end GPUs | Medium | High | Cap max buildings at 200 via `maxzoom: 18` paint, reduce opacity on mobile |
| FlyTo tile loading stutter | Low | Medium | `maplibre-preload` handles this; fallback: increase `maxDuration` |
| Parcel GeoJSON fetch blocks hero render | Low | High | Async load, parcels appear after buildings; no flash |
| `cobe` removal breaks something | Very Low | Low | Verified: only used by deleted InteractiveGlobe |
| DataSourceChip import breaks after dedup | Low | Medium | Grep all imports before deleting; run typecheck |

---

## 11. Acceptance Criteria

1. **Single WebGL context** — one MapLibre instance in HeroSection, zero `canvas.getContext('webgl2')` calls outside it
2. **3D buildings visible** — fill-extrusion renders at z15+, ocean blue color, fade-in animation
3. **Parcel polygons rendered** — 50–100 CoCT parcels as static GeoJSON fill layer (no network dependency)
4. **Analysis rings rendered** — 2–3 Turf.js buffer rings with dashed stroke
5. **Data flow lines animating** — dash offset animation on 2–3 arc paths
6. **Cinematic flyTo** — 4s camera sequence on mount, smooth tile preloading
7. **Sandbox overlay works** — full LiveMvpGisCard behavior available: search, buffer toggle, zone overlay, erf details; collapsed to hint pill by default; camera pullback on buffer creation
8. **Layer toggles functional** — bottom-right pills toggle layer visibility
9. **ReducedMotion fallback** — static SVG shown when `prefers-reduced-motion: reduce`
10. **5 dead components deleted** — ThreeDMapBackground, FlythroughScrollScene, FlyoutPanels, GlobeSection, InteractiveGlobe removed
11. **cobe dependency removed** — `npm ls cobe` returns empty
12. **DataSourceChip deduplicated** — single canonical component, 3 import paths updated
13. **AnnouncementBanner deleted** — Beta badge moved to navbar
14. **WorkflowSection replaced** — spatial workflow strip: Buffer → Parcels → Intersect → Valuations → Export
15. **AnalyticsPreview deleted or grounded in real derived stats** — no mock KPI data on page
16. **All tests pass** — `npm run typecheck`, `npx eslint --quiet`, `npm run build`
17. **Lighthouse Performance ≥90** — after deployment, verify on live
18. **No visual regression** — CustomerSolutionsSection, FeatureCards, PricingSection, SpatialStorySection, CTASection unchanged
