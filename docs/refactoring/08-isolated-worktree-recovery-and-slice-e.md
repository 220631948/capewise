<!--
FILE: docs/refactoring/08-isolated-worktree-recovery-and-slice-e.md
PURPOSE: Implementation ledger for the campaign's relocation to an isolated worktree, the re-applied backend
         slices, and Slice E (collapsing MapPage's duplicate loader/draw-mode logic onto real modules).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES:
  - 2026-11-06: Campaign moved off the shared worktree after two wipes. Slices D/F/G re-applied and
    re-verified from scratch; Slice E implemented, which also fixes the orphan-module defect recorded
    in ledger 05.
-->

# Refactoring Ledger — 09: isolated worktree, re-applied slices, and Slice E

## Where this work lives now
`/home/mr/Desktop/capewise-refactor-slices-20261106`, branch
`refactor/server-route-slices-20261106`, based on `ee4184ee`.

Moved out of `/home/mr/Desktop/capewise` because a peer agent destroyed the uncommitted state there
**twice** — first a `git rebase --abort`, then a second rebase that was still in flight
(`.git/rebase-merge` present, `docs/planning/15-NEXT-WORK-QUEUE.md` left `UU`). The main worktree was
unwritable while that ran. Full incident record: `08-worktree-wipe-and-recovery.md`.

Created additively with `git worktree add … <base>` (no rebase, reset, stash, clean, checkout of the
main tree, or branch rewrite) and following the repo's existing naming convention
(`capewise-<topic>-<date>`). `node_modules` is symlinked from the primary checkout so the real gates
run unmodified. **Nothing is committed**: commit/push remains unauthorized under the brief, so this
work is still recoverable only via `git show 3b6da487:<path>`.

## Backend slices re-applied (D, F, G)
The three extractions were re-applied onto the base by a content-anchored script using **explicit**
end anchors rather than "next `// <letter>.` marker" — the heuristic that caused the duplicate
`POST /api/db/field-observations/:propertyId` registration in the previous attempt. The script now
audits its own output before returning.

Self-audit: 0 leftover inline handlers, 5 inline-`requireAuth` registrations on the extracted routes
(3 property-notes + 2 field-observations), and the only duplicate `(method, path)` pairs reported are
the two pre-existing solar ones.

`server.ts` 8,991 → 8,833 lines. Against base `ee4184ee`: **137 distinct `/api/…` path literals
identical** and **registration counts identical** (3 delete / 68 get / 81 post / 13 use).

## Slice E — MapPage duplicate collapse
The premise matters: `src/pages/app/map/planningOverlayLoader.ts` and `mapDrawModeControl.ts` already
existed, **and MapPage still defined the same two concerns inline**. `grep` for consumers returned
nothing — the orphan-module defect recorded in ledger 05, where a "DONE" extraction had zero
importers while the original code kept running. Two live copies of one rule, free to drift.

Change: delete both inline definitions, import `loadPlanningOverlayServices` and
`applyDrawModeToControl` from the modules, and re-export
`peekPlanningOverlayServices` / `loadPlanningOverlayServices` / `type PlanningOverlayServices` from
MapPage so `MapPageEagerImports.test.tsx` keeps its exact import paths untouched.

Before deleting anything I compared the restored module bodies against the inline code line-for-line:
identical, including the `'edit'` fall-through no-op, the shared-promise dedupe, and the failed-load
`planningOverlayServicesRequest = null` retry clearing.

Orphan check after the change:

| Module | Consumers |
|---|---|
| `planningOverlayLoader` | `MapPage.tsx` |
| `mapDrawModeControl` | `MapPage.tsx` |
| `drawingAnnotationMarkers` | `MapPage.tsx`, `utils/memoSpatial.ts`, `__tests__/MapPageEagerImports.test.tsx` |
| `isLighthouseAudit` | `MapPage.tsx` |

`MapPage.tsx` 7,281 → 7,233 lines. No hook-order change (both moved symbols were module-scope,
outside the component), no lazy-boundary change (the loader keeps its dynamic `import()` form, which
is what PERF-005 depends on), no call-site changes at the `planning_*` gates or the draw-mode sites.

## Verification (commands actually run, in the worktree)
| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **exit 0, 0 errors** (run again after the MapPage header edit — see note) |
| `npx tsx --test src/pages/app/__tests__/MapPageEagerImports.test.tsx` | **15/15 PASS**, suite unmodified |
| `npx tsx --test src/server/routes/*.test.ts` | **97/97 PASS** |
| `npx tsx --test src/server/routes/fieldObservationsRoutes.test.ts` | **24/24 PASS** |
| `npx tsx --test scripts/route-auth-parity.test.ts` | **4/4 PASS**, file unmodified |
| `npm run test:authz` | **68/68 PASS**, exit 0 |
| `npm run test:quality` | **411/411 PASS**, exit 0 |
| `npx eslint "src/" --quiet` | **exit 0** |
| `npx eslint "src/" server.ts --quiet` | **exit 1 — the same 4 pre-existing `server.ts` errors only** |
| `npm run build` | **exit 0** ×2 (`built in 3.48s` / `3.63s`, `dist/server.cjs 23.4mb`) |
| `npm run docs:links` | **PASS — 0 gating failures** (7 vendored, not gating) |
| `npm run governance:gate -- --dir .` | **PASS** — 777 candidate paths, 736 source files scanned |

Runtime probes, both entry points:

| Route | dev `tsx server.ts` | **prod `node dist/server.cjs`** |
|---|---|---|
| `/api/health` | 200 | **200** (`mode: "production"`) |
| `/api/earth-engine/status` (slice D, public) | 200 | **200** `{"configured":false,"status":"unconfigured",…}` |
| `/api/earth-engine/catalog` (slice D, public) | 200 | — |
| `/api/db/property-notes/:id` (slice F) | 401 `missing bearer token` | **401** |
| `DELETE /api/db/property-notes/:id` (slice F) | 401 | **401** |
| `/api/db/field-observations/:id` (slice G) | 401 | **401** |

The prod-bundle probe also exercises the unconfigured-GEE fail-soft branch for real rather than
asserting it from a stub.

## Process corrections adopted this session
1. **Characterize before splicing.** Slice G's suite was green *before* the `server.ts` edit; earlier
   slices did it the other way round.
2. **Positive controls on security assertions.** Three mutant handlers prove the tenancy, elevation,
   and fail-closed tests can actually fail.
3. **A splice script must audit its own output** — registration-count diff plus duplicate scan.
4. **No unrequested behavior change in a refactor slice.** Reverted my own `req.body ?? {}` addition
   (see ledger 07) and removed two `eslint-disable` comments I had written defensively before any
   rule had actually complained — suppressing a check is weakening a control.
5. **Re-check tree state before each write** (`git status --short`, HEAD, rebase markers).

## Open items
1. **Nothing is committed.** The brief gates commits on separate authorization; this work is
   recoverable only from `3b6da487`. Recommend authorizing a commit on
   `refactor/server-route-slices-20261106` to stop the loss cycle.
2. **Peer's pathless `requireAuth` mount** (`06-…`): absent from this base, still live in that agent's
   parked work. Must not merge as-is.
3. **Slice H:** `/api/db/property-leads/:propertyId` (GET+POST, same shape, also zero parity
   coverage), then `/api/db/sync-user`.
4. **`/api/admin/*`:** needs genuine test migration; higher risk.
5. **Pre-existing, separate tickets:** 4 unused `server.ts` imports (invisible to CI — the gate covers
   only `src/`); duplicate solar `POST /api/solar/sites` + `GET /api/solar/sites/:siteId`
   registrations (2nd pair dead code, predates this campaign); register the `/api/db/*` family in
   `route-auth-parity` (owner approval — PBI-001 security test). ~~add an executable reachability
   check so a pathless guard mount can never pass it again~~ — **done, see below.**
6. **Further MapPage reduction** (selection/buffer/persistence) touches hook and closure code, which
   §5 defers — owner decision, not mine.

## Slice S (security, owner-authorized): executable route-reachability gate

Owner decision was "fix the auth-shadow class as a scoped security commit … with a regression test
that boots the server". The shadow itself is **not present on this base** (`ee4184ee` contains no
pathless `requireAuth` mount), so there was nothing to revert here. What the base *was* missing is
the control that would catch it, which is the deliverable.

`scripts/route-reachability.test.ts` boots the real `server.ts` on an OS-assigned port and asserts
the auth posture over live HTTP — the question `route-auth-parity.test.ts` cannot ask, because parity
regex-matches the guard next to a path literal and a guard mounted with **no path at all** matches
nothing.

| assertion | what it locks |
|---|---|
| 6 public routes answer something other than 401/403 | a global gate cannot silently swallow public surface |
| `/api/db/property-notes/:id` and `/api/db/field-observations/:id` → **401** | the extracted families fail closed |
| unauthenticated `POST` on a private route → 401 | read *and* write both gated, not just GET |
| POSITIVE CONTROL: pathless gate on a synthetic app **is flagged** | the predicate can actually fail |

Design decisions worth keeping:

- **Status class, not `200`.** Public routes assert "not 401 and not 403". A public route may
  legitimately answer 500/503 when an upstream provider is unconfigured here, and calling that an
  auth regression would make the gate lie in the direction that hides real defects.
- **It cannot pass vacuously.** `before()` throws unless `/api/health` returns 200, and the private
  assertions do not catch request errors — so a server that never boots fails the suite instead of
  quietly satisfying it. Proven, not assumed: this worktree has **no `.env`** (only
  `.env.example`), and the gate still reported 4/4 with the 401s observed live.
- **Unmatched `/api` paths are deliberately NOT asserted.** On a clean boot they answer 401, but no
  catch-all handler was located, so the mechanism is unconfirmed (Vite dev middleware is the
  suspect). Asserting 404 would have failed against unmodified master — an invented expectation is
  worse than a gap.
- **OS-assigned port, not a `process.pid` guess.** Two agents on one machine sharing the range would
  turn a bind failure into a red gate with nothing wrong with the code.
- The child is spawned `detached` and killed by **process group**. An earlier version killed only the
  `npx` wrapper; the real node server survived holding the inherited stdio pipes, and the suite hung
  for seven minutes producing no output at all.

Wired into `npm run test:authz` (the documented home for `scripts/*.test.ts` security checks). An
unwired security test protects nothing.

```
npx tsx --test scripts/route-reachability.test.ts   → pass 4 fail 0
npm run test:authz                                  → pass 72 fail 0  (was 68 before this file)
```

## Not verified
- Authenticated (valid-token) end-to-end behavior of the extracted handlers: no Firebase
  credentials are available here, so `requireAuth` is exercised only on its reject path — now as a
  live HTTP 401 in `route-reachability.test.ts` in addition to the parity source-text test. A valid
  token resolving to `decodedToken.uid` / `identity.isSuperAdmin` has never been driven against the
  real guard in any environment; that logic is covered only by the extracted modules' own HTTP tests
  against a stubbed guard and injected fakes.
- Browser-level MapPage behavior (drawing, buffer panel, planning-overlay activation). Type, unit,
  build and bundle checks only — no dev server driving the UI, so no claim about rendered map output.
- Postgres side effects of `saveFieldObservation` / `savePropertyNote` (`isSqlActive()` path), which
  the stubbed services intentionally do not reach.
