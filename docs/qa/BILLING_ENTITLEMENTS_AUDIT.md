<!--
FILE: docs/qa/BILLING_ENTITLEMENTS_AUDIT.md
PURPOSE: Source-only billing and entitlement audit covering provider selection, access gates, quota use, and report delivery.
LAST-VERIFIED: 2026-11-14 (audit-log write target corrected to `/platform/auditLogs/entries`; legacy `/__platform__/superadmin/auditLogs` is read-only historical)
CHANGE NOTES:
  - 2026-11-14: Corrected audit storage target from `/__platform__/superadmin/auditLogs` to `/platform/auditLogs/entries` (server Admin SDK); legacy collection is read-only historical.
  - 2026-11-13: Legacy `/api/billing/webhook` fail-open (`?? true`) fixed to fail-closed (`?? false`) at `server.ts:3588`. `/api/billing/mock-complete` now gated behind `MOCK_PAYFAST==='true' && NODE_ENV!=='production'` (returns 404 otherwise) at `server.ts:3675-3682`. Updated line references in P1 finding.
  - 2026-11-02: Initial Wave 3 read-only audit; no provider calls, charges, or live subscription changes.
-->

# Billing, Entitlements, and Report Access Audit

**Date:** 2026-11-02
**Scope:** Payment provider selection, checkout/webhook routes, entitlement token/query gates, subscription quotas, report download/verification, Firestore rules, and existing tests.
**Mode:** Source and test inventory only. No payment provider/API calls, charges, live subscription changes, database reads, or mock completion route calls were made. Environment values were not inspected.

## Current ownership map

| Data | Code path / store | Rules / access evidence | Runtime status |
| --- | --- | --- | --- |
| Tenant subscription / export quota | Firestore `/subscriptions/{tenantId}` via `SubscriptionStore` (`src/services/billing/SubscriptionStore.ts:25-75`) | Authenticated same-tenant or super-admin read; all client writes denied (`firestore.rules:506-510`). Server Admin SDK writes bypass Rules. | No live subscription state or active provider configuration inspected. |
| New pay-per-export receipt + entitlement token | Firestore `/commercial_transactions/{pspReference}` via `PaymentGatewayService.processWebhookPayment()` (`src/services/commercial/PaymentGatewayService.ts:460-520`) | No explicit `commercial_transactions` match was found in `firestore.rules`; absent a broader match, default deny applies to clients. Server Admin SDK is the writer. `/transactions/{txId}` is a separate collection (`firestore.rules:512-515`). | Code-level transaction is atomic; provider verification and deployed data are not runtime-verified. |
| Legacy generic transaction records | `TransactionLedger` writes `/transactions/{txId}` (`src/services/billing/TransactionLedger.ts:25-65`) | Client writes denied; super-admin read only (`firestore.rules:512-515`). | No server import/call site found; appears to be an unconnected legacy abstraction. |
| Report seal / canonical payload | Firestore `/report_seals/{sealId}` via `ReportSealStore` (`src/services/reports/ReportSealStore.ts:26-44`) | Firestore rule permits public reads and denies client writes (`firestore.rules:518-522`). | Direct public Firestore reads expose the stored record fields; API response sanitization is a separate path. |
| Audit logs | Tenant path `/tenants/{tenantId}/auditLogs` and platform path `/platform/auditLogs/entries` via `AuditLogService.FirestoreAuditLogStore` (`src/services/audit/AuditLogService.ts:197-254`); the legacy `/__platform__/superadmin/auditLogs` collection is read-only historical | Client writes denied on every audit collection; reads restricted to tenant/platform admins (`firestore.rules:203-214,296-300`). Writes are server Admin SDK only. | Billing action constants exist, but source search found no payment/checkout/webhook or dossier quota call sites for them. |

Billing persistence is Firestore-owned in the inspected code; no PostgreSQL schema/table for subscriptions or transactions is referenced by these services. Two transaction models coexist: the generic `/transactions` ledger and active commercial `/commercial_transactions` records. Do not treat one as a replica of the other.

## Prioritized findings

### P1 — Active route factories contradict the newer fail-closed payment factory

There are three provider construction paths in `server.ts`:

- `getPaymentGateway()` always constructs `MockPaymentProvider` (`server.ts:637-650`) and is used by public `/api/commercial/checkout/snapshot`, `/api/commercial/webhook/payment`, token status, and artifact routes (`:7811-7884,7926-7938`). The public commercial webhook therefore verifies with the mock provider, whose `verifyWebhook()` always returns true (`PaymentGatewayService.ts:151-169`), before calling the paid-status processor. It has no authentication or configured-provider requirement.
- `getPaymentGatewayService()` manually chooses Mock when the PayFast credential pair is missing or `MOCK_PAYFAST === 'true'` (`server.ts:3796-3811`). **FIXED 2026-11-13:** `/api/billing/webhook` no longer fails open — missing/undefined `provider.verifyWebhook` now returns `false` (`server.ts:3588`, was `?? true`). **FIXED 2026-11-13:** `/api/billing/mock-complete` now gated behind `MOCK_PAYFAST==='true' && NODE_ENV!=='production'`; returns 404 otherwise (`server.ts:3675-3682`, was callable by any authenticated user with no environment gate). The visible `useDossierEntitlement` hook calls this billing route and auto-completes when `isMock` is true (`src/hooks/useDossierEntitlement.ts:161-213`).
- The newer `buildPaymentGatewayService()` and `resolvePaymentProvider()` fail-closed logic exists in `PaymentGatewayService.ts:241-285`, but repository search found no `server.ts` call site. `scripts/pbi039_040.payment_factory_failclosed.test.ts` tests the helper directly, not these Express factories.

Therefore source shows mock fulfillment remains reachable through shipped routes. Whether production environment selects the mock fallback was not checked. Treat payment as **MOCKED / NOT VERIFIED** until route wiring requires the shared factory and an actual signed provider scenario is separately approved and tested. No payment route was invoked.

### P1 — PayFast webhook verification can succeed without a passphrase

`PayFastPaymentProvider.verifyWebhook()` returns `true` for any object when no passphrase is configured (`src/services/commercial/PaymentGatewayService.ts:220-231`). `resolvePaymentProvider()` requires merchant ID and key but not a passphrase (`:241-257`). Thus a production PayFast configuration with only that credential pair does not verify the webhook signature in this implementation. Tests cover provider absence and one configured signature case, but the fail-closed factory suite does not assert that absent passphrase rejects events (`scripts/pbi039_040.payment_factory_failclosed.test.ts:83-130`). Production passphrase configuration is unknown.

### P1 — Subscription entitlement token is not bound to the requested parcel/user at export

The dossier gate accepts a valid HMAC token and immediately calls `next()` without checking `verifyRes.uid`, `verifyRes.sg26`, or profile against the authenticated caller and dossier request (`server.ts:6995-7012`). A token for one parcel/profile can therefore bypass the tenant quota for another dossier if a holder submits it. The separate `/api/billing/entitlements/status` token branch likewise returns `entitled: true` for any valid token without matching its SG26/profile to query params or its UID to the current user (`server.ts:3977-4018`). The artifact download route does compare token seal ID to requested seal ID (`server.ts:7947-7953`), but that does not repair the generation gate. Enforce token subject, parcel, and product scope at every protected operation.

### P1 — Billing status and checkout do not read verified UID/email from the attached auth shape

`requireAuth()` attaches `{ decodedToken, identity }`, while `RequesterIdentity` contains only `role`, `isSuperAdmin`, and optional `tenantId` (`src/server/authGuard.ts:66-77,118-120`). The billing routes read `req.auth.identity.uid/email` or `req.auth.uid/email` (`server.ts:3894-3905,3984-3985,4042-4043`), none of which is populated by that guard. The status query can therefore call `checkEntitlement()` with no UID/email and return false; checkout may fall back to a placeholder buyer email and omit the buyer UID. Read from `decodedToken.uid/email`, then test the mounted route with an authenticated request.

### P1 — Checkout intent is not persisted or bound to the signed payment event

`createCheckoutSession()` generates a random order reference but does not store a pending checkout (`PaymentGatewayService.ts:426-455`). Its provider input only includes amount, reference, buyer email, item name, return URL, and cancel URL; UID, SG26, and profile are not sent as provider custom fields (`types/service:138-149,437-444`). The PayFast adapter likewise sends no custom UID/SG26/profile fields (`:191-216`), while the webhook handler later expects them from `custom_str1/custom_str2/custom_str3` (`server.ts:3944-3963`). `processWebhookPayment()` trusts signed payload amount/profile/parcel fields and writes a PAID record without reading a pending order or checking amount against server-calculated price (`PaymentGatewayService.ts:460-520`). This leaves no source-side invariant tying the settled amount and purchased parcel/profile to the checkout initiated by the user. No provider callback was tested.

### P1 — Export quota is checked before work and the post-generation atomic result is ignored

Both report routes run `createRequireEntitlement(..., { enforceQuota: true })` before expensive work (`server.ts:7011-7016,8066-8081`), then call `SubscriptionStore.recordExportUsage()` only after generating/sealing the report (`:7221-7225,8436-8447`). The store transaction correctly re-checks and increments atomically (`SubscriptionStore.ts:44-75`), but callers ignore its `{ allowed, remaining }` result. Concurrent requests can all pass the pre-check, produce multiple exports, and some increments can return `allowed: false` after the reports have already been created. The guard and usage reservation need one atomic consume-before-work contract or a rollback-safe reservation tied to fulfillment.

### P1 — Report generation can report success after seal persistence fails

`/api/planning/dossier/generate` catches seal-store/quota failures, logs a warning, then continues to write an in-memory ledger record and return success (`server.ts:7193-7245`). Thus a successful response does not guarantee a durable Firestore seal or quota deduction. The in-memory verification fallback only survives in that process (`server.ts:7278-7310`). This contradicts the fail-closed/durable-registration acceptance in `FEAT-REP-002` (`docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md:24-28,107-111`). Persist-before-success or return an explicit partial/unavailable state.

### P2 — Subscription expiry and cycle reset are not enforced by the active store

`SubscriptionStore.recordExportUsage()` checks only `status === 'active'` and count versus quota, not `currentPeriodEnd` (`src/services/billing/SubscriptionStore.ts:47-75`). `resetBillingCycleUsage()` exists (`:77-92`), but repository search found no production call site. No renewal/scheduler/webhook path that resets cycle usage was found in this audit. A stale `active` record could remain usable after its period ends, and usage can remain exhausted across cycles. Runtime subscription statuses and scheduled jobs were not inspected.

### P2 — Firestore public read exposes more seal fields than the sanitized API response

The verification API deliberately maps a seal to a sanitized public result (`ReportVerificationService.ts:156-220`), but `firestore.rules:518-522` grants direct public reads of `/report_seals/{sealId}`. Stored `ReportSealRecord` includes `tenantId`, `generatedByUserId`, and full `canonicalJson` (`src/services/reports/types.ts:29-46`); those fields are omitted from the sanitized response but can be read directly from Firestore by clients. Scope public reads to a minimal public projection or move raw seals behind server-only access.

### P2 — Artifact download route returns seal metadata, not PDF bytes

The public commercial artifact route sets `Content-Type: application/pdf`, but responds with JSON metadata and explicitly states that PDF bytes are not stored server-side (`server.ts:7969-7985`). `CommercialSnapshotCheckoutModal` presents the URL as a download (`src/components/commercial/CommercialSnapshotCheckoutModal.tsx:14-16,237-249`). This is not an artifact download. The separate `FeasibilityDossierExportModal` generates PDFs locally (`src/components/planning/permitwise/FeasibilityDossierExportModal.tsx:221-258`), so delivery depends on the local flow and should be reported as such. No purchase flow was run.

## Status and verification limits

- **Firestore source of truth:** subscription documents, active commercial transaction receipts, and report seals use Firestore Admin SDK. `firestore.rules` denies client subscription/transaction writes; report seal reads are public while writes are server-only (`:506-522`). No live Firestore data was queried.
- **SQL:** no SQL billing ledger or subscription table was found in the inspected services/schema. Payment records are not shown to be reconciled to PostgreSQL.
- **Mock / sandbox:** `/api/commercial` is hard-wired to Mock in source; `/api/billing` falls back to Mock when provider credentials are absent. PayFast adapter defaults to sandbox unless `PAYFAST_SANDBOX === 'false'` (`PaymentGatewayService.ts:241-257`). Deployed environment state was **NOT INSPECTED**.
- **Tests present:** `subscription-store.test.ts`, `transaction-ledger.test.ts`, `entitlement-middleware.test.ts`, `billing-rules.test.ts`, `billing-types.test.ts`, `pbi039.payment_gateway.test.ts`, `pbi039_040.payment_factory_failclosed.test.ts`, report seal tests, and `pbi018.audit_logging.test.ts` use fake Firestore/in-memory data. `scripts/pbi039_040.payment_factory_failclosed.test.ts` claims it is wired into `test:domain`, but the current `package.json` `test:domain` list does not include it (`package.json:19`). `scripts/billing-routes.test.ts` only asserts a hard-coded endpoint array and is not a server route test (`:11-27`).
- **NOT RUN:** no tests were executed in this audit; no payment provider API, checkout, webhook, mock-complete, customer portal, live Firestore, live subscription, report generation, or artifact endpoint was invoked.

## Follow-up evidence needed

1. One canonical provider factory wired into all checkout/webhook/token routes; mounted HTTP tests must cover missing config, mock opt-in, invalid signature, signed amount mismatch, and duplicate delivery.
2. Authenticated route tests proving UID/SG26/profile binding for checkout, entitlement status, generation, and artifact access.
3. Atomic quota reservation/consume tests under concurrent exports; prove that denied quota cannot still produce a report.
4. Production secret/provider configuration check without exposing values; verify sandbox/live mode and webhook passphrase requirement.
5. Report-seal tests that distinguish canonical JSON integrity from final PDF-byte integrity, and prove persistence failure never returns durable-success semantics.
6. Firestore emulator or policy tests for subscription read, transaction ledger access, raw seal privacy, and default-deny behavior for `commercial_transactions`.

## Completion status

**PARTIAL — source and existing-test review only.** Payment activation, transaction settlement, entitlement lifecycle, usage counters, Firestore deployment state, and report artifact delivery remain unverified. No payment was initiated or altered.
