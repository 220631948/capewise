<!--
FILE: docs/refactoring/PBI-050_RECONCILIATION_2026-11-05.md
PURPOSE: Clean-ref reconciliation audit for PBI-050 (Solar Manifest Sealed Report Pilot) — evidence from origin/master + branch diff; no merge/rebase/deploy.
LAST-VERIFIED: 2026-11-05 (read-only evidence against local refs; origin fetch 401)
CHANGE NOTES:
  - 2026-11-05: Initial reconciliation. Confirms master contains pbi050 tests and passes targeted suite; flags feat/pbi050-solar-manifest-sealed-report as regressive vs master.
-->
# PBI-050 Reconciliation (2026-11-05)

## Scope / authorization
- **Authorized (scoped):** read-only reconciliation audit in a clean detached worktree at local `origin/master` `ec4e220f`; docs-only evidence note in this isolated `$TMPDIR` worktree. No merge, rebase, push, deploy, prod/DB/secret/auth/billing changes.
- **Not authorized/executed:** merging/rebasing PBI-050 branches, editing main checkout planning docs, runtime/API verification against deployed services, full gate suite in a clean env.

## Truth snapshot
| Question | Evidence |
|---|---|
| Is PBI-050 present on `origin/master`? | **Yes.** `scripts/pbi050.solarReportPilot.test.ts` and `scripts/pbi050.solarReportRoutes.test.ts` exist on `origin/master` at `ec4e220f`. |
| Targeted characterization on master | **PASS 25/25** (`node --import tsx --test scripts/pbi050.solarReportPilot.test.ts scripts/pbi050.solarReportRoutes.test.ts`) in detached clean worktree `/tmp/claude-1000/capewise-pbi050-audit-20261105` with `node_modules` symlinked to main repo (no install). |
| Type/lint gates | **NOT RUN (env).** Sandboxed worktree npm cache/ROFS constraints prevented reliable `npx eslint`/`tsc`; do not claim green. |
| `origin` refresh / PR visibility | **BLOCKED.** `git fetch --prune origin` HTTP 401; `gh pr list` 401. Evidence is from local refs only. |

## Branch disposition
| Ref | SHA | vs `origin/master ec4e220f` | Assessment |
|---|---|---|---|
| `feat/pbi050-solar-manifest-sealed-report` | `ec77a6b5` | 49 files, **+33 / -3008**; deletes/unwinds PBI-050 & PBI-051 artifacts and touches `server.ts`, `src/server/lib/ReportSealStore.ts`, `src/services/commercial/PaymentGatewayService.ts` among others | **Do not merge blindly.** Appears regressive relative to current master (which already contains PBI-050 tests and passes targeted suite). Requires explicit scoped review; if retained history is needed, reconcile by cherry-pick/diff review, not a blind merge. |

## Queue / governance residuals (needs owner decision)
- `docs/planning/15-NEXT-WORK-QUEUE.md` §1.B lists PBI-050 as “Candidate for implementation intake approval” — **conflicts with master evidence** (implementation/tests present and passing targeted characterization). Updating queue/plan truth in the main checkout or a target branch is **not done** here; requires explicit scoped authorization and single-owner serialized handling (queue docs merged last per locked rule).
- No autonomous redispatch. PBI-050 should be treated as **implemented-on-master / needs release-truth reconciliation**, not NOW-READY implementation intake, pending owner confirmation.

## Risks
- Blind merge of `ec77a6b5` can remove/wind back shipped work (PBI-050/PBI-051/report-seal/payment surfaces).
- `server.ts` is a hotspot; any integration must follow single-owner serialized rule.
- Missing network auth means open PR/CI state unknown.

## Recommended next (explicit authorization required)
1. Reconcile PBI-050 queue/plan status against master evidence in an isolated docs branch/worktree; merge last.
2. Review `ec77a6b5` diff for any unique fixes worth salvaging; close/archive branch if superseded.
3. Run full gates in a clean, authorized environment if closure evidence is needed.
