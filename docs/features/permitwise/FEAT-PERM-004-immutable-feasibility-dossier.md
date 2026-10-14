<!--
FILE: docs/features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md
PURPOSE: Level A Implementation-Ready Feature Specification for Cryptographically Sealed Feasibility Dossier PDF Export.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Product Feature Specification)
-->

# FEAT-PERM-004 — Cryptographically Sealed Feasibility Dossier PDF Export

## Document Control
- **Status:** `PROPOSED` (Gate 1 Approved, Specification Authored)
- **Priority:** `P1` (Primary Commercial Deliverable Anchor)
- **Spec Level:** LEVEL A (Implementation-Ready)
- **Owner:** PDF Generation Specialist / FinOps Lead
- **Product Domain:** Permitting & Land Use Feasibility (`PERM` / Domain 13)
- **Source Documents:** `SRC-031`, `SRC-036` (Report Engine), DMS 2015
- **Related ADRs:** `docs/decisions/ADR-0018-assessment-execution-orchestration.md`, `docs/decisions/ADR-0021-commercial-entitlement-report-lifecycle.md`

---

## 1. Executive Summary
The Cryptographically Sealed Feasibility Dossier PDF Export generates a publication-grade, multi-page property intelligence and land use due diligence document suitable for institutional investment committees, commercial banks, and municipal planning submissions. Aggregating cadastral boundary surveys, base zoning rights, departure risk analysis, environmental overlays, 3D building massing perspectives, and grounded AI narrative synthesis, the dossier is digitally signed with a cryptographic SHA-256 content seal. Any stakeholder can independently verify the authenticity and unaltered integrity of the document at a public verification URL (`/verify/:sealId`).

---

## 2. Customer Problem
Property developers, land buyers, and financial underwriters currently spend tens of thousands of rands commissioning fragmented due diligence reports from town planners, environmental consultants, and conveyancers:
1. Reports are delivered as loose Word documents or unverified PDFs that can easily be manipulated or tampered with before reaching investment partners.
2. Reports quickly become outdated, and third parties cannot verify whether the document accurately reflected official municipal data at the time of compilation.
3. Generating a consolidated due diligence pack requires days of manual copy-pasting from municipal portals, GIS software, and legal tables into PDF layout software.

Confirmed Decision #4 dictates: **"Preserve immutable historical reports, with separate live reassessments; never silently rewrite purchased report findings."**

---

## 3. Target Users & Personas
- **Real Estate Developers:** Submitting verified due diligence dossiers to bank credit committees and equity partners.
- **Conveyancers & Property Attorneys:** Appending independent statutory land use dossiers to commercial deeds of sale.
- **Commercial Property Brokers:** Distributing high-authority investment memoranda to prospective buyers.

---

## 4. Jobs To Be Done (JTBD)
- **JTBD 1:** When I complete a feasibility evaluation on an erf, I want to export a high-resolution, branded PDF dossier in under 15 seconds, so that I can immediately share it with my investment committee.
- **JTBD 2:** When an external investor or municipal official receives a CapeWise dossier, I want them to scan a QR code or visit a public verification link, so that they can confirm the report is authentic and has not been altered.
- **JTBD 3:** When municipal regulations change months after a report was issued, I want the original report to remain permanently accessible and immutable, so that our investment records remain legally auditable.

---

## 5. Detailed Functional Requirements

### 5.1 Multi-Page Publication-Grade Dossier Structure
- **FR-PERM-004.1:** System shall generate a clean, branded PDF dossier (A4 Portrait) utilizing `@react-pdf/renderer` or server-side Puppeteer:
  - **Cover Page:** High-resolution orthophoto / satellite plate of the erf, official SG26 code, erf number, allotment area, assessment timestamp, and cryptographic SHA-256 seal.
  - **Page 1: Executive Feasibility Summary:** High-level feasibility verdict, base zoning rights, Permitted Rights schedule, and overall Opportunity Score (0–100).
  - **Page 2: Statutory Zoning & Permitted Uses:** Complete schedule of Primary, Additional, and Consent uses under DMS 2015 with section citations.
  - **Page 3: Departure Risk & Blocker Audit:** Hard regulatory blocker checklist, mathematical departure deltas (height, bulk, setbacks), and public participation requirements.
  - **Page 4: Spatial Overlays & Environmental Hazards:** Map graphics of intersecting overlays (Heritage HPOZ, 1:100yr Floodlines, Coastal setback, PT1/PT2 parking zones).
  - **Page 5: 3D Massing & Bulk Yield:** 3D perspective rendering of permissible volumetric building envelope and consolidated floor space yield metrics.
  - **Page 6: Provenance, Legal Disclaimers & Verification:** Full provenance table listing data publishers, dataset retrieval dates, and mandatory non-statutory advisory legal disclaimer.

### 5.2 Cryptographic Tamper-Evidence & Public Verification (`PBI-035`)
- **FR-PERM-004.2:** Prior to PDF rendering, the canonical assessment JSON payload is hashed using SHA-256:
  $$\text{SealHash} = \text{SHA-256}(\text{CanonicalJSON}(\text{AssessmentData}))$$
- **FR-PERM-004.3:** Seal is registered in Firestore `/report_seals/{sealId}` with metadata: `tenantId`, `erfId`, `createdAt`, `hash`, `dmsVersion`.
- **FR-PERM-004.4:** PDF footer displays a verification QR code and URL: `https://capewise.io/verify/:sealId`.
- **FR-PERM-004.5:** Public verification endpoint `GET /api/reports/verify/:sealId` returns verified document status without exposing private tenant information.

### 5.3 Commercial Entitlement & Paywall Intercept (ADR-0021)
- **FR-PERM-004.6:** Exporting the full dossier requires valid tenant quota or one-off payment authorization.
- **FR-PERM-004.7:** Free guest users can preview a redacted 1-page sample with watermarked overlays.

---

## 6. Technical Architecture & Data Contracts

### 6.1 Verification API Contract
```typescript
// GET /api/reports/verify/:sealId
interface ReportVerificationResponse {
  sealId: string;
  isValid: boolean;
  erfNumber: number;
  allotmentArea: string;
  asOfDate: string; // ISO 8601
  statutoryDmsVersion: string;
  evidenceHashMatches: boolean;
  disclaimer: string;
}
```

---

## 7. Acceptance Criteria (Definition of Done)
1. Complete 6-page PDF compiles and downloads in under 12 seconds.
2. PDF includes verifiable QR code linking to public verification endpoint.
3. Modifying a single character in the underlying assessment record causes the verification endpoint to report `evidenceHashMatches: false`.
4. Exporting without valid quota returns `HTTP 402 Payment Required`.
5. Non-statutory legal disclaimer is prominently displayed on the cover and footer of every page.
