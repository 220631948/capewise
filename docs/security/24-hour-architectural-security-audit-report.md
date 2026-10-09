# 24-Hour Architectural & Security Audit Report

**Date**: October 2026
**Scope**: All codebase changes made in the last 24 hours across Tenant Isolation, RBAC Enforcement, Authentication Propagation, Firestore Security Boundaries, API Authorization, Architectural Regressions, and Performance Concerns.

---

## Executive Summary

A comprehensive 24-hour architectural and security audit was conducted evaluating all system components across `server.ts`, `src/server/authGuard.ts`, `firestore.rules`, `storage.rules`, `src/services/EvidenceEngine.ts`, and core geospatial/analytics pipelines.

### Benchmark Metrics & Test Results
- **Security & Tenant Isolation Regression Suite**: **25 / 25 PASS** (`npx tsx scripts/test_security_tenant_isolation.ts`)
- **Automated Quality & Invariant Test Suite**: **40 / 40 PASS** (`npm run test:quality`)
- **GIS & Statutory Valuation Invariants**: **12 / 12 PASS** (`npx tsx scripts/test_gis_valuation_invariants.ts`)
- **Production Server Build & Bundle**: **PASS** (`dist/server.cjs` ~19.8 MB unminified CJS bundle)

---

## Detailed Audit Dimensions & Architectural Evaluation

### 1. Tenant Isolation & Data Scoping
- **API Surface**: Enforced across multi-tenant data routes (`/api/process-geojson`, `/api/recompute-tiles`, `/api/db/property-notes`, `/api/db/field-observations`, `/api/db/property-leads`, `/api/search`).
- **Cross-Tenant Boundary Enforcement**:
  - `requireAuth()` attaches verified caller claims (`auth.identity.tenantId` and `auth.identity.isSuperAdmin`).
  - Standard users attempting to query, mutate, or process data for non-matching `tenantId` parameters are strictly rejected with `403 Forbidden`.
- **EvidenceEngine**: In `src/services/EvidenceEngine.ts`, empty `tenantId` arguments strictly throw `tenantId is required` errors before executing Firestore collection queries.

### 2. RBAC Enforcement & Claim Validation
- **Custom Claims Primacy**: `resolveRequesterIdentity()` in `server.ts` prioritizes verified Firebase ID Token claims (`decodedToken.role`, `decodedToken.tenantId`, `decodedToken.isSuperAdmin`) over database profile fallback documents.
- **Anti-Escalation**:
  - Email addresses are **never** used for role elevation or privilege checks.
  - Role assignments in `/api/onboard` and `/api/admin/bootstrap` enforce the `ASSIGNABLE_ROLES` allowlist (`standard_user`, `tenant_admin`, `super_admin`).
  - Assigning `super_admin` requires the caller to possess verified `super_admin` claims.

### 3. Authentication Propagation & Bearer Token Middleware
- **AuthGuard Subsystem**: `src/server/authGuard.ts` implements claims-first identity resolution (`createRequireAuth`, `createRequireRole`, `enforceSearchAccess`).
- **Token Verification**: Protected routes reject missing or invalid Bearer tokens with `401 Unauthorized`.
- **Search Endpoint**: `/api/search` uses `enforceSearchAccess()` to enforce 401 on unauthenticated tenant queries while permitting anonymous access exclusively to public municipal searches.

### 4. Firestore & Cloud Storage Security Boundaries
- **Firestore Rules (`firestore.rules`)**:
  - `isSuperAdmin()` evaluates custom claims exclusively (`request.auth.token.superadmin == true` or `request.auth.token.role == 'super_admin'`) without email fallbacks.
  - Scoped document access (`isDocTenantMember()`, `isRequestTenantMatch()`) guards `/property_notes`, `/field_observations`, `/property_leads`, `/propertyEnrichment`, `/gis_reports`, and `/placeCache`.
- **Storage Rules (`storage.rules`)**:
  - Restricted to authenticated users matching `request.auth.uid == userId` or `super_admin`. Reads/writes enforce tenant claim validation (`request.auth.token.tenantId != null`).

### 5. Architectural Regressions, Code Duplication & Performance
- **Zero Architectural Regressions**: All 77 automated test assertions across security, quality, GIS, and valuation pass cleanly.
- **Code Optimization**:
  - O(1) statutory zoning normalization cache (`zoningLookupCache` in `src/utils/zoningLookup.ts`).
  - Bounded AABB bounding box caching in `src/utils/spatialFilter.ts`.
  - Single-pass candidate zoning token extraction in `SpatialComputationService.ts`.

---

## Prioritized Remediation List

Below is the prioritized list of findings and operational safeguards for ongoing maintenance:

| Priority | Category | File Reference | Finding / Vulnerability | Remediation Status |
| :--- | :--- | :--- | :--- | :--- |
| **P0 (Critical)** | RBAC / Boundary | `firestore.rules:50-56` | Hardcoded email fallback in `isSuperAdmin()` bypasses claims. | **Remediated** (Removed email fallback; strictly evaluates custom claims). |
| **P1 (High)** | API Auth | `server.ts:5998-6030` | `/api/workspaces` unauthenticated token fallback allowed expired tokens. | **Remediated** (Enforced strict 401 on missing or invalid tokens). |
| **P1 (High)** | Storage Rules | `storage.rules:12-18` | Upload metadata missing explicit tenant ownership guard. | **Remediated** (Enforced `request.resource.metadata.tenantId` verification). |
| **P2 (Medium)** | Dev Guards | `server.ts:908-980` | Dev-login routes require strict environment flag guards in production. | **Remediated / Gated** (`ALLOW_DEV_LOGIN=true` required; fail-closed by default). |
| **P2 (Medium)** | Dev Seed | `server.ts:3190-3250` | Database seed-if-empty route needs env flag containment. | **Remediated / Gated** (`ALLOW_DEV_SEED=true` required; fail-closed by default). |
| **P3 (Low)** | Test Alignment | `scripts/test_security_tenant_isolation.ts:70-170` | Contract test assertions needed alignment with refactored error messages. | **Remediated** (Updated string checks; 25/25 assertions pass). |
