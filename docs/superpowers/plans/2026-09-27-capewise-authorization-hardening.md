# Implementation Plan — CapeWise Authorization Hardening & Role Consolidation

**Date:** 2026-09-27
**Branch:** `feat/map-canvas-p0-recovery` (renamed mid-flight by concurrent frontend work; never commit to `master`)
**Tracking issue:** https://github.com/220631948/capewise/issues/204
**Status:** Approved & mostly applied (2026-09-27/28). Phase 0 Track B (1f6e009 + ffe2169), Phase 4 (53acbcb), Phase 3 (2a5e70e), Phase 1 (51b23c5) and Phase 2 route families 1–4 (c7c0316, b6590b2, a9942e4, 0cf9dfa, dca05b5) implemented; guardrails suite also hardened by 90d283a (Firestore profile self-escalation block, 16 tests). Phase 2 family 5 (analytics/misc) surveyed — remaining inline verify sites are hybrid/action-scoped and out of scope (see Phase 2 note). Phase 5 pending; Track A human-only items pending. No `dev-login` incident has been reported to the maintainer yet; see §2.4.
**Related PRs:** #182 (single-route fix, `NEEDS_FIX`), #199 (security, ordering conflict), #203 (**reject** — mis-locates the `dev-login` finding)

> **Lead finding.** While verifying `#203`, the review established that `/api/dev-login` is an **unauthenticated `super_admin` bypass live in production** — it has no `NODE_ENV` guard and no auth middleware. This supersedes the earlier "gated, launch-coupled" assessment recorded in `#182`'s review comment and in issue #204. See §2.4 for the line-level evidence.

---

## 1. Goal

Make Firebase **custom claims the single source of authorization truth** on the Express API, remove hardcoded-identity escalation and committed plaintext credentials, and collapse ~25 drifting inline `verifyIdToken` checks behind one auditable guard.

This brings the API in line with `AGENTS.md` §3 (three documented roles, tenant confinement, no role write-escalation).

---

## 2. Current state (verified against `origin/master`, 2026-09-27)

### 2.1 Email-keyed role elevation — 9 sites in `server.ts`

| Line | Effect |
|------|--------|
| 2601 | `email === 'fdavids0214@gmail.com' \|\| 'fdavids02147@gmail.com'` → `super_admin` |
| 2748–2750 | `defaultRole` / `defaultTenant` derived from `authUser.email` |
| 4871 | `isSuper` also true on `email === 'fdavids0214@gmail.com'` |
| 7168, 7248, 7288, 7512, 7636 | further email-keyed `super_admin` grants |
| 7673–7674 | role assigned from email during user lookup |

Literal blast radius across tracked files: `fdavids0214@gmail.com` **46 files**, `admin@companya.com` **77**, `fdavids02147@gmail.com` **7**.

### 2.2 Committed plaintext credentials and UIDs

The same three credential pairs are hardcoded in **both** server and client source, and also in the shipped SPA bundle.

Seeded identities (all three are valid logins, not fixtures):

| Email | Password | UID | Role | Tenant |
|-------|----------|-----|------|--------|
| `fdavids0214@gmail.com` | `CapeWise_Admin_2026!` | `o2U7PpFq2ofuPvVXNtxF9foxZdw1` | `super_admin` | none (global) |
| `admin@companya.com` | `TenantAdmin_2026!` | `eKcr8xABVOR2STqPaptsMP3nAUZ2` | `tenant_admin` | `tenant_companya` |
| `user@companya.com` | `StandardUser_2026!` | `JknQAR4KwQat2hHELdVoMrUs6rk2` | `standard_user` | `tenant_companya` |

Occurrences (tracked files):

- `server.ts` L662–664 — the array `devLoginHandler` matches against.
- `server.ts` L2590–2592 — the same three records repeated in a provisioning path.
- **`src/pages/SignInPage.tsx` L407, L417, L427 — hardcoded in the client bundle. This is public to every visitor, not merely to repo readers. See §2.6.**
- `scripts/emulator-seed.mjs` L68/L77/L86, `scripts/seed.ts` L173–175, `scripts/seed-auth-emulator.mjs` L14–16, `scripts/verify-all-flows.ts` L107/L132, `scripts/console-capture.mjs` L34, `scripts/run-lighthouse.mjs` L85, `src/server/functions/seedDatabase.ts` L84–86.
- `qa_artifacts/01-bootstrap.md` L20–22, plus `.playwright-mcp/*.yml` and `.ai-memory/*.md` captures.

### 2.6 CRITICAL — the SPA ships a one-click SuperAdmin login button

This is the highest-severity finding in the audit, and it was missed by the original audit entirely.

- `src/App.tsx` L204 registers `/sign-in` as a **public, unauthenticated route**.
- `src/pages/SignInPage.tsx` L391–431 renders an unconditional "Demo Auth" panel. There is **no** `import.meta.env`, `NODE_ENV`, or feature-flag guard anywhere in the file — verified by grep.
- Three buttons call `handleDevAuth(email, password)` with the plaintext password as a literal argument (L407, L417, L427), so the `super_admin` credential is embedded in the **shipped JavaScript bundle**.
- `handleDevAuth` (L140–177) POSTs those credentials to `/api/auth/dev-login`, calls `signInWithCustomToken` on success, then `navigate('/app/map')`.

**Complete attack chain, no credentials and no repo access required:**

1. Anonymous visitor opens `/sign-in` on the deployed site.
2. Clicks **"SuperAdmin"**.
3. `POST /api/auth/dev-login` matches the committed literal in `server.ts` L667.
4. Handler mints a `super_admin` custom token (L695) and force-writes `users/{uid}` and `user_profiles/{uid}` with `role: 'super_admin'`, `isSuperAdmin: true` via `merge: true` (L674–689) — so it also repairs any tampering with those docs.
5. `signInWithCustomToken` establishes a full `super_admin` session and lands on the map.

Note also L162–170: even if `customToken` were `null`, the presence of `data.devUser` alone sets local app state and navigates onward. The session shell does not depend on token minting succeeding.

### 2.7 Password rotation alone does NOT close the bypass

Correcting an earlier assessment in this plan: rotating the Firebase Auth passwords is **necessary but not sufficient**.

The handler never authenticates against Firebase Auth. L667 matches the request against an in-source array, and L695 calls `createCustomToken(uid, claims)` — neither reads the real account password. Changing the password in the Firebase console leaves both the source literal and the shipped-bundle literal intact, so the bypass continues to work unchanged.

Effective remediation requires a code change **and a deploy**:

- remove the "Demo Auth" panel from `SignInPage.tsx` (closes the public client-side path), and
- gate or delete the `dev-login` route (closes the server path).

Rotation remains worth doing, as defence in depth and to invalidate the credential for any other consumer, but it must not be treated as the fix.

### 2.3 No shared guard

`verifyIdToken` is inlined in ~25 route handlers. Role checks drift between `super_admin`, `superadmin`, and `isSuperAdmin`. One handler additionally performs a redundant `adminApp.auth().getUser(uid)` round-trip to read claims that `verifyIdToken` already returns.

### 2.4 CRITICAL — `dev-login` is completely unguarded (live auth bypass)

`/api/auth/dev-login` and `/api/dev-login` mint real `super_admin` custom tokens from committed plaintext credentials. **There is no `NODE_ENV` check anywhere in the handler or its route registration.** The remediation claimed by `docs/security/24-hour-architectural-security-audit.md` CRIT-01 was never applied.

Verified line evidence in `server.ts`:

- `devLoginHandler` is defined at L650; its body (L650–716) contains **no** `NODE_ENV` guard — it destructures `{ email, password }` at L652 and matches hardcoded credentials at L661–670.
- Routes register **unconditionally** at L718–719, with no surrounding `if`.
- The only `app.use('/api', …)` middleware is CORS at L388 — there is **no** global auth middleware, so nothing intercepts these routes.
- Every `NODE_ENV` reference in the file is L3, L209, L645, L4499 (MCP `authenticateMcp` only), L5491–5492, and L7508 (Vite dev-middleware switch only). None gate `dev-login`.
- The L1–4 `__filename.endsWith('.cjs')` → `NODE_ENV = 'production'` block is irrelevant because the handler never reads `NODE_ENV`.
- No rate limiter is applied to `dev-login`. (By contrast, `impersonate` at L7504 *does* require a verified Bearer ID token.)

**Impact:** `POST /api/dev-login` with the committed `super_admin` pair returns a Firebase custom token carrying `super_admin` claims in **any** deployment, including the documented `dist/server.cjs` Azure App Service production host. The handler also force-writes `users/{uid}` and `user_profiles/{uid}` with `merge: true` (L674–689), so `role` and `tenantId` are overwritten. Because the credentials are committed in source **and shipped in the client bundle** (§2.6), this is unauthenticated `super_admin` account takeover reachable in one click from the public sign-in page.

**Note on PR #203:** it must be rejected. It rewrites the audit doc's `dev-login` line reference to L770–776 — a different handler (`/api/recompute-tiles`) — which papers over the fact that the remediation was never applied. Its other line numbers are wrong too: `process-geojson` is L722 (claimed 779), `recompute-tiles` is L765 (claimed 820), `/api/seed` is L4575 (claimed 4857).

### 2.5 Scoping — severity of the role-elevation defects

The *other* email-keyed elevation sites (including the `impersonate` handler at L7448–7450) authenticate the caller first, so they are privilege-escalation and audit-integrity defects rather than unauthenticated entry. They remain in scope for Phases 1–3.

The `dev-login` route is categorically more severe: it performs no authentication at all, and is the only finding here that grants `super_admin` to a caller who supplies nothing but a credential pair that ships in the repository.

---

## 3. Invariants

1. **Custom claims are the only authority.** No authorization branch may reference an email, UID, or name literal.
2. **Fail closed.** Absent, malformed, or unrecognised role → `403`. Absent/invalid token → `401`.
3. **One encoding.** Only `super_admin`, `tenant_admin`, `standard_user` (`AGENTS.md` §3).
4. **No Admin SDK round-trip for claims.** `verifyIdToken` output is authoritative.
5. **Tenant confinement preserved.** A `tenant_admin` may only act within `decoded.tenantId`; `super_admin` is domain-global.
6. **`dev-login` off unless explicitly enabled**, defaulting to disabled.
7. No credential literal in tracked source; missing config fails closed.

---

## 4. Phased execution [IN PROGRESS — Phase 0 Track B, Phase 4, Phase 3 and Phase 1 implemented; Track A, Phases 2, 5 pending]

Each phase is a separate PR, independently reviewable and revertible. Phase 0 is split into Track A (operational, no code) and Track B (a single self-contained code PR) because the `dev-login` bypass must be closed without waiting on the guard refactor.

### Phase 0 — Containment (do first; this is the live hole) [IMPLEMENTED 2026-09-27 (Track B); PENDING (Track A)]

**Track A — operational, no code:** [PENDING]

- [ ] Rotate all three committed passwords in Firebase Auth (`CapeWise_Admin_2026!`, `TenantAdmin_2026!`, `StandardUser_2026!`) as defence in depth. **This does not close the bypass on its own** — see §2.7 — so do not treat it as the fix.
- [ ] Confirm whether the repository has ever been public; if so, plan history purge for the credential literals and the personal email addresses.
- [ ] Treat the affected UIDs as compromised: review recent sign-in and role-change activity for `o2U7PpFq2ofuPvVXNtxF9foxZdw1`, `eKcr8xABVOR2STqPaptsMP3nAUZ2`, `JknQAR4KwQat2hHELdVoMrUs6rk2`, and check Firestore `users/` and `user_profiles/` for unexpected admin records or `isSuperAdmin: true` entries on accounts that should not hold it.

**Track B — code, ship as its own PR ahead of every other phase:** [IMPLEMENTED 2026-09-27]

- [ ] **Remove the "Demo Auth" panel from `src/pages/SignInPage.tsx` (L391–431) and the `handleDevAuth` helper.** This is the public, one-click path and is the single highest-value change. Verify the removal is not gated behind a flag that is on in production.
- [ ] Gate route registration on an explicit `ALLOW_DEV_LOGIN === 'true'`, default disabled, independent of `NODE_ENV` and the bundle filename. Unset → do not register the routes at all (fail closed at registration, not inside the handler).
- [ ] Apply a rate limiter to the route while it exists, so an opt-in dev login is not a brute-force target.
- [ ] Emit a loud startup log when the flag is enabled, naming the flag and the fact that the route is reachable.
- [ ] Add a regression test asserting (a) the sign-in page renders no demo-credential control, and (b) the route is absent when the flag is unset — under `NODE_ENV=production`, under a `.cjs`-style launch, and under plain `tsx`.

*Rationale: this is a verified unauthenticated `super_admin` bypass reachable in one click from the public sign-in page, not a hardening task. Note that both the client and server halves must be fixed in the same deploy — patching only the server leaves the credential in the shipped bundle, and patching only the client leaves the route open to a direct `POST`. Track B is intentionally independent of Phases 1–4 so it can be merged and reverted on its own.*

### Phase 1 — Shared guard [IMPLEMENTED 2026-09-27 (51b23c5) — design decision: guard wraps the resolver. `requireAuth`/`requireRole` in `src/server/authGuard.ts` delegate to the injected claims-first resolver (`resolveRequesterIdentity`, wired at Phase 2 adoption), so there is no parallel authorization path. 401 missing/invalid Bearer, 403 role outside allow-list, verified `isSuperAdmin` bypass, `req.auth` attached for tenant checks. Zero routes adopt it yet (trivially revertible, per plan); 10 unit cases in `scripts/auth-guard.test.ts`, test:security 26/26, tsc/eslint/build green]

Add `requireAuth` / `requireRole` middleware:

- Extract the `Bearer` token; missing → `401`.
- `verifyIdToken`; throw → `401`.
- Read **only** `decoded.role`; not in the allowed set → `403`.
- Attach the decoded token to the request for downstream tenant checks.
- Export a typed `AuthedRequest` so handlers get the token without re-parsing.

Explicitly **not** in scope here: touching the 25 call sites. Phase 1 lands the guard and its unit tests, adopted by zero routes, so it is trivially revertible.

### Phase 2 — Migrate call sites in route families [IMPLEMENTED 2026-09-27/28 — resolver (2a5e70e) resolves identity from verified claims; guard adopted in family batches: seed/provisioning (a9942e4), admin remainder + self-service (c7c0316, b6590b2), tenant/impersonation (0cf9dfa), proxy/import (dca05b5). Gates green at each commit: tsc/eslint/test:security 27/27/build/gitleaks. Family 5 (analytics/misc) surveyed and intentionally NOT migrated: `/api/gemini` token gate is action-scoped (`areaSummary` only), places nearbySearch/details verify optionally for tenant cache scoping, `authenticateMcp` is API-key/Bearer hybrid, `resolvePlanningTenant` is a dev-header/Bearer hybrid helper fail-closed in production, and `/api/analytics/*` + `/api/agent/run|stream` have no inline verify at all — migrating any of these to `requireAuth()` would be a behaviour change, violating the family guardrail. Express 5 note: routes with `:param` + strict-string use need `String(req.params.x)` coercion when `requireAuth()` is inserted (typed `RequestHandler` params fall back to `ParamsDictionary` = `string | string[]`)]

Order by blast radius, one PR per family, each replacing inline checks with the guard:

1. Seeding / provisioning (`/api/auth/seed-if-empty`, former `/api/seed*` — the latter's only UI caller, the Seed Sample Org button, was removed in `90e7e28`; nothing left to migrate there) — **done (a9942e4)**
2. User & role administration (`/api/admin/*`, role assignment) — **done (c7c0316, b6590b2)**
3. Tenant management & impersonation — **done (0cf9dfa)**
4. Proxy / import routes (`/api/process-geojson`, layer writes, azure SAS/blob, property-notes/field-observations/property-leads POST, `/api/workspaces`) — preserve the existing tenant-ownership check via the attached token — **done (dca05b5)**
5. Analytics / BigQuery routes — **surveyed, out of scope (see header note)**

Guardrails: no behaviour change beyond the authorization source; each PR must keep the route's existing 401/403 semantics unless a stricter check is the explicit point of the PR.

### Phase 3 — Remove email-keyed elevation [IMPLEMENTED 2026-09-27 (2a5e70e); verified — all 9 §2.1 sites removed, `isSuper` derives only from verified role claims, email equality survives only in non-authorizing data tables, test:security 15/15]

Delete all 9 sites from §2.1. Any flow that genuinely needs first-run bootstrap must mint a claim through an explicit, logged, env-gated path rather than inferring role from identity.

### Phase 4 — Externalise credentials [IMPLEMENTED 2026-09-27 (53acbcb); gates green — CRED-CLEAN, tsc 0, test:security 14/14]

- Seed/demo identity read from env (`SEED_SUPER_ADMIN_EMAIL`, `SEED_SUPER_ADMIN_PASSWORD`, …) with **no committed default**.
- Replace hardcoded Firebase UIDs with generated IDs (or env where a stable UID is required).
- Update `scripts/emulator-seed.mjs` to accept values via env/`.env`, documenting that emulator-only fixtures must never be reused in production config.
- Add a CI secret-scan rule for the known password shapes so a regression fails the build.

### Phase 5 — Tests and gates [PENDING]

- Unit: guard matrix (no token → 401; bad token → 401; each role × each route → expected 200/403; unknown role → 403).
- Integration: non-admin cannot seed; admin **holding the claim** can; cross-tenant `tenant_admin` denied.
- `npx tsc --noEmit` → 0. `npm run test:security` → clean. `npx eslint --quiet "src/"` → clean.

---

## 5. Sequencing and PR interactions [PENDING]

| Item | Constraint |
|------|-----------|
| **#203** | **Reject.** It restates CRIT-01 as remediated and points `dev-login` at L770–776 (a different handler), hiding the missing fix. All four of its line numbers are wrong. Reissue as a fresh doc PR after the real fix lands. |
| **#182** | Do not merge as-is. Either close in favour of Phase 1–2, or rebase onto the guard once landed. Its review comment also mis-classified `dev-login` as gated and needs a correction. |
| **#199** | Touches `server.ts` auth paths. Merge **before** Phase 2 to avoid a large conflict, or rebase after. |
| **#194** | Markdown-standardisation sweep; will touch the audit doc too. Sequence against any replacement for #203 to avoid churn. |
| **Map P0 recovery** | Disjoint from `server.ts`; safe to proceed in parallel. |

Suggested order: **Phase 0 Track B (remove the client demo panel + close the route) → Phase 0 Track A (rotate, review access) → #199 → Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5 → a replacement for #203 → #194**.

---

## 6. Verification

```bash
npx tsc --noEmit                 # 0 errors
npm run test:security            # clean
npx eslint --quiet "src/"        # clean
npm run test:security            # auth suite green
npm run build                    # SPA + dist/server.cjs bundle
```

Manual confirmation against a non-production environment:

- Authenticated caller **without** `super_admin` → `403` on every privileged route.
- Authenticated caller **with** the `super_admin` claim and a non-matching email → `200` (proves claims are authoritative).
- `ALLOW_DEV_LOGIN` unset → `/api/dev-login` returns `404`/`403` under both `tsx` and `.cjs` launches.

---

## 7. Rollback

Each phase is an isolated PR; revert the PR, not a commit range. The guard is additive, so reverting Phase 1 restores the previous inline behaviour exactly. Phases 3–4 are deletions of bypass branches and therefore fail-**safer** if partially reverted. Phase 0 Track B only *removes* route registration behind a default-off flag, so a partial revert restores the old exposed behaviour — treat that PR as one that must be fully merged, never cherry-picked.

---

## 8. Risks

| Risk | Mitigation |
|------|-----------|
| Legitimate admins locked out when the email bypass is removed | Verify every real admin holds the claim **before** Phase 3; run a dry-run report first. |
| Tenant-scoped routes break when the guard replaces ad-hoc checks | Phase 2 is one family per PR with existing 401/403 semantics preserved by default. |
| Secrets already in history | Phase 0A rotation is independent of history; treat purge as a separate, scheduled change. |
| The `dev-login` route is never closed because Track B is deprioritised | It is sequenced first, has its own PR, and ships with a regression test that fails while the route is reachable. |
| Rotation is mistaken for containment | §2.7: the handler matches in-source literals and mints a token without checking Firebase Auth, so password rotation leaves the bypass fully working. The deploy is the fix; rotation is defence in depth only. |
| Scope creep into `#194`/doc churn | Sequence explicitly per §5; no doc changes inside Phases 0B–4. |

---

## 9. Out of scope

- Firebase security-rules review (`firestore.rules`) — separate audit.
- Brute-force protection on *general* auth endpoints — out of scope. The single exception is the `dev-login` rate limiter in Phase 0B, which is included because that route is otherwise an unauthenticated credential oracle.
- The CoCT valuation, spatial, and Map P0 workstreams.
- Any UI change.

---

## 10. Acceptance criteria [PENDING]

Ordered by priority — the first two items are a live, one-click exploit; the rest are hardening.

- [ ] `SignInPage` renders no demo-credential control in a production build; regression-tested.
- [ ] `dev-login` is unreachable unless `ALLOW_DEV_LOGIN === 'true'`; verified by regression test under `tsx`, `.cjs`, and `NODE_ENV=production`.
- [ ] `dev-login` is rate-limited and logs a startup warning when enabled.
- [ ] All three committed passwords rotated; rotation evidence recorded in #204. (Necessary, not sufficient — §2.7.)
- [ ] Sign-in activity and `users/` / `user_profiles/` records reviewed for the three affected UIDs.
- [ ] No authorization decision in `server.ts` references an email, UID, or name literal.
- [ ] Roles resolve only from verified custom claims; absent/unknown role → `403`.
- [ ] No plaintext password or hardcoded Firebase UID in tracked source **or in the client bundle**.
- [ ] All 25 inline `verifyIdToken` sites migrated onto the shared guard.
- [ ] `npx tsc --noEmit`, `npx eslint --quiet "src/"`, `npm run test:security`, `npm run build`, and `gitleaks detect` all clean.
- [ ] Correction posted on #182 and #204 retitled to reflect CRITICAL severity; #203 rejected with reasons.
- [ ] Issue #204 closed with evidence linked.
