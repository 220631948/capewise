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

- Never commit directly to trunk. CI enforces `master` as the sole trunk branch (resolve trunk dynamically via `git rev-parse --abbrev-ref origin/HEAD` → `origin/master`). Never hardcode a legacy branch name; rebase onto `origin master`.
- Work on `feat/*`, `fix/*`, `chore/*` or a worktree; merge only after rebase onto the resolved trunk and passing the gate.
- CI runs five parallel blocking jobs in `.github/workflows/ci.yml` (`lint-typecheck-build`, 4-shard `tests` via `npm run test:discover`, `security-compliance`, `a11y-audit`, and `functions-build`), aggregated by `jobs.gate` (`CI & Security Checks`), using `npm run lint`, `npm run typecheck`, `npm run ui:tokens`, `npm run build`, and `zizmor --no-online-audits .github/workflows/ .github/actions/`. CodeQL runs as a second workflow.
- `.claude/rules/*.md` (13 mirrors) ARE tracked via the `.gitignore` negation ladder; **`.claude/settings.json` is NOT** — it is ignored (`.gitignore:146-149`) and untracked, so a settings edit never appears in `git status`. Verify rule edits by reading the file back. (Verified 2026-11-29 with `git ls-files .claude/` + `git check-ignore`; the old "settings.json is tracked" claim was false.)
- Completion protocol after any code change ("Completion protocol"): docs pass via the repo-registered `docs-writer` agent (inline if the host does not load it) + timestamped `.ai-memory/` session record; both before claiming complete.

Read `docs/engineering/domains/git-and-ci.md` before editing these paths.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
