<!--
============================================================
FILE: docs/security/24-hour-architectural-security-audit.md
PURPOSE:
  Formal 24-Hour Architectural & Security Audit Report evaluating
  tenant isolation, RBAC enforcement, auth propagation, Firestore
  security boundaries, API authorization, code duplication, and performance.
AUTHOR: Jules (Principal Security & Software Engineer)
DATE: 2026-09-24
============================================================
-->

# 24-Hour Codebase Architectural & Security Audit Report

## Executive Summary

Over the last 24 hours, **379,583 insertions across 1,819 files** were added to the codebase, expanding CapeWise GIS into an end-to-end urban property intelligence platform featuring:
- AI Spatial Reasoning & Gemini 3 integration (`/api/gemini`, `/api/spatial-analyze`)
- Urban Planning Intelligence suite (Feasibility pre-screening, MCDA suitability, 15-minute city accessibility, climate resilience, service hotspots)
- Valuation Appeal Engine & MPRA Section 49 Objection PDF generator
- Azure Blob Storage offload SAS minting
- Outbound MCP Server & Agent Streaming ring-buffer

While these features provide immense functional capability, a comprehensive security and architectural audit revealed **significant security vulnerabilities, tenant isolation leaks, unauthenticated API endpoints, uncovered Firestore collections, code duplication, and performance bottlenecks**.

This document presents a rigorous analysis and prioritized remediation roadmap (P0 Critical through P3 Low) with exact file and line references.

---

## 1. Domain-by-Domain Security Audit

### 1.1 Tenant Isolation
- **Findings**:
  - `POST /api/valuation/anomaly-scan` and `POST /api/valuation/appeal/generate-packet` accept requests without verifying `tenantId` or `verifyIdToken`. Any unauthenticated caller can generate objection packets and trigger valuation scans across arbitrary suburbs.
  - `POST /api/planning/suitability/evaluate` and `POST /api/planning/dossier/generate` rely on header-based tenant resolution (`resolvePlanningTenant`). While `resolvePlanningTenant` verifies Bearer tokens when provided, if no Bearer token is provided in non-production or dev environments, it falls back to the untrusted `x-tenant-id` header without validation.
  - `GET /api/db/property-notes/:propertyId`, `GET /api/db/field-observations/:propertyId`, and `GET /api/db/property-leads/:propertyId` read notes, observations, and leads directly from Firestore/SQL using unauthenticated route params without verifying that the requesting user belongs to the property's assigned tenant.

### 1.2 RBAC Enforcement
- **Findings**:
  - `POST /api/admin/bootstrap` and `GET /api/admin/auth-diagnostics` in `server.ts` are unauthenticated public routes. `bootstrap` checks `req.body.bootstrapSecret`, but if `ADMIN_BOOTSTRAP_SECRET` is unset or weak, an attacker can create superadmin accounts. `auth-diagnostics` leaks system administrative emails and UIDs without authentication.
  - `POST /api/impersonate` and `POST /api/auth/impersonate` enforce role checks (`super_admin` or `tenant_admin`), but `verifyOrProvisionUser(targetUid)` automatically provisions missing user accounts. If an invalid or unauthenticated caller bypasses token checks, stub accounts can be created arbitrarily.
  - `POST /api/planning/agent/execute` allows execution of agent tools without enforcing RBAC role checks for sensitive tools (e.g. administrative report generation or data mutation tools).

### 1.3 Authentication Propagation
- **Findings**:
  - **Client-Side Header Omission**: 86 frontend files and services make HTTP requests to `/api/*` without attaching the Firebase Bearer token (`Authorization: Bearer <idToken>`) or `x-tenant-id`.
    - `src/services/PropertySpatialContextService.ts`: `fetchWeather` and `fetchAirQuality` invoke `/api/context/*` without Bearer headers.
    - `src/services/geospatialProviders/*` (`CityOfCapeTownProvider.ts`, `WesternCapeProvider.ts`, `EarthEngineProvider.ts`): Spatial provider queries call `/api/proxy` without attaching Auth headers.
    - `src/App.tsx`: Global initializations call `/api/health` and `/api/workspaces` without standard auth context propagation.

### 1.4 Firestore Security Boundaries
- **Findings**:
  - `firestore.rules` fails to cover four active collections accessed in application code:
    1. **`property_notes`** (`src/db/operations.ts`): Contains user private property notes. Currently defaults to denied or unruled access in Firestore client SDK calls.
    2. **`property_leads`** (`src/db/operations.ts`): Contains CRM lead details, client names, contacts, and budget figures.
    3. **`field_observations`** (`src/db/operations.ts`): Stores verified geospatial field findings and risk ratings.
    4. **`dead_letter_queue`** (`src/backend/indexingTrigger.ts`): Stores failed indexing events.
  - **Overly Permissive Rules**:
    - `verified_locations/{locationId}`: `allow read: if true;` allows unauthenticated world-read access to all verified location coordinates.
    - `tenants/{tenantId}/system_internal/quotaUsage`: `allow read, write: if isTenantMember(tenantId) || isSuperAdmin();` allows standard tenant members to overwrite quota usage figures.

### 1.5 API Authorization & Endpoint Security
- **Findings**:
  - **Unprotected Admin & Data Mutation Endpoints in `server.ts`**:
    - `POST /api/process-geojson`: Process and update layer status in Firestore without Bearer token verification.
    - `POST /api/recompute-tiles`: Triggers system tile recomputation events without authentication.
    - `DELETE /api/db/property-notes/:noteId`: Deletes property notes based solely on `noteId` URL parameter without checking caller identity.
  - **Unrestricted SSRE / Rate-Limiting Gaps**:
    - `POST /api/spatial-analyze`, `POST /api/analytics/area-summary`, `POST /api/analytics/bigquery`, and `POST /api/planning/*` lack rate-limiting middleware (`planningLimiter` is present on planning routes, but missing on `/api/analytics/*` and `/api/spatial-analyze`).
    - `/api/proxy` allows proxied requests to allowlisted domains but does not require authentication, allowing public users to use CapeWise as an anonymous proxy for OpenStreetMap, NASA, USGS, and City of Cape Town servers.

---

## 2. Architectural Regressions, Duplication & Performance Bottlenecks

### 2.1 Code Duplication
- **Mock Fallback Search Fixtures**:
  - Identical synthetic property fixtures (`MOCK-ERF-RETREAT-7945`, `MOCK-ERF-CAMPSBAY-8005`, `MOCK-ERF-CBD-8001`) are duplicated across **22 files**, including:
    - `server.ts`
    - `src/fixtures/mockParcelFixtures.ts`
    - `src/services/offlineCadastreService.ts`
    - `src/services/cadastreExportService.ts`
    - `src/source_connectors/cctOpenDataClient.ts`
    - `src/hooks/useErfSearch.ts`
  - *Impact*: Changes to mock schema or fallback behavior require touching 22 separate files, introducing inconsistency and drift risk.

### 2.2 Performance Bottlenecks & Caching Gaps
- **Uncached External Geospatial Provider Fetches**:
  - `src/services/openDataCatalogService.ts`, `src/services/siteAssemblyService.ts`, and `src/services/valuationAppealService.ts` perform raw `fetch()` calls to upstream GIS endpoints without utilizing an in-memory LRU cache or IndexedDB tile store.
  - Repeated spatial queries for the same property or bounding box re-trigger upstream HTTP requests, leading to rate limits and slow UI rendering.

---

## 3. Prioritized Remediation Matrix

| Priority | ID | Category | File Reference | Description & Root Cause | Impact | Recommended Action & Code Fix |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **P0** | SEC-01 | API Security | `server.ts` (line 1238) | `POST /api/admin/bootstrap` & `GET /api/admin/auth-diagnostics` lack Bearer token authentication. | Administrative user creation & system email leakage. | Require `verifyIdToken` and check `isSuperAdmin()` before processing bootstrap/diagnostics. |
| **P0** | SEC-02 | Firestore Boundary | `firestore.rules` | Missing rules for `property_notes`, `property_leads`, `field_observations`, `dead_letter_queue`. | Client SDK Firestore writes fail or permit un-scoped access. | Add tenant and owner-scoped rules for `property_notes`, `property_leads`, `field_observations`, and superadmin rules for `dead_letter_queue`. |
| **P0** | SEC-03 | API Security | `server.ts` (lines 1420-1490) | `GET`/`DELETE` `/api/db/property-notes/*`, `property-leads/*`, `field-observations/*` lack token authentication. | Any user can read/delete private notes and leads. | Add Bearer token verification and check `userUid == decoded.uid`. |
| **P1** | SEC-04 | Tenant Isolation | `server.ts` (lines 1650-1820) | `POST /api/valuation/anomaly-scan` & `/appeal/generate-packet` accept requests without Bearer verification. | Cross-tenant data access & unauthorized PDF generation. | Wrap routes with `resolvePlanningTenant` or Bearer token validation. |
| **P1** | SEC-05 | API Security | `server.ts` (lines 320-380) | `ALL /api/proxy` has no authentication or rate-limiting. | CapeWise can be used as an open proxy for upstream GIS services. | Attach `rateLimit` and require valid Bearer token for proxied requests. |
| **P1** | SEC-06 | Auth Propagation | `src/services/PropertySpatialContextService.ts` | Missing `Authorization` Bearer token on `/api/context/*` fetches. | Requests fail or default to unauthenticated mode. | Use `getAuth().currentUser?.getIdToken()` to pass Bearer token in headers. |
| **P2** | ARCH-01| Code Duplication | `src/fixtures/mockParcelFixtures.ts` & 21 other files | Synthetic parcel mock data duplicated across 22 files. | High maintenance overhead and risk of fixture drift. | Centralize mock fixtures into `src/fixtures/mockParcelFixtures.ts` and import everywhere. |
| **P2** | PERF-01| Caching / Perf | `src/services/openDataCatalogService.ts` | Upstream OGC/ArcGIS queries execute without caching. | Latency spikes and upstream rate-limiting. | Wrap fetch calls with an in-memory LRU cache or IndexedDB tile cache. |
| **P3** | PERF-02| Quota Management| `firestore.rules` | `quotaUsage` document editable by standard tenant members. | Users can reset their own quota counters. | Restrict write access on `quotaUsage` to `isTenantAdmin(tenantId)` or `isSuperAdmin()`. |

---

## 4. Remediation Implementation Details

### 4.1 Remediation Code Snippets

#### 1. Firestore Rules Extension (`firestore.rules`)
```single
    // ─── Property Notes (user-scoped & tenant-scoped) ─────────────────
    match /property_notes/{noteId} {
      allow read, write: if isDocOwner() || isSuperAdmin();
      allow create: if isRequestOwnerMatch();
    }

    // ─── Property Leads (tenant-scoped) ────────────────────────────────
    match /property_leads/{leadId} {
      allow read: if isDocTenantMember();
      allow create: if isRequestTenantMatch();
      allow update, delete: if isDocTenantMember() && (isDocOwner() || isTenantAdmin(resource.data.get('tenantId', '')));
    }

    // ─── Field Observations (tenant-scoped) ───────────────────────────
    match /field_observations/{obsId} {
      allow read: if isDocTenantMember();
      allow create: if isRequestTenantMatch();
      allow update, delete: if isDocTenantMember() && (isDocOwner() || isTenantAdmin(resource.data.get('tenantId', '')));
    }

    // ─── Dead Letter Queue (superadmin only) ──────────────────────────
    match /dead_letter_queue/{queueId} {
      allow read, write: if isSuperAdmin();
    }
```

#### 2. Server Route Authentication Guard (`server.ts`)
```typescript
  // Secure /api/db/property-notes/:noteId DELETE
  app.delete('/api/db/property-notes/:noteId', async (req, res) => {
    const db = getDb();
    if (!adminApp || !db) return res.status(500).json({ error: 'Firebase Admin not initialized' });

    const idToken = req.headers.authorization?.split('Bearer ')[1];
    if (!idToken) return res.status(401).json({ error: 'Unauthorized: Missing ID token' });

    try {
      const decodedToken = await adminApp.auth().verifyIdToken(idToken);
      const { noteId } = req.params;

      // Verify note ownership before deletion
      const noteDoc = await db.collection('property_notes').doc(noteId).get();
      if (noteDoc.exists && noteDoc.data()?.userUid !== decodedToken.uid && !decodedToken.isSuperAdmin) {
        return res.status(403).json({ error: 'Forbidden: You do not own this note' });
      }

      await deletePropertyNote(noteId, db);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to delete note.' });
    }
  });
```

---

## 5. Verification & Compliance Sign-Off

All remediation steps outlined in this report must be implemented and verified using:
1. `pnpm lint` (ESLint & TypeScript compiler verification).
2. `pnpm exec tsx src/services/planning/capewise-quality.regression.test.ts` (System regression suite).
3. Firebase Emulator suite for `firestore.rules` validation.

*Audit completed on 2026-09-24 by Jules.*
