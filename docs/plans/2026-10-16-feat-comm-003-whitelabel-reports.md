<!--
FILE: docs/plans/2026-10-16-feat-comm-003-whitelabel-reports.md
PURPOSE: TDD implementation and regression plan for FEAT-COMM-003 (White-Label & Branded Corporate Reports).
LAST-VERIFIED: 2026-10-16
AUTHORITY: High (TDD Implementation Plan)
CHANGE NOTES:
  - 2026-10-16: Authored under Batch 1 of the 4-batch portfolio modernization program; establishes regression baseline for PBI-017 and verifies tenant branding isolation.
-->

# TDD Implementation Plan — FEAT-COMM-003: White-Label Corporate Reports

> **Plan ID:** `PLAN-2026-10-16-FEAT-COMM-003-WHITELABEL-REPORTS`  
> **Feature ID:** [`FEAT-COMM-003`](../features/commercial/FEAT-COMM-003-white-label-branded-reports.md)  
> **Parent Domain:** Commercial & Monetization (`COMM`)  
> **Backlog Work Item:** `PBI-017` (Wave 1)  
> **Plan Status:** `PLANNED` (TDD Target Specification; Awaiting PBI-017 Implementation)  
> **Test Harness:** `tsx --test scripts/pbi017.whitelabel_pdf.test.ts` (Target Contract Test Suite: `node:test` + `node:assert/strict`)  

---

## A. Identity & Authority

- **Feature Title:** White-Label & Branded Corporate Reports
- **Parent Specification:** [`docs/features/commercial/FEAT-COMM-003-white-label-branded-reports.md`](../features/commercial/FEAT-COMM-003-white-label-branded-reports.md)
- **Governing Architecture:** Express monolith (`server.ts`), `src/services/dossierPdfService.ts`, Firestore tenant configuration (`/tenants/{tenantId}`)
- **Related ADRs:** [`ADR-001`](../decisions/ADR-001-identity-and-tenancy.md) (Multi-Tenant Isolation)

---

## B. Current Implementation State

- **Current Code Artifacts & Baseline:**
  - `src/services/dossierPdfService.ts`: Production PDF generator providing base document generation, valuation comparisons, and standard CapeWise footers. Currently does not accept custom corporate logos or colors.
  - `src/types/auth.ts`: Houses tenant context and membership structures. `TenantBrandingConfig` interface is a planned specification addition.
  - `scripts/pbi017.whitelabel_pdf.test.ts`: Planned target contract test suite (3 test scenarios) to be authored during implementation.
- **Current Limitations & Gaps:**
  - Remote logo URLs require pre-flight fetch validation with offline SVG / text-only fallback.
  - Hex color strings require strict regex sanitization (`^#(?:[0-9a-fA-F]{3}){1,2}$`) to prevent pdf-lib rendering exceptions.
  - Custom branding must be gated behind Team and Enterprise subscription entitlements (`FEAT-COMM-001`). Free and Professional tiers must preserve immutable CapeWise statutory watermarks.

---

## C. Preconditions & Dependencies

- **Prerequisites:**
  1. Tenant record in Firestore `/tenants/{tenantId}` populated with validated `branding` object.
  2. `requireEntitlement('whitelabel_reports')` middleware mounted on the export route.
  3. Logo image URLs must resolve to CORS-accessible PNG or JPEG assets (max dimensions 400x120px, max size 500KB).
- **Prohibitions:**
  - Free and Professional tier tenants must not emit unbranded or custom-branded PDFs without the statutory CapeWise watermark.

---

## D. Target Design & Technical Specifications

```mermaid
sequenceDiagram
  autonumber
  actor User as Tenant Member (Team / Enterprise)
  participant API as Export Route (/api/planning/dossier/generate)
  participant Guard as requireEntitlement Middleware
  participant PDF as dossierPdfService.ts
  participant Tenant as TenantStore (Firestore)

  User->>API: POST /api/planning/dossier/generate { parcelId, brandingEnabled: true }
  API->>Guard: Verify entitlement 'whitelabel_reports'
  Guard-->>API: Authorized (Tenant Tier >= Team)
  API->>Tenant: Fetch tenant branding config (agencyName, primaryColorHex, logoUrl)
  Tenant-->>API: Return BrandingConfig
  API->>PDF: generateDossierPdf(parcelData, brandingConfig)
  PDF->>PDF: Sanitize hex colors (fallback to #1E293B on error)
  PDF->>PDF: Render custom header logo & client corporate disclaimer
  PDF->>PDF: Suppress public CapeWise branding watermarks
  PDF-->>API: Stream signed PDF buffer
  API-->>User: 200 OK (application/pdf)
```

---

## E. Test-Driven Development (TDD) Specification

### 1. Test Harness Command
```bash
npx tsx --test scripts/pbi017.whitelabel_pdf.test.ts
```

### 2. Behavioral Test Cases
1. **Red Phase (Initial Assertion):**
   - Assert that an unauthenticated caller or a caller with `plan: 'free'` receives `HTTP 403 FORBIDDEN` when requesting `brandingEnabled: true`.
2. **Branding Injection Verification:**
   - Call `generateDossierPdf` with valid `TenantBrandingConfig` (`agencyName: 'Rawson Southern Suburbs'`, `primaryColorHex: '#E11D48'`).
   - Parse emitted PDF byte buffer: verify string literal `Rawson Southern Suburbs` exists in byte stream.
   - Verify that primary accent lines utilize resolved RGB color values `(225/255, 29/255, 72/255)`.
3. **Invalid Color Sanitization & Fallback:**
   - Supply malicious/malformed color string (`primaryColorHex: 'javascript:alert(1)'` or `'#GGG'`).
   - Verify PDF generator does not crash; falls back cleanly to default theme slate `(#1E293B)`.
4. **Tenant Isolation Guard:**
   - Verify that Tenant A cannot inject or view Tenant B's logo assets or custom disclaimers.

---

## F. Risk, Rollback & Operational Failure Recovery

- **Failure Mode 1: Remote Logo Fetch Failure:**
  - If `logoUrl` returns 404, 500, or times out after 1,500ms, PDF generator logs warning and renders clean text header using `agencyName`, preventing report generation crash.
- **Rollback Strategy:**
  - If whitelabel rendering regresses, toggle `FEATURE_FLAGS.WHITELABEL_PDF = false` in `server.ts` to immediately fall back to default CapeWise branded templates without breaking report delivery.

---

## G. Release Readiness & Traceability

- **Requirements Traceability:** `PRD-FR-037`, `CW-COMM-003`, `ENAB-015`.
- **Quality Gates:**
  - `npx tsx --test scripts/pbi017.whitelabel_pdf.test.ts` $\to$ PASS (3/3)
  - `npx tsc --noEmit` $\to$ Exit code 0
  - `npm run security:gate` $\to$ Clean scan

---

## H. Completion Criteria (Definition of Done)

1. White-label PDF export passes all 3 behavioral contract tests with zero skips.
2. Tenant branding parameters are strictly scoped to verified tenant identity.
3. Malformed logo URLs or color tokens fail soft with zero PDF generation crashes.
4. Feature registered in `docs/planning/13-TRACEABILITY-MATRIX.md`.
