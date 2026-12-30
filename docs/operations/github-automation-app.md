<!--
FILE: docs/operations/github-automation-app.md
PURPOSE: Operations runbook for provisioning the GitHub Automation App used by PR branch-sync workflows and recovering PRs stranded in `action_required`.
LAST-VERIFIED: 2026-12-29
CHANGE NOTES:
  - 2026-12-29: cross-linked two-tier PR automation and circuit-breaker runbook (`docs/operations/pr-automation-guardrails.md`).
  - 2026-12-26: initial runbook documenting minimum GitHub App permissions, repository secrets, installation steps, and stranded PR recovery.
-->

# GitHub Automation App Runbook

The automated PR branch-sync workflow (`.github/workflows/auto-rebase-and-merge.yml`) requires a dedicated GitHub App installation token to run `gh pr update-branch`. For the two-tier PR automation model (always-on guardrails vs. circuit-broken heavy sync), see [`docs/operations/pr-automation-guardrails.md`](pr-automation-guardrails.md).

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

## Creation and installation steps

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

Add the following repository secrets under **Repository Settings → Secrets and variables → Actions → Repository secrets** (never commit values, App IDs, or private keys to the repository):

| Secret name | Value |
|---|---|
| `AUTOMATION_APP_ID` | GitHub App **Client ID** from the App's General settings page |
| `AUTOMATION_APP_PRIVATE_KEY` | Full contents of the downloaded `.pem` private key file |

### Verify configuration

1. Manually run **Jules PR Reconciliation** (`.github/workflows/jules-pr-reconcile.yml`) via `workflow_dispatch`.
2. In the run's step summary under **GitHub settings health check**, confirm:
   - `GitHub App automation secrets: AUTOMATION_APP_ID and AUTOMATION_APP_PRIVATE_KEY configured`
3. Trigger **Auto-Update PR Branches and Auto-Merge** (`.github/workflows/auto-rebase-and-merge.yml`) via `workflow_dispatch` on a single stale PR (`pr_number`) and confirm `CI & Security Checks` starts normally without `action_required`.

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
