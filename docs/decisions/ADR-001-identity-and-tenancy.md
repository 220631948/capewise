<!--
FILE: docs/decisions/ADR-001-identity-and-tenancy.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-12 (DOC-004 reconciled: body section aligned with Approved header)
CHANGE NOTES:
  - 2026-10-12 (QUEUE-SYNC-001 / DOC-004): reconciled body section heading and adoption metadata with `- **Status:** Approved` (`PRIORITIZED_ENGINEERING_BACKLOG.md:189-191`).
  - 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# ADR-001: Identity and Tenant Authorization Authority

- **Status:** Approved
- **Date drafted:** 2026-10-08
- **Date approved:** 2026-10-09
- **Owners/approval:** Principal Software Architect / Project Owner
- **Decided by:** Principal Software Architect & Project Owner (`QDR-012`, `IMP-001`–`IMP-004`)
- **Effective commits:** `dea33ca` (`fix-p0-multi-tenant-isolation`), `dd2553c` (`feat/pbi-001-route-auth-parity`)
- **Verification suites:** `scripts/test_security_tenant_isolation.ts` (`28/28`), `scripts/test_pbi001_route_auth_parity.ts` (`29/29`), `scripts/firestore_rules.static.test.ts`
- **Context:** Enforced Firebase Authentication + Custom Claims, Firestore security rules (`firestore.rules`), and server-side route guards (`requireAuth`, `requireRole`, `resolveRequesterIdentity`).

## Decision drivers

Prevent self-granted roles, cross-tenant leaks and anonymous access to sensitive/cost-bearing tools; provide one coherent policy across REST, direct Firestore access, jobs and commercial MCP.

## Alternatives

| Option | Benefits | Costs / risks |
|---|---|---|
| A. Client-side role gating only | Simple UI | Unsafe: bypassable; fails core trust requirement |
| B. Server-authoritative checks with verified claims/membership plus reviewed Firestore rules | Defensible API and document boundaries | Requires consistent permission model and negative testing |
| C. Migrate all identity to a new platform | One-platform possibility | High migration/compatibility risk; no demonstrated need |

## Adopted Decision

Adopt **Option B**: verify identity at the Express API boundary (`requireAuth`, `requireRole`, `resolveRequesterIdentity`), resolve tenant membership and three-tier role authority (`standard_user`, `tenant_admin`, `super_admin` per `QDR-012`) from trusted server-side Firestore `/users/{uid}` records and verified Firebase custom claims, enforce per-operation authorization across REST and `capewise-mcp`, and enforce strict tenant confinement in `firestore.rules` (`belongsToTenant`, `canWriteTenantResource`). Quotas and commercial entitlements are checked server-side (`requireEntitlement`) independently of UI state.

## Residual migration & implementation items

- **`SEC-008` (`PBI-001` residual):** Apply `requireAuth()` and rate limiting to `POST /api/maps/session` (`server.ts:3982`) and remove `VITE_GOOGLE_MAPS_API_KEY` server fallback.
- **`SEC-002` (`PBI-019` / `FEAT-ADM-002`):** Remove hardcoded fallback invite seeding (`COCT-MEM-998`, `PRO-CAPE-101`) from `POST /api/invite/validate` (`server.ts:7418-7450`), unify `/tenant_invites/{code}` across Express and `functions/src/invite.ts`, and wrap invite redemption in `db.runTransaction`.
- **`OBS-001` (`PBI-018` / `FEAT-ENT-001`):** Lock `allow update, delete: if false;` on `/__platform__/superadmin/auditLogs/{logId}` (`firestore.rules:196-198`) and wire `GET /api/admin/audit-logs` to `/tenants/{tenantId}/auditLogs/{logId}`.

## Fitness functions

Untrusted tenant ID and email never grant authority; cross-tenant route/rule tests cover reads, writes, jobs, signed downloads and cost-bearing operations; logs redact personal data and store SHA-256 `ipHash` rather than raw IP addresses.

## Consequences and rollback

Policy can add latency and incorrectly deployed rules may deny legitimate users. Validate in staging with a tenant/role denial matrix and staged rollout before acceptance.
