#!/usr/bin/env bash
# ============================================================
# FILE: scripts/automation/setup-automation-auth.sh
# PURPOSE:
#   Guided local setup helper to configure GitHub Actions
#   automation credentials for PR branch syncing and downstream
#   event chaining via `gh secret set`:
#     - Recommended: GitHub App (`AUTOMATION_APP_ID` +
#       `AUTOMATION_APP_PRIVATE_KEY`)
#     - Quick-unblock fallback: repository-scoped fine-grained
#       PAT (`AUTOMATION_PAT`)
#   Followed by optional verification dispatches for
#   `jules-pr-reconcile.yml` and single-PR `auto-rebase-and-merge.yml`.
#
# RESPONSIBILITIES:
#   - Validate `gh` CLI availability and authentication
#   - Document least-privilege permissions (`contents: write`,
#     `pull-requests: write`, `metadata: read-only`)
#   - Set repository secrets via stdin (`gh secret set`) without
#     ever passing secrets as CLI flags or printing secret values
#   - Dispatch verification workflows (`jules-pr-reconcile.yml`
#     and optional single-PR `auto-rebase-and-merge.yml`)
#
# DEPENDENCIES:
#   - bash, gh CLI (authenticated with repository admin rights)
#
# SAFETY:
#   - Never accepts secrets via CLI arguments (prevents shell
#     history and process-list exposure)
#   - Never prints secret values, token prefixes, or private
#     key contents to stdout or stderr
#
# CHANGE NOTES:
#   - 2026-12-27: initial setup script supporting GitHub App
#     secrets, AUTOMATION_PAT fallback, and verification dispatch.
# ============================================================

set -euo pipefail

MODE=""
REPO=""
APP_ID=""
PRIVATE_KEY_FILE=""
PAT_STDIN="false"
VERIFY_PR=""
SKIP_VERIFY="false"
DRY_RUN="false"

usage() {
  cat <<'EOF'
Usage: scripts/automation/setup-automation-auth.sh [OPTIONS]

Configure GitHub Actions automation credentials for PR branch syncing and
downstream workflow event chaining, then trigger verification workflows.

Minimum required permissions (both GitHub App and fine-grained PAT):
  - Repository scope: this repository only
  - Contents: Read and write (`contents: write`)
  - Pull requests: Read and write (`pull-requests: write`)
  - Metadata: Read-only (GitHub default)

Options:
  --mode <app|pat>           Credential mode to configure:
                               app — AUTOMATION_APP_ID + AUTOMATION_APP_PRIVATE_KEY (recommended)
                               pat — AUTOMATION_PAT fine-grained PAT fallback (quick unblock)
  --repo <owner/repo>        Target GitHub repository (default: current gh repo)
  --app-id <client-id>       GitHub App Client ID (used with --mode app)
  --private-key-file <path>  Path to downloaded GitHub App .pem private key (used with --mode app)
  --pat-stdin                Read AUTOMATION_PAT from stdin instead of interactive prompt
                             (used with --mode pat; never pass secrets as CLI arguments)
  --verify-pr <number>       Optional open stale PR number for single-PR verification dispatch
                             of .github/workflows/auto-rebase-and-merge.yml
  --skip-verify              Skip dispatching verification workflows after setting secrets
  --dry-run                  Validate inputs and print planned gh commands without mutating secrets
  -h, --help                 Show this help message and exit

Examples:
  # Quick unblock with a repository-scoped fine-grained PAT and single-PR check:
  scripts/automation/setup-automation-auth.sh --mode pat --verify-pr 123

  # Recommended GitHub App setup with verification:
  scripts/automation/setup-automation-auth.sh \
    --mode app \
    --app-id "Iv23liExampleClientId" \
    --private-key-file "$HOME/Downloads/capewise-pr-branch-sync.private-key.pem" \
    --verify-pr 123

See docs/operations/github-automation-app.md for full provisioning and recovery steps.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "ERROR: --mode requires 'app' or 'pat'." >&2
        exit 2
      fi
      MODE="$2"
      shift 2
      ;;
    --repo)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "ERROR: --repo requires 'owner/repo'." >&2
        exit 2
      fi
      REPO="$2"
      shift 2
      ;;
    --app-id)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "ERROR: --app-id requires a value." >&2
        exit 2
      fi
      APP_ID="$2"
      shift 2
      ;;
    --private-key-file)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "ERROR: --private-key-file requires a file path." >&2
        exit 2
      fi
      PRIVATE_KEY_FILE="$2"
      shift 2
      ;;
    --pat-stdin)
      PAT_STDIN="true"
      shift
      ;;
    --verify-pr)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "ERROR: --verify-pr requires a positive integer PR number." >&2
        exit 2
      fi
      VERIFY_PR="$2"
      shift 2
      ;;
    --skip-verify)
      SKIP_VERIFY="true"
      shift
      ;;
    --dry-run)
      DRY_RUN="true"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown option: $1" >&2
      echo "Run with --help for usage." >&2
      exit 2
      ;;
  esac
done

if [[ -n "$VERIFY_PR" && ! "$VERIFY_PR" =~ ^[1-9][0-9]*$ ]]; then
  echo "ERROR: --verify-pr must be a positive integer." >&2
  exit 2
fi

if [[ -z "$MODE" ]]; then
  if [[ -t 0 ]]; then
    echo "Select automation credential mode:"
    echo "  1) GitHub App (recommended: AUTOMATION_APP_ID + AUTOMATION_APP_PRIVATE_KEY)"
    echo "  2) Fine-grained PAT fallback (quick unblock: AUTOMATION_PAT)"
    read -r -p "Enter choice [1-2]: " choice
    case "$choice" in
      1) MODE="app" ;;
      2) MODE="pat" ;;
      *)
        echo "ERROR: Invalid selection. Pass --mode app or --mode pat." >&2
        exit 2
        ;;
    esac
  else
    echo "ERROR: --mode <app|pat> is required in non-interactive shells." >&2
    exit 2
  fi
fi

if [[ "$MODE" != "app" && "$MODE" != "pat" ]]; then
  echo "ERROR: --mode must be 'app' or 'pat' (got '$MODE')." >&2
  exit 2
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "ERROR: GitHub CLI ('gh') is required. Install from https://cli.github.com/." >&2
  exit 1
fi

if [[ "$DRY_RUN" != "true" ]]; then
  if ! gh auth status >/dev/null 2>&1; then
    echo "ERROR: 'gh' is not authenticated. Run 'gh auth login' first." >&2
    exit 1
  fi
fi

if [[ -z "$REPO" ]]; then
  if [[ "$DRY_RUN" == "true" ]]; then
    REPO=$(gh repo view --json nameWithOwner --jq '.nameWithOwner' 2>/dev/null || echo "220631948/capewise")
  else
    REPO=$(gh repo view --json nameWithOwner --jq '.nameWithOwner')
  fi
fi

if [[ ! "$REPO" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
  echo "ERROR: Invalid repository format '$REPO' (expected owner/repo)." >&2
  exit 2
fi

echo "Target repository: ${REPO}"
echo "Credential mode:   ${MODE}"
echo "Minimum permissions required: contents: write, pull-requests: write, metadata: read-only (this repository only)."
echo ""

if [[ "$MODE" == "app" ]]; then
  if [[ -z "$APP_ID" ]]; then
    if [[ -t 0 ]]; then
      read -r -p "Enter GitHub App Client ID (AUTOMATION_APP_ID): " APP_ID
    else
      echo "ERROR: --app-id is required in non-interactive shells." >&2
      exit 2
    fi
  fi

  APP_ID=$(printf '%s' "$APP_ID" | tr -d '\r\n')
  if [[ -z "$APP_ID" ]]; then
    echo "ERROR: GitHub App Client ID cannot be empty." >&2
    exit 2
  fi

  if [[ -z "$PRIVATE_KEY_FILE" ]]; then
    if [[ -t 0 ]]; then
      read -r -p "Enter path to GitHub App .pem private key file: " PRIVATE_KEY_FILE
    else
      echo "ERROR: --private-key-file is required in non-interactive shells." >&2
      exit 2
    fi
  fi

  if [[ ! -r "$PRIVATE_KEY_FILE" || ! -s "$PRIVATE_KEY_FILE" ]]; then
    echo "ERROR: Private key file is missing, empty, or not readable: ${PRIVATE_KEY_FILE}" >&2
    exit 2
  fi

  if ! grep -q "BEGIN .*PRIVATE KEY" "$PRIVATE_KEY_FILE"; then
    echo "ERROR: Private key file does not appear to contain a PEM private key header." >&2
    exit 2
  fi

  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[dry-run] Would run: gh secret set AUTOMATION_APP_ID --repo \"${REPO}\" < (stdin)"
    echo "[dry-run] Would run: gh secret set AUTOMATION_APP_PRIVATE_KEY --repo \"${REPO}\" < \"${PRIVATE_KEY_FILE}\""
  else
    printf '%s' "$APP_ID" | gh secret set AUTOMATION_APP_ID --repo "$REPO"
    gh secret set AUTOMATION_APP_PRIVATE_KEY --repo "$REPO" < "$PRIVATE_KEY_FILE"
    echo "Configured repository secrets AUTOMATION_APP_ID and AUTOMATION_APP_PRIVATE_KEY on ${REPO}."
  fi
else
  PAT_VALUE=""
  if [[ "$PAT_STDIN" == "true" ]]; then
    IFS= read -r PAT_VALUE || true
  elif [[ -t 0 ]]; then
    read -r -s -p "Enter repository-scoped fine-grained PAT (AUTOMATION_PAT, input hidden): " PAT_VALUE
    echo ""
  else
    echo "ERROR: Pass --pat-stdin when running --mode pat in a non-interactive shell." >&2
    exit 2
  fi

  PAT_VALUE=$(printf '%s' "$PAT_VALUE" | tr -d '\r\n')
  if [[ -z "$PAT_VALUE" ]]; then
    echo "ERROR: AUTOMATION_PAT cannot be empty." >&2
    exit 2
  fi

  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[dry-run] Would run: gh secret set AUTOMATION_PAT --repo \"${REPO}\" < (stdin)"
  else
    printf '%s' "$PAT_VALUE" | gh secret set AUTOMATION_PAT --repo "$REPO"
    echo "Configured repository secret AUTOMATION_PAT on ${REPO}."
    echo "Note: AUTOMATION_PAT unblocks automation immediately; migrate to a GitHub App when ready so jules-pr-reconcile.yml closes the setup-health issue."
  fi
  unset PAT_VALUE
fi

if [[ "$SKIP_VERIFY" == "true" ]]; then
  echo ""
  echo "Skipping verification workflow dispatch (--skip-verify)."
  exit 0
fi

echo ""
echo "Verification steps:"

if [[ "$DRY_RUN" == "true" ]]; then
  echo "[dry-run] Would run: gh workflow run jules-pr-reconcile.yml --repo \"${REPO}\" --ref master"
  if [[ -n "$VERIFY_PR" ]]; then
    echo "[dry-run] Would run: gh workflow run auto-rebase-and-merge.yml --repo \"${REPO}\" --ref master -f pr_number=\"${VERIFY_PR}\""
  else
    echo "[dry-run] Tip: pass --verify-pr <PR_NUMBER> to dispatch a single-PR branch sync check."
  fi
else
  echo "1. Dispatching jules-pr-reconcile.yml to verify credential health check..."
  gh workflow run jules-pr-reconcile.yml --repo "$REPO" --ref master

  if [[ -n "$VERIFY_PR" ]]; then
    echo "2. Dispatching auto-rebase-and-merge.yml for single PR #${VERIFY_PR}..."
    gh workflow run auto-rebase-and-merge.yml --repo "$REPO" --ref master -f pr_number="$VERIFY_PR"
    echo ""
    echo "Follow-up checks:"
    echo "  gh run list --repo \"${REPO}\" --workflow auto-rebase-and-merge.yml --limit 5"
    echo "  gh pr checks \"${VERIFY_PR}\" --repo \"${REPO}\""
    echo "Confirm 'CI & Security Checks' starts normally without 'action_required'."
  else
    echo ""
    echo "Next step: trigger a single-PR branch sync verification on an open stale PR:"
    echo "  gh workflow run auto-rebase-and-merge.yml --repo \"${REPO}\" --ref master -f pr_number=<PR_NUMBER>"
    echo "  gh pr checks <PR_NUMBER> --repo \"${REPO}\""
  fi
fi
