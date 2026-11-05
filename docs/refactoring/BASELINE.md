<!-- FILE: docs/refactoring/BASELINE.md | PURPOSE: Refactoring baseline (A1/B1 campaign, 2026-11-05) | LAST-VERIFIED: 2026-11-05 (local gates) -->
# Refactoring Baseline (2026-11-05)

Scope: behavior-preserving Critical-tier refactors of `server.ts` and `src/pages/app/MapPage.tsx` per user authorization (refactor-first). No production infra/DB/schema/auth/tenant/billing/secret/deploy/push/merge/destructive Git changes.

## Repo state (FACT)
- Branch: `feat/local-dev-enhancements` (resolved from git status snapshot; do not treat as trunk).
- Pre-existing dirty files before A1: `M server.ts` (~9181 insertions / 9188 deletions vs index in session baseline), plus untracked `.output.txt`, `drizzle/`, `scripts/places.routes.test.ts`, `src/server/routes/placesRoutes.ts` (user did not answer ownership question; A1 applied surgical edits on top, preserving unrelated edits).
- No `docs/refactoring/*` continuity docs existed before this campaign.

## Candidate metrics (FACT)
- `server.ts`: 9836 LOC (pre-A1 measurement context from session).
- `src/pages/app/MapPage.tsx`: 7418 LOC.
- API route handlers in server composition: 144 `/api` handlers / 163 registrations (earlier grep).

## Gates (VERIFIED / NOT RUN)
| Gate | Result | Evidence |
|---|---|---|
| `npx tsc --noEmit` | PASS | exit 0 (DeprecationWarning url.parse observed from deps/tooling; no TS errors). |
| `npx eslint 'src/' --quiet` | PASS | exit 0. |
| `src/pages/app/__tests__/MapPageEagerImports.test.tsx` | PASS 15/15 | `node --import tsx --test ...` (compatible runner; tsx `--test` IPC EPERM in env). |
| `scripts/places.routes.test.ts` | PASS 12/12 | `node --import tsx --test ...` (characterization for existing places extraction). |
| `npm run test:quality` | NOT RUN (ENV-BLOCKED) | tsx `--test` IPC EPERM (`/tmp/claude-1000/tsx-1000/*.pipe`); wrapper can misreport exit 0 — treated as not green. |
| `npm run build` | NOT RUN | deferred to checkpoint; targeted characterization + tsc/eslint used for A1 slice. |
| `npm run security:scan` / `security:gate` / `governance:gate` / `docs:links` | NOT RUN | deferred to broader checkpoint; no secrets/infra/auth/tenant/billing changes in A1. |

## Separation
- Pre-existing `server.ts` diff is **not** A1-authored in full; A1 changes are surgical (streetview handler extraction + mounts). Review A1 via focused file diffs and route inventory.
