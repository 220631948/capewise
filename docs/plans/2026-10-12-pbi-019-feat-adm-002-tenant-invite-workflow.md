<!--
FILE: docs/plans/2026-10-12-pbi-019-feat-adm-002-tenant-invite-workflow.md
PURPOSE: Implementation-ready TDD plan for PBI-019 / FEAT-ADM-002 / SEC-002 (Multi-Seat Tenant Organization Invitations, Unified /tenant_invites/{code} Schema, and Atomic Redemption).
LAST-VERIFIED: 2026-10-12
AUTHORITY: High (Approved Implementation Plan — Execution Requires Separate Authorization)
-->

# Implementation Plan — `PBI-019` (`FEAT-ADM-002` / `SEC-002`): Multi-Seat Tenant Organization Invitations & Atomic Redemption

> **For Autonomous Coding Agents:** REQUIRED SUB-SKILL: Use `executing-plans` or `test-driven-development` **only when implementation is explicitly authorized by the user**. Every task follows strict **Red-Green-Refactor** cycles using `node:test` + `node:assert/strict` + `npx tsx`.

---

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-12-PBI-019-FEAT-ADM-002` |
| **Queue Item** | `15-NEXT-WORK-QUEUE.md` `#3 PBI-019` (`40/60`, `WAVE-4`) |
| **Parent Specification** | [`docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md`](../features/administration/FEAT-ADM-002-tenant-invite-workflow.md) |
| **Related Specifications & Backlog IDs** | [`docs/features/administration/FEAT-ADM-001-route-authorization-parity.md`](../features/administration/FEAT-ADM-001-route-authorization-parity.md), `SEC-002` ([`docs/plans/PRIORITIZED_ENGINEERING_BACKLOG.md:72-84`](PRIORITIZED_ENGINEERING_BACKLOG.md)), `ENAB-002`, `ENAB-003` |
| **Governing ADRs** | [`docs/decisions/ADR-001-identity-and-tenancy.md`](../decisions/ADR-001-identity-and-tenancy.md) (`Approved`, `QDR-012` 3-tier role model) |
| **Test Runner Mandate** | `npx tsx --test <test-file>` (`node:test` + `node:assert/strict` — **NEVER** `vitest`) |
| **Route Architecture Mandate** | Centralized Express routes in `server.ts` (`AGENTS.md` §12 — **NEVER** split into `src/routes/*.ts`) |

---

## 1. Goal & Business Problem

1. **Eliminate `SEC-002` Hardcoded Invite Fallback Seeding & Race Condition (`server.ts:7396-7559`):**
   - `POST /api/invite/validate` (`server.ts:7418-7450`) still seeds hardcoded `COCT-MEM-998` and `PRO-CAPE-101` invite records into Firestore when `/tenant_invites/{code}` is missing, and increments `usedCount` (`server.ts:7509-7512`) outside a Firestore transaction (allowing concurrent requests to bypass `maxUses` seat limits).
2. **Unify Split Invite Collection Schemas (`server.ts` vs `functions/src/invite.ts`):**
   - `server.ts:7415` reads `/tenant_invites/{code}` (`{ active, role, tenantId, maxUses, usedCount, expiresAt }`), whereas `functions/src/invite.ts:106-191` writes to `/invites/{code}` (`{ used, usedBy, role, tenantId }`). Invites minted via Cloud Functions cannot be redeemed via Express, and vice versa.
3. **Deliver `tenant_admin` Multi-Seat Invite Lifecycle (`FEAT-ADM-002`):**
   - Provide `POST /api/admin/invites`, `GET /api/admin/invites`, and `DELETE /api/admin/invites/:code` so `tenant_admin` users can mint, inspect, and revoke seat invitations for their own `tenantId` (and `super_admin` across tenants).
4. **Enforce `QDR-012` Canonical Three-Role Validation on `/api/add-member` (`server.ts:7584`):**
   - `POST /api/add-member` currently defaults `role = 'Editor'` (`server.ts:7563`) and accepts non-canonical strings (`'Admin'`, `'Viewer'`, `'Editor'`, `'Analyst'`, `server.ts:7584`), violating `QDR-012` (`'standard_user' | 'tenant_admin' | 'super_admin'`).

---

## 2. Resolved Design Decisions (Confirmed in `/grill-me` Interview)

| Decision ID | Question | Approved Resolution |
|---|---|---|
| **DEC-PBI019-01** | Canonical Firestore collection & document schema | Standardize on `/tenant_invites/{code}` (`DB-ENT-028`) across both `server.ts` and `functions/src/invite.ts`. Fields: `code`, `tenantId`, `role` (`'standard_user' \| 'tenant_admin'`), `active`, `maxUses`, `usedCount`, `claimedBy` (`string[]`), `targetEmail` (`string \| null`), `createdByUid`, `createdAt`, `expiresAt`, `revokedByUid`, `revokedAt`. |
| **DEC-PBI019-02** | Hardcoded fallback invite removal (`SEC-002`) | Delete the `DEFAULT_INVITES` (`COCT-MEM-998`, `PRO-CAPE-101`) auto-seeding block from `POST /api/invite/validate` (`server.ts:7418-7450`). Any unseeded code returns `404 INVITE_NOT_FOUND`. |
| **DEC-PBI019-03** | Concurrency & anti-rebinding invariants | Execute invite redemption inside a single `db.runTransaction`: verify `active === true`, `Date.now() < Date.parse(expiresAt)`, `usedCount < maxUses`, optional `targetEmail` match (`403 INVITE_EMAIL_MISMATCH`), and caller `existingTenantId` (`409 CROSS_TENANT_REBIND_FORBIDDEN` if already bound to a different non-default tenant). Replay by the same `uid`already in `claimedBy` is idempotent (`200 OK` without double-incrementing `usedCount`). |
| **DEC-PBI019-04** | Role ceiling & `/api/add-member` canonicalization | Invites may only grant `'standard_user'` or `'tenant_admin'` (never `'super_admin'` — `403 ROLE_ESCALATION_FORBIDDEN`). Restrict `/api/add-member` (`server.ts:7563-7590`) to canonical `QDR-012` roles (`'standard_user' \| 'tenant_admin'`, defaulting to `'standard_user'`). |

---

## 3. Explicit In-Scope & Out-of-Scope Boundaries

### In Scope
- `src/services/tenancy/TenantInviteService.ts`:
  - Pure, DI-testable service + `TenantInviteStore` port interface (`InMemoryTenantInviteStore` for unit/concurrency tests, `FirestoreTenantInviteStore` using `db.runTransaction` for production) implementing `createInvite()`, `listInvites()`, `revokeInvite()`, and `redeemInvite()`.
- `server.ts`:
  - Replace inline `/api/invite/validate` logic (`server.ts:7396-7559`) with `tenantInviteService.redeemInvite()` + `auditLogService.logEvent()`, removing `COCT-MEM-998` and `PRO-CAPE-101` fallback seeding.
  - Add `POST /api/admin/invites`, `GET /api/admin/invites`, and `DELETE /api/admin/invites/:code` guarded by `requireAuth()` + `requireRole('tenant_admin', 'super_admin')`.
  - Update `POST /api/add-member` (`server.ts:7560-7665`) to validate `role` against `['standard_user', 'tenant_admin']` (default `'standard_user'`).
- `functions/src/invite.ts`:
  - Align `validateInviteCode` (`lines 106-163`) and `generateInviteCode` (`lines 168-191`) to use `/tenant_invites/{code}` and the canonical `DB-ENT-028` schema inside `db.runTransaction`.
- `firestore.rules`:
  - Add explicit rule `/tenant_invites/{code}` (`allow read, write: if false;` — Admin SDK only) and remove legacy `/invites/{inviteCode}` client access.
- `src/pages/app/AdminPage.tsx` (or `src/components/admin/TenantInviteManager.tsx`):
  - Provide a clean, accessible (`GATE-07`/`GATE-08`) invite management panel for `tenant_admin` / `super_admin` to generate, copy, list, and revoke invite codes.
- `scripts/pbi019.tenant_invites.test.ts`:
  - Comprehensive TDD contract & concurrency test suite (`node:test` + `npx tsx`).

### Out of Scope (Non-Goals)
- Automated outbound SMTP email delivery (`ENAB-011` — invite codes are returned to the admin UI for copy/share until `ENAB-011` ships).
- Per-seat billing proration charges (`RES-005` / `RES-012` — seat counts are tracked in `/tenants/{tenantId}`, but live payment gateway charging remains gated on `CDG-01`).

---

## 4. Regression Risks & Proof Strategy

| Risk ID | Risk Description | Affected Surface | Mitigation & Proof Strategy |
|---|---|---|---|
| **RISK-INV-01** | Existing tests in `scripts/test_security_tenant_isolation.ts` rely on `/api/invite/validate` behavior. | `scripts/test_security_tenant_isolation.ts`, `server.ts:7396` | Inspect `scripts/test_security_tenant_isolation.ts` before editing; ensure explicit test fixtures seed `/tenant_invites/{code}` via the store and that all 28 existing isolation tests continue to pass (`28/28`). |
| **RISK-INV-02** | Concurrent redemptions of a `maxUses: 1` invite code both succeed due to non-transactional read-modify-write. | `src/services/tenancy/TenantInviteService.ts`, `server.ts` | Enforce atomic check-and-increment in `TenantInviteStore.redeemInviteTransaction()`. Prove with a `Promise.all([redeem(userA), redeem(userB)])` concurrency test asserting exactly one `200 OK` and one `409 INVITE_EXHAUSTED`. |
| **RISK-INV-03** | A `tenant_admin` of `tenant-a` mints or revokes invites belonging to `tenant-b`, or mints a `super_admin` invite. | `src/services/tenancy/TenantInviteService.ts`, `server.ts` | Enforce strict tenant confinement (`requester.role !== 'super_admin' && targetTenantId !== requester.tenantId` → `403 TENANT_MISMATCH`) and role allowlist (`role ∈ ['standard_user', 'tenant_admin']` → `403 ROLE_ESCALATION_FORBIDDEN`). |
| **RISK-INV-04** | User already bound to `tenant-a` redeems an invite for `tenant-b` and silently switches tenants (`cross-tenant rebind`). | `src/services/tenancy/TenantInviteService.ts` | Reject with `409 CROSS_TENANT_REBIND_FORBIDDEN` within the transaction before incrementing `usedCount`. |

---

## 5. Task 0: Measured Baseline Census (Read-Only Pre-Flight)

Before writing any test or code during an authorized implementation session:

1. Inspect `server.ts:7396-7665` to verify the current `/api/invite/validate` and `/api/add-member` implementations.
2. Inspect `functions/src/invite.ts:1-192` to verify the split `/invites/{code}` Callable functions.
3. Inspect `firestore.rules:180-270` to verify `/invites/{inviteCode}` vs `/tenant_invites/{code}`.
4. Run baseline isolation tests:
   ```bash
   npx tsx --test scripts/test_security_tenant_isolation.ts
   ```

---

## 6. Step-by-Step TDD Implementation Tasks

### Task 1: Build `TenantInviteService` & Atomic `InMemoryTenantInviteStore` / `FirestoreTenantInviteStore`

**Files:**
- Create: `scripts/pbi019.tenant_invites.test.ts`
- Create: `src/services/tenancy/TenantInviteService.ts`

#### Step 1.1 (RED): Write unit & concurrency tests in `scripts/pbi019.tenant_invites.test.ts`
Using `node:test` and `node:assert/strict`, write tests covering:
1. **Minting (`createInvite`):**
   - Generates a CSPRNG code `CW-<TENANT_PREFIX>-<12_CHAR_BASE32>` (`crypto.randomBytes`).
   - Rejects `role: 'super_admin'` with `403 ROLE_ESCALATION_FORBIDDEN`.
   - Rejects `tenant_admin` attempting to create an invite for another `tenantId` with `403 TENANT_MISMATCH`.
   - Rejects `maxUses < 1` or `maxUses > 100` or `expiresInHours < 1` or `expiresInHours > 720` with `400 INVALID_INVITE_PARAMS`.
2. **Redemption (`redeemInvite`):**
   - Rejects unknown code (including `COCT-MEM-998` and `PRO-CAPE-101` when unseeded) with `404 INVITE_NOT_FOUND`.
   - Rejects revoked (`active: false`) or expired (`expiresAt < now`) invite with `410 INVITE_EXPIRED_OR_REVOKED`.
   - Rejects mismatched `targetEmail` (case-insensitive) with `403 INVITE_EMAIL_MISMATCH`.
   - Rejects cross-tenant rebinding (`existingTenantId === 'tenant-a'` redeeming `'tenant-b'` invite) with `409 CROSS_TENANT_REBIND_FORBIDDEN`.
   - Supports idempotent replay when `uid` is already in `claimedBy` (`200 OK`, `usedCount` unchanged).
   - **Concurrency proof:** `Promise.all` with 2 distinct users redeeming a `maxUses: 1` invite results in 1 success (`usedCount === 1`, `active === false`) and 1 `409 INVITE_EXHAUSTED`.
3. **Listing & Revocation (`listInvites`, `revokeInvite`):**
   - `tenant_admin` can list and revoke only their own tenant's invites; `403 TENANT_MISMATCH` on cross-tenant revoke.

Run:
```bash
npx tsx --test scripts/pbi019.tenant_invites.test.ts
```
Expected: **FAIL** (`src/services/tenancy/TenantInviteService.ts` does not exist yet).

#### Step 1.2 (GREEN): Implement `src/services/tenancy/TenantInviteService.ts`
Implement `TenantInviteService`, `TenantInviteRecord` (`DB-ENT-028`), `InMemoryTenantInviteStore`, and `FirestoreTenantInviteStore` (using `db.runTransaction` on `db.collection('tenant_invites').doc(normalizedCode)`).

Re-run:
```bash
npx tsx --test scripts/pbi019.tenant_invites.test.ts
```
Expected: **PASS**.

---

### Task 2: Harden `/api/invite/validate`, Canonicalize `/api/add-member`, and Add `/api/admin/invites` Routes in `server.ts`

**Files:**
- Modify: `scripts/pbi019.tenant_invites.test.ts`
- Modify: `server.ts:7396-7665`
- Modify: `scripts/test_pbi001_route_auth_parity.ts`

#### Step 2.1 (RED): Add HTTP/source contract tests for `server.ts` invite and member endpoints
In `scripts/pbi019.tenant_invites.test.ts`, add tests asserting:
1. `server.ts` no longer contains hardcoded fallback seeding for `'COCT-MEM-998'` or `'PRO-CAPE-101'`.
2. `POST /api/admin/invites`, `GET /api/admin/invites`, and `DELETE /api/admin/invites/:code` are registered in `server.ts` with `requireAuth()` and `requireRole('tenant_admin', 'super_admin')`.
3. `POST /api/add-member` validates `role` against `['standard_user', 'tenant_admin', 'super_admin']` (`QDR-012`) and rejects legacy `'Editor'` / `'Viewer'` strings with `400 INVALID_ROLE`.

Run:
```bash
npx tsx --test scripts/pbi019.tenant_invites.test.ts
```
Expected: **FAIL**.

#### Step 2.2 (GREEN): Update `server.ts` and `scripts/test_pbi001_route_auth_parity.ts`
1. In `server.ts:7396-7559`, remove the `DEFAULT_INVITES` (`COCT-MEM-998`, `PRO-CAPE-101`) seeding block and delegate `POST /api/invite/validate` to `tenantInviteService.redeemInvite()`.
2. Register `POST /api/admin/invites`, `GET /api/admin/invites`, and `DELETE /api/admin/invites/:code` in `server.ts`.
3. In `server.ts:7563-7590` (`POST /api/add-member`), replace `['Admin', 'Viewer', 'Editor', 'Analyst', 'tenant_admin', 'standard_user']` with canonical `['standard_user', 'tenant_admin']` (or `'super_admin'` only when caller is `super_admin`), defaulting to `'standard_user'`.
4. Add the new `/api/admin/invites` routes to `scripts/test_pbi001_route_auth_parity.ts`.

Re-run:
```bash
npx tsx --test scripts/pbi019.tenant_invites.test.ts
npx tsx --test scripts/test_security_tenant_isolation.ts
npx tsx --test scripts/test_pbi001_route_auth_parity.ts
```
Expected: **PASS**.

---

### Task 3: Unify `functions/src/invite.ts` & `firestore.rules` on `/tenant_invites/{code}`

**Files:**
- Modify: `functions/src/invite.ts:106-191`
- Modify: `firestore.rules:183-189`
- Modify: `scripts/firestore_rules.static.test.ts`

#### Step 3.1 (RED): Add contract tests for `functions/src/invite.ts` and `firestore.rules`
In `scripts/pbi019.tenant_invites.test.ts` and `scripts/firestore_rules.static.test.ts`, assert:
1. `functions/src/invite.ts` references `collection('tenant_invites')` and `runTransaction` (and never `collection('invites')`).
2. `firestore.rules` explicitly denies direct client reads/writes on `/tenant_invites/{code}` (`allow read, write: if false;`).

Run:
```bash
npx tsx --test scripts/pbi019.tenant_invites.test.ts
npx tsx --test scripts/firestore_rules.static.test.ts
```
Expected: **FAIL**.

#### Step 3.2 (GREEN): Update `functions/src/invite.ts` and `firestore.rules`
1. Update `functions/src/invite.ts` (`validateInviteCode` and `generateInviteCode`) to read/write `/tenant_invites/{code}` with the `DB-ENT-028` fields (`active`, `maxUses`, `usedCount`, `claimedBy`, `expiresAt`, `role`, `tenantId`) inside `db.runTransaction`, and restrict `generateInviteCode` to callers with `role === 'tenant_admin'` (for their own `tenantId`) or `role === 'super_admin'`.
2. In `firestore.rules:183-189`, add `/tenant_invites/{code}` (`allow read, write: if false;`) and lock `/invites/{inviteCode}` (`allow read, write: if false;`).

Re-run:
```bash
npx tsx --test scripts/pbi019.tenant_invites.test.ts
npx tsx --test scripts/firestore_rules.static.test.ts
```
Expected: **PASS**.

---

### Task 4: Add Tenant Invite Management UI Panel in Admin Console (`FEAT-ADM-002` §9)

**Files:**
- Create: `src/components/admin/TenantInviteManager.tsx`
- Modify: `src/pages/app/AdminPage.tsx`
- Modify: `scripts/pbi019.tenant_invites.test.ts`

#### Step 4.1 (RED): Add UI contract test in `scripts/pbi019.tenant_invites.test.ts`
Assert that `src/components/admin/TenantInviteManager.tsx` exists, uses `surface-*` tokens, exposes `data-testid="create-invite-form"`, `data-testid="invite-list-table"`, and `data-testid="revoke-invite-btn"`, and is rendered inside `src/pages/app/AdminPage.tsx`.

#### Step 4.2 (GREEN): Implement `src/components/admin/TenantInviteManager.tsx` and mount in `AdminPage.tsx`
Implement the component calling `GET /api/admin/invites`, `POST /api/admin/invites`, and `DELETE /api/admin/invites/:code` with explicit loading, empty, error, copy-to-clipboard, and revoke confirmation states.

Re-run:
```bash
npx tsx --test scripts/pbi019.tenant_invites.test.ts
```
Expected: **PASS**.

---

## 7. Mandatory Verification & Quality Gates

Before claiming completion of an authorized implementation session, run and paste the exact output of:

```bash
npx tsx --test scripts/pbi019.tenant_invites.test.ts
npx tsx --test scripts/test_security_tenant_isolation.ts
npx tsx --test scripts/test_pbi001_route_auth_parity.ts
npx tsx --test scripts/firestore_rules.static.test.ts
npx tsc --noEmit
npx eslint "src/" --quiet
npm run test:quality
npm run security:gate
npm run docs:links
```
