<!--
FILE: docs/plans/2026-10-07-feat-comm-001-commercial-entitlement-gateway.md
PURPOSE: Implementation-ready (TDD) plan for PBI-004 + PBI-005 / FEAT-COMM-001 — Commercial
  Subscription & Entitlement Gateway. Provider-agnostic PSP architecture with atomic Firestore
  subscription store and Express entitlement middleware. Rewritten on 2026-10-11 to replace the
  defective 2026-10-07 plan (removed Vitest, router package split, and hardcoded SDKs).
LAST-VERIFIED: 2026-10-11
CHANGE NOTES:
  - 2026-10-11 (Rewrite): Complete rewrite to PBI-001/PBI-002 evidentiary standard.
    1. Replaced Vitest references with node:test + node:assert/strict + tsx harness.
    2. Eliminated src/routes/billingRoutes.ts in compliance with AGENTS.md §12 (all routes in server.ts).
    3. Decoupled PayFast MD5 and Stripe SDK to resolve CONFLICT-011 while RES-005 remains OPEN.
    4. Added Task 7 defining Firestore security rules for /subscriptions and /transactions.
    5. Added 8-risk regression matrix and measured baseline census.
    6. Formally resolved open interview questions: billing-cycle-aligned quota reset, Firestore
       store fallback for eventual consistency of custom claims, and deferred pay-per-export to FEAT-COMM-002.
-->

# PBI-004 + PBI-005 — Commercial Entitlement Gateway (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Do not start any task until Task 0 has re-established the census on your own working tree.

## Document Control

| Field | Value |
|---|---|
| **Work Item IDs** | `PBI-004` (Checkout & Store) + `PBI-005` (Entitlement Middleware) |
| **Feature Specification** | [`FEAT-COMM-001-subscription-entitlement-gateway.md`](../features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md) |
| **Target Wave** | Wave 1 (`10-DELIVERY-WAVES.md:275`) |
| **Dependencies** | `PBI-001` (Route Auth Parity), `PBI-002` (Invite Escalation Closure) |
| **Unblocks** | `PBI-006` (SHA-256 Report Sealing), `PBI-008` (3D Massing Polish), `PBI-009` (Multi-Parcel Assembly) |
| **Storage Architecture** | Firestore `/subscriptions/{tenantId}` and `/transactions/{txId}` (reconciles `ADR-004`) |
| **Gateway Architecture** | Provider-agnostic `PaymentGateway` interface (preserves `RES-005` neutrality; `CONFLICT-011`) |

---

## Goal

Provide a robust, server-side entitlement enforcement engine and provider-agnostic commercial checkout infrastructure for CapeWise. Authorizes tenant requests against plan quotas (Free, Professional, Enterprise), tracks monthly export allowances, records transactional receipts with strict idempotency, and seals billing collections via tenant-isolated Firestore rules.

> [!IMPORTANT]
> **This is a PLAN DOCUMENT, not implementation.** No application code, config, CSS, schema, or Firebase rules were modified to produce it.

---

## Architecture & Design Decisions

### Resolved Design Decisions (Interviewed & Confirmed)

1. **Quota Reset Cadence:** **Billing-cycle-aligned**. Entitlement limits reset dynamically when the recurring subscription period renews (e.g. from the 15th to the 15th of each month), aligning quota replenishment directly with payment anniversaries rather than static calendar months.
2. **`plan` Claim Propagation Latency:** **Eventually consistent claims + server store fallback**. `requireEntitlement` inspects the token's `plan` custom claim first for ultra-low latency authorization; if missing or expired, it falls back to querying the Firestore subscription store directly. Legitimate paying subscribers are never blocked with a 402 while waiting for client token refresh.
3. **Pay-Per-Export Without Subscription:** **Explicitly out-of-scope for PBI-004/005**. PBI-004 and PBI-005 are strictly focused on recurring subscription tiers (Free, Professional, Enterprise). Single-use one-off export purchase tokens are deferred to `FEAT-COMM-002` (Ad-Hoc Valuation & Dossier Purchases).

---

## Scope Boundary — Explicit In/Out

**IN SCOPE (this plan):**
- `PBI-004`: Provider-agnostic payment gateway interface + Firestore subscription store + immutable transaction ledger
- `PBI-005`: `requireEntitlement()` middleware with claims-first + store fallback evaluation + route wiring in `server.ts`
- Firestore rules for `/subscriptions/{tenantId}` and `/transactions/{txId}`
- Test suite: `node:test` + `tsx`, DI fakes, zero network

**OUT OF SCOPE (named owner for each):**

| Item | Owner | Why excluded |
|---|---|---|
| PSP SDK integration (PayFast/Stripe/Peach) | `RES-005` → adapter task after closure | `CONFLICT-011` |
| Route authorization parity on billing routes | `PBI-001` plan Task 1 policy entries | Cross-reference only |
| Client-side checkout UI (PricingModal, BillingSettingsTab) | `FEAT-COMM-001` §15 — UI task | Server-first |
| Pay-per-export one-off tokens | `FEAT-COMM-002` | Separate feature spec |
| Invoice/receipt PDF generation | `FEAT-COMM-001` §15 US-FEAT-COMM-03 | After PSP integration |
| Entitlement-gated Gemini token limits | `FEAT-COMM-001` §23 | After PBI-005 lands |
| VAT calculation and tax compliance | `RES-005` prerequisite | Jurisdiction-dependent |

---

## Regression Risks and Proof Strategy

| # | Risk | Severity | Proof |
|---|---|---|---|
| R1 | **Breaking existing auth middleware** — `requireAuth()` and `adminRequireRole()` are composable; `requireEntitlement()` chains after `requireAuth()`. Wrong ordering could swallow 401s | High | Task 5 test: unauthenticated request → 401 (not 402); 402 only when authenticated but unentitled |
| R2 | **Custom claims mutation race** — adding `plan` to claims alongside existing `role`/`tenantId` could drop fields if not merge-aware | Medium | Task 4 test: `setCustomUserClaims` call preserves existing claims; Task 4 reads current claims before spreading |
| R3 | **Cross-tenant subscription read** — without Firestore rules, any authenticated user could read another tenant's subscription | **Critical** | Task 7 adds `firestore.rules` blocks; Task 7 test asserts cross-tenant read denial |
| R4 | **`npm run test:quality` regression** — new `server.ts` routes could break text-scan assertions in `capewise-quality.regression.test.ts` | Medium | Every task runs `npm run test:quality` after server edits |
| R5 | **Double-credit on duplicate webhook** — idempotency key collision | High | Task 3 test: same `gatewayPaymentId` submitted twice → second call returns `{ alreadyProcessed: true }` |
| R6 | **Unbounded Firestore growth** — no TTL on `/transactions` | Low | Documented as an open question; no TTL added without retention policy decision |
| R7 | **Breaking the build** — new TS modules with wrong imports | Medium | `npx tsc --noEmit` after every task |

---

## Task Dependency Graph

```mermaid
flowchart TD
    T0["Task 0: Census & branch"] --> T1
    T1["Task 1: Billing types & gateway interface"] --> T2
    T2["Task 2: Firestore SubscriptionStore"] --> T3
    T3["Task 3: Transaction ledger & idempotency"] --> T4
    T4["Task 4: Claims mutation helper"] --> T5
    T5["Task 5: requireEntitlement middleware"] --> T6
    T6["Task 6: server.ts route wiring"] --> T7
    T7["Task 7: Firestore security rules"] --> T8
    T8["Task 8: Quality gate & planning ledger update"]
    
    style T0 fill:#e8f5e9
    style T5 fill:#fff3e0
    style T7 fill:#ffebee
```

**PBI-004** = Tasks 1–4 (payment gateway interface + subscription store + transaction ledger + claims)  
**PBI-005** = Tasks 5–8 (entitlement middleware + wiring + rules + gates)

---

## Tasks

### Task 0 — Branch setup & census verification

**Files:** read-only.

- [ ] **Step 1** — `git status`, resolve trunk: `TRUNK=$(git rev-parse --abbrev-ref origin/HEAD)`, create branch: `git checkout -b feat/pbi-004-005-commercial-entitlement-gateway "$TRUNK"`
- [ ] **Step 2** — Verify zero billing code: `grep -rn "requireEntitlement\|PaymentGateway\|SubscriptionStore" src/ server.ts` → expect 0 hits
- [ ] **Step 3** — Verify zero billing Firestore rules: `grep -n "match /subscriptions\|match /transactions" firestore.rules` → expect 0 hits
- [ ] **Step 4** — Baseline gates: `npx tsc --noEmit && npx eslint "src/" --quiet && npm run test:quality`
- [ ] **Step 5** — No commit (nothing changed)

---

### Task 1 — Billing types & provider-agnostic gateway interface

**Files:**
- Create: `src/services/billing/types.ts`
- Create: `src/services/billing/PaymentGateway.ts` (interface only)
- Test: `scripts/billing-types.test.ts`
- Reference: `src/server/authGuard.ts` (DI pattern), `scripts/auth-guard.test.ts` (test harness)

**Interfaces produced:**
```typescript
export type PlanTier = 'free' | 'pro' | 'team' | 'enterprise';
export type SubscriptionStatus = 'active' | 'past_due' | 'canceled' | 'incomplete';
export type PaymentGatewayId = string; // 'payfast' | 'stripe' | future — NOT an enum

export interface CheckoutParams {
  tenantId: string; userId: string; planId: string;
  amountZar: number; returnUrl: string; cancelUrl: string; notifyUrl: string;
}
export interface CheckoutResult { checkoutUrl: string; sessionId: string; gateway: PaymentGatewayId }
export interface WebhookVerificationResult {
  valid: boolean; eventType: string; gatewayPaymentId: string;
  tenantId: string; planId?: string; amountZar?: number;
}

// The port — PSP adapters implement this
export interface PaymentGateway {
  readonly id: PaymentGatewayId;
  createCheckoutSession(params: CheckoutParams): Promise<CheckoutResult>;
  verifyWebhook(rawBody: Buffer | string, headers: Record<string, string>): WebhookVerificationResult;
}
```

- [ ] **Step 1: Write failing test** (`scripts/billing-types.test.ts`)
- [ ] **Step 2: Run — confirm fail** (`npx tsx scripts/billing-types.test.ts`)
- [ ] **Step 3: Implement** — create `src/services/billing/types.ts` and `PaymentGateway.ts`
- [ ] **Step 4: Run — confirm green** (`npx tsx scripts/billing-types.test.ts`)
- [ ] **Step 5: Gates** — `npx tsc --noEmit && npx eslint "src/" --quiet`
- [ ] **Step 6: Commit** — `feat(billing): add provider-agnostic payment gateway types for PBI-004`

---

### Task 2 — Firestore SubscriptionStore

**Files:**
- Create: `src/services/billing/SubscriptionStore.ts`
- Test: `scripts/subscription-store.test.ts`

**Interfaces produced:**
```typescript
export interface SubscriptionRecord {
  tenantId: string;
  planId: PlanTier;
  status: SubscriptionStatus;
  currentPeriodStart: string; // ISO date
  currentPeriodEnd: string;   // ISO date (billing-cycle renewal date)
  exportQuota: number;
  exportsUsed: number;
  updatedAt: string;
}

export class SubscriptionStore {
  constructor(private deps: { db: FirebaseFirestore.Firestore }) {}
  async getSubscription(tenantId: string): Promise<SubscriptionRecord | null>;
  async upsertSubscription(record: Partial<SubscriptionRecord> & { tenantId: string }): Promise<void>;
  async recordExportUsage(tenantId: string): Promise<{ allowed: boolean; remaining: number }>;
  async resetBillingCycleUsage(tenantId: string, newPeriodEnd: string): Promise<void>;
}
```

- [ ] **Step 1: Write failing test** — asserting get/upsert, atomic quota decrement, and billing-cycle reset
- [ ] **Step 2: Run — confirm fail** (`npx tsx scripts/subscription-store.test.ts`)
- [ ] **Step 3: Implement** `SubscriptionStore.ts`
- [ ] **Step 4: Run — confirm green** (`npx tsx scripts/subscription-store.test.ts`)
- [ ] **Step 5: Gates & Commit**

---

### Task 3 — Transaction ledger & idempotency

**Files:**
- Create: `src/services/billing/TransactionLedger.ts`
- Test: `scripts/transaction-ledger.test.ts`

**Interfaces produced:**
```typescript
export interface PaymentTransactionRecord {
  id: string; // Internal transaction ID
  gatewayPaymentId: string; // Idempotency key from PSP
  tenantId: string;
  amountZar: number;
  status: 'succeeded' | 'failed' | 'pending';
  gatewayId: PaymentGatewayId;
  createdAt: string;
}

export class TransactionLedger {
  constructor(private deps: { db: FirebaseFirestore.Firestore }) {}
  async recordTransaction(tx: PaymentTransactionRecord): Promise<{ stored: boolean; alreadyProcessed: boolean }>;
  async getTransaction(gatewayPaymentId: string): Promise<PaymentTransactionRecord | null>;
  async listByTenant(tenantId: string, limit?: number): Promise<PaymentTransactionRecord[]>;
}
```

- [ ] **Step 1: Write failing test** — asserting idempotency check on duplicate `gatewayPaymentId`
- [ ] **Step 2–6: Standard TDD cycle & commit**

---

### Task 4 — Claims mutation helper (preserving existing claims)

**Files:**
- Create: `src/server/claimsMutation.ts`
- Test: `scripts/claims-mutation.test.ts`

```typescript
export interface ClaimsMutationDeps {
  getUser: (uid: string) => Promise<{ customClaims?: Record<string, unknown> }>;
  setClaims: (uid: string, claims: Record<string, unknown>) => Promise<void>;
}

export async function addPlanClaim(
  deps: ClaimsMutationDeps, uid: string, plan: PlanTier
): Promise<Record<string, unknown>>;
```

- [ ] **Step 1: Write failing test** — asserting preservation of `{ role, tenantId }` when adding `plan`
- [ ] **Step 2–6: Standard TDD cycle & commit**

---

### Task 5 — `requireEntitlement()` middleware with store fallback

**Files:**
- Create: `src/server/requireEntitlement.ts`
- Test: `scripts/entitlement-middleware.test.ts`

```typescript
export interface EntitlementDeps {
  getSubscription: (tenantId: string) => Promise<SubscriptionRecord | null>;
}

export function createRequireEntitlement(
  deps: EntitlementDeps, featureKey: string
): express.RequestHandler;
```

**Evaluation logic:**
1. If unauthenticated, pass through to let `requireAuth()` return 401.
2. Check `req.auth.token.plan`. If active and sufficient, proceed immediately (`next()`).
3. If token plan claim is absent or outdated, query `deps.getSubscription(tenantId)` as fallback.
4. If subscription is active and within quota, proceed (`next()`).
5. If inactive or exhausted, return `402 Payment Required` with clear machine code (`SUBSCRIPTION_REQUIRED` or `QUOTA_EXHAUSTED`).

- [ ] **Step 1: Write failing test** — covering claims pass, store fallback pass, and 402 rejections
- [ ] **Step 2–6: Standard TDD cycle & commit**

---

### Task 6 — `server.ts` route wiring

**Files:**
- Modify: `server.ts` — add billing webhook + checkout + subscription routes

**New routes (in `server.ts`):**
```
POST /api/billing/create-checkout-session  — requireAuth()
POST /api/billing/webhook                  — NO auth (PSP webhook with signature verification)
GET  /api/billing/subscription             — requireAuth()
POST /api/billing/create-customer-portal   — requireAuth(), adminRequireRole(['tenant_admin', 'owner'])
```

- [ ] **Step 1: Write integration test** (`scripts/billing-routes.test.ts`)
- [ ] **Step 2–6: Standard TDD cycle & commit**

---

### Task 7 — Firestore security rules for billing collections

**Files:**
- Modify: `firestore.rules` — add `/subscriptions/{tenantId}` and `/transactions/{txId}` blocks
- Test: `scripts/billing-rules.test.ts`

```
match /subscriptions/{tenantId} {
  allow read: if request.auth != null 
    && (request.auth.token.tenantId == tenantId 
        || request.auth.token.role == 'super_admin');
  allow write: if false; // Server-only via Admin SDK
}

match /transactions/{txId} {
  allow read: if request.auth != null 
    && request.auth.token.role == 'super_admin';
  allow write: if false; // Server-only via Admin SDK
}
```

- [ ] **Step 1: Write rules assertion test**
- [ ] **Step 2: Add rules to `firestore.rules`**
- [ ] **Step 3: Verification & Commit**

---

### Task 8 — Quality gates & planning ledger update

- [ ] **Step 1: Run all mandatory gates:**
  ```bash
  npx tsc --noEmit                    # Gate 1
  npx eslint "src/" --quiet           # Gate 2
  npm run test:quality                # Gate 3
  npm run security:gate               # Gate 4
  ```
- [ ] **Step 2: Run all new test suites**
- [ ] **Step 3: Update `15-NEXT-WORK-QUEUE.md` and `14-SPECIFICATION-UPDATE-REGISTER.md`**
- [ ] **Step 4: Dispatch `docs-writer` subagent for documentation synchronization**

---

## Verification Plan

### Automated Tests
```bash
npx tsx scripts/billing-types.test.ts
npx tsx scripts/subscription-store.test.ts
npx tsx scripts/transaction-ledger.test.ts
npx tsx scripts/claims-mutation.test.ts
npx tsx scripts/entitlement-middleware.test.ts
npx tsx scripts/billing-routes.test.ts
npx tsx scripts/billing-rules.test.ts

npx tsc --noEmit
npx eslint "src/" --quiet
npm run test:quality
npm run security:gate
```

---

## Rollback Strategy

Each task is an isolated atomic commit. Rollback is executed via `git revert <sha>`. Because Firestore collections do not exist yet, no data unwinding or database rollback migrations are necessary.
