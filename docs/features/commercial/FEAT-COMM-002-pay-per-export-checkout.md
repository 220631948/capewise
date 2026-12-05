<!--
FILE: docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md
PURPOSE: Level B Feature Brief for Pay-Per-Export Transactional Checkout, including the Wave 0.5 First R200 Customer Validation Wedge.
LAST-VERIFIED: 2026-11-13 (payment-route claims updated: legacy webhook fail-closed, mock-complete gated; checkout 503 still pending T2)
AUTHORITY: High (Product Feature Brief)
CHANGE NOTES:
  - 2026-11-13: T4 (legacy `/api/billing/webhook` fail-closed) and T5 (`/api/billing/mock-complete` gated behind `MOCK_PAYFAST==='true' && NODE_ENV!=='production'`) implemented in `server.ts`. Updated LAST-VERIFIED. The claim "unconfigured checkout/webhook/mock-complete routes DO return 503... webhooks fail closed" from 2026-10-30 note was aspirational — checkout 503 still pending T2 (single factory), legacy webhook fail-closed now done, mock-complete gate now done. Read current payment state from `docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md`.
  - 2026-10-30 (B-T1/B-T2 follow-up, commit 01820c3 on verification-honesty): the payment-behavior corrections logged in the note below are themselves now partly superseded — unconfigured checkout/webhook/mock-complete routes DO return 503 {code:PSP_NOT_CONFIGURED}, webhooks fail closed, and non-COMPLETE webhook payloads can no longer mint entitlement tokens. Read current payment state from docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md, not from in-line prose (AGENTS.md section 15: prefer pointers to restatement).
  - 2026-10-30 (PAYMENT-PROVIDER-CONFLICT): corrected §4 item 4 and §6 — checkout does not return `503 PSP_NOT_CONFIGURED` (no 503 exists in code; both checkout paths run on the mock provider), and the concierge bypass therefore avoids unverified mock fulfilment rather than an error response. The claim carried a `2026-10-28` LAST-VERIFIED stamp that did not re-check it; it was superseded by `19bba44` on 2026-10-28. Evidence + remediation plan: `docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md`. Pricing, packaging, safe-harbor, deferral and gate wording unchanged.
  - 2026-10-28 (Dual-Profile & Economics Alignment): Synchronized with delivered PBI-032 Phase 2 vector PDF export and dual-profile selector in FeasibilityDossierExportModal.tsx. Codified Section 41 Planning Profession Act safe harbor for Profile A (R199 Factual Snapshot) and Profile B (R450 Full Feasibility). Added formal unit economics breakdown (93.4% cash margin, 68.3% labor-adjusted margin).
  - 2026-10-16 (Batch 1 Reconciliation): Documented founder-assisted payment link bypass (Yoco / SnapScan / Instant EFT) bypassing backend 503; codified 6-point founder QA verification checklist; reaffirmed dual-buyer consultative discovery (QDR-060) and RES-027/028 statutory boundaries.
  - 2026-10-16 (QDR-060): Confirmed both buyer groups remain research candidates after the separate-session QDR-059; maintained continuation, source-rights and operating gates.
  - 2026-10-16 (QDR-055): Resolved buyer conflict; corrected active legal/reuse wording and aligned the three-paid/twelve-conversation gate; retained unresolved scope and operational limits.
  - 2026-10-16 (R200 pre-sell probe): §7 records unresolved professional-scope and source-specific reuse checks (RES-027/028), plus the PBI-040 automation gates (RISK-013..RISK-018). These checks do not establish that factual compilation is reserved work or impose a blanket resale ban. Wording remains a named-source compilation, not planning advice or a compliance determination. No capability or payment route authorized.
  - 2026-10-15 (PORTFOLIO-2026-10): Replaced active R199/automation assertions with approved R200 concierge requirements; retained inherited draft as superseded history.
  - 2026-10-15: Added Wave 0.5 First R200 Customer Validation Wedge (§6), R195–R250 entry artifact, low-friction ZAR checkout path, CFB-056 upsell ladder, and cross-references to FEAT-REP-001 and FEAT-VAL-001.
-->

# FEAT-COMM-002 — R200 agent planning/source brief and deferred transactional checkout

## Document Control

- **Status:** `PLANNED` (approved product intent); pilot operation, payment activation and application implementation **not authorized** by the portfolio edit approval.
- **Priority:** P1 commercial experiment, subordinate to P0 trust/security. Canonical backlog `PBI-039`; `PBI-R200` retained as historical alias only.
- **Owner:** Founder/operator for pilot QA and economics; existing platform/commercial owners for later automation.
- **Level:** B; concierge operating requirements and deferred engineering brief.
- **Decisions:** QDR-026–060 and exact documentation scope QDR-050 in decision records. QDR-060 governs this package: estate agents and registered planners/small consultancies both remain research candidates; select a first buyer only after discovery. QDR-059 is preserved as separate-session history. The three paid-and-delivered orders plus twelve logged conversations gate remains.
- **Authority note 2026-10-16 (QDR-060):** the current-task answer keeps estate agents and registered planners/small consultancies as research candidates; selection follows discovery. QDR-059 records a separate-session estate-agent selection and is preserved as history, superseded for this package by the later direct answer here. QDR-052/053 retain the three paid-and-delivered order plus twelve logged conversation gate. This choice establishes no demand, legal/source clearance, publication, outreach, charge or operation authorization.

## 1. Buyer, problem and falsifiable value

**Estate agents preparing a listing or mandate and registered planners/small planning consultancies gathering sources are research candidates (QDR-060).** Neither is selected as the first buyer. Compare recent workflows and existing alternatives before choosing; willingness to pay, contact count and reachable audience remain unverified (ASM-002/RES-011).

For agents, market research lists existing options below R200 (`SRC-050`); planners may use other practitioner workflows. These are alternatives to test, not proof of demand or that either segment is served/underserved. The candidate value proposition is a defensible parcel match, source-linked extent, useful dated fact and visible evidence gaps. Evaluate the same task with both groups using the consultative discovery guide before selecting a buyer.

## 2. Offer and boundaries

**R200 total payable** for the agreed standard brief. No automatic subscription or required upsell. Any tax/fee treatment must fit the stated total and be confirmed before charging. The pilot does not promise current rates calculations, statutory zoning clearance, a certified valuation, approved development rights, deeds/unit data or environmental clearance. A dated municipal roll valuation may be included only if matched and explicitly described as historical roll evidence.

The minimum eligible property has all three: a defensible address–parcel match; source-linked map/extent with explanatory text; and at least one useful dated municipal fact relevant to the buyer’s question. Missing optional fields remain UNKNOWN/UNAVAILABLE/AMBIGUOUS/REQUIRES REVIEW. Missing minimum evidence causes a decline or hold, not a paid empty template.

## 3. Enquiry-to-delivery journey

1. Private enquiry supplies property reference, intended question and delivery contact. No account is required for enquiry or concierge delivery.
2. Founder checks identity, source access/reuse and suitability, retrieval date **and** publication/effective date. Unknown source age is visible; stale evidence unsuitable for the question causes a hold.
3. Agree scope, exclusions and deadline before payment. Proposed standard: two business days beginning only after eligibility, agreed scope and confirmed payment. Deadline is agreed per order and capacity may limit/close intake.
4. **Founder-Assisted Payment Bypass:** Use a founder-assisted payment route (Yoco hosted link, SnapScan QR, or direct Instant EFT) with manual verification for the initial 10-order validation cohort. This explicitly bypasses the backend checkout route, which runs against the **mock** provider — `/api/billing/create-checkout-session` falls back to `MockPaymentProvider` when PayFast is unconfigured and answers 200 with `isMock:true` (`server.ts:3798`, `:3852`); it does **not** return `503 PSP_NOT_CONFIGURED`, and no such 503 is implemented anywhere in code (corrected 2026-10-30 — the claim was superseded by `19bba44`; evidence in [`docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md`](../../plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md)). Bypassing it therefore avoids unverified mock fulfilment rather than a 503 error, and still modifies no backend code. Record amount (R200 total), payment confirmation reference, buyer details, and refund ledger privately. No production merchant activation or automated billing code is required or authorized for this concierge validation.
5. **Founder 6-Point Verification Checklist:** Assemble the approved evidence bundle; optional AI drafts only from it. Founder executes a mandatory 6-point verification checklist before release:
   - **(a) Cadastral Match:** 26-character SG code (SG26) and erf number uniquely matched to street address. Parent erf never masquerades as a sectional title unit.
   - **(b) Extent Verification:** Registered erf extent ($m^2$) verified against CoCT cadastre records.
   - **(c) Factual Zoning Attribution:** Base zoning scheme from DMS 2015 tables explicitly cited with effective date; no statutory departure or compliance opinions given (`RES-027`).
   - **(d) Historical Roll Valuation:** Municipal valuation cited strictly as historical roll record from GV2025; no current rates estimate or statutory liability guarantee.
   - **(e) Open Spatial Overlays:** Vector-based overlays (elevation, open cadastre boundaries, HPOZ presence indicators) generated from authorized open data; strictly no reproduction of City interactive zoning viewer website maps (`RES-028`).
   - **(f) Transparency & Disclaimer:** Explicit `UNAVAILABLE` badges for missing data; mandatory advisory disclaimer ("Factual compilation only; advisory insight; not a Section 42 certificate under City Planning by-laws") prominently displayed.
6. Release only after actual founder approval. A log event, generated PDF or redirect cannot release automatically. Deliver privately: readable PDF plus structured accessible text/email summary, source links, map explanation, report ID/revision and source appendix. Retain the delivered copy privately.
7. If a paid order cannot meet the promised minimum/scope, refund it. Explain delays/holds and offer the agreed resolution. Collect real feedback and actual costs without inventing a delivered order.

## 4. Requirements and adverse acceptance

| ID | Requirement / passing evidence |
|---|---|
| R200-AC-01 | Two plausible parcel candidates leave identity AMBIGUOUS; no payment or release until resolved. Parent erf never masquerades as a sectional unit. |
| R200-AC-02 | Source unavailable, unknown age or outside coverage produces an explicit hold/gap; no invented default zoning, extent, rates or hazard-clear result. |
| R200-AC-03 | Founder rejects a wrong calculation/source/claim and the artifact remains held; corrected output gets a distinct revision. |
| R200-AC-04 | A claimed municipal fact links to the correct source, source date and matched parcel. Retrieval time alone does not establish currency. |
| R200-AC-05 | No account is required; unrelated owner names/ID/contact data is omitted; private delivery does not expose another buyer’s artifact. Public samples are redacted. |
| R200-AC-06 | PDF and text summary agree on facts, units, dates and gaps. Map meaning survives without color/visual interpretation alone. |
| R200-AC-07 | Duplicate/uncertain payment confirmation cannot cause duplicate charge/release. A paid minimum-evidence failure receives a recorded refund. |
| R200-AC-08 | AI outage or unsupported draft claim does not prevent manual completion; all delivered statements are founder checked. |
| R200-AC-09 | First milestone requires a legitimate independent customer, confirmed R200 payment, promised delivery, feedback and actual cost/time record. No current customer/sale is claimed here. |

## 5. Economics and expansion gate

Track cash separately from time: payment/provider fees, data/tool/hosting costs, refunds and net cash contribution; founder minutes by enquiry, research, QA, delivery, support and rework. Record acquisition effort and capacity. Labour ceiling is chosen after real orders, not invented now; profitability remains unproven. Repeat use, stable QA and contribution evidence are required before automation/subscription expansion. Next product emphasis is saved properties, reusable dated evidence, history and private client handoff using existing CW-PAR-005 / PBI-021/022/024 owners. PermitWise follows source/legal/scoring gates.

## 6. Current engineering evidence and deferred automation

The `server.ts` checkout paths run against a mock provider: the PBI-039 snapshot routes use a mock-only factory (`server.ts:605-617`) and the legacy billing factory falls back to mock when PayFast is unconfigured (`server.ts:3798`), returning 200 with `isMock:true` (`server.ts:3852`). No `503 PSP_NOT_CONFIGURED` is implemented in code (corrected 2026-10-30; superseded by `19bba44` — evidence and remediation plan in [`docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md`](../../plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md)). Webhook acknowledgement is not verified settlement/fulfillment, and because the mock validator returns `true` unconditionally (`src/services/commercial/PaymentGatewayService.ts:156-158`) an unauthenticated webhook can issue an entitlement token — a commercial-integrity defect, not merely a missing integration. For the Wave 0.5 concierge validation (initial 10 customer cohort), payment processing is handled out-of-band via founder-assisted payment links (Yoco / SnapScan / Instant EFT) with manual ledger confirmation, intentionally avoiding backend code modifications. Automated payment gateways (`ENAB-004`), server-side entitlement guards (`ENAB-005`), and token-gated guest downloads are deferred until demand is validated (`QDR-052/053`). Existing provider ports, stores and entitlement middleware may be reused after a scoped plan, security tests and separate approval. No current `SnapshotDossierService`, `OpenMcpClient`, `PermitRightsMatrixService` or `ReportSealStore.sealReport()` integration is assumed. `requireEntitlement` is not a proven signed 24-hour guest-download token.

REP-001 owns report orchestration; REP-002 owns integrity. Public QR/seal claims are deferred; a canonical JSON hash/lookup does not verify PDF bytes or evidence truth. MCP is optional future research, never a pilot prerequisite: [RES-026](../../research/RES-026-open-free-geo-mcp-evaluation.md). Open-Meteo’s free hosted API is not commercially free; neither open software nor dataset availability settles service/reuse rights.

## 7. Traceability and release gates

QDR-060 resolves CONFLICT-023 for the current documentation package: keep both groups as research candidates and choose after discovery; QDR-059 remains separate-session history. QDR-052/053 require three genuine paid-and-delivered orders plus twelve logged conversations before new wedge features, expanded specifications or automation. One paid order remains the initial transaction milestone only. No demand is established; outreach, publication, charging and operation remain unauthorized.

[Operating plan](../../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md), [REP-001](../reports-evidence/FEAT-REP-001-due-diligence-dossier.md), [quality gates](../../planning/12-QUALITY-GATES.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). DoR includes source/reuse evidence, reviewer checklist, private delivery/refund process, capacity and separately approved payment route. Until those exist the pilot remains preparation-only; no code execution follows from a queue reference.

`RES-027` records an unresolved scope question under the Planning Profession Act: restrictions concern reserved work, but this review has not established that a narrowly factual compilation falls within a currently operative reserved category. Do not treat the March 2026 Maleta judgment as general permission; check the exact deliverable, relevant by-laws and any later rule changes with suitably qualified counsel before offering a planning conclusion. Selling to a registered planner does not itself establish professional direction or responsibility. `RES-028` now distinguishes the City Open Data Policy, which supports business reuse of released open datasets, from exact item terms and the zoning viewer map, whose reproduction requires written permission. CSG cadastral records, NGI products and City-maintained GIS are separate assets; no complete bundle is cleared. Use named sources and dates, avoid official/certified or professional conclusions, and omit unsupported fields. These are research and release criteria, not a blanket resale prohibition or legal clearance. Automated payment/report/security risks remain separate gates. No outreach, charge or operation is authorized.

## Historical inherited draft — superseded 2026-10-15

The following is preserved verbatim as lineage, **not active requirements or evidence of prior approval**. Its R199/range pricing, automatic checkout, current rates, free commercial MCP, legal/statutory guarantees and upsell assertions are superseded by §§1–7 above and the actual QDR interview decisions.

<details>
<summary>Superseded inherited feature draft</summary>



# FEAT-COMM-002 — Pay-Per-Export Transactional Checkout

## Document Control
- **Status:** `PLANNED` (Target Wave 0.5 & Wave 1)
- **Priority:** `P1` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** FinOps Engineer / Conversion Rate Optimization Lead
- **Product Domain:** Commercial & Monetization (`COMM`)
- **Source Documents:** `SRC-013`, `SRC-025`, `SRC-026`, `RES-022`
- **Cross-References:** [`FEAT-REP-001`](../reports-evidence/FEAT-REP-001-due-diligence-dossier.md), [`FEAT-VAL-001`](../valuation/FEAT-VAL-001-statutory-rates-objection-pack.md)

---

## 1. Value Proposition & Customer Problem
Casual homebuyers, conveyancing clerks handling infrequent Cape Town matters, and independent real estate brokers need an unwatermarked, evidence-sealed property due diligence dossier but refuse to commit to an ongoing monthly subscription (R850/mo). A frictionless, one-click transactional checkout captures this long-tail demand.

---

## 2. Target Users & Commercial Mechanism
- **Target Users:** Independent Estate Agents, Boutique Property Investors, Conveyancers, Private Homebuyers.
- **Commercial Packaging:**
  - **Introductory Validation Wedge (Wave 0.5):** **R199** (`HYPOTHESIS: R195–R250`) for a single-erf **Verified Property & Zoning Snapshot Dossier**.
  - **Full Commercial Dossier (Wave 1):** **R350** per comprehensive unwatermarked PDF dossier.
  - **Valuation Objection Pack (Wave 1 Seasonal):** **R450** for commercial / residential rates objection packs.

---

## 3. Scope & Key Capabilities
- One-click checkout modal directly embedded in the parcel detail drawer (`RightDetailDrawer.tsx`).
- Instant payment via South African ZAR payment processor (PayFast / Yoco hosted link, instant EFT, card).
- Post-payment issuance of an authenticated, cryptographically signed 24-hour download token.
- Immediate automated download triggering upon redirect back to CapeWise.
- Public cryptographic verification via `/verify/:sealId` (`CAP-023`).

---

## 4. Architectural & Data Dependencies
- **Technical Enablers:** `ENAB-004` (Payment Gateway Engine), `ENAB-005` (Entitlements), `FEAT-REP-001` (Dossier Engine), `FEAT-REP-002` (Cryptographic Sealing).
- **Research Spikes:** `RES-003` (Conveyancer Willingness-to-Pay Price Elasticity), `RES-022` (Open & Free Geospatial MCP Server Evaluation).

---

## 5. Critical Unknowns & Research Gates
- Merchant fee overhead on single R199/R350 transactions (PayFast charges ~3.5% + R2.00; Yoco charges ~2.7%–2.95% + VAT).
- Customer conversion rate from watermarked free preview to R199 paid download.

### 5.1 Unit Economics & Fulfillment Margin Breakdown (R199 Entry Deliverable)

The commercial viability of Wave 0.5 rests on high-margin factual compilation using zero-cost open public data and existing client-side compute, minimizing direct transaction overheads:

| Cost Element | Basis / Provider | Amount (ZAR) | % of Gross |
| :--- | :--- | :--- | :--- |
| **Gross Selling Price** | Profile A (Factual Title & Rights Snapshot) | **R 199.00** | 100.0% |
| **Payment Gateway Fee** | Yoco / Instant EFT (~2.95% + R2.00 + VAT) | -R 12.27 | 6.2% |
| **Direct Cloud & Data Compute** | Open Data Cadastre + Turf.js (Zero API cost) | -R 0.85 | 0.4% |
| **Cash Contribution Margin** | Net direct cash generated per order | **R 185.88** | **93.4%** |
| **Founder Concierge Labor** | 12 minutes per order QA review @ R250/hr | -R 50.00 | 25.1% |
| **Labor-Adjusted Contribution Margin** | Fully burdened contribution margin | **R 135.88** | **68.3%** |

- **Break-Even Analysis:** 0 external data API fees required; first-cash customer yields R185.88 in direct operating liquidity.
- **Upsell Pathway:** Unlocks Profile B (Comprehensive Development Feasibility) at **R450.00**, delivering a 95.8% cash contribution margin (R431.10 net cash) with founder QA review.

---

## 6. Wave 0.5: First R200 Customer Validation Wedge

### A. Strategic Mission & The "R200 Data Budget Rule"
The non-negotiable rule of CapeWise Wave 0.5 is: **acquire our first real paying customer at approximately R200 before approving any paid data connectors, cloud architecture migrations, or unnecessary infrastructure spend.** Every metric and feature in this entry tier is delivered using existing working code, verified free municipal open data (CoCT ArcGIS REST), and zero-cost open MCP tools (`RES-022`).

### B. The R200 Entry Deliverable: Verified Property & Zoning Snapshot Dossier
- **Format:** 2-to-3 page publication-grade PDF generated client-side via `pdf-lib` (`src/services/dossierPdfService.ts`).
- **Core Intelligence Sections:**
  1. **Cadastral & Legal Identity:** Official 26-character Surveyor-General Erf code (SG26), registered erf extent ($m^2$), street address, and suburb boundary.
  2. **Canonical Statutory Rates Calculation:** Exact monthly property rates breakdown computed via `coctFY2025()` (`src/services/SpatialComputationService.ts:314`), including statutory residential R300,000 rebate, fixed refuse charges, and annual rates liabilities.
  3. **Statutory Zoning & Rights Envelope:** Base zoning classification under City of Cape Town Development Management Scheme (DMS 2015), permissible ground coverage, floor factor (FAR), maximum permissible floor space ($m^2$), and height limits.
  4. **Open Spatial Context & Hazard Pre-screening:** Terrain elevation above sea level (m) via Open-Meteo DEM, building footprint envelope via Overture Maps / PlaceRoot, and overlay presence indicators (Heritage HPOZ, Flood line, Coastal setback).
  5. **Audit Integrity:** Tamper-evident SHA-256 cryptographic digest seal registered in Firestore `/report_seals` and verifiable via a public QR code linking to `/verify/:sealId`.
  6. **Explicit Transparency:** Any missing or unverified data points are rendered with explicit, high-contrast `UNAVAILABLE` badges rather than fabricated estimates.

### C. Low-Friction Transactional Checkout Path
1. **Trigger:** User explores a parcel in `MapPage.tsx` and clicks **"Export Official Dossier"** in `RightDetailDrawer.tsx`.
2. **Preview Intercept:** User inspects a low-resolution watermarked 1-page preview of the dossier.
3. **Checkout Initiation:** Clicking **"Unlock Sealed Dossier (R199)"** calls `/api/billing/checkout/session` (`server.ts:7050`) using existing `PaymentGatewayService.ts` (`021e03c`).
4. **ZAR Payment Execution:** Client is routed to a hosted PayFast / Yoco checkout page (supporting Credit Card, Apple Pay, and Instant EFT).
5. **Webhook Fulfillment:**
   - Webhook at `/api/billing/webhook/payfast` verifies HMAC signature and updates transaction status in Firestore `/transactions`.
   - Generates a 24-hour cryptographically signed download entitlement token (`requireEntitlement`).
6. **Delivery & Concierge Quality Check:**
   - User is redirected back to `/verify/:sealId?token=...` with auto-download initiated.
   - For the initial 10 customer cohort, the founder performs a real-time concierge quality review of the generated PDF to collect direct qualitative feedback and ensure 100% data trust.

### D. The Commercial Upsell Ladder (CFB-056)
CapeWise strictly gates larger feature and subscription development behind first-cash conversion:

```
[R0] Free Watermarked Preview
      │
      ▼
[~R200] First-Cash Verified Snapshot / Rates Pack (Wave 0.5 Entry Wedge)
      │
      ▼
[R350–R450] Comprehensive Site Feasibility / Valuation Objection Dossier (Wave 1)
      │
      ▼
[R850/mo] Professional SaaS Subscription (Brokers & Conveyancers)
      │
      ▼
[R2,450/mo] Team & PermitWise Developer Tier (Town Planners & Developers)
```

No enterprise billing, multi-seat corporate invoicing, or automated CRM integrations will be scheduled until the first R200 cohort validates the entry wedge.

---
*End of Feature Brief FEAT-COMM-002*

</details>
