<!--
FILE: docs/decisions/ADR-001-identity-and-tenancy.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# ADR-001: Identity and Tenant Authorization Authority

- **Status:** Approved
- **Date drafted:** 2026-10-08
- **Date approved:** 2026-10-09
- **Owners/approval:** Principal Software Architect / Project Owner
- **Context:** Enforced Firebase Authentication + Custom Claims, Firestore security rules (`firestore.rules`), and server-side route guards (`requireAuth`, `requireRole`, `resolveRequesterIdentity`).

## Decision drivers

Prevent self-granted roles, cross-tenant leaks and anonymous access to sensitive/cost-bearing tools; provide one coherent policy across REST, direct Firestore access, jobs and commercial MCP.

## Alternatives

| Option | Benefits | Costs / risks |
|---|---|---|
| A. Client-side role gating only | Simple UI | Unsafe: bypassable; fails core trust requirement |
| B. Server-authoritative checks with verified claims/membership plus reviewed Firestore rules | Defensible API and document boundaries | Requires consistent permission model and negative testing |
| C. Migrate all identity to a new platform | One-platform possibility | High migration/compatibility risk; no demonstrated need |

## Proposed direction (not yet adopted)

Prefer B: verify identity at API, resolve tenant/role from trusted records or claims, require per-operation authorization, and ensure Firestore Security Rules prevent bypass through direct client SDK. Check quotas/payments independently of roles; derive privileged state server-side.

## Implementation questions

Which component issues claims? Which writes bypass Express? Which rules are deployed? What is the authoritative tenant membership source? How are service accounts protected and auditable?

## Fitness functions

Untrusted tenant ID and email never grant authority; cross-tenant route/rule tests cover reads, writes, jobs, signed downloads and cost-bearing operations; logs redact personal data.

## Consequences and rollback

Policy can add latency and incorrectly deployed rules may deny legitimate users. Validate in staging with a tenant/role denial matrix and staged rollout before acceptance.
