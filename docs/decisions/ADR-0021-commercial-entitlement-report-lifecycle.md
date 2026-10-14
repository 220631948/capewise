<!--
FILE: docs/decisions/ADR-0021-commercial-entitlement-report-lifecycle.md
PURPOSE: Candidate ADR defining commercial transactions, quota entitlements, and report lifecycle.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Candidate Architecture Decision Record)
-->

# ADR-0021: Commercial Entitlement, Transaction & Report Delivery Lifecycle

- **Status:** Proposed (Gate 2 Pending)
- **Decision date:** 2026-10-14
- **Owners:** FinOps Lead, Backend Architect
- **Related issues/specs:** `ADR-004`, `COMMERCIAL_MODEL.md`, `PBI-034`, `FEAT-PERM-004`
- **Evidence:** `src/services/billing/PaymentGateway.ts`, `server.ts` (lines 6638-6700), Seed Briefs 03, 18

## Context

PermitWise monetizes deep permitting feasibility dossiers and automated land use reports. Pricing hypotheses (Seed Brief 18) propose single-dossier purchases (R450–R1,250 per erf) and monthly subscription tiers (Starter R850/mo, Pro R2,450/mo with bundled dossier credits).

A naive payment integration would either:
1. Charge the customer immediately upon clicking "Generate Report", before confirming that the geoprocessing and spatial layers successfully compiled, leading to chargeback disputes if the PDF rendering engine errors.
2. Generate the full report in the client browser and gate download behind an unlock modal, which allows technical users to bypass the paywall via network inspection.

Confirmed Decision #9 mandates: **"Commercial transaction ADR pending: distinguish payment authorization, capture, entitlements, assessment execution, report publication, refunds and failed delivery."**

## Decision drivers

1. **Zero Chargeback Risk:** A customer must never be billed for a failed report generation.
2. **Server-Enforced Paywall:** Unentitled users must be physically unable to receive compiled feasibility dossiers.
3. **Dual Monetization Paths:** Support both prepaid monthly seat subscriptions with monthly quotas (e.g. 10 dossiers/month) and one-off PayFast/Stripe transactions.
4. **Delivery Idempotency:** Network interruptions during report download must allow re-downloading the purchased dossier without re-charging.

## Considered options

| Option | Benefits | Costs and risks | Consequences |
|---|---|---|---|
| **A: Direct Synchronous Charge-Then-Render** | Simple single-step checkout flow. | If spatial engine times out or PDF fails, customer is billed for nothing; requires manual support refunds. | REJECTED: Poor customer trust, high chargeback overhead. |
| **B: Client-Side Paywall Lock** | Immediate report generation in memory; instant unlock upon payment webhook. | Severe vulnerability: full proprietary assessment data is in browser DOM/memory before payment; easily bypassed via DevTools. | REJECTED: Critical revenue leakage. |
| **C: Two-Phase Commercial Entitlement: Reserve -> Compile -> Settle/Capture (Recommended)** | Eliminates billing disputes; server-side payload gating; automatic rollback/release on compilation errors; idempotent report re-download. | Requires transactional ledger in Firestore/PostgreSQL and state machine. | **PROPOSED**: Enterprise-standard financial and entitlement lifecycle. |

## Decision

Adopt **Option C**: Implement a resilient two-phase transaction and entitlement state machine:

### 1. Entitlement Verification & Reservation
- Before initiating deep feasibility calculation, client requests an entitlement reservation: `POST /api/permitwise/reports/reserve` with `{ erfId, reportType }`.
- Backend checks tenant subscription balance (`tenant.monthly_dossier_quota_remaining > 0`) or active payment intent.
- If unentitled, returns `HTTP 402 Payment Required` with checkout URL.
- If entitled, atomically increments `quota_reserved_count` and returns an ephemeral `reservation_token` valid for 15 minutes.

### 2. Protected Execution & Report Compilation
- The background assessment job executes under the `reservation_token`.
- If geoprocessing, AI synthesis, or PDF generation fails, the reservation is automatically voided, releasing the customer's quota without penalty.

### 3. Settlement & Permanent Entitlement
- Upon successful compilation of the PDF and cryptographic sealing (`report_seals`), the reservation is captured:
  - If using subscription quota: `quota_remaining` is permanently decremented, and an audit ledger entry is created in `billing_ledger`.
  - If using credit card: payment is captured via PaymentGateway (PayFast / Stripe).
- An immutable `report_entitlement` record is created linking `tenant_id`, `erf_id`, `seal_id`, and `purchased_at`.

### 4. Idempotent Access & Historical Validity
- The customer can re-download the generated report indefinitely without additional charges.
- The report artifact is stored in private Cloud Storage with pre-signed URLs (15-minute expiration) generated only after verifying the tenant's `report_entitlement`.

## Invariants / security implications

- **No Secret Key Exposure:** Payment gateway private keys live strictly server-side (`server.ts`); never prefixed with `VITE_`.
- **Server-Side Quota Enforcement:** Client state never dictates quota limits; balances are computed from database transaction logs.

## Rollout and rollback

- **Rollout:** Deploy in Wave 3 alongside `PBI-034` and `COMMERCIAL_MODEL.md`.
- **Rollback:** In the event of gateway integration downtime, tenant admins can temporarily grant manual quota credits via super-admin dashboard.

## Verification

- Automated test simulates failed PDF generation: asserts that quota reservation is rolled back and tenant quota balance is uncharged.
- Automated test verifies that expired `reservation_token` cannot be used to trigger dossier download.

## Consequences and follow-up

- **Positive:** Zero accidental charges, frictionless user experience, robust defense against paywall scraping.
- **Follow-up:** Update `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md` and implement `PBI-034`.
