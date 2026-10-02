---
description: Trunk protection invariant, branch naming, and the mandatory lint/typecheck/build/secret-scan merge gate
paths:
  - "**/*"
---

# Branching & Merge Gate (adapter)

- Never commit directly to trunk. Resolve trunk dynamically via `git rev-parse --abbrev-ref origin/HEAD` (today `master`; `main` also exists; CI triggers on both). Never hardcode a branch name in a command; never run `git pull --rebase origin main`.
- Work on `feat/*`, `fix/*`, `chore/*` or a worktree; merge only after rebase onto the resolved trunk and passing the gate.
- CI gate job `gate` (`.github/workflows/ci.yml`, checkout@v4 + setup-node@v4 Node 22 + gitleaks-action@v2): `npx eslint "src/" --quiet`, `npx tsc --noEmit`, `npm run test:security`, `npm run build`, `npx tsx src/services/planning/capewise-quality.regression.test.ts`. CodeQL runs as a second workflow.
- `.claude/rules/*.md` (13 mirrors) and `settings.json` ARE tracked via the `.gitignore` negation ladder; the rest of `.claude/` is ignored. Verify rule edits in `git status`.
- Completion protocol after any code change (AGENTS.md §11): docs pass via the repo-registered `docs-writer` agent (inline if the host does not load it) + timestamped `.ai-memory/` session record; both before claiming complete.

Read `docs/engineering/domains/git-and-ci.md` before editing these paths.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
