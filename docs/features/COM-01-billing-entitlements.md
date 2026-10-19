<!--
FILE: docs/features/COM-01-billing-entitlements.md
PURPOSE: Historical supplied CapeWise v0.2 documentation; explicitly superseded by canonical FEAT-COMM-001 and FEAT-COMM-002.
LAST-VERIFIED: 2026-10-19 (portfolio reconciliation; explicitly marked SUPERSEDED)
AUTHORITY: Historical brief only; holds zero active specification authority
CHANGE NOTES:
  - 2026-10-19: Explicitly marked SUPERSEDED by canonical FEAT-COMM-001 (subscription entitlement gateway) and FEAT-COMM-002 (pay-per-export checkout). Retained for historical provenance.
  - 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - Previous note: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# COM-01 / COM-02: Billing, Entitlements and Usage Metering (Historical Brief)

- **Maturity:** `SUPERSEDED` by canonical [`FEAT-COMM-001`](commercial/FEAT-COMM-001-subscription-entitlement-gateway.md) & [`FEAT-COMM-002`](commercial/FEAT-COMM-002-pay-per-export-checkout.md).
- **Status:** Historical reference only. Holds zero active implementation authority.
- **Priority:** P0 commercial gate, governed exclusively by canonical Level A spec.
- **Authoritative Specifications:**
  - Canonical Level A Spec: [`docs/features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md`](commercial/FEAT-COMM-001-subscription-entitlement-gateway.md)
  - Level B Spec: [`docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md`](commercial/FEAT-COMM-002-pay-per-export-checkout.md)
  - TDD Execution Plan: [`docs/plans/2026-10-07-feat-comm-001-commercial-entitlement-gateway.md`](../plans/2026-10-07-feat-comm-001-commercial-entitlement-gateway.md)
- **Related Governance:** [Commercial model](../COMMERCIAL_MODEL.md), [Security](../SECURITY.md), [Requirements](../REQUIREMENTS.md), [Backlog](../BACKLOG.md), [ADR-004](../decisions/ADR-004-commercial-ledger.md).

## Problem and goal

CapeWise may expose sophisticated mapping and property analysis, but the October project blueprint documents no production subscription/payment lifecycle. A professional cannot reliably buy a one-off dossier or subscription, and expensive services cannot reliably discriminate plan access without server-enforced entitlements. Add a defensible commercial boundary without charging users for misleading outputs.

## Scope for first implementation slice

- Evidence-gated plan/report catalog with versioned server-held prices and clear applicable terms.
- Test/sandbox payment initiation and verified webhook processing with replay resistance.
- Per-tenant entitlements, one-off credits, quotas and restricted-role purchase/admin authority.
- Idempotent append-only usage accounting (reserve/consume/reverse) to support cost-bearing operations.
- User-visible purchase, insufficient credit, pending payment, failure, cancellation and refund states.
- Audit/log correlation and metering by capability while minimizing personal/financial data.

## Explicit non-goals

No enterprise contract portal, nation-wide payment/tax strategy, unlimited model calls, external commercial MCP or full seat-based billing in the initial slice. Provider choice and payment terms are **not** decided by this spec.

## External and internal dependencies

1. `TRUST-001`: Current API and Firestore tenant/role boundaries verified.
2. `TRUST-003`: No fabricated statutory values offered through billable flows.
3. `TRUST-004`: Report can truthfully indicate partial/verified evidence.
4. Provider selection, verified webhook/signing documentation, sandbox account and contract terms.
5. Canonical writer decision for ledger/subscriptions across Firestore/Postgres.
6. Refund, cancellation, VAT presentation and licence terms reviewed by appropriate owners.

## Behavior / state contracts

```mermaid
stateDiagram-v2
  [*] --> Quoted
  Quoted --> PendingPayment: checkout started
  PendingPayment --> Active: verified payment event
  PendingPayment --> Failed: provider declines/expires
  Failed --> Quoted: retry with new approved intent
  Active --> EntitlementReserved: authorized operation
  EntitlementReserved --> Used: successful result
  EntitlementReserved --> Restored: qualifying failure
  Active --> Refunded: verified refund event
```

**Authority:** The server computes price, amount, currency, tenant, scope and effective entitlement. The provider webhook outcome is verified and persisted independently of browser redirects.

## Acceptance criteria

- **AC-01** Given an authenticated authorized purchaser and approved offer, when creating checkout, then the API creates exactly one quote/intention bound to tenant, currency, price revision and expiry.
- **AC-02** Given a forged browser `paid=true` value or alternate `tenantId`, when calling a premium API, then the API denies the request without payment/entitlement authority.
- **AC-03** Given duplicate provider webhook delivery, when processing the same provider event twice, then a single entitlement grant is stored and duplicate is auditable but harmless.
- **AC-04** Given two concurrent premium requests with one remaining credit, when both reserve the credit, then no more than one succeeds.
- **AC-05** Given report generation fails without an available artifact, when reconciling usage, then the reserved credit follows an explicitly documented restoration policy, not silent loss.
- **AC-06** Given tenant A credentials and tenant B order/report ID, when requesting billing or artifacts, then access is denied.
- **AC-07** Given a cancellation/refund/downgrade, when effective time is reached, then API enforcement follows the approved transition and the client reflects it.
- **AC-08** Given external data or AI budget exhaustion, when attempting another paid or cost-bearing operation, then the API denies safely and does not bill for a fake result.

## Test / QA requirements

Sandbox webhook replay and signature failure; payment interrupted before redirect; out-of-order events; duplicate report ID; quota race; tenant swap; revoked user; expired trial; Grace-period boundary; invalid/mismatched currency; invalid tenant seat changes; signed-download expiry; events absent from optional analytics consent.

## Observability and release

Record verified purchase and grant counts, provider and credit reconciliation, cost per successful report and failed jobs. Pilot with internal accounts and legal/data-source sign-off. Feature flag on API, **not UI only**; rollback disables new checkouts without corrupting valid purchase and usage history.

## Open decisions

Payment provider and jurisdiction; currency/VAT; event storage and key management; quota reset calendar; refund semantics; whether one-off guest purchase requires account creation; admin delegation; reconciliation ownership; deployment strategy. Do not start integration before resolving decisions that affect data shape and external contract.

## Portfolio reconciliation — 2026-10-15

This is a supporting brief, not a second implementation owner. The canonical COMM/REP feature specifications govern their shared capabilities. Preserve this brief’s negative acceptance: denied/duplicate payment cannot grant duplicate entitlement; missing source/identity blocks report release; persistence/retrieval failures cannot masquerade as a delivered artifact. The R200 concierge scope is governed by [FEAT-COMM-002](commercial/FEAT-COMM-002-pay-per-export-checkout.md), with no automatic subscription, current rates or public cryptographic promise. Automated commerce remains deferred and separately authorized.
