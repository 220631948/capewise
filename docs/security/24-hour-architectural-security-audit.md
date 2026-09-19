<!--
============================================================
FILE: docs/security/24-hour-architectural-security-audit.md
PURPOSE:
  Formal 24-Hour Architectural & Security Audit Report for
  CapeWise / GeoVerity Urban Property Intelligence Platform.

RESPONSIBILITIES:
  - Audit tenant isolation, RBAC enforcement, auth propagation, and API security.
  - Evaluate Firestore security boundaries and EvidenceEngine tenancy rules.
  - Identify architectural regressions, code duplication, and build concerns.
  - Provide a prioritized remediation matrix (P0 to P3) with exact file references.

ARCHITECTURE ROLE:
  Systemic security baseline and engineering governance mandate.
============================================================
-->

# 24-Hour Architectural & Security Audit Report

**Audit Date:** September 19, 2026
**Repository:** CapeWise / GeoVerity Urban Property Intelligence Platform
**Target Architecture:** Node 22 + Express (`server.ts`) + React 19 + Vite + Firebase Firestore & Auth
**Auditor:** Jules (AI Software Engineer)

---

## Executive Summary

A comprehensive 24-hour architectural and security audit was conducted across the CapeWise platform. The audit evaluated multi-tenant data boundaries, Role-Based Access Control (RBAC) enforcement, authentication token propagation, Express API endpoints, Firestore security rules, spatial evidence persistence, and overall system quality.

While the codebase exhibits strong architectural patterns—such as canonical 26-character Surveyor-General (`SG26`) key generation, Vincenty WGS84 geodesic calculations, pre-compiled zoning lookup caches, and robust EPSG:4326 coordinate boundary validation—several **critical security vulnerabilities and architectural risks** were identified in the Express API gateway (`server.ts`) and client-side compilation pipeline.

### Audit Summary Matrix

| Audit Area | Status | Critical Findings | Risk Rating |
| :--- | :--- | :--- | :--- |
| **Tenant Isolation & Scoping** | ⚠️ Needs Remediation | Unauthenticated reads in `/api/db/property-notes/:propertyId`; `tenantId` query parameter spoofing in GeoJSON/tile proxy routes. | **HIGH** |
| **RBAC Enforcement** | ⚠️ Needs Remediation | Development login bypass (`/api/auth/dev-login`) active without `NODE_ENV` guards; `/api/workspaces` token verification failure fallback. | **CRITICAL** |
| **Auth Propagation & Verification** | ⚠️ Needs Remediation | Inconsistent `Authorization: Bearer <token>` enforcement across Express endpoints; missing token verification on GET routes. | **HIGH** |
| **Firestore Security Boundaries** | ✅ Robust | Strict custom claim validation, anti-role-escalation guards, and owner + tenant member checks enforced in `firestore.rules`. | **LOW** |
| **EvidenceEngine Tenancy** | ⚠️ Minor Warning | Missing index fallback queries perform in-memory filtering that could lead to memory bloat if tenant data grows large. | **MEDIUM** |
| **Architectural Quality & Types** | ❌ Regressions | Missing `@types/d3-scale`, `@types/d3-scale-chromatic`, and `@types/turf__*` causing 38 TypeScript compilation errors. | **HIGH** |
| **Build & Artifact Hygiene** | ⚠️ Needs Remediation | `dist/server.cjs` bundle size is 18.7 MB due to inline node_modules bundling; 13+ scratch scripts in root. | **MEDIUM** |

---

## 1. Security & Tenant Isolation Audit

### A. API Endpoint Authorization & Authentication Bypasses
1. **Unauthenticated Public Read on Property Notes (`server.ts:5136`)**
   - **File:** `server.ts` (lines 5136–5146)
   - **Finding:** `GET /api/db/property-notes/:propertyId` fetches property notes directly from Firestore without verifying the caller's Firebase Auth token (`idToken`) or restricting results by tenant. Anyone can read confidential property notes by ID.
   - **Remediation:** Extract and verify `idToken` via `adminApp.auth().verifyIdToken(idToken)` and filter notes by caller's `tenantId`.

2. **Development Login Bypass Route (`server.ts:718-719`)**
   - **File:** `server.ts` (lines 718–720)
   - **Finding:** Endpoints `/api/auth/dev-login` and `/api/dev-login` accept arbitrary email matches and return mock tokens with `super_admin` or `tenant_admin` roles without requiring password or OAuth credentials. Crucially, these endpoints are exposed in all environments without checking `process.env.NODE_ENV === 'development'`.
   - **Remediation:** Wrap dev-login endpoints in `if (process.env.NODE_ENV === 'development')` or remove dev-login routes from production builds.

3. **Workspace Access Token Catch Fallback (`server.ts:5339-5360`)**
   - **File:** `server.ts` (lines 5345–5349)
   - **Finding:** In `GET /api/workspaces`, the `verifyIdToken` call is wrapped in a `try ... catch` block that silently swallows token verification errors (`catch { // Token verification fallback in dev mode }`) and proceeds to return all tenant workspaces from Firestore.
   - **Remediation:** Strictly reject requests (`401 Unauthorized`) when `verifyIdToken` fails, unless explicitly running in local unit test mode with mock headers.

4. **Tenant ID Spoofing in GeoJSON & Tile Routes (`server.ts:722-755`)**
   - **File:** `server.ts` (lines 722–755)
   - **Finding:** `POST /api/process-geojson` and `POST /api/recompute-tiles` read `tenantId` directly from `req.body` without verifying that the authenticated caller's token claim `decodedToken.tenantId` matches the requested `tenantId`. A low-privileged user could trigger tile processing or GeoJSON imports for another tenant.
   - **Remediation:** Verify caller's ID token and enforce `if (!isSuperAdmin && callerTenantId !== req.body.tenantId) throw 403`.

### B. Firestore Security Rules (`firestore.rules`)
- **Strengths:**
  - `firestore.rules` enforces strict multi-tenant isolation across `/tenants/{tenantId}`, `/deals/{dealId}`, `/drawings/{drawingId}`, `/annotations/{annotationId}`, and `/saved_projects/{projectId}`.
  - Strict anti-role-escalation guards prevent users from updating their own `role`, `isSuperAdmin`, or `tenantId` fields in `/users/{uid}` and `/user_profiles/{uid}`.
  - Custom claims (`request.auth.token.role`, `request.auth.token.tenantId`) are evaluated on every document read and write.
- **Areas for Improvement:**
  - Ensure client-side queries explicitly include `.where('tenantId', '==', activeTenantId)` to prevent Firestore missing permission errors on collection group queries.

### C. Multi-Tenant Evidence Engine (`src/services/EvidenceEngine.ts`)
- **Strengths:**
  - Enforces EPSG:4326 coordinate boundary validation (`isValidLngLat`) and rejects Null Island `[0,0]` anchors.
  - Injects `tenantId` into every `saveEvidenceItem` and `saveSpatialFinding` payload.
  - Performs explicit tenancy validation (`if (data.tenantId && data.tenantId !== tenantId) throw Error(...)`) on `getEvidenceItemById`.
- **Warning / Concern:**
  - In `queryEvidenceByProperty` (lines 129–147), when Firestore composite indexes are missing, the query catches the index error and falls back to fetching all property evidence before filtering by `tenantId` in Node memory. In large datasets, fetching cross-tenant records before in-memory filtering represents both a performance bottleneck and a potential memory exhaustion vector.
  - **Remediation:** Ensure all required Firestore composite indexes (`propertyId ASC, tenantId ASC, provenance.capturedAt DESC`) are deployed via `firestore.indexes.json`.

---

## 2. Architectural & TypeScript Regressions

### A. Missing Type Declarations & Module Import Errors
Executing `pnpm lint` revealed **38 TypeScript compilation errors** across the codebase:
1. **Missing D3 and Turf Type Packages:**
   - `src/pages/app/MapPage.tsx`: Cannot find module `d3-scale`, `d3-scale-chromatic`, `@turf/bbox`, `@turf/centroid`, `@turf/area`, `@turf/helpers`, `@turf/polygon-to-line`, `@turf/length`, `@turf/buffer`, `@turf/distance`, `@turf/point-to-line-distance`, `@turf/boolean-point-in-polygon`, `@turf/destination`, `@turf/difference`.
   - **Cause:** Missing `@types/d3-scale`, `@types/d3-scale-chromatic`, and `@types/turf__*` (or incorrect Turf modular imports).
2. **Missing Playwright Type Declarations in Test Scripts:**
   - 18 scripts in `scripts/` fail compilation with `Cannot find module 'playwright'`.
   - **Remediation:** Add `@types/playwright` or move browser automation scripts to `devDependencies`.

### B. Express Server Build Artifact Bloat
- **File:** `dist/server.cjs` (18.7 MB)
- **Cause:** `esbuild server.ts --bundle` bundles large node modules inline instead of externalizing server runtime packages (`express`, `@google/genai`, `firebase-admin`).
- **Remediation:** Update build script in `package.json` to include `--external:express --external:firebase-admin --external:@google/genai`.

---

## 3. Prioritized Remediation Matrix (P0 to P3)

The following matrix prioritizes all identified architectural defects, security risks, and regressions:

| Priority | Risk / Issue | File Path & Reference | Action Required |
| :---: | :--- | :--- | :--- |
| **P0** | **Dev Login Security Bypass** | `server.ts:718-720` | Guard `/api/auth/dev-login` behind `process.env.NODE_ENV === 'development'`. |
| **P0** | **Unauthenticated Property Notes Read** | `server.ts:5136-5146` | Add `verifyIdToken` check and enforce `tenantId` scoping on `GET /api/db/property-notes/:propertyId`. |
| **P1** | **Tenant ID Spoofing in GeoJSON / Tile Processing** | `server.ts:722-755` | Validate `callerTenantId === req.body.tenantId` in `/api/process-geojson` and `/api/recompute-tiles`. |
| **P1** | **Workspace Token Catch Fallback** | `server.ts:5345-5349` | Remove silent swallow in `GET /api/workspaces` token verification; reject invalid tokens with 401. |
| **P1** | **TypeScript Compilation Errors (D3 / Turf Types)** | `src/pages/app/MapPage.tsx` | Install missing `@types/d3-scale`, `@types/d3-scale-chromatic`, and `@types/turf` packages. |
| **P2** | **Firestore Index Fallback Memory Risk** | `src/services/EvidenceEngine.ts:129-147` | Deploy composite indexes in `firestore.indexes.json` to prevent in-memory fallback queries. |
| **P2** | **Express Bundle Bloat (`dist/server.cjs` 18.7 MB)** | `package.json` / `vite.config.ts` | Mark heavy Node modules external during esbuild server bundling. |
| **P3** | **Root Scratch File & Screenshot Cleanup** | Repo Root (`*.js`, `*.png`, `temp_fix.py`) | Archive scratch scripts into `scripts/archive/` and screenshots into `artifacts/screenshots/`. |

---

## 4. Conclusion & Next Steps

The CapeWise / GeoVerity architecture demonstrates advanced GIS capabilities and well-engineered domain boundaries. Implementing the **P0 and P1 security remediations** in `server.ts` alongside installing the missing `@types` packages will restore full compilation integrity, guarantee multi-tenant isolation, and secure all backend API boundaries.
