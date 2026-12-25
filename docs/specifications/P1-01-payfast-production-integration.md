<!--
FILE: docs/specifications/P1-01-payfast-production-integration.md
PURPOSE: Implementation specification for P1-01 — Complete PayFast Production Integration (replace mock provider with a fail-closed, env-gated production checkout and webhook fulfillment path).
LAST-VERIFIED: 2026-12-22 against server.ts, src/services/commercial/PaymentGatewayService.ts, .env.example, docs/planning/BEYOND-LIMITS-TASKS.md, scripts/pbi039.payment_gateway.test.ts
CHANGE NOTES: Initial draft. No production code modified.
-->

# P1-01 — Complete PayFast Production Integration

## Document Control

| Field | Value |
|---|---|
| Task ID | P1-01 (source: docs/planning/BEYOND-LIMITS-TASKS.md:11-23) |
| Status | Draft specification (implementation not started) |
| Owner | Backend/Commercial |
| Priority | P1 — revenue blocker |
| Evidence status | CAP-021/CAP-022 PARTIAL (checkout runs on mock-provider path; no verified webhook fulfillment; no 503 PSP_NOT_CONFIGURED) |
| Related documents | docs/planning/BEYOND-LIMITS-TASKS.md §PRIORITY 1 · src/services/commercial/PaymentGatewayService.ts (FILE header) · docs/engineering/domains/tenancy-and-authorization.md · package.json scripts |

## 1. Problem Statement

CapeWise cannot take live ZAR payments. The commercial checkout surface (R199 factual snapshot / R450 feasibility dossier, per `src/services/commercial/PaymentGatewayService.ts:458-465`) exists end-to-end but resolves to a mock provider or errors out in production:

1. **Checkout silently succeeds as mock.** `server.ts:3727-3749` (`getPaymentGatewayService`) instantiates `MockPaymentProvider` whenever `MOCK_PAYFAST === 'true'` and PayFast credentials are absent — including in production, because the server.ts factory lacks the `NODE_ENV !== 'production'` guard that `resolvePaymentProvider` enforces at `src/services/commercial/PaymentGatewayService.ts:393`. A buyer completes checkout, receives `isMock: true` (`server.ts:3790`), and no money moves.
2. **Production defaults to PayFast sandbox.** `isSandbox: process.env.PAYFAST_SANDBOX !== 'false'` at `server.ts:3743` and `src/services/commercial/PaymentGatewayService.ts:384` means `PAYFAST_SANDBOX` unset (the normal production case) targets `https://sandbox.payfast.co.za/eng/process` (`src/services/commercial/PaymentGatewayService.ts:209-211`) — real production credentials would still hit the sandbox.
3. **Hardcoded HMAC secret.** `server.ts:3747` falls back to `'capewise_commercial_hmac_default_secret'`, a hardcoded credential default that `src/services/commercial/PaymentGatewayService.ts` AI AGENT NOTES explicitly forbid re-adding (`resolvePaymentSecretKey` at :401-405 returns `undefined` when unconfigured so callers fail closed).
4. **No explicit 503 on unconfigured gateway.** `createCheckoutSession` throws `PSP_NOT_CONFIGURED` (`src/services/commercial/PaymentGatewayService.ts:572-574`), which the route catch block at `server.ts:3792-3795` converts to a generic error via `sendSafeError` — not the documented `503 PSP_NOT_CONFIGURED`.
5. **No 503 documented for webhook when unconfigured.** The webhook route already fails closed (`server.ts:3817-3822`: missing or Mock provider → 503 `PSP_NOT_CONFIGURED`), but this is not covered by a startup/env validation step, so misconfiguration is discovered at first webhook delivery, not at boot.

PBI-039/PBI-R200 (dual-tier commercial wedge) is merged to master (`docs/planning/BEYOND-LIMITS-TASKS.md` change note 2026-10-28; queue note 2026-10-27) but remains `PARTIAL` because live PSP activation is gated by `RES-005`/`CDG-01` and `RISK-017` (`docs/planning/15-NEXT-WORK-QUEUE.md:153-157`). This spec delivers the implementation half of that gate.

## 2. Current State Evidence

| # | Claim | Evidence | File:line | Status |
|---|---|---|---|---|
| E1 | PayFast/Mock checkout factory exists in server.ts | `getPaymentGatewayService()` builds `MockPaymentProvider` or `PayFastPaymentProvider` inline | `server.ts:3727-3749` | CURRENT |
| E2 | Sandbox is the PayFast default | `isSandbox: process.env.PAYFAST_SANDBOX !== 'false'` → `sandbox.payfast.co.za` when unset | `server.ts:3743`; `src/services/commercial/PaymentGatewayService.ts:384, 209-211` | CURRENT |
| E3 | Mock branch not gated to non-production in server.ts | `isMock && !isPayFastConfigured ? new MockPaymentProvider()` with no NODE_ENV check | `server.ts:3736-3737` | CURRENT |
| E4 | Mock branch IS gated in the service resolver | `env.MOCK_PAYFAST === 'true' && env.NODE_ENV !== 'production'` | `src/services/commercial/PaymentGatewayService.ts:393-395` | CURRENT |
| E5 | Hardcoded HMAC default in server.ts | `PAYMENT_HMAC_SECRET` reads hardcoded fallback literal `capewise_commercial_hmac_default_secret` when unset | `server.ts:3747` | CURRENT |
| E6 | Service resolver fails closed without secret | `resolvePaymentSecretKey` returns `undefined`; `buildPaymentGatewayService` returns `null` | `src/services/commercial/PaymentGatewayService.ts:401-430` | CURRENT |
| E7 | Checkout route requires auth | `app.post("/api/billing/create-checkout-session", requireAuth({ structuredErrors: true }), ...)` | `server.ts:3752` | CURRENT |
| E8 | Checkout errors via generic sendSafeError, no 503 | catch block maps `PSP_NOT_CONFIGURED` to `sendSafeError(res, err, { message: "Failed to create checkout session" })`; HTTP status not 503 by inspection | `server.ts:3792-3795` | CURRENT |
| E9 | Webhook route is unauthenticated (PSP-originated) | `app.post("/api/billing/webhook", ...)` with no auth middleware | `server.ts:3799` | CURRENT |
| E10 | Webhook fails closed when no real provider | Missing or `MockPaymentProvider` → `503 PSP_NOT_CONFIGURED` | `server.ts:3816-3822` | CURRENT |
| E11 | Webhook verifies PSP signature before writing | `provider.verifyWebhook(req.headers, payload)`; `processWebhookPayment` enforces `status === 'COMPLETE'` | `server.ts:3823`; `src/services/commercial/PaymentGatewayService.ts:612-619` | CURRENT |
| E12 | Webhook idempotency via Firestore transaction | `commercial_transactions/{pspReference}` doc checked/set inside `runTransaction` | `src/services/commercial/PaymentGatewayService.ts:620-675` | CURRENT |
| E13 | Entitlement status route requires auth | `app.get("/api/billing/entitlements/status", requireAuth({ structuredErrors: true }), ...)` | `server.ts:3869-3870` | CURRENT |
| E14 | PayFast env vars undocumented | No `PAYFAST_*` / `PAYMENT_HMAC_SECRET` entries in `.env.example` | `.env.example:1-133` | MISSING |
| E15 | Billing tests exist | `scripts/pbi039.payment_gateway.test.ts` wired into `npm run test:quality` | package.json:16 | CURRENT |
| E16 | File inventory from backlog names missing paths | `src/services/billing/PaymentGateway.ts` does not exist; actual service is `src/services/commercial/PaymentGatewayService.ts` | verified on disk | MISSING path correction |

## 3. Required Changes

No production code is modified by this specification. Implementation must make the following changes, each traced to file:line:

**A. server.ts — replace the inline factory (lines 3727-3749)**
- Delete `getPaymentGatewayService()` and its inline mock/PayFast construction, including the hardcoded HMAC default at :3747.
- Call `buildPaymentGatewayService(db, process.env, { requireProvider: true })` from `src/services/commercial/PaymentGatewayService` (:411-430) at each route that needs the service; if it returns `null`, answer `503 { code: 'PSP_NOT_CONFIGURED' }`.
- Keep the `requireAuth({ structuredErrors: true })` guard on checkout (:3752); keep the webhook unauthenticated (:3799) — its control is signature verification, not session auth.

**B. server.ts:3752-3796 — checkout 503 mapping**
- Map `PSP_NOT_CONFIGURED` (and any provider-absent error) to `res.status(503).json({ error: 'Payment gateway not configured', code: 'PSP_NOT_CONFIGURED' })` instead of the generic `sendSafeError` path.

**C. src/services/commercial/PaymentGatewayService.ts — production sandbox enforcement (:374-397)**
- Add a production guard: when `env.NODE_ENV === 'production'`, require `env.PAYFAST_SANDBOX === 'false'` before returning a PayFast provider; otherwise return `null` (fail closed). Do not default `isSandbox` to `true` in production.
- Keep `resolvePaymentSecretKey` returning `undefined` when unconfigured (:401-405); no default secret anywhere.

**D. server.ts:3799-3867 — webhook hardening (keep, verify)**
- Preserve the existing fail-closed 503 at :3817-3822 and signature verification at :3823; confirm the 10s Firestore timeout race at :3839-3855 remains and returns 503 on timeout.
- No behavioral change required unless verification finds gaps; if gaps found, fix in implementation branch per this spec's ACs.

**E. .env.example — document PayFast env (currently missing, E14)**
- Add server-only entries: `PAYFAST_MERCHANT_ID`, `PAYFAST_MERCHANT_KEY`, `PAYFAST_PASSPHRASE`, `PAYFAST_SANDBOX=false`, `PAYMENT_HMAC_SECRET`; mark all server-only (never `VITE_`), consistent with `.env.example:98-108` Azure convention.

**F. functions/src/invite.ts — reconcile (listed in P1-01 file inventory)**
- Confirm no PayFast credential defaults or mock fallback exist in Firebase Functions invite/tenant-provisioning code; if present, remove and fail closed.

**G. Tests**
- Extend `scripts/pbi039.payment_gateway.test.ts`: (1) production `NODE_ENV` with `PAYFAST_SANDBOX` unset → provider resolution returns null; (2) checkout without provider → HTTP 503 `PSP_NOT_CONFIGURED`; (3) webhook without real provider → 503; (4) webhook with invalid signature → 400; (5) idempotent duplicate webhook → `alreadyProcessed=true`.

## 4. Acceptance Criteria

- [ ] Real PayFast checkout factory configured and gated behind env flag (`PAYFAST_MERCHANT_ID` + `PAYFAST_MERCHANT_KEY` both required; no defaults).
- [ ] `PAYFAST_SANDBOX` unset in production ⇒ fail closed (no sandbox traffic); explicit `PAYFAST_SANDBOX=false` required for production.
- [ ] `MOCK_PAYFAST` honored only off production (already true in service resolver; server.ts factory must match).
- [ ] Webhook fulfillment verified end-to-end: valid signature ⇒ idempotent `commercial_transactions` write + entitlement token; invalid signature ⇒ 400; missing provider ⇒ 503 `PSP_NOT_CONFIGURED`.
- [ ] `503 PSP_NOT_CONFIGURED` returned when PayFast unconfigured in production (checkout and webhook).
- [ ] `npm run test:quality` billing tests pass (`scripts/pbi039.payment_gateway.test.ts` and sibling suites).
- [ ] `npm run ui:tokens` passes with no regressions (no UI changes expected; regression check only).
- [ ] No hardcoded credential defaults remain (`grep 'capewise_commercial_hmac_default_secret'` returns zero).
- [ ] `.env.example` documents all PayFast/HMAC variables as server-only.

## 5. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Live PayFast webhooks dropped/latent ⇒ entitlement not minted | Medium | High | Keep status-polling fallback on `/api/billing/entitlements/status` (`server.ts:3889-3900`); client polls entitlement after return URL. |
| Duplicate webhook delivery ⇒ double entitlement | Low | Medium | Idempotency via `commercial_transactions/{pspReference}` Firestore transaction already present (:620-675); keep. |
| Production checkout returns 503 during env rollout ⇒ revenue interruption | Medium | High | Feature-flag via env presence; verify `PAYFAST_*` secrets in Azure App Service before cutting over DNS; smoke test `POST /api/billing/create-checkout-session` in staging. |
| Mock leaked to production via `MOCK_PAYFAST=true` | Low | High | Server.ts factory change aligns with service resolver (`NODE_ENV !== 'production`); CI gate asserts mock absent in production build. |
| Hardcoded HMAC secret copied back during refactor | Low | High | `resolvePaymentSecretKey` returns `undefined` when absent; tests assert fail-closed. |

## 6. Authorization Requirements

- **Checkout (`POST /api/billing/create-checkout-session`)**: authenticated end users only (`requireAuth`, already enforced at `server.ts:3752`); buyer email derived from verified identity (`req.auth.identity.email`, :3768). No role escalation — any authenticated buyer may purchase; tenant context from verified identity, never request body.
- **Webhook (`POST /api/billing/webhook`)**: unauthenticated by design (PSP-originated). Authorization substitute: cryptographic signature verification via `provider.verifyWebhook`; fail closed when no configured provider (`503 PSP_NOT_CONFIGURED`). The webhook must never mint entitlements for `status !== 'COMPLETE'` (`src/services/commercial/PaymentGatewayService.ts:612-619`).
- **Entitlement status (`GET /api/billing/entitlements/status`)**: authenticated; caller may only query their own `uid`/`buyerEmail` from verified identity (`server.ts:3876-3877`).
- **Implementation access**: production PayFast credentials and `PAYMENT_HMAC_SECRET` are server-only env; never `VITE_` prefixed; never committed (`.env.example` placeholders only). gitleaks (`npm run security:scan`) must remain clean.

## 7. Verification & Test Plan

- Unit: extend `scripts/pbi039.payment_gateway.test.ts` per section 3G; run `npm run test:quality` (billing suites).
- Static: `npx tsc --noEmit`, `npx eslint server.ts src/services/commercial/PaymentGatewayService.ts`.
- Integration (staging, no real money): configure sandbox merchant with `PAYFAST_SANDBOX=false` pointing at sandbox endpoint; assert sandbox base URL is used only when explicitly opted, not by default.
- Security: `npm run security:scan` (gitleaks) clean; `npm run governance:gate` clean (no governance markers in user-facing strings).
- Smoke: `npm run smoke` after deploy; assert checkout returns 503 when PayFast env removed.

## 8. Rollback

Revert server.ts factory to the pre-change inline construction only if PayFast credentials are missing in production — i.e., rollback means "503 until credentials are present", never "fall back to mock". No database migration required (schema unchanged).

## 9. Open Items / Assumptions

- `sendSafeError` HTTP status mapping for `PSP_NOT_CONFIGURED` to be confirmed in implementation (currently returns non-503; E8).
- `functions/src/invite.ts` relationship to PayFast (tenant provisioning/billing) to be confirmed during implementation; it is listed in the P1-01 file inventory but unverified in this spec.
- `RES-005` (PayFast vs Stripe merchant evaluation, `docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md:38`) remains `PLANNED`; this spec assumes PayFast is the chosen PSP per `DEC-006` dual-adapter acceptance.
- RES-027/RES-028 (Planning Profession Act scope; CSG/CoCT Policy 27781 data rights) resolved per queue note 2026-10-27 — no legal gate on this integration beyond existing commercial terms.
