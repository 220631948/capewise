<!--
FILE: docs/plans/2026-10-19-pbi-032-feasibility-dossier-and-3d-massing.md
PURPOSE: Implementation-ready TDD plan for PBI-032 (PermitWise Feasibility PDF Dossier & 3D Massing Integration) unified with PBI-039 (Dual-Tier Commercial Wedge).
LAST-VERIFIED: 2026-10-28 (Phase 2 UI Dual-Profile selector, null-safe safe harbor rendering, and Vector PDF binary download implemented and verified)
AUTHORITY: High (TDD Implementation Plan)
CHANGE NOTES:
  - 2026-10-28 (Phase 2 UI Vector PDF Integration): Implemented Task 5 Dual-Profile selector (Profile A vs Profile B), null-safe rendering guards preventing TypeError on TIER_1_FACTUAL, Bearer token injection in handleRegisterSeal, guest sign-in CTA, and institutional vector PDF binary download via buildDossierPdfFromPayload. Added automated unit suite FeasibilityDossierExportModal.unit.test.ts (6/6 PASS). All 126 quality tests passing.
  - 2026-10-28: Preserved the missing research target as a historical path, not a working link.
  - 2026-10-24: Reconciled PBI-032 and PBI-039 following Socratic grill-me interview and October 2026 secondary research corpus intake (P0 evidence gaps P0-E1..E7). Unified both under a Dual-Profile Dossier Engine (Profile A: Tier 1 Factual Snapshot R199, Profile B: Tier 2 Mathematical Pre-Feasibility R450 / Subscriber). Added Dual-Model rates calculation (coctFY2025 sliding scale + interim uniform 0.654% base rate with SAPOA High Court judicial notice), POPIA separable identity layer (natural-person owner redaction), zero-mock hazard strategy (quarantining synthetic flood fixtures), and pluggable payment gateway with admin concierge override.
  - 2026-10-19 (PBI-032 Initial Draft): Authored formal TDD implementation plan for PBI-032 under FEAT-PERM-004 / FEAT-PLAN-001 (P1, Score 47/60).
-->

# Implementation Plan — `PBI-032`: Unified Feasibility Dossier & 3D Massing Engine (`FEAT-PERM-004` / `FEAT-PLAN-001` / `FEAT-COMM-002`)

> **Status:** Implementation Complete & Verified Locally (Local Quality Gates PASS · 126/126 Tests)  
> **Backlog Item:** `PBI-032` (`FEATURE`, `P1`, Score `47/60`, `WAVE-4` accelerated candidate) & `PBI-039` (Dual-Tier Commercial Wedge)  
> **Parent Specifications:** [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md), [`FEAT-PLAN-001`](../features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md), [`FEAT-COMM-002`](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md), [`FEAT-REP-001`](../features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md), [`FEAT-REP-002`](../features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md)
> **Governing Decisions:** [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md), [`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md), [`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md)  
> **Statutory Research Foundations:** [`RES-027`](../research/RES-027-planning-profession-act-scope.md) (Planning Profession Act safe-harbor boundary), [`RES-028`](../research/RES-028-cadastral-municipal-reuse-rights.md) (CoCT Policy 27781 open data reuse), `docs/research/2026-10-21-r200-p0-evidence-gap-register.md` (P0 Evidence Gaps P0-E1..E7; target unavailable in this checkout)
> **Test Runner Mandate:** `npx tsx --test <test-file>` (`node:test` + `node:assert/strict`)

---

## 1. Executive Summary & Problem Reconciliation

In property acquisition, development feasibility, and municipal due diligence across Cape Town and the Western Cape, buyers, agents, and architects frequently encounter fragmented, unverified, or slow public services:
- The City of Cape Town issues zoning extracts via DAMS online for ~R485 with a 5–10 business day turnaround.
- Town planners charge R900–R2,400/hr for formal consulting, creating an unmet demand for rapid, low-cost property facts.
- Commercial single-shot reports (such as Lightstone at R138–R170) lack spatial building envelope parameters and DMS 2015 zoning rights.
- Previous drafts risked severe statutory liability under Section 41 of the Planning Profession Act 36 of 2002 by bundling discretionary town planning opinions into unverified ad-hoc reports, or exposing inaccurate municipal rates following the High Court's invalidation of the City's sliding-scale tariff bands (*SAPOA v City of Cape Town*, 30 April 2026).

`PBI-032` resolves these tensions by providing a unified **Dual-Profile Dossier Engine**:
1. **Profile A (Tier 1 Factual Snapshot, R199):** Purely factual compilation of verified public records (CSG cadastre, DMS 2015 base zoning rights table, GV2023/2025 roll valuation). Discretionary town-planning advice, departure deltas, and unverified hazard overlays are strictly excluded to maintain complete statutory safe harbor under Section 41 of the Planning Profession Act 36 of 2002.
2. **Profile B (Tier 2 Mathematical Pre-Feasibility & 3D Massing, R450 / Subscriber):** Interactive 3D volumetric building envelope (`Planning3DMassingView.tsx`), mathematical Section 42 departure deltas (`DepartureDeltaService.ts`), explainable opportunity scoring (`OpportunityScoringService.ts`), in-process deterministic slope/solar analysis, and statutory blocker gate checks (`PBI-029` / `ADR-0025`).
3. **Dual-Model Rates Engine with Judicial Notice:** Computes and displays both the promulgated sliding tariff (`coctFY2025()`) and the post-judgment interim uniform rate (0.654% residential base rate), accompanied by a prominent judicial notice citing *SAPOA v City of Cape Town*.
4. **POPIA Separable Identity Layer:** Excludes registered owner names of natural persons from both the immutable SHA-256 payload and public verification view (redacted as "Private Individual (POPIA Protected)"), allowing customer data erasure under POPIA Section 14/24 without corrupting the report's cryptographic seal.
5. **Zero-Mock Fail-Closed Hazard Strategy:** Quarantines the hand-authored `coct_flood_zones` fixture in `DatasetAdapterService.ts`. Replaces synthetic flood polygons with an explicit "Official Record Unavailable" disclaimer. Calculates slope and solar deterministically in-process using local elevation data and `suncalc` (zero external API cost; zero Open-Meteo commercial licensing exposure).
6. **Pluggable Payment Gateway & Admin Concierge Override:** Implements `PaymentGatewayService` with a testable `MockPaymentProvider` (enabling 100% green automated TDD tests) and a South African PSP adapter interface (Yoco / PayFast), paired with an administrative override endpoint (`POST /api/commercial/admin/fulfill-concierge`) for immediate fulfillment of out-of-band founder payments (EFT / SnapScan).
7. **Two-Stage Cryptographic Sealing:** Wires canonical JSON sorted-key SHA-256 hashing via `ReportSealEngine.ts` and Firestore `/report_seals` repository via `ReportSealStore.ts`, issuing verifiable short codes (`CW-XXXXXXXX`) and tamper-evident download URLs.

---

## 2. Technical Architecture

```mermaid
flowchart TD
    subgraph ClientTier ["Client Presentation & Export Tier"]
        UI_PermitWise["ParcelPlanningTab.tsx / 3D Massing Drawer"]
        UI_Modal["FeasibilityDossierExportModal.tsx"]
        UI_Checkout["CommercialSnapshotCheckoutModal.tsx"]
    end

    subgraph APITier ["Express API Layer (server.ts)"]
        R_Lookup["GET /api/commercial/lookup/erf (Disambiguation)"]
        R_Checkout["POST /api/commercial/checkout/snapshot"]
        R_Webhook["POST /api/commercial/webhook/payment"]
        R_Concierge["POST /api/commercial/admin/fulfill-concierge"]
        R_Download["GET /api/commercial/artifacts/:sealId/download"]
        R_PermitWiseDossier["POST /api/permitwise/parcels/:sg26/dossier"]
        R_Verify["GET /api/reports/verify/:sealIdOrShortCode"]
    end

    subgraph ServiceTier ["Core Domain Services"]
        S_Dossier["FeasibilityDossierService.ts (Dual Profile)"]
        S_PDF["dossierPdfService.ts (pdf-lib Vector Renderer)"]
        S_Seal["ReportSealEngine.ts (Canonical JSON SHA-256)"]
        S_Store["ReportSealStore.ts (Firestore /report_seals)"]
        S_Pay["PaymentGatewayService.ts (Mock / Yoco / PayFast)"]
    end

    subgraph DomainAggregation ["PermitWise & Spatial Engines"]
        E_Cadastre["CSG Cadastre SG26 Extent"]
        E_Zoning["dms2015RulesMatrix.ts (Schedule 3 Rights)"]
        E_Bulk["ZoningEnvelopeMassingService.ts (FAR/Height/Coverage)"]
        E_Rates["SpatialComputationService.ts (coctFY2025 + 0.654% Interim)"]
        E_Departures["DepartureDeltaService.ts (Section 42 Deltas)"]
        E_Scoring["OpportunityScoringService.ts (MCDA Opportunity Score)"]
        E_Blockers["StatutoryHardBlockerGate (Heritage/Slope/Cap)"]
    end

    UI_Checkout -->|1. Resolve SG26| R_Lookup
    UI_Checkout -->|2. Create Session| R_Checkout
    R_Checkout --> S_Pay
    R_Webhook -->|3. Confirm Payment| S_Pay
    R_Concierge -->|Founder Manual Bypass| S_Dossier

    UI_PermitWise --> UI_Modal
    UI_Modal --> R_PermitWiseDossier

    R_PermitWiseDossier --> S_Dossier
    R_Checkout --> S_Dossier
    R_Concierge --> S_Dossier

    S_Dossier --> E_Cadastre
    S_Dossier --> E_Zoning
    S_Dossier --> E_Rates
    S_Dossier -.->|Profile B Only| E_Bulk
    S_Dossier -.->|Profile B Only| E_Departures
    S_Dossier -.->|Profile B Only| E_Scoring
    S_Dossier -.->|Profile B Only| E_Blockers

    S_Dossier --> S_Seal
    S_Seal --> S_Store
    S_Dossier --> S_PDF
    S_PDF --> R_Download
    R_Verify --> S_Store
```

---

## 3. Detailed Step-by-Step TDD Tasks

### Task 1: Core Domain Service Refactor & Deterministic Sealing
- **Files Affected:**
  - `src/services/permitwise/FeasibilityDossierService.ts`
  - `scripts/pbi032.feasibility_dossier.test.ts`
- **Actions:**
  - Refactor `FeasibilityDossierPayload` to support `dossierProfile: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY'`.
  - Wire `ReportSealEngine.canonicalizeObject` and `computeCanonicalPayloadDigest` into `FeasibilityDossierService` (replacing the ad-hoc pseudo-crypto fallback).
  - Implement Dual-Model rates calculation (`coctFY2025()` + `0.654%` uniform base rate) and attach the mandatory High Court judicial notice citing *SAPOA v City of Cape Town* (30 April 2026).
  - Enforce POPIA separable identity layer: redact registered owner names of natural persons ("Private Individual (POPIA Protected)").
  - Branch profile logic:
    - Profile A: omit departures, opportunity scoring, and unverified hazards. Include only verified cadastre, base zoning, and valuation.
    - Profile B: include 3D building envelope parameters, Section 42 departure deltas, and MCDA scoring. For flood lines, output `{ status: 'DATA_NOT_RELEASED', disclaimer: '...' }` instead of mock fixture data.
- **Red-Green Verification:** `npx tsx scripts/pbi032.feasibility_dossier.test.ts` passes 100% of assertions.

---

### Task 2: Vector PDF Rendering Engine & Multi-Profile Layout
- **Files Affected:**
  - `src/services/dossierPdfService.ts`
  - `scripts/pbi032.pdf_generation.test.ts`
- **Actions:**
  - Adapt `buildDossierPdfDocument` to consume `FeasibilityDossierPayload`.
  - Format Profile A as a compact 1–2 page factual brief; Profile B as a 4–5 page comprehensive brief.
  - Embed the verification QR code and `CW-XXXXXXXX` short code on every page footer.
  - Remove heuristic flood tier; render explicit fail-closed notice.
  - Add ODbL 1.0 attribution for building footprints and CoCT Policy 27781 open data reuse citations.
- **Red-Green Verification:** `npx tsx scripts/pbi032.pdf_generation.test.ts` passes 100% of assertions.

---

### Task 3: Pluggable Payment Gateway & Entitlement Service
- **Files Affected:**
  - `src/services/commercial/PaymentGatewayService.ts`
  - `scripts/pbi039.payment_gateway.test.ts`
- **Actions:**
  - Implement `PaymentGatewayService` with a testable `MockPaymentProvider` (simulating success/failure in TDD without external APIs).
  - Implement production adapter interface for South African gateways (Yoco / PayFast).
  - Implement HMAC-signed 24-hour token generator and validator (`scope: artifact:snapshot:<sealId>`).
  - Implement administrative concierge fulfillment method (`fulfillConciergeOrder`) for founder bypass of out-of-band payments (EFT / SnapScan).
- **Red-Green Verification:** `npx tsx scripts/pbi039.payment_gateway.test.ts` passes 100% of assertions.

---

### Task 4: Express API Routes & Auth Parity
- **Files Affected:**
  - `server.ts`
  - `scripts/pbi032_pbi039.routes.test.ts`
- **Actions:**
  - Mount pre-payment erf lookup: `GET /api/commercial/lookup/erf` (resolves SG26 code; fails closed if multiple suburbs match).
  - Mount commercial checkout: `POST /api/commercial/checkout/snapshot` (creates session for Profile A or Profile B).
  - Mount payment webhook: `POST /api/commercial/webhook/payment` (verifies signature, seals dossier, issues 24hr token).
  - Mount admin concierge hook: `POST /api/commercial/admin/fulfill-concierge` (requires superadmin auth or founder secret).
  - Mount artifact download: `GET /api/commercial/artifacts/:sealId/download` (validates 24hr token, streams PDF).
  - Mount authenticated PermitWise dossier: `POST /api/permitwise/parcels/:sg26/dossier` (enforces `requireAuth()`).
  - Mount public verification: `GET /api/reports/verify/:sealIdOrShortCode` (queries `ReportSealStore`, returns verified attributes without PII).
- **Red-Green Verification:** `npx tsx scripts/pbi032_pbi039.routes.test.ts` passes 100% of assertions.

---

### Task 5: UI Integration & Verification Gates
- **Files Affected:**
  - `src/components/planning/permitwise/Planning3DMassingView.tsx`
  - `src/components/planning/permitwise/FeasibilityDossierExportModal.tsx`
  - `src/components/planning/permitwise/__tests__/FeasibilityDossierExportModal.unit.test.ts`
- **Actions:**
  - Verify `Planning3DMassingView.tsx` uses canonical `statutoryBulk.gfaM2` and `statutoryBulk.maxCoverageFootprintM2`.
  - Added Dual-Profile segmented control in `FeasibilityDossierExportModal.tsx` allowing instant switching between Profile A (Tier 1 Factual Snapshot, R199) and Profile B (Tier 2 Mathematical Pre-Feasibility, R450 / Subscriber).
  - Enforced null-safe rendering guards preventing fatal `TypeError` on Profile A by checking for presence of `statutoryEnvelope` and `departures`, displaying the Section 41 Planning Profession Act 36 of 2002 statutory safe-harbor badge.
  - Injected Firebase Bearer token (`auth.currentUser?.getIdToken()`) into `handleRegisterSeal` headers (`Authorization: Bearer ${token}`) with guest inline CTA.
  - Implemented real institutional vector PDF binary generation and browser download via `dossierPdfService.buildDossierPdfFromPayload(dossier)`, auto-registering the seal on `/api/permitwise/parcels/:sg26/dossier` first.
  - Authored automated unit test suite `FeasibilityDossierExportModal.unit.test.ts` (6/6 PASS).
- **Red-Green Verification:** `npx tsc --noEmit` (0 errors), `npx eslint src/components/planning/permitwise/` (clean), `npm run test:quality` (126/126 PASS), `security-gate.sh` (PASS), `verify-doc-links.mjs` (0 gating errors). Status: **COMPLETED & VERIFIED LOCALLY**.

---

## 4. Acceptance Criteria (Definition of Done)

1. `GIVEN` a valid erf (e.g. Erf 1029 Claremont, SR1 zoning)
   `WHEN` `FeasibilityDossierService.generateDossier(erf, { profile: 'TIER_1_FACTUAL' })` is executed
   `THEN` it returns a factual payload containing verified SG26 code, DMS 2015 base rights, dual-model rates with SAPOA notice, redacted owner text, and a deterministic 64-char SHA-256 seal from `ReportSealEngine`, with zero departure simulations or speculative scoring.
2. `GIVEN` an erf evaluated under `profile: 'TIER_2_FEASIBILITY'`
   `WHEN` the dossier is compiled
   `THEN` it includes 3D building envelope parameters, Section 42 departure deltas, explainable opportunity scoring, and explicitly marks flood lines as `DATA_NOT_RELEASED` (quarantining synthetic fixtures).
3. `GIVEN` the public verification endpoint `GET /api/reports/verify/:sealIdOrShortCode`
   `WHEN` queried with a valid seal ID or `CW-` short code
   `THEN` it returns the verified spatial and zoning metadata, confirming cryptographic integrity without exposing purchaser email or registered owner PII.
4. `GIVEN` an unauthenticated user on checkout
   `WHEN` an ambiguous erf number matching multiple suburbs is queried
   `THEN` the lookup API fails closed, prompting the user to select their specific suburb before creating a checkout session.
5. `GIVEN` `POST /api/permitwise/parcels/:sg26/dossier`
   `WHEN` called without a verified Bearer token
   `THEN` it fails closed with HTTP 401 `UNAUTHENTICATED`.
6. `GIVEN` `POST /api/commercial/admin/fulfill-concierge`
   `WHEN` called with valid founder administrative credentials
   `THEN` it generates and persists the sealed dossier record, issuing a 24-hour entitlement token without requiring third-party payment gateway callbacks.

---

## 5. Verification Commands

```bash
# 1. Typecheck
npx tsc --noEmit

# 2. Linter
npx eslint "src/services/permitwise/" "src/services/commercial/" "src/components/planning/permitwise/" --quiet

# 3. Unit and Contract Tests (Node.js Test Runner)
npx tsx scripts/pbi032.feasibility_dossier.test.ts
npx tsx scripts/pbi032.pdf_generation.test.ts
npx tsx scripts/pbi039.payment_gateway.test.ts
npx tsx scripts/pbi032_pbi039.routes.test.ts

# 4. CapeWise Full Quality Suite
npm run test:quality

# 5. Documentation Link Integrity
node scripts/qa/verify-doc-links.mjs

# 6. Security Gate
npm run security:gate
```
