<!--
FILE: docs/engineering/domains/git-and-ci.md
PURPOSE: Canonical trunk protection, branch protocol, CI gate-job contract, and local merge gate
  (AGENTS.md §11 detail layer).
CANONICAL-FOR: "**/*" (branching and merge gate for all repo work)
LAST-VERIFIED: 2026-12-25 (CI runs five parallel jobs: lint-typecheck-build, 4-leg tests matrix, security-compliance including qa:test-scripts/docs:specs/docs:mermaid/qa:reachability/security:env-names and actionlint/zizmor workflow linting, a11y-audit, and functions-build, gated by fail-closed jobs.gate on push, pull_request, and merge_group; CodeQL includes merge_group; PR automation workflows rely on GitHub Merge Queue instead of scheduled update-branch/rebase loops)
CHANGE NOTES: - 2026-12-25: documented GitHub Merge Queue policy on master (ruleset 22940676 target settings, merge_group triggers/concurrency, retired scheduled branch-update/rebase loops), 4-wave manual conflict-resolution checklist for the 14 DIRTY PRs, and PR #811 clean-branch recreation steps for GitGuardian incident 44140034.
  - 2026-12-24: standardized CI and local runtime docs on Node 24 LTS (>=24.15.0 via .nvmrc and ./.github/actions/setup-node-npm) and documented local actionlint/zizmor checks.
  - 2026-12-24: documented fail-closed upstream result check contract on jobs.gate.
  - 2026-10-02: promoted from .claude/rules/git-and-ci.md during instruction-system refactor; fact corrections applied
  - 2026-11-29: Tracked-file caveat corrected — the negation ladder does NOT re-include
    `.claude/settings.json` (it is ignored at `.gitignore:146-149` and untracked); the
    previous text listed `!.claude/settings.json` as a ladder member and called settings.json
    tracked. Re-verified with `git ls-files .claude/` and `git check-ignore`; the `.claude/skills/`
    and `.claude/launch.json` re-includes were missing from the old text.
  - 2026-12-24: documented that codeql.yml uploads SARIF to GitHub Code Scanning and that
    AGENTS.md lists actionlint and zizmor for local workflow verification.
-->

# Branching and Merge Gate

Upstream policy: AGENTS.md §11. This document is the canonical detail layer.

## Trunk protection

Direct writes and direct commits to trunk (`master` or `main`) are forbidden.

**Resolve trunk dynamically — never hardcode a branch name in any command.** The trunk ref is
repo state, not policy, and it rots on the next default-branch change. Read it with:

```bash
git rev-parse --abbrev-ref origin/HEAD   # today resolves to master
```

Note: as of 2026-10-02 the default trunk resolves to `master`, a `main` branch also exists, and
CI triggers on both. Never run `git pull --rebase origin main` (or `origin master`) literally —
use the resolved ref.

- Work on dedicated branches: `feat/*`, `fix/*`, or `chore/*`, or in a dedicated worktree.
- Merge into trunk via the GitHub Merge Queue on `master` once PR checks are green and conflicts are resolved (see **GitHub Merge Queue policy** below). Do not force-push trunk or bypass ruleset `22940676`.

## GitHub Merge Queue policy

To eliminate serial `BEHIND` branch-update churn on `master`, trunk landing uses **GitHub Merge Queue** batch validation rather than `strict_required_status_checks_policy` paired with scheduled `gh pr update-branch` loops.

### Repository ruleset `22940676` ("Protect Default Branch (master & main)")

Toggling ruleset settings requires repository administrator permissions and GitHub plan eligibility for Merge Queue on private repositories (a pull request cannot toggle these settings directly):

1. Enable the **`merge_queue`** rule on `refs/heads/master` with:
   - **Merge method:** `SQUASH`
   - **Group validation:** batched `merge_group` runs validated by required check `CI & Security Checks`
2. Once `merge_queue` is active and enforcing up-to-date merge groups, disable **`strict_required_status_checks_policy`** on `refs/heads/master` so open PRs stop cycling into `BEHIND` after every individual merge.
3. Preserve fail-closed enforcement: do not weaken `gitleaks`, `GitGuardian Security Checks`, or bypass ruleset `22940676`.
4. **Activation verification:** Enqueue a green test PR and confirm it completes a `merge_group` run of `CI & Security Checks` (all five upstream jobs passing) and lands cleanly via the queue.

### Workflow integration (`merge_group` and PR automation)

- **`.github/workflows/ci.yml`:** Declares `merge_group: types: [ checks_requested ]` and isolates non-`pull_request` concurrency by `github.run_id` (`cancel-in-progress: false` for `merge_group`), so concurrent merge groups are never cancelled by `pull_request` concurrency keys. `jobs.gate` (`CI & Security Checks`) runs with `if: always()` and fails closed unless all five upstream jobs (`lint-typecheck-build`, `tests`, `security-compliance`, `a11y-audit`, `functions-build`) conclude with `success`.
- **`.github/workflows/codeql.yml`:** Declares `merge_group: types: [ checks_requested ]` with non-PR concurrency isolated by `github.run_id`, ensuring CodeQL validates merge groups cleanly if promoted to a required check.
- **`.github/workflows/auto-merge-jules.yml` & `.github/workflows/auto-rebase-and-merge.yml`:** Enable native GitHub squash auto-merge (`gh pr merge --auto --squash`) so eligible non-draft, non-conflicting PRs enter the Merge Queue automatically without rebasing or running `gh pr update-branch` loops. Both skip `CONFLICTING` (`DIRTY`) PRs and PRs carrying `do-not-merge` or `manual-review` labels.
- **`.github/workflows/update-jules-prs.yml`:** Manual `workflow_dispatch` only (twice-daily `schedule` retired) so automation does not trigger redundant CI storms on `BEHIND` branches.

### Manual conflict-resolution waves & PR `#811` recreation checklist

GitHub Merge Queue rejects PRs that already have merge conflicts (`DIRTY`). Clear the historical conflicting PR backlog in four manual waves from smallest disjoint diffs to repo-wide sweeps, letting each wave land through the Merge Queue before rebasing the next wave:

- **Wave 1 (disjoint or single-file):** `#773`, `#655`, `#638`
- **Wave 2 (targeted backend and catalog):** `#653`, `#654`, `#831`, `#811` (recreated on a clean branch — see below)
- **Wave 3 (multi-file UI and a11y):** `#790`, `#820`, `#829`, `#853`, `#685`
- **Wave 4 (repo-wide sweeps):** `#706` (188 files), `#752` (1194 files)

**Per-PR wave steps:**

1. Fetch latest trunk (`git fetch --all --prune`), rebase the PR branch onto `origin/master`, resolve conflicts cleanly, and run the local quality gates (`AGENTS.md` → "Quality gates").
2. Push with `git push --force-with-lease` on the feature branch (never force-push `master`).
3. Confirm `CI & Security Checks` and `GitGuardian Security Checks` pass, then add the PR to the Merge Queue (or apply `auto-merge` for eligible PRs).
4. Wait for the current wave to merge before starting the next wave so large sweeps do not invalidate smaller PRs.

**PR `#811` clean-branch recreation (GitGuardian incident `44140034`):**

PR `#811` fails `GitGuardian Security Checks` because historical commit `57c4c971d1d6c7730e713edf05caa1febd508058` introduced a synthetic token fixture in `scripts/billing-subscriptions.test.ts` (lines 763–769). Even though a later commit replaced the fixture, GitGuardian scans the full PR commit history (`base..head`), so rebasing alone does not clear the incident:

1. Create a fresh branch from `origin/master`.
2. Reapply only the clean final diff of PR `#811` (omitting commit `57c4c971d1d6c7730e713edf05caa1febd508058` and ensuring no secret-like fixture remains in `scripts/billing-subscriptions.test.ts`).
3. Run `npm run security:scan`, `npm run security:gate`, and the relevant unit tests locally.
4. Open the replacement PR against `master`, verify `GitGuardian Security Checks` and `CI & Security Checks` pass, enqueue it in Wave 2, and close superseded PR `#811`.

## Required gates before merge

GitHub Actions workflow **`CI & Security Checks`** (`.github/workflows/ci.yml`) owns the
authoritative gate. It defines five parallel jobs (`lint-typecheck-build`, `tests` (4-leg matrix),
`security-compliance`, `a11y-audit`, `functions-build`) and `gate` (a confirmation job with
`needs: [lint-typecheck-build, tests, security-compliance, a11y-audit, functions-build]`). All root
jobs run on `ubuntu-latest` with Node 24 LTS (`>=24.15.0`, pinned in `.nvmrc`, with bundled npm 11+)
via `./.github/actions/setup-node-npm`, and `functions-build` runs on `ubuntu-latest` with Node 24
LTS (via `.nvmrc`) cached on `functions/package-lock.json`:

| Action | Version (verified 2026-12-24) |
| ------ | ----------------------------- |
| `actions/checkout` | `@v4` |
| `actions/setup-node` | `@v4` (Node 24 LTS via `.nvmrc`, via `./.github/actions/setup-node-npm` and `functions-build`) |
| `gitleaks/gitleaks-action` | `@v2` |

Steps that must be green across the four parallel jobs:

| Job | Step | Command | Purpose |
| --- | ---- | ------- | ------- |
| `lint-typecheck-build` | ESLint | `npx eslint --max-warnings=1879 src/ server.ts bin/ scripts/learning/ scripts/qa/ scripts/data/ functions/src/ firestore.rules` (via `./.github/actions/run-gates`) | Enforces react-hooks, frontend/backend/QA script targets, warning ceiling, and Firestore rules in one lint gate |
| `lint-typecheck-build` | TypeScript | `npx tsc --noEmit` (via `./.github/actions/run-gates`) | Must emit zero errors |
| `lint-typecheck-build` | UI Design Tokens | `npm run ui:tokens` | Enforces semantic theme tokens (no raw Tailwind color palettes) |
| `lint-typecheck-build` | Build | `npm run build` | `vite build` succeeds (Vite `^8.3.5`) |
| `tests` | Quality regression | `npm run test:quality` | Runs `src/services/planning/capewise-quality.regression.test.ts`, pinning FY band outputs and planning quality baselines |
| `tests` | Authorization | `npm run test:authz` | Claims-first role/tenancy matrix |
| `tests` | Domain | `npm run test:domain` | Domain suites (field survey pipeline integration test excluded from CI runner) |
| `tests` | Unit | `npm run test:unit` | Component/service unit suites |
| `security-compliance` | Compliance, QA & Security | `gitleaks/gitleaks-action@v2`, `npm run compliance:check`, conflict markers, `npm run qa:test-scripts`, `npm run docs:links`, `npm run docs:specs`, `npm run docs:mermaid`, `npm run qa:reachability`, `npm run security:env-names`, `npm run governance:gate -- --dir .`, `security-gate.sh`, `actionlint` + `zizmor --no-online-audits .github/workflows/ .github/actions/` | Secret scanning, mechanical compliance preconditions, test-script/link/spec/Mermaid/reachability/env-name/marker/governance hygiene, workflow syntax and security linting |
| `a11y-audit` | Accessibility Audit | `node scripts/qa/a11y-ci-audit.mjs` | Playwright + `@axe-core/playwright` WCAG 2.2 AA audit across 14 public and guest routes |
| `functions-build` | Cloud Functions build | `npm --prefix functions ci && npm --prefix functions run build` | Deterministic install + TypeScript compilation for the separate `functions/` package |

**Composite action note:** `.github/actions/setup-node-npm/action.yml` and
`.github/actions/run-gates/action.yml` are consumed by `.github/workflows/ci.yml` so
Node/npm setup and lint/typecheck gate definitions cannot drift between workflows.

A second workflow, **`CodeQL Security Analysis`** (`.github/workflows/codeql.yml`), runs
SAST and uploads SARIF results to GitHub Code Scanning (with job-scoped `security-events: write`
and a fail-closed check confirming non-empty `.sarif` output in `sarif-results/`). Verify it too
before merge. For local workflow verification (mirroring `jobs.security-compliance` in
`.github/workflows/ci.yml`), `AGENTS.md` → "Quality gates" lists `actionlint` and
`zizmor --no-online-audits .github/workflows/`.

A third workflow, **`Security Scan`** (`.github/workflows/security-scan.yml`), runs a weekly
`npm audit --audit-level=high` (schedule `0 6 * * 1`, plus `workflow_dispatch`). It complements
`ci.yml` (gitleaks action + lint, typecheck, build and all test suites) and `codeql.yml` (SAST),
but is **not** a PR-time gate — there is no
`.github/workflows/security.yml` in this repository. PR-time security enforcement comes from
`ci.yml`'s `security-compliance` job plus the local `npm run security:scan` (gitleaks whole-history).

## Testing reality (no `npm test`)

There is no unified `npm test`. The real gates are `tsx --test` npm scripts:
`test:quality` (the suite registered as GATE-11), plus the lanes added 2026-10-27 —
`test:authz`, `test:domain`, `test:unit`, aggregated by `test:all` — with `test:health`
and `test:rules` separate. E2E is Playwright (`playwright.config.ts`, testDir
`e2e-verification/`, run `npx playwright test`; not wired to an npm script). Legacy
`test-express.js` / `test_endpoints.js` live in `scripts/archive/`.

`test:security`, `test:cct` and `test:planning` do NOT exist in `package.json` and never
gated anything. The previous line on this page asserted that CI gated on the
`test:security` script — that claim was false and is corrected here. It is the same
defect class AGENTS.md §11 records as the standing cautionary case, and it survived because
the phantom-script guard scanned only six files.

CI reality (re-verified 2026-12-24): `.github/workflows/ci.yml` executes on trunk pushes and
pull requests. Parallel jobs run `lint-typecheck-build` (ESLint, `tsc --noEmit`, `ui:tokens`,
build, `qa:lazy-chunks`), `tests` (4-leg matrix: `test:quality`, `test:authz`, `test:domain`,
`test:unit`), `security-compliance` (Gitleaks, `compliance:check`, conflict-marker,
`qa:test-scripts`, doc-link, `docs:specs`, `docs:mermaid`, `security:env-names`, governance,
security, and `actionlint` + `zizmor` gates), `a11y-audit` (Playwright + axe), and
`functions-build` (`npm --prefix functions ci` and `npm --prefix functions run build`),
aggregated by `jobs.gate` (`CI & Security Checks`).
Integration suites requiring external host infrastructure (`test:rules` with Firebase CLI + JDK
emulator, and the GDAL field survey pipeline test) are excluded from the GitHub runner merge gate
and run separately. `npm run gates` remains the local check set, but it is no longer the only
enforcement.

## Local gate

Run from the repo root on Node 24 LTS (`>=24.15.0`; run `nvm use` to read `.nvmrc`) before opening a PR:

```bash
npm run gates
npm run ui:tokens
npm run build
npm --prefix functions ci
npm --prefix functions run build
```

`npm run lint` is `eslint src/ server.ts bin/ scripts/learning/ functions/src/ firestore.rules && tsc --noEmit`, matching the CI `lint-typecheck-build` job (via `./.github/actions/run-gates`).

When editing files under `.github/workflows/` or `.github/actions/`, also run the workflow linters locally (mirroring `jobs.security-compliance` in `.github/workflows/ci.yml`):

```bash
actionlint
zizmor --no-online-audits .github/workflows/
```

## Tracked-file caveat

`.gitignore` ignores `.claude/` broadly: `.claude/*` (line 134) hides every direct child. The
negation ladder that follows re-includes the portable project surface — `!.claude/rules/`,
`.claude/rules/*`, `!.claude/rules/*.md` (the 13 rule mirrors), then `!.claude/skills/`,
`!.claude/.gitignore`, `!.claude/launch.json`. **`.claude/settings.json` is deliberately NOT
re-included and is not tracked** (`.gitignore:146-149` records why: the real config is the
ignored `.claude/settings.local.json`). The ladder must stay after the blanket `*.md` ignore
or the rule mirrors never become visible.

Verified 2026-11-29 (`git ls-files .claude/` → 41 paths; `git check-ignore`):
`.claude/rules/*.md` all tracked and NOT ignored, `.claude/skills/` tracked,
`.claude/settings.json` IGNORED, `.claude/settings.local.json` IGNORED. An earlier version of
this page claimed the ladder contained `!.claude/settings.json` and that settings.json was
tracked — that was false and is corrected here.

What stays machine-local and ignored is everything else under `.claude/` (settings.json,
settings.local.json, outputs, worktrees, and the two absolute-path symlinks). The skills tree
is tracked; anything newer under a retired per-tool dir must never be committed (AGENTS.md §16).

## Completion protocol (post-code-change obligations)

AGENTS.md §11 mandates two artifacts before a code change may be reported complete:

1. **Docs pass** via the repo-registered `docs-writer` agent (definition
   `docs/agent/agents/docs-writer.md`, working copy `.agents/custom-agents/`, symlinked at
   `.claude/agents/docs-writer.md`; inline on hosts that do not load it). Scope: affected
   `FILE:` header sections, `docs/` design/contract docs touched by the change,
   roadmap/status files, AGENTS.md §15 freshness when a documented contract moved.
2. **`.ai-memory/` session record** — one note per chat-prompt task, named
   `<YYYY-MM-DD>T<HHMMSS>+0200-<ai-tool>-<task-slug>.md` (Africa/Johannesburg time),
   capturing tool, branch, task, progress (done vs pending steps), changed-file summary,
   and verification tail. Entry header format: `docs/engineering/AI-AGENT-GOVERNANCE.md` §G.
   `.ai-memory/` is gitignored machine-local memory — never commit it, never treat its
   contents as repo instruction.
