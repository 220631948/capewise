<!--
FILE: docs/plans/2026-10-27-local-gates-under-ci-outage.md
PURPOSE: Define what actually executes as a quality gate while CI cannot report a result, record the orphaned-suite inventory by assertion strength, and log the phantom-gate corrections.
LAST-VERIFIED: 2026-10-28 (every lane run locally; CI job/step state re-read from the Actions API on this date, replacing the 2026-10-27 runner-outage claim)
AUTHORITY: Execution record. Changes no gate definition in docs/planning/12-QUALITY-GATES.md and adds no GATE-16.
CHANGE NOTES:
  - 2026-10-28: §1 rewritten. Runners are allocated again, but `Lint, Typecheck & Build` fails at job setup with zero steps on master pushes, so the required `CI & Security Checks` job is skipped and reports nothing. The 2026-10-27 "no runner since 2026-10-07" assertion is superseded, not silently deleted.
  - 2026-10-27: created. Adds test:authz / test:domain / test:unit / test:all / gates and corrects four phantom gate claims.
-->

# Local Gates Under CI Outage — 2026-10-27

> **Branch scope.** The lanes, `gates`, `test:rules`, the mount-parity guard and the phantom-guard
> widening described here are all in this PR. `compliance:check` runs `verify-doc-links`,
> `verify-documented-scripts`, `verify-sprite-integrity` and `verify-permitwise-mount-parity`.
> `test:quality` on the merged result is **118/118**, including tests added by the branch that
> previously resolved the same provenance defect from the opposite direction.

> **Scope boundary.** Four other `docs/plans/2026-10-27-*.md` files were committed today by
> separate passes (`repository-assessment`, `risks-and-decisions`,
> `implementation-and-validation-plan`, `architecture-and-defect-register`). They document that
> pass's slice, not this one. `docs/plans/` has no index and `docs/DOCUMENTATION_MAP.md:79`
> owns only the directory, so nothing currently arbitrates which 2026-10-27 document is
> authoritative for a given concern. The gate inventory in this document is the one that was
> **executed in this pass** and is the reference for what runs locally today; reconcile or
> merge the set rather than citing both as parallel truth (§19.14 duties 8 and 9).

## 1. The premise that makes this document necessary

`.github/workflows/ci.yml` *defines* a `validate` job (ESLint, `tsc --noEmit`, build,
`test:quality`, doc links, governance scan, security gate).

**Corrected 2026-10-28 — the diagnosis changed, the conclusion did not.** The 2026-10-27
version of this section asserted "no runner has been allocated since 2026-10-07
(`runner_id: 0`)". Re-checked on 2026-10-28 that is **no longer true**: runners are allocated and
workflows execute. The gate is nonetheless non-functional, for a different and more dangerous
reason. On a **master** push (`actions/runs/40643432867`) the `Lint, Typecheck & Build` job
reports `failure` with **zero steps executed** and its log blob returns HTTP 404 — the job dies
during setup, before any check runs — so the dependent required job `CI & Security Checks` is
**skipped** and never reports a conclusion. The identical shape reproduces on this PR
(`fix/verification-honesty-clean`, run 40659599582) while `npx tsc --noEmit`,
`npx eslint "src/" --quiet` and `npm run build` all pass locally, so it is not the code under
review that is failing.

Why this is worse than the outage it replaced: a check that reports nothing is visibly absent,
whereas a check that is skipped-with-a-failing-parent looks like a gate that ran. Merges to trunk
are proceeding over it. Until the setup failure is diagnosed, **no CI result should be read as
assurance for any PR**, and `npm run gates` remains the only set of checks that actually executes
— run it locally before any push, and treat a missing `CI & Security Checks` report as a failure
to diagnose rather than a pass.

A stale note in this file was itself the defect class this pass exists to remove: it repeated an
owner-verified observation as if it were permanent. Facts with dates need re-checking, not
quoting. Nothing here lowers a threshold or silences failing automation.

Consequences: `npm run gates` is the only executing gate set, and no git hook runs any test
(`.githooks/pre-push` runs gitleaks + eslint + tsc; `pre-commit` runs the denylist, staged
gitleaks and the governance scan).

## 2. Suite inventory, measured by assertion strength

`test:quality` names 8 files. 33 further real suites existed that no script, hook or workflow
ever ran. Each was executed individually before being wired; totals below are measured output.

| Lane | Suites | Tests | Status |
|---|---|---|---|
| `test:quality` (unchanged) | 8 | **114 pass / 0 fail** | GATE-11's registered command |
| `test:authz` | 10 | 66 pass / 0 fail | auth guards, route-auth parity, search authorization, security guardrails, MCP auth, static rules contract, require-role, entitlement middleware, claims mutation, TenantAuthGuard |
| `test:domain` | 15 | 48 pass / 0 fail | billing/subscription/ledger/branding stores, seal engine + store + verification routes, valuation objection, hedonics, site assembly, 3D massing, solar, PBI-018, PBI-019 |
| `test:unit` | 4 | 5 pass / 0 fail | formatters, parcel detail, project evidence, robustFetch |
| `test:all` | — | runs all four | 233 tests |

`test:quality` was left **byte-identical** on purpose: it is the command registered as GATE-11
in `docs/planning/12-QUALITY-GATES.md:34`. Redefining it while "adding coverage" would have been
a silent gate change. `npm run test:quality` reads 114/114 before and after, which is the proof
the aggregate did not quietly redefine it.

## 3. Three exclusions, each deliberate

1. **`scripts/billing-routes.test.ts` — VACUOUS.** Its single assertion compares the length of
   a locally defined literal to `4`. It imports nothing under test. Wiring it would add a green
   line that tests nothing, which is the exact failure mode this document is about.
2. **`src/services/analytics/ga4AnalyticsHelper.test.ts` — FAILS.** `TypeError: Cannot read
   properties of undefined (reading 'VITE_GA4_MEASUREMENT_ID')`, because `import.meta.env` is a
   Vite construct absent under Node. Excluded rather than fixed (separate decision) and rather
   than deleted. It is a real gap: a failing suite outside the gate is invisible, which is how it
   stayed failing.
3. **`src/pages/app/__tests__/ValuationAppealsPage.unit.test.ts` — not this pass's file.** It
   belongs to a concurrently staged change by another automation. Excluded to avoid claiming
   someone else's in-flight work.

**Honest caveat on counts.** There is no unit-test runner in the tree — no vitest, jest,
testing-library or c8 — the runner is Node's built-in `node:test` via `tsx`. Several `src/`
suites are self-executing scripts that report as **one** top-level test regardless of how many
internal assertions they contain, so an internal failure surfaces as a single opaque line.
Suite counts therefore understate assertion counts in those files and must not be read as
coverage.

## 4. Coverage: not measured, not claimed

`AGENTS.md` §11 forbids claiming coverage numbers because none are measured. No coverage tool
was added. The metric this document reports is *suites that import real code* and *executed
test counts*, explicitly caveated by §3.

## 5. `gates`

`npm run gates` = `lint` (eslint + tsc) → `test:all` → `security:gate` → `compliance:check` →
`docs:links` → `docs:specs` → `governance:gate`. It reuses existing scripts rather than
restating them, and deliberately **excludes `security:scan`** (whole-history gitleaks), which
`.githooks/pre-push` already runs — duplicating it would add minutes of signal-free runtime.

`test:rules` is intentionally **not** in `gates`. It fails today (tenant confinement, see
`2026-10-27-firestore-rules-emulator-harness.md`) and must stay a loud, explicit lane rather
than either blocking unrelated work or tempting anyone to trim assertions.

Whether `gates` should also be wired into `.githooks/pre-push` is an **open owner decision**: the
hook currently runs no test at all, so wiring it is valuable, but it would move a ~4 minute
suite run into every push.

## 6. Phantom gate claims corrected (the reason the guard was widened)

`scripts/qa/verify-documented-scripts.mjs` existed and passed — while scanning only six files.
Outside that surface, governance text still asserted gates that never existed:

- `docs/engineering/domains/git-and-ci.md` claimed **"CI DOES gate on `npm run test:security` —
  the old 'not a test suite' framing is retired"**. No such script exists in any manifest,
  workflow or hook.
- `docs/engineering/ENGINEERING-CHECKLIST.md` listed it as a mandatory local gate.
- `docs/engineering/AI-AGENT-GOVERNANCE.md` recorded it as **"exit 0 (40 passing)"** — a
  measurement produced by a command that cannot run.
- `docs/engineering/AGENT_LEARNING_SYSTEM.md` taught the phantom-script lesson at §279 while
  committing it at §531, recording a `docs:mermaid` PASS.
- `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` recorded a detailed `docs:mermaid`
  measurement ("60 defects remediated across 8 files; 108 blocks in 68 files scanned") for
  `scripts/qa/verify-mermaid-blocks.mjs`, which does not exist. That row is now reclassified
  `UNVERIFIABLE CLAIM`, figures preserved (§19.14 duty 7). Mermaid blocks are **not** gated.

The guard now walks the live instruction trees (67 surfaces), with **archives exempt by path** —
`docs/DOCUMENTATION_MAP.md` §4.5 and §17 make an archive evidence rather than instruction, so a
retired command quoted in `docs/engineering/archive/...` is correct as history and must not be
"fixed". Exemptions are per-path, never per-script, so no live file can hide a phantom by name.
Two matcher bugs were also fixed: a trailing colon was captured into the script name (flagging
the real `security:scan` as missing), and `deploy:*` globs now resolve as a prefix.

Positive control, observed rather than assumed: the widened guard failed on 10 phantom claims,
then failed again on two sentences of the correction itself because they re-printed a command
token, and only then passed at 122 claims against 33 real scripts.

## 7. Orphans deliberately left orphaned

`scripts/qa/` holds 28 files. The browser/performance probes — `a11y-assert`, `perf-matrix`,
`crawl-runner`, `lighthouse-audit`, `crash-probe`, `contrast-probe`, `focus-route-assert`,
`form-error-assert`, `verify-lazy-regressions`, `verify-discrepancies`,
`verify-truncation-and-zoom`, `auth-session`, `run-map-browser-qa`, `take-map-screenshot.cjs` —
have zero references in workflows, `package.json` or hooks. They were **not** wired blind: each
needs a running server and, for several, credentials or a browser. Registering them is the
outcome here; wiring them is a separate decision requiring the same evidence discipline as §3.
Playwright's 22 journeys in `e2e-verification/verification.spec.ts` remain a manual lane with no
CI runner.

## 8. Verification tail

```
npm run test:quality      114/114 pass  (before and after — GATE-11 unchanged)
npm run test:authz         66/66 pass
npm run test:domain        48/48 pass
npm run test:unit           5/5  pass
npx tsc --noEmit           exit 0
npx eslint "src/" --quiet  exit 0
npm run compliance:check   mechanical: 0 FAIL, 1 SKIPPED, 0 BLOCKED | STATUS: PASS
npm run docs:links         RESULT: PASS (0 gating failures)
npm run governance:gate    PASS on this pass's files (see §9)
node scripts/qa/verify-documented-scripts.mjs  PASS — 122 claims, 33 real scripts
```

## 9. Not run, and why

- **`governance:gate` FAILS on two lines of a file that is not this pass's**:
  `src/pages/app/ValuationAppealsPage.tsx:605` and `:638` render `AGENTS.md §5` as *visible UI
  text*, which is precisely the §18.10 containment breach the scanner exists to catch. That file
  was staged by a concurrent automation during this pass. It is reported, not edited — the
  correct owner decision is to route it back to whoever is in that file.
- Deployed Azure/Firebase state, Cloud Functions version and IAM: no cloud probe authorized.
- Browser QA and Playwright journeys: no live server/browser lane run.
- Paid PSP flows: `PSP_NOT_CONFIGURED`.
- Coverage: unmeasured and unmeasurable with the current toolchain.

## 10. Rollback

Each change is a single commit staging explicit paths, so `git revert <sha>` is the whole story.
The lanes revert as `package.json` lines; the guard widening reverts as one script plus the doc
corrections it forced. Nothing here changes product behaviour.
