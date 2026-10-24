<!--
FILE: docs/features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md
PURPOSE: Feature requirements and evidence limits for GV2025 Statutory Rates Revaluation & Objection Evidence Pack.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES:
  - 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - 2026-10-15: Cross-referenced FEAT-COMM-002 Wave 0.5 First R200 Customer Validation Wedge (R200 planning/source brief).
-->

# FEAT-VAL-001 — GV2025 Statutory Rates Revaluation & Objection Pack

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P1` (High-Yield Seasonal Acquisition & Revenue Product)
- **Spec Level:** LEVEL A (readiness conditional; see portfolio disposition)
- **Owner:** Principal Valuation Architect / Senior Geospatial Engineer
- **Product Domain:** Valuation & Rates Intelligence (`VAL`)
- **Source Documents:** `SRC-002`, `SRC-004`, `SRC-010`, `SRC-025`, `SRC-027` (REV-01)
- **Cross-References:** [`FEAT-COMM-002`](../commercial/FEAT-COMM-002-pay-per-export-checkout.md) (R200 total concierge pilot)
- **Last Reviewed:** 2026-10-15

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** Deferred seasonal product; R200 excludes rates/objection promises.
- **Required boundary:** Validate the actual roll, base date, current notice/form and applicable objection period before proposing a submission. coctFY2025 is a legacy implementation entry point, not confirmation of today’s tariff.
- **Acceptance / adverse case:** Closed/unknown objection window blocks submission claim; fixtures never become comparable evidence; no current monthly-rate or guaranteed savings claim appears in the pilot.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary
Validate the actual roll, base date, current notice/form and applicable objection period before proposing a submission. coctFY2025 is a legacy implementation entry point, not confirmation of today’s tariff.

Deferred seasonal product; R200 excludes rates/objection promises. Detailed functional requirements below describe the target; they are not proof of production capability or professional acceptance.

---

## 2. Customer Problem

Owners may need to understand a published municipal roll and the applicable objection process. Before offering an objection pack, verify the current official notice, roll/base date, form, category and actual deadline. No generic 45–60-day window, percentage increase, savings or professional-fee range is asserted. The R200 pilot does not include a submission or rates-liability promise.

---

## 3. Target Users
- **Residential Homeowners:** Facing substantial rates increases on properties valued above R2,000,000 in metropolitan Cape Town.
- **Commercial Landlords & Portfolio Managers:** Contesting multi-million Rand rating classifications on retail and office properties.
- **Estate Agents & Valuers:** Preparing objection dossiers as a value-added retention service for high-net-worth clients.

---

## 4. Jobs To Be Done
- **JTBD 1:** When the City revalues my property above its realistic market value, I want to instantly discover recent registered sales of comparable homes on my street, so that I have concrete legal evidence to substantiate my objection.
- **JTBD 2:** When I prepare my formal objection, I want the official CoCT Section 49 form pre-filled with statutory parcel data and calculated rates savings, so that my submission complies with municipal legal requirements without hiring an expensive valuer.
- **JTBD 3:** When my objection is lodged, I want to track my submission status and compute the projected annual rates savings if my proposed valuation is accepted.

---

## 5. Business Value
- **Mass Customer Acquisition Spike:** Generates massive consumer search volume and brand visibility during active municipal roll review periods.
- **High-Margin Cash Generation:** Direct transactional sales at R450–R750 with near-zero marginal fulfillment cost.
- **Subscription Up-sell Funnel:** Converts seasonal objection buyers into ongoing subscribers of CapeWise's property monitoring and market analytics tools.

---

## 6. Commercial Model
- **Packaging (HYPOTHESIS):**
  - **Single Objection Pack (Transactional):** `HYPOTHESIS`: **R450 per property** for residential; **R750 per property** for commercial.
  - **Professional Subscription Inclusion:** 5 objection packs included per month with Pro plan (R850/mo).
  - **Commercial Appeal Bundle:** 10 commercial objection packs for R4,500.

---

## 7. Current CapeWise State
- **Implemented Components:**
  - `src/components/valuation/ValuationAppealStudioDrawer.tsx`: Provides UI drawer layout for appeal workflows.
  - `src/components/property/ComparableSalesFinder.tsx`: Basic spatial proximity filtering prototype.
  - `src/services/SpatialComputationService.ts:314`: Implements canonical `coctFY2025()` rates formulas, rebates, and tariff bands.
- **Current Limitations:**
  - Uses synthetic sample comps fixtures; lacks live, verified deeds transfer feed (`DATA-004`).
  - Does not yet render the official CoCT Section 49 objection form template.
  - Lacks checkout gating and PDF generation pipeline for the final submission dossier.

---

## 8. Gap Analysis
1. Live registered sales data ingestion pipeline (`DATA-004`).
2. CoCT Section 49 official objection PDF template compilation via `pdf-lib` (`ENAB-006`).
3. Payment checkout integration (`ENAB-004`) and server-side entitlement guard (`ENAB-005`).

---

## 9. In Scope
- Identification of subject property erf, current GV2025 roll valuation, and existing monthly rates.
- Algorithmic matching of up to 6 registered comparable sales within a 500m–1,500m radius sold within 12 months of the valuation base date.
- User-selectable comparable sales with automated price/m² normalization.
- Projected monthly and annual rates savings calculator via `coctFY2025()`.
- Generation of official pre-filled CoCT Section 49 Municipal Valuation Objection PDF with attached sales evidence.
- Submission checklist and step-by-step guidance for emailing or uploading to City e-Services.

---

## 10. Out of Scope
- Direct programmatic submission into the City's internal municipal valuation database (the user or agent submits the compiled PDF via official municipal channels).
- Appearance as an expert witness before the Valuation Appeal Board.
- Guarantee that the municipal valuer will accept the requested reduction.

---

## 11. User Stories
- **`US-FEAT-VAL-01`**: As a property owner, I want to input my Erf number and see my GV2025 valuation alongside recent sales on my street, so that I can immediately determine if an objection is mathematically worthwhile.
- **`US-FEAT-VAL-02`**: As an objection filer, I want to select the best 3 comparable sales and see my projected annual rates savings update in real time.
- **`US-FEAT-VAL-03`**: As a user, I want to download an evidence-qualified draft objection pack for review with all evidence formatted to official City specifications.

---

## 12. Functional Requirements
- **`FR-FEAT-VAL-001`**: The system shall retrieve the official GV2025 valuation roll record for any valid Cape Town parcel.
- **`FR-FEAT-VAL-002`**: The system shall execute a spatial radius query finding registered sales within 1,000m of the subject parcel, filtered by matching property classification (e.g. Single Residential).
- **`FR-FEAT-VAL-003`**: The system shall compute the delta between current rates and proposed rates strictly using `SpatialComputationService.coctFY2025()`.
- **`FR-FEAT-VAL-004`**: The system shall assemble a publication-ready CoCT Section 49 Objection PDF including property schedule, objection motivations, comparable sales table, and location map.
- **`FR-FEAT-VAL-005`**: The system shall apply an SHA-256 seal to the objection pack linking to an immutable digital audit record.

---

## 13. Non-Functional Requirements
- **Mathematical Accuracy:** Rates calculations must match official municipal tariff schedules to the exact cent (`coctFY2025()`).
- **Performance:** Comparable sales query and spatial filter must execute in < 1,500ms.
- **Compliance:** Full adherence to MPRA Section 49/50 formatting requirements and POPIA PII anonymization.

---

## 14. User Flow

```mermaid
flowchart TD
    A[User Selects Parcel on Map] --> B[Opens Valuation & Rates Tab]
    B --> C{Valuation Inflated?}
    C -- No --> D[Normal Map Browsing]
    C -- Yes --> E[Clicks 'Launch Objection Studio']
    E --> F[Automated Spatial Comps Query 500m-1000m]
    F --> G[User Selects 3-5 Strongest Comps]
    G --> H[System Calculates Projected Annual Savings via coctFY2025]
    H --> I[Clicks 'Generate Official Objection Pack']
    I --> J{Active Entitlement?}
    J -- No --> K[PayFast Checkout: R450]
    K --> L[Payment Confirmed]
    J -- Yes --> L
    L --> M[pdf-lib Compiles Official CoCT Section 49 Dossier]
    M --> N[Download Complete: Ready for Council Submission]
```

---

## 15. UX / Screen Requirements
- **Studio Drawer (`ValuationAppealStudioDrawer.tsx`):**
  - Subject property card: Current Roll Value, Proposed Value input slider, Rates Delta badge.
  - Interactive Comparable Sales Selector: Map pins showing comps with registered sale date, price, and distance.
  - Evidence Strength Meter: Dynamic indicator showing score based on proximity and transfer recency.
  - Action Footer: "Download Submission-Ready Objection Pack (PDF)".

---

## 16. Data Requirements
- **CoCT GV2025 Roll (`DATA-002`):** Erf valuation, rating category, effective date.
- **Deeds Transfer Records (`DATA-004`):** Registered purchase price, registration date, erf extent.
- **Statutory Tariff Matrix:** Sourced from City of Cape Town Council Budget annexures.

---

## 17. Domain Model

```typescript
export interface ValuationObjectionDossier {
  erfNumber: string;
  allotmentArea: string;
  gv2025ValuationZar: number;
  proposedValuationZar: number;
  currentMonthlyRatesZar: number;
  proposedMonthlyRatesZar: number;
  annualSavingsZar: number;
  comparableSales: Array<{
    erfNumber: string;
    streetAddress: string;
    saleDate: string;
    salePriceZar: number;
    extentM2: number;
    pricePerM2Zar: number;
    distanceMeters: number;
  }>;
  groundsForObjection: string[];
  ownerRepresentative: {
    fullName: string;
    contactNumber: string;
    emailAddress: string;
  };
  sealId: string;
}
```

---

## 18. API Requirements
- `POST /api/valuation/objection-pack`
  - Body: `{ parcelId: string, proposedValue: number, selectedCompErfs: string[], motivations: string[] }`
  - Response: Binary PDF stream (`application/pdf`).
- `GET /api/valuation/comps`
  - Query: `?lat=-33.92&lng=18.42&radiusMeters=1000&zoning=SR1`
  - Response: `{ comps: ComparableSale[] }`

---

## 19. Authorization Matrix
- **`Guest`:** May view comps preview; cannot generate unwatermarked objection pack without checkout.
- **`standard_user`:** Pay-per-export (R450) or subscription required.
- **`tenant_admin` / `standard_user` (Pro):** 5 objection packs included per month.

---

## 20. Entitlement & Commercial Access
- Server-side middleware `requireEntitlement('valuation_objection')` ensures payment completion before PDF streaming.

---

## 21. Integration Requirements
- **PDF Engine:** Assembles standard CoCT Section 49 document layout matching municipal submission requirements.
- **Payment Engine:** Triggers instant PayFast / Stripe checkout if user lacks active entitlement.

---

## 22. GIS Requirements
- Spatial radius buffer calculated via Turf.js `circle()` in WGS84.
- Distance from subject parcel calculated via Turf.js `distance()` in meters.

---

## 23. AI Requirements
- AI Agent can automatically draft tailored text for the "Grounds for Objection" section summarizing market evidence.

---

## 24. Loading, Empty, Error & Offline States
- **Empty Comps State:** If no sales found within 500m, auto-expand search radius to 1,500m with notification.
- **Offline Mode:** Objection pack generation disabled; requires live roll validation.

---

## 25. Accessibility Requirements
- All sliders and comp selection checkboxes have associated `<label>` and keyboard focus indicators.

---

## 26. Security & Privacy
- Deeds transfer records scrubbed of natural person owner names to maintain POPIA compliance (`RISK-001`).

---

## 27. Observability & Logging
- Logged: `{ event: 'objection_pack_generated', erfNumber, savingsZar, durationMs }`.

---

## 28. Analytics & Funnel Metrics
- Funnel: `drawer_opened` → `comps_selected` → `checkout_started` → `objection_pack_downloaded`.

---

## 29. Acceptance Criteria

**Portfolio acceptance (required in addition to retained target cases):** Closed/unknown objection window blocks submission claim; fixtures never become comparable evidence; no current monthly-rate or guaranteed savings claim appears in the pilot.

- `GIVEN` a property with GV2025 valuation of R4,500,000
- `WHEN` a user selects 3 comparable sales averaging R3,800,000 and generates the objection pack
- `THEN` the system outputs a complete Section 49 PDF displaying R3,800,000 proposed valuation
- `AND` the PDF calculates annual rates savings of over R5,000 based on `coctFY2025()`
- `AND` the document includes an official submission guide.

---

## 30. Dependencies
- Upstream: `PBI-007` (Dossier Engine), `PBI-005` (Entitlements), `DATA-004` (Deeds Feed).

---

## 31. Research Questions
- `RES-001` (Open Data Rights), `RES-002` (POPIA Deeds Transfers).

---

## 32. Risks
- `RISK-003` (Valuation roll seasonality).

---

## 33. Rollout Considerations
- Timed launch aligned with gazetted municipal inspection notice dates.

---

## 34. Success Metrics
- > 1,000 objection packs generated during municipal review window.
- > 70% of filers achieve positive rates adjustments.

---

## 35. Definition of Ready (DoR)
- [x] All 37 sections specified.
- [ ] Official Section 49 form template analyzed. Requires current dated evidence; not established by this review.
- [ ] Live deeds transfer data feed contracted (`DATA-004`).

---

## 36. Definition of Done (DoD)
- [ ] End-to-end objection generation tested.
- [ ] Mathematical rates calculations verified against municipal sample roll.
- [ ] PDF output validated against City submission guidelines.

---

## 37. Traceability Matrix
- **PRD:** `PRD-FR-012`
- **TRD:** `TRD-ARCH-003`
- **FLOW:** `FLOW-007`
- **UX:** `UX-015`
- **DB:** `DB-ENT-026`
- **CAP:** `CAP-004`, `CAP-008`
- **BACKLOG:** `PBI-010`
- **RESEARCH:** `RES-001`, `RES-002`

---
*End of Feature Specification FEAT-VAL-001*
