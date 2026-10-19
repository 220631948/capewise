<!--
FILE: docs/plans/2026-10-16-feat-rep-002-cryptographic-sealing.md
PURPOSE: TDD implementation and regression plan for FEAT-REP-002 (Cryptographic Report Verification & Sealing Service).
LAST-VERIFIED: 2026-10-16
AUTHORITY: High (TDD Implementation Plan)
CHANGE NOTES:
  - 2026-10-16: Authored under Batch 1 of the 4-batch portfolio modernization program; establishes regression baseline for PBI-006 and verifies immutable SHA-256 digest sealing.
-->

# TDD Implementation Plan — FEAT-REP-002: Cryptographic Report Sealing Service

> **Plan ID:** `PLAN-2026-10-16-FEAT-REP-002-CRYPTOGRAPHIC-SEALING`  
> **Feature ID:** [`FEAT-REP-002`](../features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md)  
> **Parent Domain:** Reports & Evidence Dossiers (`REP`)  
> **Backlog Work Item:** `PBI-006` (Wave 1)  
> **Plan Status:** `PLANNED` (TDD Target Specification; Partial Implementation in Tree)  
> **Test Harness:** `tsx --test scripts/pbi006.report_sealing.test.ts` (Target Contract Test Suite: `node:test` + `node:assert/strict`)  

---

## A. Identity & Authority

- **Feature Title:** Cryptographic Report Verification Service & Tamper-Evident Sealing
- **Parent Specification:** [`docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md`](../features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md)
- **Governing Architecture:** Express monolith (`server.ts:6904`), `src/services/reports/ReportSealEngine.ts`, `src/services/reports/ReportSealStore.ts`, Firestore `/report_seals`
- **Related ADRs:** [`ADR-0018`](../decisions/ADR-0018-assessment-execution-orchestration.md), [`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md), [`ADR-0022`](../decisions/ADR-0022-regulatory-change-and-report-validity.md)

---

## B. Current Implementation State

- **Verified Code Artifacts:**
  - `src/services/reports/ReportSealEngine.ts`: Implements `canonicalizeObject()`, `computeCanonicalPayloadDigest()`, `deriveShortCode()`, and `createReportSealRecord()`. Computes deterministic SHA-256 digest over sorted JSON properties (erfNumber, allotmentArea, valuationZar, monthlyRatesZar, zoningCode, coordinates).
  - `src/services/reports/ReportSealStore.ts`: Implements Firestore persistence with dual-identifier lookup (`getSealById()` for 64-character SHA-256 hex digest and `getSealByShortCode()` for 8-character prefix e.g. `CW-A1B2C3D4`).
  - `server.ts:6904`: Mounts public verification route `GET /api/reports/verify/:sealId` returning seal verification status, timestamp, and immutable statutory payload.
  - `scripts/pbi006.report_sealing.test.ts`: Planned target contract test suite (10 test assertions) to be authored during implementation.
- **Current Limitations & Target Invariants:**
  - Re-hashing stored `canonicalJson`: To prevent false tamper alerts (`RISK-014`), report verification must re-hash the stored `canonicalJson` string directly or ensure deterministic serialization before comparing digests.
  - **Two-Stage Dual-Digest Architecture:**
    1. *Stage 1 (Payload Digest):* Structured canonical statutory data manifest hashed to SHA-256 and embedded into the QR code verification URL (`/verify/{sealId}?digest=...`) for instant client-side tamper detection without downloading large binaries.
    2. *Stage 2 (Binary Digest):* Compiled rendered PDF binary bytes hashed to SHA-256 and stored in Firestore `/report_seals` (`pdfBinarySha256`), enabling upload-based byte-level verification for forensic audit checks.
  - Verification endpoint supports revocation and supersession flags (`ACTIVE` / `SUPERSEDED` / `WITHDRAWN`).

---

## C. Preconditions & Dependencies

- **Prerequisites:**
  1. Firestore collection `/report_seals` configured with security rules preventing updates (`allow update, delete: if false;`).
  2. Cryptographic standard: `node:crypto` SHA-256 with UTF-8 byte encoding.
  3. Strict input normalization: Object keys must be sorted deterministically before hashing to prevent hash instability.
- **POPIA Separable Identity Layer:**
  - Impersonal spatial facts (SG26, allotment area, zoning code, coordinates, valuation roll figures) are hashed into the immutable verification seal.
  - Personal identifiable information (purchaser name, email, billing reference) is stored exclusively in an isolated tenant table (`/tenants/{tenantId}/orders`).
  - When a customer exercises their POPIA Section 14/24 right to erasure, their personal records can be scrubbed from the tenant table without modifying or invalidating the immutable spatial proof record.
- **Prohibitions:**
  - Do not allow client-supplied seal IDs; all hashes must be computed exclusively server-side.
  - Personal owner data (names, IDs) must be scrubbed via `scrubParcelData()` before hashing to comply with POPIA.

---

## D. Target Design & Technical Specifications

```mermaid
sequenceDiagram
  autonumber
  actor Engine as Dossier Generator (dossierPdfService.ts)
  participant Store as ReportSealStore.ts
  participant Crypto as node:crypto (SHA-256)
  participant DB as Firestore (/report_seals)
  actor Public as Third Party (Bank / Conveyancer)

  Engine->>Store: sealReport(normalizedDossierPayload)
  Store->>Store: scrubParcelData() & sortKeysDeterministic()
  Store->>Crypto: createHash('sha256').update(canonicalJson).digest('hex')
  Crypto-->>Store: return sha256Hash (64-char hex)
  Store->>DB: setDoc(/report_seals/sha256Hash, { manifest, createdAt, tenantId })
  Store-->>Engine: return { sealId: sha256Hash, verificationUrl: '/api/reports/verify/' + sha256Hash }
  Engine->>Engine: Embed QR Code & Seal Stamp on PDF Page 1 & Page 2

  Public->>Store: GET /api/reports/verify/:sealId
  Store->>DB: getDoc(/report_seals/sealId)
  DB-->>Store: return sealDoc
  Store-->>Public: 200 OK { verified: true, sealedAt, parcelId, statutoryFacts }
```

---

## E. Test-Driven Development (TDD) Specification

### 1. Test Harness Command
```bash
npx tsx --test scripts/pbi006.report_sealing.test.ts
```

### 2. Behavioral Test Cases
1. **Red Phase (Deterministic Hashing):**
   - Assert that two objects with identical properties in different key insertion orders produce identical SHA-256 hashes.
2. **Tamper Detection Assertion:**
   - Modify a single character in the zoning code or rates figure (e.g. `R1,250` $\to$ `R1,251`).
   - Assert that the computed hash completely diverges from the stored seal hash (`sealMismatch`).
3. **Immutability Enforcement:**
   - Attempt to call `updateDoc` on an existing seal record. Assert rejection (`OPERATION_NOT_ALLOWED`).
4. **POPIA Privacy Check:**
   - Verify that personal identification numbers or natural person names are scrubbed before storage in `/report_seals`.
5. **Public Verification Route Contract:**
   - Query `GET /api/reports/verify/:sealId` for a valid seal ID: returns `HTTP 200` with verification metadata.
   - Query for a non-existent seal ID: returns `HTTP 404` with structured `{ verified: false, code: 'SEAL_NOT_FOUND' }`.

---

## F. Risk, Rollback & Operational Failure Recovery

- **Failure Mode 1: Firestore Offline During Sealing:**
  - If Firestore write fails, the dossier generator fails closed and does not emit an unsealed PDF with a broken verification URL.
- **Rollback Strategy:**
  - Verification endpoint is read-only and stateless. If seal generation requires maintenance, fallback to offline verification logs without affecting client PDF exports.

---

## G. Release Readiness & Traceability

- **Requirements Traceability:** `PRD-NFR-008`, `CW-REP-002`, `ENAB-022`.
- **Quality Gates:**
  - `npx tsx --test scripts/pbi006.report_sealing.test.ts` $\to$ PASS (10/10)
  - `npx tsc --noEmit` $\to$ Exit code 0
  - `npm run security:gate` $\to$ Clean scan

---

## H. Completion Criteria (Definition of Done)

1. Report sealing passes all 10 contract tests with zero failures.
2. SHA-256 hashes are 100% deterministic and tamper-evident.
3. Verification endpoint `/api/reports/verify/:sealId` active and verified.
4. Feature registered in `docs/planning/13-TRACEABILITY-MATRIX.md`.
