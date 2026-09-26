<!--
 * ============================================================
 * FILE: docs/product/features/CW-SPA-001-draw-edit-geometry.md
 * PURPOSE:
 *   Spec for CW-SPA-001 (Draw and edit geometry: polygon, line, point).
 *   COMPLETE/PRODUCTION/P1 capability via DrawToolbar surfaces. Mirrors
 *   CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record draw and edit inputs/outputs for geometry types.
 *   - Acceptance criteria for toolbar-driven drawing workflows.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: DrawToolbar + DrawControl path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md SPA row; src/components/map/DrawToolbar.tsx
 *   - src/components/map/DrawControl.tsx
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly.
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - Geometry enforces EPSG:4326 with Null-Island rejection.
 * ============================================================
 -->
---
id: CW-SPA-001
title: Draw and edit geometry (polygon, line, point)
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: GIS Systems Architect
confidence: HIGH
last_verified: 2026-09-21
---

# CW-SPA-001: Draw and Edit Geometry (Polygon, Line, Point)

## Summary

COMPLETE/PRODUCTION/P1 capability providing polygon, line, and point draw and
edit workflows via the MapPage DrawToolbar surfaces.

## Current Implementation

- **Toolbar**: `src/components/map/DrawToolbar.tsx` — draw toolbar surface.
- **Control**: `src/components/map/DrawControl.tsx` — draw control backing
  draw and edit interactions.
- **Host**: MapPage DrawToolbar entry point.

## Evidence

- `src/components/map/DrawToolbar.tsx` — draw toolbar.
- `src/components/map/DrawControl.tsx` — draw control.

## Current Behavior

- MapPage surfaces draw and edit workflows for polygon, line, and point
  geometries.

## Requirements

- Drawn geometry remains EPSG:4326 `[lng, lat]`; `[0,0]` and out-of-range
  coordinates are rejected (AGENTS.md S2).
- Topology validation guards geometry before updates (crossings,
  self-intersections).

## Acceptance Criteria

- AC-1: Toolbar surfaces polygon, line, and point draw and edit workflows.
- AC-2: Drawn outputs enforce EPSG:4326 and `[0,0]` rejection.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
