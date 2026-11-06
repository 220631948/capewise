<!--
FILE: docs/refactoring/10-sync-user-extraction.md
PURPOSE: Implementation ledger for refactor Slice I — POST /api/db/sync-user
         extracted from the startServer() closure — plus the CI finding that
         explains why PR #572 showed no CI at all.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES:
  - Every number is a command tail from this session, not a recollection.
-->

# Slice I — `POST /api/db/sync-user`, and why CI never ran on PR #572

## The slice

| before | after |
|---|---|
| inline handler at `server.ts:5425` | `app.post('/api/db/sync-user', requireAuth(), createSyncUserHandler(syncUserDeps))` |

New: `src/server/routes/syncUserRoutes.ts`, `src/server/routes/syncUserRoutes.test.ts` (14 tests).
`server.ts` 8823 → 8812 lines. Deps injected: `getDb`, `getAdminApp: () => adminApp`, `syncUser`.
`syncUser(uid, email, firestoreDb)` lives at `src/db/operations.ts:92` and writes to Cloud SQL plus
the backup Firestore profile; the route reaches it, not a second write path.

Identity is taken **only** from the verified token, and the handler never touches `req.body`. So:

- a body-supplied `{ uid, email }` is ignored (test), and
- a **bodyless POST succeeds (200)** here — the mirror image of property-leads, whose POST throws
  before its `try` because it destructures `req.body`. Both behaviors are pinned in their own suites
  rather than "unified", because unifying them would change an API contract.
- `decodedToken.email` missing → `''` reaches the service, not `undefined` (test). The fixture needed
  an explicit `null` sentinel to express that; using `undefined` silently meant "derive a default",
  which is why the first run was 13/14. That was a fixture defect, not a handler defect.

Controls: a mutant that syncs the **body-supplied identity** (the self-escalation class named in the
migration brief for the Firebase Function), a mutant that skips the guard, and a
**no-false-alarm control** asserting the predicate does *not* flag the correct handler.

## Reachability gate: method matters

`/api/db/sync-user` was **not** added to `PRIVATE_FAIL_CLOSED`, because that list is probed with GET
and this route registers POST only. An unmatched `/api` path answers 401 on a clean boot, so a GET
assertion would have passed **without the route's `requireAuth` ever running**. Instead the
POST-specific test now loops `[/api/db/field-observations/…, /api/db/sync-user]`, which does match a
route and does exercise the guard. Same reasoning that kept the earlier "unroutable path → 404"
assertion out of this file.

## CI finding: PR #572 has no CI, and this is not a fluke

`.github/workflows/ci.yml:51-56`:

```yaml
on:
  push:
    branches: [ master, main ]
  pull_request:
    branches: [ master, main ]
  workflow_dispatch:
```

A PR whose base is `merge-all-prs-20261105` matches neither `pull_request.branches` filter, so
**the CI & Security Checks job does not run for PR #572 at all**. `gh pr checks 572` showing only
`GitGuardian pass` / `CodeRabbit skipping` was not a queue delay — it is the expected outcome of the
base choice, and it means the base selected in PR #572 carries no CI gate.

Because `workflow_dispatch` is declared, the same workflow can be run on the exact branch head
without opening a second PR or changing any workflow file:

```
gh workflow run ci.yml --ref refactor/server-route-slices-20261106
gh run view 42207973641 --json status,conclusion,jobs
→ conclusion "success"
   Lint, Typecheck & Build   success
   CI & Security Checks      success   (head 0c08baaf)
```

That is the CI evidence for this branch. It is **not** a branch-protection substitute: GitHub
cannot require a check that never ran, so a PR based on a non-trunk branch can be merged with no CI
signal. Sequencing onto `master` is still the owner's call.

## Verification (this slice)

```
npx tsc --noEmit                                  → 0 errors
npx eslint "src/" --quiet                         → 0 problems
npx tsx --test src/server/routes/syncUserRoutes.test.ts → tests 14, pass 14, fail 0
npx tsx --test scripts/route-auth-parity.test.ts  → tests 4, pass 4, fail 0
npx tsx --test scripts/route-reachability.test.ts → tests 4, pass 4, fail 0
npm run test:quality                              → tests 411, pass 411, fail 0
npm run build                                     → SPA + dist/server.cjs OK
```

The splice script asserted before writing: both block anchors unique, the inline registration
present in the removed text, block ≤ 30 lines, exactly one `app.post('/api/db/sync-user'` after
replacement, no leftover inline error contract or `syncUser` call.

## Not verified

- No valid-token run against the real `requireAuth` guard (no Firebase credentials); the live 401 is
  covered by the reachability gate, token→`decodedToken` resolution is not.
- `syncUser`'s actual dual-store writes (Cloud SQL + Firestore) are replaced by the injected fake.
  Whether the service writes correctly is `operations.ts`'s contract, not this slice's.

## Next

The `/api/admin/*` family — higher risk, uses `adminRequireRole([...])` and `impersonateLimiter`, and
needs genuine test migration rather than a copy of this pattern.
