<!--
 * ============================================================
 * FILE: docs/product/features/CW-ENT-005-impersonation-audit-logs.md
 * PURPOSE:
 *   Spec for CW-ENT-005 (Impersonation audit logs). PARTIAL/PRODUCTION/P1
 *   capability hosting /app/impersonation-logs. Mirrors CW-PLN-002 structure
 *   per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record impersonation audit inputs/outputs.
 *   - Acceptance criteria for audit log surface.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: ImpersonationLogsPage path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md ENT row; src/pages/app/ImpersonationLogsPage.tsx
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
id: CW-ENT-005
title: Impersonation audit logs
status: PARTIAL
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Platform & Tenancy Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-ENT-005: Impersonation Audit Logs

## Summary

PARTIAL/PRODUCTION/P1 capability hosting impersonation audit logs at
`/app/impersonation-logs`. Coverage remains partial per the capability
registry audit pass.

## Current Implementation

- **Page**: `src/pages/app/ImpersonationLogsPage.tsx` — impersonation logs
  surface.

## Evidence

- `src/pages/app/ImpersonationLogsPage.tsx` — impersonation logs page.

## Current Behavior

- `/app/impersonation-logs` surfaces impersonation audit entries with partial
  coverage.

## Requirements

- Audit entries remain append-only with operator and timestamp provenance.
- Access remains restricted to privileged operators.

## Acceptance Criteria

- AC-1: Audit logs page renders via the evidence path.
- AC-2: Audit provenance (operator, timestamp) is preserved.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
