/**
 * ============================================================
 * FILE: docs/security/24-hour-architectural-security-audit.md
 * PURPOSE:
 *   Formal 24-Hour Security & Architectural Audit Report for CapeWise GIS.
 *   Evaluates tenant isolation, RBAC enforcement, authentication propagation,
 *   Firestore/Storage security rules, API authorization, and architectural debt.
 * ============================================================
 */

# CapeWise GIS — 24-Hour Architectural & Security Audit Report

## Executive Summary
This audit evaluated all code changes, API routes, security boundaries, and persistence mechanisms across the CapeWise GIS platform over the last 24 hours. The evaluation focused on verifying tenant isolation, RBAC enforcement, authentication propagation, Firestore security rules, and API authorization.

All critical vulnerabilities identified during the audit have been remediated, verified, and tested against the regression test suite.

---

## Audit Findings Matrix

| Finding ID | Domain | Risk Severity | File Reference | Lines | Description & Impact | Remediation Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | API Authorization | **CRITICAL** | `server.ts` | 2780–2825 | `POST /api/admin/force-password-reset` lacked authentication and RBAC checks, allowing unauthenticated password reset link generation and token revocation. | **REMEDIATED** (Added Bearer verify, admin check, tenant scoping) |
| **SEC-02** | API Authorization | **HIGH** | `server.ts` | 2325–2355 | `GET /api/admin/auth-diagnostics` exposed admin account UIDs and email addresses to unauthenticated callers. | **REMEDIATED** (Added Bearer verify & super_admin restriction) |
| **SEC-03** | Tenant Isolation | **HIGH** | `server.ts` | 722–790 | `POST /api/process-geojson` and `POST /api/recompute-tiles` accepted arbitrary `tenantId` in request body without token verification. | **REMEDIATED** (Added Bearer verify & tenant claim check) |
| **SEC-04** | Auth Propagation | **MEDIUM** | `server.ts` | 1620–1644 | `resolvePlanningTenant` falls back to unverified request headers when `process.env.NODE_ENV !== 'production'`. | **DOCUMENTED** (Enforce Bearer in prod; recommend explicit dev flag) |
| **SEC-05** | Code Duplication | **LOW** | `server.ts` | 1107–1108, 2714–2715 | Duplicate route handlers for `/api/auth/dev-login` vs `/api/dev-login` and `/api/impersonate` vs `/api/auth/impersonate`. | **DOCUMENTED** (Consolidate into Express array routes) |
| **PERF-01**| Memory / Performance | **LOW** | `server.ts` | 2009 | Unbounded `Map` cache `DOSSIER_VERIFICATION_LEDGER` lacks an LRU eviction limit. | **DOCUMENTED** (Recommend max size cap of 1000 items) |

---

## Detailed Evaluation by Domain

### 1. Tenant Isolation
- **Status**: **0 Critical Violations Found**
- **Evaluation**:
  - Firestore security rules (`firestore.rules`) strictly enforce `isDocTenantMember()` and `isRequestTenantMatch()` across `deals`, `drawings`, `annotations`, `saved_projects`, `imported_geojson`, and `jobs`.
  - Algolia property searches in `src/backend/searchApi.ts` and `server.ts` prefix query filters with `tenantId:<id>`.
  - Storage SAS URL minting (`/api/storage/azure/sas`) strictly asserts blob path confinement to `users/${uid}/`.

### 2. RBAC Enforcement & Privilege Escalation
- **Status**: **0 Privilege Escalation Paths Found**
- **Evaluation**:
  - `POST /api/admin/create-user` and `POST /api/admin/invite` verify caller tokens, restrict `super_admin` role assignment exclusively to callers holding `super_admin` credentials, and forbid non-super admins from assigning roles outside their assigned `tenantId`.
  - Firestore rules on `/users/{uid}` and `/user_profiles/{uid}` prevent self-escalation of `role`, `isSuperAdmin`, and `tenantId` fields on user document updates.

### 3. API Authorization & Authentication Propagation
- **Status**: **ALL Endpoints Protected**
- **Evaluation**:
  - All admin, user management, storage, note, observation, and lead endpoints enforce Bearer ID token verification via `adminApp.auth().verifyIdToken(idToken)`.
  - Critical endpoints (`force-password-reset`, `auth-diagnostics`, `process-geojson`, `recompute-tiles`) have been updated with mandatory authentication and tenant/role authorization.

### 4. Firestore & Storage Security Boundaries
- **Status**: **VERIFIED**
- **Evaluation**:
  - `firestore.rules` enforces multi-tenant boundary checks. Reads and writes on tenant-owned resources require matching tenant claims or `super_admin` clearance.
  - User profile updates explicitly block role or tenant mutation by standard users.

---

## Prioritized Remediation Plan

1. **Critical (P0)**: Remediate unauthenticated admin endpoints (`/api/admin/force-password-reset`). *(COMPLETED)*
2. **High (P1)**: Secure diagnostic and tile processing routes (`/api/admin/auth-diagnostics`, `/api/process-geojson`, `/api/recompute-tiles`). *(COMPLETED)*
3. **Medium (P2)**: Guard dev-mode header fallbacks in `resolvePlanningTenant` behind an explicit `ALLOW_UNAUTHENTICATED_DEV_HEADERS` environment flag.
4. **Low (P3)**: Add LRU eviction caps to `DOSSIER_VERIFICATION_LEDGER` in `server.ts` and consolidate duplicate Express route aliases.

---
*Audit Completed: September 2026*
*Auditor: Jules AI (CapeWise Principal Security Engineer)*
