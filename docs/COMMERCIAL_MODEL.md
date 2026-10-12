<!--
FILE: docs/COMMERCIAL_MODEL.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Commercial Architecture: Billing, Entitlements and Metering

> **Edition:** 0.2 | **Status:** PROPOSED target design. The October 7 commercial blueprint reports billing and payment lifecycle **MISSING**. Nothing in this file asserts payment-provider selection or production commercial readiness. See [SECURITY](SECURITY.md), [BACKLOG](BACKLOG.md), [features/COM-01](features/COM-01-billing-entitlements.md).

## Commercial promise and risks

Sell useful, source-backed property decisions, not generic unverified map pages. Prioritize transactional dossiers, professional subscriptions and developer feasibility after trust gates. Prices in the October blueprint (for example professional around R999/month, developer around R2,999/month, enterprise around R15k+/month) are **hypotheses for customer validation**, not configured plan prices.

## Functional boundaries

| Domain | Responsibilities | Trust requirement |
|---|---|---|
| Product catalog | Plan, feature, pricing region, tax presentation, report type | Approval and version of offers |
| Checkout & orders | Quote, customer intent, currency/tax, receipt, provider reference | All totals priced on server; no client-trusted `paid` flag |
| Payment webhook | Verified provider event, status and refund | Signature/issuer/time verification, idempotency and replay defense |
| Entitlements | Tenant-level purchased access, limits and feature scope | Canonical backend read and atomic counter enforcement |
| Usage ledger | Unit/credit reservation, consumption and reversal | Append-only accounting semantics and unique operation key |
| Cost ledger | External data, AI, maps, report generation usage | Tenant and product attribution; spend ceiling and alerts |
| Subscription lifecycle | Trial, active, past_due, canceled, grace-period policy | Defined effective timestamps and seat/plan rules |
| Revenue analytics | Privacy-safe conversion funnel and cohort analysis | Consent, minimization and reconciliation with billing truth |

## Conceptual interaction

```mermaid
sequenceDiagram
  participant U as Buyer
  participant API as CapeWise API
  participant C as Catalog / Entitlements
  participant P as Payment provider (TBD)
  participant L as Usage ledger
  participant R as Report worker
  U->>API: Request report/plan quote
  API->>C: Validate identity, tenant, source access, offer
  C-->>API: Server-priced quote + allowed actions
  API-->>U: Quote / checkout intent
  U->>P: Complete provider checkout
  P-->>API: Signed webhook (event ID)
  API->>API: Verify event, record idempotently
  API->>C: Activate purchase entitlement once
  U->>API: Request report with quote/order reference
  API->>L: Atomically reserve one authorized unit
  API->>R: Queue source-backed generation
  R-->>API: Verified report artifact or failure
  API->>L: Commit or reverse reservation per policy
  API-->>U: Scoped download/status
```

The provider callback is the authority for payment state, not a browser redirect success page. A `paid` flag in a client request is ignored.

## Proposed ledger events

`ORDER_CREATED`, `PAYMENT_CONFIRMED`, `PAYMENT_FAILED`, `ENTITLEMENT_GRANTED`, `USAGE_RESERVED`, `USAGE_CONSUMED`, `USAGE_REVERSED`, `REFUND_CONFIRMED`, `SUBSCRIPTION_CHANGED`.

Each entry should carry a stable opaque event ID, tenant scope, actor/service, request correlation ID, effective time, event type, amount/unit, original related operation ID and immutable creation time. Never store unnecessary payment card details in CapeWise.

## Server authorization order (proposed)

```text
Verify token / service credential
  → determine tenant from trusted claim/membership
  → validate role & data licence
  → require feature entitlement and quota
  → reserve cost-bearing unit atomically
  → execute service with bounded budget
  → finalize/compensate usage and log outcome
```

**Important:** Hiding a feature behind a front-end component is not protection. Apply the same authoritative checks to REST APIs, background jobs and MCP tools. Prevent simultaneous requests from racing around quota counters.

## Plan management decisions to record

- Tenant admin versus billing owner responsibilities.
- Named-seat versus concurrent-seat enforcement and transfer rules.
- Grace period, proration, cancellation, downgrade and report access policy.
- Refund/reversal after a generated dossier and provenance retention.
- Trial abuse prevention and public/anonymous teaser limits.
- VAT/tax pricing display, invoices and South African accounting requirements, subject to expert review.
- Customer data export and deletion, including after failed/expired subscriptions.

## Test matrix for launch

- [ ] Customer cannot change amount/plan/tenant ID in client payload.
- [ ] Checkout success redirect without verified webhook grants nothing.
- [ ] Duplicate and out-of-order provider webhooks produce exactly one authoritative state transition.
- [ ] Atomic reservation prevents parallel credit over-consumption.
- [ ] Payment disputes, refunds, cancellations and downgrades follow documented policy.
- [ ] Tenant A never uses/report-downloads tenant B entitlements, credits or orders.
- [ ] Provider timeout and report failure do not silently consume credits forever.
- [ ] Usage/cost ledger can reconcile to provider invoices without exposing financial credentials.
- [ ] Telemetry is privacy-conscious and customer-facing price claims match catalog terms.

## Staged commercial rollout

0. Fix cross-tenant/auth, CRS, statutory fallback and dossier-truth blockers in parallel with catalog planning.
1. Implement ledger + entitlements in shadow/test mode behind verified routes.
2. Connect sandbox provider, simulate webhook replay/outage/refunds and reconcile totals.
3. Pilot one-off reports with explicit manual source and quality checks.
4. Offer professional subscriptions only after repeatable report generation and quota enforcement.
5. Defer external paid REST/MCP until service-account governance and metering are proven.

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
