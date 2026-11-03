<!--
FILE: docs/qa/AUTH_RBAC_AUDIT.md
PURPOSE: Read-only authentication, RBAC, tenant isolation, and privilege escalation audit findings for CapeWise. Covers AuthContext, RequireAuth, RequireRole, TenantAuthGuard, super-admin/tenant workspace pages, impersonation logs, and server-side authorization parity.
LAST-VERIFIED: 2026-11-02 (source inspection only; read-only; no credentials used; no live API/Firestore calls)
CHANGE NOTES:
  - 2026-11-02: Initial write of read-only audit findings derived from source inspection of all target files plus supporting server/auth/tenancy/rules files. Does NOT assert deployed enforcement without reproducing tests.
-->
# CapeWise Auth / RBAC / Tenancy Audit

**Date:** 2026-11-02  
**Mode:** Read-only source audit. No credentials used, no live API/Firestore/Storage calls, no modifications.  
**Scope:** `src/contexts/AuthContext.tsx`, `src/components/RequireAuth.tsx`, `src/components/RequireRole.tsx`, `src/components/TenantAuthGuard.tsx`, `src/pages/app/*` super-admin and tenant pages, `src/pages/admin/WorkspacesPage.tsx`, plus supporting `server.ts`, `src/server/authGuard.ts`, `src/lib/tenancy.ts`, `src/lib/safeFirestore.ts`, `firestore.rules`, `storage.rules`.

---

## 1. Identity & Role Boundary Matrix

| Role | Seed Account | Tenant scope | Claimed boundary | Source-backed status |
|------|-------------|--------------|------------------|----------------------|
| **super_admin** | `fdavids0214@gmail.com` / UID `o2U7PpFq2ofuPvVXNtxF9foxZdw1` | Global (tenantId null) | All tenants, users, roles, diagnostics, impersonation logs | Client: `RequireRole(["super_admin"])` on all `/app/admin-*` routes; Firestore `isSuperAdmin()` from verified token claims only (role==`super_admin` or `superadmin===true`); email NOT authority in rules. **Not verified live.** |
| **tenant_admin** | `admin@companya.com` / UID `eKcr8xABVOR2STqPaptsMP3nAUZ2` | `tenant_companya` | Own tenant: users, roles, settings, invites | Client: `RequireRole(["tenant_admin","super_admin"])` on `/app/team`, `/app/roles`, `/app/settings`, `/app/workspaces`, invite/role-edit. Server: `isTenantAdmin` includes `tenant_admin` and `owner`. **Not verified live.** |
| **standard_user / viewer** | `user@companya.com` / UID `JknQAR4KwQat2hHELdVoMrUs6rk2` | `tenant_companya` | Map, planning, deals, bookmarks, profile only | Client: no role gate on guest-capable app pages; blocked from `RequireRole` gated pages via denial UI. **Not verified live.** |
| **guest / unauthenticated** | None | None | Landing, sign-in, seal verify, sources | Client: `RequireAuth` redirects to `/sign-in`; `/app/map` is outside `TenantAuthGuard` and guest-capable per Decision D-01. **Not verified live.** |

## 2. Route Access Matrix by Role

| Route | super_admin | tenant_admin | standard_user | guest | Guard mechanism |
|-------|-------------|--------------|---------------|-------|-----------------|
| `/app/map` | ✓ | ✓ | ✓ | ✓ (guest-capable) | No RequireAuth; outside TenantAuthGuard |
| `/app/dashboard`, `/app/planning` | ✓ | ✓ | ✓ | ✗ | TenantAuthGuard + RequireAuth |
| `/app/team`, `/app/team/invite`, `/app/team/:uid/edit` | ✓ | ✓ | ✗ | ✗ | TenantAuthGuard + RequireAuth + RequireRole(["tenant_admin","super_admin"]) for invite/edit |
| `/app/roles`, `/app/roles/new`, `/app/roles/:roleId/edit` | ✓ | ✓ | ✗ | ✗ | TenantAuthGuard + RequireAuth + RequireRole(["tenant_admin","super_admin"]) |
| `/app/settings` | ✓ | ✓ | ✗ | ✗ | TenantAuthGuard + RequireAuth + RequireRole(["tenant_admin","super_admin"]) |
| `/app/workspaces`, `/app/admin-workspaces` | ✓ | ✓ | ✗ (page renders "Restricted") | ✗ | RequireAuth + RequireRole(["tenant_admin","super_admin"]); **page-level `canAdminister` also gates** |
| `/app/admin-dashboard`, `/app/admin-tenants`, `/app/admin-users`, `/app/admin-roles`, `/app/admin-impersonation-logs` | ✓ | ✗ | ✗ | ✗ | RequireAuth + RequireRole(["super_admin"]) |
| `/app/permissions` | ✓ | ✓ | ✓ | ✗ | RequireAuth only (static reference page) |
| Root aliases `/admin-dashboard` etc. | redirect to `/app/admin-*` | ✗ via downstream guard | ✗ | ✗ via `/sign-in` | Navigate redirect |

**Key observation:** `RequireRole` `hasAllowedRouteRole` (RequireRole.tsx:28-33) returns true for `super_admin` only if `allowedRoles.includes('super_admin')`, and for `tenant_admin` only if `claims.role === 'tenant_admin' && allowedRoles.includes('tenant_admin')`. A `super_admin` CANNOT access a route gated `["tenant_admin"]` alone unless `super_admin` is also in the list — all tenant-admin routes in App.tsx include both, so this is consistent here.

## 3. Detailed Findings

### F1 — AuthContext custom-claim validation is defensive but has a stale-cache hazard (P1)

**Evidence:** `AuthContext.tsx:225-242` polls `getIdTokenResult(forceRefresh)` up to 30×200ms (6s) waiting for `role` or `tenantId`; falls back to Firestore `user_profiles/{uid}`; then a final non-refreshed `getIdTokenResult(false)` if still empty (`:291-302`). Claims are cached to `localStorage` (`capewise_cached_claims`, `capewise_last_token_refresh`) at `:239-240`.

**Gap:** `isSuperAdmin()` (`:412-426`) and `hasPermission()` (`:444-459`) read `claims` / `(user as any).role` — both populated from the token poll OR localStorage cache. On sign-out, `logout()` (`:385-404`) removes `capewise_cached_claims` and `capewise_last_token_refresh` (S2-005), which mitigates cross-identity cache poisoning. However, if claims fail to resolve within 6s and the Firestore profile read is permission-denied, the final fallback at `:291-302` uses an unrefreshed token that may carry stale/absent claims, and the component proceeds with `role` defaulting to `'viewer'` (`:409`). A user whose role was just elevated to `tenant_admin` could briefly read as viewer until the 30s periodic re-poll (`:333-355`) or next sign-in.

**Remediation:** Treat the 6s poll + Firestore fallback as best-effort client UX, never as authorization. Server-side `resolveRequesterIdentity` (server.ts:499-582) already re-derives identity from verified claims + Admin SDK per request — that is the enforcement boundary.

### F2 — RequireRole is fail-closed but client-only (P0 — by design, not a bug)

**Evidence:** `RequireRole.tsx:35-48` renders an access-denied UI when `!hasAllowedRouteRole(claims, allowedRoles)`. It never mounts children for unauthorized roles. All `/app/admin-*` and tenant-admin routes in `App.tsx:241-298` compose `RequireAuth` + `RequireRole`.

**Consistency with server:** `server.ts` registers `/api/admin/*` routes with `adminRequireRole(['super_admin'])` (`:9043`, `:9361`) and impersonation routes with `requireAuth()` + inline role checks (`:9536-9539`). The server mirror is present. **Not verified live** that client route gates and server endpoint gates agree for every path (e.g., `/api/commercial/admin/fulfill-concierge` at `:7888` checks `userRole !== 'super_admin'` inline; client has no equivalent route).

### F3 — standard_user cannot reach /app/admin-* via URL navigation (client-verified logic, not live-tested)

**Evidence:** Every `/app/admin-*` route is wrapped `RequireAuth` + `RequireRole(["super_admin"])`. A standard_user (`claims.role === 'viewer'`) fails `hasAllowedRouteRole` and receives the access-denied section (`RequireRole.tsx:41-46`). Direct URL navigation mounts the same guarded element tree, so no bypass via URL alone.

**Limit:** This is client navigation policy. A determined attacker with a valid token could still call the underlying API endpoints directly if server authorization has a gap; server-side `adminRequireRole` exists for admin endpoints but must be confirmed per endpoint.

### F4 — tenant_admin cannot reach /app/admin-* routes (client-verified logic, not live-tested)

**Evidence:** `hasAllowedRouteRole` returns true for `tenant_admin` only when `allowedRoles.includes('tenant_admin')`. All `/app/admin-*` routes specify `["super_admin"]` only, so tenant_admin is denied. **Not verified live.**

### F5 — tenantId enforcement on Firestore queries is mixed (P1)

**Evidence of enforcement:**
- `TenantDashboard.tsx:82-84`: `query(collection(db,'user_profiles'), where('tenantId','==',profile.tenantId))` — scoped.
- `TenantUsersPage.tsx:137-148`: `getTenantUsers(profile.tenantId)` → `where('tenantId','==',tenantId)` (tenancy.ts:191-193) — scoped; super_admin passes `null` for global view (`:137-138`).
- `TenantSettingsPage.tsx:141`: `getTenant(profile.tenantId)` — scoped read of own tenant doc.
- Firestore rules `firestore.rules:266-271`: tenant create/update/read require `isTenantMember`/`isSuperAdmin`; `/tenants/{tenantId}/roles` and `/config` require `isTenantAdmin`/`isSuperAdmin` (`:273-281`).
- `searchApi.ts:82,151`: `searchIdentity.tenantId !== String(tenantId)` → 403 unless super_admin.

**Gap / leakage surface:**
- `SuperAdminUsersPage.tsx:90`: `getDocs(collection(db,'user_profiles'))` — **no tenantId filter**. A super_admin reads ALL profiles globally (intended for super_admin). Fine for super_admin, but confirms tenant_admin cannot reach this page anyway.
- `SuperAdminDashboard.tsx:81`: `collection(db,'diagnostics')` — global, super_admin only.
- `TenantsPage.tsx:94`: `getDocs(collection(db,'tenants'))` — global tenant list, super_admin only (intended).
- `useSavedMaps.ts:87`, `useAnnotations.ts:92`, `useBookmarks.ts:82`, `useDrawings.ts:91`, `useProjects.ts:88`: `where('tenantId','==', user.tenantId || user.uid)` — the `|| user.uid` fallback means if `tenantId` is null/undefined, queries fall back to scoping by `user.uid`, which is NOT a tenant boundary and could return cross-tenant-or-no-tenant data. This is a **confusing fallback**, not a clean cross-tenant leak, but it weakens the tenant-boundary guarantee for users without a resolved tenantId.
- `firestore.rules:109-114` `hasTenant()` treats `tenantId == ''` as not-a-tenant; rules for deals/drawings/annotations require `isDocTenantMember()` or super_admin.

### F6 — Privilege escalation through client-side role manipulation is mitigated at the rules layer, but client caches are readable (P1)

**Mitigations (source-backed):**
- `firestore.rules:185-193` `isSelfEscalatingCreate()` blocks self-create with privileged role/tenant; update rules (`:232-238`, `:246-251`) pin `role`, `isSuperAdmin`, `tenantId` to stored values unless super_admin.
- `resolveRequesterIdentity` (server.ts:499-582) is claims-first, profile-fallback-only, explicitly excludes email as authority (`:488-497`), deny-by-default.
- `firestore.rules:91-100` `isSuperAdmin()` derives only from verified token claims; the email-based grant was removed (`:70-75` note).
- `AuthContext.logout()` (`:385-404`) drops `capewise_cached_claims` (S2-005) — prevents a later identity reading a predecessor's claims.

**Residual risk:** `localStorage` items `capewise_cached_claims`, `capewise_last_token_refresh`, and `capewise_browse_mode` are readable/writable by any client-side script or console. `hasPermission`/`isSuperAdmin` read `claims` state that was seeded from these caches. An XSS or console compromise could read cached claims (read-only exposure) but cannot forge a Firebase ID token. The `capewise_force_bypass_errors` localStorage flag (`TenantAuthGuard.tsx:106-112`) only operates in `import.meta.env.DEV` / non-production (`:101-104`) and is gated by test `TenantAuthGuard.security.test.ts` — **not verified in production build**.

### F7 — Impersonation logs are server-written and immutable; client page is read-only (P0 — by design)

**Evidence:** `firestore.rules:214-218` — `impersonation_logs` get/list only for `isSuperAdmin()`, create/update/delete `if false` (server Admin SDK writes only). `server.ts:9569-9573` writes `impersonation_logs` via Admin SDK (bypasses rules). `ImpersonationLogsPage.tsx:55-58` gates reads on `isSuperAdmin()`; fallback sample logs are hardcoded (`:70-73`).

**Gap:** The page displays `extra.adminEmail`/`extra.targetEmail` from log documents, but the server write (`:9569-9573`) only stores `adminUid` and `targetUid` — the `extra` emails come from whatever was seeded/written elsewhere. Inconsistency between expected schema and actual stored fields; **not verified live**. Impersonation itself: server checks `isSuper` or `isTenantAdmin` + same-tenant (`:9536-9567`), mints custom token with `impersonatedBy`/`impersonatorRole`/`tenantId` claims (`:9576-9583`). Read-only mode applied when impersonator is super_admin (`ImpersonationContext.tsx:88`).

### F8 — API authorization is broadly consistent with UI route guards, but not exhaustively proven (P1)

**Consistent pairs (source-backed):**
- UI `/app/admin-dashboard` ←→ server routes guarded by `adminRequireRole(['super_admin'])` (`/api/admin/user-mismatch-report :9043`, `/api/admin/sync-user-roles :9361`, `/api/admin/firebase-auth-users :9021`).
- UI impersonation (`/app/admin-impersonation-logs`, TenantDashboard impersonate) ←→ server `/api/auth/impersonate :9592`, `/api/auth/stop-impersonation :9018`, `/api/auth/check-user-exists :9461`, all `requireAuth()` + inline super_admin/tenant_admin + same-tenant check.
- UI `/app/commercial/*` ←→ `/api/commercial/admin/fulfill-concierge :7888` checks `userRole !== 'super_admin'` → 403.

**Inconsistency / gap:** `/api/commercial/admin/fulfill-concierge` (`:7888`) is `super_admin`-only server-side but there is no client route/UI surface for it in the audited scope — an orphaned privileged endpoint with no corresponding UI guard to review. Also `/api/keys` POST (`TenantSettingsPage.tsx:205-229`) has no visible server route registration in the grepped surface; authorization of API-key creation is unconfirmed.

### F9 — Sensitive data in browser storage / console logs (P1)

**Evidence:**
- `AuthContext.tsx:239-240`, `:345-346` writes `capewise_cached_claims` (full ID-token claims incl. role/tenantId/superadmin) and `capewise_last_token_refresh` to localStorage.
- `AuthContext.tsx:428-442` `logPermissionDeniedError` logs `claims`, `user?.uid`, error code/message/context to console in non-production or localhost — includes user claims and UID. Gated to non-production/localhost but still present.
- `safeFirestore.ts:136-162` `FirestoreErrorInfo` captures `claims`, `email`, `tenantId`, `tokenAgeMs`, providerInfo on errors and attaches to `window.lastFirestoreOp` (`:168-176`).
- `TenantSettingsPage.tsx:840-848` renders API token value in a read-only input (masked by default, revealable via eye button); API keys stored in local component state only (not persisted, per header `:39`).

**Risk:** Cached claims and diagnostic logs expose role/tenantId/UID to anyone with local browser access or console. Not a remote exploit, but a local information-disclosure surface.

### F10 — Session invalidation on role/tenant changes is partial (P1)

**Evidence:** `AuthContext.tsx:333-355` polls claims every 30s during an active session (QA-004), refreshing `setClaims`, `(user as any).role/tenantId/superadmin`, and localStorage cache. `useProfile` (`useProfile.ts:140-158`) re-subscribes to `user_profiles/{uid}` on every `user?.uid` change with a 2.5s fallback.

**Gap:** On a server-side role/tenant change (e.g., super_admin revokes a tenant_admin via `/api/admin/sync-user-roles`), the client's ID token is NOT force-refreshed immediately; the stale token persists until the 30s poll or token expiry (1h default Firebase). The client-side `hasPermission`/`isSuperAdmin` could reflect old privileges for up to ~30s. `logout()` clears caches but there is no server-initiated client revocation signal.

## 4. Authorization vs Navigation Consistency Gaps

| Gap | Location | Severity | Notes |
|-----|----------|----------|-------|
| Role-editor route admits `tenant_admin` but page blocks save unless `profile.role === 'owner'` | `App.tsx:267-269` vs `TenantRoleEditPage.tsx:143-146` | P1 | `owner` is not in the canonical three-role model (`tenancy-and-authorization.md:15-24`). Route lets tenant_admin reach the page; page refuses save. Unclear intended policy. |
| `TenantRoleEditPage` save gate checks `profile.role === 'owner'` but `RBACGuard`/`RequireRole` use `claims.role` | `TenantRoleEditPage.tsx:143` vs `RequireRole.tsx:30` | P1 | `useProfile().profile.role` comes from Firestore profile; `RequireRole` uses claims. Two potentially-divergent role sources for the same decision. |
| `useProfile.isSuperAdmin` email-allowlist in emulator (`useProfile.ts:117`, `:186-189`) vs claims-only in production | `useProfile.ts` vs `firestore.rules:91-100` | P1 | Emulator-only convenience (S2-001). Confirmed gated by `VITE_USE_FIREBASE_EMULATOR === 'true'`; not a live-production path. |
| `owner` role used in tenancy helpers (`tenancy.ts:176`, `TenantRoleEditPage.tsx:143`, `TenantUsersPage.tsx:89`) but absent from `AuthContext.ROLE_PERMISSIONS` (`:90-95`) and canonical model | Multiple | P1 | `owner` is treated as an admin-equivalent in some UI paths (`isAdmin = isSuperAdmin || isTenantAdmin`, `useProfile.ts:189`) but not in `ROLE_PERMISSIONS` or `hasPermission`. Permission checks via `hasPermission` would treat `owner` as having only `viewer`-derived perms unless `superadmin`. |
| `TenantUsersPage.handleRemoveUserConfirm` allows `owner`/`admin` (`:113`) while `RBACGuard` wrapper requires `super_admin`/`tenant_admin` (`:361`) | `TenantUsersPage.tsx:113` vs `:361` | P2 | Two different role sets for the same destructive action; `owner`/`admin` not in canonical model. |
| `WorkspacesPage` renders "Restricted" UI instead of route-denying standard users | `WorkspacesPage.tsx:180-195` | P2 | Route is `RequireRole(["tenant_admin","super_admin"])` so standard_user can't reach it; the in-page `canAdminister` check is redundant but harmless. |

## 5. Prioritized Remediation Plan

**P0 (block enforcement gaps, no code change authorized in this read-only task — propose only):**
1. Confirm live-server enforcement: run Firebase Rules emulator + deployed-API negative probes (cross-tenant read, standard_user hitting `/app/admin-*`, tenant_admin hitting `/api/admin/*`, impersonation cross-tenant) against the actual deployment.
2. Resolve the `owner` role ambiguity: decide whether `owner` is a real claim or a legacy tenancy-helper artifact; align `AuthContext.ROLE_PERMISSIONS`, `RequireRole`, `TenantRoleEditPage`, `TenantUsersPage`, `WorkspacesPage`, and `firestore.rules` `isPrivilegedRoleValue` to one model.

**P1:**
3. Client-side: make AuthContext fail-closed on unresolved claims — do not default `role` to `'viewer'` when claims are absent after poll+fallback; treat null claims as unauthenticated for UI gating until re-auth (server already enforces).
4. Remove or document the `|| user.uid` tenantId fallback in `useSavedMaps`, `useAnnotations`, `useBookmarks`, `useDrawings`, `useProjects` so tenant-scoped queries never degrade to user-scoped.
5. Align impersonation log schema: server writes only `adminUid`/`targetUid` (`:9569-9573`) but page renders `extra.adminEmail`/`extra.targetEmail` — either persist emails server-side or stop rendering them client-side.
6. Reduce the 30s claims re-poll latency for session invalidation on server-side role/tenant change, or add a server-initiated revocation/refresh signal.
7. Audit `/api/commercial/admin/fulfill-concierge` (orphaned super_admin endpoint with no UI) and `/api/keys` (no visible server registration) for authorization coverage.

**P2:**
8. Sanitize diagnostic console output (`logPermissionDeniedError`) to avoid logging full claims/UID even in localhost non-production; review `window.lastFirestoreOp` exposure.
9. Review `localStorage`-cached claims (`capewise_cached_claims`) as a local information-disclosure surface; consider shorter TTL or not caching full claims.
10. Consolidate duplicate role sets in `TenantUsersPage` (removal `owner`/`admin` vs RBACGuard `super_admin`/`tenant_admin`) and `TenantRoleEditPage` save gate (`owner` vs route `tenant_admin`/`super_admin`).

**P3:**
11. Add explicit test coverage for negative cross-tenant and role-escalation cases (currently NOT RUN per this audit's constraints).
12. Document the `guest`-capable `/app/map` exception (Decision D-01) in the security model so it isn't accidentally widened.

---

## Appendix: Source evidence index

- `AuthContext.tsx:90-95` `ROLE_PERMISSIONS`; `:212-329` auth listener + claims poll; `:333-355` 30s re-poll; `:385-404` logout cache clearing; `:406-410` role resolver; `:412-426` `isSuperAdmin()`; `:428-442` diagnostic logging; `:444-459` `hasPermission()`.
- `RequireAuth.tsx:63-93` authentication gate.
- `RequireRole.tsx:28-33` `hasAllowedRouteRole`; `:35-48` render/deny.
- `TenantAuthGuard.tsx:65-127` tenancy interceptor; `:100-112` dev bypass gated to non-production.
- `App.tsx:231-299` route composition; `:162-171` IndexRedirect role routing.
- `useProfile.ts:107-164` profile listener + emulator email admin; `:186-189` role flags; `:209-222` browseMode localStorage.
- `server.ts:499-582` `resolveRequesterIdentity` (claims-first, email excluded, deny-by-default); `:589-627` `adminRequireRole`/`requireAuth`; `:7888` concierge super_admin check; `:9021-9041` admin routes; `:9043-9119` mismatch report; `:9361` sync-user-roles; `:9461-9593` impersonation handlers + same-tenant check + log write.
- `src/server/authGuard.ts:84-147` `createRequireAuth`/`createRequireRole`; `:162-185` `enforceSearchAccess` tenant mismatch → 403.
- `src/lib/tenancy.ts:100-114` default tenant roles (owner/analyst/viewer); `:189-196` `getTenantUsers` tenant-scoped or global; `:203-254` `addMemberToTenant`; `:256-266` `updateMemberRole`; `:268-280` `removeMemberFromTenant`.
- `firestore.rules:91-100` claims-only super_admin; `:185-193` `isSelfEscalatingCreate`; `:229-253` users/user_profiles anti-escalation; `:266-271` tenants super_admin-only create; `:273-281` roles/config tenant_admin; `:214-218` impersonation_logs immutable/server-only.
- `storage.rules:5-23` UID-confined avatar writes; default-deny other paths.
- `src/backend/searchApi.ts:78-84`, `:147-153` search tenant mismatch → 401/403.
- `src/components/auth/RBACGuard.tsx:51-96` UI inline guard.
- `src/components/__tests__/TenantAuthGuard.security.test.ts` production-mode bypass test.
