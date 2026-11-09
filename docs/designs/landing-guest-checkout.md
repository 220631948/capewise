<!--
FILE: docs/designs/landing-guest-checkout.md
PURPOSE: Design document for CapeWise landing-page guest checkout and sea-monster narrative; guest checkout via server-create Firebase Anonymous auth, Stripe-only payment wiring, webhook hardening, and truthful commercial copy.
LAST-VERIFIED: 2026-11-09
CHANGE NOTES:
  - 2026-11-09: Initial draft from concepts_brief.md; four sections (Overview/Goals/Problem Statement, Technical Plan, Alternatives Considered, Detailed Implementation) authored and approved via EGM Draft section gates.
  - 2026-11-09: Stage 9 resolution applied — Non-Goal amended for billing module refactor; Step 1 adds .env.example creation and Stripe webhook registration prerequisite; Step 2 adds raw-body capture; Step 3 targets getPaymentGatewayService fallback and retains COMMERCIAL_SECRET_KEY; Step 4 keeps authenticated routes inline; Step 5 uses TIER_2_FEASIBILITY and reuses calculatePriceZar(); Step 6 adds useDossierEntitlement.ts migration; Step 8 defines VITE_CAPE_WISE_CHECKOUT_VERIFIED flag; Step 9 adds automated E2E test file; implementation list expanded with 5 new files; FILE header per AGENTS.md §8.
-->

# CapeWise Landing-Page Guest Checkout & Narrative

* **Author:** mr
* **Date:** 2026-11-09

## The Problem

CapeWise's landing page (`/`) currently shows no prices in its PricingSection (honest access block: explore, workspace, sign-in only). The pricing figures R199 Factual Snapshot and R450 Full Feasibility appear in internal documentation but not on the live page. A property professional who clicks a pricing CTA lands on `/app/map` or `/register-tenant`, both of which require an account before any purchase can happen. The backend payment infrastructure (PBI-039 commercial wedge) is already built: Stripe, PayFast, and Mock providers, HMAC-SHA256 entitlement tokens, webhook idempotency, and founder concierge fulfillment. However, `POST /api/billing/create-checkout-session` is guarded by `requireAuth`, no PSP credentials are deployed (no `.env` file with `STRIPE_SECRET_KEY` or PayFast keys), and `server.ts` falls back to a hardcoded HMAC secret `'capewise_commercial_hmac_default_secret'`. The result is a pricing page that advertises reports no one can buy.

## Overview

Connect the landing page to the existing payment infrastructure so property professionals can purchase due-diligence reports directly, without pre-registering an account. Add a public guest-checkout route that mints a Firebase Anonymous user server-side and forwards that identity into `createCheckoutSession`. Wire Stripe with deployed credentials; keep PayFast unconfigured and fail-closed. Confine the sea-monster narrative to the cinematic storyboard (Acts I–IV); keep the commercial sections (Acts V–VI) truthful with no invented claims.

## Goals

1. A property professional can purchase an R199 or R450 dossier from the landing page without signing up first.
2. Stripe Checkout is wired with deployed `STRIPE_SECRET_KEY` and `PAYMENT_HMAC_SECRET`; PayFast remains absent and fails closed.
3. A guest buyer receives a 24-hour entitlement token and can verify it without signing in.
4. Commercial landing sections (PricingSection, CTASection) make no price or checkout claims unless a live, unauthenticated payment path is verified.

## Non-Goals

- Sea-monster narrative in commercial copy or pricing CTAs.
- PayFast integration before PayFast merchant credentials exist.
- Bypassing `PSP_NOT_CONFIGURED` fail-closed behavior.
- Any change to authenticated checkout route behavior or the existing `/app/map` billing flow. (Route file reorganization into a shared billing module is permitted; route semantics, auth guards, and provider resolution for authenticated routes are unchanged.)
- LLM-generated copy or dynamic narrative content.

## Technical Plan

### Proposed changes in prose

The landing page currently has no checkout path. The backend payment infrastructure exists but is auth-gated and unconfigured. The plan adds a public guest-checkout boundary on top of the existing `PaymentGatewayService` without weakening any authenticated route.

1. **Server-side guest identity and pricing authority.** A new Express route `POST /api/billing/guest-checkout` mints a Firebase Anonymous user server-side via `admin.auth().createUser()`, extracts the anonymous `uid` and the buyer's email from the request body, validates the `profile` against existing server-side price logic (`TIER_1_FACTUAL: 199`, `TIER_2_FEASIBILITY: 450` via `PaymentGatewayService.calculatePriceZar()`), and forwards both into `PaymentGatewayService.createCheckoutSession()` with Stripe checkout session metadata carrying `buyer_email`, `sg26`, `profile`, and `anonymous_uid`. The route is public (no `requireAuth`). It returns `{ sessionId, checkoutUrl, amountZar, currency, profile, isUpgrade, isMock }`. If Firebase Anonymous auth is not enabled or the admin SDK lacks service-account credentials, the route returns `PSP_NOT_CONFIGURED` before creating any session.

2. **Guest entitlement lookup.** A new Express route `GET /api/billing/guest-entitlements/status` accepts `email`, `sg26`, and `profile` query parameters (no auth header required) with rate limiting applied, and calls `PaymentGatewayService.checkEntitlement()` by `buyerEmail`. The email is validated against the Stripe checkout session metadata stored during payment, preventing email-substitution attacks. This lets a paid guest verify their 24-hour entitlement token without signing in.

3. **Webhook hardening.** `POST /api/billing/webhook` currently accepts unverified webhooks when no provider is configured (`?? true` fallback) and derives `pspReference` from `Date.now()` on retry, breaking idempotency. Fix: enforce PSP signature verification using `STRIPE_WEBHOOK_SECRET` (reject if no provider is configured or signature verification fails — remove the `?? true` fallback), derive `pspReference` from the Stripe checkout session ID (`event.data.object.id`) instead of the event ID or `Date.now()`. Remove client-style rate limiting from the webhook route; Stripe retries webhooks server-side with backoff, so idempotency via `commercial_transactions` handles duplicates.

4. **HMAC secret.** Remove the hardcoded fallback `'capewise_commercial_hmac_default_secret'` in `server.ts`. `resolvePaymentSecretKey()` returns only `PAYMENT_HMAC_SECRET`; if unset, `buildPaymentGatewayService()` returns `null` and money-moving routes fail closed with `PSP_NOT_CONFIGURED`. `COMMERCIAL_SECRET_KEY` is not used.

5. **Landing page CTA alignment and runtime gate.** Repoint the PricingSection guest card CTA from `/app/map` to the guest checkout flow. `PricingSection` reads the `VITE_CAPE_WISE_CHECKOUT_VERIFIED` runtime feature flag before rendering prices or checkout claims. The flag is set after a successful Stripe test-mode checkout + webhook round-trip and cleared automatically when credentials are missing or webhook signing fails. Until the flag is true, keep the existing honest state (no prices, no "instant checkout" note).

### New files

| File | Rationale |
|------|-----------|
| `src/server/routes/billingGuestRoutes.ts` | Hosts `POST /api/billing/guest-checkout` and `GET /api/billing/guest-entitlements/status`. Guest-specific route logic separate from authenticated billing routes, with shared validation middleware for return/cancel URLs and rate limiting. |
| `src/hooks/usePaymentPolling.ts` | Shared polling, popup management, and timer-cleanup logic used by both `useGuestCheckout.ts` and `useDossierEntitlement.ts`. Eliminates code duplication between guest and authenticated checkout flows. |
| `src/hooks/useGuestCheckout.ts` | Client-side hook for guest checkout: calls `guest-checkout`, opens Stripe Checkout in a popup, polls `guest-entitlements/status` via `usePaymentPolling`, returns `isEntitled`, `entitlementToken`, `expiresAt`, `isLoading`, `isCheckingOut`, `checkoutError`. Defines error taxonomy (Firebase auth failure, Stripe session failure, popup blocked, network failure, webhook non-delivery) with retry strategy and orphaned anonymous-user cleanup. |

### Modified files

| File | Change |
|------|--------|
| `server.ts` | Mount guest billing routes; refactor to use `buildPaymentGatewayService` (remove parallel `getPaymentGateway` construction); remove hardcoded HMAC secret fallback; enforce webhook signature verification with `STRIPE_WEBHOOK_SECRET`; fix `pspReference` to use Stripe checkout session ID; remove `?? true` unverified-webhook fallback. |
| `src/server/routes/billing/` | New module containing all billing routes (guest + authenticated) with shared middleware, error handling, and validation. Replaces inline billing routes in `server.ts`. |
| `src/components/landing/PricingSection.tsx` | Repoint guest card CTA to guest checkout flow; read `VITE_CAPE_WISE_CHECKOUT_VERIFIED` feature flag before rendering prices. |
| `.env.example` | Document `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYMENT_HMAC_SECRET` as required production variables. PayFast variables removed (PayFast is unconfigured and fail-closed). |

### API changes

| Endpoint | Method | Auth | Description |
|----------|--------|------|-------------|
| `/api/billing/guest-checkout` | POST | None | Mint anonymous Firebase user, validate profile against server-side price table, create Stripe checkout session with buyer metadata, return checkout URL. Rejects if Firebase Anonymous auth not enabled or admin SDK not initialized. |
| `/api/billing/guest-entitlements/status` | GET | None | Check 24-hour entitlement by email + sg26 + profile with rate limiting; validate email against Stripe session metadata; return token and expiry. |
| `/api/billing/webhook` | POST | None | Enforce PSP signature verification using `STRIPE_WEBHOOK_SECRET` (reject if no provider or signature fails); fix idempotent `pspReference` from Stripe checkout session ID; validate return/cancel URLs against allowlist. |
| `/api/billing/create-checkout-session` | POST | Firebase Auth | Unchanged (existing authenticated route). Refactored to use `buildPaymentGatewayService`. |

### Data flow

```
Guest clicks "Buy dossier" on landing page (no price shown until VITE_CAPE_WISE_CHECKOUT_VERIFIED is true)
        |
        v
Frontend: useGuestCheckout() calls POST /api/billing/guest-checkout
        |  body: { profile, erfNumber, suburb, buyerEmail, returnUrl, cancelUrl }
        |  returnUrl/cancelUrl validated against same-origin allowlist
        v
Server:  POST /api/billing/guest-checkout (public)
        |  1. admin.auth().createUser() -> anonymous uid (Firebase Anonymous auth must be enabled)
        |  2. Validate profile against existing price logic (TIER_1_FACTUAL: 199, TIER_2_FEASIBILITY: 450 via PaymentGatewayService.calculatePriceZar())
        |  3. PaymentGatewayService.createCheckoutSession() with Stripe provider
        |  4. Stripe session metadata: { buyer_email, sg26, profile, anonymous_uid, erf_number, suburb, return_url, cancel_url }
        |  5. Returns { sessionId, checkoutUrl, amountZar, ... } — sessionId correlates checkout session with entitlement lookup
        |  On failure: cleanup anonymous Firebase user, return checkoutError
        v
Frontend: Opens Stripe Checkout in popup window (checkoutUrl)
        |  User completes payment on Stripe
        v
Stripe:  POST /api/billing/webhook (public, signature-verified with STRIPE_WEBHOOK_SECRET)
        |  1. Verify stripe-signature header (reject if invalid or no provider)
        |  2. processWebhookPayment() - atomic Firestore transaction
        |  3. Read buyer_email from event.data.object.metadata (not Stripe customer email)
        |  4. issueEntitlementToken() - 24-hour HMAC token
        |  5. Write commercial_transactions document (idempotent by checkout session ID)
        v
Frontend: Polls GET /api/billing/guest-entitlements/status?email=...&sg26=...&profile=...
        |  (rate limited; email validated against Stripe session metadata)
        |  Returns { entitled: true, entitlementToken, expiresAt }
        v
Guest:   Receives dossier download / report access via entitlement token

### Event flow

- Popup opened → `checkout:popup:open` event
- Popup closed → `checkout:popup:close` event (clears polling)
- Polling starts → `checkout:poll:start` event
- Entitlement received → `checkout:entitled` event (landing page updates)
- Error at any step → `checkout:error` event with error taxonomy code
```

### Error-handling boundary

| Error | Recovery |
|-------|----------|
| Firebase anonymous user creation failure | Return `checkoutError`, no session created |
| Stripe session creation failure | Return `checkoutError`, cleanup anonymous user |
| Popup blocked by browser | Return `checkoutError`, offer redirect fallback |
| Network failure during polling | Retry with exponential backoff, max 60s |
| Webhook non-delivery | Polling times out, return `checkoutError` |
| Duplicate webhook | Idempotency via `commercial_transactions`, no duplicate token |

### No code

This design document contains no implementation code. Pseudocode, API contracts, and schemas are shown above. Actual implementation occurs in the implementation phase (Stage 9 of EGM review).

## Alternatives Considered

Each alternative below was evaluated during brainstorming (recorded in `concepts_brief.md`) and rejected for the stated technical reason.

| Alternative | Rejected by author: rationale |
|-------------|-------------------------------|
| Connect landing page CTAs directly to `/api/billing/create-checkout-session` (auth-gated) | Rejected by author: guests receive HTTP 401 before reaching Stripe or PayFast. Contradicts the goal of selling to first-time visitors without requiring sign-up. The existing route was built for authenticated tenants, not guest buyers. |
| Keep landing page as-is; route purchase CTA to `/app/map` existing authenticated checkout | Rejected by author: adds friction — a visitor must sign up before seeing price or checkout. Defeats the landing-page conversion objective of converting property professionals on first visit. |
| Wire both Stripe and PayFast with the user's Stripe credentials | Rejected by author: PayFast has no merchant credentials configured. `resolvePaymentProvider` requires both `PAYFAST_MERCHANT_ID` and `PAYFAST_MERCHANT_KEY` to resolve PayFast; without them it falls through to Stripe or Mock. Wiring PayFast without credentials silently fails closed or routes to Mock, where no real money moves. |
| Add sea-monster narrative to PricingSection/CTASection commercial copy | Rejected by author: violates AGENTS.md §6/§14 truthful-copy rule and the 2026-10-09 honest-copy decision. Undermines credibility with conveyancers, valuers, and developers who expect sober legal/advisory intelligence. Introduces copy debt requiring permanent legal review and maintenance. |
| Implement guest checkout on the dirty map-redesign branch | Rejected by author: 17 modified files on `feat/map-redesign-completion-20261109` await merge to master. Mixing billing changes with map-redesign work creates merge-conflict and review risk. Checkout work must land on its own branch. |
| Use MockPaymentProvider for guest checkout in production | Rejected by author: `MOCK_PAYFAST=true` is explicit opt-in for dev/test only. Mock does not move real money; shipping it as the production PSP would mean accepting payments without fulfillment. |
| Bypass `PSP_NOT_CONFIGURED` fail-closed to enable checkout without credentials | Rejected by author: `resolvePaymentProvider()` returns `null` when no provider creds are set. Bypassing this would route all checkout attempts to Mock or fail silently, breaking the security contract that money-moving routes must fail closed without a configured PSP. |

## Detailed Implementation

### Implementation order

Execute in dependency order. Each step compiles and is verified before the next begins.

**Step 1 — Branch and env.** Create `feat/landing-guest-checkout` from `master`. Create `.env.example` at repo root documenting `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYMENT_HMAC_SECRET` as required production variables. Add `STRIPE_SECRET_KEY` (test mode) and `STRIPE_WEBHOOK_SECRET` (test mode) plus `PAYMENT_HMAC_SECRET` to the production environment. Register the Stripe webhook endpoint URL (`POST /api/billing/webhook`) in the Stripe dashboard before Step 9. Verify `resolvePaymentProvider()` resolves Stripe when PayFast credentials are absent (provider precedence: PayFast is tried first only if both `PAYFAST_MERCHANT_ID` and `PAYFAST_MERCHANT_KEY` are set; otherwise Stripe; if neither, Mock under `MOCK_PAYFAST=true`; otherwise null). Confirm Firebase Anonymous auth is enabled in the Firebase project and the admin SDK is initialized with service-account credentials in `server.ts`.

**Step 2 — Webhook hardening (server.ts).** Fix `POST /api/billing/webhook` before any checkout route exists that depends on it:
- Add raw-body capture for the webhook route: `express.raw({ type: 'application/json' })` scoped to `/api/billing/webhook`, placed before the global `express.json()` (line 921), so Stripe signature verification operates on the unparsed body.
- Enforce PSP signature verification using `STRIPE_WEBHOOK_SECRET` on the raw body: reject webhook if no provider is configured or signature verification fails (remove `?? true` fallback at line 3541).
- Derive `pspReference` from Stripe checkout session ID (`event.data.object.id`), never from event ID or `Date.now()`.
- Remove client-style rate limiting; Stripe retries webhooks server-side with backoff, idempotency via `commercial_transactions` handles duplicates.

**Step 3 — Remove hardcoded HMAC secret (server.ts).** Remove `'capewise_commercial_hmac_default_secret'` fallback from `getPaymentGatewayService` at `server.ts:3476` (not from `resolvePaymentSecretKey`). `getPaymentGatewayService` already uses `resolvePaymentSecretKey()`; `buildPaymentGatewayService()` already returns `null` when no secret key is configured (`src/services/commercial/PaymentGatewayService.ts:367-369`), so fail-closed behavior already exists. The remaining change is only the hardcoded fallback removal. `COMMERCIAL_SECRET_KEY` remains a valid fallback in `resolvePaymentSecretKey` (`src/services/commercial/PaymentGatewayService.ts:353`) and is exercised by the existing fail-closed test (`scripts/pbi039_040.payment_factory_failclosed.test.ts:183-192`); do not remove it.

**Step 4 — Refactor billing routes (new module `src/server/routes/billing/`).** Create the billing module directory. Mount guest billing routes (`POST /api/billing/guest-checkout`, `GET /api/billing/guest-entitlements/status`) into `server.ts` via the billing module. Authenticated billing routes (`POST /api/billing/create-checkout-session`, `POST /api/billing/webhook`, `GET /api/billing/entitlements/status`, `POST /api/billing/mock-complete`) remain inline in `server.ts` unchanged — their behavior, auth guards, and provider resolution are not modified. `server.ts` is refactored to use `buildPaymentGatewayService` where it constructs a `PaymentGatewayService`; `getPaymentGateway` at `server.ts:767` and its 4 call sites (7503, 7529, 7616, 7653) are left in place to avoid breaking the build. Call-site impact for `getPaymentGatewayService` (5 call sites at 3500, 3540, 3596, 3648, 6434) is documented: removing the hardcoded HMAC fallback at line 3476 changes behavior for all five; confirm each caller tolerates `null` before removal.

**Step 5 — Guest checkout routes (new file `src/server/routes/billing/billingGuestRoutes.ts`).**
- `POST /api/billing/guest-checkout` (public): server-create Firebase Anonymous user via `admin.auth().createUser()`; validate `profile` against existing server-side price logic (`PaymentGatewayService.calculatePriceZar()` at `src/services/commercial/PaymentGatewayService.ts:408`, which returns 199 for `TIER_1_FACTUAL`, 450 for `TIER_2_FEASIBILITY`); extract anonymous `uid` and buyer email; call `PaymentGatewayService.createCheckoutSession()` with Stripe provider and session metadata (`buyer_email`, `sg26`, `profile`, `anonymous_uid`, `erf_number`, `suburb`, `return_url`, `cancel_url`); return `{ sessionId, checkoutUrl, amountZar, currency, profile, isUpgrade, isMock }`. On failure, cleanup anonymous Firebase user.
- `GET /api/billing/guest-entitlements/status` (public): accept `email`, `sg26`, `profile` query params with rate limiting; validate email against Stripe session metadata; call `PaymentGatewayService.checkEntitlement()` by `buyerEmail`; return `{ entitled, token, expiresAt }`.
- Mount both routes in `server.ts` via the billing module (owned by Step 4; no duplicate mount).

**Step 6 — Shared polling hook (new file `src/hooks/usePaymentPolling.ts`).** Extract shared polling, popup management, and timer-cleanup logic used by both `useGuestCheckout.ts` and `useDossierEntitlement.ts`. Migrate `src/hooks/useDossierEntitlement.ts` to consume the shared hook.

**Step 7 — Client hook (new file `src/hooks/useGuestCheckout.ts`).** Call `POST /api/billing/guest-checkout` with `{ profile, erfNumber, suburb, buyerEmail, returnUrl, cancelUrl }`. Open Stripe Checkout in a popup window (`checkoutUrl`). Poll `GET /api/billing/guest-entitlements/status` via `usePaymentPolling`. Return `{ isEntitled, entitlementToken, expiresAt, isLoading, isCheckingOut, checkoutError }`. Define error taxonomy (Firebase auth failure, Stripe session failure, popup blocked, network failure, webhook non-delivery) with retry strategy and orphaned anonymous-user cleanup. Clean up polling timers and popup on unmount.

**Step 8 — Landing page CTA alignment (`src/components/landing/PricingSection.tsx`).** Repoint guest card CTA from `/app/map` to guest checkout flow. Read `VITE_CAPE_WISE_CHECKOUT_VERIFIED` feature flag (env var, read at build time) before rendering prices or checkout claims. Until flag is true, keep existing honest state (no prices, no "instant checkout" note).

**Step 9 — E2E verification.** Create `scripts/e2e/stripe-checkout-roundtrip.test.ts` (automated, executable test):
- Create checkout session via `POST /api/billing/guest-checkout` with Stripe test-mode credentials.
- Complete payment using Stripe test card.
- Stripe webhook fires at `POST /api/billing/webhook` (webhook endpoint registered in Step 1; Stripe CLI forwards events locally).
- Verify entitlement token issued → guest entitlement status returns `entitled: true`.
- Verify idempotency: duplicate webhook with same checkout session ID does not mint a second token.
- Verify fail-closed: with no PSP creds, checkout returns `PSP_NOT_CONFIGURED` (not Mock).
Acceptance criteria: test passes end-to-end; idempotency check passes; fail-closed check passes.

**Step 10 — Shipping decision.** Only after Step 9 passes, set `VITE_CAPE_WISE_CHECKOUT_VERIFIED=true` in production env, repoint CTA, and enable price claims on the landing page. Merge `feat/landing-guest-checkout` to `master`. Branch isolation (checkout work separate from map-redesign branch) is a workflow rule enforced at this step.

### Single implementation list (every file touched)

| File | Action | Rationale |
|------|--------|-----------|
| `src/server/routes/billing/` | Create | New module directory containing guest billing routes (`POST /api/billing/guest-checkout`, `GET /api/billing/guest-entitlements/status`) with shared middleware, error handling, and validation. Authenticated billing routes remain inline in `server.ts` unchanged. |
| `src/server/routes/billing/billingGuestRoutes.ts` | Create | Hosts guest checkout and guest entitlement status routes with server-side price validation (reuses `PaymentGatewayService.calculatePriceZar()`), Stripe session metadata (`buyer_email`, `sg26`, `profile`, `anonymous_uid`, `erf_number`, `suburb`, `return_url`, `cancel_url`), and anonymous-user cleanup. |
| `src/hooks/usePaymentPolling.ts` | Create | Shared polling, popup management, and timer-cleanup logic used by both `useGuestCheckout.ts` and `useDossierEntitlement.ts`. |
| `src/hooks/useGuestCheckout.ts` | Create | Client-side guest checkout flow: session creation, popup, polling, entitlement verification with error taxonomy and orphaned-user cleanup. Returns `isLoading`, `isCheckingOut`, `checkoutError`. |
| `src/hooks/useDossierEntitlement.ts` | Edit | Migrate to consume shared `usePaymentPolling` hook. |
| `server.ts` | Edit | Mount guest billing routes via billing module; add raw-body capture (`express.raw`) scoped to webhook route before `express.json()`; remove hardcoded HMAC secret fallback from `getPaymentGatewayService` (line 3476); enforce webhook signature verification with `STRIPE_WEBHOOK_SECRET`; fix `pspReference` to use Stripe checkout session ID; remove `?? true` unverified-webhook fallback. `getPaymentGateway` (line 767) and its 4 call sites left in place. |
| `src/services/commercial/PaymentGatewayService.ts` | Edit | No code change required; documented as referenced for `calculatePriceZar()` (line 408) and `resolvePaymentSecretKey()` (line 353) — `COMMERCIAL_SECRET_KEY` fallback retained per existing fail-closed test. |
| `.env.example` | Create | New file at repo root documenting `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYMENT_HMAC_SECRET` as required production variables. PayFast variables not included (PayFast unconfigured, fail-closed). |
| `scripts/e2e/stripe-checkout-roundtrip.test.ts` | Create | Automated E2E test for Stripe test-mode checkout + webhook round-trip, idempotency, and fail-closed verification (Step 9). |
| `src/components/landing/PricingSection.tsx` | Edit | Repoint guest card CTA to guest checkout flow; read `VITE_CAPE_WISE_CHECKOUT_VERIFIED` feature flag before rendering prices. |

### File reference summary

All paths are relative to the repo root (`/home/mr/Desktop/capewise`). The plan creates `.env.example` and `scripts/e2e/stripe-checkout-roundtrip.test.ts` (new files requiring no prior existence). It reuses the existing `commercial_transactions` collection and `PaymentGatewayService` (`src/services/commercial/PaymentGatewayService.ts`) without modifying their logic. No new database collections, migrations, or proto definitions are required.

### No code

This design document contains no implementation code. Pseudocode, API contracts, and data flow are described above. Actual implementation code is written in the implementation phase after Stage 9 (Implementation Readiness Test) passes.
