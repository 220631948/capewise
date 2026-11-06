<!--
FILE: docs/refactoring/06-property-notes-extraction.md
PURPOSE: Implementation ledger for Slice F (the /api/db/property-notes/* handler extraction) and the runtime
         route-shadowing defect discovered while verifying it.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES:
  - 2026-11-06: Slice F extracted and gate-verified. Runtime probing additionally exposed a CRITICAL auth
    shadowing defect contributed by a concurrent agent in this shared worktree (see "Blocker").
-->

# Refactoring Ledger — Slice F: `/api/db/property-notes/*` + the pathless-`requireAuth` shadow

## Objective
Move the three Keep-Like property-notes handlers out of `server.ts` into
`src/server/routes/propertyNotesRoutes.ts` as handler factories with injected dependencies,
preserving URL, method, auth posture, ownership checks, response and error contracts, and
registration position.

## Baseline entering this slice
- `server.ts`: 8,916 lines (after slices C and D); `tsc --noEmit` 0 errors
- Slices A–D green: `npx tsx --test src/server/routes/*.test.ts` → 53/53 before this slice
- Working tree shared with concurrent agent writers (see "Blocker")

## Files changed
- **Created** `src/server/routes/propertyNotesRoutes.ts` — `createListPropertyNotesHandler`,
  `createSavePropertyNoteHandler`, `createDeletePropertyNoteHandler`;
  `PropertyNotesRouteDependencies` = `{ getDb, getAdminApp, getPropertyNotes, savePropertyNote, deletePropertyNote }`
- **Created** `src/server/routes/propertyNotesRoutes.test.ts` — 20 HTTP characterization tests over a
  real ephemeral-port Express app with a fake Firestore; no network, no Firebase Admin
- **Edited** `server.ts` — three inline handlers (82 lines) replaced by three inline registrations;
  `propertyNotesDeps` built inside `startServer()`; `FILE:` header CHANGE NOTES entry added

## Decisions that mattered
- **`requireAuth()` stays at each registration site**, not inside the factory.
  `scripts/route-auth-parity.test.ts` regex-matches the guard *beside the path literal* in `server.ts`
  for `delete /api/db/property-notes/:noteId`. Moving the guard into the module would have silently
  dropped that security assertion's coverage.
- **Guards copied verbatim, not "improved"**: the `!adminApp || !db` fail-closed 500, title/content
  length validation, and the delete ownership check (`super_admin` or matching `userUid`) all run
  before any service call. `getAdminApp` is injected as a getter because `adminApp` may still be null
  at registration time and is read per request.
- **No router factory, no service container** — these handlers share closure-scoped `getDb` and
  `requireAuth`, which the factory + inline-registration shape already covers.

## Test migration
None. No existing test deleted, disabled, or weakened; `propertyNotesRoutes.test.ts` is purely additive.

## Verification (commands actually run)
| Gate | Result |
|---|---|
| `npx tsx --test src/server/routes/propertyNotesRoutes.test.ts` | **20/20 PASS** |
| `npx tsx --test src/server/routes/*.test.ts` (all extracted families) | **73/73 PASS** |
| `npx tsc --noEmit` | **exit 0, 0 errors** |
| `npm run test:authz` | **68/68 PASS** |
| `npx tsx --test scripts/route-auth-parity.test.ts` (unmodified) | **4/4 PASS** |
| `npm run test:quality` | **411/411 PASS** |
| `npm run build` (vite client + esbuild `dist/server.cjs`) | **exit 0** (`built in 3.71s`, `dist/server.cjs 23.4mb`) |
| `npx eslint "src/" server.ts --quiet` | **exit 1 — 4 errors, all pre-existing in `server.ts`** |

### Pre-existing lint errors, attributed by evidence
`server.ts:285-288` — `generateManifest`, `assessPermissions`, `checkTariffStaleness`,
`generateDossierPdf` imported and never used. FACT: at `git show HEAD:server.ts` each identifier
occurs exactly once (the import line) with zero call sites, identical to the worktree. Not introduced
by any slice here; reported, not fixed (§9 opportunistic-change discipline). The repo gate
`npx eslint "src/" --quiet` stays green because `src/` excludes `server.ts` — which is why this
survives CI and warrants its own ticket.

## Fixture bug found and fixed during this slice
First run was 19/20: `all three routes fail closed with 500 when the Firestore handle is absent`
returned 200. Root cause was in **my test helper**, not the handler — the fake-app builder used
`opts.db ?? {fake}`, so an explicit `db: null` fell through to the fake and the 500 branch was never
reached; the assertion would have passed for the wrong reason. Fixed to
`opts.db !== undefined ? opts.db : {fake}` with an explanatory comment. Re-run: 20/20.

## Runtime probe — and the CRITICAL finding it produced
To verify authentication end-to-end rather than by source text, `tsx server.ts` was booted on port
4599 (confirmed: `ss -ltnp` → pid 361213, log `[INIT] Port: 4599`) and probed with `curl`.

The property-notes probes looked clean — unauthenticated GET and DELETE → **401
`{"error":"missing bearer token"}`**, `/api/health` → **200**. Then the controls broke:

| Probed route | Registration | Expected | Observed |
|---|---|---|---|
| `/api/health` | `server.ts:1099`, before the mount | public | **200** |
| `/api/context/weather` | `server.ts:3668`, **no** `requireAuth` | public | **401 missing bearer token** |
| `/api/earth-engine/status` | `server.ts:5080`, **no** `requireAuth` | public | **401** |
| `/api/earth-engine/catalog` | `server.ts:5082`, **no** `requireAuth` | public | **401** |
| `/api/map/style-config` | **no** `requireAuth` | public | **401** |
| `/api/db/no-such-route/…` | unroutable | 404 | **401** |
| `/api/context/weather` + bogus bearer | — | — | **401 `invalid or expired token`** |

**Root cause (FACT, `server.ts:2264`):**
```ts
app.use(geocodeLimiter, requireAuth(), createGeocodeRouter({ getDb, adminApp }));
```
`app.use` with **no path argument** mounts at `/`, so `requireAuth()` runs for every request no earlier
route has answered. Every registration after line 2264 is reachable only by an authenticated caller —
public routes included, and unknown paths included (which is why a garbage path yields 401, not 404).
The bogus-bearer probe confirms the responder is `createRequireAuth`
(`src/server/authGuard.ts:100`), not the geocode router and not any per-route guard.

**Not introduced by this campaign (FACT):** the line is absent from `git show HEAD:server.ts` and
appears as a `+` in `git diff HEAD -- server.ts`; `src/server/routes/geocodeRoutes.ts` and its test are
untracked files this session never authored. A concurrent agent (opencode/claude processes live 2h41m
in this same worktree) performed a geocode extraction and mounted it without a path prefix.

**Why no gate caught it:** `route-auth-parity.test.ts` asserts against `server.ts` *source text* — that
`requireAuth()` sits beside private path literals and is absent beside public ones. All four tests pass
unchanged, because the offending guard sits beside **no** path literal at all. Same blind spot already
recorded for this repo ("green suite ≠ security proof"): 411/411 quality + 68/68 authz + 4/4 parity +
0 tsc errors + a passing production build, while the live auth posture of most of the API is wrong.

## Consequences for this slice's claims
- Slice F's **extraction** is verified: 20 characterization tests exercise the real handlers over HTTP,
  asserting the guard, ownership check, and fail-closed 500 at handler level.
- The runtime **401** observed on `/api/db/property-notes/*` is **not** attributable to the inline
  `requireAuth()` this slice preserved — the geocode shadow would produce the same 401 with or without
  it. No per-route auth claim for slice F rests on that probe.

## Blocker — stop-and-report, needs owner decision
Fixing `server.ts:2264` is one line (mount the geocode router at its own prefix, or move the mount
below all other registrations), **but** it changes the live authorization posture of most of the API.
That is an explicit approval gate (§11 security-boundary change; §19.10 no authorization-scope drift
without approval), and the code belongs to another agent's uncommitted work. It was **not** modified.

## Remaining work
1. **Owner decision on the `server.ts:2264` shadow** — recommended before any further slice, since it
   invalidates route-reachability assumptions for everything registered after it.
2. Slice G candidates: remaining `/api/db/*` families (field-observations, property-leads, sync-user).
3. `/api/admin/*` extraction — needs genuine test migration, higher risk.
4. Pre-existing cleanup, separate tickets: the 4 unused `server.ts` imports; extend the lint gate to
   cover `server.ts`; give `route-auth-parity` an executable reachability test so a pathless guard mount
   cannot pass it again.
5. Further MapPage reduction touches hook/closure code — deferred pending owner direction.
