<!--
 * ============================================================
 * FILE: docs/product/features/CW-MAP-003-spatial-action-pill.md
 * PURPOSE:
 *   Spec for CW-MAP-003 (Unified top-center spatial action pill: draw,
 *   select, buffer, measure). COMPLETE/PRODUCTION/P1 capability hosting
 *   spatial actions in the MapPage top bar. Mirrors CW-PLN-002 structure
 *   per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record action pill inputs/outputs and toolbar triggers.
 *   - Acceptance criteria for draw, select, buffer, and measure actions.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: SpatialActionPill toolbar path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md MAP row
 *   - src/components/map/toolbars/SpatialActionPill.tsx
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
id: CW-MAP-003
title: Unified top-center spatial action pill (draw, select, buffer, measure)
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Frontend UI Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-MAP-003: Unified Top-Center Spatial Action Pill (Draw, Select, Buffer, Measure)

## Summary

COMPLETE/PRODUCTION/P1 capability hosting unified draw, select, buffer, and
measure actions in the top-center MapPage pill toolbar.

## Current Implementation

- **Toolbar**: `src/components/map/toolbars/SpatialActionPill.tsx` —
  unified spatial action pill (draw, select, buffer, measure).
- **Host**: MapPage top bar surface.

## Evidence

- `src/components/map/toolbars/SpatialActionPill.tsx` — spatial action pill
  toolbar.

## Current Behavior

- MapPage top bar surfaces draw, select, buffer, and measure triggers via
  the unified pill without occluding the clear-center canvas.

## Requirements

- Pill actions trigger existing draw, select, buffer, and measure workflows;
  no duplicated action implementations in the pill.
- Canvas clear-center constraint is preserved (no floating HUD occlusion).

## Acceptance Criteria

- AC-1: Pill renders draw, select, buffer, and measure triggers in the MapPage
  top bar.
- AC-2: Each trigger routes to its existing workflow surface.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
