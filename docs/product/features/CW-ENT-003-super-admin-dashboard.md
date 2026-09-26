<!--
 * ============================================================
 * FILE: docs/product/features/CW-ENT-003-super-admin-dashboard.md
 * PURPOSE:
 *   Spec for CW-ENT-003 (Super admin dashboard: platform-wide oversight).
 *   COMPLETE/PRODUCTION/P0 capability hosting /app/super-admin surfaces.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record super admin oversight inputs/outputs.
 *   - Acceptance criteria for platform-wide dashboard display.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: SuperAdmin dashboard, users, and roles pages.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md ENT row; src/pages/app/SuperAdminDashboard.tsx
 *   - src/pages/app/SuperAdminUsersPage.tsx; src/pages/app/SuperAdminRolesPage.tsx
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
 *   - Domain-global access is super_admin-only.
 * ============================================================
 -->
---
id: CW-ENT-003
title: Super admin dashboard (platform-wide oversight)
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Platform & Tenancy Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-ENT-003: Super Admin Dashboard (Platform-Wide Oversight)

## Summary

COMPLETE/PRODUCTION/P0 capability hosting platform-wide oversight at
`/app/super-admin` for super admin operators.

## Current Implementation

- **Dashboard**: `src/pages/app/SuperAdminDashboard.tsx` — super admin
  oversight surface.
- **Users**: `src/pages/app/SuperAdminUsersPage.tsx` — platform user
  oversight.
- **Roles**: `src/pages/app/SuperAdminRolesPage.tsx` — platform role
  oversight.

## Evidence

- `src/pages/app/SuperAdminDashboard.tsx` — super admin dashboard.
- `src/pages/app/SuperAdminUsersPage.tsx` — super admin users page.
- `src/pages/app/SuperAdminRolesPage.tsx` — super admin roles page.

## Current Behavior

- `/app/super-admin` surfaces domain-global oversight restricted to
  `super_admin` operators.

## Requirements

- Domain-global access is restricted to `super_admin` writers and viewers.
- Tenant data remains isolated outside aggregated oversight views.

## Acceptance Criteria

- AC-1: Super admin surfaces render via the evidence paths.
- AC-2: Access remains `super_admin`-restricted.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
