<!--
 * ============================================================
 * FILE: docs/product/features/CW-EXP-002-responsive-map-canvas.md
 * PURPOSE:
 *   Spec for CW-EXP-002 (Responsive map canvas: mobile + tablet + desktop).
 *   COMPLETE/PRODUCTION/P0 capability via MapPage breakpoints and workspace
 *   panel collapse. Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record responsive canvas inputs/outputs and breakpoint display.
 *   - Acceptance criteria for mobile, tablet, and desktop layouts.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: MapPage + WorkspacePanelLayout responsive path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md EXP row; src/pages/app/MapPage.tsx
 *   - src/components/layout/WorkspacePanelLayout.tsx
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
 * ============================================================
 -->
---
id: CW-EXP-002
title: Responsive map canvas (mobile + tablet + desktop)
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Product Experience Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-EXP-002: Responsive Map Canvas (Mobile + Tablet + Desktop)

## Summary

COMPLETE/PRODUCTION/P0 capability providing responsive map canvas behavior
across mobile, tablet, and desktop via MapPage breakpoints and workspace panel
collapse.

## Current Implementation

- **Page**: `src/pages/app/MapPage.tsx` — responsive breakpoints.
- **Layout**: `src/components/layout/WorkspacePanelLayout.tsx` — panel
  collapse backing responsive canvas.

## Evidence

- `src/pages/app/MapPage.tsx` — map page with responsive breakpoints.
- `src/components/layout/WorkspacePanelLayout.tsx` — workspace panel layout
  with collapse.

## Current Behavior

- `/app/map` adapts across mobile, tablet, and desktop viewports with panel
  collapse preserving canvas usability.

## Requirements

- Breakpoints preserve canvas clear-center and action pill availability on
  all viewports.
- Panel collapse avoids floating HUD occlusion on small viewports.

## Acceptance Criteria

- AC-1: Canvas adapts across mobile, tablet, and desktop via evidence paths.
- AC-2: Panel collapse preserves usability without HUD occlusion.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
