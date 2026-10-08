<!--
FILE: docs/features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md
PURPOSE: Level A Implementation-Ready Feature Specification for Commercial Subscriptions, Payments & Server-Side Entitlements.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Feature Specification)
-->

# FEAT-COMM-001 — Commercial Subscription, Payment & Entitlement Gateway

## Document Control
- **Status:** `PLANNED` (Architecture defined; zero billing code currently in repository)
- **Priority:** `P1` (Foundational Commercial Enabler — Wave 1 Gate)
- **Spec Level:** LEVEL A (Implementation-Ready)
- **Owner:** Principal Fullstack Architect / FinOps Engineer
- **Product Domain:** Commercial & Monetization (`COMM`)
- **Source Documents:** `SRC-007`, `SRC-010`, `SRC-013`, `SRC-025`, `SRC-026`, `SRC-027`
- **Last Reviewed:** 2026-10-07

---

## 1. Executive Summary
The Commercial Subscription, Payment & Entitlement Gateway is CapeWise's monetization engine. It integrates a dual payment provider architecture—PayFast for South African local ZAR transactions (credit card, instant EFT, recurring debit) and Stripe Checkout for international corporate cards—backed by automated webhook lifecycle processing and server-side entitlement middleware (`requireEntitlement`). It governs plan subscriptions (Free, Professional @ R850/mo, Team @ R2,450/mo, Enterprise), single-export purchase tokens, export quota metering, and paywall protection across the application.

---

## 2. Customer Problem
CapeWise currently hosts high-value GIS analysis, parcel cadastre data, and valuation tools completely free of charge. Without a monetization system, the business generates zero recurring revenue, incurs unbounded infrastructure hosting costs, and cannot establish commercial software relationships with property firms, conveyancers, and developers. Prospective business users who want commercial SLAs and invoice billing have no mechanism to pay.

---

## 3. Target Users
- **Independent Property Valuers & Estate Agents:** Subscribing to Professional Tier (R850/month) for unlimited property dossiers and comparable sales.
- **Property Development Teams:** Subscribing to Team Tier (R2,450/month) for multi-parcel site assembly and 3D massing extrusion.
- **Casual Homeowners & Occasional Buyers:** Purchasing single pay-per-export tokens (R350) without a monthly subscription.
- **Platform Administrators:** Managing tenant subscription states, custom quotas, and payment failure retries.

---

## 4. Jobs To Be Done
- **JTBD 1:** When I decide to adopt CapeWise for my daily real estate practice, I want to seamlessly subscribe using my South African business credit card or instant EFT, so that I immediately gain access to unwatermarked reports and advanced analytical drawers.
- **JTBD 2:** When my monthly export quota is reached, I want clear notice and an instant option to top up credits or upgrade tiers, so that my client deliverables are never delayed.
- **JTBD 3:** When I need an official tax invoice for accounting, I want automated, compliant South African VAT receipts delivered to my finance team.

---

## 5. Business Value
- **Unlocks Cash Flow & ARR:** Converts existing map traffic into predictable, recurring software revenue.
- **Automated Operations:** Zero human touch required for subscription activation, tier upgrading, credit card renewal, or cancellation.
- **Enforces Software Value:** Eliminates unauthorized scraping and automated bulk report harvesting.

---

## 6. Commercial Model
- **Pricing Packaging Architecture (HYPOTHESIS):**
  - **Free Tier:** R0/mo. Public map view, public rates scorecard, watermarked report previews.
  - **Pay-Per-Export:** R350 per unwatermarked Due Diligence Dossier via one-click checkout.
  - **Professional Tier:** R850 / month (or R8,500 / year). 25 unwatermarked exports/mo, Comparable Sales Finder, Rezoning Wizard.
  - **Developer / Team Tier:** R2,450 / month (or R24,500 / year). Unlimited exports, 3 team seats, 3D Massing Extrusion, Site Assembly Studio, Deals CRM.
  - **Enterprise Tier:** Custom pricing (from R6,500/mo). Dedicated API quota, Outbound MCP server access, bespoke data ingestion, custom SLA.

---

## 7. Current CapeWise State
- **Codebase Reality (`CAP-021`, `CAP-022`):**
  - There is currently **zero payment processing code** in `server.ts` or `src/`.
  - There are no subscription models, payment webhook handlers, or entitlement guards.
  - Custom claims currently only store administrative roles (`super_admin`, `tenant_admin`, `standard_user`) without subscription tier metadata.

---

## 8. Gap Analysis
1. Need payment gateway integration (PayFast API + Stripe SDK) in Express (`ENAB-004`).
2. Need Firestore schema for `/subscriptions` and `/transactions` (`DB-ENT-026`).
3. Need server-side middleware `requireEntitlement(featureKey)` to enforce paywalls (`ENAB-005`).
4. Need client-side Pricing Modal and subscription management settings screen.

---

## 9. In Scope
- PayFast Instant EFT and Credit Card integration for South African customers.
- Stripe Checkout integration for international users.
- Webhook endpoints with signature verification and replay protection.
- Monthly export quota tracking and atomic decrement in Firestore.
- Server-side `requireEntitlement` middleware protecting export and analysis endpoints.
- Client-side Pricing Modal (`src/components/billing/PricingModal.tsx`) and subscription status dashboard.

---

## 10. Out of Scope
- Manual paper cheque processing or cash collections.
- Complex multi-currency FX conversion (all local transactions denominated in South African Rand ZAR).
- In-house credit card vaulting (all cardholder data vaulted directly by PCI-DSS Level 1 compliant gateways).

---

## 11. User Stories
- **`US-FEAT-COMM-01`**: As a user, I want to click "Upgrade to Professional" on a locked feature, so that I can view available plans and pay securely via PayFast.
- **`US-FEAT-COMM-02`**: As a subscriber, I want my account status to reflect my new tier instantly upon payment completion without needing to re-login.
- **`US-FEAT-COMM-03`**: As a tenant admin, I want to download monthly South African VAT tax invoices from my account settings.

---

## 12. Functional Requirements
- **`FR-FEAT-COMM-001`**: The system shall expose `POST /api/billing/create-checkout-session` generating signed checkout URLs for PayFast and Stripe.
- **`FR-FEAT-COMM-002`**: The system shall expose `POST /api/billing/webhook/payfast` and `POST /api/billing/webhook/stripe` validating cryptographic signatures.
- **`FR-FEAT-COMM-003`**: Upon receipt of a valid `subscription_created` or `payment_successful` webhook, the server shall update Firestore `/subscriptions` and set Firebase Auth custom claim `plan: tier`.
- **`FR-FEAT-COMM-004`**: The server shall provide `requireEntitlement(featureKey)` middleware rejecting unentitled API requests with `402 Payment Required`.
- **`FR-FEAT-COMM-005`**: The system shall maintain an atomic monthly export counter for each tenant, resetting automatically on billing cycle rollover.

---

## 13. Non-Functional Requirements
- **Security:** Zero plaintext credit card numbers may ever touch CapeWise application servers. Webhooks must validate secret signatures.
- **Performance:** Checkout redirect generation must respond in < 1,000ms. Entitlement middleware overhead must be < 15ms.
- **Availability:** Webhook endpoints must maintain 99.99% uptime with idempotent event logging to prevent double-crediting.

---

## 14. User Flow

```mermaid
sequenceDiagram
    autonumber
    actor User as Real Estate Professional
    participant UI as Pricing Modal
    participant API as Express Server (/api/billing)
    participant Gateway as PayFast / Stripe Gateway
    participant DB as Firestore (/subscriptions)

    User->>UI: Selects "Professional Plan (R850/mo)"
    UI->>API: POST /api/billing/create-checkout-session { planId: "pro_monthly" }
    API->>Gateway: Create Session (ZAR 850, return_url, notify_url)
    Gateway-->>API: Returns checkoutUrl
    API-->>UI: { url: "https://payfast.co.za/eng/process?uuid=..." }
    UI->>Gateway: Redirects user to hosted checkout
    User->>Gateway: Enters payment credentials & completes 3D Secure
    Gateway-->>User: Redirects back to CapeWise (/app/billing/success)
    Gateway->>API: POST /api/billing/webhook (signature, payment_status: COMPLETE)
    API->>API: Verify cryptographic webhook signature
    API->>DB: Upsert /subscriptions/{subId} (status: "active", plan: "pro")
    API->>API: Update Firebase Auth custom claim { plan: "pro" }
    UI->>API: GET /api/user/me (refreshes claims)
    UI-->>User: Displays "Welcome to Professional Tier! Features Unlocked."
```

---

## 15. UX / Screen Requirements
- **Pricing Modal (`PricingModal.tsx`):**
  - Modern 3-column pricing card layout adhering to CapeWise design tokens.
  - Plan comparison table: Free vs Professional (R850/mo) vs Team (R2,450/mo).
  - Monthly vs Annual billing toggle (15% discount for annual).
  - Clear list of included features with checkmark icons.
- **Billing Settings Tab (`BillingSettingsTab.tsx`):**
  - Current active plan badge.
  - Monthly export quota progress bar (`X of 25 used`).
  - Invoice history table with "Download PDF Receipt" action.
  - "Cancel Subscription" and "Update Payment Method" self-service buttons.

---

## 16. Data Requirements
- **New Collections in Firestore:**
  - `/subscriptions/{subscriptionId}`: Tracks active plan, billing period, quotas.
  - `/transactions/{transactionId}`: Immutable ledger of all payment transactions and webhook receipts.
  - `/tenants/{tenantId}`: Augmented with `plan: string` and `subscriptionId: string`.

---

## 17. Domain Model

```typescript
export type PlanTier = 'free' | 'pro' | 'team' | 'enterprise';
export type SubscriptionStatus = 'active' | 'past_due' | 'canceled' | 'incomplete';

export interface SubscriptionRecord {
  id: string;
  tenantId: string;
  userId: string;
  plan: PlanTier;
  status: SubscriptionStatus;
  currentPeriodStart: string; // ISO 8601
  currentPeriodEnd: string;   // ISO 8601
  cancelAtPeriodEnd: boolean;
  gateway: 'payfast' | 'stripe';
  gatewayCustomerId: string;
  gatewaySubscriptionId: string;
  monthlyExportQuota: number;
  exportsUsedThisMonth: number;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentTransactionRecord {
  id: string;
  tenantId: string;
  userId: string;
  amountZar: number;
  vatZar: number;
  gateway: 'payfast' | 'stripe';
  gatewayPaymentId: string;
  status: 'success' | 'failed' | 'refunded';
  itemType: 'subscription' | 'pay_per_export';
  itemId: string;
  receiptUrl?: string;
  timestamp: string;
}
```

---

## 18. API Requirements
- `POST /api/billing/create-checkout-session`
  - Body: `{ planId: "pro_monthly" | "team_monthly" | "export_token_single", returnUrl: string }`
  - Response: `{ checkoutUrl: string, sessionId: string }`
- `POST /api/billing/create-customer-portal-session`
  - Response: `{ portalUrl: string }` (Stripe billing portal for card update/cancel)
- `POST /api/billing/webhook/payfast`
  - Verifies PayFast passphrase signature hash.
- `POST /api/billing/webhook/stripe`
  - Verifies `stripe-signature` header via `stripe.webhooks.constructEvent()`.
- `GET /api/billing/subscription`
  - Returns current tenant subscription details, usage counters, and remaining quota.

---

## 19. Authorization Matrix
- **`Guest` / `standard_user`:** Allowed to call `create-checkout-session` for pay-per-export or new subscriptions.
- **`tenant_admin`:** Allowed to upgrade/downgrade subscription and manage team billing.
- **`super_admin`:** Allowed to manually adjust tenant quotas, grant promotional credits, and view platform MRR metrics.

---

## 20. Entitlement & Commercial Access
- Server-side middleware `requireEntitlement(feature: string)`:
  ```typescript
  export const requireEntitlement = (feature: string) => async (req, res, next) => {
    const user = req.user;
    const subscription = await getTenantSubscription(user.tenantId);
    if (!subscription || subscription.status !== 'active') {
      return res.status(402).json({ error: 'Subscription required', feature });
    }
    if (feature === 'export_dossier' && subscription.exportsUsedThisMonth >= subscription.monthlyExportQuota) {
      return res.status(402).json({ error: 'Monthly quota exhausted', quota: subscription.monthlyExportQuota });
    }
    next();
  };
  ```

---

## 21. Integration Requirements
- **PayFast Custom Integration:** Uses PayFast ITN (Instant Transaction Notification) protocol with MD5/SHA256 signature hashing.
- **Stripe Integration:** Uses official `stripe` Node.js SDK (API version 2024-06-20+).
- **Firebase Auth:** Uses `firebase-admin` to execute `setCustomUserClaims(uid, { ...claims, plan: newPlan })`.

---

## 22. GIS Requirements
- *Not directly applicable to billing transactions; unlocks GIS layers based on entitlement tier.*

---

## 23. AI Requirements
- Metered Gemini token usage limits tied to subscription tier:
  - Free: 5 queries / day.
  - Pro: 100 queries / day.
  - Team: Unlimited queries / day.

---

## 24. Loading, Empty, Error & Offline States
- **Loading State:** Checkout button displays spinner: "Connecting to secure payment gateway...".
- **Empty State:** Billing invoices table displays "No past invoices found."
- **Payment Error State:** Displays friendly modal: "Your card was declined. Please verify your billing details or try an Instant EFT payment."
- **Offline Mode:** Upgrade buttons disabled with tooltip: "Payment processing requires active internet connection."

---

## 25. Accessibility Requirements
- Pricing cards support keyboard navigation with visible focus indicators.
- Tier comparison table includes `th scope="col"` and `th scope="row"` headers for screen reader traversal.

---

## 26. Security & Privacy
- **PCI Compliance:** CapeWise servers never receive, log, or store credit card numbers or CVV codes.
- **Webhook Hardening:** Webhooks reject unauthenticated requests without valid cryptographic HMAC signatures.
- **Idempotency:** Webhook processor stores processed transaction IDs; duplicate events return `200 OK` without re-crediting.

---

## 27. Observability & Logging
- Metrics: `billing.checkout_created`, `billing.payment_success`, `billing.payment_failed`, `billing.subscription_cancelled`.
- PII Masking: Customer billing address and card brand masked in server logs.

---

## 28. Analytics & Funnel Metrics
- Checkout conversion rate: `(successful_payments / checkout_sessions_created) * 100`.
- Monthly Recurring Revenue (MRR) tracking in platform admin dashboard.

---

## 29. Acceptance Criteria
- `GIVEN` an authenticated user on the Free tier
- `WHEN` they initiate checkout for the Professional plan and complete payment
- `THEN` the webhook updates Firestore `/subscriptions` to `status: 'active'`
- `AND` custom claims reflect `plan: 'pro'` within 5 seconds
- `AND` the user can immediately generate an unwatermarked Due Diligence Dossier without receiving a 402 error.

---

## 30. Dependencies
- Upstream: `PBI-001` (Route Auth Parity), `PBI-002` (Privilege Escalation Closure).
- Downstream: Unlocks `FEAT-REP-001`, `FEAT-PLAN-001`, `FEAT-SPAT-001`.

---

## 31. Research Questions
- `RES-005` (PayFast vs Stripe Merchant Evaluation in South Africa).

---

## 32. Risks
- `RISK-005` (Payment gateway webhook latency or dropped notifications).

---

## 33. Rollout Considerations
- Deploy sandbox gateway test suite; verify sandbox transactions end-to-end before promoting live API keys to environment secrets.

---

## 34. Success Metrics
- 99.9% automated billing webhook success rate.
- < 1% transaction drop-off due to technical gateway errors.
- First 50 paying subscribers onboarded within 30 days of launch.

---

## 35. Definition of Ready (DoR)
- [x] All 37 sections specified.
- [x] PayFast and Stripe API contracts reviewed.
- [x] Firestore `/subscriptions` schema defined.
- [ ] Sandbox merchant credentials configured in non-production environment.

---

## 36. Definition of Done (DoD)
- [ ] End-to-end sandbox subscription purchase verified.
- [ ] Webhook signature verification tests passing.
- [ ] `requireEntitlement` middleware unit and integration tests green.
- [ ] Monthly quota decrement and reset verified with automated test.

---

## 37. Traceability Matrix
- **PRD:** `PRD-FR-035`, `PRD-FR-036`
- **TRD:** `TRD-INT-008`, `TRD-SEC-010`
- **FLOW:** `FLOW-003`, `FLOW-010`
- **UX:** `UX-045`
- **DB:** `DB-ENT-026`
- **CAP:** `CAP-021`, `CAP-022`
- **BACKLOG:** `PBI-004`, `PBI-005`
- **RESEARCH:** `RES-005`

---
*End of Feature Specification FEAT-COMM-001*
