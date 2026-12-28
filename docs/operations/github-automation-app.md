<!--
FILE: docs/operations/github-automation-app.md
PURPOSE: Operations runbook for provisioning GitHub Actions automation credentials (GitHub App primary, repository-scoped AUTOMATION_PAT fallback), monitoring setup-health issues, and recovering PRs stranded in `action_required`.
LAST-VERIFIED: 2026-12-27
CHANGE NOTES:
  - 2026-12-27: documented centralized token resolution via `.github/actions/resolve-automation-token/action.yml`, optional `AUTOMATION_PAT` fallback, guided setup script (`scripts/automation/setup-automation-auth.sh`), and automated setup-health issue tracking in `jules-pr-reconcile.yml`.
  - 2026-12-26: initial runbook documenting minimum GitHub App permissions, repository secrets, installation steps, and stranded PR recovery.
-->

# GitHub Automation App & Token Runbook

All mutating PR automation workflows resolve credentials through one shared composite action: `.github/actions/resolve-automation-token/action.yml`.

Calling workflows:

- `.github/workflows/auto-rebase-and-merge.yml` (branch updates via `gh pr update-branch`)
- `.github/workflows/auto-merge-jules.yml` (draft promotion and squash auto-merge enablement)
- `.github/workflows/pr-labeler.yml` (risk labeling so applying `auto-merge` fires `pull_request: labeled`)
- `.github/workflows/dependabot-automerge.yml` (Dependabot patch/minor squash auto-merge enablement)
- `.github/workflows/jules-pr-reconcile.yml` (credential health verification and setup-health issue tracking)

## Why dedicated automation credentials are required

GitHub intentionally prevents commits and events authored by `GITHUB_TOKEN` (`github-actions[bot]`) from triggering downstream `push` and `pull_request` workflows (or completes them immediately with `conclusion: action_required` and 0 jobs). Because the repository ruleset (`Protect Default Branch (master & main)`) enforces `strict_required_status_checks_policy: true` requiring `CI & Security Checks`, any branch update pushed with `GITHUB_TOKEN` leaves the pull request permanently `BLOCKED`.

To prevent poisoning passing pull requests, `.github/actions/resolve-automation-token/action.yml` resolves credentials in strict priority order:

1. **GitHub App installation token (`source=app`, recommended):** Minted on demand via SHA-pinned `actions/create-github-app-token` when `AUTOMATION_APP_ID` and `AUTOMATION_APP_PRIVATE_KEY` are configured.
2. **Repository-scoped fine-grained PAT (`source=pat`, quick-unblock fallback):** Used automatically when GitHub App secrets are unset or minting fails, and `AUTOMATION_PAT` is configured.
3. **No automation token (`source=none`, `has_automation_token=false`):** `.github/workflows/auto-rebase-and-merge.yml` **fails closed** and skips `gh pr update-branch` (recorded as `Skipped (missing automation token)` in the step summary) while keeping read-only inspection and ineligible auto-merge disarming active.

## Minimum required permissions

Configure both the GitHub App and any temporary `AUTOMATION_PAT` with least-privilege permissions only:

- **Repository scope:** `Only select repositories` → select only this repository (`220631948/capewise`).
- **Repository permissions:**
  - `Contents`: **Read and write** (`contents: write`) — required to push merge-update commits via GitHub's update-branch API and trigger downstream `push` workflows.
  - `Pull requests`: **Read and write** (`pull-requests: write`) — required to update PR branches, apply labels, promote drafts, and enable native squash auto-merge.
  - `Metadata`: **Read-only** (mandatory GitHub default).
- **Account permissions:** None.
- **Webhooks (GitHub App):** Disabled (`Active` unchecked; tokens are minted on demand via `actions/create-github-app-token`).

## Option A: Quick unblock with `AUTOMATION_PAT` (fine-grained PAT fallback)

If the PR queue is stalled and you want to restore branch syncing immediately while provisioning a GitHub App:

1. Open GitHub **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Set **Repository access** to **Only select repositories** and choose this repository only.
3. Under **Repository permissions**, grant only `Contents: Read and write` (`contents: write`) and `Pull requests: Read and write` (`pull-requests: write`) (`Metadata: Read-only` is included automatically).
4. Set a short expiration (for example, 30 days) and generate the token.
5. Run the guided setup script (prompts silently for the token and dispatches verification):

```bash
scripts/automation/setup-automation-auth.sh --mode pat --verify-pr <STALE_PR_NUMBER>
```

While running on `AUTOMATION_PAT` (`source=pat`), branch updates and downstream workflow triggers work normally, and `.github/workflows/jules-pr-reconcile.yml` keeps the setup-health issue open as a reminder to migrate to the GitHub App.

## Option B: Recommended permanent setup (GitHub App)

1. Open GitHub **Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Enter a descriptive name (for example, `capewise-pr-branch-sync`) and set Homepage URL to the repository URL.
3. Uncheck **Webhook → Active**.
4. Under **Repository permissions**, grant only `Contents: Read and write` (`contents: write`) and `Pull requests: Read and write` (`pull-requests: write`) (`Metadata: Read-only` is selected automatically).
5. Under **Where can this GitHub App be installed?**, select **Only on this account**, then click **Create GitHub App**.
6. On the App's **General** page:
   - Copy the **Client ID** (passed to `actions/create-github-app-token` v3 via `client-id`).
   - Scroll to **Private keys** and click **Generate a private key** to download the `.pem` file.
7. Open **Install App** in the left sidebar, install it on the repository owner account, choose **Only select repositories**, and select this repository.
8. Configure both secrets and trigger verification using the setup script:

```bash
scripts/automation/setup-automation-auth.sh \
  --mode app \
  --app-id "<CLIENT_ID>" \
  --private-key-file "$HOME/Downloads/capewise-pr-branch-sync.private-key.pem" \
  --verify-pr <STALE_PR_NUMBER>
```

When both GitHub App secrets and `AUTOMATION_PAT` are present, `.github/actions/resolve-automation-token/action.yml` automatically prefers the GitHub App (`source=app`). Once verified, you can remove `AUTOMATION_PAT` from repository secrets.

## Repository secrets

Secrets live under **Repository Settings → Secrets and variables → Actions → Repository secrets** (never commit secret values, App IDs, token prefixes, or private keys to the repository):

| Secret name | Priority | Value |
|---|---|---|
| `AUTOMATION_APP_ID` | Primary (`source=app`) | GitHub App **Client ID** from the App's General settings page |
| `AUTOMATION_APP_PRIVATE_KEY` | Primary (`source=app`) | Full contents of the downloaded `.pem` private key file |
| `AUTOMATION_PAT` | Fallback (`source=pat`) | Repository-scoped fine-grained PAT (`contents: write`, `pull-requests: write`) |

## Automated setup-health issue monitoring

`.github/workflows/jules-pr-reconcile.yml` runs every 30 minutes (and on `workflow_dispatch`) and validates automation credentials via `.github/actions/resolve-automation-token/action.yml` (skipped on cross-repository fork `pull_request` events):

- **Missing or invalid credentials (`source=none`) or PAT fallback (`source=pat`):** Opens or updates one pinned setup-health GitHub issue (`<!-- automation-auth-setup-health -->`) with the exact failure reason and stalled PR counts, without creating duplicates on repeat runs.
- **Recovery (`source=app`):** Once GitHub App token minting succeeds, the next run posts a recovery note and closes the setup-health issue automatically.

### Verify configuration

1. Manually run **Jules PR Reconciliation** (`.github/workflows/jules-pr-reconcile.yml`) via `workflow_dispatch`:
   ```bash
   gh workflow run jules-pr-reconcile.yml --ref master
   ```
2. In the run's step summary under **GitHub settings health check**, confirm:
   - `Automation credentials: GitHub App token minted successfully (source=app)` (or `source=pat` if temporarily using the fallback), and that any open setup-health issue is closed after `source=app` succeeds.
3. Trigger **Auto-Update PR Branches and Auto-Merge** (`.github/workflows/auto-rebase-and-merge.yml`) via `workflow_dispatch` on a single stale PR (`pr_number`) and confirm `CI & Security Checks` starts normally without `action_required`:
   ```bash
   gh workflow run auto-rebase-and-merge.yml --ref master -f pr_number=<STALE_PR_NUMBER>
   gh pr checks <STALE_PR_NUMBER>
   ```

## Recovering already-stranded (`action_required`) pull requests

`.github/workflows/jules-pr-reconcile.yml` flags any open pull request targeting `master` with zero `CI & Security Checks` runs and an `action_required` check suite as `CI deadlocked (action_required)` in its step summary.

Because `action_required` check suites with 0 jobs cannot be cleared by re-running the deadlocked suite alone, each stranded PR branch needs a fresh non-`github-actions[bot]` commit:

1. Ensure GitHub App secrets (`AUTOMATION_APP_ID`, `AUTOMATION_APP_PRIVATE_KEY`) or `AUTOMATION_PAT` are configured (above) so future sweeps do not re-strand the branch.
2. Push a fresh commit to the PR branch (without force-pushing or using `--admin`):

```bash
# Check out the stranded PR branch locally
gh pr checkout <PR_NUMBER>

# Create a fresh non-bot commit to trigger pull_request: synchronize
git commit --allow-empty -m "chore(ci): retrigger CI checks after automation auth setup"
git push
```

Alternatively, if `master` has advanced since the stranded commit and automation credentials are configured, running **Auto-Update PR Branches and Auto-Merge** (`workflow_dispatch` with `pr_number: <PR_NUMBER>`) will push a fresh merge-update commit with the automation token and trigger `CI & Security Checks`.
