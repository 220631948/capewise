<!--
FILE: docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md
PURPOSE: Feature requirements and evidence limits for the Evidence-Sealed Property Due Diligence Dossier.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES:
  - 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - 2026-10-15: Cross-referenced FEAT-COMM-002 Wave 0.5 First R200 Customer Validation Wedge (R200 planning/source brief).
-->

# FEAT-REP-001 — Evidence-Sealed Property Due Diligence Dossier

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P1` (Top Commercial Priority — Primary Year-Round Monetization Anchor)
- **Spec Level:** LEVEL A (readiness conditional; see portfolio disposition)
- **Owner:** Principal Product Architect / Lead Geospatial Engineer
- **Product Domain:** Reports & Evidence Dossiers (`REP`)
- **Source Documents:** `SRC-001`, `SRC-002`, `SRC-007`, `SRC-010`, `SRC-025`, `SRC-026`
- **Cross-References:** [`FEAT-COMM-002`](../commercial/FEAT-COMM-002-pay-per-export-checkout.md) (R200 total concierge pilot)
- **Last Reviewed:** 2026-10-15

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** Near-term R200 concierge pilot via COMM-002; full dossier deferred.
- **Required boundary:** Minimum release evidence is defensible address–parcel match, source-linked extent/map and one useful dated municipal fact. Founder checks every claim before private delivery; no current rates, certified valuation or statutory clearance.
- **Acceptance / adverse case:** Unresolved identity or unsuitable source age blocks payment/release; failed paid order is refunded; delivered report has ID/revision, source appendix, readable PDF and accessible text summary.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary
Minimum release evidence is defensible address–parcel match, source-linked extent/map and one useful dated municipal fact. Founder checks every claim before private delivery; no current rates, certified valuation or statutory clearance.

Near-term R200 concierge pilot via COMM-002; full dossier deferred. Detailed functional requirements below describe the target; they are not proof of production capability or professional acceptance.

---

## 2. Customer Problem

Agents need a readable brief connecting the correct property to useful dated municipal sources and next checks. The approved pilot tests that listing/mandate job. The broader multi-domain dossier remains a separate proposed product; saved portal time, buyer demand and profitability require real evidence.

---

## 3. Target Users
- **Independent agents (pilot buyer):** Need a source-linked planning/property brief for a listing or mandate; later broker/investor appraisal workflows require separate acceptance.
- **Conveyancing Attorneys:** Conducting mandatory property due diligence prior to drafting transfer deeds, billing the search cost directly to client disbursements.
- **Town Planning Consultants & Architects:** Preparing preliminary site feasibility assessments for clients.
- **Private Residential Buyers:** Seeking unbiased, source-backed evidence during high-value semigration property purchases in Cape Town.

---

## 4. Jobs To Be Done
- **JTBD 1 (pilot):** When preparing a listing or mandate, I want the property identity, source-linked map, dated municipal context and gaps reviewed, so that I can explain what the retrieved evidence supports and which checks remain.
- **JTBD 2 (later dossier):** When sharing a report, I want its revision, sources and integrity limits clear, so that recipients can distinguish historical content from current facts and independent professional advice.
- **JTBD 3 (later professional workflow):** When assembling a transaction file, I want traceable evidence with explicit limitations for my own review; inclusion does not establish statutory clearance or professional approval.

---

## 5. Business Value

Validate a useful, defensible paid deliverable and a reason for an agent to return. Do not infer revenue, margins, professional acceptance or savings from successful PDF generation. R200 total pilot scope belongs to COMM-002; later prices remain hypotheses.

---

## 6. Commercial Model

Near-term: R200 total standard concierge brief per COMM-002; no required account, subscription or upsell. Historical full-dossier/tier figures remain hypotheses pending RES-011/012; no unlimited export/data/AI promise. Applicable tax/fee treatment, eligibility/refund/capacity and permitted client sharing must be agreed before operating.

---

## 7. Current CapeWise State
`server.ts` contains dossier generation, `dossierPdfService.ts` PDF rendering and report seal persistence paths. Inputs may be supplied/defaulted and seal storage failures may be tolerated. This is partial report plumbing, not an authoritative parcel snapshot or accepted paid delivery workflow.

---

## 8. Gap Analysis
Minimum release evidence is defensible address–parcel match, source-linked extent/map and one useful dated municipal fact. Founder checks every claim before private delivery; no current rates, certified valuation or statutory clearance.

Acceptance gap: Unresolved identity or unsuitable source age blocks payment/release; failed paid order is refunded; delivered report has ID/revision, source appendix, readable PDF and accessible text summary.

---

## 9. In Scope

Pilot scope: matched identity, source-linked map/extent, at least one useful dated municipal fact, source appendix, gaps/next checks, founder QA, report/version ID, privately retained copy and PDF/text parity. Full dossier adds only source-supported modules after their individual data/legal/access gates; its seal/integrity work belongs to REP-002.

---

## 10. Out of Scope
- Automated physical building structural inspection surveys.
- Guarantees of municipal approval for future rezoning or departure applications.
- Legal title deed copies (users are directed to the Deeds Office for raw deeds registry extracts).
- Inclusion of natural person owner names or identity numbers (strictly prohibited by POPIA Act 4 of 2013).

---

## 11. User Stories
- **`US-FEAT-REP-01`**: As an estate agent, I want to click "Generate Dossier" on any parcel in the map drawer, so that I can inspect a preflight preview of all statutory data before downloading.
- **`US-FEAT-REP-02`**: As a property buyer without a subscription, I want to purchase a single unwatermarked PDF dossier via PayFast for R350, so that I can evaluate a specific home without committing to a recurring monthly plan.
- **`US-FEAT-REP-03`**: As a bank credit officer, I want to scan the QR code on a CapeWise PDF report, so that I can verify that the document contents have not been altered since generation.

---

## 12. Functional Requirements

- **FR-FEAT-REP-001:** Render a readable PDF plus matching structured text from an approved evidence bundle; record generation performance without an untested fixed latency promise.
- **FR-FEAT-REP-002:** Show the actual source identifier and match rationale; distinguish parent erf from a unit. Do not force every provider key into an assumed SG21/SG26 format.
- **FR-FEAT-REP-003:** Pilot excludes current rates. Any later rates module must retain canonical delegation but also verify applicable tariff/category/rebate/source year; legacy coctFY2025 alone does not establish currency.
- **FR-FEAT-REP-004:** Source-linked map/extent has explanatory text, scale/CRS/date and permitted attribution; it is not a survey/verified legal boundary by rendering alone.
- **FR-FEAT-REP-005:** Founder review can hold/correct a draft before release. Persist report/version ID and a private delivered copy; source updates produce a new revision, never silent historical replacement.
- **FR-FEAT-REP-006:** Public QR/cryptographic claims are deferred to REP-002 artifact-bound acceptance, not a pilot requirement.
- **FR-FEAT-REP-007:** Optional sections cannot fill evidence gaps with synthetic/default facts; no minimum-evidence order is sold as a completed report.

---

## 13. Non-Functional Requirements
- **Performance:** End-to-end PDF generation and byte streaming must complete in < 4,000ms. PDF file size must not exceed 4.5MB.
- **Security:** Natural person owner names and identity numbers must be scrubbed prior to document compilation (`scrubParcelData`).
- **Reliability:** PDF generation failure rate must be < 0.1% across all standard Western Cape parcel geometries.
- **Accessibility:** Generated PDFs must conform to PDF/UA (Universal Accessibility) standards with tagged headings and alternative text for map snapshots.

---

## 14. User Flow

```mermaid
sequenceDiagram
    autonumber
    actor User as Property Professional
    participant UI as Map Drawer (RightDetailDrawer)
    participant Server as Express Backend (/api/reports)
    participant Entitle as Entitlement Guard (requireEntitlement)
    participant Hash as Seal Engine (SHA-256)
    participant Storage as Azure Blob Storage

    User->>UI: Clicks "Generate Due Diligence Dossier"
    UI->>UI: Opens ReportPreflightModal
    User->>UI: Confirms preflight parameters & clicks "Export PDF"
    UI->>Server: POST /api/reports/dossier (parcelId, options)
    Server->>Entitle: Validate user subscription or export token
    alt User Has No Entitlement
        Entitle-->>UI: 402 Payment Required (Checkout Session URL)
        UI->>User: Renders PayFast Checkout Modal
    else User Authorized
        Server->>Server: Fetch Cadastre, GV2025 Rates, DMS 2015 Zoning
        Server->>Server: PII Scrubbing (scrubParcelData)
        Server->>Hash: Generate SHA-256 Seal & persist to /report_seals
        Server->>Server: Compile PDF via pdf-lib & embed QR Code
        Server->>Storage: Stream archive copy to Azure Blob
        Server-->>UI: Return binary PDF stream (application/pdf)
        UI->>User: Initiates instant browser download
    end
```

---

## 15. UX / Screen Requirements
- **Trigger Location:** Primary action button located in `RightDetailDrawer.tsx` header and `ValuationTab.tsx`.
- **Preflight Modal:** `ReportPreflightModal.tsx` renders preview summary showing:
  - Erf Number & Allotment Area.
  - Statutory Municipal Valuation (ZAR) & Monthly Rates breakdown.
  - Zoning classification pill (e.g. `Single Residential 1`).
  - Entitlement status: "Included in your Professional Plan" vs "Purchase for R350".
- **Visual Design Standard:** Must adhere strictly to CapeWise Design Brief tokens (`src/index.css`): slate surface backgrounds, emerald statutory badges, accessible 4.5:1 text contrast.

---

## 16. Data Requirements

For each claim retain publisher, exact record/layer/URL, field/value/unit, retrieval and publication/effective date (or UNKNOWN), parcel match, CRS/scale/accuracy/coverage where spatial, reuse/attribution and original/derived/caller/demo provenance. Record calculation inputs/method and reviewer disposition. Omit unnecessary owner PII; no vendor/data contract is assumed.

---

## 17. Domain Model

```typescript
export interface DueDiligenceDossierPayload {
  sealId: string;
  generatedAt: string;
  parcel: {
    erfNumber: string;
    allotmentArea: string;
    sg21Code: string;
    extentM2: number;
    coordinates: [number, number]; // [lng, lat] EPSG:4326
  };
  valuation: {
    rollYear: 'GV2025';
    marketValueZar: number;
    ratingCategory: string;
    monthlyRatesZar: number;
    ratesRebateZar: number;
    ratesFormulaReference: 'coctFY2025()';
  };
  zoning: {
    scheme: 'DMS 2015';
    baseZone: string;
    primaryUses: string[];
    floorFactor: number;
    maxHeightMeters: number;
    streetBoundarySetbackMeters: number;
  };
  environmental: {
    floodRiskZone: 'None' | '1:50 Year' | '1:100 Year';
    coastalSetbackLine: boolean;
    wetlandBufferMeters: number | null;
  };
  verification: {
    sha256Digest: string;
    verificationUrl: string;
    isWatermarked: boolean;
  };
}
```

---

## 18. API Requirements

Observed mounted route: `POST /api/planning/dossier/generate` in `server.ts:6654`; it accepts supplied/default input and is not an authoritative snapshot. No pilot guest endpoint is implemented here. Historical `POST /api/reports/dossier` request/response was a proposal, not the observed route. Before future automation, define validated identity/evidence/review/version/auth/error contracts and test mounted denial, absent DB, persistence and uncertain completion paths. No signed 24-hour guest-download entitlement is inferred.

---

## 19. Authorization Matrix
- **`Guest` (Unauthenticated):** Allowed to view preflight summary; PDF download returns watermarked low-resolution sample.
- **`standard_user` (Free Tier):** Allowed watermarked download; unwatermarked export requires pay-per-export checkout token.
- **`tenant_admin` / `standard_user` (Pro Tier):** Allowed 25 unwatermarked exports per month.
- **`tenant_admin` / `standard_user` (Team Tier):** Unlimited unwatermarked exports.
- **`super_admin`:** Unlimited unwatermarked exports with administrative bypass logging.

---

## 20. Entitlement & Commercial Access

Concierge eligibility and agreed R200 scope precede payment; actual founder release follows confirmed payment and review. Guest enquiry/client sharing requirements do not bypass existing platform tenant/access rules. Full automated dossier entitlement semantics remain separately scoped, provider/research gated and fail-closed; verify the current missing-DB middleware behavior before relying on it.

---

## 21. Integration Requirements

Reuse current PDF/storage abstractions only after validating durability, access and failure outcomes. No PSP/SAS lifetime, single-use token, public verification or automatic download is guaranteed by this spec. Provider-specific integration and new dependencies need separate approval and tests; MCP is optional deferred research RES-026.

---

## 22. GIS Requirements
- **Interchange/storage:** WGS84 (`EPSG:4326`) with `[longitude, latitude]`; MapLibre projects these coordinates for display.
- **Measurement:** Area/distance calculations must use an appropriate geodesic method or a suitable documented local projected CRS; retain method, units, source accuracy and transformation details.
- **Precision:** Display rounding does not establish survey accuracy; retain original evidence and disclose source limitations.
- **Map/extent:** Provide a source-linked extent with explanatory text; select scale for legibility and use canonical design tokens. A rendered outline does not establish cadastral authority.

---

## 23. AI Requirements
- Spatial AI insights generated via `/api/spatial-analyze` may be optionally appended to Page 3 as an advisory note.
- **Mandatory AI Disclaimer:** Must be explicitly labeled: *"AI-generated analytical insight. Advisory only. Must be independently verified by a registered town planner."*

---

## 24. Loading, Empty, Error & Offline States
- **Progress:** Pilot wording describes actual evidence assembly and founder review, with no rates-calculation or seal claim unless a later approved workflow performs it.
- **Missing valuation:** Display "Valuation unavailable from the retrieved source" with source, retrieval date and known failure/absence reason. Use "not gazetted" only when an authoritative record establishes that fact; a missing response is insufficient.
- **Error/partial/slow state:** Explain which retrieval or delivery step failed, preserve reviewed evidence and expose bounded retry/hold status; never replace missing evidence with defaults.
- **Offline/release:** Explain whether the approved evidence bundle and actual private delivery process are available. Hold release when identity, source suitability, founder review or delivery requirements cannot be met. Do not invent a live municipal validation service or treat connectivity alone as evidence assurance.

---

## 25. Accessibility Requirements
- All modal triggers support keyboard `Tab` and `Enter` activation.
- `aria-busy="true"` applied to export button during PDF compilation.
- Download success announces to screen readers via `aria-live="polite"`.

---

## 26. Security & Privacy
- **POPIA Invariant:** Natural person ownership fields are filtered via `scrubParcelData()` before serialization.
- **Anti-Tampering:** SHA-256 seal makes post-generation forgery immediately detectable via public verification link.

---

## 27. Observability & Logging
- Export generation events logged with: `{ timestamp, tenantId, userId, erfNumber, sealId, durationMs, status }`.
- Alert triggered if PDF generation duration exceeds 6,000ms.

---

## 28. Analytics & Funnel Metrics
- `dossier_preflight_opened`: Tracked when modal opens.
- `dossier_checkout_initiated`: Tracked when pay-per-export clicked.
- `dossier_download_completed`: Tracked on successful PDF stream.

---

## 29. Acceptance Criteria

COMM-002 R200-AC-01–09 govern pilot acceptance, including ambiguous identity, stale/absent minimum evidence, real review hold, accessible PDF/text consistency, private delivery and paid-failure refund. Full-dossier acceptance additionally needs licensed verified inputs for each included module, mounted access/persistence behavior and REP-002 integrity semantics. Synthetic fixtures, generated bytes or a green lookup badge cannot satisfy evidence-truth/professional acceptance. No runtime/product acceptance was run in this documentation task.

---

## 30. Dependencies
- Upstream: `ENAB-004` (Billing), `ENAB-005` (Entitlements), `ENAB-007` (SHA-256 Seal).
- Data: `DATA-001`, `DATA-002`, `DATA-003`.

---

## 31. Research Questions
- `RES-001` (Open Data Redistribution Terms), `RES-003` (Price Elasticity).

---

## 32. Risks
- `RISK-001` (POPIA data leakage), `RISK-005` (Payment webhook latency).

---

## 33. Rollout Considerations
- **Beta Phase:** Roll out free unwatermarked dossiers to 20 invited conveyancers for 14 days to collect feedback.
- **Commercial Release:** Enable PayFast checkout in Week 3 of Wave 2.

---

## 34. Success Metrics
- Conversion rate from preflight modal to paid download > 12%.
- Zero reported data discrepancies in municipal rates math.
- Monthly report export volume > 500 reports within 60 days of release.

---

## 35. Definition of Ready (DoR)

- [x] Scope and reviewed feature ownership documented.
- [ ] Eligible source/reuse bundle and reviewed sample demonstrate the promised minimum.
- [ ] Actual reviewer/delivery/refund/capacity and separately approved payment/operating process established.
- [ ] Broader automated modules have licensed inputs, architecture decisions, scoped plan and implementation approval; not pilot prerequisites.

---

## 36. Definition of Done (DoD)
- [ ] End-to-end PDF generation tested across 20 sample parcels.
- [ ] Cryptographic SHA-256 verification endpoint live and tested.
- [ ] PayFast/Stripe checkout integration verified in sandbox.
- [ ] Accessibility and performance budgets passed.

---

## 37. Traceability Matrix
- **PRD:** `PRD-FR-025`, `PRD-FR-035`
- **TRD:** `TRD-INT-005`, `TRD-SEC-007`
- **FLOW:** `FLOW-010`
- **UX:** `UX-025`, `UX-045`
- **DB:** `DB-ENT-026`, `DB-ENT-027`
- **CAP:** `CAP-010`, `CAP-023`
- **BACKLOG:** `PBI-007`
- **RESEARCH:** `RES-001`, `RES-003`

---
*End of Feature Specification FEAT-REP-001*
