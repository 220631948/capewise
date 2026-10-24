<!--
FILE: docs/features/valuation/FEAT-VAL-002-automated-valuation-cma.md
PURPOSE: Feature requirements and evidence limits for Verified Spatial Comparative Market Analysis & Automated Valuation Model (AVM).
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-VAL-002 — Verified Spatial Comparative Market Analysis & AVM

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P2` (Daily Workflow Anchor & Professional Plan Retention Engine)
- **Spec Level:** LEVEL A (readiness conditional; see portfolio disposition)
- **Owner:** Principal Valuation Architect / Financial Modeling Specialist
- **Product Domain:** Valuation & Rates Intelligence (`VAL`)
- **Source Documents:** `SRC-002`, `SRC-004`, `SRC-007`, `SRC-016`, `SRC-023`, `SRC-025`
- **Last Reviewed:** 2026-10-07

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** Later CMA; DATA-004 and validation first.
- **Required boundary:** Distinguish listing, registered sale, model estimate and professional valuation. Separate test fixtures from market observations and use hold-out validation with coverage/bias reporting.
- **Acceptance / adverse case:** Synthetic comps are excluded from factual market estimates; insufficient samples produce no estimate; no A–E confidence label is described as objective without calibrated validation.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary
Distinguish listing, registered sale, model estimate and professional valuation. Separate test fixtures from market observations and use hold-out validation with coverage/bias reporting.

Later CMA; DATA-004 and validation first. Detailed functional requirements below describe the target; they are not proof of production capability or professional acceptance.

---

## 2. Customer Problem

Agents need useful comparable evidence for listing discussions. Current sample fixtures do not establish real sale prices or market bias. Any later market estimate requires licensed registered-sale data, reliable unit/parent matching, recency/condition normalization and validated uncertainty. Unsupported competitor/asking-price percentage comparisons are withdrawn.

---

## 3. Target Users
- **Residential Estate Agents:** Generating credible, source-backed CMA reports to win seller listings.
- **Mortgage Loan Originators & Bank Valuers:** Conducting automated desktop appraisals to validate loan-to-value (LTV) ratios.
- **Property Investors & Buyers:** Estimating realistic acquisition offer prices grounded in verified deeds history.

---

## 4. Jobs To Be Done
- **JTBD 1:** When I am pricing a property for sale, I want to automatically discover the most relevant registered sales within 1,000 meters, so that I can justify my recommended asking price with hard evidence.
- **JTBD 2:** When I inspect a candidate comparable sale, I want to see its exact distance, transfer date, and normalized price per square meter, so that I can eliminate non-comparable outliers.
- **JTBD 3:** When I present an appraisal to a client, I want an objective valuation confidence score and range (low, expected, high), so that clients understand the statistical reliability of the estimate.

---

## 5. Business Value
- **Core SaaS Retention Anchor:** Provides everyday utility that ensures estate agents and valuers log into CapeWise every morning, keeping monthly subscriber churn below 4%.
- **High Competitive Differentiation:** Unlike listing portals that show speculative asking prices, CapeWise provides verified statutory registered sales.
- **Direct Upsell to Due Diligence Dossiers:** CMA insights naturally lead users to generate full Evidence-Sealed Due Diligence Dossiers.

---

## 6. Commercial Model
- **Packaging (HYPOTHESIS):**
  - **Professional Subscription:** `HYPOTHESIS`: **R850 / month**, includes unlimited CMA lookups, comparable filtering, and exportable CMA summary sheets.
  - **Free / Guest Tier:** Restricted to viewing 2 blurred/preview comparables with an upgrade prompt.

---

## 7. Current CapeWise State
- **Implemented Codebase Assets:**
  - `src/components/property/ComparableSalesFinder.tsx` (480 lines): Interactive UI component providing spatial radius filtering (500m, 1000m, 1500m), zoning filter, and candidate table.
  - Integration with `SpatialComputationService.coctFY2025()` for statutory rates comparison.
- **Current Limitations:**
  - Currently runs on static/sample sales fixtures rather than a live commercial Deeds Office transfer feed (`DATA-004`).
  - Lacks automated time-trend adjustment (hedonic pricing regression) and formal statistical confidence intervals.

---

## 8. Gap Analysis
1. Live registered deeds transfer data feed integration (`DATA-004`).
2. Hedonic time-adjusted regression algorithm (`SpatialComputationService.ts`).
3. Statistical confidence scorecard (Rating A to E) based on sample density and variance.

---

## 9. In Scope
- Radius-based spatial query (500m, 1000m, 1500m) around subject parcel.
- Filtering by property category (Single Residential, Group Housing, General Business).
- Statistical outlier elimination (drops transfers < R100k or extreme statistical deviations).
- Time-adjusted price indexation based on Western Cape property price indices.
- Generation of Low, Expected, and High valuation range.
- Statistical Confidence Scorecard (Sample Size, Proximity, Recency, Variance).

---

## 10. Out of Scope
- Internal physical building condition inspection (fixtures, finishes, renovations).
- Valuations for specialized agricultural or industrial mega-complexes.

---

## 11. User Stories
- **`US-FEAT-VAL-04`**: As an agent, I want to see candidate comparable properties plotted on the map with color-coded sale price pins, so that I can visually verify micro-location relevance.
- **`US-FEAT-VAL-05`**: As an analyst, I want to exclude specific non-comparable properties (e.g. distressed bank sales) with a single click and have the estimated valuation update instantly.
- **`US-FEAT-VAL-06`**: As a user, I want to see the valuation confidence grade (e.g. "Grade A — High Confidence: 6 comps within 400m").

---

## 12. Functional Requirements
- **`FR-FEAT-VAL-006`**: The system shall query registered deeds transfers matching the subject property's zoning classification within the user-selected radius.
- **`FR-FEAT-VAL-007`**: The system shall compute normalized Price per m²: `Transfer Price / Erf Extent (m²)`.
- **`FR-FEAT-VAL-008`**: The system shall compute weighted average valuation using distance weighting: $w_i = \frac{1}{\text{distance}_i} \times \frac{1}{\text{recency\_months}_i}$.
- **`FR-FEAT-VAL-009`**: The system shall assign an objective Confidence Rating:
  - **Grade A:** >= 5 comps within 500m sold in past 12 months.
  - **Grade B:** 3–4 comps within 750m sold in past 18 months.
  - **Grade C:** 2 comps within 1,200m sold in past 24 months.
  - **Grade D/E:** Sparse data; wider regional model fallback required.

---

## 13. Non-Functional Requirements
- **Query Latency:** Spatial comps query and AVM calculation must return in < 600ms.
- **POPIA Invariant:** Natural person seller and buyer names must be stripped before client transmission (`RISK-001`).

---

## 14. User Flow

```mermaid
flowchart TD
    A[User Selects Parcel on MapPage] --> B[Opens Valuation Tab in Drawer]
    B --> C[Clicks 'Launch Spatial CMA Finder']
    C --> D[System Queries Registered Transfers in Radius 500m]
    D --> E[Map Renders Numbered Comps Pins with Sale Prices]
    E --> F[User Inspects Comps Table & Toggles Outliers]
    F --> G[Engine Computes Time-Adjusted Weighted Valuation]
    G --> H[Renders Valuation Card: Low / Expected / High + Confidence Grade]
    H --> I[User Exports 1-Page CMA Summary Sheet]
```

---

## 15. UX / Screen Requirements
- **Comparable Sales HUD (`ComparableSalesFinder.tsx`):**
  - Radius slider: 500m, 1,000m, 1,500m.
  - Comps Table: Pin #, Street Address, Transfer Date, Price (ZAR), Extent (m²), R/m², Distance (m), Include toggle.
  - AVM Summary Card: Large Expected Valuation (ZAR), Confidence Grade badge (Green/Amber), Valuation Range bar.

---

## 16. Data Requirements
- Registered Transfers from National Deeds Office feed (`DATA-004`).
- Cadastre polygon geometries (`DATA-001`).

---

## 17. Domain Model

```typescript
export interface AvmValuationResult {
  parcelId: string;
  erfNumber: string;
  estimatedMarketValueZar: number;
  valueRangeLowZar: number;
  valueRangeHighZar: number;
  confidenceGrade: 'A' | 'B' | 'C' | 'D' | 'E';
  compsAnalyzedCount: number;
  averagePricePerM2Zar: number;
  comparables: Array<{
    erfNumber: string;
    streetAddress: string;
    transferDate: string;
    priceZar: number;
    extentM2: number;
    pricePerM2Zar: number;
    distanceMeters: number;
    weight: number;
    isIncluded: boolean;
  }>;
}
```

---

## 18. API Requirements
- `GET /api/valuation/avm/:parcelId?radiusMeters=1000`
  - Response: `{ result: AvmValuationResult }`

---

## 19. Authorization Matrix
- **`Guest` / Free:** Preview of top 2 blurred comparables.
- **`standard_user` (Pro Tier):** Unlimited full CMA analysis and export.

---

## 20. Entitlement & Commercial Access
- Gated via `requireEntitlement('spatial_cma_avm')`.

---

## 21. Integration Requirements
- Integrates with `ComparableSalesFinder.tsx` on client and deeds ingest pipeline on backend.

---

## 22. GIS Requirements
- Spatial distance calculated via Turf.js `distance()` in meters using WGS84 coordinates.

---

## 23. AI Requirements
- *Not LLM-based; uses deterministic statistical spatial regression to support reproducible scenario results under recorded inputs.*

---

## 24. Loading, Empty, Error & Offline States
- **Sparse Comps State:** If < 2 comps found in 500m, auto-expand to 1,500m with notice: *"Search expanded to 1.5km to ensure statistical validity."*

---

## 25. Accessibility Requirements
- All table columns sortable via keyboard; confidence score includes explanatory screen reader text.

---

## 26. Security & Privacy
- Strict compliance with POPIA: Natural person owner names redacted.

---

## 27. Observability & Logging
- Logged: `{ event: 'avm_calculated', erfNumber, compCount, confidenceGrade }`.

---

## 28. Analytics & Funnel Metrics
- Tracks daily CMA queries per active subscriber.

---

## 29. Acceptance Criteria

**Portfolio acceptance (required in addition to retained target cases):** Synthetic comps are excluded from factual market estimates; insufficient samples produce no estimate; no A–E confidence label is described as objective without calibrated validation.

- `GIVEN` a property in Rondebosch with 6 recent transfers within 500m
- `WHEN` CMA analysis is executed
- `THEN` the system returns Grade A confidence with estimated valuation within 5% of recent median sales
- `AND` zero unmasked natural person identities are transmitted to the client.

---

## 30. Dependencies
- Upstream: `DATA-004` (Deeds Feed), `PBI-005` (Entitlements).

---

## 31. Research Questions
- `RES-002` (POPIA Deeds Compliance), `RES-004` (Deeds Feed Licensing).

---

## 32. Risks
- `RISK-001` (POPIA data leakage), `RISK-007` (Deeds feed costs).

---

## 33. Rollout Considerations
- Target residential estate agents in Wave 2.

---

## 34. Success Metrics
- > 75% of Pro subscribers perform at least 5 CMA lookups per week.

---

## 35. Definition of Ready (DoR)
- [x] All 37 sections specified.
- [x] UI component prototyped in `ComparableSalesFinder.tsx`.
- [ ] Deeds data agreement signed (`DATA-004`).

---

## 36. Definition of Done (DoD)
- [ ] Statistical regression algorithm tested against 100 historical Cape Town transfers.
- [ ] Live deeds feed connected.
- [ ] Pro tier paywall active.

---

## 37. Traceability Matrix
- **PRD:** `PRD-FR-014`
- **TRD:** `TRD-INT-003`
- **FLOW:** `FLOW-008`
- **UX:** `UX-018`
- **DB:** `DB-ENT-008`
- **CAP:** `CAP-008`
- **BACKLOG:** `PBI-011`
- **RESEARCH:** `RES-002`, `RES-004`

---
*End of Feature Specification FEAT-VAL-002*
