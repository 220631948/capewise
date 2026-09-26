<!--
 * ============================================================
 * FILE: docs/product/features/CW-COL-001-projects-workspace.md
 * PURPOSE:
 *   Spec for CW-COL-001 (Projects workspace: create, add parcels, drawings).
 *   COMPLETE/PRODUCTION/P1 capability hosting /app/projects surfaces.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record projects workspace inputs/outputs and detail display.
 *   - Acceptance criteria for project creation and parcel association.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: ProjectsPage + ProjectDetailPage path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md COL row; src/pages/app/ProjectsPage.tsx
 *   - src/pages/app/ProjectDetailPage.tsx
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
 *   - Tenancy confined to tenantId per role mapping.
 * ============================================================
 -->
---
id: CW-COL-001
title: Projects workspace (create, add parcels, drawings)
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Collaboration & Workflow Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-COL-001: Projects Workspace (Create, Add Parcels, Drawings)

## Summary

COMPLETE/PRODUCTION/P1 capability hosting the projects workspace at
`/app/projects` with project creation, parcel association, and drawing
attachment.

## Current Implementation

- **Pages**: `src/pages/app/ProjectsPage.tsx` — projects list and creation.
- **Detail**: `src/pages/app/ProjectDetailPage.tsx` — project detail with
  parcels and drawings.

## Evidence

- `src/pages/app/ProjectsPage.tsx` — projects page.
- `src/pages/app/ProjectDetailPage.tsx` — project detail page.

## Current Behavior

- `/app/projects` surfaces project creation and parcel/drawing association
  within tenant scoping.

## Requirements

- Project data remains tenant-confined; drawings and buffers stay in active
  projects per tenancy constraints.
- Role mapping enforces `tenant_admin` and `standard_user` confinement.

## Acceptance Criteria

- AC-1: Projects page renders creation and listing via evidence paths.
- AC-2: Detail page associates parcels and drawings within tenant scope.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
