---
description: Trunk protection invariant, branch naming, and the mandatory lint/typecheck/build/secret-scan merge gate
paths:
  - "**/*"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md` — "Completion protocol", "Git workflow"
2. `docs/engineering/SECURITY_AND_GIT_GATES.md`
3. `docs/engineering/domains/git-and-ci.md`

AGENTS.md: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# Branching & Merge Gate (adapter)

- Never commit directly to trunk. Resolve trunk dynamically via `git rev-parse --abbrev-ref origin/HEAD` (today `master`; `main` also exists; CI triggers on both). Never hardcode a branch name in a command; never run `git pull --rebase origin main`.
- Work on `feat/*`, `fix/*`, `chore/*` or a worktree; merge only after rebase onto the resolved trunk and passing the gate.
- CI job `validate` (`.github/workflows/ci.yml`, checkout@v4 + setup-node@v4 Node 22 + gitleaks-action@v2): `npx eslint "src/" --quiet`, `npx tsc --noEmit`, `npm run build`, `npm run test:quality`. Job `gate` is a thin `needs: validate` confirmation. CodeQL runs as a second workflow.
- `.claude/rules/*.md` (13 mirrors) ARE tracked via the `.gitignore` negation ladder; **`.claude/settings.json` is NOT** — it is ignored (`.gitignore:146-149`) and untracked, so a settings edit never appears in `git status`. Verify rule edits by reading the file back. (Verified 2026-11-29 with `git ls-files .claude/` + `git check-ignore`; the old "settings.json is tracked" claim was false.)
- Completion protocol after any code change ("Completion protocol"): docs pass via the repo-registered `docs-writer` agent (inline if the host does not load it) + timestamped `.ai-memory/` session record; both before claiming complete.

Read `docs/engineering/domains/git-and-ci.md` before editing these paths.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
