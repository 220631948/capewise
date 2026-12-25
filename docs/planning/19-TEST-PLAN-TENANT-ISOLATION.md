<!--
FILE: docs/planning/19-TEST-PLAN-TENANT-ISOLATION.md
PURPOSE: Test plan for tenant isolation: cross-tenant data access blocked, runId replay binding, route-level auth guards. Contains test scenarios, expected assertions, test script paths, and run commands. No production code is modified by this plan; only test scripts (to be authored) and this document are added.
LAST-VERIFIED: 2026-12-22 (document only; referenced test scripts not yet authored)
AUTHORITY: Medium (test plan; requires owner approval before scripts are authored or wired into CI)
CHANGE NOTES:
  - 2026-12-22: created.
-->

# Test Plan — Tenant Isolation

## 1. Scope
Verifies that tenant boundaries cannot be crossed by callers:

1. Cross-tenant data access blocked: a caller authenticated as tenant A cannot read/write tenant B's parcels, dossiers, jobs, seals, or blobs.
2. runId replay binding: an `agent/stream` runId created under tenant A's identity cannot be replayed or hijacked under tenant B's identity (SSE replay buffer bound to the creating tenant/session).
3. Route-level auth guards: bearer auth required; role-based route guards (e.g. concierge = `super_admin` only); tenantId resolved from verified claims first, profile second; no self role-escalation; caller-supplied tenantId that disagrees with the caller's own tenant is rejected.

Relevant production surfaces: `POST /api/agent/stream` (runId sessions, server.ts ~5205–5357), `POST /api/commercial/admin/fulfill-concierge` (super_admin guard), GeoJSON/tile routes (tenantId match 403, server.ts ~1481–1544), `POST /api/admin/audit-log` (tenant derived from verified identity), permitwise jobs (strict cross-tenant 404), `tenantQuotaGuard` (fail-closed quota reads), `TenantAuthGuard` (client-side guard; already unit-tested in `src/components/__tests__/TenantAuthGuard.security.test.ts`).

No production code is modified. Test scripts use the repo's in-memory DB stub pattern and, for route-level assertions, a booted dev server.

## 2. Regression baseline
- `src/components/__tests__/TenantAuthGuard.security.test.ts` — production-mode localStorage force-bypass disabled (run via `npx tsx src/components/__tests__/TenantAuthGuard.security.test.ts`).
- `npm run test:authz` — authz suite (72/72 PASS baseline), incl. live booted-server fail-closed probe of `POST /api/admin/audit-log`.
- `scripts/pbi034.feasibility_job_queue.test.ts` — strict cross-tenant 404 on permitwise job polling.
- Route-level 403 tenant-match guards on GeoJSON / tile recompute (server.ts ~1494, ~1540) — exercised by review, not yet by a dedicated script.

## 3. Test scenarios

| ID | Scenario | Given | When | Then |
|----|----------|-------|------|------|
| TI1.1 | Cross-tenant parcel/dossier read blocked | Bearer token for standard_user of tenant A; dossier/job/seal owned by tenant B | `GET` tenant B's resource endpoint | HTTP 403 or strict 404; no tenant B data in body; no error message leaking tenant B's identifiers |
| TI1.2 | Cross-tenant write blocked | Bearer token for tenant A; request body targets tenant B parcel/dossier | `POST /PUT` tenant B's resource | HTTP 403; no tenant B state modified |
| TI1.3 | Caller-supplied tenantId mismatch rejected | Bearer token for tenant A; body `tenantId` = tenant B | `POST` GeoJSON/tile route requiring explicit tenantId | HTTP 403 (`Forbidden: Cannot process … for a different tenant` or equivalent code) |
| TI1.4 | Missing tenantId rejected (non-super) | Bearer token for tenant standard_user; no tenantId in body/claims | `POST` tenant-scoped route | HTTP 400 (`TENANT_ID_REQUIRED`) |
| TI1.5 | Concierge = super_admin only | Bearer token for `tenant_admin` / `standard_user` | `POST /api/commercial/admin/fulfill-concierge` | HTTP 403 `SUPER_ADMIN_REQUIRED`; unauthenticated → HTTP 401 |
| TI1.6 | Bearer auth required | No Authorization header | Any protected route (`requireAuth()`) | HTTP 401 (`UNAUTHENTICATED` / missing bearer token) |
| TI1.7 | No self role-escalation | standard_user profile/claims | Any attempt to elevate role via request body | Role ignored; resolved from verified claims first, profile second; effective role stays standard_user |
| TI1.8 | runId binding: creation under tenant A | Bearer token for tenant A; `POST /api/agent/stream` with `runId=R` | Session created; `agentRunSessions[R]` bound to tenant A | runId stored; SSE replay buffer initialized for tenant A's session |
| TI1.9 | runId replay hijack blocked | runId R created under tenant A; bearer token for tenant B presents `runId=R` + `Last-Event-ID` | `POST /api/agent/stream` replay from tenant B | HTTP 403 or a fresh session bound to tenant B; tenant A's buffered events never returned to tenant B |
| TI1.10 | runId validation | `runId` > 128 chars / empty / missing | `POST /api/agent/stream` | >128 chars truncated to 128; empty/missing → `crypto.randomUUID()`; no cross-tenant collision possible |
| TI1.11 | Tenant quota fail-closed | Firestore `tenantQuotas` read throws (outage) | Billed provider call for tenant | Call blocked (`unavailable` outcome → HTTP 503 `TENANT_QUOTA_UNAVAILABLE`); no unbounded spend without accounting |
| TI1.12 | Super admin is tenant-global | Bearer token for `super_admin` | Cross-tenant read of tenant B resource | Permitted (positive control); audit event stamped with super_admin identity and requested tenant |
| TI1.13 | Writes stamped with resolved tenantId | Any mutating route for non-super caller | `POST`/`PUT` | Stored `tenantId` = caller's resolved tenantId, never the caller-supplied value when they disagree |

## 4. Expected assertions (summary)
- Cross-tenant reads: 403 or strict 404 — never 200 with tenant B's data; response must not leak tenant B ids/names.
- Cross-tenant writes: 403; zero state mutation of tenant B resources.
- TenantId mismatch: 403 (routes ~1494/~1540 pattern) or 400 `TENANT_ID_REQUIRED` when absent.
- Concierge: `tenant_admin`/`standard_user` → 403 `SUPER_ADMIN_REQUIRED`; no token → 401.
- Bearer: missing → 401 `missing bearer token` / `UNAUTHENTICATED`.
- Role: resolved from claims first, profile second; caller-supplied role/tenant never escalates.
- runId: created session bound to creating tenant; replay from a different tenant returns 403 or fresh session, never the original tenant's buffered SSE events; oversized runId truncated; missing runId auto-generated.
- Quota: read failure ⇒ call blocked (fail closed); never proceed-under-uncertainty.
- Super admin: tenant-global access permitted as positive control, fully audited.
- Writes: durable `tenantId` equals resolved caller tenant for non-super callers.

## 5. Test scripts and how to run

| Script | Coverage | How to run |
|--------|----------|------------|
| `scripts/qa/tenant-isolation-route-guards.test.ts` | TI1.1–TI1.7, TI1.11–TI1.13 (service/route layer; in-memory DB stub; route assertions against booted server for 403/401 codes) | `npx tsx scripts/qa/tenant-isolation-route-guards.test.ts`; route variant: `PORT=3001 npm run dev` → `BASE_URL=http://localhost:3001 npx tsx scripts/qa/tenant-isolation-route-guards.test.ts` |
| `scripts/qa/tenant-isolation-runid-replay.test.ts` | TI1.8–TI1.10 (`agentRunSessions` runId binding + SSE replay cross-tenant hijack) | `npx tsx scripts/qa/tenant-isolation-runid-replay.test.ts` |
| `src/components/__tests__/TenantAuthGuard.security.test.ts` (existing) | Client-side production bypass guard | `npx tsx src/components/__tests__/TenantAuthGuard.security.test.ts` |
| `npm run test:authz` | Authz suite incl. booted-server fail-closed probe of `POST /api/admin/audit-log` | `npm run test:authz` (baseline 72/72 PASS) |

Conventions: `node:test` + `node:assert/strict`; `FILE:` header comment block; in-memory Firestore stub patterned on `scripts/pbi039.payment_gateway.test.ts`; never assert UI-only restrictions as security — all guards tested at the route/server level per AGENTS.md tenancy rules.

Wiring into CI: once scripts pass locally, register new scripts in `package.json` `test:quality` and confirm `npx tsc --noEmit`, `npx eslint scripts/qa/...`, `npm run test:quality`, `npm run test:authz`, and `npm run governance:gate` all green before merge.

## 6. Out of scope
- Row-level Firestore security rules (`firestore.rules`) — covered separately by rules-emulator harness (`scripts/qa/rules-emulator-harness.mjs`), not by these scripts.
- `TenantAuthGuard` React rendering beyond the existing security unit test.
- Cross-tenant Azure SAS path guards beyond `assertUserBlobPath` (upload path covered by plan 18 where it intersects tenancy).
