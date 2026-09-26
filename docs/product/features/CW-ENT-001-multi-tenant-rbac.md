<!--
 * ============================================================
 * FILE: docs/product/features/CW-ENT-001-multi-tenant-rbac.md
 * PURPOSE:
 *   Spec for CW-ENT-001 (Multi-tenant RBAC: super_admin, tenant_admin,
 *   standard_user). COMPLETE/PRODUCTION/P0 capability via auth and Firestore
 *   rules. Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record RBAC roles and tenancy confinement rules.
 *   - Acceptance criteria for role mapping and rule enforcement.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: Firestore rules + AppLayout auth path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md ENT row; firestore.rules; src/layouts/AppLayout.tsx
 *   - AGENTS.md S3 role mapping
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly.
 *   - Database invariant: role self write-escalation is rejected unless
 *     writer is super_admin.
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 * ============================================================
 -->
---
id: CW-ENT-001
title: Multi-tenant RBAC (super_admin, tenant_admin, standard_user)
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Platform & Tenancy Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-ENT-001: Multi-Tenant RBAC (Super_Admin, Tenant_Admin, Standard_User)

## Summary

COMPLETE/PRODUCTION/P0 capability enforcing multi-tenant role-based access
(`super_admin` domain-global; `tenant_admin` and `standard_user` confined to
`tenantId`) via auth and Firestore security rules.

## Current Implementation

- **Rules**: `firestore.rules` — tenancy and role enforcement at the database
  boundary.
- **Layout**: `src/layouts/AppLayout.tsx` — app layout auth gating surface.
- **Contract**: AGENTS.md S3 role mapping and tenancy constraints.

## Evidence

- `firestore.rules` — Firestore security rules.
- `src/layouts/AppLayout.tsx` — app layout.

## Current Behavior

- `super_admin` retains domain-global access; `tenant_admin` and
  `standard_user` are confined to their `tenantId` for drawings, buffers,
  and project data.

## Requirements

- Database invariant `request.resource.data.role == resource.data.role`
  holds unless writer is `super_admin`; no self write-escalation.
- Tenancy confinement applies to all tenant-scoped collections.

## Acceptance Criteria

- AC-1: Role mapping enforces tenancy confinement via the rules evidence
  path.
- AC-2: Self write-escalation is rejected for non-`super_admin` writers.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
