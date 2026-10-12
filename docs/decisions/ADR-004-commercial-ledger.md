<!--
FILE: docs/decisions/ADR-004-commercial-ledger.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# ADR-004: Commercial Purchase, Entitlement and Usage Ledger

- **Status:** Proposed (NOT ACCEPTED)
- **Date drafted:** 2026-10-08
- **Owners/approval:** TBD

## Context

Billing/payment lifecycle is reported missing. Commercial blueprint proposes server-enforced quotas and one-off credits, but Firestore/Postgres system-of-record transition is unresolved.

## Alternatives

| Option | Benefits | Risks |
|---|---|---|
| A. Browser redirect and local counters | Superficially quick | Forgery, duplicate credits, negative balance |
| B. Verified payment webhooks + transactional idempotent credit/usage ledger | Auditable and concurrency-safe | Requires transaction design, reconciliation and recovery |
| C. Payment provider owns all access/usage state | Less application state | Cannot reliably enforce GIS usage limits; tight coupling |

## Proposed direction

Prefer B. Payment provider remains payment authority, CapeWise maintains operation entitlements/usage ledger. Choose database/transaction pattern only after inspecting actual data architecture and recovery plan. Enforce server-side across API, workers and MCP.

## Decision prerequisites

Provider contract/sandbox, currency/tax, tenant billing owner, subscription/grace/seat rules, ledger writer, lost webhook reconciliation and refund policy for delivered reports.

## Acceptance tests and rollback

Forged/duplicate/out-of-order webhook; client payload tampering; cross-tenant credit use; concurrent last-credit requests; idempotent job replay; refund; database outage at grant. On incident disable new checkout while preserving audit entries, and reconcile before resuming.
