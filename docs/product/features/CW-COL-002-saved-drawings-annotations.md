<!--
 * ============================================================
 * FILE: docs/product/features/CW-COL-002-saved-drawings-annotations.md
 * PURPOSE:
 *   Spec for CW-COL-002 (Saved drawings and spatial annotations).
 *   COMPLETE/PRODUCTION/P1 capability hosting /app/drawings surfaces.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record drawings and annotations inputs/outputs.
 *   - Acceptance criteria for saved drawing display.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: DrawingsPage + AnnotationsPage path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md COL row; src/pages/app/DrawingsPage.tsx
 *   - src/pages/app/AnnotationsPage.tsx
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
id: CW-COL-002
title: Saved drawings and spatial annotations
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Collaboration & Workflow Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-COL-002: Saved Drawings and Spatial Annotations

## Summary

COMPLETE/PRODUCTION/P1 capability hosting saved drawings and spatial
annotations at `/app/drawings` with annotations surfacing.

## Current Implementation

- **Pages**: `src/pages/app/DrawingsPage.tsx` — drawings surface.
- **Annotations**: `src/pages/app/AnnotationsPage.tsx` — annotations surface.

## Evidence

- `src/pages/app/DrawingsPage.tsx` — drawings page.
- `src/pages/app/AnnotationsPage.tsx` — annotations page.

## Current Behavior

- `/app/drawings` surfaces saved drawings with spatial annotation display.

## Requirements

- Drawings remain tenant-confined within active projects.
- Geometry persists as EPSG:4326 `[lng, lat]` with `[0,0]` rejection.

## Acceptance Criteria

- AC-1: Drawings page renders saved drawings via evidence paths.
- AC-2: Annotations surface alongside drawings without breaking hosts.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
