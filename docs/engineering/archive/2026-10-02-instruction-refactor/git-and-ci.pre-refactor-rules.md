<!--
FILE: docs/engineering/archive/2026-10-02-instruction-refactor/git-and-ci.pre-refactor-rules.md
PURPOSE: Engineering baseline, checklist, or governance document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
description: Trunk protection invariant, branch naming, and the mandatory lint/typecheck/build/secret-scan merge gate
paths:
  - "**/*"
---

# Branching and Merge Gate

## Trunk protection

Direct writes and direct commits to `main` or `master` are forbidden.

- Work on dedicated branches: `feat/*`, `fix/*`, or `chore/*`, or in a dedicated worktree.
- Merge into trunk only after rebasing (`git pull --rebase origin main`), resolving conflicts,
  and passing the gate below.

Do not hardcode the current branch name in this rule: it is repo state, not policy, and it rots
on the next branch switch. Read the live branch with `git rev-parse --abbrev-ref HEAD`.

## Required gates before merge

GitHub Actions workflow **`CI & Security Checks`** (`.github/workflows/ci.yml`) owns the
authoritative gate. Its required job is named `gate`; the workflow requires the
`ubuntu-latest` runner and Node 22 (`actions/setup-node@v7`), and checks out with
`actions/checkout@v7`. Steps that must be green:

| Step | Command | Purpose |
| ---- | ------- | ------- |
| ESLint | `npx eslint "src/" --quiet` | Zero unused/stale imports are compile failures |
| TypeScript | `npx tsc --noEmit` | Must emit zero errors |
| Security tests | `npm run test:security` | Test suite covering security invariants |
| Build | `npm run build` | `vite build` succeeds |
| Gitleaks | `gitleaks/gitleaks-action@v3` | Secret scanning |

A second workflow, **`CodeQL Security Analysis`** (`.github/workflows/codeql.yml`), runs
SAST. Verify it too before merge.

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

`.gitignore:46` is `.claude/`, so everything under `.claude/` is ignored. Git still tracks files
already added before that rule landed: `.claude/launch.json` and the skills tree are tracked,
while **`.claude/rules/` is untracked and ignored**. Changes to rule files therefore never appear
in `git status` — verify edits by reading the file back rather than trusting a clean status.
