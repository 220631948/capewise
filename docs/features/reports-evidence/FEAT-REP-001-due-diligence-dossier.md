<!--
FILE: docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md
PURPOSE: Level A Implementation-Ready Feature Specification for the Evidence-Sealed Property Due Diligence Dossier.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Feature Specification)
-->

# FEAT-REP-001 — Evidence-Sealed Property Due Diligence Dossier

## Document Control
- **Status:** `PARTIAL` (Prototype PDF pipeline exists in code; billing, sealing, and complete evidence tabs missing)
- **Priority:** `P1` (Top Commercial Priority — Primary Year-Round Monetization Anchor)
- **Spec Level:** LEVEL A (Implementation-Ready)
- **Owner:** Principal Product Architect / Lead Geospatial Engineer
- **Product Domain:** Reports & Evidence Dossiers (`REP`)
- **Source Documents:** `SRC-001`, `SRC-002`, `SRC-007`, `SRC-010`, `SRC-025`, `SRC-026`
- **Last Reviewed:** 2026-10-07

---

## 1. Executive Summary
The Evidence-Sealed Property Due Diligence Dossier is CapeWise's flagship commercial intelligence product. It consolidates five fragmented property intelligence domains—cadastral boundaries, statutory municipal valuation (GV2025), canonical monthly rates math (`coctFY2025()`), permissible zoning development rights (DMS 2015), and spatial environmental hazard flags—into a certified, publication-grade, tamper-evident PDF document secured by an immutable cryptographic SHA-256 seal. Sold either as a one-off transactional export (R350/report) or bundled into Professional SaaS subscriptions (R850/month), it serves as the year-round revenue engine for CapeWise.

---

## 2. Customer Problem
Property buyers, commercial investors, conveyancing attorneys, and real estate brokers in the Western Cape currently spend between 2 to 4 hours manually navigating five disconnected portals to evaluate a single property:
1. City of Cape Town CityMap portal for zoning and cadastral erf boundaries.
2. The gazetted Municipal Valuation Roll for general valuation (GV2025) and rates tariffs.
3. Deeds Office search engines (WinDeed/Lightstone) for registered title deed transfer histories.
4. Provincial spatial portals for floodline and environmental overlay restrictions.
5. Manual spreadsheets to compute complex multi-tier property rates and statutory rebates.

This fragmented manual process results in costly human error, slow deal turnaround times, and unverified data that cannot be presented with institutional confidence to lenders, buyers, or municipal tribunals.

---

## 3. Target Users
- **Commercial Property Brokers & Investors:** Requiring instant, authoritative site appraisal before submitting offers to purchase.
- **Conveyancing Attorneys:** Conducting mandatory property due diligence prior to drafting transfer deeds, billing the search cost directly to client disbursements.
- **Town Planning Consultants & Architects:** Preparing preliminary site feasibility assessments for clients.
- **Private Residential Buyers:** Seeking unbiased, source-backed evidence during high-value semigration property purchases in Cape Town.

---

## 4. Jobs To Be Done
- **JTBD 1:** When I am evaluating a potential property acquisition, I want to instantly download a comprehensive, verified due diligence dossier, so that I can identify statutory zoning restrictions, true municipal rates liabilities, and site constraints before committing capital.
- **JTBD 2:** When I am presenting a property analysis to a client or bank credit committee, I want the report to carry an immutable cryptographic verification seal and official source provenance, so that my professional advice is trusted and unimpeachable.
- **JTBD 3:** When I am conducting legal due diligence as a conveyancer, I want a single-page statutory summary that can be filed directly into the transaction binder.

---

## 5. Business Value
- **Direct Revenue Generation:** Establishes CapeWise's primary year-round cash flow engine, monetizing both casual visitors (R350/export) and high-volume professionals (R850–R2,450/month).
- **Viral Distribution Loop:** Every report shared between buyers, brokers, attorneys, and banks carries CapeWise branding and an active verification QR code, creating a zero-cost inbound customer acquisition loop.
- **Category Leadership:** Positions CapeWise above raw deeds portals (Lightstone) as the authoritative standard for urban property due diligence in South Africa.

---

## 6. Commercial Model
- **Monetization Mechanics:**
  - **Pay-Per-Export (Transactional):** `HYPOTHESIS`: **R350 per unwatermarked export** for casual/unauthenticated users via instant credit card/EFT checkout.
  - **Professional Subscription:** `HYPOTHESIS`: **R850 / month**, including 25 unwatermarked dossier exports per month plus unlimited map views.
  - **Developer / Team Subscription:** `HYPOTHESIS`: **R2,450 / month**, including unlimited dossier exports for up to 3 team members.
  - **Free / Guest Tier:** Watermarked PDF preview with redacted financial summary and disabled cryptographic seal.

---

## 7. Current CapeWise State
- **Implemented Code:**
  - `src/services/dossierPdfService.ts` (288 lines): Assembles multi-page PDF documents using `pdf-lib`.
  - `src/components/report/PropertyPDFReport.tsx` & `ReportPreflightModal.tsx`: Provides UI preflight dialog displaying selected parcel attributes.
  - `src/services/SpatialComputationService.ts`: Computes canonical `coctFY2025()` property rates and utility estimates.
- **Current Limitations:**
  - Zero payment or checkout gating exists; exports are currently triggered for free in the UI.
  - The generated PDF lacks the cryptographic SHA-256 seal and QR verification URL.
  - Environmental hazard and satellite NDVI layers are not yet compiled into the PDF layout.
  - PDFs lack watermarking for unauthorized/guest users.

---

## 8. Gap Analysis
1. Missing integration with Stripe / PayFast payment gateway (`ENAB-004`).
2. Missing server-side entitlement check verifying user plan or credit balance (`ENAB-005`).
3. Missing SHA-256 cryptographic digest calculation and public `/verify/:sealId` verification page (`ENAB-007`).
4. Missing dynamic watermark rendering for unpaid previews (`ENAB-009`).

---

## 9. In Scope
- Compilation of parcel boundaries, Surveyor-General erf number, and allotment area.
- Statutory CoCT GV2025 valuation and detailed canonical `coctFY2025()` rates breakdown.
- DMS 2015 town planning zoning classification, primary uses, floor factor, and height limits.
- High-resolution MapLibre aerial map snapshot of the property boundary.
- Environmental screening flags (floodline risk, wetland buffers, coastal management line).
- Cryptographic SHA-256 digest calculation, seal storage in Firestore, and footer QR code generation.
- Dynamic watermarking ("PREVIEW — EVIDENCE UNVERIFIED") for free tier downloads.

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
- **`FR-FEAT-REP-001`**: The system shall compile a multi-page PDF document using `pdf-lib` within 3.5 seconds of request execution.
- **`FR-FEAT-REP-002`**: The PDF shall display the official Surveyor-General 21-digit parcel key, erf number, and allotment area.
- **`FR-FEAT-REP-003`**: The PDF shall calculate monthly property rates strictly via `SpatialComputationService.coctFY2025()`, breaking down residential rebates and utility estimates.
- **`FR-FEAT-REP-004`**: The PDF shall include an embedded raster snapshot of the parcel boundary with surrounding context at 300 DPI resolution.
- **`FR-FEAT-REP-005`**: The system shall compute an SHA-256 cryptographic hash of the canonical parcel dataset and persist it to `/report_seals` in Firestore.
- **`FR-FEAT-REP-006`**: The system shall render a vector QR code linking to `https://capewise.co.za/verify/:sealId` in the bottom footer of every page.
- **`FR-FEAT-REP-007`**: The system shall stamp a translucent diagonal watermark across all pages if generated by a user without an active unwatermarked export entitlement.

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
- **Existing Data Sources:**
  - CoCT Erf Cadastre (`DATA-001`) — Parcel geometry, erf number, area in m².
  - CoCT GV2025 Valuation Roll (`DATA-002`) — Municipal market valuation in ZAR.
  - CoCT DMS 2015 Zoning (`DATA-003`) — Base zoning code, permissible FAR, setbacks.
- **New Data Created:**
  - Document Seal Record: Stored in Firestore `/report_seals` (`DB-ENT-027`).
- **Data Retention & Privacy:** Generated PDF copies cached in Azure Blob for 30 days. PII strictly scrubbed before persistence.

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
- **Endpoint:** `POST /api/reports/dossier`
- **Headers:** `Authorization: Bearer <FirebaseIdToken>`
- **Request Body:**
  ```json
  {
    "parcelId": "C01600000001234500000",
    "includeEnvironmental": true,
    "includeComparables": true,
    "exportFormat": "pdf"
  }
  ```
- **Responses:**
  - `200 OK`: `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="CapeWise-Dossier-ERF12345.pdf"`
  - `401 Unauthorized`: Missing or expired auth token.
  - `402 Payment Required`: User exceeds plan quota; returns `{ checkoutUrl: "https://payfast.co.za/..." }`.
  - `404 Not Found`: Parcel ID does not exist in cadastre.

---

## 19. Authorization Matrix
- **`Guest` (Unauthenticated):** Allowed to view preflight summary; PDF download returns watermarked low-resolution sample.
- **`standard_user` (Free Tier):** Allowed watermarked download; unwatermarked export requires pay-per-export checkout token.
- **`tenant_admin` / `standard_user` (Pro Tier):** Allowed 25 unwatermarked exports per month.
- **`tenant_admin` / `standard_user` (Team Tier):** Unlimited unwatermarked exports.
- **`super_admin`:** Unlimited unwatermarked exports with administrative bypass logging.

---

## 20. Entitlement & Commercial Access
- Server-side middleware `requireEntitlement('dossier_export')` checks:
  1. Does user possess an unspent transactional `export_token`?
  2. OR does user's tenant hold an active `professional` or `developer` subscription with `exports_used < monthly_quota`?
- Counter decrement executed atomically via Firestore transaction.

---

## 21. Integration Requirements
- **Azure Blob Storage:** Uploads compiled PDF to `dossiers/{tenantId}/{sealId}.pdf` generating a SAS URL valid for 24 hours.
- **PayFast / Stripe:** Webhook handler validates transaction completion and mints single-use export token.

---

## 22. GIS Requirements
- **Coordinate Reference System:** All spatial calculations executed in WGS84 (`EPSG:4326`).
- **Precision:** Coordinate coordinates rounded to 6 decimal places (~0.1m precision).
- **Cartographic Map Rendering:** Static map snapshot rendered via MapLibre canvas export at zoom 16, centered on parcel centroid, with parcel polygon outlined in CapeWise brand blue (`#0284c7`).

---

## 23. AI Requirements
- Spatial AI insights generated via `/api/spatial-analyze` may be optionally appended to Page 3 as an advisory note.
- **Mandatory AI Disclaimer:** Must be explicitly labeled: *"AI-generated analytical insight. Advisory only. Must be independently verified by a registered town planner."*

---

## 24. Loading, Empty, Error & Offline States
- **Loading State:** Preflight modal displays animated progress bar ("Compiling cadastral geometry... Calculating coctFY2025 rates... Applying cryptographic seal...").
- **Empty State:** If municipal valuation is missing, display explicit statutory notice: *"Property valuation not gazetted on GV2025 roll; supplementary roll inspection required."*
- **Error State:** Network failure triggers retry button with clear diagnostic error code.
- **Offline Mode:** Export disabled when offline; banner displays: *"PDF report compilation requires live municipal validation server connection."*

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
- `GIVEN` an authorized user on Erf 5432 Constantia
- `WHEN` they trigger "Export Due Diligence Dossier"
- `THEN` a valid multi-page PDF is streamed in under 3.5 seconds
- `AND` Page 1 contains the verified erf boundary, municipal valuation, and `coctFY2025()` rates
- `AND` Page 2 contains DMS 2015 zoning parameters and environmental hazard flags
- `AND` the document footer displays an SHA-256 verification QR code that resolves to `capewise.co.za/verify/:sealId`.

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
- [x] All 37 sections specified.
- [x] Data sources identified and accessible.
- [x] Preflight UI modal prototyped.
- [ ] Payment gateway and entitlement enablers completed (`ENAB-004`, `ENAB-005`).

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
