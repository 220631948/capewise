<!--
FILE: docs/specifications/evidence/01-auth-roles.md
PURPOSE: Forensic evidence pack from the 2026-10-07 repository audit that underpins the docs/specifications/ suite.
LAST-VERIFIED: 2026-11-29 (I-2 non-role citation list re-verified against the working tree; all other findings retain their 2026-10-07/2026-11-28 evidence and were not re-run.)
CHANGE NOTES: Redacted at import: codes=4, emails=1
  - 2026-11-14: corrected the impersonation audit-write entry — no direct client Firestore write; `logAction` POSTs to `/api/admin/audit-log`, failures throw client-side and return HTTP 500 server-side, and the legacy platform collection is read-only historical. Also corrected the `firestore.rules` match-block rows for the audit collections (client writes are denied on the legacy platform and `/audit_logs` paths; platform writes target `/platform/auditLogs/entries`).
  - 2026-11-28: corrected the claims-loop bullets below — the "doc does not exist" early exit is no longer the new-user path; `signUpWithEmail` records the signup uid in `justSignedUpUidRef` and the Firestore fallback short-circuits on it (`AuthContext.tsx:236,296-306,433`). The flag is cleared after consumption so later token changes still run the full 30x200ms poll. No authorization or polling-budget change.
  - 2026-11-29: dropped `src/hooks/usePropertyWatchlist.ts:41` from the I-2 non-role literal-match citation list — that zero-consumer hook was deleted; the remaining two citations still support the same claim, and the `TenantRolesPage.tsx` site has drifted to line 110. The I-2 literal counts were **not** re-run, but they are unaffected by this deletion: the hook's only match under the documented grep pattern was its `'guest'` literal, and `guest` is not one of the counted role strings.
  - 2026-11-30: FORENSIC NOTE rewritten to state that citations are repository-relative. It previously declared them relative to `/home/mr/Desktop/firebase-project` — an unrelated checkout that is not present on this machine — so the note was false for any reader of this repository even though the `src/...` citations it governs resolve correctly here. Wording only: no citation, line number, count or verdict was re-run or changed.
-->

# Evidence Pack 01 — Authentication, Authorization, Tenancy, Roles

FORENSIC NOTE: every citation below is **repository-relative** (`src/...`), so it resolves against this
repository's working tree from any checkout location. All line numbers were observed by
direct read/grep in the 2026-10-07 session. Tags: FACT = cited file:line or command run; INFERRED = chain
stated; TBD = unresolved from repo alone.

---

## Scope

Covered: `src/contexts/AuthContext.tsx`, `src/contexts/useProfile.ts`, `src/components/RequireAuth.tsx`,
`src/components/TenantAuthGuard.tsx`, `src/components/auth/RBACGuard.tsx`,
`src/contexts/ImpersonationContext.tsx`, `src/server/authGuard.ts`, `firestore.rules`, `storage.rules`,
`src/pages/auth/OnboardPage.tsx`, `src/pages/SignInPage.tsx`, `src/pages/SignUpPage.tsx`,
`src/pages/RegisterTenantPage.tsx`, `src/lib/{firebase,adminEmails,safeFirestore,tenancy,onboarding}.ts`,
`src/services/AuditService.ts`, `src/components/{TenantSwitcher,admin/CreateUserModal,ui/PermissionToggle,auth/InviteTokenField}.tsx`,
`src/App.tsx` route tree, all auth/role surfaces in `server.ts` (8060 lines), `functions/src/invite.ts`,
`firebase.json`, `.env.example` (names only), `scripts/{security-guardrails,auth-guard}.test.ts`,
`scripts/test_security_tenant_isolation.ts`, `src/services/planning/capewise-quality.regression.test.ts`.
Out of scope: Gemini/agent-core internals, tile/proxy routes, analytics consent, DB migration mechanics.

Evidence order used when sources disagreed: executable code > rules files > tests > config > types > UI > docs/headers.

---

## Inventories

### I-1. Firebase Auth methods actually used by code (FACT)

| Method | Call site | Purpose |
|---|---|---|
| `createUserWithEmailAndPassword` | `src/contexts/AuthContext.tsx:65,337` | email/password sign-up |
| `signInWithEmailAndPassword` | `src/contexts/AuthContext.tsx:65,348`; `src/utils/authRetry.ts` (retry wrapper, used by `src/pages/SignInPage.tsx:158`) | email/password sign-in |
| `signInWithPopup(GoogleAuthProvider)` | `src/lib/firebase.ts:281` (`signInWithGoogle`) | Google SSO |
| `signInWithCustomToken` | `src/pages/auth/OnboardPage.tsx:442,534`; `src/pages/RegisterTenantPage.tsx:97`; `src/components/TenantSwitcher.tsx:193`; `src/contexts/ImpersonationContext.tsx:177,222` | adopt server-minted claims |
| `sendPasswordResetEmail` | `src/pages/SignInPage.tsx:169` | client-initiated recovery |
| `signOut` | `src/lib/firebase.ts:290` | logout |
| `onIdTokenChanged` | `src/contexts/AuthContext.tsx:213`; `src/contexts/ImpersonationContext.tsx:79` | session/claims hydration |
| `getIdToken` / `getIdTokenResult(true)` | `AuthContext.tsx:228,293`; `OnboardPage.tsx:274,359,417,504`; `RegisterTenantPage.tsx:77`; `ImpersonationContext.tsx:146,208`; `TenantSwitcher.tsx:161` | bearer token for `/api/*` |
| Server-side verification | `adminApp.auth().verifyIdToken` (`server.ts:492,510,1140,1398,1502,1903,2184,2497,5710`), `createRequireAuth`/`createRequireRole` (`src/server/authGuard.ts:89,113`) | API auth |
| Claims minting | `setCustomUserClaims` at `server.ts:2894,3265,3334,3394,7074,7215,7282,7812`; `functions/src/invite.ts:168` | authorization |
| Token issuance | `createCustomToken` at `server.ts:1009,5866,7077,7218,7409,7983` | session swap |

NOT present anywhere in `src/`, `server.ts`, `functions/src`, `scripts` (FACT — grep for
`signInAnonymously|signInWithEmailLink|signInWithCredential|MultiFactor|SAML|OAuthProvider|GitHubAuthProvider|
MicrosoftAuthProvider|RecaptchaVerifier` returned only the marketing copy at
`src/components/landing/PricingSection.tsx:123` and `src/components/landing/PricingSection.tsx:123`'s
"Custom SSO (SAML / Okta)" text): **no anonymous auth, no email-link, no phone, no generic OAuth/SAML
provider code, no MFA, no CAPTCHA/RecaptchaVerifier.**

Which Firebase Auth *providers are enabled in the console* is **TBD** — not derivable from the repo. The
Google client ID/`GoogleAuthProvider` flow requires the Google provider enabled; email/password requires the
Password provider enabled. Console state is not in the repo.

Emulator auth is provisioned: `firebase.json` → `emulators.auth.port = 9099`; client connects only when
`VITE_USE_FIREBASE_EMULATOR=true` **and** hostname is localhost (`src/lib/firebase.ts:160-165`).

Google OAuth scopes requested (`src/lib/firebase.ts:174-190`) — 15 scopes, far beyond identity:
`profile`, `email`, `spreadsheets`, `documents`, `presentations`, `drive.file`, `calendar.events`, `tasks`,
`gmail.send`, `contacts.readonly`, `forms.body`, `forms.responses.readonly`, `chat.spaces.readonly`,
`chat.messages`, `meetings.space.created`, `meetings.space.readonly`, `meetings.space.settings`;
`setCustomParameters({prompt:'select_account'})`.

### I-2. Role strings present in executable code (FACT, not docs)

| Role string | Where it is authoritative | Representative sites |
|---|---|---|
| `super_admin` | canonical; server + rules + claims | `firestore.rules:89,113`; `storage.rules:12`; `server.ts:372,470,7007`; `AuthContext.tsx:383` |
| `superadmin` | legacy alias, normalized server-side; also the *only* spelling `firestore.rules` reads as a boolean claim | `server.ts:372,470,7258,7262,7289,7325,7769`; `AuthContext.tsx:93,383,387,410`; `firestore.rules:88,163,181` |
| `tenant_admin` | canonical tier 2 | `firestore.rules:113,355,362,405`; `storage.rules:13`; `server.ts:476,7248,7356`; `useProfile.ts:112,183` |
| `standard_user` | canonical tier 3 / default | `server.ts:3317,3378,7258,7769`; `firestore.rules:180,207,220`; `useProfile.ts:112` |
| `owner` | privileged alias, assignable in 2 of 4 endpoints | `server.ts:476,3299,3361,3424,7248,7258,7769`; `firestore.rules:163,181` |
| `admin` | UI-only vocabulary | `TenantUsersPage.tsx:88,224`; `TenantRolesPage.tsx:54`; `TenantUserRolePage.tsx:97`; `UserProfile` union `useProfile.ts:61` |
| `analyst` | UI + type union only, never minted as a claim by any endpoint | `SuperAdminRolesPage.tsx:57`; `useProfile.ts:61`; `onboarding.ts:56`; `TenantUsersPage.tsx:225` |
| `viewer` | AuthContext permission matrix key + UI role | `AuthContext.tsx:90,378,409`; `tenancy.ts:107-111`; `TenantUserRolePage.tsx:78` |
| `editor` | AuthContext permission matrix key only — no mint path | `AuthContext.tsx:91` |
| `user` | default in impersonation + UI fallbacks | `server.ts:7980`; `TenantSwitcher.tsx:171`; `AuditService.ts:80` |
| `tenantadmin`, `superadmin` (matrix keys) | AuthContext `ROLE_PERMISSIONS` keys — note they only match because `hasPermission` strips `_` and lowercases | `AuthContext.tsx:92-93,409` |
| `['user','analyst','admin','owner','viewer']` | `UserProfile.role` TS union (does not include the three canonical claim roles except via `string`) | `useProfile.ts:61` |
| `AppUserProfile.role` union adds `super_admin`,`tenant_admin`,`standard_user`,`editor` | second, different union for the same field | `src/lib/firebase.ts:210` |

Literal counts across `src/`, `server.ts`, `functions/src`, `scripts` (command run:
`grep -rhoE "'(super_admin|superadmin|tenant_admin|tenantadmin|standard_user|owner|admin|analyst|user|viewer|editor|member|billing|guest)'" … | sort | uniq -c`):
`tenant_admin` 123, `super_admin` 113, `standard_user` 84, `admin` 46, `owner` 31, `user` 23, `superadmin` 20,
`viewer` 16, `analyst` 11, `tenantadmin` 1, `editor` 1. `'billing'`/`'guest'` matches are not roles
(`src/pages/app/TenantRolesPage.tsx:110`,
`src/services/openDataCatalogService.ts:192`).

### I-3. Auth-related HTTP surface in `server.ts` (FACT, complete list of auth/tenancy routes)

| Route | Line | Gate | Notes |
|---|---|---|---|
| `POST /api/auth/dev-login` | 1032 | `devLoginLimiter` + registered only if `ALLOW_DEV_LOGIN==='true'` AND valid `DEV_AUTH_USERS` (`server.ts:901,949,961`) | mints privileged custom tokens from an env-supplied email/password list |
| `POST /api/admin/bootstrap` | 2791 | `adminBootstrapLimiter` + `requireAuth()` + `adminRequireRole(['super_admin','tenant_admin'])` + 3-role allowlist; `ADMIN_BOOTSTRAP_SECRET` match still required (2796-2811); only a `super_admin` actor may assign `super_admin` (2827) | creates/looks up Auth user, `setCustomUserClaims({role,tenantId})` (2847), returns `generatePasswordResetLink` (VQ-002) |
| `GET /api/admin/auth-diagnostics` | 2914 | `adminRequireRole(['super_admin'])` | body is a hardcoded 3-email/3-uid fixture list (2921-2925) |
| `GET /api/auth/status` | 3139 | none (public by contract) | returns generic `{status: 'ok'}` from a bounded `users` read — no existence oracle (VQ-004) |
| `POST /api/auth/seed-if-empty` | 3234 | `devSeedLimiter`, registered only if `ALLOW_DEV_SEED==='true'` + valid `BOOTSTRAP_SEED_USERS` (3178,3213,3225) | creates accounts + super_admin claims |
| `POST /api/admin/create-user` | 3299 | `adminRequireRole(['tenant_admin','owner'])` | role allowlist 3317; no-super-cannot-mint-super 3321; tenant match 3311 |
| `POST /api/admin/invite` | 3361 | `adminRequireRole(['tenant_admin','owner'])` | writes `adminInvites` + `tenantUsers` (unruled collections) |
| `POST /api/admin/force-password-reset` | 3424 | `adminRequireRole(['tenant_admin','owner'])` | revokes refresh tokens, returns reset link |
| `POST /api/register-tenant` | 5825 | `requireAuth()` | any authenticated user → new tenant + self `tenant_admin` claims |
| `GET /api/workspaces` | 5875 | `requireAuth()` | returns **all** tenants (`limit(100)`, no tenant scoping) + 3 hardcoded pre-seeds |
| `POST /api/onboard` | 6984 | `requireAuth()` | see R-1; role allowlist + super guard only |
| `POST /api/invite/validate` | 7086 | `requireAuth()` | two hardcoded auto-seeded backdoor codes (7109-7131) |
| `POST /api/add-member` | 7235 | `requireAuth()` + inline admin check | `ASSIGNABLE_ROLES` incl. `owner`,`superadmin` (7258) |
| `POST /api/validateAccess` | 7309 | `requireAuth()` | target from body, requester from verified identity |
| `POST /api/user/permissions` | 7335 | `requireAuth()` | writes `users/{uid}.crudPermissions` |
| `POST /api/stop-impersonation`, `POST /api/auth/stop-impersonation` | 7418,7419 | `requireAuth()` | dual registration of one handler |
| `GET /api/admin/firebase-auth-users` | 7421 | `adminRequireRole(['super_admin'])` | `listUsers(100)` + customClaims |
| `GET /api/admin/user-mismatch-report` | 7443 | `adminRequireRole(['super_admin'])` | `listUsers(1000)` |
| `POST /api/admin/fix-user-mismatch` | 7652 | `adminRequireRole(['super_admin'])` | |
| `POST /api/admin/sync-user-roles` | 7761 | `adminRequireRole(['super_admin'])` | bulk role write when `targetUid` omitted (7786) |
| `POST /api/auth/check-user-exists` | 7861 | `requireAuth()` + inline admin check | auto-provisioning reserved to super (7887) |
| `POST /api/impersonate`, `POST /api/auth/impersonate` | 7992,7993 | `requireAuth()` + inline role check in handler | dual registration |
| `POST /api/db/sync-user` | 5634 | `requireAuth()` | own uid only |
| `GET/POST/DELETE /api/db/property-notes`, `field-observations`, `property-leads` | 5654-5830 | `requireAuth()` | uid from verified token |
| `POST /api/storage/azure/sas`, `DELETE /api/storage/azure/blob` | 5549,5602 | `requireAuth()` + `assertUserBlobPath(decoded.uid, …)` (5531-5538) | path confined to `users/{uid}/`, blocks `..` |
| `resolvePlanningTenant` (planning routes) | 5965-6004 | header trust in dev; Bearer required in prod | falls back to `headerTenant` when claim tenantId absent (6000) |
| `POST /api/places/nearbySearch`, `GET /api/places/details/:placeId` | 2098, 2429 | `mapsLimiter`, optional Bearer | `x-tenant-id` header **overrides** claim-derived tenant unconditionally (2191-2193, 2502-2504) |
| `POST /api/search` | 1129-1141 | `enforceSearchAccess` | tenant-scoped search needs verified identity |

CORS (FACT): `server.ts:631` `allowedHeaders` includes `x-tenant-id`, `x-user-role`, `x-user-id`.

### I-4. `firestore.rules` — complete rule tree (FACT, 463 lines, `firestore.rules:70-463`)

Helpers (`firestore.rules:74-184`), verbatim logic:

| Helper | Line | Definition |
|---|---|---|
| `isAuth()` | 74 | `request.auth != null` |
| `isOwner(uid)` | 78 | `isAuth() && request.auth.uid == uid` |
| `isSuperAdmin()` | 82 | `isAuth() && (request.auth.token.get('superadmin', false) == true || request.auth.token.get('role','') == 'super_admin')` |
| `hasRole(role)` | 93 | `token.role == role || isSuperAdmin()` |
| `hasTenant(tenantId)` | 100 | token tenantId non-empty & equal, or `isSuperAdmin()` |
| `isTenantAdmin(tenantId)` | 107 | `isSuperAdmin() || (token.tenantId==tenantId && token.role in ['tenant_admin','super_admin'])` |
| `isTenantMember(tenantId)` | 118 | `isSuperAdmin() || (token.tenantId non-empty && == tenantId)` |
| `isDocOwner()` | 128 | `resource.data.ownerUid == request.auth.uid` |
| `isDocTenantMember()` | 132 | `isSuperAdmin() || isDocOwner() || token.tenantId == resource.data.tenantId` |
| `isRequestTenantMatch()` | 143 | `isSuperAdmin() || isRequestOwnerMatch() || token.tenantId == request.resource.data.tenantId` |
| `isRequestOwnerMatch()` | 154 | `request.resource.data.ownerUid == request.auth.uid` |
| `isRequestUidMatch()` | 158 | `request.resource.data.uid == request.auth.uid` |
| `isPrivilegedRoleValue(role)` | 162 | `role in ['super_admin','superadmin','tenant_admin','owner']` |
| `isSelfEscalatingCreate()` | 176 | `isSuperAdmin-ish create blocked if data.isSuperAdmin==true OR isPrivilegedRoleValue(data.role) OR data.roles.hasAny(['super_admin','superadmin','tenant_admin','owner']) OR (data.tenantId != null && != '')` |

Match blocks (all 33 paths, exhaustive). Line numbers are the 2026-10-07 positions and shifted when the
audit collections were reorganised; only rows 2–3 were re-derived on 2026-11-14.

1. `/system/{docId}` — `read: if true; write: if false` (187-190)
2. `/__platform__/superadmin/auditLogs/{logId}` — as of 2026-10-07 `read, write: if isSuperAdmin()` (193-195); **in the current `firestore.rules`** this is a legacy read-only collection: `get, list: if isSuperAdmin()`, `create, update, delete: if false` (203-208). Platform writes now target `/platform/auditLogs/entries/{logId}` — server Admin SDK only, client `create, update, delete: if false` (210-214).
3. `/audit_logs/{logId}` — as of 2026-10-07 `read, write: if isSuperAdmin()` (197-199); **in the current `firestore.rules`** `get, list: if isSuperAdmin()`, `create, update, delete: if false` (216-219).
4. `/users/{uid}` — read `isOwner || isDocTenantMember || isSuperAdmin`; create `isOwner(uid) && isRequestUidMatch() && (isSuperAdmin() || !isSelfEscalatingCreate())`; update `isSuperAdmin() || (isOwner(uid) && role==role && isSuperAdmin==isSuperAdmin && tenantId==tenantId)`; delete `isSuperAdmin()` (202-212)
5. `/user_profiles/{uid}` — identical shape to `/users/{uid}` (215-225)
6. `/userPreferences/{uid}` — read/write `isOwner(uid) || isSuperAdmin()` (228-231)
7. `/layer_preferences/{uid}` — read/write `isOwner(uid) || isSuperAdmin()` (233-236)
8. `/tenants/{tenantId}` — read `isTenantMember`; create `isSuperAdmin()`; update `isTenantAdmin || isSuperAdmin`; delete `isSuperAdmin()` (239-243)
9. `/tenants/{t}/roles/{r}` — read `isTenantMember(t)`; write `isTenantAdmin(t) || isSuperAdmin()` (245-248)
10. `/tenants/{t}/config/{c}` — same as 9 (250-253)
11. `/tenants/{t}/system_internal/{d}` — read `isTenantAdmin||isSuperAdmin`; write `if false` (255-258)
12. `/tenants/{t}/auditLogs/{l}` — read `isTenantAdmin||isSuperAdmin`; create `isTenantMember`; update,delete `if false` (260-264)
13. `/tenants/{t}/system_internal/auditLogs/{l}` — same as 12 (266-270)
14. `/tenants/{t}/system_internal/quotaUsage` — read,write `isTenantMember(t) || isSuperAdmin()` (272-274)
15. `/tenants/{t}/users/{u}/mapPresets/{p}` — read,write `isOwner(u) && isTenantMember(t)` (276-278)
16. `/saved_projects/{id}` — read `isDocTenantMember`; create `isRequestOwnerMatch && isRequestTenantMatch`; update/delete `isDocTenantMember && (isDocOwner || isTenantAdmin(resource.tenantId))` (282-287)
17. `/drawings/{id}` — identical to 16 (290-295)
18. `/annotations/{id}` — identical to 16 (298-303)
19. `/saved_views/{id}` — update/delete `isDocTenantMember && isDocOwner` (306-311)
20. `/bookmarks/{id}` — same as 19 (314-319)
21. `/deals/{id}` — read `isDocOwner||isDocTenantMember||isSuperAdmin`; create `(isRequestOwnerMatch&&isRequestTenantMatch)||isSuperAdmin`; update `(isDocOwner||isTenantAdmin(resource.tenantId))&&isRequestTenantMatch`; delete `isDocOwner||isSuperAdmin` (325-330)
22. `/tasks/{id}` — `read,write: isDocOwner()`; create `isRequestOwnerMatch` (333-336)
23. `/watchlists/{id}` — same as 22 (339-342)
24. `/match_logs/{id}` — read/create/update per `isDocOwner`/`isRequestOwnerMatch`; delete `if false` (345-350)
25. `/erfs/{id}` — `read: if isAuth()`; create/update `isSuperAdmin()||hasRole('tenant_admin')`; delete `isSuperAdmin()` (353-357)
26. `/source_catalog/{id}` — identical to 25 (360-364)
27. `/verified_locations/{id}` — **`read: if true`** (public); create `verifiedBy==uid`; update self-pinned; delete `isSuperAdmin()` (367-372)
28. `/imported_geojson/{id}` + sub `/features/{fid}` — tenant-scoped, feature update/delete admin-only (375-386)
29. `/project_evidence/{id}` — read `isAuth()&&(isDocOwner||isSuperAdmin)`; create `isRequestOwnerMatch`; update/delete owner-or-super (389-393)
30. `/property_attachments/{id}` — identical to 29 (396-400)
31. `/ai_configurations/{id}` — `read: if isAuth()`; **`write: if isSuperAdmin()||hasRole('tenant_admin')`** (403-406) — any tenant_admin, any doc, no tenant binding
32. `/jobs/{id}` — tenant-scoped; delete `isSuperAdmin()` (409-414)
33. `/gis_reports/{id}` — owner/super (417-422)
34. `/participatory_submissions/{id}` — read `isDocTenantMember`; create `isRequestTenantMatch`; update/delete admin-or-super (425-430)
35. `/property_notes/{id}`, 36. `/field_observations/{id}`, 37. `/property_leads/{id}` — same tenant-scoped shape (433-454)
38. `/diagnostics/{id}` — read `isSuperAdmin()`; **`create: if isAuth()`**; update/delete `if false` (457-461)

Not present in `firestore.rules` (FACT — `grep -oE "match /(/?[a-zA-Z_]+)"` diff against code references):
`impersonation_logs`, `tenant_invites`, `adminInvites`, `tenantUsers`, `tenantQuotas`, `placeCache`,
`property_data`, `propertyEnrichment`, `importedGeoJsonLayers`, `areaSummaries`, `system_events`,
`spatial_findings`, `dead_letter_queue`, `_jobs`, `_api_cache`, `_app_check`, `_diagnostics_health_check_`.
All fall to default-deny for clients (Admin SDK bypasses rules). Only `impersonation_logs` is *read from the
client* (`src/pages/app/ImpersonationLogsPage.tsx:61`) — see R-6.

### I-5. `storage.rules` — complete tree (FACT, 26 lines)

```
match /avatars/{userId}/{allPaths=**} {
  allow read: if true;
  allow write: if request.auth != null && request.auth.uid == userId;
}
match /users/{userId}/{allPaths=**} {
  allow read: if request.auth != null && (
    request.auth.uid == userId ||
    request.auth.token.role == 'super_admin' ||
    (request.auth.token.tenantId != null && request.auth.token.tenantId != '' && resource.metadata.tenantId == request.auth.token.tenantId)
  );
  allow write: if request.auth != null && request.auth.uid == userId && (
    request.resource.metadata == null ||
    request.auth.token.tenantId == null ||
    request.auth.token.tenantId == '' ||
    request.resource.metadata.tenantId == request.auth.token.tenantId
  );
}
match /{allPaths=**} { allow read, write: if false; }
```
(`storage.rules:5-24`). Notes: `/avatars` is world-readable including any uploaded file placed there;
`/users` read can depend on `resource.metadata.tenantId`, which is client-settable on upload only under the
author's own uid path; write is self-only (no admin write path at all → no server-side replace/delete via
rules; the Azure SAS route is the production path).

### I-6. Client guard components (FACT)

| Guard | What it enforces | What it does NOT enforce |
|---|---|---|
| `RequireAuth` (`src/components/RequireAuth.tsx:63-94`) | `loading \|\| !isAuthReady` → skeleton; `!user` → `<Navigate to="/sign-in" state={{from:location}}>` | any role/tenant check (explicitly by design, header:46) |
| `TenantAuthGuard` (`src/components/TenantAuthGuard.tsx:65-127`) | `!user` → sign-in; `isSuperAdmin \|\| forceBypass` → pass with **no tenant**; else need `profile?.tenantId \|\| claims?.tenantId` or redirect `/auth/onboard` | any role check other than "is super_admin"; does not verify tenant membership or that tenantId exists |
| `RBACGuard` (`src/components/auth/RBACGuard.tsx:51-96`) | `allowedRoles`/`requiredRole` against `claims?.role \|\| (user as any).role`; `permission` via `hasPermission` | render-time only; `isSuperAdmin()` short-circuits everything (65-67). **Exactly one call site**: `src/pages/app/TenantUsersPage.tsx:353` `allowedRoles={['super_admin','tenant_admin']}` |
| `useAuth().hasPermission` + `ROLE_PERMISSIONS` (`AuthContext.tsx:89-94,408-423`) | wildcard `resource:action:scope` matcher over 4 keys | **No UI ever passes `permission=` to RBACGuard** (FACT: grep for `permission={…}`/`hasPermission(` finds only `RBACGuard.tsx:89`) → whole matrix is unwired |
| `useProfile` flags (`src/contexts/useProfile.ts:181-184`) | `isSuperAdmin = profile?.role==='super_admin' \|\| isAdminEmail(email)`; `isTenantAdmin = profile?.role==='tenant_admin'`; `isAdmin = either` | server never sees these; profile-derived, and profile can be the **fabricated fallback** (see R-4) |

Route tree (FACT, `src/App.tsx:206-299`):
- Public (`PublicLayout`): `/`, `/sign-in` (+`/signin` redirect), `/sign-up` (+`/signup`), `/register-tenant`,
  `/sources`, `/sources/:sourceId`.
- `/auth/onboard` = `RequireAuth` only (218).
- `/app` → `AppLayout`; `/app/map` = **no RequireAuth, no TenantAuthGuard** (223, "guest access per Decision
  D-01", header `App.tsx:56`).
- `TenantAuthGuard` wrapper (226) contains ~40 routes, each individually wrapped in `RequireAuth`.
- Super-admin routes have **no role guard at route level**: `admin-dashboard` (231), `admin-tenants` (232),
  `admin-users` (233), `admin-roles` (234), `admin-impersonation-logs` (235), `admin-workspaces` (287),
  plus tenant-admin surfaces `tenant-dashboard`, `team`, `team/invite`, `team/:uid/edit`, `roles`,
  `roles/new`, `roles/:roleId/edit`, `permissions`, `settings`.
- Root aliases `/admin-dashboard`, `/admin-tenants`, `/admin-users`, `/admin-roles`,
  `/admin-impersonation-logs` → `<Navigate>` into `/app/admin-*` (292-296).
- `IndexRedirect` (`App.tsx:151-160`) routes `super_admin`→`admin-dashboard`, `tenant_admin`→
  `tenant-dashboard`, else `map`, based on `useProfile()` (profile-derived).
- Provider order: `ThemeProvider`→`ProfileProvider`→…→`ImpersonationProvider` (193-198).

### I-7. Onboarding flow — steps and documents written (FACT)

`OnboardPage` (1557 lines) branches:

| Path | Client | Server | Documents written | Claims written |
|---|---|---|---|---|
| Auto-skip | if non-super and `(user).tenantId \|\| claims.tenantId` → `navigate('/app/map')` (`OnboardPage.tsx:247-263`) | — | — | — |
| Join existing (workspace picker) | `handleJoinSelection` POSTs `{tenantId: selectedTenantId, tenantName, role:'tenant_admin'}` (`405-464`, payload at 426-430) | `POST /api/onboard` (`server.ts:6984`) | `tenants/{tenantId}` (7019-7025), `users/{uid}` (7028-7039, incl `roles:[targetRole]`), `user_profiles/{uid}` (7042-7055), `layer_preferences/{uid}` (7058-7066) | `setCustomUserClaims(uid,{role:targetRole,tenantId})` (7073-7074) + `createCustomToken` (7077) |
| Create new (modal) | `handleCreateNewWorkspace` POSTs `{tenantId: generatedId, tenantName, role:'tenant_admin', preferences{…}}` (`467-556`, payload 513-522); tenantId built client-side by `generateTenantIdInput` (236-244) | same `POST /api/onboard` | same 4 docs | same |
| Invite code (Express path) | `handleInviteSubmit` POSTs `{inviteCode}` to `/api/invite/validate` (`350-402`) | `server.ts:7086` | `tenants/{t}`, `users/{uid}`, `user_profiles/{uid}`, `layer_preferences/{uid}`, `tenant_invites/{code}` counter (7152-7208) | `{role,tenantId}` (7214-7215) + custom token (7218) |
| Invite code (Callable path) | `InviteTokenField` calls `validateInviteCode` (`72-174`) | `functions/src/invite.ts:106-190` | `tenant_invites/{code}` (`claimsCount`, `claimedBy`), `user_profiles/{uid}` only | `{tenantId, role}` (168) |
| Register organization | `RegisterTenantPage` `POST /api/register-tenant {tenantName}` (`57-107`) | `server.ts:5825` | `tenants/{tenantId}` (5843), `users/{uid}` `.set()` full overwrite (5862) | `{role:'tenant_admin',tenantId}` (5850-5851) + custom token (5866) |

Required fields:
- `POST /api/onboard`: `tenantId`, `tenantName` (`server.ts:6988-6991`); `role` optional & allowlisted
  `['standard_user','tenant_admin','super_admin']` (6999-7002). **No displayName/full-name collection, no
  email verification, no invitation requirement.**
- `POST /api/register-tenant`: `tenantName` only (5828-5832).
- Sign-up form: email, password, confirmPassword — `displayName` is **not** collected
  (`src/pages/SignUpPage.tsx:157-208`), so `defaultProfileFor` writes `fullName: ''`
  (`src/lib/firebase.ts:246`).
- Onboard creation form: workspace name required; custom tenant suffix, basemap, zoom, rates framework
  optional — `preferences` is **ignored by the server** (never read in `server.ts:6984-6990`) → dead payload.

### I-8. Role/permission editing UI ↔ server counterpart (FACT)

| UI | Client write path | Server counterpart | Actually works? |
|---|---|---|---|
| `CreateUserModal` (`src/components/admin/CreateUserModal.tsx:67-113`; role select 197-208 with `standard_user`/`tenant_admin`/`super_admin` (super-only option 207)); mounted in `SuperAdminDashboard.tsx:288` and `TenantDashboard.tsx:314` | `POST /api/admin/create-user` with `Authorization: Bearer ${await (window as any).firebaseAuthToken}` (86-98) | `server.ts:3299` | **No.** `window.firebaseAuthToken` is never assigned anywhere in the repo (FACT: grep for `firebaseAuthToken` → only the read at `CreateUserModal.tsx:90` and its own header at :31). Header becomes `Bearer undefined` → `verifyIdToken` throws → 401 (`src/server/authGuard.ts:98-102`) |
| `TenantUserRolePage` role assignment (`94-117`) + `PermissionToggle` CRUD grants (`src/components/ui/PermissionToggle.tsx:74-115`) | `updateMemberRole()` → direct `updateDoc(users/{uid}, {role, crudPermissions})` (`src/lib/tenancy.ts:256-266`) | none for the role write; `/api/user/permissions` (7335) only for `crudPermissions` | Role write **fails for anyone but a claims-verified super_admin**: `firestore.rules:205-210` pins `role` on self-update and there is no tenant_admin branch. Client gate is `profile?.role !== 'owner' && profile?.role !== 'admin'` (`TenantUserRolePage.tsx:97`) — a *different* vocabulary from claims |
| `TenantRoleEditPage` (`132-155`): create/edit custom role | `createTenantRole`/`updateTenantRole` → `tenants/{t}/roles/{r}` (`src/lib/tenancy.ts:117-127`) | none | Allowed by rules for `isTenantAdmin(t)` — but client gate claims "Only the organization owner can modify roles" (`TenantRoleEditPage.tsx:136`) |
| `TenantRolesPage` delete role (`79-82`) | `deleteTenantRole` (`src/lib/tenancy.ts:129-137`) | none | `isTenantAdmin` may delete any role doc; the "cannot delete owner" rule is client-side only (`tenancy.ts:133`) |
| `TenantUsersPage` member management | `getTenantUsers()` (optionally unscoped!) + `removeMemberFromTenant` (`src/lib/tenancy.ts:268-281`) | none | Sets `tenantId: null, role: null` — blocked by rules unless super_admin (tenantId pin, `firestore.rules:209`) |
| `TenantsPage` (`src/pages/app/TenantsPage.tsx:106-110`) create tenant | `addDoc(collection(db,'tenants'))` direct | `/api/register-tenant`, `/api/onboard` | create is `isSuperAdmin()` only (`firestore.rules:241`) |
| `WorkspacesPage` (`src/pages/admin/WorkspacesPage.tsx:103`) | `getDocs(collection(db,'tenants'))` | `/api/workspaces` | rules restrict tenant read to members (`firestore.rules:240`); the API route returns everything |
| `TenantSwitcher.handleSwitchTenant` (`src/components/TenantSwitcher.tsx:140-207`) | `POST /api/onboard {tenantId, tenantName, role: profile?.role \|\| 'user'}` + `updateProfile({tenantId, tenantName})` | `server.ts:6984` | Claims *are* re-minted for the target tenant with no membership check; the follow-up `updateProfile` write is blocked by the rules `tenantId` pin (`firestore.rules:222`) → claims/profile diverge. Sending `role:'user'` or `'owner'` is rejected 400 by `server.ts:6999-7002` |
| `SuperAdminUsersPage` (`src/pages/app/SuperAdminUsersPage.tsx:110-140`) | `/api/admin/sync-user-roles`, `/api/admin/fix-user-mismatch` | `server.ts:7761`, `7652` | super_admin only |
| `SoftDeleteManager`, `UserAuthSqlMismatchPanel`, `FirebaseAuthUsersTable`, `SuperAdminAuditDashboard`, `AuditTrail` | mixed direct Firestore + admin API | see routes | render-gated `if (!isSuperAdmin) return null` (`SoftDeleteManager.tsx:180`, `UserAuthSqlMismatchPanel.tsx:188`, `SuperAdminAuditDashboard.tsx:100`) |

### I-9. Impersonation mechanism and audit trail (FACT)

Sequence: `impersonateUser(targetUid)` → `POST /api/auth/check-user-exists` → `POST /api/auth/impersonate`
→ `signInWithCustomToken` (`src/contexts/ImpersonationContext.tsx:142-202`).

Server: `impersonateHandler` (`server.ts:7916-7990`): identity from claims-first resolver (7928-7933);
`!isSuper && !isTenantAdmin` → 403 (7936-7939); auto-provisioning only for super (7945-7951); tenant_admin
must match target's `customClaims.tenantId` (7963-7967); writes `impersonation_logs` via Admin SDK (7969-7973);
mints `createCustomToken(targetUid, {impersonatedBy: adminUid, impersonatorRole: role, tenantId:
targetTenantId, role: targetClaims.role || 'user'})` (7976-7983).

Stop: `stopImpersonationHandler` (`server.ts:7394-7416`) reads `decodedToken.impersonatedBy` and returns
`createCustomToken(adminUid)` with **no extra claims** — restoring the admin's *stored* custom claims (the
admin's own `setCustomUserClaims` state), not the previous session token.

Read-only mode: client-only. `isReadOnly = impRole === 'super_admin' || 'superadmin'`
(`ImpersonationContext.tsx:88`). No server enforces read-only for an impersonated session; the impersonated
token carries the target's own role, so write ability depends on the target's claims, while the *admin's* UI
lock is a client boolean.

Audit trail (three parallel, mutually inconsistent records):
1. `impersonation_logs` (server, Admin SDK, `{adminUid, targetUid, timestamp}` only) — no `firestore.rules`
   match → unreadable by any client, including super_admin.
2. `auditService.logAction({action:'impersonation_start'|'impersonation_end', targetTenant:'system', …})`
   from the browser (`ImpersonationContext.tsx:181-189,227-232`) → POSTs to
   `/api/admin/audit-log` (`src/services/AuditService.ts:72-100`) with no direct Firestore write;
   the route stamps actor identity, IP and user agent from the verified token/request and writes
   platform scope to `/platform/auditLogs/entries/{id}` via Admin SDK (`server.ts:2885`).
   Failures now throw client-side (`AuditService.ts:94-97`) and answer HTTP 500 server-side when the
   entry was not persisted.
3. `diagnostics` collection (`firestore.rules:457-461`, create allowed for any authenticated user) surfaced
   on `SuperAdminDashboard.fetchLogs` (`src/pages/app/SuperAdminDashboard.tsx:74-96`).

### I-10. Session establishment / refresh mechanics (FACT)

- Persistence: `initializeAuth(getFirebaseApp(), { persistence: isBrowser ? [browserLocalPersistence] : [inMemoryPersistence], popupRedirectResolver: browserPopupRedirectResolver })` (`src/lib/firebase.ts:100-103`). Not wrapped in try/catch — an `auth/already-initialised` throw under HMR would be fatal (INFERRED from the code shape; the sibling `db` singleton *is* guarded, `firebase.ts:142-149`).
- First event: `onIdTokenChanged` sets module flag `authInitialized = true` (`AuthContext.tsx:215`) and resolves `authReadyPromise` **after** the claims loop finishes (321-323).
- Claims loop: up to 30 attempts × 200 ms = ~6 s (`AuthContext.tsx:221-288`); first attempt uses the cached
  token, later attempts force-refresh (`226-228`); success condition is `claims.role || claims.tenantId` (232).
- Firestore fallback inside the loop: reads `user_profiles/{uid}`; if found with `tenantId`, synthesizes
  claims locally `{tenantId, role: profileData.role || 'viewer', superadmin: profileData.role==='super_admin'}`
  (247-269); the "doc does not exist" early exit is no longer the new-user path — since 2026-11-28 the loop
  short-circuits for a self-signup on `justSignedUpUidRef` instead (296-306).
- Cache writes: `localStorage['capewise_last_token_refresh']`, `localStorage['capewise_cached_claims']`
  (238-239, 266-267) — read back by `src/lib/safeFirestore.ts:142,189,205`.
- Lazy init: protected route (`window.location.pathname.startsWith('/app')`) initializes immediately; public
  routes defer via `requestIdleCallback(…, {timeout:2000})` or `setTimeout(…, 3000)`
  (`AuthContext.tsx:174-194`).
- Reactive refresh: window event `auth-required` (dispatched by `handleFirestoreError` on
  `Unauthenticated`/`auth/` errors, `src/lib/safeFirestore.ts:128-132`) triggers
  `auth.currentUser.getIdToken(true)` (`AuthContext.tsx:158-172`).
- `waitForAuthToBeReady(7000)` awaits `authReadyPromise` then polls every 120 ms up to 58 attempts
  (`src/lib/safeFirestore.ts:107-116`).
- Legacy forged-session purge: `localStorage['capewise_dev_user']` removed on every provider mount and on
  logout (`AuthContext.tsx:135,146-155,358-365`).
- Token → API: every call attaches `Authorization: Bearer <idToken>` manually. `installApiFetchInterceptor`
  (`src/utils/apiConfig.ts:81-140`) rewrites `/api/*` to `VITE_API_BASE_URL` for fetch **and** XHR but
  explicitly "method, body, and headers pass through untouched" (comment 116-119) — **no automatic bearer
  injection**.
- Google OAuth access token is cached in a module variable only (`firebase.ts:195-203`), never persisted;
  `AuthContext.tsx:303` reads it into state.
- Logout also clears all map local state (localStorage + IndexedDB) (`AuthContext.tsx:368`,
  `clearAllMapLocalState`).

### I-11. Environment/config names touched by auth (names only, no values)

`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
`VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`,
`VITE_FIREBASE_DATABASE_ID`, `VITE_ADMIN_EMAILS`, `VITE_USE_FIREBASE_EMULATOR`,
`VITE_FIRESTORE_EMULATOR_PORT`, `VITE_API_BASE_URL`, `VITE_STORAGE_PROVIDER`,
`ADMIN_EMAILS` (documented in `.env.example:64-67`), `ADMIN_BOOTSTRAP_SECRET`, `ALLOW_DEV_LOGIN`,
`DEV_AUTH_USERS`, `ALLOW_DEV_SEED`, `BOOTSTRAP_SEED_USERS`, `FIREBASE_SERVICE_ACCOUNT_KEY`, `SQL_HOST`
(server.ts:7834), `AZURE_STORAGE_CONNECTION_STRING`, `AZURE_STORAGE_CONTAINER`.

Handling concern: `.env.example:67` contains literal real-looking Gmail addresses as the `VITE_ADMIN_EMAILS`
default; `src/lib/adminEmails.ts:30-34` hard-codes the same four addresses as FALLBACK_ADMIN_EMAILS in
client-shipped code; `server.ts:2921-2925` hard-codes three account emails + UIDs; `firestore.rules` header
(63-66) names a removed allowlist address. These are PII-adjacent identifiers committed to a public-ish repo.

---

## Facts

1. FACT — Two sources of identity are consulted, claims first: `resolveRequesterIdentity` reads
   `adminApp.auth().getUser(uid).customClaims` (role/tenantId/isSuperAdmin), then the ID token itself, then
   falls back to `users/{uid}` and `user_profiles/{uid}` docs, and never consults email
   (`server.ts:394-478`).
2. FACT — `role: null` is deny-by-default: `createRequireRole` rejects when `identity.role === null` unless
   `isSuperAdmin` (`src/server/authGuard.ts:126`).
3. FACT — The client learns role/tenantId from **both** claims and the profile document: claims via
   `getIdTokenResult` (`AuthContext.tsx:228-241`) and, on claims miss, `user_profiles/{uid}`
   (`AuthContext.tsx:247-269`), with values additionally grafted onto the `User` object as
   `(currentUser as any).tenantId/.role/.superadmin` (234-236, 254-256).
4. FACT — `useProfile` substitutes a **fabricated fallback profile** after a 2500 ms timeout, on listener
   error, or when the profile doc is missing, with `tenantId: (user as any).tenantId || 'tenant_companya'`,
   `tenantName: 'Company A'`, and `role: emailIsAdmin ? (email==='admin@companya.com' ? 'tenant_admin' :
   'super_admin') : 'standard_user'` (`src/contexts/useProfile.ts:108-159`).
5. FACT — Under a Lighthouse/`navigator.webdriver` UA the fallback is returned **immediately**, skipping the
   read entirely (`useProfile.ts:121-126`).
6. FACT — `TenantAuthGuard` treats a resolved `tenantId` as sufficient; it never verifies that the tenant
   exists or that the user is a member (`TenantAuthGuard.tsx:114-124`).
7. FACT — Email is still a client-side authorization signal in 7 places: `AuthContext.tsx:386`
   (`isSuperAdmin`), `useProfile.ts:108,181` (role synthesis + auto-promotion), `src/lib/firebase.ts:243,260`
   (`defaultProfileFor`/`defaultUserMirrorFor` write `super_admin`), `OnboardPage.tsx:565`,
   `src/lib/safeFirestore.ts:218`, `src/utils/firestoreDiagnostics.ts:140` — all via
   `isAdminEmail` (`src/lib/adminEmails.ts:39-42`).
8. FACT — `firestore.rules` and `server.ts` deliberately do **not** use email: rules header states the
   `email == '[REDACTED address — see src/lib/adminEmails.ts]'` clause was removed 2026-09-27 and no rule reads
   `request.auth.token.email` (`firestore.rules:61-67`); `server.ts:386-389` and the impersonation handler
   (`server.ts:7931-7933`) say the same. `scripts/security-guardrails.test.ts:329,350` enforce it — but only
   for `server.ts` and `firestore.rules`, not for client code.
9. FACT — The client attempts a self role-escalation write by design: `useProfile` auto-promotes an allowlisted
   email to `super_admin` via `updateProfile({role:'super_admin'})` (`useProfile.ts:188-201`).
   `firestore.rules:220` blocks it (role pinned on self-update), and the rejection is only
   `console.warn`-level (`useProfile.ts:198`).
10. FACT — Anti-escalation is enforced on both profile mirrors, create and update
    (`firestore.rules:202-225`), and is pinned by a shape test
    (`scripts/security-guardrails.test.ts:378-417`).
11. FACT — The `update` guard pins only `role`, `isSuperAdmin`, `tenantId`
    (`firestore.rules:205-210, 218-223`). It does **not** pin the `roles` array (blocked only on *create* by
    `hasAny`, `firestore.rules:181`), nor `superadmin`, nor `crudPermissions`, nor `status`.
    `resolveRequesterIdentity` reads only `role`/`isSuperAdmin` from those docs (`server.ts:455-463`), so the
    unpinned `roles` array is currently unread by any authority decision (FACT: grep for `roles` in `server.ts`
    shows writes at 7034/7170 and no read of a `roles` doc field; no `src/` reader of `data().roles`).
12. FACT — Claim-name mismatch across the triangle: every server mint path writes `isSuperAdmin`
    (`server.ts:1006,3268,7281,7816`), while `firestore.rules:88` reads `request.auth.token.get('superadmin')`
    and `AuthContext.tsx:236,297,382` read `tokenClaims.superadmin`. No code path ever sets a `superadmin`
    claim, so those reads are permanently false (INFERRED from FACT 12's two observations; harmless only
    because `role === 'super_admin'` is the parallel check in both places).
13. FACT — `POST /api/onboard` takes `tenantId` from the request body with no membership/invitation check and
    no tenant-existence check, then (a) `batch.set(tenants/{tenantId}, {id,name}, {merge:true})`,
    (b) writes the caller's `users`/`user_profiles`/`layer_preferences`, (c)
    `setCustomUserClaims(uid, {role: targetRole, tenantId})` (`server.ts:6988-7079`).
14. FACT — Non-super callers on `/api/onboard` resolve `targetRole = decodedToken.role || role || 'tenant_admin'`
    (`server.ts:7011`); the only role prohibition is `role === 'super_admin' && !isSuper` (7007-7009). For an
    account with **no** role claim (i.e. every freshly self-registered user), the body's `role` wins, and the
    onboarding UI always sends `role:'tenant_admin'` (`src/pages/auth/OnboardPage.tsx:429,516`).
15. FACT — `POST /api/register-tenant` grants any authenticated user a brand-new tenant with
    `tenant_admin` claims (`server.ts:5825-5873`); it overwrites `users/{uid}` with a non-merge `.set()`
    (`5862`) and never writes `user_profiles/{uid}`.
16. FACT — `GET /api/workspaces` enumerates the entire `tenants` collection for any authenticated user via the
    Admin SDK (rules-bypassing) plus 3 hardcoded pre-seeded tenants (`server.ts:5875-5926`), and these IDs feed
    the onboarding picker that lets a user join any of them (FACT 13).
17. FACT — `/api/invite/validate` auto-seeds two hardcoded invite codes when absent, one of which grants
    `tenant_admin` on `tenant_primary`: `[REDACTED invite code — live value remains in server.ts:7108-7136]` → `standard_user`, `[REDACTED invite code — live value remains in server.ts:7108-7136]` → `tenant_admin`
    (`server.ts:7108-7136`). Redemption writes claims for whichever tenant the code names (7214-7215).
18. FACT — Two divergent invite implementations are simultaneously live in the same page: the Express
    `/api/invite/validate` (`server.ts:7086`, fields `active`/`usedCount`/`maxUses`, no expiry, no per-user
    uniqueness) and the Callable `validateInviteCode` (`functions/src/invite.ts:106-190`, fields
    `active`/`expiresAt`/`maxClaims`/`claimsCount`/`claimedBy[]`). The Callable version checks expiry and
    per-user reuse and does not auto-seed; the Express version checks neither expiry nor prior claim, and
    its counter update (7205-7208) is a check-then-write, not a transaction.
19. FACT — The Callable path is reachable from `InviteTokenField` mounted in `OnboardPage.tsx:1194`, and its
    failure branch falls through to a **simulated** invite table (`src/components/auth/InviteTokenField.tsx:136-163`)
    containing `COCT-ADM-112 → tenant_admin`, which produces a success UI and a
    `onSuccess(tenantId, role)` callback (`OnboardPage.tsx:1195-1204`) that only refreshes the ID token and
    hard-navigates to `/app/map` — no claims are actually minted (INFERRED: `onSuccess` body at 1195-1204
    contains no server call).
20. FACT — Impersonation is gated inside the handler, not the route: both `/api/impersonate` and
    `/api/auth/impersonate` register `requireAuth()` only (`server.ts:7992-7993`), with the admin check at
    `7936-7939`. Auto-provisioning (`verifyOrProvisionUser`) is super-only (7945-7951).
21. FACT (as of 2026-10-07; **superseded by VQ-002**, see the I-3 table) — `/api/admin/bootstrap` was the only privileged route with **no** authentication middleware; its
    sole control is a shared `ADMIN_BOOTSTRAP_SECRET` string comparison, and it responds with a generated
    password-reset link (`server.ts:2851-2912`). It had no rate limiter (contrast: every other privileged
    route carries `impersonateLimiter`/`devSeedLimiter`/`devLoginLimiter`).
22. FACT — Dev-only privileged minting is env-gated and fail-closed: `ALLOW_DEV_LOGIN` + `DEV_AUTH_USERS`
    (`server.ts:901,916-961`) and `ALLOW_DEV_SEED` + `BOOTSTRAP_SEED_USERS` (`server.ts:3178-3225`), each with
    a loud "INSECURE" warning (954-958, 3218-3222), and both asserted by
    `scripts/security-guardrails.test.ts:163,185`.
23. FACT — `src/server/authGuard.ts` is dependency-injected and side-effect-free
    (`authGuard.ts:30-33,77-80`); `createRequireAuth` → 401 `missing bearer token` / `invalid or expired
    token`, attaches `req.auth = {decodedToken, identity}`; resolver failure → `next(err)` (500) not 401
    (`authGuard.ts:104-109`, documented 44-46).
24. FACT — `enforceSearchAccess` implements the tenant triangle: token + `tenantId` mismatch → 403; no token +
    `tenantId` → 401; no token + no tenant → anonymous public municipal search (`authGuard.ts:148-171`), wired
    at `server.ts:1129-1141`.
25. FACT — Planning routes derive identity from claims in production but accept `x-tenant-id`/`x-user-role`/
    `x-user-id` headers wholesale when `adminApp` is null or `NODE_ENV !== 'production'`
    (`server.ts:5966-5989`), and for an authenticated non-super caller with **no** `tenantId` claim still falls
    back to the header value (`server.ts:6000`).
26. FACT — Two other routes let a client-supplied `x-tenant-id` header **override** the claim-derived tenant
    even with a valid Bearer token: `server.ts:2191-2193` (`/api/places/nearbySearch`) and `server.ts:2502-2504`
    (`/api/places/details/:placeId`); the resulting value keys a shared Firestore cache doc
    `placeCache/tenant_…` (`server.ts:2508-2512`).
27. FACT — Storage rules are claims-first and never read email (`storage.rules:10-20`); `/avatars/**` is
    world-readable (`storage.rules:6`).
28. FACT — `/diagnostics` allows `create: if isAuth()` (`firestore.rules:459`) — any authenticated account can
    append rows to a collection the super-admin dashboard renders as system telemetry
    (`src/pages/app/SuperAdminDashboard.tsx:77-84`).
29. FACT — `/ai_configurations/{docId}` allows `write` for **any** `tenant_admin` claim with no tenant binding
    (`firestore.rules:403-406`), i.e. a tenant_admin may overwrite platform-wide AI configuration documents.
30. FACT — `/verified_locations/{id}` is `read: if true` (public) while `/erfs` and `/source_catalog` require
    `isAuth()` (`firestore.rules:368,354,361`).
31. FACT — `hasPermission()` normalizes roles by `toLowerCase().replace('_','')` (`AuthContext.tsx:409`), so
    `tenant_admin`→`tenantadmin` matches `ROLE_PERMISSIONS`, but `standard_user`→`standarduser` matches
    **nothing** — canonical tier-3 users resolve to an empty permission set (INFERRED from
    `AuthContext.tsx:89-94` + `:412`). Conversely `viewer`/`editor` keys exist but no mint path produces them.
32. FACT — `ROLE_PERMISSIONS` vocabulary (`viewer`/`editor`/`tenantadmin`/`superadmin`) never appears in
    `firestore.rules` or in any server allowlist (`server.ts:3317,3378,7000,7258,7769`) — the client matrix and
    the server/rule vocabulary are disjoint sets.
33. FACT — `hasPermission` is only consumed by `RBACGuard`'s `permission` prop, and no call site passes
    `permission=` (FACT — grep, section I-8/I-6) → the entire client permission matrix is unwired.
34. FACT — `checkIsSuperAdmin` in `src/lib/safeFirestore.ts:200-220` (reads `localStorage` cached claims +
    `isAdminEmail`) has **zero call sites** (FACT: grep for `checkIsSuperAdmin` → definition only) → dead code
    that would be spoofable via `localStorage['capewise_cached_claims']` if wired.
35. FACT — `src/lib/onboarding.ts:64` `provisionUserTenant` has **zero call sites** (FACT: grep
    `provisionUserTenant` → definition + its own header). It writes `roles:[role]`, `role`, `tenantId`
    client-side, which `isSelfEscalatingCreate` blocks for any non-null tenant
    (`firestore.rules:182-183`) — i.e. a dead path that could only ever succeed for super_admin.
36. FACT — `src/lib/tenancy.ts` header claims "Static tenancy model… DEPENDENCIES: None (no imports)" and key
    elements `permissionHas, roleHasPermission, permissionsToFlags, tenantHasPermission`; the file actually
    imports Firestore and exports none of those names (FACT: `src/lib/tenancy.ts:40-45` vs header `:20-25`).
37. FACT — The `PermissionFlags` bitmask (`src/lib/tenancy.ts:57-88`) is not consumed anywhere outside its own
    module (FACT: grep `PermissionFlags|permissionsMask|calculatePermissionsMask` outside `lib/tenancy.ts` →
    zero), so role→permission resolution is display metadata only.
38. FACT — Impersonation audit is unreadable: `impersonation_logs` has no rule, and
    `ImpersonationLogsPage.fetchLogs` catches the failure and renders two **fabricated** log rows with invented
    admin/target emails and `mode:'read-only'` (`src/pages/app/ImpersonationLogsPage.tsx:61-76`).
39. FACT — `TenantsPage.fetchTenants` likewise substitutes three fabricated tenant rows with real-looking org
    names/emails (`src/pages/app/TenantsPage.tsx:95-102`), and `SuperAdminDashboard.fetchLogs` substitutes
    fabricated diagnostics including a fake successful `/api/impersonate` entry
    (`src/pages/app/SuperAdminDashboard.tsx:88-94`).
40. FACT — `OnboardPage` injects fake error states onto two hardcoded tenants so the UI displays
    "Access Denied (403)" badges that no server ever produced
    (`src/pages/auth/OnboardPage.tsx:287-303,318-335` → badge at `:677-681`), while `POST /api/onboard`
    accepts those same tenantIds (FACT 13).
41. FACT — Admin routes lack a route-level role guard; `RequireAuth`+`TenantAuthGuard` is the only route
    protection (`src/App.tsx:226-235`), and per-page enforcement is inconsistent: `SuperAdminAuditDashboard.tsx:100`,
    `UserAuthSqlMismatchPanel.tsx:188`, `SoftDeleteManager.tsx:180` render `null` for non-super;
    `SuperAdminDashboard` (`:74-75,114`) and `TenantsPage` (`:81-82`) render the full page shell and only skip
    the fetch; `SuperAdminRolesPage.tsx` and `TenantPermissionsPage.tsx` contain **no** role check at all and
    render static role/permission catalogs to any authenticated user.
42. FACT — `TenantPermissionsPage` renders every permission with a green check regardless of state
    (`src/pages/app/TenantPermissionsPage.tsx:88-90`) and mentions a "Spark Enterprise" subscription tier
    (`:102`) that has no counterpart in code (FACT: no subscription/tier model found in the auth surface).
43. FACT — `TenantRoleEditPage.handleSave` gates on `profile?.role !== 'owner'`
    (`src/pages/app/TenantRoleEditPage.tsx:136`) and `TenantUserRolePage.handleSave` on
    `profile?.role !== 'owner' && profile?.role !== 'admin'` (`:97`); `owner`/`admin` are not the values
    `firestore.rules`/claims use for tenant authority (`tenant_admin`, `firestore.rules:107-116`), so the UI
    gate and the rule gate disagree in both directions.
44. FACT — `/api/add-member` and `/api/admin/sync-user-roles` accept `owner` and `superadmin` in their
    `ASSIGNABLE_ROLES` (`server.ts:7258,7769`) while `/api/onboard`, `/api/admin/create-user`,
    `/api/admin/invite`, `/api/admin/bootstrap` accept only the three canonical roles
    (`server.ts:6999,3317,3378,2872`) — four different allowlists.
45. FACT — `/api/add-member` creates Auth accounts with a random password and `emailVerified:false`, then
    writes `users` + `user_profiles` mirrors and claims (`server.ts:7266-7294`), and correctly refuses
    non-super assignment of `super_admin` (7262-7264) and cross-tenant writes (7251-7253).
46. FACT — `/api/user/permissions` writes `users/{uid}.crudPermissions` after a tenant check
    (`server.ts:7366-7385`); `crudPermissions` is **not** read by `resolveRequesterIdentity`,
    `firestore.rules`, or `hasPermission` — so granted dataset permissions have no enforcement consumer
    (INFERRED: grep `crudPermissions` → `server.ts:7371`, `src/lib/tenancy.ts:227,263`,
    `src/pages/app/TenantUserRolePage.tsx:79,110`).
47. FACT — Azure SAS mints are uid-confined (`server.ts:5531-5538`, applied at 5562 and 5607) with
    15-minute expiry and `cw`/`r` permission split (`server.ts:5572-5575`).
48. FACT — The quality/guardrail test suite is source-shape assertion, not behaviour: 17 `test(...)` cases in
    `scripts/security-guardrails.test.ts:163-583` (regex/string presence in `server.ts`, `firestore.rules`,
    client files), 10 unit cases in `scripts/auth-guard.test.ts:147-239` (real `createRequireAuth`/
    `createRequireRole` behaviour with injected deps), and `scripts/test_security_tenant_isolation.ts` +
    `src/services/planning/capewise-quality.regression.test.ts:905` assert only that handler bodies *contain*
    specific strings.
49. FACT — `scripts/security-guardrails.test.ts:469-483` ("role assignment is allowlisted and cannot be
    escalated by a tenant admin") covers exactly `['/api/add-member','/api/admin/create-user','/api/admin/invite']`
    — `/api/onboard` is **not** in that list; `scripts/test_security_tenant_isolation.ts:143-148` checks only
    that `/api/onboard` contains `ASSIGNABLE_ROLES.includes(role)` and the super_admin 403 string. No test
    covers tenant-membership validation on `/api/onboard` (FACT — grep for `api/onboard` across tests).
50. FACT — `runAuthDiagnostics()` is called on every credential sign-in attempt
    (`src/pages/SignInPage.tsx:153`) and fetches `/api/admin/auth-diagnostics` with **no** Authorization
    header (`src/utils/authDiagnostics.ts:49`), so it always 401s under `adminRequireRole`; the rejection is
    swallowed by `.catch(() => {})`.
51. FACT — `SignInPage` writes `auth.tenantId = tenantId` from a URL query parameter
    (`src/pages/SignInPage.tsx:102-107`); nothing in `src/` or `server.ts` ever reads `auth.tenantId`
    (FACT: grep `auth.tenantId` → only the two write lines) → dead assignment, but it is a URL-controlled
    value landing on the Auth object.
52. FACT — `SignUpPage` header claims it "captures tenant context (creating or joining a tenant)" and serves
    route `'/signup'`; the component collects only email/password/confirmPassword
    (`src/pages/SignUpPage.tsx:157-208`) and the live route is `/sign-up` with `/signup` as a redirect
    (`src/App.tsx:210-211`).
53. FACT — `ensureUserDocuments(user)` is invoked on sign-up and password sign-in
    (`AuthContext.tsx:340,352`) and inside Google sign-in (`src/lib/firebase.ts:284`), creating `users/{uid}`,
    `user_profiles/{uid}`, `layer_preferences/{uid}` with `defaultProfileFor`/`defaultUserMirrorFor`
    (`firebase.ts:298-354`) — errors are only `console.warn`-level (`firebase.ts:352`).
54. FACT — On logout the app clears all map local state and purges the legacy dev-session key
    (`AuthContext.tsx:358-373`), and `Zustand` `setAuth` holds the user in memory only — no user/session
    persistence in the store (`src/store/appStore.ts:74-96`).
55. FACT — `firestore.rules` and `storage.rules` are the deployed rule files (`firebase.json` →
    `firestore.rules: "firestore.rules"`, `storage.rules: "storage.rules"`), and the emulator DB is
    `(default)` with `singleProjectMode: true`.
56. FACT — A second, **stale** copy of the security rules exists on disk at
    `.qoder/worktrees/app-map-qa-verify/firestore.rules`, and it predates the P0 anti-escalation fix: its
    `/users` and `/user_profiles` create rules are bare `allow create: if isOwner(uid) && isRequestUidMatch();`
    (lines 156, 169). `.qoder/` is gitignored (`.gitignore:62`) and is listed as a retired directory that must
    never exist (AGENTS.md §16).

---

## Partially Implemented / Stubs

- **`ROLE_PERMISSIONS` matrix — unwired.** Keys `viewer`/`editor`/`tenantadmin`/`superadmin`
  (`AuthContext.tsx:89-94`); `hasPermission` consumed only by `RBACGuard`'s `permission` prop; no call site
  passes `permission=`. `standard_user`/`standarduser` has no entry at all.
- **`safeFirestore.checkIsSuperAdmin` — dead function** (`src/lib/safeFirestore.ts:200-220`).
- **`src/lib/onboarding.ts:provisionUserTenant` — dead export** (zero call sites).
- **`src/lib/tenancy.ts` bitmask system (`PermissionFlags`, `calculatePermissionsMask`, `hasPermission(mask)`) —
  dead** (zero external consumers).
- **`createTenant` / `addMemberToTenant` / `updateMemberRole` / `removeMemberFromTenant` (`src/lib/tenancy.ts:140-281`)
  — client-direct writes that `firestore.rules` rejects for anyone but a claims super_admin**
  (`firestore.rules:205-210,218-223,241`); the parallel server endpoints (`/api/add-member`,
  `/api/admin/create-user`) are the working path. `addMemberToTenant` additionally creates `users/{autoId}`
  with `uid == autoId` (`tenancy.ts:220-230`), which contradicts the `/users/{uid}` keyed-by-auth-uid model
  the rules and resolver assume (`firestore.rules:202-204`, `server.ts:452`).
- **`CreateUserModal` — non-functional**: reads the never-assigned `window.firebaseAuthToken`
  (`:90`); role select renders a `super_admin` option only when `isSuperAdmin` prop is true (`:207`), which the
  server would still reject for a non-super caller (`server.ts:3321`).
- **`SuperAdminRolesPage` + `TenantPermissionsPage` — static catalogs**, not wired to any live role/permission
  state (`SuperAdminRolesPage.tsx:41-70`, `TenantPermissionsPage.tsx:40-63`); their permission IDs
  (`read_map`, `manage_users`, `read:all_tenants`, `bypass:isolation`, …) match nothing in `ROLE_PERMISSIONS`
  (`maps:read:tenant`, `audit:write:tenant`, `*:*:*`) or in `AVAILABLE_PERMISSIONS`.
- **Impersonation audit read path — broken** (no rule for `impersonation_logs`; fabricated fallback rows
  render instead) (`ImpersonationLogsPage.tsx:61-76`).
- **`OnboardPage` "preferences" (basemap/zoom/ratesFramework) — accepted by the client, ignored by the server**
  (`OnboardPage.tsx:517-521` vs `server.ts:6988`).
- **`SignInPage` `?tenantId=` handling — write-only, no reader** (`:102-107`).
- **`/api/auth/dev-login` and `/api/auth/seed-if-empty` — exist but unregistered by default**
  (`server.ts:961,3225`), 404 unless `ALLOW_DEV_LOGIN`/`ALLOW_DEV_SEED` are set.
- **`auth/authDiagnostics` consumer is effectively a stub** (always 401, error swallowed).
- **`useProfile` header advertises 36 shared consumers and a "browseMode" toggle** — browseMode is
  localStorage-only (`capewise_browse_mode`, `useProfile.ts:203-216`) and affects only UI routing
  (`App.tsx:154`, `MapPage.tsx:3597`, `Map3DPage.tsx:124`).
- **Cloud Function `validateInviteCode` is exported** (`functions/src/index.ts:82`) and thus deployable, but the
  Express `/api/invite/validate` duplicate is what the page's own input field calls (`OnboardPage.tsx:360`) —
  two redemption paths, one page.

---

## Risks & Weaknesses

- **R-1 (CRITICAL) — Self-service tenant attachment + `tenant_admin` minting via `POST /api/onboard`.**
  Any authenticated caller may POST an arbitrary `tenantId` (+`tenantName`); the server validates only that the
  `role` is in `['standard_user','tenant_admin','super_admin']` and that non-supers cannot request
  `super_admin` (`server.ts:6999-7009`), then computes
  `targetRole = decodedToken.role || role || 'tenant_admin'` (`:7011`) and writes it into custom claims
  (`:7073-7074`). Consequences: (a) a freshly signed-up account has no `role` claim, so the **body's
  `tenant_admin` wins** — a self-escalation to a privileged role that `firestore.rules:113` treats as tenant
  authority (`isTenantAdmin`) for drawings/projects/roles/config/quota and `erfs`/`source_catalog`/
  `ai_configurations` writes; (b) an existing `standard_user` cannot upgrade its role but **can retarget its
  `tenantId` into any tenant** (including IDs harvested from `GET /api/workspaces`, FACT 16), after which
  `firestore.rules` `isTenantMember`/`isDocTenantMember` (`:118-126`) admit them to that tenant's data — the
  exact triangle AGENTS.md §6 declares mandatory (`firestore.rules` + `server.ts` + index agreement). No
  invitation, membership record, or tenant-existence check is consulted. INFERRED impact chain: FACT 13 + 14 + 16.
- **R-2 (HIGH) — Hardcoded backdoor invite codes** `[REDACTED invite code — live value remains in server.ts:7108-7136]` / `[REDACTED invite code — live value remains in server.ts:7108-7136]` auto-seeded on demand and
  minting `standard_user` / `tenant_admin` claims for `tenant_coct_statutory` / `tenant_primary`
  (`server.ts:7108-7136,7214-7215`). Also no expiry and no per-user uniqueness in this path.
- **R-3 (HIGH, closed by VQ-002) — `/api/admin/bootstrap` was unauthenticated and unrate-limited**, gated only by a shared-secret
  string compare, could create Auth users, mint `super_admin` claims, and returned a live password-reset link to
  the caller (`server.ts:2851-2912`). **Fixed by VQ-002:** `requireAuth()` + `adminRequireRole` +
  `adminBootstrapLimiter` now precede the secret check.
- **R-4 (HIGH) — authorization decided from a fabricated profile.** `useProfile` synthesizes a fallback profile
  with `tenantId:'tenant_companya'` and an email-derived `super_admin`/`tenant_admin` role after 2.5 s, on any
  listener error, or immediately in webdriver/Lighthouse contexts (`useProfile.ts:108-159`). `TenantAuthGuard`
  and ~20 UI gates consume it, so a slow/blocked network yields an admin-looking, tenant-resolved session
  client-side (`TenantAuthGuard.tsx:110-124`). Firestore/API still enforce claims (FACT 1-2), so this is a
  UI-state and phishing-surface risk rather than a direct data breach — INFERRED.
- **R-5 (HIGH) — email-based client privilege.** `isAdminEmail` with four hard-coded Gmail/local addresses
  compiled into the client bundle (`adminEmails.ts:29-37`) drives `AuthContext.isSuperAdmin()` (`:386`),
  `useProfile` auto-promotion (`:188-201`), `OnboardPage` super panel (`:564-565`), and `firebase.ts` default
  profile/mirror writes of `super_admin` (`:243,260`). This directly contradicts the rules header's "email is
  never an authorization signal" contract (`firestore.rules:61-67`) and AGENTS.md §6, and the guardrail test
  only checks `server.ts`/`firestore.rules` (`security-guardrails.test.ts:329,350`) — the client is unguarded.
- **R-6 (MEDIUM-HIGH) — audit trail is unreliable and partly fictional.** `impersonation_logs` is unreadable
  (no rule) and its UI substitutes invented rows (`ImpersonationLogsPage.tsx:61-76`); the browser-side audit
  path POSTs to `/api/admin/audit-log` and throws on failure (`AuditService.ts:72-100`), and client creates on
  `tenants/{t}/auditLogs` are now denied (`firestore.rules:296-300`). At the 2026-10-07 audit this path required
  `super_admin` claims to write at all (`firestore.rules:194`) and swallowed failures (`AuditService.ts:131`), and
  every row's origin was the hardcoded `'127.0.0.1'` (`AuditService.ts:102`).
- **R-7 (MEDIUM) — admin surfaces are reachable by any authenticated user** because routes carry no role guard
  (FACT 41); three of five super-admin pages render real shells to `standard_user`, and two contain no role
  check at all. Combined with R-8 this is a class of "authorization enforced only client-side".
- **R-8 (MEDIUM) — client-only enforcement inventory**: role-change authorization
  (`TenantUserRolePage.tsx:97`), custom-role edit authorization ("owner only", `TenantRoleEditPage.tsx:136`),
  "cannot delete the owner role" (`tenancy.ts:133`), "system roles not editable" (`TenantRoleEditPage.tsx:111`),
  duplicate tenant name/ID validation (`OnboardPage.tsx:477-495` — client-only uniqueness), tenant-switch
  eligibility (`TenantSwitcher.tsx:140-207`), `capewise_force_bypass_errors` (`TenantAuthGuard.tsx:106-112`),
  impersonation read-only lock (`ImpersonationContext.tsx:88`), and every `browseMode`/admin-gated route.
- **R-9 (MEDIUM) — header-controlled tenancy outside the claims triangle.** `x-tenant-id` overrides the
  claim-derived tenant in the two `/api/places/*` routes even with a valid Bearer (FACT 26), and planning
  routes fall back to the header when the verified caller has no `tenantId` claim (FACT 25). CORS explicitly
  allows these headers (`server.ts:631`).
- **R-10 (MEDIUM) — rules gaps that outlive the P0 fix**: `roles[]` array not pinned on self-update
  (FACT 11) — inert only because nothing reads it; `/ai_configurations` writable by any tenant_admin globally
  (FACT 29); `/diagnostics` creatable by any authenticated user (FACT 28); `/verified_locations` public read
  (FACT 30).
- **R-11 (MEDIUM) — four divergent role allowlists** (FACT 44) plus a fifth client-side vocabulary
  (`admin`/`owner`/`analyst`/`viewer`/`editor`) (FACT I-2) means a role string valid at one entry point is
  rejected at another; `/api/admin/sync-user-roles` accepts `owner`/`superadmin` claims that
  `firestore.rules:163` then treats as privileged while `server.ts:7809` assigns a default tenant
  `tenant_companya` to any non-super role.
- **R-12 (MEDIUM) — 7-day token/session hygiene facts worth noting**: custom-token sign-ins are full session
  swaps (`signInWithCustomToken` at 5 call sites), so impersonation/tenant-switch each replace the whole
  Firebase session; `stopImpersonationHandler` mints a bare `createCustomToken(adminUid)` (`server.ts:7409`)
  relying on stored claims being correct, and no revocation happens if an admin abandons an impersonated
  session mid-flight (`revokeRefreshTokens` is only called by `/api/admin/force-password-reset`, `:3446`).
- **R-13 (LOW-MED) — mass-mutation endpoint**: `/api/admin/sync-user-roles` with no `targetUid` rewrites
  claims for up to 1000 accounts in one request, serially, with no confirmation or audit record
  (`server.ts:7786-7847`).
- **R-14 (LOW-MED) — Google OAuth scope sprawl**: 15 broad Workspace scopes including `gmail.send`,
  `drive.file`, `chat.messages`, `contacts.readonly` requested at sign-in (`firebase.ts:176-190`) while only
  identity is needed for auth — a consent-blowup and third-party-token-surface risk (the access token is held
  in a module variable, `firebase.ts:195-203`).
- **R-15 (LOW) — stale/duplicate rule artifact** at `.qoder/worktrees/app-map-qa-verify/firestore.rules`
  (FACT 56) contains the pre-fix, escalation-permissive rules; any tooling that deploys from the wrong path
  would silently re-open the P0 hole the guardrail test guards (`security-guardrails.test.ts:378-417`).
- **R-16 (LOW) — no `auth/already-initialised` guard** around `initializeAuth` (`firebase.ts:100-103`) while
  the sibling Firestore singleton is defensively guarded (`firebase.ts:135-153`).

---

## Doc-vs-Reality Divergences

| Claim (source) | Reality (code) |
|---|---|
| AGENTS.md §6: three-tier model `super_admin`/`tenant_admin`/`standard_user` with "no write-escalation of own roles" | Code carries ≥11 role strings and 4 allowlists (I-2, FACT 44); `POST /api/onboard` self-mints `tenant_admin` (R-1); `useProfile` auto-promotes by email (FACT 9) |
| AGENTS.md §6 "claims first, profile second" | Server does this (`server.ts:394-478`); the **client** inverts it — `useProfile` role comes from the profile/fallback, `AuthContext.isSuperAdmin` consults email (`AuthContext.tsx:386`) |
| `.env.example:64` "Server reads `ADMIN_EMAILS` in server.ts" and `adminEmails.ts:10-12` same claim | `ADMIN_EMAILS` appears **only** in `.env.example:66` — zero occurrences in `server.ts` (FACT: Grep); `security-guardrails.test.ts:339-346` actively forbids it. Phantom env var + stale header |
| `firestore.rules:35-44` header "P1 TRUST (2026-09-03): deals tightening posted as comment-only suggestion; enforcement unchanged" | `/deals` create/update **is** tightened in the same file (`:325-330`) with a 2026-09-04 note (`:47-51`) — the header contradicts itself |
| `SignUpPage.tsx:5-13` header "captures tenant context (creating or joining a tenant)… route '/signup'" | No tenant fields (157-208); route is `/sign-up` (`App.tsx:210`) |
| `OnboardPage.tsx:5-28` header "detects an invite token… `@/lib/firebaseAi`… DEPENDENCIES: `@/lib/auth (signInWithCustomToken, runFirestoreDiagnostics)`, `@/contexts/AuthContext (refreshUser)`" | No `@/lib/auth` module exists; `refreshUser` is not part of `AuthContextType` (`AuthContext.tsx:73-87`); imports are `firebase/auth` + `@/utils/firestoreDiagnostics` (`:49-50`) |
| `tenancy.ts:5-25` header "Static tenancy model… DEPENDENCIES: None" + exports `permissionHas`/`roleHasPermission`/`permissionsToFlags`/`tenantHasPermission` | Firestore-backed async library; none of those exports exist (`:40-281`) |
| `useProfile.ts:41` "2026-09-07: Updated defaultZoom from 12 to 14" | `useProfile.ts:116` is 14, but `/api/onboard` (`server.ts:7050`), `/api/invite/validate` (`:7186`) and `/api/auth/seed-if-empty` (`:3281`) all write `defaultZoom: 12` |
| `onboarding.ts:31` "defaultZoom 14" | matches `onboarding.ts:100` but that file is dead (FACT 35) |
| `AuthContext.tsx:8-16` header "tracks custom tenant claims… retries claims resolution on login" | Accurate, but the header omits that it also synthesizes claims from Firestore and grafts them onto the `User` object (FACT 3) |
| `App.tsx:56` "decoupled /app/map from TenantAuthGuard for public-first guest map access per Decision D-01" | True (`App.tsx:223`) — but `/app/map` is likewise outside `RequireAuth`, so an unauthenticated session renders the map page (only `MapPage.tsx:3597` browse-mode branch) |
| `ImpersonationContext.tsx:5-13` "enforces read-only mode and writes audit log entries" | Read-only is a client boolean (FACT 20); audit writes now POST to `/api/admin/audit-log` and throw on failure (R-6) |
| `adminEmails.ts:6-12` "Single source of truth for the platform super-admin allow-list" | `server.ts:2921-2925` hard-codes a *different* email/uid fixture list; `useProfile.ts:108` adds `admin@companya.com` as a special case outside the allow-list |
| AGENTS.md §12 "no second server" / docs' claims about deployed rules | `firebase.json` deploys `firestore.rules`+`storage.rules`, but a stale second rules copy is on disk (FACT 56) — deployment source-of-truth ambiguity |
| `SuperAdminRolesPage.tsx:46-47` asserts super_admin permissions include `write:all_tenants`, `bypass:isolation` | No code enforces these tokens anywhere (FACT 33) |
| `TenantPermissionsPage.tsx:102` "permissions are hard-coded to your subscription tier (Spark Enterprise)" | No subscription/tier model exists in the auth surface |
| `PricingSection.tsx:123` "Custom SSO (SAML / Okta)" | No SAML/OIDC provider code exists (I-1) |

---

## Open Questions

1. Which Auth providers are *enabled* in Firebase project `capewise-fd-dev` (Password, Google, email-link,
   anonymous, phone)? Console state is not in the repo — TBD.
2. Is `firestore.rules` actually the deployed version on `(default)` DB, and is the emulator-only `(default)`
   config identical to production? Repo shows the source file only — TBD.
3. Was R-1 (`/api/onboard` tenant retargeting) an intended "join by self-declaration" product decision, or a
   defect? No spec/doc in this domain asserts either way; AGENTS.md §6 implies it is a defect.
4. Which invite path is authoritative — Express `/api/invite/validate` or Callable `validateInviteCode`?
   The Callable is exported (`functions/src/index.ts:82`) — TBD whether `functions` is deployed at all.
5. Does any external consumer (mobile/BI/MCP server `bin/capewise-mcp.ts`) rely on the unpinned `roles`
   array or `crudPermissions` fields? No in-repo reader found — TBD.
6. Should `owner`/`admin`/`analyst`/`viewer`/`editor` be treated as first-class roles or removed? They are
   referenced by UI gates (FACT 43) but never minted by any claim-writing endpoint — TBD product intent.
7. Is `ADMIN_BOOTSTRAP_SECRET` provisioned anywhere in the live deployment? If unset, the route 503s
   (`server.ts:2859-2861`) — effectively disabled; if set, R-3 stands. Not determinable from repo — TBD.
8. Is `impersonation_logs` intended to be admin-readable? Adding a `match /impersonation_logs/{id} { allow
   read: if isSuperAdmin(); }` block would fix the fabricated-fallback UI (R-6); currently no rule exists.
9. Does the industrial-band/tariff question noted in AGENTS.md §15 interact with role scoping
   (`ratesFramework` in `OnboardPage.tsx:167`)? The value is dropped server-side, so no — but the field's
   intended owner is TBD.
