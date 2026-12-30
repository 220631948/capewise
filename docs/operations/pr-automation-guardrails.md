<!--
FILE: docs/operations/pr-automation-guardrails.md
PURPOSE: Operations runbook for the two-tier PR automation architecture (always-on PR guardrails vs. circuit-broken heavy sync/reconciliation automation) and staged incident recovery.
LAST-VERIFIED: 2026-12-29
CHANGE NOTES:
  - 2026-12-29: initial runbook documenting consolidated `.github/workflows/pr-guardrails.yml`, the `PR_HEAVY_AUTOMATION_PAUSED` circuit breaker, `PR_BRANCH_SYNC_MAX_PRS` throttling, and staged backlog recovery.
-->

# PR Automation Guardrails & Sync Circuit Breaker Runbook

CapeWise separates GitHub Actions PR automation into **two tiers** so operators can halt heavy background PR syncing during a CI queue storm with **one repository variable toggle** without ever disabling lightweight governance or creating a labeling blackout.

## Two-Tier Architecture

### Tier 1 — Always-On PR Guardrails (Never Disable)

**Workflow:** `.github/workflows/pr-guardrails.yml` (`PR Guardrails`)

This workflow is intentionally **not** gated by `vars.PR_HEAVY_AUTOMATION_PAUSED` and should **never** be manually disabled in the GitHub Actions UI. It runs three isolated, least-privilege jobs on `pull_request` events targeting `master` (never `pull_request_target`, never checking out PR-contributed code):

| Job | Permissions | Responsibility |
|---|---|---|
| `lint-title` | `contents: read`, `pull-requests: read` | Validates Conventional Commits PR titles via `amannn/action-semantic-pull-request`. Never receives write scopes. |
| `label-and-classify` | `contents: write`, `pull-requests: write` | Checks out the default branch (`github.event.repository.default_branch`), applies path-based `area:*` labels from `.github/labeler.yml`, classifies risk via `.github/scripts/check-sensitive-paths.sh` (`manual-review` vs `auto-merge`), and disarms native auto-merge on sensitive/blocked PRs. |
| `disarm-ineligible-automerge` | `contents: write`, `pull-requests: write` | Fail-closed guard that calls `gh pr merge --disable-auto` on any open PR targeting `master` that has native auto-merge armed while draft, missing `auto-merge`, carrying `manual-review`/`do-not-merge`/`no-automerge`, or touching `.github/sensitive-paths.txt`. |

`pr-guardrails.yml` replaces the retired `pr-title-lint.yml`, `pr-labeler.yml`, and the `pull_request`-triggered `disarm-ineligible-automerge` job formerly coupled inside `auto-rebase-and-merge.yml`.

### Tier 2 — Circuit-Broken Heavy Automation

Heavy background workflows that update PR branches, run 30-minute reconciliation sweeps, or arm native auto-merge are all gated behind a single shared repository variable (`vars.PR_HEAVY_AUTOMATION_PAUSED != 'true'`) and throttled by a shared per-sweep batch cap (`vars.PR_BRANCH_SYNC_MAX_PRS`):

| Workflow | Gated Jobs / Steps | Behavior When `PR_HEAVY_AUTOMATION_PAUSED=true` |
|---|---|---|
| `.github/workflows/auto-rebase-and-merge.yml` | `update-pr-branches` (`push`, `schedule`, `workflow_dispatch`) | Skipped cleanly; no `gh pr update-branch` calls run. When unpaused, paginates all open PRs targeting `master` and caps branch updates per sweep at `PR_BRANCH_SYNC_MAX_PRS` (default `25`). |
| `.github/workflows/jules-pr-reconcile.yml` | `conflict-triage`, `reconcile` | Both jobs skipped cleanly. When unpaused, caps `auto-merge-jules.yml` dispatches per sweep at `PR_BRANCH_SYNC_MAX_PRS` (default `25`). |
| `.github/workflows/auto-merge-jules.yml` | Draft-promotion and native auto-merge enablement steps | Read-only eligibility checks and fail-closed disarming still execute; draft promotion and `gh pr merge --auto --squash` are skipped. |
| `.github/workflows/dependabot-automerge.yml` | `automerge` | Skipped cleanly; no new Dependabot auto-merge requests are armed. |

> **Note:** `ci.yml` (`CI & Security Checks`) and `codeql.yml` are build/security gates and are unaffected by `PR_HEAVY_AUTOMATION_PAUSED`.

## Repository Variables

Configure under **Repository Settings → Secrets and variables → Actions → Variables**:

| Variable | Allowed Values | Default (Unset) | Purpose |
|---|---|---|---|
| `PR_HEAVY_AUTOMATION_PAUSED` | `true` / `false` | `false` (running) | Single kill switch that pauses Tier 2 branch syncing, reconciliation sweeps, and new auto-merge arming while keeping Tier 1 `pr-guardrails.yml` active. |
| `PR_BRANCH_SYNC_MAX_PRS` | Non-negative integer (e.g. `10`, `25`, `50`) | `25` | Maximum number of PR branch updates (`auto-rebase-and-merge.yml`) and `auto-merge-jules.yml` dispatches (`jules-pr-reconcile.yml`) per sweep. |

## Incident Response: Pausing During a CI Queue Storm

Do **not** disable workflows individually in the GitHub Actions UI. Instead:

1. Open **Settings → Secrets and variables → Actions → Variables**.
2. Set `PR_HEAVY_AUTOMATION_PAUSED` to `true` (or via CLI: `gh variable set PR_HEAVY_AUTOMATION_PAUSED --body "true"`).
3. Verify that **PR Guardrails** (`.github/workflows/pr-guardrails.yml`) remains enabled so incoming PRs continue receiving title checks, `area:*` labels, `manual-review`/`auto-merge` classification, and fail-closed auto-merge disarming.

## Staged Recovery Procedure

After a CI queue storm or workflow outage, recover the open PR backlog in controlled waves:

1. **Confirm Tier 1 is enabled:**
   Verify `.github/workflows/pr-guardrails.yml` is active in **Actions → PR Guardrails**.
2. **Run a full governance backfill:**
   Dispatch **PR Guardrails** (`workflow_dispatch`) with `pr_number` left **empty**:
   ```bash
   gh workflow run pr-guardrails.yml
   ```
   - `label-and-classify` paginates **all** open PRs targeting `master` (`gh api --paginate`, no 200-PR cap), applies missing `.github/labeler.yml` `area:*` labels via `.github/scripts/match-area-labels.py`, applies `.github/scripts/check-sensitive-paths.sh` risk labels, and disarms auto-merge on sensitive/blocked PRs.
   - `disarm-ineligible-automerge` paginates all open PRs targeting `master` with native auto-merge armed and disarms any draft, unlabeled, blocked, or sensitive-path PR.
3. **Verify governance invariants:**
   Inspect the `PR Guardrails` step summary and confirm:
   - Unlabeled open PR count is `0`.
   - Zero unlabeled, blocked, or sensitive-path PRs remain armed for native auto-merge.
4. **Verify GitHub App automation secrets:**
   Confirm `AUTOMATION_APP_ID` and `AUTOMATION_APP_PRIVATE_KEY` are configured so branch updates do not strand PRs in `action_required` (see [`docs/operations/github-automation-app.md`](github-automation-app.md)).
5. **Resume Tier 2 with a conservative batch cap:**
   ```bash
   gh variable set PR_BRANCH_SYNC_MAX_PRS --body "10"
   gh variable set PR_HEAVY_AUTOMATION_PAUSED --body "false"
   ```
6. **Ramp throughput gradually:**
   Trigger a manual sweep (`gh workflow run auto-rebase-and-merge.yml`) and monitor the Actions queue depth. Once `CI & Security Checks` latency stabilizes, raise `PR_BRANCH_SYNC_MAX_PRS` back to `25` (or remove the variable to use the default `25`).
