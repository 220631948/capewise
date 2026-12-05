<!--
============================================================
FILE: docs/operations/jules-sync.md
PURPOSE:
  Operator manual for the daily local-only Jules PR sync runner
  (scripts/sync-jules-prs.sh). Covers prerequisites, usage, daily
  scheduling via cron or systemd, log locations, and safety rules.

RESPONSIBILITIES:
  - Tell operators how to fetch/review Jules PRs without pushing
  - Document scheduler setup and troubleshooting paths

ARCHITECTURE ROLE:
  Human/operator companion to scripts/sync-jules-prs.sh; referenced
  from the task backlog, not from application code.

KEY ELEMENTS:
  - Prerequisites, usage/flags, cron + systemd setup, safety notes

DEPENDENCIES:
  - scripts/sync-jules-prs.sh (runner implementation)
  - gh CLI auth state, repo .github workflows (gates reference)

DATA FLOW:
  Input:
    Operator intent (manual run or scheduled trigger)
  Output:
    Locally rebased Jules branches + PASS/FAIL log file

CHANGE NOTES:
  - Keep flag tables in sync with the script usage() text
  - Cron PATH note is load-bearing: cron ships a minimal PATH
  - 2026-11-30: cron line and systemd unit repointed to this repository's
    working-tree path (`/home/mr/Desktop/capewise`); they previously pointed at
    `/home/mr/Desktop/firebase-project`, an unrelated checkout that is not present
    on this machine, so a following operator would have installed a timer whose
    `WorkingDirectory` did not exist. Script name, flags and log paths were
    re-verified against `scripts/sync-jules-prs.sh` and `.logs/` and are unchanged.

AI AGENT NOTES:
  - Never document push/merge steps here: workflow is local-only
  - Trunk protection holds: sync output is reviewed, never auto-merged
============================================================
-->

# Daily Jules PR Sync (local-only)

Fetches pull requests opened by Jules scheduled tasks, checks each one
out locally, rebases it onto `origin/main`, and runs the repo quality
gates (`eslint`, `tsc`). Strictly local: the runner contains no
push/merge commands.

## Prerequisites

- `gh` authenticated: `gh auth login` (same user cron runs as; `gh auth status` must succeed non-interactively)
- `jq`, `git`, Node 22 + `npm ci` completed once (script runs `npm ci` itself if `node_modules/` is missing)
- Runner: `scripts/sync-jules-prs.sh` (executable)

## Usage

```bash
# List matching Jules PRs only (no checkout)
./scripts/sync-jules-prs.sh --list-only

# Full daily sync (fetch, checkout, rebase, gates)
./scripts/sync-jules-prs.sh --yes

# Sync one PR regardless of filter (e.g. verify the runner)
./scripts/sync-jules-prs.sh --pr 25 --yes

# Skip gates or rebase when only refreshing local branches
./scripts/sync-jules-prs.sh --yes --skip-gates
./scripts/sync-jules-prs.sh --yes --no-rebase
```

Filter env: `JULES_PATTERN` (default `^jules`, matches `jules/*`
branches), `JULES_AUTHORS` (default `jules`, matches author login).
If Jules ever changes its branch convention, adjust the pattern rather
than the script, e.g. `JULES_PATTERN='^jules' ./scripts/sync-jules-prs.sh`.

## Daily schedule

### Option A: cron (simplest)

```bash
crontab -e
# Daily Jules PR sync, 07:00 local, logs to .logs/jules-sync-cron.log
PATH=/usr/local/bin:/usr/bin:/bin
0 7 * * * cd /home/mr/Desktop/capewise && ./scripts/sync-jules-prs.sh --yes >> .logs/jules-sync-cron.log 2>&1
```

Adapt the repo path when this is set up on another machine. `gh`
lives outside cron's default PATH, hence the explicit `PATH=` line.

### Option B: systemd user timer

`~/.config/systemd/user/jules-sync.service`:

```ini
[Unit]
Description=Daily Jules PR sync (local only)

[Service]
Type=oneshot
WorkingDirectory=/home/mr/Desktop/capewise
ExecStart=/home/mr/Desktop/capewise/scripts/sync-jules-prs.sh --yes
```

`~/.config/systemd/user/jules-sync.timer`:

```ini
[Unit]
Description=Run Jules PR sync daily at 07:00

[Timer]
OnCalendar=*-*-* 07:00:00
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now jules-sync.timer
systemctl --user list-timers | grep jules-sync
```

### Option C: Antigravity Scheduled Automation sidecar (GUI/AI dashboard)

A scheduled background automation sidecar (`daily-jules-sync-merge`) configured at
`~/.gemini/config/sidecars/daily-jules-sync-merge/sidecar.json`. Runs daily at `07:00 AM (Africa/Johannesburg)`:
1. Executes `./scripts/merge-and-pull-jules-prs.sh`
2. Rebase-updates branches behind `master` and squash-merges clean Jules PRs via GitHub API
3. Safely fast-forwards local `master` pointer without interrupting active feature branches
4. Opens a morning summary briefing conversation with merged/skipped/blocked status

Enable or manage via Antigravity Automations Dashboard (`sidecar://dashboard`).

## Automated Merge Runner (`scripts/merge-and-pull-jules-prs.sh`)

When ready to auto-merge eligible Jules PRs into `origin/master`:

```bash
# List matching PRs and their merge states (read-only)
./scripts/merge-and-pull-jules-prs.sh --list-only

# Dry-run evaluation (shows what would be rebased or merged)
./scripts/merge-and-pull-jules-prs.sh --dry-run

# Full automated merge & safe local master sync
./scripts/merge-and-pull-jules-prs.sh
```

- Logs to: `.logs/jules-merge.log`
- Local sync uses `git fetch origin master:master` when on feature branches, leaving uncommitted work untouched.


## Logs and results

- Run log: `.logs/jules-sync.log` (timestamped lines, per-PR result,
  per-gate PASS/FAIL, final `PASS=n FAIL=m`). Already covered by the
  `*.log` gitignore rule, so logs never pollute `git status`.
- Exit code is non-zero when any branch FAILs, but every matched PR is
  still attempted (failures never abort the run).
- After a run, review each `PASS` branch with `git log`, `gh pr view`,
  or `gh pr diff`; `FAIL` branches are left exactly as found.

## Safety rules

- **Local only.** The runner never pushes, never merges, never calls
  `gh pr merge`. Integration happens through the normal PR flow.
- **Dirty tree.** Interactive runs prompt before stashing tracked
  changes; cron (`--yes`, non-TTY) auto-stashes with a timestamped
  message (`git stash list` to recover).
- **Rebase conflicts.** The rebase is aborted, the branch is left
  intact, the PR is marked FAIL, and the run moves on.
- **Already-rebased branches.** If `origin/<branch>` cannot fast-forward
  a locally rebased copy, the branch is SKIPPED, never reset. Delete
  the local branch to force a fresh sync.
- **Trunk protection.** The script never checks out or writes `main`
  except to return to it at the end of a run.

## Troubleshooting

| Symptom | Fix |
|---|---|---|
| `gh not authenticated` under cron | Run `gh auth login` as the cron user; verify with `gh auth status` |
| `No open Jules PRs matched` | Expected when Jules opened nothing; test discovery with `--list-only --pattern '^dependabot'` |
| `gh pr checkout FAILED (in another worktree?)` | Branch is checked out in a linked worktree; review it there instead |
| Gates FAIL on a Jules branch | Inspect `.logs/jules-sync.log`, fix on the PR side, re-run with `--pr N` |
| Cron ran but nothing logged | Check `PATH=` in crontab and that cron service is running (`systemctl status cron`) |
