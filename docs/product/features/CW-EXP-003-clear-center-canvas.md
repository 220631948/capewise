<!--
 * ============================================================
 * FILE: docs/product/features/CW-EXP-003-clear-center-canvas.md
 * PURPOSE:
 *   Spec for CW-EXP-003 (Map canvas clear-center: no floating HUD occlusion).
 *   COMPLETE/PRODUCTION/P1 capability via bottom-docked HUD and toast.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record clear-center inputs/outputs and HUD docking display.
 *   - Acceptance criteria for occlusion-free canvas.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: MapPage bottom-docked HUD path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md EXP row; src/pages/app/MapPage.tsx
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
 *   - No floating HUD occlusion; toasts use tailwind-styled triggers.
 * ============================================================
 -->
---
id: CW-EXP-003
title: Map canvas clear-center (no floating HUD occlusion)
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Product Experience Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-EXP-003: Map Canvas Clear-Center (No Floating HUD Occlusion)

## Summary

COMPLETE/PRODUCTION/P1 capability preserving map canvas clear-center with
bottom-docked HUD and toast presentation (no floating occlusion).

## Current Implementation

- **Page**: `src/pages/app/MapPage.tsx` — bottom-docked HUD and toast host.

## Evidence

- `src/pages/app/MapPage.tsx` — map page with bottom-docked HUD and toast.

## Current Behavior

- `/app/map` keeps the canvas center clear; HUD and toast dock at the bottom
  without occluding parcel context.

## Requirements

- No floating HUD elements may occlude the canvas center.
- Warning feedback uses tailwind-styled toast triggers, never raw native
  alerts.

## Acceptance Criteria

- AC-1: HUD and toast dock at the bottom via the evidence path.
- AC-2: Canvas center remains occlusion-free during map workflows.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
