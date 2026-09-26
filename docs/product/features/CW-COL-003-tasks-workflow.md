<!--
 * ============================================================
 * FILE: docs/product/features/CW-COL-003-tasks-workflow.md
 * PURPOSE:
 *   Spec for CW-COL-003 (Tasks and workflow management). PARTIAL/PRODUCTION/P2
 *   capability hosting /app/tasks. Mirrors CW-PLN-002 structure per
 *   feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record tasks workflow inputs/outputs.
 *   - Acceptance criteria for tasks page surface.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: TasksPage path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md COL row; src/pages/app/TasksPage.tsx
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly (PARTIAL/PRODUCTION).
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 * ============================================================
 -->
---
id: CW-COL-003
title: Tasks and workflow management
status: PARTIAL
delivery: PRODUCTION
priority: P2
recommendation: KEEP
owner: Collaboration & Workflow Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-COL-003: Tasks and Workflow Management

## Summary

PARTIAL/PRODUCTION/P2 capability hosting tasks and workflow management at
`/app/tasks`. Coverage remains partial per the capability registry audit pass.

## Current Implementation

- **Page**: `src/pages/app/TasksPage.tsx` — tasks surface.

## Evidence

- `src/pages/app/TasksPage.tsx` — tasks page.

## Current Behavior

- `/app/tasks` surfaces task and workflow management with partial coverage.

## Requirements

- Tasks remain tenant-confined with role-appropriate visibility.
- Workflow state persists without leaking across tenants.

## Acceptance Criteria

- AC-1: Tasks page renders via the evidence path.
- AC-2: Tenant confinement is preserved for task data.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
