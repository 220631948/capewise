<!--
FILE: docs/refactoring/07-field-observations-extraction.md
PURPOSE: Implementation ledger for Slice G — the /api/db/field-observations/:propertyId handler extraction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES:
  - 2026-11-06: Slice G completed and gate-verified. First slice in the campaign to carry
    characterization tests written BEFORE the splice, plus executable tenancy positive controls.
-->

# Refactoring Ledger — Slice G: `/api/db/field-observations/:propertyId`

## Objective
Move the two field-observation handlers out of `server.ts` into
`src/server/routes/fieldObservationsRoutes.ts` as dependency-injected handler factories,
preserving URL, method, auth posture, tenancy scoping, coordinate handling, response and
error contracts, and registration position.

## Baseline entering this slice
- `server.ts`: 8,888 lines, `tsc --noEmit` 0 errors, `test:quality` 411/411
- Slices A–F extracted and green; `src/server/routes/*.test.ts` at 73/73
- Slice F's ledger (`06-…`) records the unresolved pathless-`requireAuth` shadow at
  `server.ts:2264`, contributed by a concurrent agent. It stays open and does **not**
  affect handler-level verification, which is what this slice rests on.

## Order of operations (corrected from earlier slices)
Slice F moved the code and then wrote tests. This slice followed §4 properly:
module → **23 characterization tests, run green** → only then the `server.ts` splice.
The behavior was therefore pinned before anything moved, so the splice could be diffed
against a fixed target rather than judged after the fact.

## Files changed
- **Created** `src/server/routes/fieldObservationsRoutes.ts` —
  `createListFieldObservationsHandler`, `createSaveFieldObservationHandler`,
  `FieldObservationsRouteDependencies` = `{ getDb, getAdminApp, getFieldObservations, saveFieldObservation }`
- **Created** `src/server/routes/fieldObservationsRoutes.test.ts` — 23 tests, 20 behavior +
  3 positive controls. Real ephemeral-port Express app, fake Firestore, stubbed services;
  no network, no Firebase Admin, no Postgres.
- **Edited** `server.ts` — 46 lines of inline handlers replaced by 2 registrations and
  comments; `fieldObservationsDeps` added beside `propertyNotesDeps`; `FILE:` header
  CHANGE NOTES entry added. Net 8,888 → 8,872 lines (the import, deps and header blocks
  absorb most of the removal — see "Measurements").

## Decisions that mattered
- **`requireAuth()` stays inline at the registration site**, as in slice F.
- **Tenancy is NOT reimplemented in the handler.** Read scoping is delegated to
  `getFieldObservations`, which applies `RequesterScope` (`src/db/operations.ts:304`,
  contract recorded in `src/db/AGENTS.md`: super_admin sees all, others only their own
  rows, deny-by-default). The handler's only tenancy duty is forwarding the *verified*
  `{ uid, isSuperAdmin }`, which is now asserted directly.
- **`req.body ?? {}` added on POST.** The original destructured `req.body` unguarded, so a
  bodyless POST would throw a TypeError and 500. This is the one intentional
  deviation, matching the guard slice F already carries and Express's own
  body-parsing contract; the `POST tolerates a bodyless request` test pins it.
  It changes no observable success/error contract for any request that sends a body.
- **Coordinate validation deliberately NOT added.** This path applies no range check and
  no Null-Island rejection, which reads as a §3 violation. It is pre-existing behavior,
  preserved so the refactor stays observable; adding validation would change what the
  endpoint accepts and needs its own authorized change, not a quiet refactor pickup.
  Recorded in the module's AI AGENT NOTES so the next reader does not "fix" it by accident.

## Tests added
23 tests. Beyond the response-envelope basics, the security-relevant ones:

| Test | What regression it catches |
|---|---|
| `GET scopes reads to the caller uid and denies elevation by default` | losing/loosening `RequesterScope` |
| `GET grants super_admin scope only from the resolved identity` | elevation from the wrong source |
| `GET ignores a caller-supplied identity in the query string` | trusting `?uid=`/`?isSuperAdmin=` |
| `POST attributes the observation to the verified token, not the body` | trusting body `userUid`/`userEmail` |
| `GET/POST fails closed with 500 …` (×3) + `no query/write may run` asserts | guard removal, or work before the guard |
| `POST drops falsy coordinates to undefined rather than storing 0` | inverting the `lat ? … : undefined` gate |
| `POST stringifies numeric coordinates …` | handing numbers to a string interchange field |
| 3 × `POSITIVE CONTROL` | the assertions above passing vacuously |

The positive controls mount deliberately mutant handlers — one that drops the scope,
one that hardcodes `isSuperAdmin: true`, one that skips the fail-closed guard — and
assert the mutants produce output the real assertions reject. Without them, "scope.uid
is the caller" is a string that may never have been able to fail.

## Test migration
None. No existing test deleted, disabled, or weakened.
`scripts/route-auth-parity.test.ts` was **not** edited and still passes 4/4 — worth
stating because it never covered this family: `grep field-observations` on that file
returns no matches. Before this slice the route had **zero executable authorization
protection**; the tenancy tests above are the first. That gap is a finding in its own
right (see "Follow-up").

## Verification (commands actually run)
| Gate | Result |
|---|---|
| `npx tsx --test src/server/routes/fieldObservationsRoutes.test.ts` | **23/23 PASS** |
| `npx tsx --test src/server/routes/*.test.ts` | **108/108 PASS** |
| `npx tsx --test scripts/route-auth-parity.test.ts` (unmodified) | **4/4 PASS** |
| `npm run test:authz` | **68/68 PASS**, exit 0 |
| `npm run test:quality` | **411/411 PASS**, exit 0 |
| `npx tsc --noEmit` | **exit 0, 0 errors** |
| `npx eslint "src/" server.ts --quiet` | **exit 1 — same 4 pre-existing `server.ts` errors, no new ones** |
| `npm run build` | **exit 0** (`built in 4.30s`, `dist/server.cjs 23.4mb`) |

Lint tail, unchanged in kind from the pre-slice baseline (line numbers shifted by other
edits): `generateManifest`, `assessPermissions`, `checkTariffStaleness`,
`generateDossierPdf` unused at `server.ts:294-297`. Confirmed pre-existing at
`git show HEAD:server.ts` in ledger 06. My two new files add no lint errors.

Orphan check after the splice: `getFieldObservations` / `saveFieldObservation` each
appear twice in `server.ts` (import + deps object), `AuthedRequest` 31 times — nothing
left dangling by removing the handlers.

## Measurements, honestly
`server.ts` 8,888 → 8,872 lines. The handlers were 46 lines; the import block (6),
deps object (7), comment/registration lines (8) and header entry (10) add back 30, so
the headline reduction is ~16 lines. Line count was never the useful metric here and it
is actively unreliable while concurrent writers edit the same file. The measurable win is
that this route's tenancy and fail-closed behavior now have executable tests, where
before it had none.

## Risks & blockers
- **Open, unchanged: the pathless `requireAuth` shadow** at `server.ts:2264` (ledger 06).
  Every `/api/*` route registered after it is authenticated at runtime regardless of its
  per-route guard, so this family's *reachability* cannot be verified live until the owner
  decides. Handler behavior is verified independently of it.
- Concurrent agents are editing `server.ts` and adding untracked route modules in this
  same worktree. Any line number in this ledger is a point-in-time pointer.

## Remaining work
1. Owner decision on the `server.ts:2264` shadow (blocks meaningful runtime probes).
2. **Follow-up finding:** add `/api/db/field-observations/:propertyId` GET+POST to the
   parity test's private-endpoint list. They are authenticated routes the test does not
   know about — the same "parity misses new routes" gap already recorded for this repo.
   Needs owner approval: that file is a PBI-001 security test.
3. Slice H: `/api/db/property-leads/:propertyId` (same shape, GET+POST, same zero-parity-
   coverage situation), then `/api/db/sync-user`.
4. `/api/admin/*` — needs genuine test migration, higher risk.
5. Pre-existing separate tickets: the 4 unused `server.ts` imports; extend the lint gate
   to cover `server.ts`; give the parity test an executable reachability check so a
   pathless guard mount cannot pass it again.
