<!--
FILE: docs/operations/github-automation-app.md
PURPOSE: Operations runbook for provisioning the GitHub Automation App used by PR branch-sync workflows and recovering PRs stranded in `action_required`.
LAST-VERIFIED: 2026-12-27
CHANGE NOTES:
  - 2026-12-27: added guided provisioning script (`scripts/automation/provision-github-app.sh`), automated setup-health issue lifecycle, fail-closed `workflow_dispatch` preflight behavior, and dry-run token mint verification flow.
  - 2026-12-26: initial runbook documenting minimum GitHub App permissions, repository secrets, installation steps, and stranded PR recovery.
-->

# GitHub Automation App Runbook

The automated PR branch-sync workflow (`.github/workflows/auto-rebase-and-merge.yml`) requires a dedicated GitHub App installation token to run `gh pr update-branch`.

## Why this App is required

GitHub intentionally prevents commits pushed with `GITHUB_TOKEN` (`github-actions[bot]`) from triggering downstream `pull_request` workflows (or completes them immediately with `conclusion: action_required` and 0 jobs). Because the repository ruleset (`Protect Default Branch (master & main)`) enforces `strict_required_status_checks_policy: true` requiring `CI & Security Checks`, any branch update pushed with `GITHUB_TOKEN` leaves the pull request permanently `BLOCKED`.

To prevent poisoning passing pull requests, the branch-sync workflow **fails closed**: when `AUTOMATION_APP_ID` or `AUTOMATION_APP_PRIVATE_KEY` is unset, or when `actions/create-github-app-token` fails to mint a token, `gh pr update-branch` is skipped and recorded as `Skipped (missing App token)` in the workflow step summary.

## Minimum GitHub App permissions

Configure the GitHub App with least-privilege permissions only:

- **Repository permissions:**
  - `Contents`: **Read and write** (`contents: write`) — required to push merge-update commits via GitHub's update-branch API.
  - `Pull requests`: **Read and write** (`pull-requests: write`) — required to update PR branches and enable native squash auto-merge.
  - `Metadata`: **Read-only** (mandatory GitHub default).
- **Account permissions:** None.
- **Webhooks:** Disabled (`Active` unchecked; tokens are minted on demand via `actions/create-github-app-token`).
- **Installation scope:** `Only select repositories` → select only this repository.

## Automated setup-health monitoring

`.github/workflows/jules-pr-reconcile.yml` runs every 30 minutes (and on manual `workflow_dispatch`) to verify GitHub App credential health on non-fork events:

1. Checks whether `AUTOMATION_APP_ID` and `AUTOMATION_APP_PRIVATE_KEY` are set (never logging secret values).
2. Performs a live dry-run token mint with SHA-pinned `actions/create-github-app-token` requesting `contents: write` and `pull-requests: write`, catching revoked private keys, removed installations, or insufficient permissions.
3. **Opens or updates one idempotent setup-health GitHub issue** (tagged with `<!-- github-automation-app-setup-health -->`) whenever secrets are unset or live minting fails, showing the missing secret names or mint failure, the current count of stalled `BEHIND` PRs targeting `master`, and the exact provisioning command.
4. **Closes the setup-health issue automatically** once a live dry-run token mint succeeds.
5. Skips secret checks and issue mutations on cross-repository fork `pull_request` events.

In `.github/workflows/auto-rebase-and-merge.yml`, manual `workflow_dispatch` runs execute a fail-closed preflight check and exit with an explicit error annotation when App secrets are missing or fail to mint. Automated `push` and `schedule` sweeps continue to disarm ineligible auto-merge requests while skipping `gh pr update-branch` fail-closed.

## Creation and installation steps

### Guided provisioning (recommended)

Use the guided CLI script from a local checkout with an authenticated `gh` CLI session:

```bash
./scripts/automation/provision-github-app.sh --repo 220631948/capewise
```

The script validates `gh auth status`, walks through least-privilege GitHub App creation, rejects PAT prefixes, uploads `AUTOMATION_APP_ID` and `AUTOMATION_APP_PRIVATE_KEY` via `gh secret set` without echoing secret contents, dispatches `.github/workflows/jules-pr-reconcile.yml` to verify live dry-run token minting, and runs a single-PR branch-update smoke test via `.github/workflows/auto-rebase-and-merge.yml`. Pass `--dry-run` to preview validation and planned commands without modifying secrets or dispatching workflows.

### Manual creation steps

1. Open GitHub **Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Enter a descriptive name (for example, `capewise-pr-branch-sync`) and set Homepage URL to the repository URL.
3. Uncheck **Webhook → Active**.
4. Under **Repository permissions**, grant only `Contents: Read and write` and `Pull requests: Read and write` (`Metadata: Read-only` is selected automatically).
5. Under **Where can this GitHub App be installed?**, select **Only on this account**, then click **Create GitHub App**.
6. On the App's **General** page:
   - Copy the **Client ID** (passed to `actions/create-github-app-token` v3 via `client-id`).
   - Scroll to **Private keys** and click **Generate a private key** to download the `.pem` file.
7. Open **Install App** in the left sidebar, install it on the repository owner account, choose **Only select repositories**, and select this repository.

## Repository secrets

Add the following repository secrets via `scripts/automation/provision-github-app.sh` or under **Repository Settings → Secrets and variables → Actions → Repository secrets** (never commit values, App IDs, or private keys to the repository, and never substitute personal access tokens):

| Secret name | Value |
|---|---|
| `AUTOMATION_APP_ID` | GitHub App **Client ID** from the App's General settings page |
| `AUTOMATION_APP_PRIVATE_KEY` | Full contents of the downloaded `.pem` private key file |

### Verify configuration (dry-run mint + single-PR smoke test)

1. Manually run **Jules PR Reconciliation** (`.github/workflows/jules-pr-reconcile.yml`) via `workflow_dispatch` (done automatically by `scripts/automation/provision-github-app.sh`).
2. In the run's step summary under **GitHub settings health check**, confirm:
   - `GitHub App automation secrets: AUTOMATION_APP_ID and AUTOMATION_APP_PRIVATE_KEY configured and live dry-run token mint succeeded`
   - Any previously open setup-health issue (`[Automation Setup] GitHub App secrets required for automated PR branch syncing`) is closed automatically.
3. Trigger **Auto-Update PR Branches and Auto-Merge** (`.github/workflows/auto-rebase-and-merge.yml`) via `workflow_dispatch` on a single stale PR (`pr_number`) and confirm:
   - The **Preflight check GitHub App installation token** step passes.
   - `gh pr update-branch` updates the PR branch and `CI & Security Checks` starts normally without `action_required`.

## Recovering already-stranded (`action_required`) pull requests

`.github/workflows/jules-pr-reconcile.yml` flags any open pull request targeting `master` with zero `CI & Security Checks` runs and an `action_required` check suite as `CI deadlocked (action_required)` in its step summary.

Because `action_required` check suites with 0 jobs cannot be cleared by re-running the deadlocked suite alone, each stranded PR branch needs a fresh non-`github-actions[bot]` commit:

1. Ensure `AUTOMATION_APP_ID` and `AUTOMATION_APP_PRIVATE_KEY` are configured (above) so future sweeps do not re-strand the branch.
2. Push a fresh commit to the PR branch (without force-pushing or using `--admin`):

```bash
# Check out the stranded PR branch locally
gh pr checkout <PR_NUMBER>

# Create a fresh non-bot commit to trigger pull_request: synchronize
git commit --allow-empty -m "chore(ci): retrigger CI checks after automation app setup"
git push
```

Alternatively, if `master` has advanced since the stranded commit and the GitHub App secrets are already configured, running **Auto-Update PR Branches and Auto-Merge** (`workflow_dispatch` with `pr_number: <PR_NUMBER>`) will push a fresh merge-update commit as the GitHub App and trigger `CI & Security Checks`.
