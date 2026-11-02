---
description: Mandatory git pre-flight, one-fresh-branch-per-task, rebase-and-merge-only strategy, and stash/worktree discipline
applyTo: "**/*"
---

Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.

Upstream chain: `AGENTS.md §11, §18.3` → `docs/engineering/domains/git-and-ci.md` → this file.

## Pre-flight — before the first edit, and again before any merge

```bash
git fetch --all --prune                                  # 1. every check below is stale without it
git rev-parse --abbrev-ref origin/HEAD                   # 2. resolve trunk; never hardcode it
git rev-list --left-right --count <trunk>...HEAD         # 3. must print "0 0"
git stash list                                           # 4. must print nothing
git status --porcelain && git worktree list              # 5. worktree must be yours
```

- **3 — read both directions.** Left = commits on trunk you lack: you are behind, rebase before working. Right = local commits trunk lacks: unpushed work — push it or ask. Never discard it; never build on a divergent base. `0 0` is the only acceptable start.
- **4 — a stash is invisible work.** The next agent sees a clean tree and a stash nobody claims. Never drop or pop a stash you did not create; report it and ask whose it is. A stash is not a handoff channel.
- **5 — this repo is worked by several agents at once.** Another agent's dirty files are not yours to stage, commit, or clean; a worktree you do not own is not yours to reuse.

## One fresh branch per task

Never start a new task on the branch or worktree a previous task used, and never reuse a worktree that already holds uncommitted changes. That is how unrelated work ends up on one branch and how worktrees become permanently dirty.

Cut the branch from the **freshly fetched remote** trunk so it starts at remote state, not stale local state:

```bash
git switch -c feat/<slug> "$(git rev-parse --abbrev-ref origin/HEAD)"
```

Use `feat/`, `fix/` or `chore/` prefixes. Continue on an existing branch only when resuming that exact task, after reading the prior handoff (AGENTS.md §21.4 RESUME).

## Rebase-and-merge is the only merge strategy

1. Rebase the topic branch onto the freshly fetched trunk ref.
2. Re-run the gates **on the rebased head** — a pre-rebase run does not carry over.
3. Merge with `--rebase`, or GitHub's "Rebase and merge" when merging through a PR.

No merge commits and no squash unless the owner asks explicitly. Never merge a branch that is behind its target: merging stale state silently reverts another agent's work and the diff still looks correct in review.

Force-push, `reset --hard`, history rewrites, branch/worktree deletion and `git push` all still require explicit owner authorization (AGENTS.md §11 approval gates) — this file grants none.
