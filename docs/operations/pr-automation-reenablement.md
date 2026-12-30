<!--
FILE: docs/operations/pr-automation-reenablement.md
PURPOSE: Operations runbook for repository variable pause/throttle controls and staged re-enablement of disabled PR automation workflows without triggering an Actions queue storm.
LAST-VERIFIED: 2026-12-29
CHANGE NOTES:
  - 2026-12-29: initial runbook documenting vars.* pause/throttle controls, always-on safety guardrails, staged re-enablement order for all 8 disabled workflows, backfill procedure, and verification commands.
-->

# PR Automation Pause Controls & Staged Re-Enablement Runbook

This runbook explains how to pause or throttle heavy PR automation workflows during high GitHub Actions load **without manually disabling safety guardrails**, and how to safely re-enable the 8 workflows that were manually disabled on `2026-12-29`.

## Always-on safety guardrails (never disable manually)

Keep these two workflows enabled at all times — they are lightweight, read-mostly, and protect `master` from unlabeled or security-sensitive PRs merging automatically:

- **`.github/workflows/pr-labeler.yml` (`PR Labeler`)** — applies `area:*` path labels (`.github/labeler.yml`), classifies risk (`manual-review` vs `auto-merge`) using `.github/scripts/check-sensitive-paths.sh` from the default branch, disarms native auto-merge on sensitive/blocking PRs, and runs an hourly drift-recovery sweep for unlabeled open PRs.
- **`.github/workflows/pr-automerge-guard.yml` (`PR Auto-Merge Guard`)** — standalone fail-closed guardrail triggered on `pull_request` events targeting `master` and on `workflow_dispatch` (paginated sweep). Disarms native auto-merge on any PR that is draft, lacks `auto-merge`, carries a blocking label (`manual-review`, `do-not-merge`, `no-automerge`), or matches `.github/sensitive-paths.txt`. It intentionally ignores `vars.PR_BRANCH_SYNC_PAUSED` and `vars.PR_AUTOMERGE_PAUSED`.

## Repository variable pause & throttle controls

Configure these under **Repository Settings → Secrets and variables → Actions → Variables** (or via `gh variable set`). Setting any pause variable to `true` causes the corresponding workflow jobs to skip mutating actions and record a clear notice in `GITHUB_STEP_SUMMARY` while keeping fail-closed disarming active.

| Variable | Values | Affected workflows & behavior |
|---|---|---|
| `PR_BRANCH_SYNC_PAUSED` | `true` / `false` (default unset = `false`) | `.github/workflows/auto-rebase-and-merge.yml` (`update-pr-branches`): skips `gh pr update-branch` calls and App token minting while keeping read-only reporting and fail-closed auto-merge disarming active. |
| `PR_BRANCH_SYNC_MAX_PRS` | Non-negative integer (e.g., `5`, `15`, `30`; unset = unlimited) | `.github/workflows/auto-rebase-and-merge.yml` (`update-pr-branches`): caps the number of `gh pr update-branch` calls executed per run across paginated open PRs. Invalid values fail safe to `0`. |
| `PR_RECONCILE_PAUSED` | `true` / `false` (default unset = `false`) | `.github/workflows/jules-pr-reconcile.yml` (`conflict-triage`, `reconcile`): exits early with a `GITHUB_STEP_SUMMARY` notice and skips bare-repo fetches, label mutations, comments, and `gh workflow run` dispatches. |
| `PR_AUTOMERGE_PAUSED` | `true` / `false` (default unset = `false`) | `.github/workflows/auto-merge-jules.yml` (`evaluate` draft promotion & enablement steps) and `.github/workflows/dependabot-automerge.yml` (`automerge`): halts new draft promotion and `gh pr merge --auto` arming while keeping fail-closed disarming active. |

### Emergency queue-storm mitigation (no workflow disablement)

```bash
# Pause heavy branch updates, reconciliation sweeps, and new auto-merge arming
gh variable set PR_BRANCH_SYNC_PAUSED --body "true"
gh variable set PR_RECONCILE_PAUSED --body "true"
gh variable set PR_AUTOMERGE_PAUSED --body "true"
```

Safety guardrails (`pr-labeler.yml` and `pr-automerge-guard.yml`) remain active.

## Staged re-enablement of the 8 disabled workflows

Before re-enabling any heavy workflow, confirm that `AUTOMATION_APP_ID` and `AUTOMATION_APP_PRIVATE_KEY` are configured per [GitHub Automation App Runbook](github-automation-app.md) so branch updates do not trigger `action_required` CI deadlocks.

### Stage 0: Pre-set pause & throttle variables

Set the pause switches **before** re-enabling the disabled workflows so re-enabling them cannot immediately flood the Actions queue:

```bash
gh variable set PR_BRANCH_SYNC_PAUSED --body "true"
gh variable set PR_BRANCH_SYNC_MAX_PRS --body "5"
gh variable set PR_RECONCILE_PAUSED --body "true"
gh variable set PR_AUTOMERGE_PAUSED --body "true"
```

### Stage 1: Re-enable always-on safety guardrails and lightweight PR checks

1. **`pr-labeler.yml`** — re-enable first so all new PR events receive `area:*` and risk labels.
2. **`pr-title-lint.yml`** — lightweight commit/title check with zero branch mutations.
3. **`codeql.yml`** — SAST security scanning (scheduled + PR security check).
4. Verify **`pr-automerge-guard.yml`** is active (new standalone workflow on `master`).

```bash
gh workflow enable pr-labeler.yml
gh workflow enable pr-title-lint.yml
gh workflow enable codeql.yml
gh workflow list --all
```

### Stage 2: Run full paginated backfill and auto-merge guard sweep

1. Trigger a full paginated backfill on `pr-labeler.yml` (empty `pr_number`, `only_unlabeled=false`) to apply missing `area:*` labels from `.github/labeler.yml` and risk labels (`manual-review` / `auto-merge`) across all 300+ open non-draft PRs:

```bash
gh workflow run pr-labeler.yml
```

2. Trigger a paginated sweep on `pr-automerge-guard.yml` (empty `pr_number`) to disarm any remaining ineligible native auto-merge requests:

```bash
gh workflow run pr-automerge-guard.yml
```

3. Verify 0 unlabeled open non-draft PRs and 0 ineligible PRs with native auto-merge armed:

```bash
# Confirm unlabeled non-draft open PR count is 0
gh api --paginate --slurp "repos/220631948/capewise/pulls?state=open&per_page=100" \
  --jq '(add // []) | map(select(.draft == false and (.base.ref == "master" or .base.ref == "main") and ((.labels // []) | length == 0))) | length'

# Confirm armed auto-merge PRs all carry `auto-merge` and zero blocking labels
gh api --paginate --slurp "repos/220631948/capewise/pulls?state=open&base=master&per_page=100" \
  --jq '
    (add // [])
    | map(select(.auto_merge != null))
    | map({
        number,
        draft,
        labels: [(.labels // [])[].name],
        ineligible: (
          .draft == true
          or ([(.labels // [])[].name] | index("auto-merge") == null)
          or ([(.labels // [])[].name] | any(. == "manual-review" or . == "do-not-merge" or . == "no-automerge"))
        )
      })
    | map(select(.ineligible))
  '
```

Do not proceed to Stage 3 until both checks return `0` / `[]`.

### Stage 3: Re-enable branch syncing with capped batch size

1. Re-enable **`auto-rebase-and-merge.yml`** while `PR_BRANCH_SYNC_PAUSED=true` and `PR_BRANCH_SYNC_MAX_PRS=5`.
2. Unpause branch syncing and trigger a controlled single-batch sweep:

```bash
gh workflow enable auto-rebase-and-merge.yml
gh variable set PR_BRANCH_SYNC_PAUSED --body "false"
gh workflow run auto-rebase-and-merge.yml
```

3. Monitor the Actions queue (`gh run list --status in_progress --limit 20` and `gh run list --status queued --limit 20`). Confirm the run updated at most `5` PR branches and that triggered `CI & Security Checks` runs complete cleanly without `action_required`.
4. Gradually ramp `PR_BRANCH_SYNC_MAX_PRS` as queue depth stays healthy (`5` → `15` → `30`), or delete the variable once the backlog drains:

```bash
gh variable set PR_BRANCH_SYNC_MAX_PRS --body "15"
# Later, once median PRs behind master has normalized:
gh variable set PR_BRANCH_SYNC_MAX_PRS --body "30"
```

### Stage 4: Re-enable auto-merge arming and reconciliation

1. Re-enable **`auto-merge-jules.yml`**, **`dependabot-automerge.yml`**, and **`jules-pr-reconcile.yml`** while their pause variables are still `true`.
2. Unpause auto-merge arming first, verify behavior on a single green `auto-merge` PR, then unpause reconciliation:

```bash
gh workflow enable auto-merge-jules.yml
gh workflow enable dependabot-automerge.yml
gh workflow enable jules-pr-reconcile.yml

gh variable set PR_AUTOMERGE_PAUSED --body "false"
# Verify on one eligible PR before unpausing 30-minute reconciliation sweeps:
gh variable set PR_RECONCILE_PAUSED --body "false"
```

### Stage 5: Confirm retired `merge-eligibility-gate.yml` stays retired

`merge-eligibility-gate.yml` is **not** present in `.github/workflows/` on `master` (its merge-gating responsibilities are handled by `CI & Security Checks`, `pr-labeler.yml`, `pr-automerge-guard.yml`, and `auto-merge-jules.yml`). Do **not** re-enable any historical/orphaned `merge-eligibility-gate.yml` entry in GitHub Actions:

```bash
# Confirm no file exists in trunk and check whether an orphaned workflow entry remains disabled
test ! -f .github/workflows/merge-eligibility-gate.yml && echo "Retired from master"
gh api "repos/220631948/capewise/actions/workflows" \
  --jq '.workflows[] | select(.path | contains("merge-eligibility-gate")) | {id, name, path, state}'
```

## Summary checklist of all 8 previously disabled workflows

| # | Workflow file | Stage | Target state | Notes |
|---|---|---|---|---|
| 1 | `.github/workflows/pr-labeler.yml` | Stage 1 | `active` (always-on) | Run `workflow_dispatch` full backfill in Stage 2 |
| 2 | `.github/workflows/pr-title-lint.yml` | Stage 1 | `active` | Lightweight title check |
| 3 | `.github/workflows/codeql.yml` | Stage 1 | `active` | Security SAST scan |
| 4 | `.github/workflows/auto-rebase-and-merge.yml` | Stage 3 | `active` (throttled) | Guarded by `PR_BRANCH_SYNC_PAUSED` and `PR_BRANCH_SYNC_MAX_PRS` |
| 5 | `.github/workflows/auto-merge-jules.yml` | Stage 4 | `active` | Arming guarded by `PR_AUTOMERGE_PAUSED`; disarming stays active |
| 6 | `.github/workflows/dependabot-automerge.yml` | Stage 4 | `active` | Arming guarded by `PR_AUTOMERGE_PAUSED` |
| 7 | `.github/workflows/jules-pr-reconcile.yml` | Stage 4 | `active` | Guarded by `PR_RECONCILE_PAUSED` |
| 8 | `.github/workflows/merge-eligibility-gate.yml` | Stage 5 | **Retired** (absent on `master`) | Keep disabled/retired; do not re-enable |
