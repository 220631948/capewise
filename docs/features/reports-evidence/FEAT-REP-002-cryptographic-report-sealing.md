<!--
FILE: docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md
PURPOSE: Feature requirements and evidence limits for Cryptographic Report Sealing & Public Verification Service.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-REP-002 — Cryptographic Report Sealing & Public Verification Service

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P1` (Institutional Trust Anchor & Viral Customer Acquisition Engine)
- **Spec Level:** LEVEL A (readiness conditional; see portfolio disposition)
- **Owner:** Principal Security Architect / Senior Fullstack Engineer
- **Product Domain:** Reports & Evidence Dossiers (`REP`)
- **Source Documents:** `SRC-007`, `SRC-010`, `SRC-023`, `SRC-025`, `SRC-026`
- **Last Reviewed:** 2026-10-07

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** Integrity automation deferred; report ID/revision/private delivered copy now.
- **Required boundary:** Canonical JSON hashing and persisted lookup are partial implementation. Define separately content integrity, issuer authenticity, evidence accuracy and professional acceptance; a SHA-256 digest alone proves none of the latter three.
- **Acceptance / adverse case:** Change downloaded PDF bytes and test the artifact-bound verification design; persistence failure cannot claim durable registration; unknown/revoked seal is explicit and public metadata excludes private tenant details.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary
Canonical JSON hashing and persisted lookup are partial implementation. Define separately content integrity, issuer authenticity, evidence accuracy and professional acceptance; a SHA-256 digest alone proves none of the latter three.

Integrity automation deferred; report ID/revision/private delivered copy now. Detailed functional requirements below describe the target; they are not proof of production capability or professional acceptance.

---

## 2. Customer Problem
Property due diligence reports shared as standard PDFs are vulnerable to post-generation tampering. Unscrupulous parties can edit numbers in Acrobat to misrepresent municipal valuations to mortgage lenders, alter zoning codes in planning disputes, or falsify rates arrears before closing property sales. Banks and conveyancing attorneys have no automated way to verify whether a submitted property report reflects authentic municipal data or fraudulent manipulation, forcing them to re-run expensive manual searches.

---

## 3. Target Users
- **Mortgage Credit Officers & Bank Underwriters:** Verifying property valuations submitted in commercial bond applications.
- **Conveyancing Attorneys:** Filing authenticated property condition certificates into transfer binders.
- **Municipal Officials & Planning Tribunals:** Verifying that submitted objection evidence matches official roll baselines.
- **Prospective Property Buyers:** Confirming the legitimacy of a seller's due diligence claims.

---

## 4. Jobs To Be Done
- **JTBD 1:** When I generate a commercial due diligence dossier, I want it sealed with an unalterable cryptographic hash, so that lenders and clients immediately trust its authenticity.
- **JTBD 2:** When I receive a CapeWise property report from a borrower, I want to scan the QR code on my phone, so that I can instantly verify that the report numbers match the original database record.
- **JTBD 3:** When an altered or fraudulent document is scanned, I want the verification page to clearly alert me of a cryptographic mismatch.

---

## 5. Business Value

Provide precisely scoped integrity and issuer assertions without implying municipal/professional factual certification. Public recipient verification is a possible later workflow, subject to privacy, abuse, revocation and artifact-binding requirements. It is not a first-customer acquisition guarantee.

---

## 6. Commercial Model

Deferred integrity automation. Pilot uses report/revision IDs, source appendix and a privately retained delivered copy. Later pricing/packaging is unvalidated and does not make public verification or its operating costs free by definition.

---

## 7. Current CapeWise State
`src/services/reports/ReportSealEngine.ts` hashes canonical JSON; `ReportSealStore.ts` persists a record using `.set`; `server.ts` includes report generation and a verification lookup. Existing lookup is not verification of downloaded PDF bytes, statutory facts or professional approval. No full artifact-integrity acceptance was run in this documentation task.

---

## 8. Gap Analysis
Canonical JSON hashing and persisted lookup are partial implementation. Define separately content integrity, issuer authenticity, evidence accuracy and professional acceptance; a SHA-256 digest alone proves none of the latter three.

Acceptance gap: Change downloaded PDF bytes and test the artifact-bound verification design; persistence failure cannot claim durable registration; unknown/revoked seal is explicit and public metadata excludes private tenant details.

---

## 9. In Scope
- Canonical JSON serialization of statutory data: `{ erf, valuation, zoning, rates, generatedAt, tenantId }`.
- Computation of SHA-256 cryptographic digest.
- Storage of seal metadata in Firestore `/report_seals/{sealId}`.
- Vector QR code generation linking to `https://capewise.co.za/verify/${sealId}` embedded into PDF footer.
- Public responsive web page displaying verified report summary and verification badge.
- Detection of expired or unverified seal queries.

---

## 10. Out of Scope
- Integration with external government blockchain ledgers or hardware security modules (HSMs).
- Digital signing of legal contracts (this verifies data payload authenticity, not legal contract signatures).

---

## 11. User Stories
- **`US-FEAT-REP-04`**: As a conveyancer, I want my generated reports to display "Verified Digital Seal #CW-xxxx" in the footer, so that clients know the report is genuine.
- **`US-FEAT-REP-05`**: As a bank auditor, I want to visit the URL printed on a report and see the official municipal valuation snapshot as of the generation date.
- **`US-FEAT-REP-06`**: As an unauthenticated visitor scanning a QR code, I want to see a "Generate Your Own Report" banner on the verification page.

---

## 12. Functional Requirements

- **FR-FEAT-REP-008:** State what is hashed: canonical evidence JSON and, for a PDF-integrity claim, the final artifact bytes or an explicitly defined verifiable binding scheme. Avoid self-referential embedding; define the algorithm/version and independent expected digest before implementing.
- **FR-FEAT-REP-009:** Define source snapshot, revision, issuer and access-controlled persistence; do not assume Firestore `.set` is immutable against privileged writers. Failed persistence must not claim a durably registered seal.
- **FR-FEAT-REP-010:** A future QR points to the precise assertion and minimal metadata, not an unconditional authentic/verified badge.
- **FR-FEAT-REP-011:** Separate content integrity, issuer authenticity, source accuracy and professional acceptance. A successful lookup only confirms a record was found.
- **FR-FEAT-REP-012:** Unknown, unavailable, revoked, superseded and failed-integrity states must be distinguishable. Preserve historical reports and separately linked reassessments; no silent rewrite.

---

## 13. Non-Functional Requirements
- **Performance:** Seal generation must add < 50ms to report compilation. Public verification page must load in < 500ms.
- **Security:** Public verification page must only display non-sensitive statutory property data; zero PII or user payment information may be exposed.
- **Availability:** Verification page must maintain 99.99% uptime.

---

## 14. User Flow

```mermaid
sequenceDiagram
    autonumber
    actor Officer as Bank Credit Officer
    participant PDF as Physical / Digital CapeWise PDF
    participant QR as QR Code Scanner (Mobile / Web)
    participant Web as CapeWise Public Portal (/verify/:sealId)
    participant DB as Firestore (/report_seals)

    PDF->>Officer: Officer inspects Page 1 footer (Displays QR + Seal ID)
    Officer->>QR: Scans QR code using smartphone camera
    QR->>Web: Opens https://capewise.co.za/verify/CW-8f4b2a9e
    Web->>DB: Query /report_seals/CW-8f4b2a9e
    alt Seal Found in Ledger
        DB-->>Web: Returns authentic snapshot (Erf 1234, Value: R4.5M, Rates: R2,850)
        Web-->>Officer: Renders Green Shield: "VERIFIED AUTHENTIC CAPEWISE DOSSIER"
        Web-->>Officer: Displays matched valuation and zoning parameters
    else Seal Not Found
        DB-->>Web: Null record
        Web-->>Officer: Renders Red Alert: "TAMPER WARNING — UNVERIFIED SEAL"
    end
```

---

## 15. UX / Screen Requirements
- **PDF Footer Component:**
  - High-resolution QR code (24x24mm).
  - Seal Badge: "CapeWise Cryptographic Seal: `CW-[8-char-hex]` · Sourced from City of Cape Town GV2025 Roll".
- **Public Verification Page (`VerifyReportPage.tsx`):**
  - Clean, institutional layout with CapeWise security shield header.
  - Large Green "VERIFIED AUTHENTIC" banner with generation timestamp.
  - Read-only property card: Erf Number, Allotment Area, Gazetted Valuation, Statutory Monthly Rates (`coctFY2025()`), Base Zoning.
  - Sticky bottom conversion banner: "Perform your own property due diligence on CapeWise → [Get Started Free]".

---

## 16. Data Requirements

Public metadata must be minimal and deliberately approved; property identity/coordinates/valuation can be linkable even without a name. Keep tenant identifiers, buyer contact, private report/source material and tokens out of public responses. Define retention/revocation/access to private snapshots; a digest is not anonymization.

---

## 17. Domain Model

```typescript
export interface ReportSealRecord {
  id: string;               // SHA-256 Hex Digest
  shortCode: string;        // e.g. "CW-A1B2C3D4"
  parcelId: string;
  erfNumber: string;
  allotmentArea: string;
  valuationZar: number;
  monthlyRatesZar: number;
  zoningCode: string;
  tenantId: string;
  generatedByUserId: string;
  generatedAt: string;      // ISO 8601
  expiresAt: string | null;
  reportType: 'due_diligence_dossier' | 'valuation_objection_pack' | 'site_assembly_memo';
  metadata: {
    clientIpHash: string;
    pdfByteLength: number;
  };
}
```

---

## 18. API Requirements

Observed `GET /api/reports/verify/:sealId` looks up a persisted record or memory ledger and returns fields with a verified label. It accepts no uploaded/downloaded PDF bytes and therefore cannot establish their integrity. Future response fields must name the exact checks performed, version and status, with minimal approved public metadata; any response/route change requires separate implementation authorization.

---

## 19. Authorization Matrix
- **`Public Guest`:** Unauthenticated public read access to `/verify/:sealId`.
- **`System`:** Write access restricted to backend PDF generation worker.

---

## 20. Entitlement & Commercial Access
- Seal registration is automatically provisioned for all valid paid dossier exports.

---

## 21. Integration Requirements
- **QR Code Engine:** Utilizes `qrcode` npm package to render SVG/PNG buffer embedded into `pdf-lib` document stream.

---

## 22. GIS Requirements
- Displays verified parcel centroid coordinates `[lng, lat]` on a static verification map widget.

---

## 23. AI Requirements
- *Not applicable to cryptographic hashing.*

---

## 24. Loading, Empty, Error & Offline States
- **Loading:** Institutional spinner: "Verifying cryptographic proof against CapeWise trust ledger...".
- **Invalid / Tampered:** High-contrast red card: *"Warning: The document you are checking has an invalid or expired seal."*

---

## 25. Accessibility Requirements
- Verification status announced via `role="status"` and `aria-live="polite"`.

---

## 26. Security & Privacy

Review enumeration, guessing, accidental property/tenant linkage, private snapshot access, privileged storage mutation, revocation and secrets/PII in logs. Authorization and issuer authenticity must be established independently of a public hash. No zero-PII/zero-risk or legally-defensible guarantee is made.

---

## 27. Observability & Logging
- Logged: `{ event: 'seal_verified', sealId, userAgent, clientIpHash }`.
- Alert triggered on high volumes of failed seal lookups (potential brute-force probe).

---

## 28. Analytics & Funnel Metrics
- Tracks `seal_qr_scanned` and `verification_page_to_signup_conversion`.

---

## 29. Acceptance Criteria

1. Change final downloaded PDF bytes: artifact-bound verification must fail under the documented design; a successful stored-record lookup is insufficient.
2. Alter canonical JSON: expected digest mismatch is reported without silently replacing the reference.
3. Force failed persistence/unknown/revoked record: explicit unregistered/unavailable/revoked outcome, no durable success label.
4. Unauthorized recipient sees no private tenant/buyer/source material; public fields are reviewed for linkage/enumeration.
5. Show integrity/issuer/source/professional claims separately; no VERIFIED AUTHENTIC shield based only on lookup.

These are future acceptance criteria, not tests run here.

---

## 30. Dependencies
- Upstream: `PBI-005` (Entitlements), `PBI-007` (Dossier Engine).

---

## 31. Research Questions

Define the intended threat model, final-PDF binding, independent expected digest/issuer proof, privileged storage policy, minimal public data and revocation/retention semantics. Existing SHA-256 and record lookup do not resolve these product/security decisions.

---

## 32. Risks
- Public verification may reveal linked property/tenant information; minimize metadata and review access, retention and enumeration.

---

## 33. Rollout Considerations
- Deploy with `WAVE-2` alongside first paid dossier exports.

---

## 34. Success Metrics
- > 15% of all exported dossiers receive at least one public QR verification scan.
- > 5% inbound registration conversion rate from verification page visitors.

---

## 35. Definition of Ready (DoR)
- [x] All 37 sections specified.
- [x] `/report_seals` schema defined.
- [ ] QR code generator package selected (`qrcode`).

---

## 36. Definition of Done (DoD)
- [ ] End-to-end seal generation and lookup test passing.
- [ ] Responsive public verification page live and tested on mobile browsers.
- [ ] PDF footer rendering verified.

---

## 37. Traceability Matrix
- **PRD:** `PRD-NFR-008`
- **TRD:** `TRD-SEC-007`
- **FLOW:** `FLOW-010`
- **UX:** `UX-045`
- **DB:** `DB-ENT-027`
- **CAP:** `CAP-023`
- **BACKLOG:** `PBI-006`
- **RESEARCH:** None

---
*End of Feature Specification FEAT-REP-002*
