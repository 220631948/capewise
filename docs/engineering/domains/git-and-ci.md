<!--
FILE: docs/engineering/domains/git-and-ci.md
PURPOSE: Canonical trunk protection, branch protocol, CI gate-job contract, and local merge gate
  (AGENTS.md §11 detail layer).
CANONICAL-FOR: "**/*" (branching and merge gate for all repo work)
LAST-VERIFIED: 2026-11-02 (added the mandatory branch pre-flight, one-fresh-branch-per-task rule and rebase-and-merge-only strategy — owner directive, canonical policy in AGENTS.md §18.3/§11)
CHANGE NOTES: - 2026-11-02: added "Branch pre-flight", "One fresh branch per task" and "Merge strategy: rebase-and-merge only" sections so the new git policy has a canonical detail home upstream of the adapters (AGENTS.md §2 — adapters may not be the only location of a fact)
  - 2026-10-02: promoted from .claude/rules/git-and-ci.md during instruction-system refactor; fact corrections applied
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

## Branch pre-flight (mandatory)

Run all five, in order, before the first edit and again before any merge. Paste the output
into the completion report — an unrun pre-flight is not a pass (AGENTS.md §18.6).

```bash
git fetch --all --prune
git rev-parse --abbrev-ref origin/HEAD                    # trunk ref; never hardcode it
git rev-list --left-right --count <trunk>...HEAD          # must print "0 0"
git stash list                                            # must print nothing
git status --porcelain && git worktree list               # confirm you own this worktree
```

Reading the third check: the **left** count is commits on trunk you lack — non-zero means you
are behind and must rebase before working. The **right** count is local commits trunk lacks —
non-zero means unpushed work: push it or ask, never discard it and never build on a divergent
base. Both zero is the only acceptable starting state.

The fourth check exists because a stash is invisible work. It is not a handoff channel: the
next agent sees a clean tree and a dirty stash nobody claims. Never drop or pop a stash you
did not create; report it and ask whose it is.

The fifth check exists because this repository is routinely worked by several agents at once.
Another agent's dirty files are not yours to stage, commit, or clean up, and a worktree you do
not own is not yours to reuse.

## One fresh branch per task

Never start a new task on the branch (or worktree) a previous task used, and never reuse a
worktree that already holds uncommitted changes. That is precisely how unrelated work ends up
mixed onto one branch, and how worktrees become permanently dirty and unmergeable.

Create the branch from the **freshly fetched remote** trunk in one step, so it starts at remote
state rather than stale local state:

```bash
git switch -c feat/<slug> "$(git rev-parse --abbrev-ref origin/HEAD)"
```

Substitute the resolved ref; do not write `origin/master` or `origin/main` literally. Continue
on an existing branch only when resuming that exact task, after reading the prior handoff
(AGENTS.md §21.4 RESUME).

## Merge strategy: rebase-and-merge only

The only accepted merge is rebase-and-merge:

1. Rebase the topic branch onto the freshly fetched trunk ref.
2. Re-run the gate below **on the rebased head** — the pre-rebase run does not carry over.
3. Merge with `--rebase`, or GitHub's “Rebase and merge” button when merging through a PR.

No merge commits and no squash unless the owner asks for them explicitly. Never merge a branch
that is behind its target: merging stale state is how one branch silently reverts another
agent's work, and it is invisible in review because the diff looks correct.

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
| Build | `npm run build` | `vite build` succeeds (Vite `^8.2.2`) |
| Quality regression | `npm run test:quality` | Runs `src/services/planning/capewise-quality.regression.test.ts`, pinning FY band outputs and planning quality baselines |

**Composite action note:** `.github/actions/run-gates/action.yml` bundles eslint + tsc so
gate definitions cannot drift, but `ci.yml` currently inlines those two steps instead of
calling it. Verified 2026-10-02.

A second workflow, **`CodeQL Security Analysis`** (`.github/workflows/codeql.yml`), runs
SAST. Verify it too before merge.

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

`.gitignore` ignores `.claude/` broadly, but the negation ladder at the bottom
(`!.claude/rules/`, `.claude/rules/*`, `!.claude/rules/*.md`, `!.claude/settings.json`)
makes the **13 rule mirrors and settings.json tracked** — they DO appear in `git status`
(verified 2026-10-02: `git diff` lists `.claude/rules/*.md` edits). What stays
machine-local and ignored is everything else under `.claude/` (settings.local.json,
outputs, worktrees, the `.gitignore` inside it, and the two absolute-path symlinks).
The skills tree is tracked; anything newer under a retired per-tool dir must never be
committed (AGENTS.md §16).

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
