<!--
 * ============================================================
 * FILE: docs/product/features/CW-COL-004-team-collaboration-panel.md
 * PURPOSE:
 *   Spec for CW-COL-004 (Team collaboration panel). PARTIAL/BETA/P2
 *   capability via MapPage CollaborationPanel. Mirrors CW-PLN-002 structure
 *   per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record collaboration panel inputs/outputs.
 *   - Acceptance criteria for MapPage panel surface.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: CollaborationPanel path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md COL row; src/components/map/CollaborationPanel.tsx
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
id: CW-COL-004
title: Team collaboration panel
status: PARTIAL
delivery: BETA
priority: P2
recommendation: KEEP
owner: Collaboration & Workflow Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-COL-004: Team Collaboration Panel

## Summary

PARTIAL/BETA/P2 capability providing the team collaboration panel from MapPage.
Coverage remains partial per the capability registry audit pass.

## Current Implementation

- **Panel**: `src/components/map/CollaborationPanel.tsx` — collaboration
  panel surface.
- **Host**: MapPage collaboration entry point.

## Evidence

- `src/components/map/CollaborationPanel.tsx` — collaboration panel.

## Current Behavior

- MapPage surfaces the team collaboration panel with partial coverage.

## Requirements

- Collaboration data remains tenant-confined with role-appropriate access.
- Panel host preserves canvas clear-center constraints.

## Acceptance Criteria

- AC-1: Collaboration panel renders via the evidence path.
- AC-2: Tenant confinement is preserved for collaboration data.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
