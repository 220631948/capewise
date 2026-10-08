<!--
FILE: docs/plans/2026-10-08-pbi-002-invite-seeding-escalation-closure.md
PURPOSE: TDD execution plan for PBI-002 / ENAB-002 / IMP-002 (MS-02, NOW READY #2) — closing the
  hard-coded invite-seeding privilege-escalation vector and the self-service role-minting fallthrough.
LAST-VERIFIED: 2026-10-08 (all code claims re-read from server.ts / firestore.rules / src on this date)
CHANGE NOTES:
  - 2026-10-08: Created. Corrects the backlog's "unauthenticated `/api/onboard` super_admin minting"
    premise against current code and resolves the one item CONFLICT-009 left unverified ("whether
    `usedCount` is actually incremented on redemption — not verified in this pass").
-->

# PBI-002 — Invite Seeding & Self-Provisioning Escalation Closure (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the hard-coded dev invite-seeding branch from the shipped `/api/invite/validate` path, make invite redemption uid-bound and single-use, stop `/api/onboard` from minting a privileged role from the request body, and give local development a documented seeding replacement so the fix does not break the dev workflow.

**Architecture:** Extract the redemption decision into a pure, dependency-injected policy module under `src/server/` (the pattern already proven by `src/server/authGuard.ts` + `scripts/auth-guard.test.ts`: injected fakes, zero network, zero Firebase credentials, Node built-in test runner). `server.ts` keeps only the HTTP mapping and the Admin SDK writes. Seeding leaves the request path entirely and moves to the emulator seed tooling plus an env-supplied dev fixture, reusing the existing `ALLOW_DEV_SEED` opt-in convention.

**Tech Stack:** TypeScript, Express 5 (`server.ts`, bundled to `dist/server.cjs`), Firebase Admin SDK (Firestore + custom claims), Cloud Functions callable `validateInviteCode` (`functions/src/invite.ts`), Node built-in test runner via `tsx`, Firestore emulator (`firebase.json` emulators, Firestore on port 18080).

## Global Constraints

- **PLANNED, not implemented.** No code in this repo was modified while writing this plan. The vector is **OPEN**. Do not describe it as closed until Tasks 1–6 are merged and their probes pass.
- **Never reproduce the seed literals.** The two invite strings at `server.ts:7110` and `server.ts:7118`, and the strings at `src/components/auth/InviteTokenField.tsx:139-142, 212, 256`, are access-granting values. Reference them by `file:line` only — in this plan, in test names, in commit messages, in logs, and in the `CHANGE NOTES` of any `FILE:` header you touch.
- `requireAuth()` stays on both routes; it is not the defect. Route-guard *coverage* across the API belongs to `PBI-001` / `IMP-001` (`docs/plans/2026-10-08-pbi-001-route-authorization-parity.md`) and is explicitly **out of scope here**.
- Role names are the existing allowlist only: `standard_user`, `tenant_admin`, `super_admin` (`server.ts:6999`). No new role vocabulary; the `owner`/`admin`/`superadmin` alias retirement is `IMP-004`.
- Tests run offline. No Firestore writes, no invite redemption against live `(default)`, no emulator mutation, during the authoring of this plan. Implementer-run emulator tests are confined to Tasks 5 and 6 and must target the emulator only.
- Gates and completion protocol are not restated here: see `AGENTS.md` §9/§11 and `docs/planning/12-QUALITY-GATES.md` (`GATE-04`, `GATE-05`, `GATE-06` are the gates this plan discharges).

---

## 0. Premise Correction (read this before the tasks)

`docs/planning/05-PRODUCT-BACKLOG.md:49` and `:86` state the problem as "`/api/onboard` … unauthenticated super_admin minting", and `:90` scopes it to "`server.ts` and `src/lib/adminEmails.ts`". `CONFLICT-009` (`docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md:156-162`) and the corrected `RISK-002` row (`docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md:27`) already re-scoped it. Re-reading the code on 2026-10-08 confirms `CONFLICT-009`'s verdict and corrects three details in it:

| # | Documented | Actual code (2026-10-08) | Impact on this plan |
|---|---|---|---|
| 1 | "`/api/onboard` unauthenticated" | `server.ts:6984` — `app.post('/api/onboard', requireAuth(), …)`. Identity comes from the verified token (`:6996-6997`); `super_admin` assignment is refused for non-super callers (`:7005-7009`). | The escalation is **role derivation**, not a missing guard → Task 4. |
| 2 | "`src/lib/adminEmails.ts` holds backdoor invite strings" (`05-PRODUCT-BACKLOG.md:90`) | `src/lib/adminEmails.ts` holds privileged **email** fallbacks (`:30-35`, not invite codes. The client-side invite literals are in `src/components/auth/InviteTokenField.tsx:139-142`. | Task 3 targets the right file; the email fixture issue is `IMP-003`. |
| 3 | "`usedCount` … not verified in this pass" (`01-EVIDENCE:162`); "`server.ts:7085`", "`:7107-7128`" | `usedCount` **is** incremented (`server.ts:7205-7208`, `FieldValue.increment(1)` inside the redemption batch). The invite route starts at `:7086` (not 7085) and the seed block spans `:7107-7136` (the `else → 404` arm is at `:7133-7135`). | Q1 below is now VERIFIED; Tasks 1–2 address the real weakness (no uid binding, non-atomic limit), not a missing counter. |

Nothing in `CONFLICT-009` or `RISK-002` is wrong in substance — the re-scope is correct and the P0 stands. The three rows above are line-number and file-name precision, to be folded into those registers by the docs pass after implementation (not by this plan, which does not edit `docs/planning/**`).

---

## 1. Evidence (FACT unless tagged)

All citations read on 2026-10-08 from the working tree at `master` (`origin/HEAD → origin/master`).

**Both routes are authenticated and caller-scoped.**

- `server.ts:6984` `app.post('/api/onboard', requireAuth(), async (req, res) => {`; uid from the verified token at `:6996-6997`; role allowlist at `:6999-7002`; super-admin-only `super_admin` assignment at `:7005-7009`.
- `server.ts:7086` `app.post('/api/invite/validate', requireAuth(), async (req, res) => {`; uid at `:7098-7099`; code normalised `inviteCode.trim().toUpperCase()` at `:7100`.
- `requireAuth()` is the any-authenticated gate factory at `server.ts:502-515` — it verifies the Bearer ID token (`:510`) and resolves identity via `resolveRequesterIdentity` (`:511`).

**FACT — the live vector: dev seeding inside the production invite path.**

- `server.ts:7104-7105` reads `tenant_invites/{CODE}`.
- `server.ts:7107` comment: *"Auto-seeding helper for testing and offline development"*.
- `server.ts:7108` `if (!inviteSnap.exists) {` → `server.ts:7109` `const seedInvites: Record<string, any> = { … }` with two entries keyed by literal strings (`:7110`, `:7118`). Payload fields: `tenantId`, `tenantName`, `role`, `active: true`, `usedCount: 0`, `maxUses` (`:7111-7116`, `:7119-7124`). The second entry's `role` value is `tenant_admin` (`:7121`).
- `server.ts:7128-7132`: on a match the handler logs the code, **writes it into Firestore** (`await inviteRef.set(fallback)`), then re-reads it. `server.ts:7133-7135`: unknown code → `404`.
- Consequence: the first submission of the `tenant_admin` string against the live project materialises a permanent `active: true` invite document with `maxUses: 50` in `tenant_invites`, redeemable thereafter by any authenticated caller. The materialised doc survives independently of the code.
- The provisioning writes that follow are the escalation: `users/{uid}` `roles: [role]` (`:7165-7175`), `user_profiles/{uid}` `role` (`:7178-7191`), `layer_preferences/{uid}` (`:7194-7202`), `tenants/{tenantId}` merge-created (`:7155-7161`), then `setCustomUserClaims(uid, { role, tenantId })` (`:7214-7215`) and `createCustomToken` (`:7218`).

**Q2 — Is the seed block reachable in production builds? YES. There is no gate of any kind.**

- The block is `server.ts:7107-7136`. It reads **no environment variable**: the only `process.env` reads in the handler are none — grep of the handler body shows no `NODE_ENV`, no `ALLOW_DEV_SEED`, no feature flag. (Contrast the shipped env gates: `DEV_LOGIN_ENABLED = process.env.ALLOW_DEV_LOGIN === 'true'` at `server.ts:901` and `DEV_SEED_ENABLED = process.env.ALLOW_DEV_SEED === 'true'` at `server.ts:3178`.)
- Scope proof: the `if (DEV_SEED_ENABLED && bootstrapSeedUsers.length > 0) {` block opened at `server.ts:3225` **closes at `server.ts:3296`** (brace-matched; verified with a counting script), so the invite handler at `:7086` is not nested inside any dev gate. `DEV_SEED_ENABLED` is nevertheless visible at `:7086` (both are declared at the same function-scope indentation of two spaces), which is why Task 2 can reuse it instead of inventing a new flag.
- The bundle does not eliminate it: the build is `vite build && esbuild server.ts --bundle --platform=node --format=cjs … --outfile=dist/server.cjs` (`package.json` `scripts.build`); the branch is runtime-conditional, not a `NODE_ENV`-folded constant. `server.ts:2-4` even forces `process.env.NODE_ENV = 'production'` when the file is run as `.cjs` — and the seed block still does not consult `NODE_ENV`.
- **FACT (deployment):** the deployed API is `server.ts` on Azure App Service (`AGENTS.md` §12), so this path is live in production today.

**Q1 — Is `usedCount` incremented on redemption? YES — and single-use is still unenforced.**

- Incremented: `server.ts:7205-7208` `batch.update(inviteRef, { usedCount: FieldValue.increment(1), lastUsedAt: new Date() })`, committed at `:7210`. This corrects the "not verified" open question in `CONFLICT-009`.
- Still unenforced, for three independent reasons (all FACT):
  1. **No per-uid binding.** The Express handler never records who redeemed. `grep -nE "claimedBy|claimsCount" server.ts` returns no hit anywhere in the file, and the only `expiresAt` hits are unrelated proxy caches (`:641, 655, 787, 2037, 2078, 2264, 2397, 2513, 2549`). The callable path **does** bind: `functions/src/invite.ts:152-155` rejects a repeat claim via `claimedBy.includes(request.auth.uid)`, and `:157-161` writes `claimsCount: increment(1)` + `claimedBy: arrayUnion(uid)`. Two divergent implementations of one contract.
  2. **No expiry.** The callable honours `expiresAt` (`functions/src/invite.ts:139-145`); the Express path never reads it.
  3. **The limit is checked before it is written, non-atomically, and fails open.** `server.ts:7143` reads `inviteData.usedCount >= inviteData.maxUses` from a snapshot fetched at `:7105`; the increment happens later in a batch at `:7205`. Concurrent redemptions all pass the check → `maxUses` is a soft ceiling. Worse, the comparison is unguarded: a real invite doc missing either field evaluates `undefined >= undefined` → `false`, i.e. **unlimited redemption** (`:7143`), and `:7139` only rejects `!inviteData.active` (a missing `active` key is also treated as… falsy → rejected; that one fails closed).
- **Conclusion for the milestone wording:** `MS-02` requires "invite redemption proven single-use and uid-bound" (`docs/planning/10-DELIVERY-WAVES.md:221`). The counter increment alone does not satisfy it; Tasks 1 and 2 are what close it.

**Q3 — Who can create `tenant_invites` documents, and what do the rules say?**

- `firestore.rules` (463 lines) has **no rule for `tenant_invites`** — `grep -n "invite" firestore.rules` returns nothing, and there is no `match /{document=**}` catch-all (verified: grep for `document=**` / `match /{` returns no match). Firestore denies access when no rule matches → **clients can neither read nor write `tenant_invites`**. That is the correct posture, not a gap.
- The corollary is the important one: the **Admin SDK bypasses security rules entirely**, so `firestore.rules` is structurally incapable of mitigating the seed block. The seed write at `:7131` is an Admin write. Rules are defence-in-depth here, not the wall (`AGENTS.md` §6, enforcement triangle).
- The only invite-**minting** surface found is `server.ts:3361` `app.post('/api/admin/invite', adminRequireRole(['tenant_admin', 'owner']), …)` — and it does **not** write `tenant_invites`: it creates an Auth user (`:3387-3390`), sets claims (`:3394`), and writes `adminInvites/{uid}` (`:3398-3406`) + `tenantUsers/{uid}` (`:3411-3416`). So there is **no supported way to create a `tenant_invites` document** except (a) the console/Admin SDK out-of-band, and (b) the dev seed block itself. That asymmetry is why the seed block cannot simply be deleted without a replacement — Task 5.
- **Schema divergence (FACT, blocks Task 2 design):** the two live implementations disagree on field names. Express path: `active` / `usedCount` / `maxUses` / `lastUsedAt` (`server.ts:7139, 7143, 7205-7207`). Callable path: `active` / `maxClaims` / `claimsCount` / `expiresAt` / `claimedBy` (`functions/src/invite.ts:132`). `docs/specifications/evidence/03-data-model.md:170` documents only the Express shape and notes "Two invite codes are hardcoded in server source as auto-seed fallback". A unified field set must be decided before coding — see UNRESOLVED-2.
- Adding an explicit `match /tenant_invites/{code} { allow read, write: if false; }` (or a super-admin-only read) is `ENAB-003` / `IMP-004` territory, not a task here.

**Q4 — Can a caller re-redeem the same code into a different tenant? YES. Does anything stop re-provisioning an already-tenanted user? NO.**

- Nothing between `server.ts:7147` and `:7215` reads the caller's existing `tenantId`, existing `users/{uid}.tenantId`, or `user_profiles/{uid}.tenantId`. There is no "already a member" branch and no "different tenant" branch.
- All writes are `{ merge: true }` sets (`:7156`, `:7165`, `:7178`, `:7194`), so an existing membership is **silently overwritten**, including `roles: [role]` at `:7170` and `tenantId` at `:7171`. `layerOrder`/`opacityOverrides` are also reset (`:7199-7200`) — a real user loses their layer configuration on every redemption.
- `setCustomUserClaims(uid, { role, tenantId })` at `:7215` then **replaces** the claims wholesale, and `createCustomToken` (`:7218`) lets the client pick up the new identity immediately (`OnboardPage.tsx:360` posts the code; `signInWithCustomToken` consumers are allowlisted in `scripts/security-guardrails.test.ts:586-591`).
- Net effect: any authenticated account holding one valid code string — seeded or legitimately issued — can hop tenants and lift itself to the code's role, repeatedly, up to `maxUses` (or without limit if `maxUses` is absent). Re-declining an already-provisioned user is also how a `tenant_admin` of tenant A walks into tenant B.

**Q4b — `/api/onboard` derives a minted role from the request body when the caller has no role claim (FACT).**

- `server.ts:7011`: `const targetRole = isSuper ? (role || 'tenant_admin') : (decodedToken.role || role || 'tenant_admin');` where `role` is the **client-supplied body value** (`:6988`).
- For a caller with no `role` in the verified token, the non-super branch falls through to `role` from the body, and the terminal default is `'tenant_admin'`. So (i) a fresh account posting only `{tenantId, tenantName}` becomes `tenant_admin` of an arbitrary tenant, and (ii) a fresh account posting `role: 'tenant_admin'` is not rejected — only `super_admin` is (`:7007-7009`).
- `users/{uid}.roles: [targetRole]` (`:7029-7039`), `user_profiles/{uid}.role: targetRole` (`:7043-7055`), then `setCustomUserClaims(uid, { role: targetRole, tenantId })` (`:7073-7074`).
- The claim is used raw rather than resolved: `isSuper`/`callerRole` read `decodedToken.role` / `decodedToken.isSuperAdmin` (`:7004-7005`) instead of `req.auth.identity` produced by `resolveRequesterIdentity` (`server.ts:394+`, deny-by-default: an unresolved caller gets `role = null`, `:404`, `:416-417`). The shared resolver is the canonical claims-first source (`TRD-SEC-002`, `docs/specifications/02-TECHNICAL-REQUIREMENTS.md:582`). Task 4 switches to it.
- This is exactly the acceptance criterion already written for `IMP-002`: "A fresh account cannot obtain `tenant_admin` by request body" (`docs/specifications/06-IMPLEMENTATION-PLAN.md:308`).
- Client senders that depend on this shape (regression surface, FACT): `src/pages/auth/OnboardPage.tsx:420-431` sends `role: 'tenant_admin'` when joining a picked workspace; `src/pages/auth/OnboardPage.tsx:507-522` sends `role: 'tenant_admin'` when creating a custom workspace; `src/components/TenantSwitcher.tsx:162-176` sends `role: profile?.role || 'user'` — note `'user'` is **not** in `ASSIGNABLE_ROLES`, so that branch already `400`s today (`server.ts:7000-7002`); it is a latent bug Task 4 removes rather than a behaviour to preserve.

**Client-side duplicate of the vector (FACT).**

- `src/components/auth/InviteTokenField.tsx` submits to the callable `validateInviteCode` (`:99`) and, when Functions are unavailable, resolves the code against a hard-coded in-bundle map at `:139-142` — one entry grants `tenant_admin` (`:140`) — with the codes also printed in the placeholder (`:212`) and in on-screen help text (`:256`).
- It is rendered by the live onboarding screen (`src/pages/auth/OnboardPage.tsx:83, 1194`), so the strings ship in the client bundle. This is a `GATE-06` failure ("backdoor invite strings in source files or client bundles", `docs/planning/12-QUALITY-GATES.md:25`) independent of the server bug, and it is why the scan in Task 3 covers `src/`.

**Test-harness reality (FACT — decides how every task below is proven).**

- No `vitest`, no `jest`, no `supertest` in `package.json` dependencies or devDependencies (verified by reading both maps). The reference plan `docs/plans/2026-10-07-feat-comm-001-commercial-entitlement-gateway.md` uses `npx vitest run …`; **that runner does not exist in this repo** — do not copy its commands.
- Real runners: `npm run test:quality` = `tsx src/services/planning/capewise-quality.regression.test.ts` (`package.json`), which CI executes at `.github/workflows/ci.yml:96`; and `npx tsx --test scripts/security-guardrails.test.ts` (Node built-in test runner, per its own `FILE:` header at `scripts/security-guardrails.test.ts:21-23`) — **CI does not run the latter** (ci.yml steps: eslint `:87`, tsc `:90`, build `:93`, regression `:96`).
- Usable precedents to copy, all offline: `scripts/security-guardrails.test.ts` helpers `readRepoFile` (`:87`), `stripComments` (`:96`), `routeScope` (`:106`, for gates that wrap a registration), `routeBlock` (`:145`, brace-balanced handler body), `guardRegistered` (`:133`), and the existing env-opt-in assertion style at `:185-197`; `scripts/auth-guard.test.ts` (`node:test` + injected fakes, zero credentials); and `src/services/planning/capewise-quality.regression.test.ts` `check()` (`:123`) + `readRepo` (`:137`).
- Local dev seeding already has a home: `scripts/emulator-seed.mjs` (Firebase Admin against `FIRESTORE_EMULATOR_HOST` / `FIREBASE_AUTH_EMULATOR_HOST`, Firestore port 18080 per `firebase.json` emulators) and the gated `/api/auth/seed-if-empty` route (`server.ts:3225-3296`). Neither touches `tenant_invites` today (`grep invite scripts/*.mjs` → no match). Task 5 fills that hole.

### UNRESOLVED (must be settled before/at the stated task)

| ID | Open question | Exact probe the implementer must run | Blocks |
|---|---|---|---|
| UNRESOLVED-1 | How many `tenant_invites` docs exist in live `(default)`, and are either seed doc already materialised? Only a read-only Admin/emulator query can answer it; not attempted here. | `npx firebase-tools emulators:exec --only firestore "npx tsx scripts/qa/inventory-invites.mjs"` where the script lists `tenant_invites` ids + `active/usedCount/maxUses/role` (never printing a code into a committed file — output to stdout only, discard). | Task 6 (rollout note) |
| UNRESOLVED-2 | Which invite field set becomes canonical — Express shape (`usedCount`/`maxUses`) or callable shape (`claimsCount`/`maxClaims`/`claimedBy`/`expiresAt`)? Both are live (`server.ts:7143` vs `functions/src/invite.ts:132`); docs record only the Express one (`docs/specifications/evidence/03-data-model.md:170`). | `grep -n "usedCount\|maxUses\|claimsCount\|maxClaims\|claimedBy" server.ts functions/src/invite.ts docs/specifications/05-BACKEND-SCHEMA.md docs/specifications/evidence/03-data-model.md` — then decide **superset** (`usedCount`/`maxUses` + `claimedBy` + `expiresAt`, callable left untouched) and record it in `docs/specifications/05-BACKEND-SCHEMA.md` §24 before writing code. | Tasks 1–2 |
| UNRESOLVED-3 | Does the deployed Azure App Service env currently set `ALLOW_DEV_SEED`? If it does, Task 2's gate must fail closed a second way (`NODE_ENV !== 'production'`), otherwise a mis-set prod flag reopens the hole. | Read-only: `curl -s https://capewise-fd-dev-api.azurewebsites.net/api/health` and inspect the redacted env echo (`server.ts:882` returns `mode: process.env.NODE_ENV`); confirm the App Service config value in the Azure portal. Never print the value into the plan or a commit. | Task 2, Task 6 |
| UNRESOLVED-4 | Is the `validateInviteCode` callable still deployed and reachable (`firebase.json` functions, runtime `nodejs24`)? Its policy differs, so leaving it deployed while the Express path is hardened creates an inconsistent pair. | `npx firebase-tools functions:list --project capewise-fd-dev` (read-only) and `grep -n "runtime\|functions" firebase.json`. | Task 7 (scope decision) |

---

## Task 1 — Extract a dependency-injected invite redemption policy (failing on today's semantics)

**Files:**
- Create: `src/server/inviteRedemption.ts`
- Create: `scripts/invite-redemption.test.ts`
- Modify: `server.ts` (import only; behaviour still unchanged at the end of this task)

**Interfaces:**
- Consumes: nothing (pure module, no Firebase/Express imports — same rule as `src/server/authGuard.ts`).
- Produces: `planInviteRedemption(input: RedemptionInput, deps: RedemptionDeps): Promise<RedemptionDecision>`
- Produces: types `InviteRecord`, `RedemptionDecision`, `RedemptionDeps`, `SeedSource`.

- [ ] **Step 1: Write the failing test**

```typescript
// scripts/invite-redemption.test.ts
/**
 * ============================================================
 * FILE: scripts/invite-redemption.test.ts
 * PURPOSE:   Offline unit cases for the invite redemption policy.
 * RESPONSIBILITIES:
 *   - Prove unknown / inactive / exhausted / expired / repeat-uid /
 *     cross-tenant cases resolve to the right decision kind
 *   - Prove no seed fixture is ever materialised when seeding is off
 * ARCHITECTURE ROLE: Executed by `npx tsx --test scripts/invite-redemption.test.ts`.
 * KEY ELEMENTS: makeStore(), baseInput(), decision assertions
 * DEPENDENCIES: node:test, node:assert/strict, src/server/inviteRedemption.ts
 * DATA FLOW: Input: synthetic invite docs. Output: PASS/FAIL, exit code.
 * CHANGE NOTES:  - Never embed a real invite code; fixtures use the deliberately
 *                  non-matching `QA-LOCAL-<token>` shape so a widened literal scan
 *                  cannot mistake a test fixture for a shipped credential.
 * AI AGENT NOTES:  - No network, no emulator, no Firebase credentials.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planInviteRedemption, type InviteRecord, type SeedSource } from '../src/server/inviteRedemption';

interface FakeStore {
  docs: Map<string, InviteRecord>;
  sets: Array<{ code: string; data: InviteRecord }>;
}

const makeStore = (docs: Record<string, InviteRecord> = {}): FakeStore => ({
  docs: new Map(Object.entries(docs)),
  sets: [],
});

const activeInvite = (over: Partial<InviteRecord> = {}): InviteRecord => ({
  tenantId: 'tenant_test', tenantName: 'Test Tenant', role: 'standard_user',
  active: true, usedCount: 0, maxUses: 1, claimedBy: [], ...over,
});

const baseInput = (code = 'QA-LOCAL-1', uid = 'uid-alice') => ({
  cleanCode: code, uid, now: Date.parse('2026-10-08T09:00:00Z'),
});

const deps = (store: FakeStore, seed: SeedSource = { kind: 'off' }) => ({
  store: {
    get: async (code: string) => store.docs.get(code) ?? null,
    set: async (code: string, data: InviteRecord) => { store.sets.push({ code, data }); store.docs.set(code, data); },
  },
  seed,
});

test('unknown code is not found and is never seeded while seeding is off', async () => {
  const store = makeStore();
  const d = await planInviteRedemption(baseInput('QA-LOCAL-X'), deps(store));
  assert.equal(d.kind, 'not-found');
  assert.equal(store.sets.length, 0, 'seed block must not write when the dev gate is off');
});

test('inactive invite is rejected', async () => {
  const store = makeStore({ 'QA-LOCAL-1': activeInvite({ active: false }) });
  assert.equal((await planInviteRedemption(baseInput(), deps(store))).kind, 'inactive');
});

test('exhausted invite is rejected', async () => {
  const store = makeStore({ 'QA-LOCAL-1': activeInvite({ usedCount: 5, maxUses: 5 }) });
  assert.equal((await planInviteRedemption(baseInput(), deps(store))).kind, 'exhausted');
});

test('an invite missing usedCount or maxUses fails closed, not unlimited', async () => {
  const store = makeStore({ 'QA-LOCAL-1': activeInvite({ usedCount: undefined, maxUses: undefined }) });
  assert.equal((await planInviteRedemption(baseInput(), deps(store))).kind, 'malformed-limit');
});

test('expired invite is rejected', async () => {
  const store = makeStore({ 'QA-LOCAL-1': activeInvite({ expiresAt: Date.parse('2026-10-01T00:00:00Z') }) });
  assert.equal((await planInviteRedemption(baseInput(), deps(store))).kind, 'expired');
});

test('a uid that already claimed this code cannot claim it again', async () => {
  const store = makeStore({ 'QA-LOCAL-1': activeInvite({ maxUses: 10, claimedBy: ['uid-alice'] }) });
  assert.equal((await planInviteRedemption(baseInput(), deps(store))).kind, 'already-redeemed');
});

test('an already-tenanted caller cannot be retargeted to another tenant', async () => {
  const store = makeStore({ 'QA-LOCAL-1': activeInvite({ tenantId: 'tenant_other' }) });
  const d = await planInviteRedemption(baseInput(), {
    ...deps(store),
    callerTenantId: 'tenant_current',
  });
  assert.equal(d.kind, 'tenant-conflict');
});

test('a valid first claim resolves ok and carries the invite role', async () => {
  const store = makeStore({ 'QA-LOCAL-1': activeInvite({ role: 'tenant_admin', maxUses: 3 }) });
  const d = await planInviteRedemption(baseInput(), deps(store));
  assert.equal(d.kind, 'ok');
  assert.ok(d.kind === 'ok' && d.invite.role === 'tenant_admin');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test scripts/invite-redemption.test.ts`
Expected: FAIL at module resolution —
`Error: Cannot find module '/…/src/server/inviteRedemption'` (Node test runner reports `fail 1 / pass 0`).

- [ ] **Step 3: Write minimal implementation**

```typescript
// src/server/inviteRedemption.ts
/**
 * ============================================================
 * FILE: src/server/inviteRedemption.ts
 * PURPOSE:   Pure decision policy for POST /api/invite/validate.
 *   Isolates "may this uid redeem this code right now" from the Admin SDK
 *   writes, so the escalation cases are testable without credentials.
 * RESPONSIBILITIES:
 *   - Reject unknown / inactive / exhausted / expired / malformed invites
 *   - Enforce per-uid single use and forbid cross-tenant retargeting
 *   - Make dev seeding an explicit, injected, default-off source
 * ARCHITECTURE ROLE: Imported by server.ts /api/invite/validate; consumers are
 *   the invite handler and scripts/invite-redemption.test.ts.
 * KEY ELEMENTS: planInviteRedemption, InviteRecord, RedemptionDecision, RedemptionDeps
 * DEPENDENCIES: none (no Express, no firebase-admin) — mirrors src/server/authGuard.ts
 * DATA FLOW:  Input: cleanCode, uid, now, callerTenantId, store + seed deps.
 *   Output: a discriminated RedemptionDecision the handler maps to HTTP.
 * CHANGE NOTES:
 *   - Limit check fails closed when usedCount/maxUses are absent (the shipped
 *     comparison at server.ts:7143 evaluates `undefined >= undefined` to false).
 *   - Seeding is injected, never read from process.env here, so the policy is
 *     deterministic under test.
 * AI AGENT NOTES:
 *   - This module must never write custom claims or touch Firestore directly.
 *   - Never add a hard-coded invite code here; fixtures come from SeedSource.
 * ============================================================
 */

export interface InviteRecord {
  tenantId: string;
  tenantName?: string;
  role?: string;
  active?: boolean;
  usedCount?: number;
  maxUses?: number;
  claimedBy?: string[];
  expiresAt?: number;
}

export type SeedSource =
  | { kind: 'off' }
  | { kind: 'env'; read: (code: string) => InviteRecord | null };

export interface RedemptionDeps {
  store: {
    get: (code: string) => Promise<InviteRecord | null>;
    set: (code: string, data: InviteRecord) => Promise<void>;
  };
  seed: SeedSource;
  /** Caller's already-bound tenant, resolved from claims. Null when untenant-ed. */
  callerTenantId?: string | null;
}

export type RedemptionDecision =
  | { kind: 'ok'; invite: InviteRecord }
  | { kind: 'not-found' }
  | { kind: 'inactive' }
  | { kind: 'exhausted' }
  | { kind: 'malformed-limit' }
  | { kind: 'expired' }
  | { kind: 'already-redeemed' }
  | { kind: 'tenant-conflict'; currentTenantId: string; requestedTenantId: string }
  | { kind: 'seed-disabled' };

export async function planInviteRedemption(
  input: { cleanCode: string; uid: string; now: number },
  deps: RedemptionDeps,
): Promise<RedemptionDecision> {
  const { cleanCode, uid, now } = input;
  if (!cleanCode) return { kind: 'not-found' };

  let record = await deps.store.get(cleanCode);

  if (!record) {
    if (deps.seed.kind === 'off') return { kind: 'not-found' };
    const fixture = deps.seed.read(cleanCode);
    if (!fixture) return { kind: 'not-found' };
    await deps.store.set(cleanCode, fixture);
    record = fixture;
  }

  if (record.active !== true) return { kind: 'inactive' };

  if (typeof record.expiresAt === 'number' && record.expiresAt <= now) return { kind: 'expired' };

  if (typeof record.usedCount !== 'number' || typeof record.maxUses !== 'number') {
    return { kind: 'malformed-limit' };
  }
  if (record.usedCount >= record.maxUses) return { kind: 'exhausted' };

  if (Array.isArray(record.claimedBy) && record.claimedBy.includes(uid)) {
    return { kind: 'already-redeemed' };
  }

  if (deps.callerTenantId && record.tenantId && deps.callerTenantId !== record.tenantId) {
    return { kind: 'tenant-conflict', currentTenantId: deps.callerTenantId, requestedTenantId: record.tenantId };
  }

  return { kind: 'ok', invite: record };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test scripts/invite-redemption.test.ts`
Expected: `# pass 8` / `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add src/server/inviteRedemption.ts scripts/invite-redemption.test.ts
git commit -m "feat(security): add injectable invite redemption policy with single-use rules"
```

---

## Task 2 — Gate the dev seeding out of the shipped invite path

Removes `server.ts:7107-7136` as it stands: the literals stop living in the bundle, and the branch becomes reachable only through the existing `ALLOW_DEV_SEED` opt-in (`server.ts:3178`) **and** a non-production `NODE_ENV` (belt for UNRESOLVED-3).

**Files:**
- Modify: `server.ts` (`:7107-7136` replaced; import added near the other `src/server` imports)
- Modify: `scripts/security-guardrails.test.ts` (append cases; reuse `routeBlock` `:145`, `stripComments` `:96`)

> Task 5 supplies the dev fixture that this task's `readDevSeedInvite` reads. Merge Task 5 **before or with** Task 2, otherwise `DEV_SEED_INVITES` is set from nothing and local invite testing quietly stops working.

**Interfaces:**
- Consumes: `planInviteRedemption`, `InviteRecord`, `SeedSource` (Task 1).
- Produces: `POST /api/invite/validate` decision→status mapping: `ok`→200, `not-found`→404, `inactive`/`exhausted`/`malformed-limit`→400, `expired`→410, `already-redeemed`/`tenant-conflict`→403.

- [ ] **Step 1: Write the failing test**

Append to `scripts/security-guardrails.test.ts`:

```typescript
test('invite handler never seeds access-granting fixtures from shipped source', () => {
  const body = stripComments(routeBlock(serverCode, '/api/invite/validate'));

  // No inline fixture table, no Firestore write of an invite doc from the handler.
  assert.ok(!/seedInvites/.test(body), 'the dev seed fixture table must not live in the route');
  assert.ok(!/inviteRef\.set\s*\(/.test(body), 'the handler must not write new invite documents');

  // The auto-seed branch must be reachable only through the explicit dev opt-in.
  const scope = stripComments(routeScope(serverCode, '/api/invite/validate', 1200));
  assert.match(scope, /DEV_SEED_ENABLED/, 'seeding must sit behind the ALLOW_DEV_SEED gate');

  // Invite-code literals must not exist in the route body at all. Use the QUOTED
  // form: the bare shape `[A-Z]{2,4}-[A-Z]{3,6}-\d{3}` also matches capability
  // identifiers that legitimately live in this repo (`CW-PAR-004`, `ERF-CBD-800`
  // in server.ts; `CW-SPA-004`, `CT-MPBL-202`, `CLS-REG-001` under src/), which
  // would make a bare scan fail for the wrong reason.
  const inviteShaped = body.match(/['"][A-Z]{2,4}-[A-Z]{3,6}-\d{3}['"]/g) ?? [];
  assert.deepEqual(inviteShaped, [], 'no invite-code literals may appear in the shipped route');
});

test('ALLOW_DEV_SEED requires the exact string opt-in and fails closed in production', () => {
  assert.match(server, /ALLOW_DEV_SEED\s*===\s*'true'/, 'ALLOW_DEV_SEED must use the exact value');
  const body = stripComments(routeBlock(serverCode, '/api/invite/validate'));
  assert.match(body, /NODE_ENV[\s\S]{0,80}?production/, 'seeding must also refuse to run under production NODE_ENV');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test scripts/security-guardrails.test.ts`
Expected: FAIL on the first new case —
`AssertionError [ERR_ASSERTION]: the dev seed fixture table must not live in the route` (the existing cases still pass; `fail 1`).

- [ ] **Step 3: Write minimal implementation**

Replace `server.ts:7107-7136` with the injected-seed call, keeping the existing 404 wording (`server.ts:7134`) and the same error-field shape the client already reads (`OnboardPage.tsx:371-376` reads `data.error`). The handler must also destructure the resolver result — change `const { decodedToken } = (req as AuthedRequest).auth;` (`:7098`) to `const { decodedToken, identity } = (req as AuthedRequest).auth;`, since `identity.tenantId` is what makes `tenant-conflict` real:

```typescript
      // Dev-only seeding: reachable ONLY under the explicit ALLOW_DEV_SEED opt-in
      // (server.ts:3178) and never under a production NODE_ENV. Fixtures come from
      // the dev harness, not from shipped source, so no access-granting string is
      // ever bundled. See scripts/qa/dev-seed-invites.mjs and CONFLICT-009.
      // Keep the literal `DEV_SEED_ENABLED` identifier inside the handler body:
      // the guard cases in Tasks 2 and 6 assert on it there.
      const seedInvites =
        DEV_SEED_ENABLED && process.env.NODE_ENV !== 'production';

      const seedSource: SeedSource = seedInvites
        ? { kind: 'env', read: readDevSeedInvite }
        : { kind: 'off' };

      const decision = await planInviteRedemption(
        { cleanCode, uid, now: Date.now() },
        {
          store: {
            get: async (code) => {
              const snap = await db.collection('tenant_invites').doc(code).get();
              return snap.exists ? (snap.data() as InviteRecord) : null;
            },
            set: async (code, data) => {
              await db.collection('tenant_invites').doc(code).set(data);
            },
          },
          seed: seedSource,
          callerTenantId: identity.tenantId,
        },
      );
```

Add the status mapping and the `src/server/inviteRedemption` import; remove the now-redundant snapshot read at `:7105`. **Keep** `const inviteRef = db.collection('tenant_invites').doc(cleanCode);` (`:7104`) — `batch.update(inviteRef, …)` at `:7205` still needs it — and make the redemption write uid-bound so single use is actually enforced rather than merely counted:

```typescript
      // 5. Usage counter + uid attestation. arrayUnion makes repeat claims by
      // the same account detectable on the next read (planInviteRedemption's
      // `already-redeemed` arm), which the shipped increment alone never did.
      batch.update(inviteRef, {
        usedCount: FieldValue.increment(1),
        claimedBy: FieldValue.arrayUnion(uid),
        lastUsedAt: new Date(),
      });
```

`FieldValue` is already imported (`server.ts:177`) and already used inside this handler (`:7206` `increment`, `:7207` `new Date()`), and elsewhere in the file (`:3404` `serverTimestamp`), so `arrayUnion` needs no new import — but note `grep -nE "claimedBy|claimsCount" server.ts` returns **zero** hits today, i.e. this write is entirely new surface. For invite docs created before this change, `claimedBy` is absent → `Array.isArray(record.claimedBy)` is false → the arm is skipped and the doc still redeems once per uid-free read; Task 5's fixtures ship `claimedBy: []`, and legacy docs gain the field on first redemption. Record the migration expectation in the docs pass — do **not** silently accept permanently unbound legacy invites.

Then replace the inline `active` / limit gates (`:7138-7145`) with the decision mapping:

```typescript
      if (decision.kind !== 'ok') {
        const map: Record<string, [number, string]> = {
          'not-found': [404, `Invite code "${cleanCode}" is not registered in the database.`],
          'inactive': [400, 'This invite code is inactive or has been disabled by the administrator.'],
          'exhausted': [400, 'This invite code has reached its maximum utilization threshold.'],
          'malformed-limit': [400, 'This invite code is missing its usage limit fields and cannot be redeemed.'],
          'expired': [410, 'This invite code has expired.'],
          'already-redeemed': [403, 'This invite code has already been claimed by this account.'],
          'tenant-conflict': [403, 'This account is already bound to another tenant. Contact your administrator.'],
          'seed-disabled': [404, 'Invite seeding is disabled.'],
        };
        const [status, error] = map[decision.kind] ?? [400, 'Invite could not be validated.'];
        console.warn(`[API Invite] Redemption refused uid=${uid} reason=${decision.kind}`);
        return res.status(status).json({ error });
      }

      const { tenantId, tenantName, role = 'standard_user' } = decision.invite;
```

Declare `readDevSeedInvite` next to the other dev gates (`server.ts:3178` neighbourhood), reading `DEV_SEED_INVITES` (a JSON object keyed by code, env-supplied, same convention as `BOOTSTRAP_SEED_USERS` at `server.ts:3171-3178`):

```typescript
  const DEV_SEED_INVITES: Record<string, InviteRecord> = (() => {
    if (process.env.ALLOW_DEV_SEED !== 'true') return {};
    try {
      return JSON.parse(process.env.DEV_SEED_INVITES || '{}') as Record<string, InviteRecord>;
    } catch {
      console.error('[DEV_SEED] DEV_SEED_INVITES is not valid JSON; invite seeding is disabled.');
      return {};
    }
  })();
  const readDevSeedInvite = (code: string): InviteRecord | null => DEV_SEED_INVITES[code] ?? null;
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx tsx --test scripts/security-guardrails.test.ts scripts/invite-redemption.test.ts`
Expected: `# pass` counts rise by 2 and 8 respectively, `# fail 0`.
Run: `npx tsc --noEmit` → `0 errors`. Run: `npx eslint "src/" server.ts --quiet` → clean.

- [ ] **Step 5: Prove the gate in the built artefact (no Firestore involved)**

```bash
npm run build
node -e "const s=require('fs').readFileSync('dist/server.cjs','utf8');const m=s.match(/['\"][A-Z]{2,4}-[A-Z]{3,6}-[0-9]{3}['\"]/g)||[];console.log('quoted invite-shaped literals in bundle:',m.length)"
```
Expected after the change: `quoted invite-shaped literals in bundle: 0`. **Before** the change the same probe reports the two seed keys — verified 2026-10-08 against the route body in `server.ts` (2 quoted matches, and 0 inside the `/api/onboard` body). Use the quoted form, never the bare shape: the bare form also matches capability identifiers carried in the same file (`CW-PAR-004`, `ERF-CBD-800`) and would report a false positive. Note `dist/` already exists in this working tree, so delete or ignore the stale artefact before trusting a `0` — rebuild first.

- [ ] **Step 6: Commit**

```bash
git add server.ts scripts/security-guardrails.test.ts
git commit -m "fix(security): gate invite seeding behind ALLOW_DEV_SEED and drop shipped code fixtures"
```

---

## Task 3 — Strip the in-bundle invite fixtures from the client

`src/components/auth/InviteTokenField.tsx:139-142` grants `tenant_admin` (`:140`) from the browser bundle when the callable is unavailable, and `:212`/`:256` advertise working codes in the UI. The simulated fallback must become an explicit dev affordance or disappear; the help text must go regardless.

**Files:**
- Modify: `src/components/auth/InviteTokenField.tsx` (`:139-142`, `:212`, `:256`, and the fallback branch that consumes them)
- Modify: `scripts/security-guardrails.test.ts` (extend the `:583+` literal scan)

- [ ] **Step 1: Write the failing test**

```typescript
test('no invite-code fixtures ship in the client bundle', () => {
  // Quoted form: the bare shape false-positives on capability identifiers that
  // legitimately appear in src/ (CW-SPA-004, CT-MPBL-202, CLS-REG-001, …).
  const quotedShape = /['"][A-Z]{2,4}-[A-Z]{3,6}-\d{3}['"]/;
  const offenders = walkRepoFiles('src').filter((rel) =>
    quotedShape.test(stripComments(readRepoFile(rel))),
  );
  assert.deepEqual(offenders, [], `invite-code literals must not ship in src/: ${offenders.join(', ')}`);

  const field = stripComments(readRepoFile('src/components/auth/InviteTokenField.tsx'));
  // This one file is also scanned BARE, because the codes appeared unquoted in
  // JSX text (the on-screen "use codes …" hint) where the quoted form misses them.
  assert.ok(!/[A-Z]{2,4}-[A-Z]{3,6}-\d{3}/.test(field), 'no advertised invite code may remain in the field');
  assert.ok(
    !/role:\s*['"]tenant_admin['"]/.test(field),
    'the client must never resolve a privileged role from a local fixture',
  );
  assert.ok(
    !/e\.g\.\s*[A-Z]/.test(field),
    'placeholders must not advertise a working token format',
  );
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test scripts/security-guardrails.test.ts`
Expected: FAIL — `AssertionError: invite-code literals must not ship in src/: src/components/auth/InviteTokenField.tsx`. Verified baseline 2026-10-08: **exactly one** file under `src/` matches the quoted shape today, and it is this one, so the assertion has no other offender to explain away.

- [ ] **Step 3: Write minimal implementation**

Delete the fixture map and the on-screen hints; on Functions unavailability, fail honestly instead of simulating a grant. The client is never an authorization decision point (`AGENTS.md` §6).

```typescript
// src/components/auth/InviteTokenField.tsx — replace the simulated fallback
// (previously a hard-coded map of working codes, one granting tenant_admin)
// and the "For review testing, use codes …" help line.
if (!callableAvailable) {
  // No client-side simulation: a locally resolved "success" would mint a
  // privileged session with no server attestation. Surface it instead.
  setInviteError('Invitations cannot be validated right now. Please retry shortly.');
  addLog('Invite validation unavailable (Functions not reachable); refusing to simulate a grant.', 'error');
  setIsSubmittingInvite(false);
  return;
}
```

Replace `:212` with `placeholder="Enter the invitation token you received"` and delete the `:256` help span.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test scripts/security-guardrails.test.ts && npm run build`
Expected: `# fail 0`; build succeeds. Then re-run the bundle probe from Task 2 Step 5 — still `0`.

- [ ] **Step 5: Commit**

```bash
git add src/components/auth/InviteTokenField.tsx scripts/security-guardrails.test.ts
git commit -m "fix(security): remove client-side invite fixtures and simulated tenant_admin grant"
```

---

## Task 4 — Stop `/api/onboard` from minting a role from the request body

Closes the `server.ts:7011` fallthrough (Q4b) and the raw-claims read at `:7004-7005`. The caller's role becomes whatever the **shared resolver** says they already hold; a body `role` is accepted only from an existing `super_admin`, and only within the allowlist. Preserves the legitimate claim-refresh use in `TenantSwitcher.tsx:162`.

**Files:**
- Modify: `server.ts:7004-7011` (+ the `setCustomUserClaims` payload at `:7073-7074`)
- Modify: `src/components/TenantSwitcher.tsx:173` (stop sending `role` at all)
- Modify: `src/pages/auth/OnboardPage.tsx:428` and `:520` (drop the self-declared `role: 'tenant_admin'`)
- Modify: `scripts/security-guardrails.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
test('/api/onboard cannot mint a role from the request body', () => {
  const body = stripComments(routeBlock(serverCode, '/api/onboard'));

  // Role must come from the resolved identity, never from the caller's body.
  assert.ok(
    !/decodedToken\.role\s*\|\|/.test(body),
    '/api/onboard must not fall through from a token role to a body role',
  );
  assert.match(body, /identity\.role/, '/api/onboard must derive the role from resolveRequesterIdentity');
  assert.match(body, /resolveRequesterIdentity|auth\.identity/, '/api/onboard must use the shared resolver result');

  // Non-super callers are refused outright when they ask for a different role.
  assert.match(
    body,
    /isSuper[\s\S]{0,600}?403/,
    'a caller may not self-assign any role they do not already hold',
  );

  // The legacy dev convenience must not return.
  assert.ok(!/role\s*\|\|\s*'tenant_admin'/.test(body), 'no implicit tenant_admin default');
});

test('client join/switch flows no longer self-declare a role', () => {
  for (const rel of ['src/pages/auth/OnboardPage.tsx', 'src/components/TenantSwitcher.tsx']) {
    const code = stripComments(readRepoFile(rel));
    assert.ok(!/role:\s*'tenant_admin'/.test(code), `${rel} must not request tenant_admin from the client`);
    assert.ok(!/role:\s*profile\?\.role/.test(code), `${rel} must not echo a role into the onboard body`);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test scripts/security-guardrails.test.ts`
Expected: FAIL — `/api/onboard must not fall through from a token role to a body role`.

- [ ] **Step 3: Write minimal implementation**

`server.ts` — replace `:7004-7011`:

```typescript
      // Identity is whatever the shared resolver attests (claims-first,
      // deny-by-default: an unresolved caller has role === null). The request
      // body is never a role source — see CONFLICT-009 / IMP-002.
      const { identity } = (req as AuthedRequest).auth;
      const callerRole: string | null = identity.role;
      const isSuper = identity.isSuperAdmin === true;

      if (role && !ASSIGNABLE_ROLES.includes(role)) {
        return res.status(400).json({ error: 'Invalid role: must be standard_user, tenant_admin, or super_admin' });
      }
      if (role && role !== callerRole && !isSuper) {
        return res.status(403).json({ error: 'Forbidden: a caller can only provision the role they already hold' });
      }
      if (role === 'super_admin' && !isSuper) {
        return res.status(403).json({ error: 'Forbidden: Only super_admin can assign super_admin role' });
      }

      const targetRole = isSuper && role ? role : callerRole;
      if (!targetRole) {
        return res.status(403).json({ error: 'Forbidden: this account has no attested role and cannot self-provision one' });
      }
```

`src/components/TenantSwitcher.tsx:168-176` — send only the tenant (the endpoint refreshes claims from the caller's existing role):

```typescript
        body: JSON.stringify({ tenantId, tenantName }),
```

`src/pages/auth/OnboardPage.tsx:428` and `:520` — drop the `role: 'tenant_admin'` key. Keep the surrounding `preferences` payload (`:521-525`) intact.

> **Scope note (must be surfaced in the PR body, not silently absorbed):** after this change, a brand-new account can no longer become `tenant_admin` of a workspace it creates through `/api/onboard`. That is the intended `IMP-002` acceptance ("joining a tenant requires a membership record or invite", `docs/specifications/06-IMPLEMENTATION-PLAN.md:308`), but the *provisioning record itself* is `IMP-004` (`members`, complexity `L`) and is **not** in this plan. Until `IMP-004` lands, self-serve workspace creation must go through an explicit admin path. Do not paper over this by re-adding a default role.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx tsx --test scripts/security-guardrails.test.ts` → `# fail 0`.
Run: `npx tsc --noEmit` → 0 errors (the removed `role` key in the two client bodies is type-compatible; `tenantId`/`tenantName` remain required per `server.ts:6989-6991`).
Run: `npx eslint "src/" server.ts --quiet` → clean.

- [ ] **Step 5: Commit**

```bash
git add server.ts src/components/TenantSwitcher.tsx src/pages/auth/OnboardPage.tsx scripts/security-guardrails.test.ts
git commit -m "fix(security): derive onboard role from attested identity instead of request body"
```

---

## Task 5 — Replace the dev workflow the seed block existed for

Without this, "the fix" removes the only way anyone had of creating a `tenant_invites` document (Q3: no supported mint path exists today). The replacement is emulator-only tooling plus the env-supplied dev fixture introduced in Task 2, so the shipped path never materialises an invite.

**Files:**
- Modify: `scripts/emulator-seed.mjs` (append a `tenant_invites` seeding step; it already targets `127.0.0.1:18080`)
- Create: `scripts/qa/dev-seed-invites.mjs` (prints the `DEV_SEED_INVITES` JSON a developer should paste into `.env.local`; emits emulator-only test codes, never a production code)
- Modify: `scripts/emulator-seed.mjs` `FILE:` header (add the new responsibility under `KEY ELEMENTS` / `CHANGE NOTES`)

- [ ] **Step 1: Write the failing test**

```typescript
test('local invite fixtures come from dev tooling, not the server route', () => {
  const seed = stripComments(readRepoFile('scripts/emulator-seed.mjs'));
  assert.match(seed, /tenant_invites/, 'the emulator seed script must own invite fixtures');

  const helper = stripComments(readRepoFile('scripts/qa/dev-seed-invites.mjs'));
  assert.match(helper, /DEV_SEED_INVITES/, 'a documented env-supplied fixture source must exist');

  const inviteBody = stripComments(routeBlock(serverCode, '/api/invite/validate'));
  assert.ok(!/tenant_admin/.test(inviteBody), 'the invite route body must not hard-code a privileged role');
  assert.ok(!/['"][A-Z]{2,4}-[A-Z]{3,6}-\d{3}['"]/.test(inviteBody), 'no shipped invite fixture literal may remain');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test scripts/security-guardrails.test.ts`
Expected: FAIL — `the emulator seed script must own invite fixtures` (`scripts/emulator-seed.mjs` has no `tenant_invites` reference today; confirmed by `grep -rn "invite" scripts/*.mjs`).

- [ ] **Step 3: Write minimal implementation**

`scripts/emulator-seed.mjs` (guarded so it can never point at live `(default)`):

```javascript
// Invite fixtures for local development. Replaces the auto-seed branch that was
// removed from POST /api/invite/validate. Emulator-only: refuses to run without
// FIRESTORE_EMULATOR_HOST, so it cannot write to the live project.
async function seedInviteFixtures(db) {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('Refusing to seed invites without FIRESTORE_EMULATOR_HOST (emulator only).');
  }
  const fixtures = [
    { code: process.env.SEED_INVITE_STANDARD_CODE, doc: { tenantId: 'tenant-alpha', tenantName: 'Tenant Alpha', role: 'standard_user', active: true, usedCount: 0, maxUses: 25, claimedBy: [] } },
    { code: process.env.SEED_INVITE_ADMIN_CODE,     doc: { tenantId: 'tenant-beta',  tenantName: 'Tenant Beta',  role: 'tenant_admin',  active: true, usedCount: 0, maxUses: 5,  claimedBy: [] } },
  ].filter((f) => Boolean(f.code));
  for (const { code, doc } of fixtures) {
    await db.collection('tenant_invites').doc(String(code).trim().toUpperCase()).set(doc, { merge: true });
  }
  console.log(`[EMULATOR SEED] tenant_invites fixtures written: ${fixtures.length}`);
}
```

`scripts/qa/dev-seed-invites.mjs`: emits `DEV_SEED_INVITES='{"<LOCAL-ONLY-CODE>":{…}}'` for `.env.local` plus a `README` pointer, and prints a warning that any code emitted here is a **local-only** string that must never be issued to a real user.

- [ ] **Step 4: Run to verify it passes**

Run: `npx tsx --test scripts/security-guardrails.test.ts` → `# fail 0`.
Behavioural proof, emulator only (never against `(default)`; `scripts/qa/` already exists):

```bash
npx firebase-tools emulators:exec --only firestore "node scripts/emulator-seed.mjs" \
  | grep -c "tenant_invites fixtures written: 2"
```
Expected: `1` (the script's own summary line), and the whole run stays on `127.0.0.1:18080`. Then prove the guard: run `node scripts/emulator-seed.mjs` with `FIRESTORE_EMULATOR_HOST` unset → it must throw `Refusing to seed invites without FIRESTORE_EMULATOR_HOST (emulator only).` and write nothing.

- [ ] **Step 5: Commit**

```bash
git add scripts/emulator-seed.mjs scripts/qa/dev-seed-invites.mjs scripts/security-guardrails.test.ts
git commit -m "feat(devx): move invite fixtures into emulator-only seed tooling"
```

---

## Task 6 — Make the new invariants survive refactors in CI

CI runs only eslint/tsc/build/`capewise-quality.regression.test.ts` (`.github/workflows/ci.yml:87-96`); `security-guardrails.test.ts` is not wired in. The P0 invariants must therefore exist in the file CI actually executes, or they silently rot. Do **not** invent a `test:security` script — that name is a documented phantom (`AGENTS.md` §11).

**Files:**
- Modify: `src/services/planning/capewise-quality.regression.test.ts` (add `check()` entries near the existing static `server.ts` cases at `:369`, `:904`)
- Modify: `.github/workflows/ci.yml` (add a step running the Node test runner over `scripts/*.test.ts`)

- [ ] **Step 1: Write the failing check**

```typescript
  // 33. Invite redemption: no shipped seed fixtures, single-use enforced,
  //     and onboard never mints a role from the request body (PBI-002 / IMP-002).
  await check('security/invite-redemption-closure', async () => {
    const src = readRepo('server.ts');
    const body = src.slice(src.indexOf("app.post('/api/invite/validate'"), src.indexOf("app.post('/api/add-member'"));
    assert.ok(!/seedInvites/.test(body), 'invite handler must not carry a seed fixture table');
    assert.ok(!/inviteRef\.set\s*\(/.test(body), 'invite handler must not write invite docs');
    assert.match(body, /planInviteRedemption/, 'redemption must route through the policy module');
    assert.match(body, /DEV_SEED_ENABLED/, 'any seeding path must sit behind the dev opt-in');
    assert.ok(!/['"][A-Z]{2,4}-[A-Z]{3,6}-\d{3}['"]/.test(body), 'no quoted invite-code literal may be shipped');

    const onboard = src.slice(src.indexOf("app.post('/api/onboard'"), src.indexOf("app.post('/api/invite/validate'"));
    assert.ok(!/decodedToken\.role\s*\|\|/.test(onboard), 'onboard must not fall back to a body-supplied role');
    assert.ok(!/role\s*\|\|\s*'tenant_admin'/.test(onboard), 'onboard must not default to tenant_admin');
  });
```

- [ ] **Step 2: Run to verify it fails first, then passes**

Run: `npm run test:quality`
Expected before the code lands: `FAIL security/invite-redemption-closure — invite handler must not carry a seed fixture table` (exit non-zero, summary shows the failure count incremented).
Expected after Tasks 1–5: `PASS security/invite-redemption-closure`, `0 failures`.

- [ ] **Step 3: Wire the Node-runner suites into CI**

```yaml
      - name: Security guardrail unit tests
        run: npx tsx --test scripts/security-guardrails.test.ts scripts/auth-guard.test.ts scripts/invite-redemption.test.ts
```

Place it after the existing `npx tsx src/services/planning/capewise-quality.regression.test.ts` step (`.github/workflows/ci.yml:96`), inside the `validate` job, and keep the action versions owned by `ci.yml` (do not restate them elsewhere).

- [ ] **Step 4: Verify**

Run: `npx tsx --test scripts/security-guardrails.test.ts scripts/auth-guard.test.ts scripts/invite-redemption.test.ts` → `# fail 0`.
Run: `npm run security:scan` → zero findings (the new fixture paths must contain no real credential).
Run: `npm run build` → succeeds; re-run the Task 2 Step 5 bundle probe → `0`.

- [ ] **Step 5: Commit**

```bash
git add src/services/planning/capewise-quality.regression.test.ts .github/workflows/ci.yml
git commit -m "test(security): pin invite redemption invariants into the CI regression suite"
```

---

## 2. Regression Risks and How Each Is Tested

| Risk | Evidence it is real | Mitigation / test |
|---|---|---|
| **Existing paid/onboarded users lose access.** Redemption is the only claim-minting path for invite-joined members (`OnboardPage.tsx:360`); if the new `tenant-conflict` rule fires for users already in the invite's tenant, they lock out. | `server.ts:7147-7215` today overwrites `tenantId`/`roles` and re-mints claims. | `tenant-conflict` compares the **resolved** `identity.tenantId` to `invite.tenantId` and only rejects a genuine mismatch; same-tenant re-entry still resolves `ok`, so an existing member re-fetching claims keeps working. Proven by Task 1 case `a valid first claim resolves ok` + Task 4 `#fail 0` on the onboard suite; verify with `npx tsx --test scripts/invite-redemption.test.ts`. |
| **Tenant switching breaks.** `TenantSwitcher` POSTs `/api/onboard` to refresh claims (`TenantSwitcher.tsx:162-176`). | Removing the body role changes that request's payload shape. | Task 4 keeps `tenantId`+`tenantName` as the whole contract and derives role from identity; the switcher already calls `getIdToken(true)`/`signInWithCustomToken` (`:192-196`) which the endpoint still returns (`server.ts:7077-7079`). Test: Task 4 Step 4 `npx tsc --noEmit` + the client-literal case in Task 4 Step 1. |
| **Workspace creation by non-admins breaks.** `OnboardPage.tsx:428, 520` ask for `tenant_admin` explicitly. | Task 4 makes that a 403 for an unrole-d caller. | **Accepted, and stated as a blocker rather than hidden:** the replacement (a membership/provisioning record) is `IMP-004` (complexity `L`). Ship Task 4 only with the `MS-02` note and a `docs/planning/15-NEXT-WORK-QUEUE.md` entry; do not re-add the default to make the screen "work". |
| **Local development loses its invite fixtures** (the stated purpose of the seed block, `server.ts:7107`). | No supported mint path exists at all — `/api/admin/invite` writes `adminInvites`/`tenantUsers`, not `tenant_invites` (`server.ts:3398-3416`). | Task 5 is a hard dependency of Task 2: emulator-only `seedInviteFixtures` + `DEV_SEED_INVITES`, both refused outside the emulator. Test: Task 5 Step 4 `emulators:exec` run printing `tenant_invites fixtures written: 2`. |
| **Already-materialised seed docs stay live in production** (the `active: true` doc written by `:7131` outlives the code change). | `server.ts:7108-7132` writes into the live collection. | Rollback-safe remediation: enumerate and deactivate them via a one-off Admin script run against the emulator first, then live, only with explicit approval. Probe = UNRESOLVED-1. Do **not** bulk-delete before inventorying. |
| **Callable and Express paths diverge further.** `functions/src/invite.ts` already enforces `claimedBy`/`expiresAt` (`:139-161`). | Two field sets (`:132` vs `server.ts:7143`). | UNRESOLVED-2 decides the superset before coding; Task 1 keeps the callable untouched. Note the decision in `docs/specifications/05-BACKEND-SCHEMA.md` §24 during the docs pass. |
| **Existing members created under the permissive model have claims that no longer match any doc.** | `IMP-002` risk column: "needs backfill" (`docs/specifications/06-IMPLEMENTATION-PLAN.md:308`). | Explicitly out of scope for Tasks 1–5; record as a follow-up requiring its own approval gate (data-transforming migration). Probe: sample `users/{uid}` docs whose `roles[0]` matches no invite or membership. |

## 3. Rollback

- Every task is an independent commit on a single `fix/pbi-002-invite-seeding-escalation` branch off the dynamically resolved trunk (`git rev-parse --abbrev-ref origin/HEAD` → `origin/master` today; never hardcode). Revert by `git revert <sha>` in reverse task order — Tasks 3, 5 then 2, 4, 6 are safe; **never revert Task 2 alone while Task 5 has shipped**, because the shipped path then redisplays the fixture table while the dev tooling also writes invites.
- Deploy order: `npm run build && firebase deploy --only hosting` covers Tasks 3–4 client changes; the API is `server.ts` on Azure App Service (`AGENTS.md` §12) — deploy it with `npm run deploy:azure` and immediately re-probe `GET /api/health` plus the bundle literal probe from Task 2 Step 5.
- Task 6's CI step is the only change that can be reverted with zero user impact if the new unit files are flaky; keep it a separate commit for exactly that reason.
- If a live member is locked out by `tenant-conflict`, the fastest safe rollback is to redeploy the pre-Task-2 server build; the seed docs are already active in Firestore, so restoring the old binary restores access without touching data. Record the incident in `.ai-memory/` per `AGENTS.md` §11 and reopen the vector explicitly rather than silently.

## 4. Definition of Done

- [ ] Tasks 1–6 merged; `server.ts` contains no invite-code literal and no `inviteRef.set` inside `/api/invite/validate`.
- [ ] `npx tsx --test scripts/invite-redemption.test.ts scripts/security-guardrails.test.ts scripts/auth-guard.test.ts` → `# fail 0`.
- [ ] `npm run test:quality` → `0 failures`, including `security/invite-redemption-closure`.
- [ ] `npx tsc --noEmit` → 0 errors; `npx eslint "src/" server.ts --quiet` → clean; `npm run build` → succeeds; `npm run security:scan` → zero findings.
- [ ] Bundle probe prints `invite-shaped literals in bundle: 0` for both `dist/server.cjs` and the client bundle output.
- [ ] Negative cases all demonstrated: unknown code → 404, inactive → 400, exhausted → 400, expired → 410, repeat uid → 403, already-tenanted caller into another tenant → 403, non-super caller requesting `super_admin` → 403, fresh account requesting `tenant_admin` via body → 403, and **zero** invite docs written when `ALLOW_DEV_SEED` is unset.
- [ ] Local dev path documented and re-tested: emulator seeding works without any server-side fixture.
- [ ] Docs pass run (`docs-writer`, `AGENTS.md` §11): `CONFLICT-009` line-number precision, `RISK-002`, `MS-02` completion evidence, `docs/specifications/evidence/03-data-model.md:88,170` seed-reference removed, and the UNRESOLVED-2 field-set decision recorded in `05-BACKEND-SCHEMA.md`.
- [ ] `.ai-memory/` session note written per `AGENTS.md` §11 step 3.
- [ ] The `IMP-004` follow-up (membership record for tenant joins) and the claims backfill are opened as explicit backlog items, not absorbed here.

**Priority:** `P0` (carried from `05-PRODUCT-BACKLOG.md:49`, `06-TECHNICAL-ENABLER-BACKLOG.md:21`, `docs/specifications/06-IMPLEMENTATION-PLAN.md:308`; `RISK-002` severity `CRITICAL`).
**Complexity:** `M` — matching `docs/specifications/06-IMPLEMENTATION-PLAN.md:308`. Note the conflict: `05-PRODUCT-BACKLOG.md:49` and `06-TECHNICAL-ENABLER-BACKLOG.md:21` both say `S`; the `M` in the owner spec is the one consistent with Tasks 1–6 (a new module, a new test file, two shipped surfaces, and a client payload change). No hour estimate is given anywhere in this plan — the repo has no velocity evidence, so any figure would be invented.

**Status:** `PLANNED`. The privilege-escalation vector described in `CONFLICT-009` and `RISK-002` remains **OPEN**: this pass modified no application code, no config, no schema, and no `firestore.rules`.

---

### Cross-references (link, do not restate)

`AGENTS.md` §6 (role model, claims-first authorization, enforcement triangle), §11 (gates, branch discipline, completion protocol), §12 (deploy surfaces). `docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md` → `CONFLICT-009`. `docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md` → `RISK-002`. `docs/planning/05-PRODUCT-BACKLOG.md` → `PBI-002`. `docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md` → `ENAB-002`. `docs/planning/10-DELIVERY-WAVES.md` → `IMP-002`, `MS-02`. `docs/planning/12-QUALITY-GATES.md` → `GATE-04`, `GATE-05`, `GATE-06`. `docs/planning/15-NEXT-WORK-QUEUE.md` → `#2`. `docs/specifications/06-IMPLEMENTATION-PLAN.md` §9 → `IMP-001` (PBI-001, route-guard parity, deliberately not planned here), `IMP-003`, `IMP-004`. `docs/specifications/evidence/01-auth-roles.md:261-262`, `docs/specifications/evidence/03-data-model.md:88,170`. `docs/engineering/domains/tenancy-and-authorization.md`.

*End of Implementation Plan PBI-002 / ENAB-002 / IMP-002*
