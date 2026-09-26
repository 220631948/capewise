<!--
 * ============================================================
 * FILE: docs/product/features/CW-MAP-005-3d-terrain-extrusion.md
 * PURPOSE:
 *   Spec for CW-MAP-005 (3D terrain + building extrusion). PARTIAL/BETA/P2
 *   capability hosting the /app/3d surface. Mirrors CW-PLN-002 structure per
 *   feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record 3D terrain and extrusion inputs/outputs.
 *   - Acceptance criteria for 3D page and hero map surfaces.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: Map3DPage + TerrainHeroMap path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md MAP row; src/pages/app/Map3DPage.tsx
 *   - src/components/landing/TerrainHeroMap.tsx
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly (PARTIAL/BETA).
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 * ============================================================
 -->
---
id: CW-MAP-005
title: 3D terrain + building extrusion
status: PARTIAL
delivery: BETA
priority: P2
recommendation: KEEP
owner: Frontend UI Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-MAP-005: 3D Terrain + Building Extrusion

## Summary

PARTIAL/BETA/P2 capability providing 3D terrain and building extrusion
visualization at `/app/3d` with hero map surfacing. Coverage remains partial
per the capability registry audit pass.

## Current Implementation

- **Page**: `src/pages/app/Map3DPage.tsx` — `/app/3d` 3D surface.
- **Hero**: `src/components/landing/TerrainHeroMap.tsx` — terrain hero map
  surface.

## Evidence

- `src/pages/app/Map3DPage.tsx` — 3D page.
- `src/components/landing/TerrainHeroMap.tsx` — terrain hero map.

## Current Behavior

- `/app/3d` renders terrain and extrusion visualization; hero map surfaces
  terrain presentation outside the 3D page.

## Requirements

- 3D geometry remains EPSG:4326-sourced with MapLibre viewport rendering.
- Extrusion styling follows design-system tokens; no raw hardcoded palette
  outside tokens.

## Acceptance Criteria

- AC-1: 3D page renders terrain and extrusion via the evidence paths.
- AC-2: Hero map surface renders without breaking the `/app/3d` page.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
