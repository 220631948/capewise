<!--
FILE: docs/plans/2026-10-12-pbi-001-sec-008-maps-session-auth-and-pbi-018-audit-logging.md
PURPOSE: Implementation-ready TDD plan for PBI-001 residual SEC-008 (POST /api/maps/session auth guard & VITE_ key fallback removal) and PBI-018 / FEAT-ENT-001 / ENAB-014 / OBS-001 (Enterprise Immutable Audit Logging Stream & Compliance Viewer).
LAST-VERIFIED: 2026-10-12
AUTHORITY: High (Approved Implementation Plan — Execution Requires Separate Authorization)
-->

# Implementation Plan — `PBI-001` Residual (`SEC-008`) & `PBI-018` (`FEAT-ENT-001` / `ENAB-014` / `OBS-001`)

> **For Autonomous Coding Agents:** REQUIRED SUB-SKILL: Use `executing-plans` or `test-driven-development` **only when implementation is explicitly authorized by the user**. Every task follows strict **Red-Green-Refactor** cycles using `node:test` + `node:assert/strict` + `npx tsx`.

---

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-12-PBI-001-SEC-008-PBI-018` |
| **Queue Items** | `15-NEXT-WORK-QUEUE.md` `#1 PBI-001` (residual `SEC-008`) & `#2 PBI-018` (`41/60`, `WAVE-4`) |
| **Parent Specifications** | [`docs/features/administration/FEAT-ADM-001-route-authorization-parity.md`](../features/administration/FEAT-ADM-001-route-authorization-parity.md), [`docs/features/enterprise/FEAT-ENT-001-immutable-audit-logging.md`](../features/enterprise/FEAT-ENT-001-immutable-audit-logging.md) |
| **Technical Enablers & Backlog IDs** | `ENAB-001`, `ENAB-003`, `ENAB-014`, `SEC-008`, `OBS-001` ([`docs/plans/PRIORITIZED_ENGINEERING_BACKLOG.md:128-137,168-176`](PRIORITIZED_ENGINEERING_BACKLOG.md)) |
| **Governing ADRs** | [`docs/decisions/ADR-001-identity-and-tenancy.md`](../decisions/ADR-001-identity-and-tenancy.md) (`Approved`) |
| **Test Runner Mandate** | `npx tsx --test <test-file>` (`node:test` + `node:assert/strict` — **NEVER** `vitest`) |
| **Route Architecture Mandate** | Centralized Express routes in `server.ts` (`AGENTS.md` §12 — **NEVER** split into `src/routes/*.ts`) |

---

## 1. Goal & Business Problem

1. **Close `PBI-001` Residual `SEC-008` (`POST /api/maps/session`):**
   - Commit `dd2553c` guarded 29 of 30 private Express routes, but `POST /api/maps/session` (`server.ts:3982`) remains unauthenticated and reads `process.env.VITE_GOOGLE_MAPS_API_KEY` as a fallback (`server.ts:3983`). Any anonymous caller can mint billable Google Map Tiles 2D/3D sessions at CapeWise's expense.
2. **Deliver `PBI-018` / `FEAT-ENT-001` / `ENAB-014` / `OBS-001` (Enterprise Immutable Audit Logging Stream & Compliance Viewer):**
   - Audit writes are currently fragmented across `/tenants/{tenantId}/auditLogs` (`server.ts:7498`), `/__platform__/superadmin/auditLogs` (`firestore.rules:193`), and `/audit_logs`.
   - `firestore.rules:196-198` (`allow read, write: if isSuperAdmin();`) allows `super_admin` to overwrite or delete platform audit logs, violating cryptographic/regulatory immutability (`TRD-OBS-004`).
   - Security-sensitive routes (`/api/onboard`, `/api/invite/validate`, `/api/add-member`, `/api/auth/sync-claims`, `/api/admin/set-role`, `/api/billing/*`, `/api/reports/seals`) lack a unified, POPIA-compliant audit emitter (`OBS-001`).
   - `src/components/admin/RBACDiagnosticView.tsx:41-55` attempts to query Firestore directly from the client and silently falls back to hardcoded mock rows (`superadmin123`, `tenant-alpha`, `192.168.1.1`) when rules deny the query.

---

## 2. Resolved Design Decisions (Confirmed in `/grill-me` Interview)

| Decision ID | Question | Approved Resolution |
|---|---|---|
| **DEC-PBI018-01** | Canonical Firestore audit storage path | Dual-scoped canonical collections matching `firestore.rules:193,260`: tenant-scoped events write to `/tenants/{tenantId}/auditLogs/{logId}` (`DB-ENT-025A`); platform/cross-tenant events (or pre-tenant onboarding denials) write to `/__platform__/superadmin/auditLogs/{logId}` (`DB-ENT-025B`). Retire unimplemented root `/audit_logs`. |
| **DEC-PBI018-02** | Firestore immutability enforcement | In `firestore.rules:193-199`, replace `allow read, write: if isSuperAdmin();` with `allow get, list: if isSuperAdmin(); allow create: if false; allow update, delete: if false;` (server Admin SDK writes; zero client/admin mutation or deletion). Preserve `allow update, delete: if false;` on `/tenants/{tenantId}/auditLogs/{logId}` (`firestore.rules:263`). |
| **DEC-PBI018-03** | POPIA privacy & IP handling | Never store raw IPv4/IPv6 addresses or unredacted emails/tokens in audit records. Compute `ipHash = sha256( `${ip}:${process.env.AUDIT_IP_SALT ?? 'capewise-audit-salt-v1'}` ).slice(0, 32)` and scrub sensitive metadata keys (`password`, `token`, `authorization`, `secret`, `apiKey`, `idToken`). |
| **DEC-PBI018-04** | Admin compliance viewer API & UI fallback | Add `GET /api/admin/audit-logs` in `server.ts` guarded by `requireAuth()` + `requireRole('tenant_admin', 'super_admin')`. `tenant_admin` callers are strictly confined to `req.auth.identity.tenantId` (`403 TENANT_MISMATCH` if querying another `tenantId`). Remove the silent mock fallback (`superadmin123`) from `RBACDiagnosticView.tsx` in production and render explicit loading/empty/error states. |
| **DEC-SEC008-01** | `POST /api/maps/session` protection | Guard `POST /api/maps/session` (`server.ts:3982`) with `requireAuth()` and rate limiting (`30 req / 15 min` per UID/IP), and read exclusively `process.env.GOOGLE_MAPS_API_KEY` (never `VITE_GOOGLE_MAPS_API_KEY`). Update client caller (`src/services/googlePhotorealisticTilesService.ts` / `MapContainer.tsx`) to attach the Firebase Bearer token when authenticated. |

---

## 3. Explicit In-Scope & Out-of-Scope Boundaries

### In Scope
- `server.ts`:
  - Add `requireAuth()` + per-user rate limiter to `POST /api/maps/session` (`server.ts:3982`) and remove `VITE_GOOGLE_MAPS_API_KEY` fallback (`server.ts:3983`).
  - Wire `AuditLogService` into security-sensitive routes (`/api/onboard`, `/api/invite/validate`, `/api/add-member`, `/api/auth/sync-claims`, `/api/admin/set-role`, `/api/billing/create-checkout-session`, `/api/billing/webhook`, `/api/reports/seals`) and expose `GET /api/admin/audit-logs`.
- `src/services/audit/AuditLogService.ts`:
  - Pure, DI-testable service + `AuditLogStore` port interface (`InMemoryAuditLogStore` for `node:test`, `FirestoreAuditLogStore` for runtime) implementing `logEvent()` and `queryLogs()`, `hashIpAddress()`, and `redactAuditMetadata()`.
- `firestore.rules`:
  - Lock `/__platform__/superadmin/auditLogs/{logId}` (`lines 193-199`) to `allow get, list: if isSuperAdmin(); allow create, update, delete: if false;` and allow `tenant_admin` (`isTenantAdmin(tenantId)`) in addition to `isSuperAdmin()` to read `/tenants/{tenantId}/auditLogs/{logId}` (`lines 260-264`).
- `src/components/admin/RBACDiagnosticView.tsx`:
  - Fetch from `GET /api/admin/audit-logs` with Bearer token, support action/outcome filters, and replace silent mock fallback with explicit empty/error states.
- `scripts/test_pbi001_route_auth_parity.ts` & `scripts/pbi018.audit_logging.test.ts`:
  - Extend `test_pbi001_route_auth_parity.ts` from 29 to 30 routes (adding `POST /api/maps/session`) and add comprehensive unit/contract tests in `scripts/pbi018.audit_logging.test.ts`.

### Out of Scope (Non-Goals)
- External SIEM log shipping (Datadog, Splunk, BigQuery cold storage) — remains in `WAVE-5` (`10-DELIVERY-WAVES.md:148-162`).
- SAML 2.0 / SSO and SOC2 external attestation — remains in `WAVE-5`.
- Multi-seat invite creation/revocation endpoints — covered separately in `PBI-019` (`docs/plans/2026-10-12-pbi-019-feat-adm-002-tenant-invite-workflow.md`).

---

## 4. Regression Risks & Proof Strategy

| Risk ID | Risk Description | Affected Surface | Mitigation & Proof Strategy |
|---|---|---|---|
| **RISK-01** | Guarding `POST /api/maps/session` breaks 3D Photorealistic Tiles or 2D Street View when unauthenticated guests browse `/app/map`. | `server.ts:3982`, `src/components/map/MapContainer.tsx` | Base MapLibre vector tiles (`CAP-001`) do not call `/api/maps/session`; only Google Map Tiles session initialization calls it. Ensure client caller checks `auth.currentUser` before calling `/api/maps/session` and gracefully degrades to standard vector tiles on `401`. |
| **RISK-02** | Audit log write latency or transient Firestore failure blocks primary request path (e.g., webhook or onboarding). | `src/services/audit/AuditLogService.ts`, `server.ts` | Wrap non-critical audit writes in a bounded `try/catch` that logs structured `[AUDIT_WRITE_FAILURE]` to `stderr` without throwing an unhandled rejection, while returning a deterministic promise in tests. |
| **RISK-03** | Cross-tenant data leak in `GET /api/admin/audit-logs` if `tenant_admin` passes `?tenantId=other-tenant`. | `server.ts` (`GET /api/admin/audit-logs`) | Enforce `if (identity.role !== 'super_admin' && requestedTenantId && requestedTenantId !== identity.tenantId) return res.status(403).json({ error: 'Cross-tenant audit log access denied', code: 'TENANT_MISMATCH' });`. Prove with negative contract test. |
| **RISK-04** | Raw IP address or Bearer token leaked into audit metadata (`POPIA` violation). | `src/services/audit/AuditLogService.ts` | Enforce `hashIpAddress(ip)` (`SHA-256` salted digest) and recursive key scrubber (`redactAuditMetadata`) before persisting to `AuditLogStore`. Prove with unit test asserting zero raw IP or token substrings. |

---

## 5. Task 0: Measured Baseline Census (Read-Only Pre-Flight)

Before writing any test or code during an authorized implementation session, verify the exact line numbers and baseline test status:

1. Inspect `server.ts:3980-4015` to confirm `app.post('/api/maps/session', ...)` lacks `requireAuth()` and references `process.env.VITE_GOOGLE_MAPS_API_KEY`.
2. Inspect `firestore.rules:193-199` and `firestore.rules:260-264` to confirm current audit log security rules.
3. Inspect `src/components/admin/RBACDiagnosticView.tsx:1-95` to confirm the client Firestore query and `superadmin123` mock fallback.
4. Run baseline tests:
   ```bash
   npx tsx --test scripts/test_pbi001_route_auth_parity.ts
   npx tsx --test scripts/firestore_rules.static.test.ts
   ```

---

## 6. Step-by-Step TDD Implementation Tasks

### Task 1: Close `PBI-001` Residual `SEC-008` on `POST /api/maps/session`

**Files:**
- Modify: `scripts/test_pbi001_route_auth_parity.ts`
- Modify: `server.ts:3982-4012`

#### Step 1.1 (RED): Add `POST /api/maps/session` to route auth parity test suite
In `scripts/test_pbi001_route_auth_parity.ts`, add `POST /api/maps/session` to the private route table and assert:
1. Unauthenticated `POST /api/maps/session` returns `401` (`AUTH_REQUIRED`).
2. `server.ts` source for `/api/maps/session` does not reference `VITE_GOOGLE_MAPS_API_KEY`.

Run:
```bash
npx tsx --test scripts/test_pbi001_route_auth_parity.ts
```
Expected: **FAIL** (`POST /api/maps/session` currently lacks `requireAuth()` and references `VITE_GOOGLE_MAPS_API_KEY`).

#### Step 1.2 (GREEN): Guard `POST /api/maps/session` and remove `VITE_GOOGLE_MAPS_API_KEY` fallback
In `server.ts:3982-3990`, update the handler:
```ts
app.post('/api/maps/session', requireAuth(), async (req, res) => {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: 'Google Maps API key not configured on server (GOOGLE_MAPS_API_KEY).',
      code: 'MAPS_API_KEY_MISSING',
    });
  }
```
Re-run:
```bash
npx tsx --test scripts/test_pbi001_route_auth_parity.ts
```
Expected: **PASS** (`30/30` private routes guarded).

---

### Task 2: Lock Audit Log Immutability in `firestore.rules` (`ENAB-003` / `ENAB-014`)

**Files:**
- Modify: `scripts/firestore_rules.static.test.ts`
- Modify: `firestore.rules:193-199,260-264`

#### Step 2.1 (RED): Add static rule assertions for platform and tenant audit log immutability
In `scripts/firestore_rules.static.test.ts`, add a test verifying:
1. `/__platform__/superadmin/auditLogs/{logId}` explicitly sets `allow update, delete: if false;` and `allow create: if false;` (no `allow read, write: if isSuperAdmin()`).
2. `/tenants/{tenantId}/auditLogs/{logId}` allows `get, list` for `isSuperAdmin() || isTenantAdmin(tenantId)` and sets `allow create: if false; allow update, delete: if false;`.

Run:
```bash
npx tsx --test scripts/firestore_rules.static.test.ts
```
Expected: **FAIL** (`firestore.rules:196` currently has `allow read, write: if isSuperAdmin();`).

#### Step 2.2 (GREEN): Update `firestore.rules`
In `firestore.rules:193-199`:
```protobuf
    match /__platform__/superadmin/auditLogs/{logId} {
      allow get, list: if isSuperAdmin();
      allow create: if false; // Written exclusively by server Admin SDK
      allow update, delete: if false; // Strictly immutable audit trail
    }
```
In `firestore.rules:260-264`:
```protobuf
      match /auditLogs/{logId} {
        allow get, list: if isSuperAdmin() || isTenantAdmin(tenantId);
        allow create: if false; // Written exclusively by server Admin SDK
        allow update, delete: if false; // Strictly immutable audit trail
      }
```
Re-run:
```bash
npx tsx --test scripts/firestore_rules.static.test.ts
```
Expected: **PASS**.

---

### Task 3: Create `AuditLogService` with POPIA `ipHash`, PII Redaction, and Dual-Collection Store (`PBI-018`)

**Files:**
- Create: `scripts/pbi018.audit_logging.test.ts`
- Create: `src/services/audit/AuditLogService.ts`

#### Step 3.1 (RED): Write unit tests for `AuditLogService` in `scripts/pbi018.audit_logging.test.ts`
Write tests using `node:test` and `node:assert/strict` covering:
1. `hashIpAddress('196.25.1.100', 'test-salt')` returns a deterministic 32-char hex digest and never contains `'196.25.1.100'`.
2. `redactAuditMetadata()` scrubs `authorization`, `idToken`, `password`, `apiKey`, `secret`, and masks email strings in nested metadata objects.
3. `auditLogService.logEvent()` routes events with a non-empty `tenantId` (`!== 'default'` and `!== '__platform__'`) to `/tenants/{tenantId}/auditLogs/{logId}` and platform-wide events to `/__platform__/superadmin/auditLogs/{logId}`.
4. `auditLogService.queryLogs()` enforces tenant confinement: a `tenant_admin` of `tenant-a` querying `tenant-b` throws `AuditAuthorizationError` (`403 TENANT_MISMATCH`), whereas `super_admin` can query either tenant or `__platform__`.

Run:
```bash
npx tsx --test scripts/pbi018.audit_logging.test.ts
```
Expected: **FAIL** (`src/services/audit/AuditLogService.ts` does not exist yet).

#### Step 3.2 (GREEN): Implement `src/services/audit/AuditLogService.ts`
Implement:
- `AuditAction`, `AuditOutcome` (`'SUCCESS' | 'DENIED' | 'ERROR'`), `AuditLogRecord`, `AuditLogInput`, and `AuditLogQueryFilters` types.
- `AuditLogStore` port interface with `InMemoryAuditLogStore` (for deterministic tests) and `FirestoreAuditLogStore` (writing to `db.collection('tenants').doc(tenantId).collection('auditLogs').doc(id)` or `db.doc(`__platform__/superadmin/auditLogs/${id}`)`).
- `hashIpAddress(rawIp, salt)` using Node `node:crypto` `createHash('sha256')`.
- `redactAuditMetadata(metadata)` stripping sensitive keys and truncating oversized strings.
- `AuditLogService` class with `logEvent(input)` and `queryLogs(requester, filters)`.

Re-run:
```bash
npx tsx --test scripts/pbi018.audit_logging.test.ts
```
Expected: **PASS**.

---

### Task 4: Wire `GET /api/admin/audit-logs` & Security Route Emitters in `server.ts` (`OBS-001`)

**Files:**
- Modify: `scripts/pbi018.audit_logging.test.ts`
- Modify: `server.ts`

#### Step 4.1 (RED): Add Express contract tests for `GET /api/admin/audit-logs` and route audit emission
Extend `scripts/pbi018.audit_logging.test.ts` with HTTP/handler contract tests asserting:
1. Unauthenticated `GET /api/admin/audit-logs` returns `401 AUTH_REQUIRED`.
2. `standard_user` calling `GET /api/admin/audit-logs` returns `403 INSUFFICIENT_ROLE` and emits an `AUTHZ_DENIED` audit log entry.
3. `tenant_admin` of `tenant-alpha` calling `GET /api/admin/audit-logs` receives only `tenant-alpha` logs; passing `?tenantId=tenant-beta` returns `403 TENANT_MISMATCH`.
4. `super_admin` calling `GET /api/admin/audit-logs?scope=platform` or `?tenantId=tenant-beta` receives the requested logs.

Run:
```bash
npx tsx --test scripts/pbi018.audit_logging.test.ts
```
Expected: **FAIL** (`GET /api/admin/audit-logs` not yet defined in `server.ts`).

#### Step 4.2 (GREEN): Implement `GET /api/admin/audit-logs` and route audit hooks in `server.ts`
1. Register `GET /api/admin/audit-logs` in `server.ts` guarded by `requireAuth()` and `requireRole('tenant_admin', 'super_admin')`.
2. Emit structured `auditLogService.logEvent(...)` records in `/api/onboard`, `/api/invite/validate`, `/api/add-member`, `/api/auth/sync-claims`, `/api/admin/set-role`, `/api/billing/create-checkout-session`, `/api/billing/webhook`, and `/api/reports/seals`.
3. Add `GET /api/admin/audit-logs` to `scripts/test_pbi001_route_auth_parity.ts` so route auth parity covers the new admin endpoint as well.

Re-run:
```bash
npx tsx --test scripts/pbi018.audit_logging.test.ts
npx tsx --test scripts/test_pbi001_route_auth_parity.ts
```
Expected: **PASS**.

---

### Task 5: Wire `RBACDiagnosticView.tsx` to `GET /api/admin/audit-logs` Without Mock Fallback

**Files:**
- Modify: `src/components/admin/RBACDiagnosticView.tsx`
- Modify: `scripts/pbi018.audit_logging.test.ts`

#### Step 5.1 (RED): Add source-contract test for `RBACDiagnosticView.tsx`
In `scripts/pbi018.audit_logging.test.ts`, add a contract test verifying that `src/components/admin/RBACDiagnosticView.tsx`:
1. Calls `/api/admin/audit-logs` with an `Authorization: Bearer` header.
2. Does NOT contain the hardcoded mock strings `'superadmin123'` or `'192.168.1.1'`.
3. Renders explicit `data-testid="audit-log-error"` and `data-testid="audit-log-empty"` states.

Run:
```bash
npx tsx --test scripts/pbi018.audit_logging.test.ts
```
Expected: **FAIL** (`RBACDiagnosticView.tsx:48` still contains `'superadmin123'` and `'192.168.1.1'`).

#### Step 5.2 (GREEN): Update `src/components/admin/RBACDiagnosticView.tsx`
Replace the direct Firestore `collection(db, 'audit_logs')` call and hardcoded mock fallback in `src/components/admin/RBACDiagnosticView.tsx` with an authenticated `fetch('/api/admin/audit-logs?limit=50', { headers: { Authorization: `Bearer ${token}` } })` call, action/outcome filter controls, and explicit loading, empty (`data-testid="audit-log-empty"`), and error (`data-testid="audit-log-error"`) states using `surface-*` design tokens.

Re-run:
```bash
npx tsx --test scripts/pbi018.audit_logging.test.ts
```
Expected: **PASS**.

---

## 7. Mandatory Verification & Quality Gates

Before claiming completion of an authorized implementation session, run and paste the exact output of:

```bash
npx tsx --test scripts/test_pbi001_route_auth_parity.ts
npx tsx --test scripts/pbi018.audit_logging.test.ts
npx tsx --test scripts/firestore_rules.static.test.ts
npx tsc --noEmit
npx eslint "src/" --quiet
npm run test:quality
npm run security:gate
npm run docs:links
```
