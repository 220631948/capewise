<!--
FILE: docs/planning/17-TEST-PLAN-PAYFAST-WEBHOOK-FULFILLMENT.md
PURPOSE: Test plan for end-to-end PayFast webhook fulfillment: payment → sealed parcel dossier → 24-hour entitlement token → artifact download. Contains test scenarios, expected assertions, test script paths, and run commands. No production code is modified by this plan; only test scripts (to be authored) and this document are added.
LAST-VERIFIED: 2026-12-22 (document only; referenced test scripts not yet authored)
AUTHORITY: Medium (test plan; requires owner approval before scripts are authored or wired into CI)
CHANGE NOTES:
  - 2026-12-22: created.
-->

# Test Plan — PayFast Webhook Fulfillment → Entitlement → 24-Hour Parcel Access

## 1. Scope
Covers the paid-parcel entitlement flow end to end:

1. PayFast webhook delivery: `POST /api/commercial/webhook/payment` (server.ts, "4c. Payment webhook"). No session auth; provider-triggered.
2. Cryptographic signature verification via the configured payment provider (`PaymentGatewayService.verifyWebhookSignature`), with PayFast ITN form field normalization (`payment_status`, `pf_payment_id`, `amount_gross`, `email_address`, `custom_str1..4`) and JSON webhook normalization.
3. Idempotent PAID record in `commercial_transactions/{pspReference}`; duplicate delivery short-circuits with `alreadyProcessed=true` and re-returns the existing entitlement.
4. Sealed dossier built (`fulfillAndStoreSealedDossier`) + PDF uploaded to Azure Blob via `ReportSealStore` + `getCommercialBlobStore()`.
5. 24-hour HMAC entitlement token minted (`PaymentGatewayService.issueEntitlementToken`, `durationHours: 24`).
6. Artifact download gate: `GET /api/commercial/artifacts/:sealId/download` validates token presence, validity, 24-hour window, and `sealId` match before streaming the sealed PDF.

No production code is modified. Test scripts are authored against existing services and routes, using the repo's in-memory Firestore stub pattern (see `scripts/pbi039.payment_gateway.test.ts`) plus route-level assertions against a booted dev server.

## 2. Regression baseline (already covered — do not duplicate)
- `scripts/pbi039.payment_gateway.test.ts` — webhook idempotency, FAILED/CANCELLED status guard, 24h token issue/verify/tamper/expire, checkout sessions, concierge fulfillment, `checkEntitlement`.
- `scripts/pbi039_040.payment_factory_failclosed.test.ts` — fail-closed provider resolution, status guard, HMAC secret parity.
- `scripts/pbi032_pbi039.routes.test.ts` — service-layer contract mapping to `POST /api/commercial/checkout/snapshot`, `POST /api/commercial/webhook/payment`, `POST /api/commercial/admin/fulfill-concierge`, `GET /api/commercial/artifacts/:sealId/download`.

This plan adds: PayFast ITN form payload normalization, route-level HTTP status/error-code assertions, 24-hour token window at the download gate, token sealId mismatch, duplicate-delivery race, and live-CoCT parcel enrichment non-fatality.

## 3. Test scenarios

| ID | Scenario | Given | When | Then |
|----|----------|-------|------|------|
| T1.1 | Valid PayFast ITN webhook, first delivery | Mock PayFast provider configured; valid signature headers; `payment_status=COMPLETE`; unique `pf_payment_id`; `custom_str1=erfNumber` | `POST /api/commercial/webhook/payment` | HTTP 200; body `{success:true, alreadyProcessed:false, entitlementToken:string, sealId, shortCode, orderId, downloadUrl}`; `commercial_transactions/{pspReference}` written status PAID; token verifies (`valid:true`, `sealId` matches, `buyerEmail` matches); `downloadUrl = /api/commercial/artifacts/{sealId}/download` |
| T1.2 | Duplicate webhook delivery (idempotency) | Same `pf_payment_id` as T1.1 delivered again | `POST /api/commercial/webhook/payment` (replay) | HTTP 200; `alreadyProcessed:true`; `message='Transaction already processed'`; same `entitlementToken`; no second `commercial_transactions` doc; no second seal/PDF |
| T1.3 | Non-COMPLETE status (FAILED) | `payment_status=FAILED`, valid signature | `POST /api/commercial/webhook/payment` | HTTP 400; code `PAYMENT_NOT_COMPLETE`; no PAID record; no entitlement token |
| T1.4 | Non-COMPLETE status (CANCELLED) | `payment_status=CANCELLED`, valid signature | `POST /api/commercial/webhook/payment` | HTTP 400; code `PAYMENT_NOT_COMPLETE`; no state write |
| T1.5 | Invalid webhook signature | Tampered/invalid signature headers | `POST /api/commercial/webhook/payment` | HTTP 401; code `INVALID_WEBHOOK_SIGNATURE`; no state write |
| T1.6 | Missing signature header | No signature headers at all | `POST /api/commercial/webhook/payment` | HTTP 401; code `INVALID_WEBHOOK_SIGNATURE` |
| T1.7 | Payment gateway not configured | No PayFast credentials / provider resolves to null | `POST /api/commercial/webhook/payment` | HTTP 503; code `PSP_NOT_CONFIGURED` |
| T1.8 | Seal ledger unreachable | `getDb()` returns null | `POST /api/commercial/webhook/payment` (valid signature) | HTTP 503; code `SEAL_STORE_UNAVAILABLE` |
| T1.9 | Artifact storage unavailable | `getCommercialBlobStore()` returns null | `POST /api/commercial/webhook/payment` (valid signature) | HTTP 503; code `ARTIFACT_STORAGE_UNAVAILABLE` |
| T1.10 | Live CoCT parcel enrichment non-fatal | `lookupLiveCoctErf` throws or times out | `POST /api/commercial/webhook/payment` | HTTP 200; fulfillment proceeds with submitted `erfNumber`/`suburb`; no 500 |
| T1.11 | Entitlement token 24-hour window | Token minted by T1.1 | `verifyEntitlementToken(token)` | `valid:true`; `expiresAt − now ≈ 24h` (±5 min tolerance); tampered token → `valid:false`, reason `INVALID_SIGNATURE` |
| T1.12 | Expired token at download gate | Token issued with `durationHours: -1` (backdated) | `GET /api/commercial/artifacts/:sealId/download?token=…` | HTTP 403; code `TOKEN_EXPIRED`; reason `TOKEN_EXPIRED`; `recoveryPath` present |
| T1.13 | Token sealId mismatch at download | Token minted for sealId A; download requests sealId B | `GET /api/commercial/artifacts/B/download?token=tokenA` | HTTP 403; code `TOKEN_SEAL_MISMATCH` |
| T1.14 | Download without token | No `?token=` query param | `GET /api/commercial/artifacts/:sealId/download` | HTTP 401; code `TOKEN_REQUIRED` |
| T1.15 | Concurrent duplicate deliveries | Two identical webhooks delivered concurrently | `POST × 2` in parallel | Exactly one PAID record; one response `alreadyProcessed=false`, the other `alreadyProcessed=true`; same `entitlementToken` |
| T1.16 | JSON webhook payload (non-ITN form) | JSON body with `status`/`pspReference` fields, valid HMAC | `POST /api/commercial/webhook/payment` | HTTP 200; treated identically to ITN form |
| T1.17 | Concierge zero-amount fulfillment (wedge control) | `super_admin`, `fulfill-concierge` route | `POST /api/commercial/admin/fulfill-concierge` | HTTP 200; entitlement token issued; `concierge_fulfillments` audit doc written (existing coverage: `scripts/pbi032_pbi039.routes.test.ts` test 4f) |

## 4. Expected assertions (summary)
- HTTP: status codes 200 / 400 / 401 / 503 as above; error codes exact: `PAYMENT_NOT_COMPLETE`, `INVALID_WEBHOOK_SIGNATURE`, `PSP_NOT_CONFIGURED`, `SEAL_STORE_UNAVAILABLE`, `ARTIFACT_STORAGE_UNAVAILABLE`, `TOKEN_REQUIRED`, `TOKEN_EXPIRED`, `TOKEN_SEAL_MISMATCH`.
- State: `commercial_transactions/{pspReference}` status PAID on first COMPLETE; absent on FAILED / CANCELLED / invalid signature.
- Token: HMAC-SHA256 sealed; 24-hour TTL; `sealId` bound; `buyerEmail` bound; tamper → `INVALID_SIGNATURE`; expiry → `TOKEN_EXPIRED` with `buyerEmail`/`sealId` retained for automated re-dispatch.
- Idempotency: duplicate delivery never mints a second token or seal; `entitlementToken` stable across replays; concurrent duplicates serialize to one PAID record.

## 5. Test scripts and how to run

| Script | Coverage | How to run |
|--------|----------|------------|
| `scripts/qa/payfast-webhook-fulfillment.test.ts` | T1.1–T1.17 (service layer with mock provider + in-memory DB stub; route assertions via booted server or `fetch` against localhost) | `npx tsx scripts/qa/payfast-webhook-fulfillment.test.ts` |
| `scripts/qa/payfast-webhook-route.test.ts` (optional companion) | T1.1, T1.3–T1.9, T1.12–T1.14 full HTTP round-trip | `PORT=3001 npm run dev` (one terminal) → `BASE_URL=http://localhost:3001 npx tsx scripts/qa/payfast-webhook-route.test.ts`; or `npm run smoke` (`tsx scripts/smoke-test-deployment.ts`) for deployment smoke |

Conventions: `node:test` + `node:assert/strict`; `FILE:` header comment block (first comment); in-memory Firestore stub patterned on `scripts/pbi039.payment_gateway.test.ts`; never hardcode PayFast merchant IDs/keys/passphrases — env vars only, matching the fail-closed provider-resolution semantics in `scripts/pbi039_040.payment_factory_failclosed.test.ts`.

Wiring into CI: once the scripts pass locally, register them in `package.json` `test:quality` and confirm `npx tsc --noEmit`, `npx eslint scripts/qa/...`, `npm run test:quality`, and `npm run governance:gate` are all green before merge.

## 6. Out of scope
- Stripe webhook flow (covered by `scripts/pbi039.payment_gateway.test.ts` Stripe block).
- Real PayFast sandbox network calls (all provider traffic mocked/refused).
- Real Azure Blob uploads (mock blob store; real Azure only in deployment smoke).
