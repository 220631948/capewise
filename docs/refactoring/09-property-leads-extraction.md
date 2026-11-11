<!--
FILE: docs/refactoring/09-property-leads-extraction.md
PURPOSE: Implementation ledger for refactor Slice H — extracting the two
         /api/db/property-leads/:propertyId handlers out of the startServer()
         closure in server.ts into a dependency-injected module. Records the
         source evidence, the decisions about which pre-existing defects to
         preserve, and the actual verification output.
LAST-VERIFIED: 2026-11-06 (worktree refactor/server-route-slices-20261106)
CHANGE NOTES:
  - Written after the slice, from the commands actually run; every number below
    is a command tail, not a recollection.
-->

# Slice H — `/api/db/property-leads/:propertyId` extraction

## Scope

| route | before | after |
|---|---|---|
| `GET /api/db/property-leads/:propertyId` | inline at `server.ts:5471` | `createListPropertyLeadsHandler(deps)` |
| `POST /api/db/property-leads/:propertyId` | inline at `server.ts:5490` | `createSavePropertyLeadHandler(deps)` |

New files: `src/server/routes/propertyLeadsRoutes.ts`, `src/server/routes/propertyLeadsRoutes.test.ts`.
`server.ts` 8847 → 8815 lines (−32), including the header note.

Same convention as slices D/F/G: **registration and `requireAuth()` stay inline** at the original
sites, so `scripts/route-auth-parity.test.ts` keeps text-matching the guard beside the path literal.
Deps injected: `getDb`, `getAdminApp: () => adminApp`, `getPropertyLeads`, `savePropertyLead`.

## Source facts this slice rests on

- `getPropertyLeads(propertyId, firestoreDb, scope: RequesterScope)` — `src/db/operations.ts:435`.
  The scope argument is a **required** parameter, so unlike property-notes there is no unscoped
  call path to protect against; the signature already forbids it.
- `savePropertyLead(propertyId, item, firestoreDb)` — `src/db/operations.ts:494`. `item` requires
  `userUid`, `userEmail`, `clientName`, `clientContact`, `interestLevel`; `notes` and `budgetZar` optional.
- Both were already imported into `server.ts` (lines 253-254), so the extraction added no new
  import beyond the module itself.

## Behaviors deliberately preserved (each is a contract, not an oversight)

1. **`req.body` destructured outside the `try` on POST.** A bodyless POST therefore throws before
   the try block and surfaces as Express's default 500 rather than the JSON `{ error }` contract.
   Characterized by a test that asserts the JSON contract is *absent*.
2. **`budgetZar: budgetZar ? Number(budgetZar) : undefined`.** Truthiness, not nullish: `0` and `''`
   become `undefined`; `'abc'` becomes `NaN` and is forwarded to the service unchanged. Two tests
   pin both quirks.
3. **Two different `propertyId` coercions** between GET and POST (destructure-then-String vs.
   String-up-front). Identical result; the shapes were not normalized.
4. **Guard order**: `getDb()` first, then `!adminApp || !db` → 500, before any parameter is read.
   Three falsy-shape tests assert no read *and* no write may run.
5. **`userEmail` falls back to `''`** when the verified token has no email.

Fixing 1 or 2 would be an API change; out of scope for a refactor slice, and recorded instead.

## Tests: 27, written before the splice

Security-relevant: scoping from the token, elevation only from the resolved identity, query-string
identity ignored, attribution from token not body, three fail-closed shapes, and four positive
controls (omit scope / fabricate super_admin / skip the guard / **one asserting the predicate does
NOT flag a correct handler**).

Three defects were found in my own test code before any production file was touched:

- The stub guard resolved `uid` from the `X-Test-Uid` header but built `email` from the *default*
  caller, so `POST uses the header-stubbed token uid` failed 26/27. The handler was right; the
  fixture was self-inconsistent. Fixed by resolving the uid once.
- An initial fail-closed loop expressed "adminApp undefined" through a fixture where `undefined`
  means "use the default truthy stub", so that iteration never reached the branch. Replaced with
  three explicit falsy inputs (`null`, `false`, `db: null`).
- The first positive control asserted `deepEqual(seen, [])` against a mutant that pushed into
  `seen` — it would have failed for the wrong reason. Reworked into a shared `scopeRegression()`
  predicate applied to mutant and correct handler alike.

## Verification

```
npx tsc --noEmit                                  → 0 errors
npx eslint "src/" --quiet                         → 0 problems
npx tsx --test src/server/routes/propertyLeadsRoutes.test.ts
                                                 → tests 27, pass 27, fail 0
npx tsx --test scripts/route-auth-parity.test.ts  → tests 4, pass 4, fail 0
npx tsx --test scripts/route-reachability.test.ts → tests 4, pass 4, fail 0
      (property-leads added to PRIVATE_FAIL_CLOSED; live unauthenticated 401 asserted)
npm run test:quality                             → tests 411, pass 411, fail 0
npm run build                                    → SPA + dist/server.cjs OK
```

Splice self-audit (the script that moved the block) verified before writing: anchors unique, both
registrations present exactly once, no leftover inline handler or error contract, block size bounded.
This exists because an earlier slice's splice script replaced only a GET while registering a POST,
producing a **duplicate `POST /api/db/field-observations/:propertyId`** that `tsc` did not flag.

## Not verified

- No valid-token run against the real `requireAuth` guard — no Firebase credentials here. The 401
  reject path is covered live; `decodedToken.uid` / `identity.isSuperAdmin` resolution is not.
- The `isSqlActive()` branch inside `getPropertyLeads` / `savePropertyLead` (Postgres path) is not
  reached; the injected fakes stand in for the whole service.
- `getPropertyLeads` scoping is asserted at the **route → service boundary**. Whether the service's
  Firestore query actually filters by that scope is `operations.ts`'s contract, which this slice did
  not examine.

## Next

`/api/db/sync-user` (`server.ts:5413`), then the `/api/admin/*` family, which needs genuine test
migration rather than a copy.
