<!--
FILE: docs/operations/github-automation-app.md
PURPOSE: Operations runbook for provisioning the GitHub Automation App used by branch-sync and auto-merge workflows, and recovering pull requests stranded in action_required CI deadlocks.
LAST-VERIFIED: 2026-12-26
CHANGE NOTES:
  - 2026-12-26: initial runbook documenting minimum GitHub App permissions, repository secrets (AUTOMATION_APP_ID, AUTOMATION_APP_PRIVATE_KEY), installation steps, and stranded PR recovery.
-->

# GitHub Automation App Runbook

## Why this App is required

GitHub Actions prevents recursive workflow triggers when mutations are performed with the default `secrets.GITHUB_TOKEN`. When a branch-sync workflow runs `gh pr update-branch` with `GITHUB_TOKEN`, the resulting merge commit is authored by `github-actions[bot]` and downstream `pull_request` workflows complete immediately with `action_required` and zero jobs. Because the default branch ruleset enforces `strict_required_status_checks_policy` requiring `CI & Security Checks`, any PR updated with `GITHUB_TOKEN` becomes permanently `BLOCKED`.

To prevent automated branch updates from poisoning passing PRs:

- `.github/workflows/auto-rebase-and-merge.yml` and `.github/workflows/update-jules-prs.yml` enforce a **fail-closed token guard**: if `AUTOMATION_APP_ID` or `AUTOMATION_APP_PRIVATE_KEY` is unset, or if `actions/create-github-app-token` fails to mint an installation token, both workflows skip `gh pr update-branch` and record `Skipped (missing App token)` in `$GITHUB_STEP_SUMMARY`.
- `.github/workflows/jules-pr-reconcile.yml` reports whether `AUTOMATION_APP_ID` and `AUTOMATION_APP_PRIVATE_KEY` are configured on every 30-minute sweep and flags any open PR targeting `master` with zero `CI & Security Checks` runs and an `action_required` check suite as `CI deadlocked (action_required)`.

## Minimum GitHub App permissions

Create a dedicated, minimal-privilege GitHub App with **only** the following permissions:

| Scope | Permission | Access level | Reason |
|---|---|---|---|
| Repository | `Contents` (`contents`) | **Read and write** (`contents: write`) | Required by `gh pr update-branch` to merge `master` into the PR head branch |
| Repository | `Pull requests` (`pull-requests`) | **Read and write** (`pull-requests: write`) | Required by `gh pr update-branch` and `gh pr merge --auto --squash` |
| Repository | `Metadata` | **Read-only** (mandatory default) | Required by GitHub for all repository-installed Apps |

Do **not** grant `Administration`, `Workflows`, organization permissions, or webhook subscriptions. Disable **Webhook → Active** during App creation.

## Creation and installation steps

1. Open **GitHub Settings → Developer settings → GitHub Apps → New GitHub App** (or the equivalent organization/account settings page).
2. Configure the App:
   - **GitHub App name:** e.g. `capewise-pr-automation` (must be globally unique on GitHub).
   - **Homepage URL:** `https://github.com/220631948/capewise`.
   - **Webhook:** uncheck **Active**.
   - **Repository permissions:** set `Contents` to **Read and write** and `Pull requests` to **Read and write**.
   - **Where can this GitHub App be installed?:** select **Only on this account**.
3. Click **Create GitHub App**.
4. Record the **Client ID** shown on the App's **General** settings page (recommended by `actions/create-github-app-token` v3; the numeric App ID is also accepted under `client-id:`).
5. Under **Private keys**, click **Generate a private key** to download the `.pem` file. Store it securely and delete the local copy after saving it to repository secrets.
6. In the left sidebar, select **Install App**, choose the account owning `220631948/capewise`, select **Only select repositories → `capewise`**, and click **Install**.

## Repository secrets

Navigate to **Repository Settings → Secrets and variables → Actions → Repository secrets** and add:

| Secret name | Value | Notes |
|---|---|---|
| `AUTOMATION_APP_ID` | GitHub App **Client ID** (or numeric App ID) | Passed to `actions/create-github-app-token` via `client-id:` |
| `AUTOMATION_APP_PRIVATE_KEY` | Full contents of the generated `.pem` private key | Include the `-----BEGIN RSA PRIVATE KEY-----` and `-----END RSA PRIVATE KEY-----` lines |

Never commit App IDs, Client IDs, installation tokens, or private keys to the repository or print them in workflow logs.

## Verification

1. Trigger `.github/workflows/jules-pr-reconcile.yml` via **Actions → Jules PR Reconciliation → Run workflow** and confirm the **GitHub settings health check** summary reports:
   - `Automation GitHub App secrets (AUTOMATION_APP_ID, AUTOMATION_APP_PRIVATE_KEY): configured`
2. Trigger `.github/workflows/auto-rebase-and-merge.yml` via **Actions → Auto-Update PR Branches and Auto-Merge → Run workflow** with a single clean, behind PR number (`pr_number`).
3. Confirm the branch updates as the GitHub App and `CI & Security Checks` starts and completes without `action_required`.

## Recovering already-stranded pull requests

Any open PR whose current head commit was pushed by `github-actions[bot]` (and therefore has zero `CI & Security Checks` runs and `action_required` check suites) needs a fresh commit authored/pushed by a non-`GITHUB_TOKEN` actor to re-trigger CI:

1. Ensure `AUTOMATION_APP_ID` and `AUTOMATION_APP_PRIVATE_KEY` are provisioned and verified (above).
2. Either:
   - **Wait for or trigger a branch sync** once `master` advances (or run `auto-rebase-and-merge.yml` via `workflow_dispatch` with `pr_number`), which pushes a fresh merge commit using the GitHub App token; **or**
   - **Push an empty commit** from a maintainer workstation on the stranded PR branch:
     ```bash
     git fetch origin
     git checkout <pr-branch>
     git commit --allow-empty -m "chore(ci): retrigger CI checks after App token setup"
     git push origin <pr-branch>
     ```
3. Confirm `CI & Security Checks` runs and passes on the new head SHA, and verify the PR disappears from the `CI deadlocked (action_required)` list on the next `Jules PR Reconciliation` sweep.

See [docs/OPERATIONS.md](../OPERATIONS.md) for the broader operations and secure configuration index.
