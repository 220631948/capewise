---
description: Trunk protection invariant, branch naming, and the mandatory lint/typecheck/build/secret-scan merge gate
paths:
  - "**/*"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md §11, §18.3`
2. `docs/engineering/SECURITY_AND_GIT_GATES.md`
3. `docs/engineering/domains/git-and-ci.md`

AGENTS.md §2: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# Branching & Merge Gate (adapter)

- Never commit directly to trunk. Resolve trunk dynamically via `git rev-parse --abbrev-ref origin/HEAD` (today `master`; `main` also exists; CI triggers on both). Never hardcode a branch name in a command; never run `git pull --rebase origin main`.
- Work on `feat/*`, `fix/*`, `chore/*` or a worktree; merge only after rebase onto the resolved trunk and passing the gate.
- **Pre-flight before the first edit and again before any merge** (`AGENTS.md §18.3`, detail in `docs/engineering/domains/git-and-ci.md`):
  1. `git fetch --all --prune` — every check below is stale without it.
  2. `git rev-parse --abbrev-ref origin/HEAD` — resolve the trunk; never hardcode it.
  3. `git rev-list --left-right --count <trunk>...HEAD` — must print `0 0`. Left = you are behind (rebase first). Right = unpushed commits (push or ask; never discard, never build on a divergent base).
  4. `git stash list` — must be empty. Never drop or pop a stash you did not create; a stash is invisible work, not a handoff channel.
  5. `git status --porcelain` + `git worktree list` — confirm the worktree is yours; another agent's dirty files are not yours to stage or clean.
- **One fresh branch per task:** never reuse the branch or worktree of a prior task, and never reuse a worktree holding uncommitted changes. Cut it from remote trunk: `git switch -c feat/<slug> "$(git rev-parse --abbrev-ref origin/HEAD)"`. Same branch only when resuming that exact task (`AGENTS.md §21.4 RESUME`).
- **Rebase-and-merge is the only merge strategy:** rebase onto the fetched trunk, re-run the gates on the rebased head, then `--rebase` / GitHub “Rebase and merge”. No merge commits, no squash unless the owner asks. Never merge a branch that is behind its target — that silently reverts other agents' work.
- CI job `validate` (`.github/workflows/ci.yml`, checkout@v4 + setup-node@v4 Node 22 + gitleaks-action@v2): `npx eslint "src/" --quiet`, `npx tsc --noEmit`, `npm run build`, `npm run test:quality`. Job `gate` is a thin `needs: validate` confirmation. CodeQL runs as a second workflow.
- `.claude/rules/*.md` (13 mirrors) and `settings.json` ARE tracked via the `.gitignore` negation ladder; the rest of `.claude/` is ignored. Verify rule edits in `git status`.
- Completion protocol after any code change (AGENTS.md §11): docs pass via the repo-registered `docs-writer` agent (inline if the host does not load it) + timestamped `.ai-memory/` session record; both before claiming complete.

Read `docs/engineering/domains/git-and-ci.md` before editing these paths.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
