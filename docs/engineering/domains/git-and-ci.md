<!--
FILE: docs/engineering/domains/git-and-ci.md
PURPOSE: Canonical trunk protection, branch protocol, CI gate-job contract, and local merge gate
  (AGENTS.md §11 detail layer).
CANONICAL-FOR: "**/*" (branching and merge gate for all repo work)
LAST-VERIFIED: 2026-12-24 (CI runs five parallel jobs: lint-typecheck-build, 4-leg tests matrix, security-compliance including qa:test-scripts/docs:specs/docs:mermaid/qa:reachability/security:env-names and actionlint/zizmor workflow linting, a11y-audit, and functions-build, gated by jobs.gate; shared setup-node-npm & run-gates actions with actions/setup-node@v4 reading .nvmrc for Node 24 LTS; includes npm run ui:tokens; excludes runner-blocked GDAL/Firestore emulator integration steps)
CHANGE NOTES: - 2026-12-24: standardized CI and local runtime docs on Node 24 LTS (>=24.15.0 via .nvmrc and ./.github/actions/setup-node-npm) and documented local actionlint/zizmor checks.
  - 2026-12-24: documented fail-closed upstream result check contract on jobs.gate.
  - 2026-10-02: promoted from .claude/rules/git-and-ci.md during instruction-system refactor; fact corrections applied
  - 2026-11-29: Tracked-file caveat corrected — the negation ladder does NOT re-include
    `.claude/settings.json` (it is ignored at `.gitignore:146-149` and untracked); the
    previous text listed `!.claude/settings.json` as a ladder member and called settings.json
    tracked. Re-verified with `git ls-files .claude/` and `git check-ignore`; the `.claude/skills/`
    and `.claude/launch.json` re-includes were missing from the old text.
  - 2026-12-24: documented that codeql.yml uploads SARIF to GitHub Code Scanning and that
    AGENTS.md lists actionlint and zizmor for local workflow verification.
  - 2026-12-25: documented post-merge `workflow_dispatch` trunk CI & PR sync in
    `jules-pr-reconcile.yml` and `update-jules-prs.yml` (plus the `GITHUB_TOKEN`
    `pull_request: synchronize` suppression limitation).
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

### Post-merge trunk CI and PR sync under `GITHUB_TOKEN`

Auto-merge workflows (`.github/workflows/auto-merge-jules.yml`, `.github/workflows/auto-rebase-and-merge.yml`, and `.github/workflows/update-jules-prs.yml`) authenticate with `secrets.GITHUB_TOKEN`. Because GitHub Actions anti-recursion rules suppress downstream `push` and `pull_request` events generated by `GITHUB_TOKEN`, `.github/workflows/jules-pr-reconcile.yml` bridges the gap using `workflow_dispatch` (which `GITHUB_TOKEN` is allowed to trigger):

- **`post-merge-dispatch` job** (`pull_request: [closed]`, `merged == true`, base `master`/`main`, least-privilege `contents: read`, `pull-requests: read`, `actions: write`): inspects both `CI & Security Checks` check runs and active/completed `ci.yml` workflow runs on the base branch HEAD SHA before invoking `gh workflow run ci.yml --ref "$BASE_REF"` (skipping duplicate runs on human-merged PRs that already triggered `on: push`) and dispatches `update-jules-prs.yml` to sync open `auto-merge` PR branches. Job-level concurrency groups isolate `reconcile` from `post-merge-dispatch` and collapse rapid consecutive merge bursts onto the latest base HEAD.
- **Scheduled trunk HEAD CI guard** (30-minute `reconcile` sweep): checks the default branch HEAD SHA and dispatches `ci.yml` if zero `CI & Security Checks` check runs and zero active/completed `ci.yml` runs exist.
- **Platform limitation (`pull_request: synchronize`)**: `gh pr update-branch` in `.github/workflows/update-jules-prs.yml` runs under `GITHUB_TOKEN` and still cannot trigger native `pull_request: synchronize` events. After updating a PR branch, `update-jules-prs.yml` explicitly dispatches `ci.yml` against the PR head ref via `workflow_dispatch`; confirm that the "Protect Default Branch (master & main)" ruleset accepts `workflow_dispatch` check runs on PR head SHAs, or push with a non-`GITHUB_TOKEN` credential if `pull_request`-scoped events are required.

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
