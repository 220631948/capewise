<!--
FILE: docs/plans/2026-10-28-pbi-032-commercial-routes-and-ui.md
PURPOSE: Remaining TDD implementation plan for PBI-032 Tasks 4-5 (Commercial API Routes + UI Integration)
         after PBI-032 Phase 2 (Tasks 1-3) already delivered on master.
LAST-VERIFIED: 2026-10-28 (rebased onto master fcdb8a2; Tasks 1-3 confirmed implemented)
AUTHORITY: High (TDD Implementation Plan — PLAN MODE only, zero product code changes yet)
CHANGE NOTES:
  - 2026-10-28: authored remaining-work plan after confirming Tasks 1-3 (FeasibilityDossierService,
    dossierPdfService, PaymentGatewayService, permitwise dossier/departure/opportunity routes,
    reports/verify) are implemented on master via commit e1583a8 merged as 8b57461.
    Remaining: Task 4 commercial API routes in server.ts, Task 5 CommercialSnapshotCheckoutModal,
    and routes contract test file scripts/pbi032_pbi039.routes.test.ts.
-->

# Implementation Plan — `PBI-032` Remaining Work (Tasks 4-5): Commercial API Routes & UI

> **Status:** PLAN MODE — Zero product code changes. Awaiting explicit authorization before implementation.
> **Backlog Item:** `PBI-032` (`FEATURE`, `P1`, Score `47/60`, `WAVE-4` accelerated candidate) & `PBI-039`
> **Parent Specifications:** [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md),
> [`FEAT-PLAN-001`](../features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md),
> [`FEAT-COMM-002`](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md),
> [`FEAT-REP-001`](../features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md),
> [`FEAT-REP-002`](../features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md)
> **Governing Decisions:** [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md),
> [`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md),
> [`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md)
> **Test Runner Mandate:** `npx tsx --test <test-file>` (`node:test` + `node:assert/strict`)

---

## 1. Current State After Master Rebase

Branch `feat/agents-md-audit-stage-b` rebased onto `master` (commit `fcdb8a2`). Master already contains
PBI-032 Phase 2 via commit `e1583a8` ("feat(permitwise): PBI-032 dual-profile dossier engine +
seal registration (+PBI-039 wedge surface) (#495)", merged as `8b57461`).

### ✅ Already Implemented (Tasks 1-3 — no work needed)

| Component | File | Status |
|---|---|---|
| Dual-profile dossier service | `src/services/permitwise/FeasibilityDossierService.ts` | Implemented (Profile A/B, Dual-Model rates, POPIA redaction, SAPOA notice, SHA-256 seal) |
| Vector PDF rendering | `src/services/dossierPdfService.ts` | Implemented |
| Pluggable payment gateway | `src/services/commercial/PaymentGatewayService.ts` | Implemented (MockPaymentProvider, PayFast adapter, HMAC tokens) |
| Permitwise dossier route | `server.ts` — `POST /api/permitwise/parcels/:sg26/dossier` | Implemented (authenticated, fail-closed seal registration) |
| Departure eval route | `server.ts` — `POST /api/permitwise/parcels/:sg26/departure-eval` | Implemented |
| Opportunity eval route | `server.ts` — `POST /api/permitwise/parcels/:sg26/opportunity-eval` | Implemented |
| Report verify route | `server.ts` — `GET /api/reports/verify/:sealId` | Implemented |
| 3D Massing View | `src/components/planning/permitwise/Planning3DMassingView.tsx` | Exists |
| Dossier Export Modal | `src/components/planning/permitwise/FeasibilityDossierExportModal.tsx` | Exists |

### ❌ Remaining to Implement

| # | Component | File | Gap |
|---|---|---|---|
| 4a | Commercial erf lookup route | `server.ts` | `GET /api/commercial/lookup/erf` — MISSING |
| 4b | Commercial checkout route | `server.ts` | `POST /api/commercial/checkout/snapshot` — MISSING |
| 4c | Payment webhook route | `server.ts` | `POST /api/commercial/webhook/payment` — MISSING |
| 4d | Admin concierge route | `server.ts` | `POST /api/commercial/admin/fulfill-concierge` — MISSING |
| 4e | Artifact download route | `server.ts` | `GET /api/commercial/artifacts/:sealId/download` — MISSING |
| 4f | Routes contract test | `scripts/pbi032_pbi039.routes.test.ts` — MISSING |
| 5a | Checkout UI modal | `src/components/commercial/CommercialSnapshotCheckoutModal.tsx` — MISSING (directory doesn't exist) |

---

## 2. Technical Context for Route Implementation

### Existing patterns in `server.ts` (to follow exactly)

| Pattern | Location | Usage |
|---|---|---|
| `planningLimiter` | Line 6302 | `rateLimit({ windowMs: 60000, max: 60, ... })` |
| `planningError(res, err)` | Line 6321 | Structured JSON error `{ success: false, error, code }` |
| `requireAuth({ structuredErrors: true })` | Line 558 | Firebase ID token verification + tenant resolution |
| `resolvePlanningTenant(req)` | Line 6331 | Returns `{ tenantId, userRole, userId }` |
| `getDb()` | Line 391 | Firestore admin instance |
| `ReportSealStore` | Line 230 import | `new ReportSealStore({ db })` |
| `createReportSealRecord` | Line 231 import | Seals canonical payload, returns `{ id, shortCode, ... }` |
| `planningParamId(req)` | Line 6327 | Extracts route param safely |
| `assertPlanningId(id)` | Line 6310 | Validates ID format `^[A-Za-z0-9][...]{0,127}$` |

### Mounting location

New commercial routes mount after the permitwise dossier route (line ~7129) in `server.ts`, before
the Valuation Anomaly section (line ~7131).

### Imports needed in `server.ts` (not currently present)

```typescript
import { PaymentGatewayService } from "./src/services/commercial/PaymentGatewayService.ts";
import { FeasibilityDossierService } from "./src/services/permitwise/FeasibilityDossierService.ts";
import type { ErfRecord } from "@/types/spatial";
```

### Existing service APIs to consume

- `PaymentGatewayService.createCheckoutSession({ profile, erfNumber, suburb, buyerEmail, returnUrl, cancelUrl })` → `{ sessionId, checkoutUrl, amountZar, currency, profile, isUpgrade }`
- `PaymentGatewayService.processWebhook(headers, rawBody)` → `{ success, alreadyProcessed, entitlementToken, sealId, orderId }`
- `PaymentGatewayService.fulfillConciergeOrder({ adminUserId, buyerEmail, erfNumber, suburb, profile, reason, sealId })` → `{ success, orderId, entitlementToken }`
- `PaymentGatewayService.issueEntitlementToken({ scope, sealId, buyerEmail })` → `{ token, expiresAt }`
- `FeasibilityDossierService.generateDossier(feature, options)` → `FeasibilityDossierPayload`
- `ReportSealStore.getSeal(sealId)` → seal record with PDF data
- `ReportSealStore.verifySeal(shortCode)` → verified attributes

---

## 3. Detailed Step-by-Step TDD Tasks

### Task 4a: Commercial Erf Lookup Route — `GET /api/commercial/lookup/erf`

**Purpose:** Pre-payment erf disambiguation. Resolves SG26 code from erf number; fails closed if multiple suburbs match.

**Files affected:**
- `server.ts` — mount route
- `scripts/pbi032_pbi039.routes.test.ts` — add test cases

**Actions:**
1. Import `PaymentGatewayService` and `FeasibilityDossierService` in `server.ts`
2. Mount `app.get('/api/commercial/lookup/erf', planningLimiter, async (req, res) => { ... })`
3. Accept query params: `erfNumber` (required), `suburb` (optional)
4. Query cadastre store (`CADASTRE_PARCELS_STORE`) for matching erfs
5. If multiple suburbs match for same erf → return 409 with list of suburbs, prompting user selection
6. If exactly one match → return `{ sg26Code, suburb, erfNumber, extentM2, zoning, municipality }`
7. If no match → return 404 `{ error: 'ERF_NOT_FOUND', code: 'ERF_NOT_FOUND' }`
8. Wrap in try/catch with `planningError(res, err)`

**Red-Green Verification:** `npx tsx scripts/pbi032_pbi039.routes.test.ts` — lookup tests pass

### Task 4b: Commercial Checkout Route — `POST /api/commercial/checkout/snapshot`

**Purpose:** Creates checkout session for Profile A (R199) or Profile B (R450).

**Files affected:**
- `server.ts` — mount route
- `scripts/pbi032_pbi039.routes.test.ts` — add test cases

**Actions:**
1. Mount `app.post('/api/commercial/checkout/snapshot', planningLimiter, async (req, res) => { ... })`
2. Accept body: `{ profile, erfNumber, suburb, buyerEmail, returnUrl, cancelUrl }`
3. Validate required fields; 400 on missing
4. Call `PaymentGatewayService.createCheckoutSession({ ... })`
5. Return `{ sessionId, checkoutUrl, amountZar, currency, profile, isUpgrade }`
6. Wrap in try/catch with `planningError(res, err)`

**Red-Green Verification:** `npx tsx scripts/pbi032_pbi039.routes.test.ts` — checkout tests pass

### Task 4c: Payment Webhook Route — `POST /api/commercial/webhook/payment`

**Purpose:** Verifies HMAC-signed webhook, seals dossier, issues 24-hour entitlement token. Idempotent.

**Files affected:**
- `server.ts` — mount route
- `scripts/pbi032_pbi039.routes.test.ts` — add test cases

**Actions:**
1. Mount `app.post('/api/commercial/webhook/payment', async (req, res) => { ... })` (no auth — webhook from PSP)
2. Accept body: `{ pspReference, sessionId, amountZar, status, buyerEmail, erfNumber, suburb, profile, sealId, metadata }`
3. Verify HMAC-SHA256 signature via `PaymentGatewayService.processWebhook(headers, rawBody)`
4. If `alreadyProcessed` → return 200 `{ success: true, alreadyProcessed: true }` (idempotent)
5. If `status !== 'COMPLETE'` → return 400 `{ error: 'PAYMENT_NOT_COMPLETE', code: 'PAYMENT_NOT_COMPLETE' }`
6. Seal dossier via `ReportSealStore` + `createReportSealRecord`
7. Issue 24-hour entitlement token via `PaymentGatewayService.issueEntitlementToken`
8. Return `{ success: true, entitlementToken, sealId, shortCode, downloadUrl, expiresAt }`
9. Wrap in try/catch with `planningError(res, err)`

**Red-Green Verification:** `npx tsx scripts/pbi032_pbi039.routes.test.ts` — webhook tests pass

### Task 4d: Admin Concierge Route — `POST /api/commercial/admin/fulfill-concierge`

**Purpose:** Founder bypass for out-of-band payments (EFT/SnapScan). Requires super_admin auth.

**Files affected:**
- `server.ts` — mount route
- `scripts/pbi032_pbi039.routes.test.ts` — add test cases

**Actions:**
1. Mount `app.post('/api/commercial/admin/fulfill-concierge', planningLimiter, requireAuth(), async (req, res) => { ... })`
2. Verify caller is `super_admin` (via `resolvePlanningTenant` → `userRole`)
3. Accept body: `{ buyerEmail, erfNumber, suburb, profile, reason, sealId }`
4. Call `PaymentGatewayService.fulfillConciergeOrder({ adminUserId, buyerEmail, erfNumber, suburb, profile, reason, sealId })`
5. Return `{ success: true, orderId, entitlementToken }`
6. Wrap in try/catch with `planningError(res, err)`

**Red-Green Verification:** `npx tsx scripts/pbi032_pbi039.routes.test.ts` — concierge tests pass

### Task 4e: Artifact Download Route — `GET /api/commercial/artifacts/:sealId/download`

**Purpose:** Validates 24-hour entitlement token, streams sealed PDF.

**Files affected:**
- `server.ts` — mount route
- `scripts/pbi032_pbi039.routes.test.ts` — add test cases

**Actions:**
1. Mount `app.get('/api/commercial/artifacts/:sealId/download', planningLimiter, async (req, res) => { ... })`
2. Accept query param `token` (entitlement token)
3. Verify token via `PaymentGatewayService.verifyEntitlementToken(token)` → `{ valid, sealId, expiresAt }`
4. If invalid/expired → return 401/403 `{ error: 'TOKEN_INVALID_OR_EXPIRED', code: 'TOKEN_INVALID_OR_EXPIRED' }`
5. Fetch seal record via `ReportSealStore.getSeal(sealId)`
6. If seal not found → return 404 `{ error: 'SEAL_NOT_FOUND', code: 'SEAL_NOT_FOUND' }`
7. Stream PDF with `Content-Type: application/pdf`, `Content-Disposition: attachment`
8. Wrap in try/catch with `planningError(res, err)`

**Red-Green Verification:** `npx tsx scripts/pbi032_pbi039.routes.test.ts` — download tests pass

### Task 4f: Routes Contract Test File — `scripts/pbi032_pbi039.routes.test.ts`

**Purpose:** Contract tests for all 5 commercial routes.

**Files affected:**
- `scripts/pbi032_pbi039.routes.test.ts` — CREATE

**Actions:**
1. Create test file using `node:test` + `node:assert/strict`
2. Test each route: success case, missing fields, invalid signature, expired token, unauthenticated access
3. Verify error contracts: `{ success: false, error, code }` shape
4. Verify idempotency on duplicate webhook
5. Run: `npx tsx scripts/pbi032_pbi039.routes.test.ts` — 100% pass

### Task 5a: Commercial Checkout UI Modal — `src/components/commercial/CommercialSnapshotCheckoutModal.tsx`

**Purpose:** Client-side checkout modal with profile selector and pre-payment disambiguation.

**Files affected:**
- `src/components/commercial/CommercialSnapshotCheckoutModal.tsx` — CREATE
- `src/components/planning/permitwise/FeasibilityDossierExportModal.tsx` — wire checkout trigger (if not already wired)

**Actions:**
1. Create `src/components/commercial/` directory
2. Create `CommercialSnapshotCheckoutModal.tsx` with:
   - Profile selector: "Factual Snapshot (R199)" vs "Full Feasibility (R450)"
   - Pre-payment erf disambiguation (suburb selector when multiple matches)
   - Checkout session creation via `POST /api/commercial/checkout/snapshot`
   - Instant download link after payment via `GET /api/commercial/artifacts/:sealId/download`
   - All 10 core UI states (Loading, Success, Empty, Error, Unauthorized, Forbidden, Offline, Slow network, Retry, Partial failure)
   - Accessible focus rings, keyboard navigation, semantic HTML
   - Design tokens from `src/index.css` only (`primary-*`, `surface-*`, `state-*`)
3. Wire `FeasibilityDossierExportModal.tsx` to open checkout modal on "Purchase Dossier"
4. Run `npx tsc --noEmit` and `npx eslint "src/components/commercial/" --quiet`

**Red-Green Verification:** `npx tsc --noEmit`, `npx eslint "src/components/commercial/" --quiet` — 0 errors

---

## 4. Acceptance Criteria (Definition of Done)

1. `GIVEN` a valid erf number `WHEN` `GET /api/commercial/lookup/erf?erfNumber=1029&suburb=Claremont` `THEN` returns `{ sg26Code, suburb, erfNumber, extentM2, zoning, municipality }` with HTTP 200.
2. `GIVEN` an erf matching multiple suburbs `WHEN` lookup is called without suburb `THEN` returns HTTP 409 with suburb list for disambiguation.
3. `GIVEN` valid checkout params `WHEN` `POST /api/commercial/checkout/snapshot` `THEN` returns `{ sessionId, checkoutUrl, amountZar, currency: 'ZAR', profile }` with HTTP 200.
4. `GIVEN` valid HMAC-signed webhook `WHEN` `POST /api/commercial/webhook/payment` `THEN` returns `{ success: true, entitlementToken, sealId, shortCode, downloadUrl, expiresAt }` with HTTP 200.
5. `GIVEN` duplicate webhook `WHEN` webhook reprocessed `THEN` returns `{ success: true, alreadyProcessed: true }` (idempotent).
6. `GIVEN` super_admin caller `WHEN` `POST /api/commercial/admin/fulfill-concierge` `THEN` returns `{ success: true, orderId, entitlementToken }` with HTTP 200.
7. `GIVEN` valid entitlement token `WHEN` `GET /api/commercial/artifacts/:sealId/download?token=...` `THEN` streams PDF with `Content-Type: application/pdf`.
8. `GIVEN` expired/invalid token `WHEN` download requested `THEN` returns HTTP 401/403 `{ error: 'TOKEN_INVALID_OR_EXPIRED' }`.
9. `CommercialSnapshotCheckoutModal.tsx` renders profile selector, handles all 10 UI states, passes a11y keyboard navigation.
10. All 5 mandatory quality gates pass: `tsc --noEmit`, `eslint`, `npm run test:quality`, `npm run security:gate`, `node scripts/qa/verify-doc-links.mjs`.

---

## 5. Verification Commands

```bash
# 1. Typecheck
npx tsc --noEmit

# 2. Linter (server + new component)
npx eslint "src/" --quiet
npx eslint "src/components/commercial/" --quiet

# 3. Routes contract test
npx tsx scripts/pbi032_pbi039.routes.test.ts

# 4. CapeWise Full Quality Suite
npm run test:quality

# 5. Documentation Link Integrity
node scripts/qa/verify-doc-links.mjs

# 6. Security Gate (staged worktree)
npm run security:gate
```

---

## 6. Files to Create / Modify

| Action | File |
|---|---|
| Modify | `server.ts` — mount 5 commercial routes + 2 imports |
| Create | `scripts/pbi032_pbi039.routes.test.ts` — routes contract tests |
| Create | `src/components/commercial/CommercialSnapshotCheckoutModal.tsx` — checkout UI |
| Modify (if needed) | `src/components/planning/permitwise/FeasibilityDossierExportModal.tsx` — wire checkout trigger |

---

## 7. Authorization Status

**PLAN MODE — Awaiting explicit user authorization.** No product code has been modified in this plan. Per
AGENTS.md §19.10 and Protocol §2 Step 7, queue listing as `NOW READY` is not implementation authorization.
Explicit authorization required before any `server.ts`, `scripts/`, or `src/components/commercial/` changes.
