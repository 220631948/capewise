<!--
 * ============================================================
 * FILE: docs/decisions/ADR/ADR-0015-spatial-ui-evolution-and-tri-panel-workbench.md
 * PURPOSE:
 *   Architectural Decision Record capturing all 13 interview mandates
 *   from the CapeWise Spatial UI Evolution design session (2026-09-17).
 *   Codifies the Tri-Panel Workbench geometry, Right Context Rail,
 *   OmniSearch, spatial tool FSM, and mobile responsive decisions.
 *
 * ARCHITECTURE ROLE:
 *   Supersedes/refines ADR-0006 (Tri-Panel), ADR-0007 (OmniSearch),
 *   ADR-0012 (Intelligence Rail). Referenced by all Slice 1-5
 *   implementation tasks.
 * ============================================================
 -->

# ADR-0015: Spatial UI Evolution & Tri-Panel Workbench

| Field | Value |
|---|---|
| **Status** | ACCEPTED |
| **Date** | 2026-09-17 |
| **Authors** | Product Owner + AI Agent |
| **Supersedes/Refines** | ADR-0006, ADR-0007, ADR-0012 |
| **Branch** | `feat/spatial-ui-evolution` |

---

## Context

CapeWise MapPage (6800+ lines) accumulated 15+ floating overlays, duplicate search bars, three independent right-panel containers (RightDetailDrawer, UnifiedIntelligenceRail, MarketChatPanel), and inconsistent spatial tool state. A rigorous design interview produced 13 binding architectural mandates.

---

## Decisions

### M-01: Parcel Inspection Topology
**Decision**: Fully eliminate floating center-screen cards/popups and the floating overview-map widget. Route all parcel inspection exclusively to the Right Context Intelligence Drawer.

### M-02: Right Dock Orchestration
**Decision**: Unified Context Rail with stateful mode switching. Merge RightDetailDrawer, UnifiedIntelligenceRail, and MarketChatPanel into a single docked container with `[Parcel Dossier | Autonomous GIS Agent | Market Chat]` tabs.

### M-03: Left Panel vs Spatial Tooling
**Decision**: Dedicated Discovery in Left Rail + Consolidated Top-Center Canvas Toolbar. Left panel focuses strictly on `[Universal Search, Layer Registry & Legends, Saved Views/Projects, Spatial Filters]`. Active spatial tools reside exclusively in a unified top-center canvas toolbar.

### M-04: Canvas Controls & Legends
**Decision**: Consolidated Docked Controls & Integrated Layer Legends. Merge camera controls into a single compact map control group (bottom-right). Embed legends directly inside the Left Panel Layer Registry.

### M-05: Valuation Roll Fallback
**Decision**: Strict Dual Valuation Track. Keep Statutory Municipal Valuation strictly un-fabricated. Concurrently provide a separate "Analytic Market Estimate" section with explicit provenance `[ESTIMATED: N Comps, Confidence: Moderate]`.

### M-06: OmniSearch Architecture
**Decision**: Single Unified OmniSearch Palette. Eliminate the duplicate search bar in the left panel. Top header / Cmd+K is the single entry point.

### M-07: Tool State & Spatial Artifacts
**Decision**: Unified Analysis Layer & Artifact Registry. Strict interaction mutual exclusion `(SELECT | DRAW | BUFFER | MEASURE | AGENT_RUNNING)`. Both manual tools and agent DAG runs emit discrete, named "Spatial Artifacts".

### M-08: External Provider Architecture
**Decision**: Property-Contextualized, Server-Proxied & Fail-Soft. All external feeds routed through `/api/proxy` with an allowlist and timeout budget, returning standardized provider health states.

### M-09: 2D/3D Map Integration
**Decision**: Unified MapLibre 2D/3D Canvas. 3D mode is a smooth camera pitch transition (`setPitch(55)`) with native MapLibre building extrusions on `/app/map`. Redirect `/app/map3d` to `/app/map?view=3d`.

### M-10: Workspace Persistence
**Decision**: Project-Centric Workspace Context. User preferences store baseline defaults. Active project investigations scope spatial state to `saved_projects/{id}`.

### M-11: Landing Page Hero
**Decision**: High-Fidelity Static/Media Hero with Instant Workspace CTA. Zero WebGL/MapLibre payload on `/`, Lighthouse 95+, sub-1s LCP.

### M-12: Mobile/Tablet Responsive
**Decision**: Adaptive Mobile Bottom Sheet & Bottom Nav (Vaul Drawer). On mobile (<768px), full-screen map with swipeable bottom sheets (15% peek, 50% summary, 90% full dossier).

### M-13: Implementation Phasing
**Decision**: Phased Vertical Slices:
1. **Slice 1**: UI De-Clutter & Tri-Panel Geometry
2. **Slice 2**: Unified Right Context Rail & OmniSearch
3. **Slice 3**: Spatial Artifacts & Tool State Machine
4. **Slice 4**: Valuation Integrity & Proxy Fail-Soft
5. **Slice 5**: Mobile Responsive Sheets & Verification

---

## Slice 2 Implementation Decisions (2026-09-20)

### M-14: Right Rail Tab Persistence
**Decision**: Tab state synced to URL `?rail=dossier|agent|chat` for deep-linking and browser back. Last active tab persisted to `userPreferences/{uid}` for cross-session resume.

### M-15: Cross-Tab Context Sharing
**Decision**: Immediate parcel context injection. Switching from Agent/Chat to Dossier with a selected parcel populates the Dossier. Switching to Agent makes the parcel the agent's default focus. Chat always has the current parcel's summary as system context.

### M-16: OmniSearch Position
**Decision**: OmniSearch renders in the page header (Cmd+K hotkey). Left panel's existing search bar removed. Results for spatial/parcel queries update the map and optionally open the right rail.

### M-17: Right Rail Transition
**Decision**: Animated collapse with CSS transitions (transform + width, 250ms ease-out). Map canvas resizes via MapLibre `resize()` after transition. Mobile uses bottom sheet overlay instead.

---

## Consequences

- MapPage reduces from ~6800 lines by extracting `<MapRightRail>` container
- Three independent panel state variables consolidate into single rail state
- OmniSearch becomes sole search entry point (DRY)
- URL deep-linking enables shareable parcel inspection links
- Mobile layout foundation established for Slice 5
