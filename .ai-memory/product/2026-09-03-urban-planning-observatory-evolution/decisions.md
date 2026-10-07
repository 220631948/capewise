# Decisions Log — CapeWise Urban Planning Observatory Evolution
Date: 2026-09-03

1. **Strategic Product Alignment**:
   - Focus: Urban Planning & Municipal Observatory — prioritize zoning schemes, development rights, environmental overlays, and C3 municipal maintenance hotspot intelligence.
   - Information Architecture: Aggressive Consolidation & Workspace Unification. Merge fragmented sub-pages into cohesive multi-drawer studio workspaces, pruning dead/redundant demo views.
   - Landing Page & Spatial UI: Next-Gen Spatial UI with live interactive GIS showcase, deep layered surfaces, genuine MapLibre/Esri live data minimap, and suburb intelligence cards.

2. **Standards & Governance Compliance**:
   - Follow AGENTS.md §10 mandatory file documentation headers on every file created or modified.
   - Follow AGENTS.md §9 design system token contract (only `primary-500`, `surface-*`, `fynbos-*`, CSS variables from `src/index.css`).
   - Respect AGENTS.md §2 spatial invariants (EPSG:4326 for Firestore/data, EPSG:3857 for viewport, zero [0,0] null island guardrails).
   - Real Data Policy: Live data must be genuine CoCT Open Data / ArcGIS REST with graceful degraded indicators and attribution.
