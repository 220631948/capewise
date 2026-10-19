<!--
FILE: docs/features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md
PURPOSE: Expanded feature brief with source/legal/readiness gates for Cryptographically Sealed Feasibility Dossier PDF Export.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-PERM-004 — Cryptographically Sealed Feasibility Dossier PDF Export

## Document Control
- **Status:** `PROPOSED` — documented intent/research; implementation readiness and evidence gates remain open.
- **Priority:** `P1` (Primary Commercial Deliverable Anchor)
- **Spec Level:** LEVEL B (expanded brief; Level A promotion blocked on complete contracts and evidence)
- **Owner:** PDF Generation Specialist / FinOps Lead
- **Product Domain:** Permitting & Land Use Feasibility (`PERM` / Domain 13)
- **Source Documents:** `SRC-031`, `SRC-036` (Report Engine), DMS 2015
- **Related ADRs:** `docs/decisions/ADR-0018-assessment-execution-orchestration.md`, `docs/decisions/ADR-0021-commercial-entitlement-report-lifecycle.md`

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `proposed`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** LATER; shared report lifecycle, legal sources and acceptance first.
- **Required boundary:** This is a PermitWise report variant: REP-001 owns artifact orchestration and REP-002 integrity. Preserve historical versions privately and distinguish an assessment revision from a live reassessment.
- **Acceptance / adverse case:** Tampered PDF bytes must fail a defined artifact verification scheme; JSON record lookup alone cannot pass that test; public verification reveals no tenant/owner PII; unresolved source interpretation blocks release.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary

This is a PermitWise report variant: REP-001 owns artifact orchestration and REP-002 integrity. Preserve historical versions privately and distinguish an assessment revision from a live reassessment.

LATER; shared report lifecycle, legal sources and acceptance first. Current code is scenario support or partial plumbing, not official planning approval, legal clearance or validated approval probability. Timing/financial targets in inherited seed material are unvalidated hypotheses.

---

## 2. Customer Problem
Property developers, land buyers, and financial underwriters currently spend tens of thousands of rands commissioning fragmented due diligence reports from town planners, environmental consultants, and conveyancers:
1. Reports are delivered as loose Word documents or unverified PDFs that can easily be manipulated or tampered with before reaching investment partners.
2. Reports quickly become outdated, and third parties cannot verify whether the document accurately reflected official municipal data at the time of compilation.
3. Generating a consolidated due diligence pack requires days of manual copy-pasting from municipal portals, GIS software, and legal tables into PDF layout software.

Historical seed intent (not a new ADR ratification) states: **"Preserve immutable historical reports, with separate live reassessments; never silently rewrite purchased report findings."**

---

## 3. Target Users & Personas
- **Real Estate Developers:** Submitting verified due diligence dossiers to bank credit committees and equity partners.
- **Conveyancers & Property Attorneys:** Appending independent statutory land use dossiers to commercial deeds of sale.
- **Commercial Property Brokers:** Distributing high-authority investment memoranda to prospective buyers.

---

## 4. Jobs To Be Done (JTBD)
- **JTBD 1:** When I complete a feasibility evaluation on an erf, I want to export a high-resolution, branded PDF dossier in under 15 seconds, so that I can immediately share it with my investment committee.
- **JTBD 2:** When an external investor or municipal official receives a CapeWise dossier, I want them to scan a QR code or visit a public verification link, so that they can confirm the report is authentic and has not been altered.
- **JTBD 3:** When municipal regulations change months after a report was issued, I want the original report to retain a historically identifiable version under an agreed retention/access policy, so that our investment records remain legally auditable.

---

## 5. Detailed Functional Requirements

### 5.1 Multi-Page Publication-Grade Dossier Structure
- **FR-PERM-004.1:** Target report may use the existing REP-001/PDF rendering pipeline. No new renderer/package/server-side browser dependency is selected. Proposed content, each subject to evidence gates:
  - **Cover Page:** High-resolution orthophoto / satellite plate of the erf, official SG26 code, erf number, allotment area, assessment timestamp, and cryptographic SHA-256 seal.
  - **Page 1: Executive Feasibility Summary:** High-level feasibility verdict, base zoning rights, Permitted Rights schedule, and overall Opportunity Score (0–100).
  - **Page 2: Statutory Zoning & Permitted Uses:** Complete schedule of Primary, Additional, and Consent uses under DMS 2015 with section citations.
  - **Page 3: Departure Risk & Blocker Audit:** Hard regulatory blocker checklist, mathematical departure deltas (height, bulk, setbacks), and public participation requirements.
  - **Page 4: Spatial Overlays & Environmental Hazards:** Map graphics of intersecting overlays (Heritage HPOZ, 1:100yr Floodlines, Coastal setback, PT1/PT2 parking zones).
  - **Page 5: 3D Massing & Bulk Yield:** 3D perspective rendering of permissible volumetric building envelope and consolidated floor space yield metrics.
  - **Page 6: Provenance, Legal Disclaimers & Verification:** Full provenance table listing data publishers, dataset retrieval dates, and mandatory non-statutory advisory legal disclaimer.

### 5.2 Cryptographic Tamper-Evidence & Public Verification (`PBI-033` (shared with REP-002; PBI-035 owns amendment detection/reassessment))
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

Reuse REP-001 report lifecycle/orchestration and REP-002 verification contracts. Observed GET /api/reports/verify/:sealId performs a stored-record lookup, not final-PDF verification. A response field evidenceHashMatches cannot be asserted without specifying the artifact, expected digest, algorithm/version and comparison performed. Public fields must avoid private tenant/owner/source disclosure. No new independent report store/queue/renderer or API implementation is authorized.

---

## 7. Acceptance Criteria (Definition of Done)

1. Generated content includes only source-qualified modules and explicit gaps; source/legal/scoring prerequisites cannot be hidden behind a polished six-page report.
2. Preserve version/source appendix/private historical artifact and separate reassessment; no permanence/immutability guarantee from mutable server storage alone.
3. Tamper with final PDF: the future artifact-bound verification scheme fails; record lookup alone does not pass.
4. Unauthorized/cross-tenant report access is denied; public verification exposes only approved minimal metadata.
5. No SHA-256 digest is called a digital signature, certified fact or municipal approval. Performance and accessible PDF/text must be verified before their release claims.

---
