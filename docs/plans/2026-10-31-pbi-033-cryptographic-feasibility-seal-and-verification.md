<!--
FILE: docs/plans/2026-10-31-pbi-033-cryptographic-feasibility-seal-and-verification.md
PURPOSE: Authoritative PRAR-X Level A TDD Implementation Plan for PBI-033 (Cryptographic Feasibility Seal & Verification Endpoint); defines public verification API, byte-level artifact tamper detection, public certificate UI, and zero-PII attestation contracts.
LAST-VERIFIED: 2026-11-05 (addendum: commercial trust lifecycle + verification-conflation correction; see §11)
AUTHORITY: High (Implementation Plan); §11 records owner decisions not yet implemented.
CHANGE NOTES:
  - 2026-11-05: Added §11 commercial trust-lifecycle addendum (QDR-130..137) and recorded that metadata-only verification currently reports `artifactVerified: true` when a digest is on record, which the plan must treat as a defect, not an acceptance. No product code changed.
  - 2026-10-31 (Implementation & Quality Verification, SPEC-UPDATE-074): Full implementation delivered across all 4 TDD phases under owner approvals QDR-094..100. Implemented canonical `ReportVerificationService.ts` with dual verification (`handleReportVerification`, `handleArtifactVerification`), zero-PII POPIA sanitization, shortcode & 64-char hex resolution, decoupled claims, and ADR-0022 scheme amendment currency notices. Updated `server.ts` to wire `GET /api/reports/verify/:sealId` and mount `POST /api/reports/verify/:sealId/artifact` under `planningLimiter`. Authored public client verification page `src/pages/VerifyReportPage.tsx` with WebCrypto drag-and-drop hash verification and mounted `/verify` & `/verify/:sealId` in `src/App.tsx`. Authored test suites `scripts/pbi033.cryptographic_seal_verification.test.ts` (11/11 PASS) and `src/pages/__tests__/VerifyReportPage.unit.test.ts` (2/2 PASS) wired into `test:quality` (165/165 PASS). All repository quality gates passing.
  - 2026-10-31 (Plan authoring, SPEC-UPDATE-073): Authored comprehensive PRAR-X Level A TDD Implementation Plan under QDR-094..100 and SPEC-UPDATE-073. Specifies public verification endpoint GET /api/reports/verify/:sealId, artifact byte comparison POST /api/reports/verify/:sealId/artifact, public client verification page /verify/:sealId in src/App.tsx, ReportSealStore integration with pdfBinarySha256, independent statutory claims (PBI-042), and ADR-0022 by-law amendment currency notices.
-->

# PBI-033 — Cryptographic Feasibility Seal & Verification Endpoint: PRAR-X TDD Implementation Plan

> **Status:** `IMPLEMENTED & VERIFIED` — Phase 1–4 complete; 13/13 TDD unit/contract tests passing; all quality gates green.  
> **Planning authority:** QDR-094..100 (PRAR-X design interview, 2026-10-31); [SPEC-UPDATE-073 & SPEC-UPDATE-074](../planning/14-SPECIFICATION-UPDATE-REGISTER.md).  
> **Backlog:** `PBI-033`, `SECURITY`, `P1` (Core Trust & Verification), Score **48/60**, `WAVE-4`; [owner record](../planning/05-PRODUCT-BACKLOG.md).  
> **Parent Feature:** [`FEAT-PERM-004`](../features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md) (Feasibility Dossier & Tamper-Evident Report Sealing).  
> **Related ADRs:** [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md) (Assessment Execution Orchestration), [`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md) (Report Seal Engine & Commercial Entitlement), [`ADR-0022`](../decisions/ADR-0022-regulatory-change-and-report-validity.md) (Regulatory Change & Report Validity), [`ADR-0027`](../decisions/ADR-0027-solar-storage-architecture.md) (A7: Byte-level artifact hashing).  
> **Queue Location:** [`15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md) §1.B `NEXT` / §1.D `BLOCKED`.  

---

## 1. Executive Summary & Problem Statement

Commercial real estate transactions, architectural massing studies, and municipal departure applications rely heavily on feasibility reports when pitching to institutional banks, debt providers, and private equity investors. If a printed or forwarded PDF dossier can be easily altered (e.g. inflating permissible floor area, suppressing height restrictions, or tampering with municipal rates rebates) without detection, CapeWise's institutional credibility is destroyed, exposing stakeholders to severe conveyancing and financial liabilities.

While `PBI-032` (Feasibility Dossier Generation) and `PBI-042` (Report Seal Engine Byte Hashing) implemented the underlying hashing algorithms (`ReportSealEngine.ts`) and PDF byte digestion (`pdfBinarySha256`), CapeWise currently lacks:
1. **Artifact-Bound Public Verification API:** `GET /api/reports/verify/:sealId` currently performs a simple metadata record lookup. It does not provide an endpoint or query mode (`POST /api/reports/verify/:sealId/artifact` or `?artifactSha256=...`) for reviewing banks, auditors, or conveyancers to verify an actual PDF file's bytes against the sealed digest.
2. **Dedicated Public Verification Web Page (`/verify/:sealId`):** When a reviewer scans the QR code printed on every CapeWise PDF (`https://capewise.io/verify/CW-XXXXXXXX`), the current client application lacks a public verification page in `src/pages/` and router mapping in `src/App.tsx`.
3. **Statutory Claim Decoupling & POPIA Sanitization:** Public verification must explicitly separate integrity, issuer authenticity, data truth, and SACPLAN professional approval claims (`PBI-042 AC-042-06`), while strictly scrubbing private tenant references, billing IDs, and personal owner identities (POPIA Act 4 of 2013).
4. **By-Law Amendment Currency Advisories (`ADR-0022`):** Reports sealed under older statutory by-law schedules (e.g. DMS 2015 Amendment v2.3) must preserve immutable byte verification while presenting an advisory banner if the municipal scheme has been amended since report issuance.

`PBI-033` delivers an end-to-end, tamper-evident cryptographic verification system that allows any third party—without logging in—to instantly verify the authenticity, document integrity, and statutory currency of CapeWise feasibility dossiers.

---

## 2. Interactive Socratic Interview Decisions (QDR-094..100)

The following architectural decisions govern this plan, formally recorded in [`DECISION-RECORDS.md`](../engineering/DECISION-RECORDS.md):

- **QDR-094 (Task Selection):** `PBI-033` selected as the highest-priority eligible planning task in CapeWise (`P1`, Score `48/60`, `FEAT-PERM-004`).
- **QDR-095 (Dual Verification Architecture):** Metadata lookup (`GET /api/reports/verify/:sealId`) paired with artifact byte verification (`POST /api/reports/verify/:sealId/artifact` / `?artifactSha256=...`). Pair with a public `/verify/:sealId` client page featuring client-side drag-and-drop hash verification.
- **QDR-096 (Explicit Profile Classification & Independent Claims):** Disclose `profileType` (`TIER_1_FACTUAL` vs `TIER_2_FEASIBILITY`) alongside the four decoupled claims from `PBI-042` (integrity, authenticity, source truth, SACPLAN disclaimer), preventing third parties from confusing factual property extracts with pre-feasibility planning departure scenarios.
- **QDR-097 (Identifier Resolution & Structured 404):** Case-insensitive support for both 8-character shortcodes (`CW-XXXXXXXX`) and 64-character full SHA-256 digests. If unregistered, return a structured 404 payload with a lookup form and guidance.
- **QDR-098 (ADR-0022 Scheme Amendment Advisory):** Dual status preserving cryptographic integrity while displaying an advisory banner if the municipal planning by-law schedule has been amended since the report was issued.
- **QDR-099 (Public Verification Page):** Mount public route `/verify/:sealId` under `PublicLayout` in `src/App.tsx` with responsive certificate layout, semantic tokens (`surface-50..900`), and drag-and-drop hash verification.
- **QDR-100 (Abuse & Rate Limiting Defense):** Dedicated IP rate limiting (`planningLimiter`, 60 req/min), in-memory caching of hot seals, and enumeration defense.

---

## 3. System Architecture & Verification Lifecycle

```mermaid
flowchart TD
    subgraph ThirdParty["Third-Party Reviewer / Bank Auditor"]
        QR["Scan QR Code on PDF"] --> URL["Navigate to https://capewise.io/verify/:sealId"]
        PDF["Hold Downloaded / Printed PDF File"] --> DROP["Drag & Drop PDF onto Verification Page"]
    end

    subgraph Client["Public Frontend (React 19 / Vite)"]
        URL --> PAGE["VerifyReportPage.tsx (/verify/:sealId)"]
        PAGE --> GET_API["GET /api/reports/verify/:sealId"]
        DROP --> HASH["Compute SHA-256 via WebCrypto API"]
        HASH --> POST_API["POST /api/reports/verify/:sealId/artifact"]
    end

    subgraph Server["Express API & Security Boundary"]
        GET_API --> LIMITER["Rate Limiter (planningLimiter)"]
        POST_API --> LIMITER
        LIMITER --> STORE["ReportSealStore.ts"]
        STORE --> FIRESTORE["Firestore /report_seals/{sha256}"]
        STORE --> MEMORY["In-Memory Ledger Fallback"]
    end

    subgraph Claims["Independent Attestation Engine (PBI-042)"]
        STORE --> C1["Integrity Claim (SHA-256 byte match)"]
        STORE --> C2["Authenticity Claim (ReportSealEngine)"]
        STORE --> C3["Source Truth Claim (CoCT GV2025/DMS)"]
        STORE --> C4["SACPLAN Disclaimer (Non-Statutory)"]
        STORE --> C5["ADR-0022 By-Law Currency Check"]
    end

    C1 --> CERT["Render Verified Certificate Badge"]
    C2 --> CERT
    C3 --> CERT
    C4 --> CERT
    C5 --> CERT
```

---

## 4. Current Code Baseline & Gaps Analysis

| Component | Current State | Required State for PBI-033 | Status / Gap |
|---|---|---|---|
| `GET /api/reports/verify/:sealId` | Returns stored record metadata from `ReportSealStore` or `DOSSIER_VERIFICATION_LEDGER` (`server.ts:7175-7240`). | Support `?artifactSha256=...` query parameter; return `profileType`, decoupled claims (`PBI-042`), and `isStatuteCurrent` flag (`ADR-0022`). | Gap: Missing claim decoupling, profile classification, and query hash check. |
| `POST /api/reports/verify/:sealId/artifact` | Non-existent in `server.ts`. | Accepts multipart/form-data PDF file or raw bytes; hashes bytes and calls `ReportSealStore.verifyArtifactIntegrity()`. | Gap: No artifact verification endpoint exists on the server. |
| `src/pages/VerifyReportPage.tsx` | Non-existent. | Standalone public verification page displaying seal certificate, property summary, claim cards, and drag-and-drop file hash verifier. | Gap: Missing public UI page. |
| `src/App.tsx` | Routes contain no `/verify/:sealId` entry under `PublicLayout`. | Mount lazy-loaded `VerifyReportPage` at `/verify/:sealId` and `/verify`. | Gap: Route not mounted in router. |
| `ReportSealStore.ts` | Contains `verifyArtifactIntegrity()` (lines 120-168) with 4 claims, but is not consumed by `server.ts` HTTP routes. | Wire `verifyArtifactIntegrity()` directly into Express verification handlers with audit logging. | Gap: Method exists but is unexposed to HTTP callers. |
| Test Coverage | `scripts/report-seal-verification-routes.test.ts` contains only a 1-test contract stub. | Comprehensive TDD test suite covering shortcode resolution, 64-char hex, byte comparison, tamper detection, 404 handling, and rate limits. | Gap: Needs standalone TDD suite. |

---

## 5. Data Contracts & Interface Specifications

### 5.1 Public Verification Response Contract

```typescript
export interface PublicSealVerificationResponse {
  status: 'verified' | 'tampered' | 'unregistered';
  sealId: string;                        // Full 64-char SHA-256 Hex
  shortCode: string;                     // e.g. "CW-4B2110C8"
  reportType: 'feasibility_dossier' | 'due_diligence_dossier' | 'valuation_objection_pack' | 'site_assembly_memo';
  profileType?: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
  
  // Public Factual Property Snapshot (Zero POPIA PII)
  erfNumber: string;
  allotmentArea: string;
  valuationZar: number;
  monthlyRatesZar: number;
  zoningCode: string;
  coordinates: [number, number];        // [lng, lat]
  generatedAt: string;                  // ISO 8601
  verifiedAt: string;                   // ISO 8601
  
  // Artifact Byte Binding (PBI-042 / PBI-033)
  pdfBinarySha256?: string;
  artifactVerified?: boolean;
  
  // Independent Claim Fields (PBI-042 AC-042-06)
  claims: {
    integrityClaim: string;              // Byte match attestation
    issuerAuthenticityClaim: string;     // Issued by CapeWise ReportSealEngine
    sourceTruthClaim: string;            // Municipal dataset provenance
    professionalApprovalClaim: string;   // Advisory only / SACPLAN boundary
  };
  
  // ADR-0022 Statutory By-Law Currency
  statutoryCurrency: {
    isCurrent: boolean;
    statutorySchemeVersion: string;     // e.g. "CoCT DMS 2015 (Amendment 2026)"
    schemeEffectiveDate: string;
    advisoryNotice?: string;
  };
  
  attestationText: string;
}
```

### 5.2 Artifact Verification Request (`POST /api/reports/verify/:sealId/artifact`)

```typescript
// Multipart file upload or JSON with precomputed SHA-256:
export interface ArtifactVerificationRequest {
  artifactSha256?: string;               // Optional client-computed 64-char hex
  file?: Express.Multer.File;            // Optional direct PDF binary stream
}
```

---

## 6. Step-by-Step TDD Implementation Sequence

### Phase 1: Route Contract Tests & Test Suite Authoring
- **Target Files:** `scripts/pbi033.cryptographic_seal_verification.test.ts`.
- **Tasks:**
  1. Author failing Red test suite in `scripts/pbi033.cryptographic_seal_verification.test.ts` covering:
     - Shortcode resolution (`CW-XXXXXXXX`) and full 64-char digest.
     - Unregistered seal returns structured 404 with guidance.
     - Successful metadata retrieval without PII leak (POPIA §5/§6).
     - Artifact byte verification: unaltered PDF bytes return `status: 'verified'` and `artifactVerified: true`.
     - Tampered PDF bytes return `status: 'tampered'` and `artifactVerified: false`.
     - ADR-0022 statutory currency advisory evaluation.
     - Rate-limiter enforcement on burst queries.

### Phase 2: Server API & Store Integration
- **Target Files:** `server.ts`, `src/services/reports/ReportSealStore.ts`, `src/services/reports/types.ts`.
- **Tasks:**
  1. Update `GET /api/reports/verify/:sealId` in `server.ts` to support `?artifactSha256=...` and return decoupled claims + `statutoryCurrency`.
  2. Implement `POST /api/reports/verify/:sealId/artifact` in `server.ts` utilizing `ReportSealStore.verifyArtifactIntegrity()`.
  3. Ensure all private tenant identifiers, billing keys, and owner names are strictly scrubbed at the serialization boundary.
  4. Run `npx tsx --test scripts/pbi033.cryptographic_seal_verification.test.ts` to verify API Green.

### Phase 3: Public Verification Client Page
- **Target Files:** `src/pages/VerifyReportPage.tsx`, `src/App.tsx`.
- **Tasks:**
  1. Author `src/pages/VerifyReportPage.tsx` using `PublicLayout`, semantic design tokens (`surface-50..900`), and WCAG AA contrast.
  2. Render official Trust Certificate with status badge, factual property metadata, and 4 independent claim cards.
  3. Implement drag-and-drop PDF dropzone computing SHA-256 client-side via `crypto.subtle.digest('SHA-256', buffer)`.
  4. Display immediate visual indicator: green shield for verified match, red warning for tampered file, neutral for unverified.
  5. Lazy-load and mount route `/verify/:sealId` and `/verify` in `src/App.tsx`.

### Phase 4: Quality Gate Registration & Cross-Suite Regression
- **Target Files:** `package.json`, `docs/plans/2026-10-31-pbi-033-cryptographic-feasibility-seal-and-verification.md`.
- **Tasks:**
  1. Add `scripts/pbi033.cryptographic_seal_verification.test.ts` to `test:quality` in `package.json`.
  2. Verify all quality gates: `tsc --noEmit`, `eslint`, `test:quality`, `security:gate`, `governance:gate`, `docs:links`.
  3. Perform live browser verification of `/verify/:sealId` using Playwright automation.

---

## 7. Mandatory Quality Gates & Verification Standards

```bash
# Gate 1: Type Checking
npx tsc --noEmit

# Gate 2: Linting
npx eslint src/pages/VerifyReportPage.tsx server.ts --quiet

# Gate 3: Test Quality (100% of registered tests passing)
npm run test:quality

# Gate 4: Security & Secrets Scan
npm run security:gate -- --worktree

# Gate 5: Governance Leak Verification
npm run governance:gate -- --dir .

# Gate 6: Documentation Link Integrity
npm run docs:links
```

---

## 8. Non-Goals & Scope Boundaries

- **NO Digital Signatures Claim:** Never label an SHA-256 digest or cryptographic seal as a "digital signature" under the Electronic Communications and Transactions Act (ECTA 25 of 2002) or official municipal approval.
- **NO Private Tenant Disclosure:** Public verification responses must never disclose tenant organisation names, user IDs, or billing subscriptions.
- **NO Fee for Verification:** Public verification is 100% free and requires zero login credentials.
- **NO Direct Ingestion:** Does not alter cadastre or valuation datasets.

---

## 9. Handoff & Rollback Strategy

- **Handoff State:** `IMPLEMENTATION_COMPLETE`. All 4 TDD phases delivered, tested, and quality-gated.
- **Rollback Strategy:** All changes are strictly additive:
  - If `/api/reports/verify/:sealId/artifact` causes performance regressions, the server can fall back to the existing metadata lookup route without breaking existing PDF QR codes.
  - The public `/verify/:sealId` client route operates independently of authenticated workspace bundles.

---

## 10. Implementation & Verification Evidence (2026-10-31)

### A. TDD Test Execution
- `scripts/pbi033.cryptographic_seal_verification.test.ts`: **11/11 PASS** (12.6ms)
  1. Seal Identifier Validation (`isValidSealIdentifier`)
  2. Identifier Normalization (`normalizeSealIdentifier`)
  3. POPIA Zero-PII Sanitization (`sanitizePublicVerification`)
  4. Profile Classification & Decoupled Claims (QDR-096)
  5. ADR-0022 Scheme Amendment Currency Evaluation
  6. Artifact Byte Verification (Matching vs Tampered Bytes)
  7. Query Parameter `?artifactSha256` Evaluation on GET
  8. Unregistered Seal Returns Structured 404 (QDR-097)
  9. `POST /api/reports/verify/:sealId/artifact` Evaluates Bytes
  10. `server.ts` Route Mounting & Security Contracts
- `src/pages/__tests__/VerifyReportPage.unit.test.ts`: **2/2 PASS** (0.9ms)
  1. `VerifyReportPage` exports valid React functional component
  2. `VerifyReportPage` React element creates without errors
- Quality Regression Suite: `npm run test:quality`: **165/165 PASS** across 15 test files.

### B. Verification Gates Summary
- `npx tsc --noEmit`: **0 diagnostics** (clean exit 0).
- `npx eslint src/services/reports/ src/pages/ server.ts src/App.tsx --quiet`: **clean** (exit 0).
- `npm run security:gate -- --worktree`: **PASS** (worktree clean, 0 secrets detected).
- `npm run governance:gate -- --dir .`: **PASS** (657 source files scanned; 0 governance leaks).
- `npm run docs:links`: **PASS** (997 markdown files scanned, 2395 links, 0 broken).
- `npm run docs:specs`: **PASS** (345/345 requirement and specification IDs valid).
- `npm run build`: **PASS** (Vite client bundle 3.72s, esbuild server bundle 1086ms).

---

## 11. Addendum 2026-11-05 — commercial trust lifecycle (`QDR-130`..`QDR-137`)

> **Planning decision only.** Nothing in this addendum authorises a route, store, client, storage, or schema change. The §10 evidence remains the dated record of what was built.

This plan proves that a registered artifact can be verified. It does not yet define the paid path that produces and recovers that artifact. Five owner decisions now bind that gap.

| Decision | Current-state evidence | Required change |
|---|---|---|
| **Registration failure: extend until fulfilled** (`QDR-130`) | `FeasibilityDossierExportModal.tsx:239-247` calls `handleRegisterSeal()` then downloads unconditionally; the register handler catches its own error, so a failed registration does not stop the export. | Block the sealed download until registration succeeds; do not consume the entitlement on failure; extend access until successful delivery. Requires a reviewed entitlement-duration and failure-recovery change — a client guard alone is not sufficient. |
| **Window starts at first download** (`QDR-131`) | The token is minted with `durationHours: 24` at payment (`PaymentGatewayService.ts:492,509,580`), so the window can expire before first delivery. | Start the 24 h at the first server-confirmed authorised delivery of the sealed artifact; record that instant on the order. |
| **Store the exact sealed bytes** (`QDR-135`) | `GET /api/commercial/artifacts/:sealId/download` sets PDF headers but returns JSON and states the PDF is not stored server-side (`server.ts:8080-8140`). | Persist the exact sealed bytes in private, order-scoped storage and stream those bytes; regeneration is not equivalent and breaks the digest. |
| **Verified-support guest recovery** (`QDR-136`) | No recovery path exists for a guest buyer. | Operator verifies the purchase out of band and reissues a short-lived, order-scoped link; no self-service email lookup. |
| **Retention gate before release** (`QDR-137`) | No artifact lifecycle policy exists. | No automated deletion until a retention and legal-hold policy is approved; deleting the only copy defeats recovery. |

### 11.1 Blocking defect: metadata lookup claims artifact verification

`ReportVerificationService.ts:188-190` sets `artifactVerified = true` on the metadata-only branch whenever the record carries `pdfBinarySha256`, even though no bytes were supplied or compared. The default lookup also returns `status: 'verified'` (`:308`). That conflates **registration** with **byte match**, and it directly contradicts `AC-042-02`: a tampered or substituted PDF would still see a verified label from the lookup path.

Required correction, before any sealed download is offered:

- The metadata-only path reports `artifactVerified` as `undefined`/`false` with an explicit "bytes not evaluated" state; it must never report `true`.
- Only `POST /api/reports/verify/:sealId/artifact` (or the `?artifactSha256=` path) may claim a byte match.
- The public page renders three distinct states: registered-but-not-checked, byte-verified, and mismatch. A green verified shield is reserved for the middle state.

### 11.2 Additional acceptance criteria (not yet met)

- `AC-033-12` — a failed seal registration produces no download, no entitlement consumption, and a retry path.
- `AC-033-13` — the 24 h window is anchored to first confirmed delivery and is visible on the order.
- `AC-033-14` — the download route streams the stored sealed bytes and their SHA-256 equals `pdfBinarySha256`.
- `AC-033-15` — a metadata-only verification response never sets `artifactVerified: true`.
- `AC-033-16` — guest recovery is operator-gated and the reissued link is order-scoped and short-lived.
- `AC-033-17` — no artifact deletion job exists until a retention policy is recorded.

Implementation of these criteria remains blocked on separate scoped approval; this addendum changes no code.
