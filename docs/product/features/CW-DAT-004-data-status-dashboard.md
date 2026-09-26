<!--
 * ============================================================
 * FILE: docs/product/features/CW-DAT-004-data-status-dashboard.md
 * PURPOSE:
 *   Spec for CW-DAT-004 (Data status dashboard and source health).
 *   PARTIAL/BETA/P2 capability hosting /app/data-status. Mirrors CW-PLN-002
 *   structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record source health inputs/outputs and dashboard display.
 *   - Acceptance criteria for data-status surface.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: DataStatusDashboard path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md DAT row; src/pages/app/DataStatusDashboard.tsx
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
id: CW-DAT-004
title: Data status dashboard and source health
status: PARTIAL
delivery: BETA
priority: P2
recommendation: KEEP
owner: Data Platform Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-DAT-004: Data Status Dashboard and Source Health

## Summary

PARTIAL/BETA/P2 capability hosting the data status dashboard and source health
surface at `/app/data-status`. Coverage remains partial per the capability
registry audit pass.

## Current Implementation

- **Page**: `src/pages/app/DataStatusDashboard.tsx` — data status surface.

## Evidence

- `src/pages/app/DataStatusDashboard.tsx` — data status dashboard.

## Current Behavior

- `/app/data-status` surfaces source health signals with partial coverage.

## Requirements

- Health signals must reflect live source states without fabricating source
  availability.
- Dashboard entries link to owning source integrations where applicable.

## Acceptance Criteria

- AC-1: Data-status page renders via the evidence path.
- AC-2: Source health signals avoid fabricated availability.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
