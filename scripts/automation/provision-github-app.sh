#!/usr/bin/env bash
# ============================================================
# FILE: scripts/automation/provision-github-app.sh
# PURPOSE:
#   Guided CLI helper to provision the least-privilege GitHub
#   Automation App used by PR branch-sync workflows, upload
#   `AUTOMATION_APP_ID` and `AUTOMATION_APP_PRIVATE_KEY` via
#   `gh secret set` without echoing secret values, and verify
#   live token minting and single-PR branch-update recovery.
#
# RESPONSIBILITIES:
#   - Validate `gh` CLI authentication, `jq`, and repo access
#   - Walk the maintainer through creating and installing the
#     least-privilege GitHub App (no PATs)
#   - Validate Client ID and `.pem` private key file locally
#     without printing secret values
#   - Upload both repository secrets via `gh secret set` stdin
#   - Dispatch and verify `.github/workflows/jules-pr-reconcile.yml`
#     and `.github/workflows/auto-rebase-and-merge.yml` (single PR)
#
# ARCHITECTURE ROLE:
#   Operator CLI runbook helper referenced by
#   `docs/operations/github-automation-app.md` and the automated
#   setup-health issue managed by `jules-pr-reconcile.yml`.
#
# KEY ELEMENTS:
#   - parse_args, check_prerequisites, print_app_creation_guide,
#     collect_credentials, upload_secrets, dispatch_and_watch,
#     verify_reconcile, verify_single_pr_update, main
#
# DEPENDENCIES:
#   - bash, gh (authenticated via `gh auth login`), jq
#
# DATA FLOW:
#   Input:
#     CLI flags or interactive prompts for Client ID, `.pem` path,
#     and optional smoke-test PR number
#   Output:
#     Repository secrets `AUTOMATION_APP_ID` and
#     `AUTOMATION_APP_PRIVATE_KEY` set in GitHub Actions; live
#     workflow verification runs dispatched and watched
#
# CHANGE NOTES:
#   - 2026-12-27: initial guided App-only provisioning and
#     verification CLI script.
#
# AI AGENT NOTES:
#   - Never echo, log, or pass secret values as CLI arguments
#   - Reject personal access token prefixes (`ghp_`, `github_pat_`)
#   - Must pass `bash -n` and `shellcheck`
# ============================================================
set -euo pipefail

REPO=""
APP_ID=""
KEY_FILE=""
TEST_PR=""
SKIP_VERIFY=0
DRY_RUN=0

usage() {
  cat <<'EOF'
Usage: scripts/automation/provision-github-app.sh [OPTIONS]

Guided provisioning and verification for the GitHub Automation App used by
.github/workflows/auto-rebase-and-merge.yml and .github/workflows/jules-pr-reconcile.yml.

Options:
  --repo <owner/repo>   Target GitHub repository (auto-detected if omitted)
  --app-id <client-id>  GitHub App Client ID (prompted if omitted)
  --key-file <path>     Path to downloaded GitHub App .pem private key (prompted if omitted)
  --pr <number>         Open PR number for single-PR branch-update smoke test (prompted if omitted)
  --skip-verify         Upload secrets only; skip workflow verification dispatches
  --dry-run             Validate prerequisites and inputs without modifying secrets or dispatching workflows
  -h, --help            Show this help message

Examples:
  ./scripts/automation/provision-github-app.sh
  ./scripts/automation/provision-github-app.sh --repo 220631948/capewise
  ./scripts/automation/provision-github-app.sh --repo 220631948/capewise --app-id Iv23liXXXX --key-file ~/Downloads/app.pem --pr 123
EOF
}

log_info() {
  printf '[INFO] %s\n' "$*"
}

log_warn() {
  printf '[WARN] %s\n' "$*" >&2
}

log_err() {
  printf '[ERROR] %s\n' "$*" >&2
}

die() {
  log_err "$*"
  exit 1
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --repo)
        [[ $# -ge 2 ]] || die "--repo requires a value (owner/repo)."
        REPO="$2"
        shift 2
        ;;
      --app-id)
        [[ $# -ge 2 ]] || die "--app-id requires a value."
        APP_ID="$2"
        shift 2
        ;;
      --key-file)
        [[ $# -ge 2 ]] || die "--key-file requires a file path."
        KEY_FILE="$2"
        shift 2
        ;;
      --pr)
        [[ $# -ge 2 ]] || die "--pr requires a positive integer PR number."
        TEST_PR="$2"
        shift 2
        ;;
      --skip-verify)
        SKIP_VERIFY=1
        shift
        ;;
      --dry-run)
        DRY_RUN=1
        shift
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        die "Unknown argument: $1 (use --help for usage)."
        ;;
    esac
  done
}

expand_path() {
  local raw="$1"
  if [[ "$raw" == \~/* ]]; then
    printf '%s/%s' "$HOME" "${raw#\~/}"
  else
    printf '%s' "$raw"
  fi
}

check_prerequisites() {
  command -v gh >/dev/null 2>&1 || die "'gh' CLI is required. Install from https://cli.github.com/ and run 'gh auth login'."
  command -v jq >/dev/null 2>&1 || die "'jq' is required. Please install jq and re-run."

  log_info "Checking GitHub CLI authentication..."
  if ! gh auth status >/dev/null 2>&1; then
    die "GitHub CLI is not authenticated. Run 'gh auth login' first."
  fi

  if [[ -z "$REPO" ]]; then
    REPO=$(gh repo view --json nameWithOwner --jq '.nameWithOwner' 2>/dev/null || true)
    [[ -n "$REPO" ]] || die "Unable to auto-detect repository. Pass --repo <owner/repo>."
  fi

  if [[ ! "$REPO" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
    die "Invalid --repo format: '$REPO'. Expected 'owner/repo'."
  fi

  DEFAULT_BRANCH=$(gh repo view "$REPO" --json defaultBranchRef --jq '.defaultBranchRef.name' 2>/dev/null || true)
  [[ -n "$DEFAULT_BRANCH" ]] || die "Unable to access repository '$REPO'. Verify permissions with 'gh auth status'."

  log_info "Target repository: ${REPO} (default branch: ${DEFAULT_BRANCH})"
}

print_app_creation_guide() {
  cat <<EOF

========================================================================
Step 1: Create & install the least-privilege GitHub App (no PATs)
========================================================================
1. Open: https://github.com/settings/apps/new
2. Suggested App name: ${REPO##*/}-pr-branch-sync
   Homepage URL:       https://github.com/${REPO}
3. Uncheck: Webhook -> Active
4. Repository permissions (least privilege only):
   - Contents:       Read and write
   - Pull requests:  Read and write
   - Metadata:       Read-only (selected automatically)
5. Account permissions: None
6. Where can this GitHub App be installed?: Only on this account
7. Click "Create GitHub App".
8. On the App's General page:
   - Copy the **Client ID** (used for AUTOMATION_APP_ID).
   - Under "Private keys", click "Generate a private key" to download the .pem file.
9. Open "Install App" in the left sidebar:
   - Install on the repository owner account
   - Choose "Only select repositories" -> select ${REPO}
========================================================================

EOF
}

validate_app_id() {
  local id="$1"
  [[ -n "$id" ]] || die "GitHub App Client ID cannot be empty."
  if [[ "$id" =~ [[:space:]] ]]; then
    die "GitHub App Client ID must not contain whitespace."
  fi
  if [[ "$id" == ghp_* || "$id" == github_pat_* || "$id" == gho_* || "$id" == ghs_* ]]; then
    die "Personal access tokens or OAuth tokens are not allowed. Provide the GitHub App Client ID instead."
  fi
}

validate_key_file() {
  local path="$1"
  [[ -n "$path" ]] || die "Private key file path cannot be empty."
  [[ -f "$path" ]] || die "Private key file not found: $path"
  [[ -r "$path" ]] || die "Private key file is not readable: $path"
  [[ -s "$path" ]] || die "Private key file is empty: $path"

  if ! grep -qE '^-----BEGIN (RSA )?PRIVATE KEY-----$' "$path"; then
    die "File '$path' does not look like a PEM private key (missing BEGIN PRIVATE KEY header)."
  fi
  if ! grep -qE '^-----END (RSA )?PRIVATE KEY-----$' "$path"; then
    die "File '$path' appears truncated (missing END PRIVATE KEY footer)."
  fi
}

collect_credentials() {
  if [[ -z "$APP_ID" || -z "$KEY_FILE" ]]; then
    print_app_creation_guide
  fi

  if [[ -z "$APP_ID" ]]; then
    printf 'Enter GitHub App Client ID (for AUTOMATION_APP_ID): '
    IFS= read -r -s APP_ID
    printf '\n'
  fi
  validate_app_id "$APP_ID"
  log_info "Validated AUTOMATION_APP_ID input (length: ${#APP_ID} characters; value not echoed)."

  if [[ -z "$KEY_FILE" ]]; then
    printf 'Enter path to downloaded .pem private key file: '
    IFS= read -r KEY_FILE
  fi
  KEY_FILE=$(expand_path "$KEY_FILE")
  validate_key_file "$KEY_FILE"
  log_info "Validated PEM private key file at: ${KEY_FILE} (contents not echoed)."
}

upload_secrets() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    log_info "[DRY-RUN] Would upload AUTOMATION_APP_ID to ${REPO} via stdin (gh secret set AUTOMATION_APP_ID --repo ${REPO})."
    log_info "[DRY-RUN] Would upload AUTOMATION_APP_PRIVATE_KEY to ${REPO} via file redirection (gh secret set AUTOMATION_APP_PRIVATE_KEY --repo ${REPO} < ${KEY_FILE})."
    return 0
  fi

  log_info "Uploading AUTOMATION_APP_ID to ${REPO}..."
  printf '%s' "$APP_ID" | gh secret set AUTOMATION_APP_ID --repo "$REPO"

  log_info "Uploading AUTOMATION_APP_PRIVATE_KEY to ${REPO}..."
  gh secret set AUTOMATION_APP_PRIVATE_KEY --repo "$REPO" < "$KEY_FILE"

  log_info "Confirming secret names exist on ${REPO}..."
  local secret_names
  secret_names=$(gh secret list --repo "$REPO" --json name --jq '.[].name' 2>/dev/null || true)
  if ! grep -Fxq "AUTOMATION_APP_ID" <<< "$secret_names"; then
    die "AUTOMATION_APP_ID was not found in 'gh secret list' after upload."
  fi
  if ! grep -Fxq "AUTOMATION_APP_PRIVATE_KEY" <<< "$secret_names"; then
    die "AUTOMATION_APP_PRIVATE_KEY was not found in 'gh secret list' after upload."
  fi
  log_info "Both AUTOMATION_APP_ID and AUTOMATION_APP_PRIVATE_KEY are registered on ${REPO}."
}

find_latest_dispatch_run_id() {
  local workflow_file="$1"
  local run_id=""

  for _ in 1 2 3 4 5; do
    run_id=$(gh run list \
      --repo "$REPO" \
      --workflow "$workflow_file" \
      --event workflow_dispatch \
      --limit 1 \
      --json databaseId \
      --jq '.[0].databaseId // empty' 2>/dev/null || true)
    if [[ -n "$run_id" ]]; then
      printf '%s' "$run_id"
      return 0
    fi
    sleep 2
  done

  return 1
}

verify_reconcile() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    log_info "[DRY-RUN] Would dispatch .github/workflows/jules-pr-reconcile.yml on ${REPO} (ref: ${DEFAULT_BRANCH}) and watch completion."
    return 0
  fi

  log_info "Dispatching jules-pr-reconcile.yml to verify live dry-run token minting and setup-health issue closure..."
  gh workflow run jules-pr-reconcile.yml --repo "$REPO" --ref "$DEFAULT_BRANCH"

  local run_id=""
  if run_id=$(find_latest_dispatch_run_id "jules-pr-reconcile.yml"); then
    log_info "Watching jules-pr-reconcile.yml run ${run_id}..."
    gh run watch "$run_id" --repo "$REPO" --exit-status
    log_info "jules-pr-reconcile.yml run ${run_id} succeeded."
  else
    log_warn "Dispatched jules-pr-reconcile.yml, but could not resolve run ID yet. Check https://github.com/${REPO}/actions/workflows/jules-pr-reconcile.yml"
  fi
}

select_smoke_test_pr() {
  if [[ -n "$TEST_PR" ]]; then
    if [[ ! "$TEST_PR" =~ ^[1-9][0-9]*$ ]]; then
      die "Invalid --pr value '$TEST_PR': must be a positive integer."
    fi
    return 0
  fi

  local behind_prs
  behind_prs=$(gh pr list \
    --repo "$REPO" \
    --state open \
    --base "$DEFAULT_BRANCH" \
    --limit 50 \
    --json number,title,isDraft,mergeable,mergeStateStatus \
    --jq '[.[] | select(.isDraft == false and .mergeable != "CONFLICTING" and .mergeStateStatus == "BEHIND")] | .[:5]' \
    2>/dev/null || echo '[]')

  local count
  count=$(printf '%s\n' "$behind_prs" | jq 'length' 2>/dev/null || echo '0')

  if [[ "$count" -gt 0 ]]; then
    log_info "Candidate open BEHIND PRs targeting ${DEFAULT_BRANCH} for single-PR smoke test:"
    printf '%s\n' "$behind_prs" | jq -r '.[] | "  #\(.number)  \(.title | .[0:70])"'
  else
    log_info "No clean BEHIND open PRs targeting ${DEFAULT_BRANCH} were found automatically."
  fi

  if [[ "$DRY_RUN" -eq 1 ]]; then
    if [[ "$count" -gt 0 ]]; then
      TEST_PR=$(printf '%s\n' "$behind_prs" | jq -r '.[0].number')
      log_info "[DRY-RUN] Selected PR #${TEST_PR} as smoke-test candidate."
    fi
    return 0
  fi

  printf 'Enter a PR number for the single-PR branch-update smoke test (or press Enter to skip): '
  IFS= read -r TEST_PR
  if [[ -n "$TEST_PR" && ! "$TEST_PR" =~ ^[1-9][0-9]*$ ]]; then
    die "Invalid PR number '$TEST_PR': must be a positive integer."
  fi
}

verify_single_pr_update() {
  select_smoke_test_pr

  if [[ -z "$TEST_PR" ]]; then
    log_info "Skipping single-PR branch-update smoke test (no PR selected)."
    return 0
  fi

  if [[ "$DRY_RUN" -eq 1 ]]; then
    log_info "[DRY-RUN] Would dispatch .github/workflows/auto-rebase-and-merge.yml on ${REPO} (ref: ${DEFAULT_BRANCH}, pr_number=${TEST_PR}) and watch completion."
    return 0
  fi

  log_info "Dispatching auto-rebase-and-merge.yml smoke test for PR #${TEST_PR}..."
  gh workflow run auto-rebase-and-merge.yml \
    --repo "$REPO" \
    --ref "$DEFAULT_BRANCH" \
    -f pr_number="$TEST_PR"

  local run_id=""
  if run_id=$(find_latest_dispatch_run_id "auto-rebase-and-merge.yml"); then
    log_info "Watching auto-rebase-and-merge.yml run ${run_id} for PR #${TEST_PR}..."
    gh run watch "$run_id" --repo "$REPO" --exit-status
    log_info "Single-PR branch-update smoke test for PR #${TEST_PR} succeeded."
  else
    log_warn "Dispatched auto-rebase-and-merge.yml for PR #${TEST_PR}, but could not resolve run ID yet. Check https://github.com/${REPO}/actions/workflows/auto-rebase-and-merge.yml"
  fi
}

main() {
  parse_args "$@"
  check_prerequisites
  collect_credentials
  upload_secrets

  if [[ "$SKIP_VERIFY" -eq 1 ]]; then
    log_info "Verification dispatches skipped (--skip-verify)."
  else
    verify_reconcile
    verify_single_pr_update
  fi

  printf '\n'
  log_info "Done. Remember to securely store or delete your local .pem file (${KEY_FILE})."
}

main "$@"
