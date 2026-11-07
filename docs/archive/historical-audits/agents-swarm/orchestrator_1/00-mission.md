<!--
FILE: docs/archive/historical-audits/agents-swarm/orchestrator_1/00-mission.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise `/app/map` WebGIS Remediation Mission (00-mission.md)

## Executive Summary
CapeWise is a multi-tenant enterprise Urban Property Intelligence and GIS analysis application focused on the City of Cape Town (CoCT), South Africa.
The objective of this mission is to execute full end-to-end autonomous self-healing, quality engineering, and code remediation across all layers of the CapeWise `/app/map` WebGIS platform, transforming it into a production-grade, secure, tenant-isolated, spatially valid, accessible, and performant urban property intelligence interface.

## Scope & Target Modules
1. **Security & Authentication**:
   - Authenticated user journey from Login (`/`) to `/app/map` for seeded users and `super_admin` tenant impersonation.
   - Firebase Security Rules (`firestore.rules`) and Firestore queries for strict multi-tenant isolation (`tenant_coct_statutory`, custom claims, no data leakage/privilege escalation).
2. **WebGIS Engine & Spatial Invariants**:
   - EPSG:4326 (WGS84 `[lng, lat]`) across Firestore, computations, and API boundaries; EPSG:3857 for visual canvas.
   - Null-Island rejection (`[0,0]`) and geometry topology validation.
   - Seven GIS City Layers (Base Map, Road Networks, Land Use, Built Form, Open Spaces, Public Transport, Risk/Environment).
   - Vector tiles, raster overlays, MapLibre styles, Google Maps SDK loading, and CoCT municipal valuation tier rate formulas.
3. **Visual Layout & Responsive Quality**:
   - Layout stability, z-index layering, pointer-event interception, and responsive design across 375px, 768px, 1280px, 1440px, 1920px viewports.
   - Strict design system token adherence (`src/index.css`, canonical `primary-500` #0e98d9, `surface-*` tokens, semantic state variables).
4. **Accessibility (WCAG 2.1 AA)**:
   - Landmarks, ARIA roles, accessible names, keyboard navigation, focus rings (`focus-ring`), Escape key dismissibility, color contrast.
5. **Performance & State Persistence**:
   - DevTools telemetry, WebGL context stability, memory leak prevention.
   - Firestore `userPreferences/{uid}` synchronization debounced (>=2000ms).
6. **Self-Healing & Quality Verification**:
   - Clean `npm run build` and `npx eslint --quiet "src/"`.
   - Mandatory file documentation headers (AGENTS.md Section 10).
   - Artifact trail (`00-mission.md` through `11-final-report.md`).
