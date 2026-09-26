<!--
 * ============================================================
 * FILE: docs/product/features/CW-ENT-002-tenant-admin-panel.md
 * PURPOSE:
 *   Spec for CW-ENT-002 (Tenant admin panel: users, roles, permissions).
 *   COMPLETE/PRODUCTION/P0 capability hosting /app/tenant/* surfaces.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record tenant admin inputs/outputs and permission display.
 *   - Acceptance criteria for tenant user and role management.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: TenantRoles + TenantPermissions + TenantAddUser pages.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md ENT row; src/pages/app/TenantRolesPage.tsx
 *   - src/pages/app/TenantPermissionsPage.tsx; src/pages/app/TenantAddUserPage.tsx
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
id: CW-ENT-002
title: Tenant admin panel (users, roles, permissions)
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Platform & Tenancy Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-ENT-002: Tenant Admin Panel (Users, Roles, Permissions)

## Summary

COMPLETE/PRODUCTION/P0 capability hosting tenant administration at
`/app/tenant/*` for user, role, and permission management within tenant scope.

## Current Implementation

- **Pages**: `src/pages/app/TenantRolesPage.tsx` — tenant role management.
- **Permissions**: `src/pages/app/TenantPermissionsPage.tsx` — tenant
  permission management.
- **Users**: `src/pages/app/TenantAddUserPage.tsx` — tenant user creation.

## Evidence

- `src/pages/app/TenantRolesPage.tsx` — tenant roles page.
- `src/pages/app/TenantPermissionsPage.tsx` — tenant permissions page.
- `src/pages/app/TenantAddUserPage.tsx` — tenant add-user page.

## Current Behavior

- `/app/tenant/*` surfaces tenant-confined user, role, and permission
  administration.

## Requirements

- All admin actions remain confined to the caller `tenantId`.
- Role changes respect the no self write-escalation invariant.

## Acceptance Criteria

- AC-1: Tenant admin pages render via the evidence paths.
- AC-2: Tenant confinement is preserved for all admin actions.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
