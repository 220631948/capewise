# Original User Request

## 2026-08-21T16:15:31Z

Execute full end-to-end autonomous self-healing, quality engineering, and code remediation across all layers of the CapeWise `/app/map` WebGIS platform, transforming it into a production-grade, secure, tenant-isolated, spatially valid, accessible, and performant urban property intelligence interface.

Working directory: `/home/mr/Desktop/firebase-project`
Integrity mode: development

## Requirements

### R1. Authenticated User Journey & Multi-Tenant Security Remediation
- Autonomously audit and verify the full authenticated user journey from real Login UI (`/`) to `/app/map` for both standard seeded users and `super_admin` tenant impersonation flows.
- Audit and patch Firebase Security Rules and Firestore queries to guarantee strict multi-tenant isolation (specifically verifying `tenant_coct_statutory`, custom claims, and ensuring zero cross-tenant leakage or privilege escalation).
- Autonomously detect, isolate, and fix all blocking runtime exceptions, state-desync issues, unhandled Firestore permission failures, and tenant mismatch errors.

### R2. WebGIS Engine & Spatial Data Integrity Remediation (MapLibre & Google Maps)
- Enforce EPSG spatial invariants: EPSG:4326 (WGS84 `[lng, lat]`) for all Firestore storage, computation, and API boundaries; EPSG:3857 for visual map canvas rendering.
- Enforce Null-Island guardrails (rejection of `[0,0]` coordinates) and geometry topology sanity checks.
- Audit and repair the map layer stack across the Seven GIS City Layers (Base Map, Road Networks, Land Use, Built Form, Open Spaces, Public Transport, Risk/Environment) and 12 Characteristics of Great Maps (accuracy, visual hierarchy, color harmony, legibility, etc.).
- Fix vector tile loading issues, raster overlays, MapLibre styles, Google Maps SDK session loading, and statutory valuation rate calculation formulas (CoCT municipal sliding tiers).

### R3. Visual Layout, UX/UI, and Responsive Quality Remediation
- Audit and remediate the full WebGIS shell: header, navigation, sidebar/left panels, right drawers, floating toolbars, compass, legend, property inspector, and measurement HUD.
- Eliminate layout regressions, map container overflow, touch/pointer interception conflicts, and stacking context / z-index collisions.
- Verify and repair responsive layout usability across standard viewports (375x667 mobile, 768x1024 tablet, 1280x800, 1440x900, and 1920x1080 desktop).
- Strictly adhere to `src/index.css` design system tokens (`primary-500` #0e98d9, `surface-*` tokens, semantic state variables, Fynbos accents).

### R4. Accessibility (WCAG 2.1 AA) & Keyboard Navigability Remediation
- Audit and remediate landmarks, heading structures, accessible names for map controls/buttons, and ARIA attributes.
- Ensure full keyboard navigable flows, visible focus rings (`focus-ring`), drawer/modal Escape-key dismissibility, and accessible contrast ratios.

### R5. Performance, Telemetry & State Persistence Remediation
- Capture baseline and post-fix DevTools telemetry (console errors/warnings, network requests, WebGL context, long tasks, render loops, memory leaks).
- Audit and remediate persistent MapView state synchronization (`viewState`, `mapTheme`, `baseMap`, active layer IDs, opacity records) under `userPreferences/{uid}` in Firestore with debouncing (>=2000ms).

### R6. Recursive Self-Healing Engine & Regression Verification
- Run recursive loop for every detected issue: DETECT → ISOLATE → CLASSIFY → FORMULATE → MUTATE → COMPILE → RE-TEST → EVALUATE.
- Apply minimal, surgical, token-compliant patches adhering to all architectural standards.
- Enforce mandatory file documentation headers (AGENTS.md Section 10) on all modified/created files.
- Replay original failure reproductions to prove resolution and verify no regressions across the test suite, linting, and build pipeline (`npm run build`, `npx eslint`).
- Produce and maintain full artifact trail (`00-mission.md` through `11-final-report.md`).

## Acceptance Criteria

### Security & Tenancy
- [ ] Standard user login and super_admin impersonation flows reach `/app/map` without unauthorized data exposure or permission denials.
- [ ] Firestore Security Rules prevent cross-tenant reads/writes and enforce tenancy constraints without weakening security.

### WebGIS & Spatial Correctness
- [ ] Map initializes reliably without 404/307 vector tile crashes, missing Google Maps sessions, or WebGL context loss.
- [ ] All spatial operations respect WGS84 `[lng, lat]` coordinates and reject `[0,0]` coordinates.
- [ ] CoCT statutory valuation and rate formulas compute correctly according to municipal tier schedules.

### UI / UX / Accessibility
- [ ] Zero layout clipping, panel collisions, or pointer-event interception bugs across 375px, 768px, 1280px, and 1920px viewports.
- [ ] Critical interactive controls and panels pass WCAG 2.1 AA keyboard navigation and focus visibility checks.
- [ ] All UI elements strictly utilize canonical `surface-*` and `primary-*` tokens from `src/index.css`.

### Performance & Persistence
- [ ] MapView state changes debounce and persist correctly to `userPreferences/{uid}` in Firestore across page reload.
- [ ] No unhandled console errors or runaway re-render loops during map interactions.

### Code Quality, Build & Artifacts
- [ ] `npm run build` and `npx eslint --quiet "src/"` pass cleanly with zero build errors.
- [ ] Every modified file contains the complete, up-to-date mandatory `FILE:` documentation header.
- [ ] Complete mission artifacts (`00-mission.md` through `11-final-report.md`) are generated with verified evidence.

## 2026-08-28T08:39:31Z

Build an enterprise-grade 3D WebGIS and Urban Simulation environment for CapeWise at `/app/map3d`, featuring dynamic 3D building extrusions from parcel zoning bulk, terrain elevation cross-section profiles, solar & shadow exposure simulations across Cape Town coordinates, and smooth cinematic camera flight paths.

Working directory: /home/mr/Desktop/firebase-project
Integrity mode: development

## Requirements

### R1. 3D Building Bulk & Zoning Envelope Extrusion
Render interactive 3D structures on `/app/map3d` with realistic building heights and floor levels derived from City of Cape Town zoning regulations (bulk factor, maximum height allowances, setbacks, and land use classes). Support toggleable extrusion color modes (valuation density, zoning class, and solar suitability).

### R2. Terrain Elevation & Topographic Profile HUD
Implement a high-performance elevation profiling tool allowing analysts to draw or select a transect across Cape Town's topography (Table Mountain, Lion's Head, Atlantic Seaboard, False Bay) to render an interactive cross-section elevation graph with elevation gain/loss, slope gradients, and peak markers.

### R3. Solar & Shadow Simulation Engine
Provide an accurate astronomical sun position and shadow casting simulator for the Cape Town geographic bounding box (approx. -33.9249° S, 18.4241° E). Allow scrubbing across time-of-day and month-of-year to visualize shading impacts on neighboring properties, rooftop solar irradiance potential, and statutory winter solstice light compliance.

### R4. Camera Flight Paths & Spatial Storytelling
Build an intuitive waypoint flight controller enabling automated cinematic fly-throughs of major Cape Town precincts (City Bowl CBD, V&A Waterfront, Camps Bay, Claremont Hub, Century City, Bellville Metro) with smooth cubic bezier camera interpolation, altitude transitions, and pause/resume controls.

### R5. Multi-Rail Docking System & Zero Layout Collisions
Adhere strictly to the established CapeWise layout hierarchy:
- Non-colliding top-left orientation compass HUD
- Collapsible bottom-left legend and scale controls
- Bottom-right coordinated controller stack with `capewise:hud:exclusive-expand` event bus
- Responsive adaptation across desktop, tablet, and mobile viewports

## Acceptance Criteria

### 3D Rendering & Visual Simulation
- [ ] 3D building fill-extrusion layers render smoothly on the map canvas with distinct heights and zoning-based styling.
- [ ] Sun position simulator accurately shifts light vector and shadows across 24-hour diurnal and seasonal cycles.
- [ ] Camera flight path controller animates smoothly between waypoints without abrupt jerks or WebGL context loss.

### Topographic & Analytical HUDs
- [ ] Elevation transect tool samples topographic DEM heights along drawn vectors and renders an interactive SVG/Recharts profile graph.
- [ ] All interactive HUDs (flight player, solar timeline, elevation drawer) maintain clean bounding box separation with 0 layout collisions.

### Quality, Accessibility & Type Safety
- [ ] `npx tsc --noEmit` passes with 0 type errors.
- [ ] `npx eslint --quiet "src/"` passes with 0 errors and 0 warnings.
- [ ] All interactive form elements and buttons include accessible names, `aria-label`, and keyboard event handlers.
- [ ] Mandatory file documentation headers (`AGENTS.md` Rule 10) are maintained on all modified and newly created source files.
