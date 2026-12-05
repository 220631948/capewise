<!--
FILE: docs/engineering/domains/git-and-ci.md
PURPOSE: Canonical trunk protection, branch protocol, CI gate-job contract, and local merge gate
  (AGENTS.md §11 detail layer).
CANONICAL-FOR: "**/*" (branching and merge gate for all repo work)
LAST-VERIFIED: 2026-10-27 (§Testing reality corrected: the `test:security` CI-gate claim was false and CI has had no runner allocated since 2026-10-07; real lanes are test:quality/test:authz/test:domain/test:unit/test:all)
CHANGE NOTES: - 2026-10-02: promoted from .claude/rules/git-and-ci.md during instruction-system refactor; fact corrections applied
  - 2026-11-29: Tracked-file caveat corrected — the negation ladder does NOT re-include
    `.claude/settings.json` (it is ignored at `.gitignore:146-149` and untracked); the
    previous text listed `!.claude/settings.json` as a ladder member and called settings.json
    tracked. Re-verified with `git ls-files .claude/` and `git check-ignore`; the `.claude/skills/`
    and `.claude/launch.json` re-includes were missing from the old text.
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
authoritative gate. It defines two jobs: `validate` (which does the real work) and `gate`
(a thin `needs: validate` confirmation job). The `validate` job runs on `ubuntu-latest` with
Node 22, and checks out with:

| Action | Version (verified 2026-10-02) |
| ------ | ----------------------------- |
| `actions/checkout` | `@v4` |
| `actions/setup-node` | `@v4` (Node 22) |
| `gitleaks/gitleaks-action` | `@v2` |

Steps that must be green in `validate`:

| Step | Command | Purpose |
| ---- | ------- | ------- |
| ESLint | `npx eslint "src/" --quiet` | Zero unused/stale imports are compile failures |
| TypeScript | `npx tsc --noEmit` | Must emit zero errors |
| Build | `npm run build` | `vite build` succeeds (Vite `^8.3.5`) |
| Quality regression | `npm run test:quality` | Runs `src/services/planning/capewise-quality.regression.test.ts`, pinning FY band outputs and planning quality baselines |

**Composite action note:** `.github/actions/run-gates/action.yml` bundles eslint + tsc so
gate definitions cannot drift, but `ci.yml` currently inlines those two steps instead of
calling it. Verified 2026-10-02.

A second workflow, **`CodeQL Security Analysis`** (`.github/workflows/codeql.yml`), runs
SAST. Verify it too before merge.

A third workflow, **`Security Scan`** (`.github/workflows/security-scan.yml`), runs a weekly
`npm audit --audit-level=high` (schedule `0 6 * * 1`, plus `workflow_dispatch`). It complements
`ci.yml` (gitleaks action + lint, typecheck, build and all test suites) and `codeql.yml` (SAST),
but is **not** a PR-time gate — there is no
`.github/workflows/security.yml` in this repository. PR-time security enforcement comes from
`ci.yml`'s `validate` job plus the local `npm run security:scan` (gitleaks whole-history).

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

CI reality (re-verified 2026-10-27): `.github/workflows/ci.yml` *defines* a `validate` job
running ESLint, `tsc --noEmit`, build and `test:quality`, but no runner has been allocated
to this repository since 2026-10-07, so the job cannot execute and the required status
context can never report. CI is documentation, not enforcement. `npm run gates` is the only
check set that actually executes, and it must be run locally before any push.

## Local gate

Run from the repo root before opening a PR:

```bash
npx eslint --quiet "src/"
npx tsc --noEmit
npm run build
```

`npm run lint` is `eslint src/ && tsc --noEmit`. Note the deliberate scope difference: the npm
script lints only `src/`, while CI lints the `src/` glob too but the agent-core and script
surfaces (`src/agent-core`, `server.ts`, `scripts/poc6-demo.ts`) are covered by
`npx tsc --noEmit` and CI rather than by `npm run lint`. Quote the glob in zsh; an unquoted
`--include=*.ts` fails with `zsh: no matches found`.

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
