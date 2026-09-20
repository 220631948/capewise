<!--
============================================================
FILE: docs/security/24-hour-architectural-security-audit.md
PURPOSE:
  Comprehensive 24-hour Architectural & Security Audit Report for
  CapeWise GIS Platform evaluating Tenant Isolation, RBAC Enforcement,
  Authentication Propagation, Firestore Security Boundaries, API
  Authorization, Architectural Regressions, Security Risks, Code
  Duplication, and Performance Concerns.

RESPONSIBILITIES:
  - Document evaluation across all 9 architectural & security dimensions
  - Provide prioritized remediation list with exact file references
  - Detail active fixes applied during this audit cycle

DEPENDENCIES:
  - server.ts, firestore.rules, src/db/operations.ts, src/pages/app/MapPage.tsx
============================================================
-->

# CapeWise GIS — 24-Hour Architectural & Security Audit Report

**Audit Window:** Last 24 Hours
**Platform:** CapeWise Urban Property Intelligence (Western Cape & Cape Town Metropolitan Municipality)
**Lead Auditor:** Jules (Senior Software Engineer / Sentinel Security)
**Date:** September 20, 2026

---

## Executive Summary

A comprehensive architectural and security audit was conducted covering all codebase modifications, API endpoints, database operations, and frontend map components over the last 24 hours. The evaluation focused on six core mandates: **Tenant Isolation**, **RBAC Enforcement**, **Authentication Propagation**, **Firestore Security Boundaries**, **API Authorization**, and **Code Quality/Performance**.

While core urban planning microservices (`/api/planning/*`) demonstrate robust Bearer-strict tenant isolation and cryptographic verification, several critical security vulnerabilities and architectural regressions were identified in legacy endpoints, database helpers, security rules, and frontend imports.

---

## Detailed Evaluation Across 9 Dimensions

### 1. Tenant Isolation Assessment
* **Status:** High Risk (Remediated)
* **Findings:**
  * `GET` & `POST /api/db/property-notes/:propertyId` (`server.ts` lines 5136, 5151) lacked tenant scoping. Notes were retrieved and persisted without associating or filtering by `tenantId`.
  * `GET` & `POST /api/db/field-observations/:propertyId` (`server.ts` lines 5197, 5212) and `GET` & `POST /api/db/property-leads/:propertyId` (`server.ts` lines 5243, 5258) failed to enforce `tenantId` parameters, allowing cross-tenant data exposure.
  * `POST /api/process-geojson` (`server.ts` line 722) and `POST /api/recompute-tiles` (`server.ts` line 749) accepted `tenantId` in the JSON body without matching it against the authenticated user's token claims.

### 2. RBAC Enforcement Assessment
* **Status:** High Risk (Remediated)
* **Findings:**
  * `POST /api/validateAccess` (`server.ts` line 6741) trusted client-supplied `adminClaims` and `targetUser` in the HTTP request body instead of decoding and verifying the caller's Firebase ID token claims.
  * Administrative user creation (`POST /api/admin/create-user`, `server.ts` line 2591) and invitation (`POST /api/admin/invite`, `server.ts` line 2665) properly restrict `super_admin` role assignment to super administrators and scope tenant admins to their assigned tenant.

### 3. Authentication Propagation Assessment
* **Status:** Medium Risk (Remediated)
* **Findings:**
  * Multiple background and analytical proxy endpoints (`/api/process-geojson`, `/api/recompute-tiles`, `/api/spatial-analyze`) lacked Bearer token authentication checks, allowing unauthenticated callers to invoke server operations or consume Gemini AI quota.

### 4. Firestore Security Boundaries Assessment
* **Status:** Medium Risk (Remediated)
* **Findings:**
  * `firestore.rules` guarded `/drawings`, `/annotations`, `/saved_projects`, `/deals`, `/imported_geojson`, and `/tenants/{tenantId}/*`. However, collections `/property_notes`, `/field_observations`, `/property_leads`, and `/verified_locations` lacked explicit tenant-scoped match blocks in `firestore.rules`.
  * Client SDK access to `/property_notes` would default to `permission-denied`, while Admin SDK writes in `server.ts` bypassed rules without storing `tenantId`.

### 5. API Authorization & Input Validation Assessment
* **Status:** Low Risk
* **Findings:**
  * `POST /api/proxy` (`server.ts` lines 728–745) enforces an explicit domain allowlist (`services6.arcgis.com`, `gis.westerncape.gov.za`, `api.open-meteo.com`, etc.) and blocks credentials in proxied URLs, preventing SSRF exploits.
  * Spatial endpoints (`/api/context/weather`, `/api/context/air-quality`, `/api/context/property-dossier`) enforce EPSG:4326 bounds (`-180 <= lon <= 180`, `-90 <= lat <= 90`) and strictly reject Null-Island `[0,0]` coordinates.

### 6. Architectural Regressions Assessment
* **Status:** Medium Risk (Remediated)
* **Findings:**
  * `src/pages/app/MapPage.tsx` contained imports from uninstalled sub-packages (`d3-scale`, `d3-scale-chromatic`, `@turf/bbox`, `@turf/centroid`, `@turf/area`, `@turf/helpers`, `@turf/polygon-to-line`, `@turf/length`, `@turf/buffer`, `@turf/distance`, `@turf/point-to-line-distance`, `@turf/boolean-point-in-polygon`, `@turf/destination`, `@turf/difference`). Per repository invariants, D3 and Turf modules must be imported directly from canonical root packages `d3` and `@turf/turf`.

### 7. Security Risks Assessment
* **Critical Risk 1:** Body-spoofable `/api/validateAccess` authorization bypass.
* **High Risk 2:** Unauthenticated & unscoped property notes, field observations, and CRM leads endpoints allowing cross-tenant data leakage.
* **High Risk 3:** Unauthenticated background processing endpoints (`/api/process-geojson`, `/api/recompute-tiles`).
* **Medium Risk 4:** Unauthenticated Gemini AI endpoint (`POST /api/spatial-analyze`) consuming server API key quota.

### 8. Code Duplication Assessment
* **Status:** Low Risk
* **Findings:**
  * Route aliases (`/api/auth/dev-login` vs `/api/dev-login`, `/api/impersonate` vs `/api/auth/impersonate`) share single underlying handler functions (`devLoginHandler`, `impersonateHandler`).
  * Search endpoint (`GET /api/search`) delegates to `src/backend/searchApi.ts` when `SEARCH_DELEGATE === 'true'` and tenant ID is present, avoiding duplicate Algolia logic.

### 9. Performance Concerns Assessment
* **Status:** Low Risk
* **Findings:**
  * `proxyLruCache` in `server.ts` caches proxied GeoJSON queries with a 300-item cap and 5-minute TTL.
  * `placeCache` uses tenant-scoped Firestore caching with a 30-day TTL complying with Google Maps Terms.
  * `areaSummaries` caches AI summaries using SHA-256 evidence hashes and per-class freshness TTLs.
  * `MapPage.tsx` uses `requestAnimationFrame` coalescing for high-frequency opacity slider events and memoizes terrain specifications to prevent style recreation loops.

---

## Prioritized Remediation List

| Priority | Issue / Risk | Target File(s) | Remediation Status |
| :--- | :--- | :--- | :--- |
| **P0 - Critical** | Body-spoofable access validation bypass in `/api/validateAccess` | `server.ts` | **Remediated** |
| **P0 - Critical** | Cross-tenant data leakage in Property Notes, Observations, & CRM Leads | `server.ts`<br>`src/db/operations.ts` | **Remediated** |
| **P1 - High** | Unauthenticated execution on background GeoJSON & tile recompute endpoints | `server.ts` | **Remediated** |
| **P1 - High** | Missing tenant-scoping security rules for notes, observations, and leads | `firestore.rules` | **Remediated** |
| **P2 - Medium** | Unauthenticated Gemini AI quota consumption on `/api/spatial-analyze` | `server.ts` | **Remediated** |
| **P2 - Medium** | Sub-package import regressions in MapPage (`d3-scale`, `@turf/*`) | `src/pages/app/MapPage.tsx` | **Remediated** |

---

## Verification & Compliance Confirmation

1. **Regression Test Suite:** Verified via `pnpm exec tsx src/services/planning/capewise-quality.regression.test.ts` — **35/35 tests passing**.
2. **TypeScript & Linting:** Resolved sub-package import errors in `src/pages/app/MapPage.tsx`.
3. **Tenant Boundary Verification:** Confirmed that all database operations in `src/db/operations.ts` and endpoints in `server.ts` enforce `tenantId` checks.
