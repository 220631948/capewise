<!--
FILE: docs/engineering/domains/git-and-ci.md
PURPOSE: Canonical trunk protection, branch protocol, CI gate-job contract, and local merge gate
  (AGENTS.md §11 detail layer).
CANONICAL-FOR: "**/*" (branching and merge gate for all repo work)
LAST-VERIFIED: 2026-12-28 (CI runs five parallel jobs: lint-typecheck-build, 4-leg sharded test:discover matrix, security-compliance including pinned SHA-256-verified gitleaks CLI via ./.github/actions/setup-gitleaks + scripts/quality/security-gate.sh, qa:test-scripts/docs:specs/docs:mermaid/qa:reachability/qa:ci-parity/security:env-names and actionlint/zizmor workflow linting, a11y-audit, and functions-build, gated by jobs.gate; shared setup-node-npm, setup-gitleaks & run-gates actions with actions/setup-node@v4 reading .nvmrc for Node 24 LTS; includes npm run ui:tokens; excludes runner-blocked GDAL/Firestore emulator integration steps; jules-pr-reconcile.yml includes read-only conflict-triage job; .gitattributes limits merge=union to CHANGELOG.md)
CHANGE NOTES:
  - 2026-12-30: documented tiered CodeQL SAST (in-job PR changed-files filter + push paths-ignore),
    branch-scoped push/pull_request concurrency cancellation, regression test coverage, and the
    maintainer runbook to re-enable workflow 349927159 and dispatch a master scan.
  - 2026-12-28: replaced `gitleaks/gitleaks-action` documentation with `./.github/actions/setup-gitleaks` (pinned `gitleaks` `v8.30.1`, SHA-256 verified) and `scripts/quality/security-gate.sh` (`--range`/`--full` git history + `--dir .` working tree).
  - 2026-12-25: sharded `npm run test:discover` across the 4-leg CI `tests` matrix (`--shard=1/4`..`4/4`), pointed `test:all` to `npm run test:discover`, and documented `npm run test:discover` in local gate docs.
  - 2026-12-25: documented automated conflict-triage job, hot-file/wave labels, `.gitattributes` union-merge scope, `package-lock.json` regeneration, and clean branch recreation for historical secret-scan findings.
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
  - 2026-12-25: switched TypeScript gate to npm run typecheck (root tsconfig.json including bin/ plus strict scripts/learning/tsconfig.json).
  - 2026-12-30: chained tsconfig.tooling.json into npm run typecheck (covers root configs, e2e-verification/, and active operational/QA scripts) with an incremental legacy ratchet for remaining scripts/ files.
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
- Merge into trunk only after rebasing onto the resolved trunk ref, resolving conflicts, and
  passing the gate below.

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
| `./.github/actions/setup-gitleaks` | Pinned `gitleaks` CLI (`v8.30.1`, SHA-256 verified; zero GitHub API calls) |

Steps that must be green across the four parallel jobs:

| Job | Step | Command | Purpose |
| --- | ---- | ------- | ------- |
| `lint-typecheck-build` | ESLint | `npx eslint --max-warnings=1879 src/ server.ts bin/ scripts/learning/ scripts/qa/ scripts/data/ functions/src/ firestore.rules` (via `./.github/actions/run-gates`) | Enforces react-hooks, frontend/backend/QA script targets, warning ceiling, and Firestore rules in one lint gate |
| `lint-typecheck-build` | TypeScript | `npm run typecheck` (via `./.github/actions/run-gates`) | Must emit zero errors across root `tsconfig.json`, strict `scripts/learning/tsconfig.json`, strict `bin/tsconfig.json`, and `tsconfig.tooling.json` (root configs, `e2e-verification/`, and active operational/QA scripts) |
| `lint-typecheck-build` | UI Design Tokens | `npm run ui:tokens` | Enforces semantic theme tokens (no raw Tailwind color palettes) |
| `lint-typecheck-build` | Build | `npm run build` | `vite build` succeeds (Vite `^8.3.5`) |
| `tests` | Sharded test discovery (shards 1/4–4/4) | `npm run test:discover -- --shard=<1..4>/4` | Deterministically discovers and executes all tracked CI-safe `src/**/*.test.{ts,tsx}`, `scripts/**/*.test.{ts,mjs}`, and legacy `scripts/test-*.ts` suites across 4 parallel shards (`fail-fast: false`), running `ISOLATED_TIMING_TESTS` sequentially on shard 1 only |
| `security-compliance` | Compliance, QA & Security | `./.github/actions/setup-gitleaks` + `bash scripts/quality/security-gate.sh` (`--range`/`--full` git history and `--dir .` working tree), `npm run compliance:check`, conflict markers, `npm run qa:test-scripts`, `npm run docs:links`, `npm run citations:gate`, `npm run docs:specs`, `npm run docs:mermaid`, `npm run qa:reachability`, `npm run qa:ci-parity`, `npm run security:env-names`, `npm run governance:gate -- --dir .`, `npm run jargon:gate -- --dir .`, `actionlint` + `zizmor --no-online-audits .github/workflows/ .github/actions/` | Secret scanning (pinned `gitleaks` CLI with `.gitleaks.toml` and `--redact`), mechanical compliance preconditions, test-script/link/citation/spec/Mermaid/reachability/parity/env-name/marker/governance/jargon hygiene, workflow syntax and security linting |
| `a11y-audit` | Accessibility Audit | `node scripts/qa/a11y-ci-audit.mjs` | Playwright + `@axe-core/playwright` WCAG 2.2 AA audit across 14 public and guest routes |
| `functions-build` | Cloud Functions build | `npm --prefix functions ci && npm --prefix functions run build` | Deterministic install + TypeScript compilation for the separate `functions/` package |

**Composite action note:** `.github/actions/setup-node-npm/action.yml`,
`.github/actions/setup-gitleaks/action.yml`, and `.github/actions/run-gates/action.yml`
are consumed by `.github/workflows/ci.yml` so Node/npm setup, pinned Gitleaks CLI
installation, and lint/typecheck gate definitions cannot drift between workflows.

A second workflow, **`CodeQL Security Analysis`** (`.github/workflows/codeql.yml`, workflow ID `349927159`), runs
tiered SAST (`security-extended` on pull requests; `security-extended,security-and-quality` on
`master` pushes, daily `0 6 * * *` schedules, and `workflow_dispatch`) and uploads SARIF results
to GitHub Code Scanning (`upload: always`, job-scoped `security-events: write`, and a fail-closed check
confirming non-empty `.sarif` output in `sarif-results/`). Non-code-only pull requests skip
CodeQL analysis via an in-job changed-files filter so the `Analyze (JavaScript / TypeScript)`
check reports success cleanly for branch ruleset `22940676` without hanging in a pending state,
while `on.push` uses trigger-level `paths-ignore` (`**/*.md`, `docs/**`, `qa_artifacts/**`,
`artifacts/**`, `research/**`, `planning/**`, `e2e-verification/**`). Both `push` and `pull_request`
events share a branch-scoped concurrency group (`${{ github.workflow }}-${{ github.ref }}`) with
`cancel-in-progress: true` so rapid `master` merges never exhaust Actions runners, while `schedule`
and `workflow_dispatch` runs remain isolated by `github.run_id` with cancellation disabled. Keep
GitHub Code Security Default Setup disabled so Advanced Setup SARIF uploads do not conflict.
Regression invariants are guarded by `scripts/qa/verify-codeql-workflow.test.mjs` (auto-discovered
by `npm run test:discover`). Verify it too before merge. For local workflow verification (mirroring
`jobs.security-compliance` in `.github/workflows/ci.yml`), `AGENTS.md` → "Quality gates" lists
`actionlint` and `zizmor --no-online-audits .github/workflows/ .github/actions/`.

**Operational recovery (re-enabling workflow `349927159`):** Because GitHub Actions workflow enabled/disabled
state lives outside git, a repository maintainer with Actions write permissions must re-enable the workflow
after configuration fixes merge and trigger a fresh `master` scan to clear any unscanned commit backlog:

```bash
gh workflow enable codeql.yml --repo 220631948/capewise
gh workflow run codeql.yml --repo 220631948/capewise --ref master
```

Alternatively, open **Actions → CodeQL Security Analysis** in the GitHub UI, click **Enable workflow**, and
click **Run workflow** on `master`, then confirm a fresh Code Scanning analysis uploads for `master` `HEAD`.

A third workflow, **`Security Scan`** (`.github/workflows/security-scan.yml`), runs a weekly
`npm audit --audit-level=high` (schedule `0 6 * * 1`, plus `workflow_dispatch`). It complements
`ci.yml` (pinned `gitleaks` CLI via `scripts/quality/security-gate.sh` + lint, typecheck, build and all test suites) and `codeql.yml` (SAST),
but is **not** a PR-time gate — there is no
`.github/workflows/security.yml` in this repository. PR-time security enforcement comes from
`ci.yml`'s `security-compliance` job plus the local `npm run security:scan` (gitleaks whole-history).

## Testing reality (no `npm test`)

There is no unified `npm test`. The authoritative test runner is `npm run test:discover`
(`scripts/qa/run-discovered-tests.mjs`), which deterministically discovers tracked CI-safe test
files via `git ls-files` and supports `--list` and `--shard=<index>/<total>`. `npm run test:all`
delegates directly to `npm run test:discover` (used by `npm run gates` and
`.github/workflows/deploy-production.yml`). Focused manual `tsx --test` lanes (`test:quality`,
`test:authz`, `test:domain`, `test:unit`, `test:health`, `test:spatial`) remain available for
targeted local runs and are manifest-checked by `npm run qa:test-scripts`, with `test:rules`
separate. E2E is Playwright (`playwright.config.ts`, testDir
`e2e-verification/`, run `npx playwright test`; not wired to an npm script). Legacy
`test-express.js` / `test_endpoints.js` live in `scripts/archive/`.

`test:security`, `test:cct` and `test:planning` do NOT exist in `package.json` and never
gated anything. The previous line on this page asserted that CI gated on the
`test:security` script — that claim was false and is corrected here. It is the same
defect class AGENTS.md §11 records as the standing cautionary case, and it survived because
the phantom-script guard scanned only six files.

CI reality (re-verified 2026-12-25): `.github/workflows/ci.yml` executes on trunk pushes and
pull requests. Parallel jobs run `lint-typecheck-build` (ESLint, `npm run typecheck`, `ui:tokens`,
build, `qa:lazy-chunks`), `tests` (4-leg parallel sharded matrix running
`npm run test:discover -- --shard=1/4` through `4/4` with `fail-fast: false`), `security-compliance` (Gitleaks, `compliance:check`, conflict-marker,
`qa:test-scripts`, doc-link, `docs:specs`, `docs:mermaid`, `security:env-names`, governance,
security, and `actionlint` + `zizmor` gates), `a11y-audit` (Playwright + axe), and
`functions-build` (`npm --prefix functions ci` and `npm --prefix functions run build`),
aggregated by `jobs.gate` (`CI & Security Checks`).
Integration suites requiring external host infrastructure (`test:rules` with Firebase CLI + JDK
emulator, and the GDAL field survey pipeline test) are excluded from the GitHub runner merge gate
and run separately. `npm run gates` remains the local check set (running `npm run test:all` ->
`npm run test:discover`), but it is no longer the only enforcement.

## Local gate

Run from the repo root on Node 24 LTS (`>=24.15.0`; run `nvm use` to read `.nvmrc`) before opening a PR:

```bash
npm run test:discover
npm run gates
npm run ui:tokens
npm run build
npm --prefix functions ci
npm --prefix functions run build
```

`npm run lint` is `eslint --max-warnings=1879 src/ server.ts bin/ scripts/learning/ scripts/qa/ scripts/data/ functions/src/ firestore.rules && npm run typecheck`, matching the CI `lint-typecheck-build` job (via `./.github/actions/run-gates`).

### Tooling TypeScript ratchet (`tsconfig.tooling.json`)

`tsconfig.tooling.json` extends root `tsconfig.json` without weakening any existing project (`tsconfig.json`, `scripts/learning/tsconfig.json`, `bin/tsconfig.json`, or `functions/tsconfig.json`). Newly added scripts under `scripts/qa/**/*.ts` and Playwright suites/fixtures under `e2e-verification/**/*.{ts,tsx}` are typechecked automatically.

Remaining legacy TypeScript files under `scripts/` (for example `scripts/*.test.ts`, one-off ingestion/migration utilities, and legacy verification helpers) are excluded during Phase 1 so rollout does not stall on unrelated script debt. To advance the ratchet:

1. Fix type errors in one legacy script or subfolder under `scripts/`.
2. Add its path or glob to `include` in `tsconfig.tooling.json`.
3. Verify `npm run typecheck` exits 0 on Node 24 before opening the PR.
4. Keep `.agents/**/*` template files excluded (non-runnable skill templates).

When editing files under `.github/workflows/` or `.github/actions/`, also run the workflow linters locally (mirroring `jobs.security-compliance` in `.github/workflows/ci.yml`):

```bash
actionlint
zizmor --no-online-audits .github/workflows/ .github/actions/
```

## Conflict triage and lockfile regeneration

### Automated conflict triage (`jules-pr-reconcile.yml`)

`.github/workflows/jules-pr-reconcile.yml` runs a read-only `conflict-triage` job (`contents: read`, `pull-requests: read`) on schedule and manual dispatch. For every open `CONFLICTING` PR targeting `master` or `main`, it initializes a temporary bare Git repository with `core.hooksPath=/dev/null` and runs `git merge-tree --write-tree --name-only --no-messages` against `origin/master` without ever checking out or executing PR-contributed code.

The downstream `reconcile` job (`pull-requests: write`) syncs conflict labels and posts or updates an idempotent conflict comment (`<!-- jules-conflict-triage -->`) listing exact conflicting paths, hot-file tags, and the recommended resolution wave:

| Label | Meaning |
| --- | --- |
| `conflict:package-json` | Conflict touches `package.json` |
| `conflict:package-lock` | Conflict touches `package-lock.json` |
| `conflict:server-ts` | Conflict touches `server.ts` |
| `conflict:ci-yml` | Conflict touches `.github/workflows/ci.yml` |
| `conflict:pages-app` | Conflict touches `src/pages/app/` |
| `conflict-wave:1` | Disjoint or small conflicts (≤10 changed files, ≤3 conflicts, no hot-file collisions, or small Dependabot manifest bumps) — resolve first |
| `conflict-wave:2` | Targeted backend/manifest/catalog conflicts (≤20 changed files) — resolve after Wave 1 |
| `conflict-wave:3` | Multi-file UI, accessibility, or CI workflow refactors (21–100 changed files, or touching `src/pages/app/` or `.github/workflows/ci.yml`) |
| `conflict-wave:4` | Repo-wide sweeps (>100 changed files) — rebase last after Waves 1–3 land |

### Safe merge attributes (`.gitattributes`)

The repository root `.gitattributes` enables `merge=union` **only** on safe append-only files (`CHANGELOG.md`). Never apply `merge=union` to structured source, manifest, lockfile, or workflow files (`package.json`, `package-lock.json`, `server.ts`, `.github/workflows/ci.yml`), because union merges produce invalid JSON/YAML or duplicate code blocks.

### Regenerating `package-lock.json` after a conflict

Never hand-merge `package-lock.json`. Resolve `package.json` cleanly first, then regenerate the lockfile deterministically from trunk and verify the install:

```bash
git checkout --theirs package-lock.json && npm install --package-lock-only && npm ci
```

### Clearing historical secret-scan failures

Secret scanners (`GitGuardian Security Checks` and `scripts/quality/security-gate.sh --range` via the pinned `gitleaks` CLI) inspect the full `base..head` commit history of a PR. If an earlier commit on a feature branch introduced a flagged fixture or token, a follow-up fix commit alone will not clear the scan. Recreate the PR on a fresh branch from `origin/master` carrying only the cleaned diff (without force-pushing protected history or weakening secret scanning) and close the superseded PR with a link to the replacement.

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
