<!--
FILE: docs/decisions/ADR-008-persistent-webgl-cinematic-landing.md
PURPOSE: Architectural decision codifying the single persistent WebGL MapLibre canvas, AWS Terrarium DEM, GSAP ScrollTrigger timeline, and exploration handoff for the CapeWise cinematic landing page.
LAST-VERIFIED: 2026-10-14
CHANGE NOTES: 2026-10-14: Approved and accepted for the cinematic landing page transformation.
-->

# ADR-008: Persistent WebGL Canvas & AWS Terrarium DEM for Cinematic Landing

- **Status:** Approved (2026-10-14)
- **Decision date:** 2026-10-14
- **Owners:** CapeWise Spatial Engineering & UI/UX Guild
- **Related issues/specs:** `docs/ui-ux/landing-transformation/01-DESIGN-AND-PLAN.md`, `docs/features/FEAT-LANDING-CINEMATIC.md`, `src/pages/Landing.tsx`
- **Evidence:** `src/components/landing/cinematic/`, `e2e-verification/landing-3d.spec.ts`, `src/services/planning/capewise-quality.regression.test.ts`

---

## 1. Context

In earlier iterations of the CapeWise landing page (Round 1 & 2), the hero map faced major technical and UX challenges:
1. **Thread Starvation & LCP Delays:** Auto-mounting heavy WebGL canvases on initial paint severely degraded LCP and delayed below-the-fold content by 19–43 seconds on slower mobile/desktop viewports.
2. **Terrain Tile Failures:** The legacy demo raster-DEM configuration (`demotiles.maplibre.org/terrain-tiles/tiles.json`) was deprecated and returned HTTP 404 / malformed TileJSON, generating over 15 `InvalidStateError` tile decode failures and ugly black mesh tears.
3. **Multi-Canvas Thrashing:** Multiple independent map containers (hero canvas, mini map, spatial story canvas) caused WebGL context thrashing, GPU memory exhaustion, and sudden `webglcontextlost` crashes.
4. **Scroll Traps:** Pinned scroll containers trapped visitors or hijacked native document flow abruptly.

To resolve these defects while delivering an award-winning, Apple-caliber cinematic product film of Cape Town, CapeWise required a completely re-engineered spatial visualization architecture.

---

## 2. Decision Drivers

- **Single WebGL Canvas Budget:** Strictly limit the entire landing page route (`/`) to exactly ONE persistent MapLibre GL WebGL context.
- **Geographically Authentic Elevation:** Deliver authentic 3D Table Mountain topography, Lion's Head, and the City Bowl without API key friction or vendor lock-in.
- **Deterministic Scroll Choreography:** Scrub camera poses directly and smoothly along the scroll timeline outside React reconciliation loops to prevent 60 FPS frame drops.
- **Dual Interaction Modes:** Seamlessly transition between scroll-driven cinematic direction and unconstrained user flight exploration ("Take Flight" / "Resume Film").
- **Commercial Settle:** Unpin smoothly into high-contrast, document-flow commercial sections (Customer Solutions, Platform Capabilities, Layer Explorer, Pricing, and CTA) at scroll progress ~0.75.
- **Full Motion & Accessibility Defense:** Absolute compliance with WCAG 2.2 AA and instant graceful suppression of WebGL in favour of an SVG plate under `prefers-reduced-motion: reduce`.
- **Zero Fabricated Evidence:** Zero invented statutory rates or zoning rules; all parcel rate models must strictly invoke `coctFY2025()`.

---

## 3. Considered Options

| Option | Benefits | Costs and risks | Consequences |
|---|---|---|---|
| **A. Static Plates Only (Round 2 baseline)** | Lightweight, zero WebGL overhead, fastest initial LCP. | Lacks immersion; fails to demonstrate real 3D GIS platform capabilities to commercial prospects. | Rejected for high-impact cinematic transformation. |
| **B. Multi-Canvas Per Section** | Modular per-component architecture; each section manages its own view. | Context thrashing, severe GPU memory consumption, frame drops on mobile devices, context loss crashes. | Explicitly forbidden. |
| **C. Single Persistent WebGL Canvas + Terrarium DEM + GSAP ScrollTrigger (Chosen)** | Exactly 1 canvas context; authentic AWS Terrarium 3D elevation; 60 FPS smooth camera lerp; smooth unpinned settle into commercial sections. | Requires disciplined lifecycle management, coordinate interpolation math, and scroll decoupling. | **Accepted and implemented.** |

---

## 4. Decision

We adopt **Option C** as the canonical landing page architecture:

### 4.1 Single Canvas Budget
A single `CinematicMapCanvas` is mounted in a fixed full-screen background layer (`z-0`). All narrative scenes (Acts I–IV) render as pinned, semi-transparent HTML cards over this single canvas. Below-the-fold commercial sections (Acts V–VI) render as unpinned standard document-flow sections that scroll over the background canvas.

### 4.2 Elevation & Basemap Sources
- **Terrain DEM:** Public AWS Terrarium Raster-DEM tiles (`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`) configured with `encoding: 'terrarium'` and a conservative `exaggeration: 1.15`.
- **Vector Base & 3D Massing:** OpenFreeMap vector tiles with extruded 3D building heights derived from OpenStreetMap footprints (`render_height` / `render_min_height`).
- **Cadastre & Analysis:** Curated GeoJSON vector sources for CBD valuation core, Erf 1029 Gardens parcel boundary, and 500m geodesic Turf.js buffer ring.

### 4.3 Scroll Director & Camera Mathematics
- **GSAP ScrollTrigger:** Manages timeline scrubbing over a pinned container (350vh virtual height).
- **CameraController:** Direct 60 FPS camera mutation via `map.jumpTo()` using spherical shortest-path angular interpolation for bearing and smoothstep easing for pitch, zoom, and [lng, lat] coordinates.
- Decouples continuous rendering from React state: React only receives throttled milestones for telemetry and screen-reader announcements.

### 4.4 Exploration Handoff
- Users can click **"Take Flight"** in the telemetry HUD to pause scroll scrubbing and unlock full pan, tilt, zoom, and rotate navigation.
- Clicking **"Resume Film"** smoothly lerps the camera via `map.flyTo()` back to the exact timeline keyframe corresponding to the current scroll position, then re-engages scroll tracking.

---

## 5. Invariants & Guardrails

1. **Canvas Invariant:** Exactly 1 canvas element in standard mode; exactly 0 canvas elements in reduced-motion mode.
2. **Coordinate Order:** All coordinates strictly EPSG:4326 `[longitude, latitude]`. Null-Island (`[0, 0]`) coordinates are rejected.
3. **Statutory Rate Guard:** No hardcoded rate tariffs. Gardens Erf 1029 rate estimates must execute `coctFY2025(valuation, zoning)`.
4. **Context Recovery:** `CinematicMapCanvas` listens for `webglcontextlost` and `webglcontextrestored`, resetting WebGL state cleanly without white screens.

---

## 6. Verification & Evidence

- **Regression Test Suite:** `src/services/planning/capewise-quality.regression.test.ts` (40/40 tests passing).
- **Browser & A11y Suite:** `e2e-verification/landing-3d.spec.ts` verifies:
  - 1 canvas element in standard mode; 0 in reduced-motion mode.
  - Zero fatal console errors.
  - Interactive inspect points drive `aside[aria-live="polite"]` data card with live CoCT proxy checks.
  - WCAG 2.2 AA axe-core compliance across desktop and mobile.
- **Typecheck & Lint:** `npx tsc --noEmit` and `eslint` clean with 0 errors.

---

## 7. Consequences & Rollout

- **Positive:** Dramatic increase in visual fidelity, digital twin credibility, and commercial conversion potential; zero tile decode errors; silky-smooth 60 FPS scrolling.
- **Trade-off:** Requires bundling `gsap` (~60 kB gzip). Mitigated by vendor code-splitting and dynamic chunk loading.
- **Rollback:** In the unlikely event of baseline device incompatibility, setting `reduceMotionOverride: true` in `Landing.tsx` immediately reverts the page to the static SVG plate without build disruption.
