<!--
FILE: docs/refactoring/08-worktree-wipe-and-recovery.md
PURPOSE: Incident record for the mid-slice loss of all uncommitted refactoring work in this shared worktree,
         the recovery path, and the re-verification that proves the recovered tree matches the pre-loss state.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES:
  - 2026-11-06: A concurrent agent's `git rebase --abort` discarded this worktree's uncommitted state at
    10:41 SAST. All slice D/E/F/G modules and ledgers 03-07 vanished. Everything was recovered from a
    parking commit and re-verified; details and the operational rule follow.
-->

# Refactoring Ledger — 08: worktree wipe, recovery, and re-verification

## What happened
Mid-way through Slice G verification, `docs/refactoring/` ceased to exist entirely — tracked files
included — and `git status` reported a **clean** tree. This was not a read race (an earlier
transient `File does not exist` in this session was one; this was not).

Snapshot taken atomically:

| Observation | Value |
|---|---|
| branch / HEAD | `feat/refactor-server-places` @ `ee4184ee` (unchanged) |
| `git status --short` | **empty** |
| `server.ts` | 8,991 lines (back to HEAD content; slices D/F/G gone) |
| `src/server/routes/` | `propertyNotesRoutes.ts`, `fieldObservationsRoutes.ts`, `earthEngineRoutes.ts`, `geocodeRoutes.ts` **absent** |
| `docs/refactoring/` | **directory absent** |

**Cause (FACT, `git reflog`):**
```
ee4184ee HEAD@{0}: rebase (abort): returning to refs/heads/feat/refactor-server-places
fa48a423 HEAD@{4}: rebase (start): checkout origin/master
```
A concurrent agent started a rebase onto `origin/master`, then aborted it. The abort restored the
branch tip and discarded the worktree's uncommitted state. The brief's premise that `server.ts` and
`MapPage.tsx` have exclusive ownership was therefore false for the whole session; 26 registered
worktrees and several live agent processes share this repository.

## Recovery
`git log --all --diff-filter=A -- <paths>` located the work intact in a parking commit made **one
minute before** the wipe:

```
3b6da4878c5a09aae049844ca3f0a5371bd35de2
Fri Nov 6 10:40:50 2026 +0200
WIP: park claude in-flight edits + AnalyticsPage extraction before rebase
```

It contained all six route/test modules and ledgers 04-07, including Slice G's
`req.body` fix (the parked `fieldObservationsRoutes.ts:112` is the *reverted*, unguarded
destructure — the correction was captured, not lost).

**Deliberate scope limit:** only this campaign's own files were restored, via
`git show 3b6da487:<path> > <path>` (working-tree write, index untouched). `server.ts` was **not**
restored from that commit, because it also carried the other agent's uncommitted geocode extraction —
including the pathless `app.use(geocodeLimiter, requireAuth(), …)` auth shadow recorded in ledger 06.
Adopting it would have silently imported another agent's security-relevant change into this branch
without authorization. Instead the three splices were **re-applied by hand onto clean HEAD**.

## Re-splice and a defect it caught
A content-anchored script replaced the earth-engine, property-notes and field-observations blocks,
inserting imports and the two deps objects. Its own verification step then caught a bug in the
script: the range end was computed as "next `// <letter>.` section marker", which for the
field-observations block resolved to `// F.` — so only the GET handler was replaced while the
replacement text registered a POST, leaving **`POST /api/db/field-observations/:propertyId`
registered twice**. `tsc` did not flag it and would not have; the leftover was removed by hand and a
duplicate-registration sweep was added to the audit.

Lesson kept: a splice script must verify *its own* output. Anchoring the end of a range on the next
sibling marker silently truncates multi-handler blocks.

## Re-verification (commands actually run, recovered tree)
Structural equivalence against `git show HEAD:server.ts`:

| Check | Result |
|---|---|
| `app.<method>(` registration counts, grouped by method | **IDENTICAL** |
| distinct `'/api/…'` path literals (137 of them) | **IDENTICAL** |
| leftover inline handlers for the three families | **NONE** |
| duplicate `(method, path)` registrations | none for this campaign's routes (2 pre-existing, see below) |

Gates:

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **exit 0, 0 errors** |
| `npx tsx --test src/server/routes/*.test.ts` | **97/97 PASS** |
| `npx tsx --test scripts/route-auth-parity.test.ts` | **4/4 PASS** (unmodified) |
| `npm run test:authz` | **68/68 PASS**, exit 0 |
| `npm run test:quality` | **411/411 PASS**, exit 0 |
| `npm run build` | **exit 0** (`built in 3.85s`, `dist/server.cjs 23.4mb`) |
| `npx eslint "src/" server.ts --quiet` | **exit 1 — the same 4 pre-existing `server.ts` errors, none new** |

Runtime probe — meaningful again, because this base has **no** pathless-`requireAuth` shadow:

| Route | Registration | Expected | Observed |
|---|---|---|---|
| `/api/health` | public | 200 | **200** |
| `/api/earth-engine/status` | slice D, public | 200 | **200** `{"configured":true,…}` |
| `/api/earth-engine/catalog` | slice D, public | 200 | **200** real catalog JSON |
| `/api/db/property-notes/P1` | slice F + inline `requireAuth()` | 401 | **401** `missing bearer token` |
| `DELETE /api/db/property-notes/N1` | slice F + inline `requireAuth()` | 401 | **401** |
| `/api/db/field-observations/P1` | slice G + inline `requireAuth()` | 401 | **401** |

This closes the gap ledger 06 had to leave open: the extracted handlers are now proven to serve real
responses over HTTP, and the inline guards are proven to be the component rejecting unauthenticated
calls.

## Operational rule adopted
1. **Re-check tree state before every splice and before every gate run** — `git status --short`,
   `git rev-parse --short HEAD`, and a line count for the file being edited. If HEAD moved or the
   tree went clean unexpectedly, stop and diagnose before writing.
2. **Never trust a line count across a slice boundary** while other writers are live; anchor on
   content, and verify the anchor set is unique.
3. **A splice script must audit its own output** (registration-count diff + duplicate scan), not
   just report success.
4. Working toward an isolated worktree for this campaign is advisable, but creating one is a
   Git-level action left to the owner's call.

## Pre-existing defects found during the audit (not introduced here, not fixed)
- **Duplicate solar route registrations.** `POST /api/solar/sites` and
  `GET /api/solar/sites/:siteId` are each registered twice (`server.ts:6605/6609` and
  `6730/6734`, the second pair being `(req: any, res: any)` handlers). **FACT: `git show HEAD:server.ts`
  contains 2 of each**, so this predates the campaign. Express first-match wins, so the second pair
  is dead code. Needs its own ticket — deciding *which* implementation is authoritative is a
  behavior question, not a refactor.
- `server.ts` unused imports ×4 (`generateManifest`, `assessPermissions`, `checkTariffStaleness`,
  `generateDossierPdf`), invisible to CI because the registered lint gate covers only `src/`.
- The ledger-06 pathless-`requireAuth` shadow — **absent from HEAD**, so it exists only in the other
  agent's uncommitted/parked work. It must not be merged as-is.

## Current state
`server.ts` 8,893 lines with slices C (from HEAD), D, F, G applied; `src/server/routes/` carries
`earthEngineRoutes`, `propertyNotesRoutes`, `fieldObservationsRoutes` plus their tests; ledgers
04-08 present. Nothing committed, pushed, or deployed. MapPage slice E is **not** recovered: it lived
only in `src/pages/app/MapPage.tsx` and `src/pages/app/map/*`, and `MapPage.tsx` is back at HEAD —
that extraction needs re-applying and is recorded as open work in ledger 05's scope.
