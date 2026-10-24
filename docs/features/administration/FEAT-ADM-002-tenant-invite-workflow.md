<!--
FILE: docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md
PURPOSE: Feature Specification for Multi-Seat Tenant Organization Invitations, Atomic Invite Redemption, and Admin Invite Management (PBI-019 / SEC-002).
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product & Security Feature Specification)
CHANGE NOTES:
  - 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - 2026-10-12: Created to resolve dangling specification reference `FEAT-ADM-002` (`CONFLICT-010` item 7 in `13-TRACEABILITY-MATRIX.md:232`) and codify the unified `/tenant_invites/{code}` transactional invite contract across Express (`server.ts`) and Firebase Callable (`functions/src/invite.ts`).
-->

# FEAT-ADM-002 — Multi-Seat Tenant Organization Invitations & Atomic Redemption

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P2` (Score `40/60` in `05-PRODUCT-BACKLOG.md`; closes `P0` identity lifecycle residual `SEC-002`)
- **Spec Level:** LEVEL A/B (readiness conditional)
- **Owner:** Identity & Security Architect / Platform Engineering
- **Product Domain:** Administration & Platform Security (`ADM`)
- **Source Documents:** `SRC-007`, `SRC-012`, `SRC-025` (`COM-06`), `SRC-026` (`CFR-007`), `ADR-001`

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** Retain existing PBI-019; no account requirement for the concierge enquiry.
- **Required boundary:** Invite redemption, expiry/revocation and seat consumption must be atomic; a supplied invite code is not authority to rebind an existing tenant.
- **Acceptance / adverse case:** Two competing redemptions cannot exceed maxUses; revoked/expired codes fail; tenant-admin actions outside their tenant fail without exposing invite membership.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary & Customer Problem
Multi-seat real estate brokerages, conveyancing firms, town planning consultancies, and municipal valuation teams require self-service organization onboarding and seat management without risking cross-tenant account hijacking or race-condition quota bypasses.

Forensic code inspection revealed three critical gaps across the existing invitation implementation (`SEC-002`):
1. **Fallback Seed Escalation Vector (`server.ts:7418-7450`):** `POST /api/invite/validate` auto-seeds `COCT-MEM-998` (`standard_user`) and `PRO-CAPE-101` (`tenant_admin`) whenever `NODE_ENV !== 'production' || Boolean(process.env.FIRESTORE_EMULATOR_HOST)`.
2. **Non-Transactional Redemption Race (`server.ts:7457, 7509-7536`):** `usedCount >= maxUses` is checked outside a Firestore transaction prior to a non-transactional `db.batch()`, allowing concurrent requests to over-claim single-use or bounded invite codes.
3. **Express vs. Callable Schema Split (`server.ts:7396-7559` vs. `functions/src/invite.ts:106-191`):** Express uses `usedCount`/`maxUses` and enforces cross-tenant rebinding guards (`409 CROSS_TENANT_REBIND_FORBIDDEN`), whereas the Callable function uses `claimsCount`/`maxClaims`/`claimedBy`, omits the cross-tenant rebinding check, and only updates `user_profiles/{uid}` (leaving `users/{uid}` and `layer_preferences/{uid}` unsynchronized).
4. **Missing Admin Lifecycle Endpoints & `QDR-012` Role Drift:** `server.ts` lacks `POST /api/admin/invites`, `GET /api/admin/invites`, and `DELETE /api/admin/invites/:code`, while `POST /api/add-member` (`server.ts:7584`) still lists legacy `'owner'` and `'superadmin'` roles outside the canonical 3-role model (`QDR-012`).

---

## 2. Target Users & Commercial Packaging
- **Target Users:** Organization Tenant Administrators (`tenant_admin`), Team Members (`standard_user`), Platform Support Administrators (`super_admin`).
- **Commercial Packaging:** Enables multi-seat Team and Enterprise organization workspaces (`WAVE-4`). Pricing figures in commercial mirrors remain `HYPOTHESIS (unvalidated)` pending `RES-012`.

---

## 3. Canonical Data Model (`/tenant_invites/{code}`)

Both `server.ts` (`POST /api/invite/validate`, `/api/admin/invites`) and `functions/src/invite.ts` (`validateInviteCode`) MUST read and write a single canonical Firestore document schema in `/tenant_invites/{code}` (where `{code}` is normalized via `.trim().toUpperCase()`):

```typescript
export type CanonicalRole = 'standard_user' | 'tenant_admin' | 'super_admin';

export interface TenantInviteRecord {
  code: string;                  // Uppercase normalized document ID (e.g. "INV-8F3A9C2B")
  tenantId: string;              // Target organization ID (e.g. "tenant_acme")
  tenantName: string;            // Organization display name
  role: CanonicalRole;           // Role minted on redemption (tenant_admin may only mint standard_user or tenant_admin)
  email?: string | null;         // Optional target email lock; if present, caller email must match (case-insensitive)
  active: boolean;               // False when revoked or deactivated
  usedCount: number;             // Canonical redemption counter (replaces legacy claimsCount)
  maxUses: number;               // Maximum allowed redemptions (>= 1; replaces legacy maxClaims)
  claimedBy: string[];           // Array of UIDs that have redeemed this code
  createdByUid: string;          // UID of tenant_admin or super_admin who created the invite
  createdAt: string;             // ISO-8601 creation timestamp
  expiresAt: string;             // ISO-8601 expiration timestamp (default +72 hours)
  lastUsedAt?: string | null;    // ISO-8601 timestamp of most recent redemption
  revokedAt?: string | null;     // ISO-8601 timestamp if revoked via DELETE /api/admin/invites/:code
  revokedByUid?: string | null;  // UID of administrator who revoked the invite
}
```

### Backward-Compatibility Tolerance During Migration
When reading existing `/tenant_invites/{code}` documents during transaction evaluation:
- Resolve `effectiveUsedCount = typeof data.usedCount === 'number' ? data.usedCount : (data.claimsCount ?? 0)`.
- Resolve `effectiveMaxUses = typeof data.maxUses === 'number' ? data.maxUses : (data.maxClaims ?? 1)`.
- Always write back canonical `usedCount`, `maxUses`, and `claimedBy`.

---

## 4. Functional & Security Requirements

- **`FR-ADM-002-01` (Zero Hardcoded Fallback Seeds):** Remove the `COCT-MEM-998` and `PRO-CAPE-101` auto-seeding block from `server.ts:7418-7450`. Unregistered invite codes must unconditionally return `404 Not Found` across all environments (`SEC-002`). Test suites must seed test fixtures explicitly via injected mocks or emulator setup.
- **`FR-ADM-002-02` (Atomic Transactional Redemption):** Both `POST /api/invite/validate` (`server.ts`) and `validateInviteCode` (`functions/src/invite.ts`) must execute invite validation and state mutation inside `db.runTransaction(async (tx) => ...)`:
  1. Read `tenant_invites/{cleanCode}`, `users/{uid}`, and `user_profiles/{uid}` inside the transaction.
  2. Reject if `!inviteSnap.exists` (`404` / `not-found`).
  3. Reject if `!inviteData.active || inviteData.revokedAt` (`400` / `failed-precondition`).
  4. Reject if `inviteData.expiresAt && new Date(inviteData.expiresAt) <= new Date()` (`400` / `failed-precondition`).
  5. Reject if `inviteData.email && inviteData.email.toLowerCase() !== callerEmail.toLowerCase()` (`403` / `permission-denied`).
  6. Reject if `claimedBy.includes(uid)` (`409` / `already-exists`).
  7. Reject if `effectiveUsedCount >= effectiveMaxUses` (`400` / `resource-exhausted`).
  8. **Cross-Tenant Rebind Guard (`SEC-001` / `ADR-001`):** Reject with `409 CROSS_TENANT_REBIND_FORBIDDEN` (`failed-precondition` in Callable) if `users/{uid}.tenantId` or `user_profiles/{uid}.tenantId` is already bound to a different non-empty `tenantId`.
  9. Atomically update `tenant_invites/{cleanCode}` (`usedCount: effectiveUsedCount + 1`, `claimedBy: [...claimedBy, uid]`, `lastUsedAt`, and `active: effectiveUsedCount + 1 < effectiveMaxUses` when single-use), upsert `tenants/{tenantId}`, `users/{uid}`, `user_profiles/{uid}`, and `layer_preferences/{uid}`.
  10. Outside/after the Firestore transaction commit, call `adminApp.auth().setCustomUserClaims(uid, { ...existingClaims, role, tenantId })` and record an immutable audit event (`PBI-018`). If `setCustomUserClaims` fails, surface a recoverable error so the user can retry claim sync without losing tenant membership.
- **`FR-ADM-002-03` (Admin Invite Lifecycle Endpoints):**
  - `POST /api/admin/invites` (`requireAuth()`, `adminRequireRole(['tenant_admin', 'super_admin'])`):
    - `tenant_admin` callers are strictly confined to `req.auth.identity.tenantId` and may only mint `standard_user` or `tenant_admin` roles (never `super_admin`).
    - Generates a cryptographically random code (`INV-` + 8 uppercase hex chars from `crypto.randomBytes(6)`), persists `TenantInviteRecord` in `/tenant_invites/{code}`, records an audit event, and returns `{ code, inviteUrl, expiresAt, maxUses, role, tenantId }`.
  - `GET /api/admin/invites` (`requireAuth()`, `adminRequireRole(['tenant_admin', 'super_admin'])`):
    - Returns active and historical invites for the caller's `tenantId` (or filtered `tenantId` for `super_admin`).
  - `DELETE /api/admin/invites/:code` (`requireAuth()`, `adminRequireRole(['tenant_admin', 'super_admin'])`):
    - Verifies the invite belongs to the caller's `tenantId` (unless `super_admin`), sets `active: false`, `revokedAt: new Date().toISOString()`, `revokedByUid: uid`, and records an audit event.
- **`FR-ADM-002-04` (`QDR-012` Canonical Role Enforcement on `/api/add-member`):**
  - Restrict `ASSIGNABLE_ROLES` in `server.ts:7584` to `['standard_user', 'tenant_admin', 'super_admin']` and remove unused `inviteToken` generation at `server.ts:7599`.
- **`FR-ADM-002-05` (Firestore Security Rules Confinement):**
  - `/tenant_invites/{inviteCode}` in `firestore.rules` remains closed to client writes (`allow write: if false;`) and readable only by `isSuperAdmin() || isTenantAdmin(resource.data.tenantId)`.

---

## 5. UX & Admin Console Requirements (`src/pages/app/AdminPage.tsx`)
- Add a **Team Invitations** management panel in `src/pages/app/AdminPage.tsx` visible to `tenant_admin` and `super_admin`:
  - **Create Invite Form:** Role selector (`standard_user`, `tenant_admin`), Max Uses (`1` default, up to `50`), Expiry (`24h`, `72h`, `7d`), optional Email lock.
  - **Invites Table:** Displays `Code`, `Role`, `Uses (usedCount / maxUses)`, `Expires At`, `Status` badge (`Active`, `Exhausted`, `Expired`, `Revoked`), `Copy Code` action, and `Revoke` button.
  - Explicit loading, empty, and error states using canonical `surface-*` tokens.

---

## 6. Acceptance Criteria
1. `GIVEN` any environment (development, staging, or production) `WHEN` `POST /api/invite/validate` is called with `PRO-CAPE-101` or `COCT-MEM-998` and no such document was explicitly created `THEN` the server returns `404 Not Found` and never auto-seeds privileged invites (`SEC-002`).
2. `GIVEN` a single-use invite (`maxUses: 1`, `usedCount: 0`) `WHEN` two concurrent redemption requests execute `THEN` `db.runTransaction` ensures exactly one succeeds (`200 OK`) and the second fails (`400 Bad Request` / `resource-exhausted`).
3. `GIVEN` a user already bound to `tenant_a` `WHEN` they attempt to redeem an invite for `tenant_b` via either Express `POST /api/invite/validate` or Callable `validateInviteCode` `THEN` both entry points reject the request with `CROSS_TENANT_REBIND_FORBIDDEN` (`409` / `failed-precondition`).
4. `GIVEN` a `tenant_admin` of `tenant_a` `WHEN` they call `POST /api/admin/invites`, `GET /api/admin/invites`, or `DELETE /api/admin/invites/:code` `THEN` all operations are strictly confined to `tenant_a`, and any attempt to mint `super_admin` or revoke `tenant_b`'s invite returns `403 Forbidden`.

---

## 7. Traceability Matrix
- **PRD:** `PRD-FR-004`
- **TRD:** `TRD-SEC-003`
- **FLOW:** `FLOW-002`, `FLOW-012`
- **ADR / QDR:** `docs/decisions/ADR-001-identity-and-tenancy.md`, `QDR-012`
- **CAP:** `CAP-016`, `CAP-017`
- **BACKLOG:** `PBI-019`, `SEC-002`, `ENAB-001`, `ENAB-002`, `ENAB-003`

---
*End of Feature Specification FEAT-ADM-002*
