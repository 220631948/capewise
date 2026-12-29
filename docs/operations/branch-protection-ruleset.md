<!--
FILE: docs/operations/branch-protection-ruleset.md
PURPOSE: Operations runbook for enforcing GitHub Ruleset 22940676 approving reviews, CODEOWNERS enforcement, identity separation, and running the one-time paginated auto-merge disarm sweep.
LAST-VERIFIED: 2026-12-29
CHANGE NOTES:
  - 2026-12-29: initial runbook documenting Ruleset 22940676 settings, Jules authorship separation / second code owner prerequisite, and paginated disarm sweep.
-->

# Branch Protection Ruleset & CODEOWNERS Runbook

This runbook covers the repository-admin actions outside git required to complete native GitHub branch protection enforcement alongside `.github/CODEOWNERS` and the hardened auto-merge workflows.

## 1. Prerequisite: Separate PR Authorship or Add a Second Code Owner

GitHub blocks any pull request author from submitting an `APPROVED` review on their own pull request.

- Automated Jules PRs currently open under owner identity `@220631948` (see `.github/workflows/auto-merge-jules.yml`).
- Before enabling `required_approving_review_count: 1` and `require_code_owner_review: true` on Ruleset `22940676`, choose one of:
  1. **Separate automated PR authorship**: configure Jules / automation to open PRs from a dedicated bot account or GitHub App identity so `@220631948` can review and approve them.
  2. **Designate a second human code owner**: add a second human reviewer or team handle to `.github/CODEOWNERS` so PRs opened under `@220631948` can be approved by another authorized code owner.

## 2. Update GitHub Ruleset `22940676` (`Protect Default Branch (master & main)`)

After `.github/CODEOWNERS` is merged into `master` and Step 1 is in place, update Ruleset `22940676` in **Repository Settings → Rules → Rulesets → `Protect Default Branch (master & main)`**:

- **Require a pull request before merging**: enabled
  - **Required approvals**: `1` (`required_approving_review_count: 1`)
  - **Dismiss stale pull request approvals when new commits are pushed**: enabled (`dismiss_stale_reviews_on_push: true`)
  - **Require review from Code Owners**: enabled (`require_code_owner_review: true`)
- **Require status checks to pass**: keep `CI & Security Checks` required with `strict_required_status_checks_policy: true`.

### Trade-off note

Enabling `required_approving_review_count: 1` applies to all PRs targeting `master`, including routine low-risk `auto-merge` PRs. Native GitHub auto-merge will queue those PRs until both `CI & Security Checks` pass and an authorized reviewer (distinct from the PR author) approves the PR.

## 3. Run the One-Time Paginated Auto-Merge Disarm Sweep

Once the updated `.github/workflows/auto-rebase-and-merge.yml` and `.github/workflows/pr-labeler.yml` are on `master`, trigger a full paginated sweep to disarm all open `manual-review` PRs that still carry `autoMergeRequest`:

```bash
gh workflow run auto-rebase-and-merge.yml --repo 220631948/capewise --ref master
```

Verify in the workflow run's step summary that:
- All open PRs targeting `master` were evaluated (no 100-PR or 200-PR truncation).
- Zero open `manual-review` PRs remain armed with `autoMergeRequest`.
