<!--
FILE: docs/qa/TRANSACTION_INTEGRITY.md
PURPOSE: Source-only integrity and auditability review of checkouts, webhooks, transaction ledgers, report seals, and fulfillment.
LAST-VERIFIED: 2026-11-13 (P1 findings on legacy webhook fail-open and mock-complete gate updated — both mitigated in server.ts)
CHANGE NOTES:
  - 2026-11-13: Legacy `/api/billing/webhook` fail-open (`?? true`) fixed to fail-closed (`?? false`) at `server.ts:3588`. `/api/billing/mock-complete` now gated behind `MOCK_PAYFAST==='true' && NODE_ENV!=='production'` (returns 404 otherwise) at `server.ts:3675-3682`. Updated P1 findings and line references.
  - 2026-11-02: Initial Wave 3 read-only review; no payment/API calls, charges, or live data changes.
-->

# Transaction Integrity and Auditability Review

**Date:** 2026-11-02
**Scope:** Payment checkout intent, webhook verification/idempotency, transaction persistence, concierge fulfillment, report seal issuance/verification, quota side effects, and audit logs.
**Mode:** Read-only source/test inventory. No payment provider/API, webhook, mock completion, database, report generation, or live subscription operation was invoked. Environment values were not inspected.

## Record ownership and transaction flows

| Event / record | Writer and storage | Integrity controls observed | Limit |
| --- | --- | --- | --- |
| Subscription quota | `SubscriptionStore` → Firestore `/subscriptions/{tenantId}` | Export increment is in a Firestore transaction, re-reads active status and quota (`SubscriptionStore.ts:44-75`); client writes are denied (`firestore.rules:506-510`). | Gate and increment are separate route operations; current callers ignore the increment's `allowed` result. |
| Legacy payment receipt | `TransactionLedger` → `/transactions/{txId}` | Query by `gatewayPaymentId`, then `.set()`; tenant list has a limit (`TransactionLedger.ts:30-65`). Rules are server-write-only and super-admin-readable (`firestore.rules:512-515`). | No server call site found. Check-query-set is not atomic under concurrent duplicate callbacks. |
| Active commercial payment | `PaymentGatewayService` → `/commercial_transactions/{pspReference}` | Firestore `runTransaction`; same PSP reference returns existing PAID token; non-COMPLETE status is rejected (`PaymentGatewayService.ts:460-520`). | No checkout-intent write or amount/profile/parcel comparison was found; no explicit Firestore match exists for this collection. |
| Concierge fulfillment | `fulfillConciergeOrder()` → `/concierge_fulfillments/{orderId}` then `/commercial_transactions/{orderId}` | Route requires authenticated super-admin (`server.ts:7886-7922`). | The two documents are written sequentially, outside a transaction; retry mints a new random order ID/token (`PaymentGatewayService.ts:573-619`). |
| Report seal | `ReportSealStore.saveSeal()` → `/report_seals/{sha256}` | Content-addressed canonical JSON ID; client writes denied, public reads permitted (`ReportSealStore.ts:31-44`; `firestore.rules:518-522`). | `.set()` is overwritable by Admin SDK; public direct reads return full record; PDF digest is absent on most inspected issuance paths. |
| Audit event | `AuditLogService` → tenant or platform Firestore audit log | Email/IP/metadata redaction, tenant query restrictions and 100-row cap (`AuditLogService.ts:122-160,222-255,312-360`). | Payment-related action names are defined but no checkout/webhook/report-export call sites were found; writes fail soft (`:298-310`). |

There is no SQL billing or payment ledger in the inspected implementation. Source-of-truth ownership is split between tenant subscription docs, `commercial_transactions`, the separate legacy `transactions` collection, and report seals. They are not shown to reconcile with each other.

## Prioritized transaction findings

### P1 — Public webhook routes can reach unconditional Mock signature acceptance

`MockPaymentProvider.verifyWebhook()` always returns true (`src/services/commercial/PaymentGatewayService.ts:151-169`). The `/api/commercial/webhook/payment` route uses `getPaymentGateway()`, which always constructs Mock (`server.ts:637-650,7837-7884`), then processes caller-supplied `COMPLETE` fields without authentication. **PARTIALLY MITIGATED 2026-11-13:** The older `/api/billing/webhook` now fails closed when `provider.verifyWebhook` is missing/undefined — changed from `?? true` to `?? false` at `server.ts:3588`. However, if PayFast credentials are absent, the factory still selects Mock (`server.ts:3796-3811`), and Mock's `verifyWebhook()` still returns `true`. PayFast verification also returns true when no passphrase exists (`PaymentGatewayService.ts:220-231`). The newer `verifyWebhookSignature()` returns false when provider is absent (`:415-421`), but these route factories do not consistently delegate to the newer fail-closed factory. Production configuration was not inspected; webhook/settlement behavior is **MOCKED / NOT VERIFIED**.

### P1 — The payment UI and backend include an authenticated no-payment completion path

**PARTIALLY MITIGATED 2026-11-13:** `/api/billing/mock-complete` now gated behind `MOCK_PAYFAST==='true' && NODE_ENV!=='production'` (`server.ts:3675-3682`); returns 404 when gate conditions not met. The endpoint is no longer reachable in production or when `MOCK_PAYFAST` is not explicitly `true`. The visible `useDossierEntitlement` client calls it automatically whenever the checkout response has `isMock` (`src/hooks/useDossierEntitlement.ts:184-213`). The billing factory marks itself mock when PayFast credentials are absent (`server.ts:3796-3811`), so an unconfigured deployment can complete a "paid" flow without payment — but only if `MOCK_PAYFAST===true` is set. This is separate from the unauthenticated `/api/commercial/webhook/payment` route above. No mock endpoint was called; deployed provider status is unknown.

### P1 — Checkout session is not persisted, and provider payload omits entitlement binding fields

`createCheckoutSession()` computes price and creates a random reference, then returns the provider session without persisting a pending order (`PaymentGatewayService.ts:426-455`). The provider port accepts only amount/reference/buyer email/item/return/cancel values (`:138-149`); PayFast emits those fields, not UID, SG26, or profile (`:191-216`). The webhook route later reads `custom_str1/2/3` as UID, SG26, and profile (`server.ts:3944-3963`). No source-side join binds callback reference, expected amount, parcel, profile, and buyer to the initiated checkout. The webhook processor trusts the signed callback's amount/product fields when writing PAID (`PaymentGatewayService.ts:485-512`). Signed provider events reduce forgery risk but do not replace checkout-intent reconciliation or amount verification.

### P1 — HMAC entitlement secret has source defaults and route factories use different keys

The commercial service resolver falls back to a source-defined development HMAC secret (`PaymentGatewayService.ts:260-265`). The actual server routes use two additional manual constructions: the commercial factory reads `COMMERCIAL_SECRET_KEY` then a default (`server.ts:639-650`); the billing factory reads `PAYMENT_HMAC_SECRET` then a different default (`:3861-3875`). Neither route factory uses `buildPaymentGatewayService()` (`PaymentGatewayService.ts:271-285`). This weakens token authenticity if a deployment omits its secret and causes cross-route token verification to diverge when only one variable is set. Actual secret provisioning is **UNKNOWN**; no values were inspected.

### P1 — Valid tokens bypass quota without checking their UID, parcel, or profile

`dossierEntitlementMiddleware` accepts any valid signed token and bypasses tenant entitlement checks without comparing token fields to the authenticated UID, requested SG26, or report profile (`server.ts:6995-7012`). The status route also returns entitled for any valid token before checking query SG26/profile or caller identity (`:3996-4018`). The token payload contains UID, SG26, and profile (`PaymentGatewayService.ts:325-350`), so those claims can be enforced. The artifact route matches sealId (`server.ts:7947-7953`) but generation does not match parcel scope.

### P1 — Quota accounting is not atomic with export fulfillment

Preflight checks read `exportsUsed` and `exportQuota` in `createRequireEntitlement` (`src/server/requireEntitlement.ts:99-115`). The report routes produce and seal output before separately calling `recordExportUsage()` (`server.ts:7197-7228,8436-8447`); both ignore `{ allowed, remaining }`. Concurrent requests may all pass preflight; later denied increments do not stop already-created exports. When Firestore seal/usage storage fails, both routes still return success (`:7226-7245,8444-8449`). The atomic increment is useful but does not currently provide an atomic “consume only if fulfilled” entitlement boundary.

### P1 — Report generation succeeds even when durable seal registration fails

The dossier route creates PDF bytes but saves only a report-seal record without `pdfBinarySha256` (`server.ts:7193-7219`) and swallows storage errors before returning success (`:7226-7245`). `createReportSealRecordWithArtifact()` exists (`ReportSealEngine.ts:88-100`) but repository search found no call site; most report records therefore have canonical JSON integrity only. Public verification reports metadata existence as `status: 'verified'` without artifact bytes (`ReportVerificationService.ts:306-322`), while explicitly saying it is metadata-only. The `FEAT-REP-002` spec labels the lifecycle partial and requires persistence failure to fail closed (`:22-28,107-111`).

### P2 — Seal storage can overwrite existing records; direct Firestore reads bypass API sanitization

`ReportSealStore.saveSeal()` uses `.set(record)` on the digest document (`ReportSealStore.ts:31-34`), which is not create-only or immutable to server/Admin writers. Public API verification returns a sanitized view (`ReportVerificationService.ts:156-220`), but Firestore Rules independently allow public reads of the entire record (`firestore.rules:518-522`). `ReportSealRecord` includes `tenantId`, `generatedByUserId`, and `canonicalJson` (`src/services/reports/types.ts:29-46`), which the public sanitizer omits. Protect raw records behind server access and publish only a minimal public projection; use create-only semantics or detect conflicts on reseal.

### P2 — Audit event definitions are not connected to payment/fulfillment paths

`AuditAction` includes `billing.checkout`, `billing.webhook`, and `dossier.export` (`AuditLogService.ts:36-56`), but repository search found no corresponding `logEvent` call sites in `server.ts` or services. The transaction collection records successful webhook data, but no independent event captures denied, failed, replayed, or quota-denied attempts. In addition, `AuditLogService.logEvent()` catches storage failures and returns the constructed entry as if callers can proceed (`:298-310`); it has no durable retry/outbox. Audit action coverage and storage failures were not runtime-tested.

### P2 — Legacy `TransactionLedger` is non-atomic and not the active receipt store

The legacy ledger queries for a matching gateway payment ID and then writes in a separate operation (`src/services/billing/TransactionLedger.ts:30-41`), so simultaneous duplicates can both pass the check. `scripts/transaction-ledger.test.ts:79-102` tests only sequential replay with a fake Firestore store. The active server does not import `TransactionLedger`; current webhook receipts are in `/commercial_transactions`. Keep it out of production claims unless it is wired and made transactionally unique.

### P2 — Checkout creation is not idempotent

Each `createCheckoutSession()` call generates a new random `ord_...` reference and does no pending-session persistence or client idempotency-key lookup (`PaymentGatewayService.ts:426-455`). A client retry after a timeout can create multiple provider sessions. No retry/idempotency test covers repeated checkout creation.

## Test evidence and gaps

- `scripts/pbi039.payment_gateway.test.ts` is included by `npm run test:quality` (`package.json:16`). It uses `MockPaymentProvider` and fake Firestore; it does not call PayFast or validate deployed webhook routes.
- `scripts/pbi039_040.payment_factory_failclosed.test.ts` tests the newer provider resolver with synthetic environment objects and fake Firestore (`:83-210`), but it is **not** listed in current `package.json` `test:quality`, `test:authz`, or `test:domain` scripts (`package.json:16-21`), despite its header claiming `test:domain` wiring (`:20`). It does not boot Express or assert that route factories use the builder.
- `scripts/subscription-store.test.ts`, `scripts/transaction-ledger.test.ts`, `scripts/entitlement-middleware.test.ts`, `scripts/billing-rules.test.ts`, and report seal tests use fakes/static source and are wired through `test:domain` or `test:authz` as listed in `package.json:18-21`.
- `scripts/billing-routes.test.ts` only asserts a local hard-coded endpoint array (`:11-27`); it does not import or inspect `server.ts`.
- Same-day `npm run test:authz` was recorded as PASS 68/68 in `docs/qa/route-navigation-accessibility-20261102.md:26`; that result does not prove payment route behavior, provider signatures, real Firestore transactions, or deployed entitlement enforcement.
- **NOT RUN:** every test suite in this audit; payment/mock/webhook/checkout endpoints; PayFast sandbox or live; Firestore/Rules emulator; live subscription changes; report generation/download; concurrency/replay tests against Firestore; refund/chargeback/reversal paths.

## Follow-up evidence required

1. Mount the exact production Express routes with fake provider injection and test configuration fail-closed, signature rejection, and mock-mode isolation.
2. Verify pending checkout reference, exact expected amount, buyer UID, SG26, profile, and provider event before writing PAID or minting a token.
3. Bind entitlement tokens to requester and resource, and compare all signed scope claims on every protected route.
4. Make export quota consumption atomic with successful fulfillment and return/handle denied increments.
5. Separate public seal projection from private raw seal storage; ensure successful responses only follow durable, conflict-safe persistence.
6. Add payment/audit event coupling, durable retry semantics, and explicit refund, reversal, duplicate, out-of-order, and partial-failure cases.

## Completion status

**PARTIAL — source and existing-test review only.** Provider configuration, live settlement, Firestore transactional behavior, tenant subscription records, actual report delivery, and audit-log durability are unknown. No charge or live subscription was created or changed.
