<!--
 * ============================================================
 * FILE: docs/product/features/CW-MAP-001-cadastral-canvas.md
 * PURPOSE:
 *   Spec for CW-MAP-001 (MapLibre GL EPSG:4326 cadastral canvas).
 *   COMPLETE/PRODUCTION/P0 capability hosting the /app/map canvas.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record cadastral canvas inputs/outputs and render boundary.
 *   - Acceptance criteria for EPSG:4326 canvas and tile layering.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: MapPage + MapCanvas canvas path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md MAP row; src/pages/app/MapPage.tsx
 *   - src/components/map/MapCanvas.tsx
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
 *   - Viewport renders EPSG:3857; interchange remains EPSG:4326 per S2.
 * ============================================================
 -->
---
id: CW-MAP-001
title: MapLibre GL EPSG:4326 cadastral canvas
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Frontend UI Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-MAP-001: MapLibre GL EPSG:4326 Cadastral Canvas

## Summary

COMPLETE/PRODUCTION/P0 capability hosting the MapLibre GL cadastral canvas at
`/app/map` with EPSG:4326 interchange and EPSG:3857 viewport rendering.

## Current Implementation

- **Page**: `src/pages/app/MapPage.tsx` — `/app/map` canvas host.
- **Canvas**: `src/components/map/MapCanvas.tsx` — MapLibre GL canvas
  component with vector overlays over raster tiles.

## Evidence

- `src/pages/app/MapPage.tsx` — map page host.
- `src/components/map/MapCanvas.tsx` — cadastral canvas component.

## Current Behavior

- `/app/map` renders the cadastral canvas with raster tiles mounted under
  vector overlays; GeoJSON reprojects on the fly.

## Requirements

- Interchange and DB boundary remains EPSG:4326 `[lng, lat]`; viewport
  renders EPSG:3857 via MapLibre reprojection (AGENTS.md S2).
- Avoid `beforeId` positioning during tile resets (flicker risk, AGENTS.md S2).

## Acceptance Criteria

- AC-1: Canvas renders at `/app/map` via the MapPage and MapCanvas paths.
- AC-2: Vector overlays mount over raster tiles without tile-reset flicker.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
