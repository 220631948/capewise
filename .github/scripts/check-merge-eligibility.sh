#!/usr/bin/env bash
# ============================================================
# FILE: .github/scripts/check-merge-eligibility.sh
# PURPOSE:
#   Fail-closed merge eligibility evaluator for the required
#   `Merge Eligibility Gate` status check on pull requests
#   targeting `master`.
#
# RESPONSIBILITIES:
#   - Block PRs carrying `do-not-merge` unconditionally
#   - Block PRs carrying `no-automerge` whenever native
#     `autoMergeRequest` is armed
#   - Remove stale `manual-review-approved` label on
#     `pull_request: synchronize` when new commits arrive
#   - Require valid human approval for the current head SHA
#     whenever a PR carries `manual-review` or modifies paths
#     matching `.github/scripts/check-sensitive-paths.sh`
#   - Accept either:
#     (a) a non-author human `APPROVED` review on the current
#         head SHA (not superseded by CHANGES_REQUESTED/DISMISSED), OR
#     (b) a human-applied `manual-review-approved` label recorded
#         strictly after the latest head commit (and any force-push)
#   - Pass clean, non-sensitive PRs immediately without requiring
#     human review
#   - Support `--evaluate-dir <dir>` for deterministic offline
#     unit testing
#
# EXIT CODES:
#   - 0: PR is eligible to merge (or not applicable: closed/non-master)
#   - 1: PR is blocked or an unrecoverable check error occurred
#        (fail-closed)
#
# DEPENDENCIES:
#   - .github/scripts/check-sensitive-paths.sh
#   - .github/sensitive-paths.txt
#   - bash, jq, date (GNU coreutils), gh CLI (live mode only)
#
# CHANGE NOTES:
#   - 2026-12-29: created for the required Merge Eligibility Gate
#     workflow (`.github/workflows/merge-eligibility-gate.yml`).
# ============================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SENSITIVE_SCRIPT="${SCRIPT_DIR}/check-sensitive-paths.sh"

MODE="live"
EVALUATE_DIR=""
PR_NUMBER="${PR_NUMBER:-}"
REPO="${REPO:-}"
EVENT_NAME="${EVENT_NAME:-}"
EVENT_ACTION="${EVENT_ACTION:-}"

usage() {
  cat >&2 <<'EOF'
Usage:
  Live mode:
    check-merge-eligibility.sh --pr <number> --repo <owner/repo> [--event-name <name>] [--event-action <action>]
  Offline fixture mode:
    check-merge-eligibility.sh --evaluate-dir <dir> [--sensitive-script <path>]
EOF
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --pr)
      [[ $# -ge 2 ]] || usage
      PR_NUMBER="$2"
      shift 2
      ;;
    --repo)
      [[ $# -ge 2 ]] || usage
      REPO="$2"
      shift 2
      ;;
    --event-name)
      [[ $# -ge 2 ]] || usage
      EVENT_NAME="$2"
      shift 2
      ;;
    --event-action)
      [[ $# -ge 2 ]] || usage
      EVENT_ACTION="$2"
      shift 2
      ;;
    --evaluate-dir)
      [[ $# -ge 2 ]] || usage
      MODE="fixture"
      EVALUATE_DIR="$2"
      shift 2
      ;;
    --sensitive-script)
      [[ $# -ge 2 ]] || usage
      SENSITIVE_SCRIPT="$2"
      shift 2
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage
      ;;
  esac
done

write_summary() {
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf '%s\n' "$1" >> "$GITHUB_STEP_SUMMARY"
  fi
}

iso_to_epoch() {
  local ts="$1"
  if [[ -z "$ts" || "$ts" == "null" ]]; then
    return 1
  fi
  date -u -d "$ts" +%s 2>/dev/null
}

# Check for a valid non-author human APPROVED review on the current HEAD_SHA.
# Prints the approving login on stdout and returns 0 if valid; returns 1 otherwise.
find_valid_approved_review() {
  local reviews_json="$1"
  local head_sha="$2"
  local pr_author="$3"

  local approver
  # shellcheck disable=SC2016
  approver=$(printf '%s\n' "$reviews_json" | jq -r \
    --arg head_sha "$head_sha" \
    --arg pr_author "$pr_author" '
    if type != "array" then empty else
      [
        .[]
        | select(.user != null and (.user.login // "") != "")
        | select((.user.type // "") != "Bot")
        | select((.user.login | endswith("[bot]")) | not)
        | select((.user.login | ascii_downcase) != ($pr_author | ascii_downcase))
        | select(.state == "APPROVED" or .state == "CHANGES_REQUESTED" or .state == "DISMISSED")
      ]
      | group_by(.user.login | ascii_downcase)
      | map(sort_by(.submitted_at // "", .id // 0) | last)
      | map(select(.state == "APPROVED" and .commit_id == $head_sha))
      | .[0].user.login // empty
    end
  ' 2>/dev/null) || return 1

  if [[ -n "$approver" ]]; then
    printf '%s\n' "$approver"
    return 0
  fi
  return 1
}

# Check for a human-applied `manual-review-approved` label recorded strictly
# after the latest head commit (and any head_ref_force_pushed event).
# Prints "<actor> at <timestamp>" on stdout and returns 0 if valid; returns 1 otherwise.
find_valid_manual_approval_label() {
  local timeline_json="$1"
  local head_commit_json="$2"

  local head_commit_date
  head_commit_date=$(printf '%s\n' "$head_commit_json" | jq -r '.commit.committer.date // empty' 2>/dev/null) || return 1
  if [[ -z "$head_commit_date" ]]; then
    echo "Cannot determine latest head commit timestamp (fail-closed)." >&2
    return 1
  fi

  local head_epoch
  if ! head_epoch=$(iso_to_epoch "$head_commit_date"); then
    echo "Failed to parse latest head commit timestamp '$head_commit_date' (fail-closed)." >&2
    return 1
  fi

  # Also consider the latest head_ref_force_pushed event so force-pushing an older commit
  # cannot reuse a stale manual-review-approved label.
  local latest_force_push
  latest_force_push=$(printf '%s\n' "$timeline_json" | jq -r '
    if type != "array" then empty else
      [.[] | select(.event == "head_ref_force_pushed" and (.created_at // "") != "") | .created_at]
      | sort
      | last // empty
    end
  ' 2>/dev/null) || latest_force_push=""

  if [[ -n "$latest_force_push" ]]; then
    local force_push_epoch
    if force_push_epoch=$(iso_to_epoch "$latest_force_push"); then
      if [[ "$force_push_epoch" -gt "$head_epoch" ]]; then
        head_epoch="$force_push_epoch"
      fi
    fi
  fi

  # Find the most recent labeled/unlabeled event for `manual-review-approved`.
  local latest_label_event
  latest_label_event=$(printf '%s\n' "$timeline_json" | jq -c '
    if type != "array" then null else
      [
        .[]
        | select((.event == "labeled" or .event == "unlabeled") and (.label.name // "") == "manual-review-approved")
      ]
      | last // null
    end
  ' 2>/dev/null) || return 1

  if [[ -z "$latest_label_event" || "$latest_label_event" == "null" ]]; then
    return 1
  fi

  local evt_type actor_login actor_type created_at
  evt_type=$(printf '%s\n' "$latest_label_event" | jq -r '.event // empty')
  actor_login=$(printf '%s\n' "$latest_label_event" | jq -r '.actor.login // empty')
  actor_type=$(printf '%s\n' "$latest_label_event" | jq -r '.actor.type // empty')
  created_at=$(printf '%s\n' "$latest_label_event" | jq -r '.created_at // empty')

  if [[ "$evt_type" != "labeled" ]]; then
    return 1
  fi
  if [[ -z "$actor_login" || "$actor_type" != "User" || "$actor_login" == *"[bot]" ]]; then
    echo "Ignoring non-human manual-review-approved label event (actor=${actor_login:-unknown}, type=${actor_type:-unknown})." >&2
    return 1
  fi

  local label_epoch
  if ! label_epoch=$(iso_to_epoch "$created_at"); then
    echo "Failed to parse manual-review-approved timestamp '$created_at' (fail-closed)." >&2
    return 1
  fi

  if [[ "$label_epoch" -gt "$head_epoch" ]]; then
    printf '%s at %s\n' "$actor_login" "$created_at"
    return 0
  fi

  echo "Stale manual-review-approved label (labeled at $created_at <= latest head commit epoch $head_epoch)." >&2
  return 1
}

PR_JSON=""
CHANGED_FILES=""
FILES_FETCH_OK="true"
REVIEWS_JSON=""
TIMELINE_JSON=""
HEAD_COMMIT_JSON=""

if [[ "$MODE" == "fixture" ]]; then
  if [[ ! -d "$EVALUATE_DIR" ]]; then
    echo "::error::Fixture directory not found: $EVALUATE_DIR" >&2
    exit 1
  fi
  PR_JSON="$(cat "${EVALUATE_DIR}/pr.json")"
  if [[ -f "${EVALUATE_DIR}/event.json" ]]; then
    EVENT_NAME="$(jq -r '.name // ""' "${EVALUATE_DIR}/event.json")"
    EVENT_ACTION="$(jq -r '.action // ""' "${EVALUATE_DIR}/event.json")"
  fi
  if [[ -f "${EVALUATE_DIR}/files.txt" ]]; then
    CHANGED_FILES="$(cat "${EVALUATE_DIR}/files.txt")"
  else
    FILES_FETCH_OK="false"
  fi
  if [[ -f "${EVALUATE_DIR}/reviews.json" ]]; then
    REVIEWS_JSON="$(cat "${EVALUATE_DIR}/reviews.json")"
  fi
  if [[ -f "${EVALUATE_DIR}/timeline.json" ]]; then
    TIMELINE_JSON="$(cat "${EVALUATE_DIR}/timeline.json")"
  fi
  if [[ -f "${EVALUATE_DIR}/head-commit.json" ]]; then
    HEAD_COMMIT_JSON="$(cat "${EVALUATE_DIR}/head-commit.json")"
  fi
else
  if [[ ! "$PR_NUMBER" =~ ^[1-9][0-9]*$ ]]; then
    echo "::error::Invalid PR number: '$PR_NUMBER'" >&2
    exit 1
  fi
  if [[ ! "$REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
    echo "::error::Invalid repository identifier: '$REPO'" >&2
    exit 1
  fi

  if ! PR_JSON=$(gh pr view "$PR_NUMBER" \
    --repo "$REPO" \
    --json number,state,baseRefName,headRefOid,author,labels,autoMergeRequest \
    2>&1); then
    echo "::error::Failed to fetch PR #$PR_NUMBER metadata (fail-closed): $PR_JSON" >&2
    exit 1
  fi
fi

if ! printf '%s\n' "$PR_JSON" | jq -e '.number' > /dev/null 2>&1; then
  echo "::error::Invalid PR metadata JSON (fail-closed)." >&2
  exit 1
fi

PR_NUM=$(printf '%s\n' "$PR_JSON" | jq -r '.number')
PR_STATE=$(printf '%s\n' "$PR_JSON" | jq -r '.state // ""')
BASE_REF=$(printf '%s\n' "$PR_JSON" | jq -r '.baseRefName // ""')
HEAD_SHA=$(printf '%s\n' "$PR_JSON" | jq -r '.headRefOid // ""')
PR_AUTHOR=$(printf '%s\n' "$PR_JSON" | jq -r '.author.login // ""')
HAS_AUTOMERGE=$(printf '%s\n' "$PR_JSON" | jq -r 'if .autoMergeRequest != null then "true" else "false" end')
HAS_DO_NOT_MERGE=$(printf '%s\n' "$PR_JSON" | jq -r 'any(.labels[]?; .name == "do-not-merge")')
HAS_NO_AUTOMERGE=$(printf '%s\n' "$PR_JSON" | jq -r 'any(.labels[]?; .name == "no-automerge")')
HAS_MANUAL_REVIEW=$(printf '%s\n' "$PR_JSON" | jq -r 'any(.labels[]?; .name == "manual-review")')
HAS_MANUAL_APPROVED=$(printf '%s\n' "$PR_JSON" | jq -r 'any(.labels[]?; .name == "manual-review-approved")')

if [[ "$PR_STATE" != "OPEN" ]]; then
  echo "PR #$PR_NUM is not open (state=$PR_STATE). Skipping."
  exit 0
fi

if [[ "$BASE_REF" != "master" ]]; then
  echo "PR #$PR_NUM targets '$BASE_REF', not 'master'. Skipping."
  exit 0
fi

# On synchronize (new commits pushed), automatically clear `manual-review-approved`
# and invalidate it for this evaluation.
SYNCHRONIZE_CLEARED="false"
if [[ "$EVENT_NAME" == "pull_request" && "$EVENT_ACTION" == "synchronize" ]]; then
  SYNCHRONIZE_CLEARED="true"
  if [[ "$HAS_MANUAL_APPROVED" == "true" ]]; then
    if [[ "$MODE" == "live" ]]; then
      echo "PR #$PR_NUM: new commits pushed (synchronize); removing stale 'manual-review-approved' label..."
      REMOVE_EXIT=0
      REMOVE_OUT=$(gh api --method DELETE "repos/$REPO/issues/$PR_NUM/labels/manual-review-approved" 2>&1) || REMOVE_EXIT=$?
      if [[ $REMOVE_EXIT -eq 0 ]]; then
        echo "PR #$PR_NUM: removed 'manual-review-approved' label."
      else
        echo "::warning::PR #$PR_NUM: failed to remove 'manual-review-approved' label (continuing fail-closed): $REMOVE_OUT"
      fi
    else
      echo "PR #$PR_NUM: synchronize event invalidates 'manual-review-approved' label."
    fi
    HAS_MANUAL_APPROVED="false"
  fi
fi

# Hard block 1: `do-not-merge` label always fails closed.
if [[ "$HAS_DO_NOT_MERGE" == "true" ]]; then
  MSG="PR #$PR_NUM is blocked by the 'do-not-merge' label."
  echo "::error::$MSG" >&2
  write_summary "### ❌ Merge Eligibility Gate — Blocked"
  write_summary "- **PR:** #$PR_NUM (\`${HEAD_SHA:0:12}\`)"
  write_summary "- **Reason:** Label \`do-not-merge\` is present."
  exit 1
fi

# Hard block 2: `no-automerge` with native auto-merge armed fails closed.
if [[ "$HAS_NO_AUTOMERGE" == "true" && "$HAS_AUTOMERGE" == "true" ]]; then
  MSG="PR #$PR_NUM carries 'no-automerge' while native GitHub auto-merge is armed. Disable auto-merge to proceed."
  echo "::error::$MSG" >&2
  write_summary "### ❌ Merge Eligibility Gate — Blocked"
  write_summary "- **PR:** #$PR_NUM (\`${HEAD_SHA:0:12}\`)"
  write_summary "- **Reason:** Label \`no-automerge\` is present with \`autoMergeRequest\` enabled."
  exit 1
fi

# Fetch changed files (paginated) in live mode.
if [[ "$MODE" == "live" ]]; then
  FILES_EXIT=0
  CHANGED_FILES=$(gh api --paginate \
    "repos/$REPO/pulls/$PR_NUM/files" \
    --jq '.[].filename' \
    2>&1) || FILES_EXIT=$?
  if [[ $FILES_EXIT -ne 0 ]]; then
    echo "::error::PR #$PR_NUM: failed to fetch paginated changed files (fail-closed): $CHANGED_FILES" >&2
    write_summary "### ❌ Merge Eligibility Gate — Blocked (Fail-Closed)"
    write_summary "- **PR:** #$PR_NUM (\`${HEAD_SHA:0:12}\`)"
    write_summary "- **Reason:** Paginated PR file lookup failed."
    exit 1
  fi
elif [[ "$FILES_FETCH_OK" != "true" ]]; then
  echo "::error::PR #$PR_NUM: changed file list missing (fail-closed)." >&2
  exit 1
fi

# Evaluate sensitive paths using the default-branch script.
if [[ ! -f "$SENSITIVE_SCRIPT" ]]; then
  echo "::error::Sensitive-path script not found at '$SENSITIVE_SCRIPT' (fail-closed)." >&2
  write_summary "### ❌ Merge Eligibility Gate — Blocked (Fail-Closed)"
  write_summary "- **Reason:** \`$SENSITIVE_SCRIPT\` missing on default branch."
  exit 1
fi

SENSITIVE_MATCH="false"
SENSITIVE_REASON=""
RISK_EXIT=0
SENSITIVE_REASON=$(printf '%s\n' "$CHANGED_FILES" | bash "$SENSITIVE_SCRIPT" 2>&1) || RISK_EXIT=$?
if [[ $RISK_EXIT -eq 1 ]]; then
  SENSITIVE_MATCH="true"
elif [[ $RISK_EXIT -ne 0 ]]; then
  echo "::error::Sensitive-path check failed with exit $RISK_EXIT (fail-closed): $SENSITIVE_REASON" >&2
  write_summary "### ❌ Merge Eligibility Gate — Blocked (Fail-Closed)"
  write_summary "- **Reason:** Sensitive-path check error (exit $RISK_EXIT)."
  exit 1
fi

# Determine whether manual human review is required.
REQUIRES_MANUAL_REVIEW="false"
REVIEW_TRIGGERS=()
if [[ "$HAS_MANUAL_REVIEW" == "true" ]]; then
  REQUIRES_MANUAL_REVIEW="true"
  REVIEW_TRIGGERS+=("label 'manual-review'")
fi
if [[ "$SENSITIVE_MATCH" == "true" ]]; then
  REQUIRES_MANUAL_REVIEW="true"
  REVIEW_TRIGGERS+=("sensitive path (${SENSITIVE_REASON})")
fi

if [[ "$REQUIRES_MANUAL_REVIEW" != "true" ]]; then
  echo "✓ PR #$PR_NUM has no blocking labels and no sensitive-path matches. Merge eligible."
  write_summary "### ✅ Merge Eligibility Gate — Passed"
  write_summary "- **PR:** #$PR_NUM (\`${HEAD_SHA:0:12}\`)"
  write_summary "- **Result:** Clean non-sensitive PR; no blocking labels."
  exit 0
fi

TRIGGER_DESC="$(IFS='; '; echo "${REVIEW_TRIGGERS[*]}")"
echo "PR #$PR_NUM requires human approval (${TRIGGER_DESC}). Verifying approval for head SHA ${HEAD_SHA}..."

# Fetch reviews, timeline, and head commit metadata in live mode.
if [[ "$MODE" == "live" ]]; then
  REVIEWS_EXIT=0
  REVIEWS_JSON=$(gh api --paginate "repos/$REPO/pulls/$PR_NUM/reviews" 2>&1 | jq -s 'add // []' 2>&1) || REVIEWS_EXIT=$?
  if [[ $REVIEWS_EXIT -ne 0 ]]; then
    echo "::warning::PR #$PR_NUM: failed to fetch reviews: $REVIEWS_JSON" >&2
    REVIEWS_JSON="[]"
  fi

  if [[ "$HAS_MANUAL_APPROVED" == "true" && "$SYNCHRONIZE_CLEARED" != "true" ]]; then
    TIMELINE_EXIT=0
    TIMELINE_JSON=$(gh api --paginate "repos/$REPO/issues/$PR_NUM/timeline" 2>&1 | jq -s 'add // []' 2>&1) || TIMELINE_EXIT=$?
    if [[ $TIMELINE_EXIT -ne 0 ]]; then
      echo "::warning::PR #$PR_NUM: failed to fetch PR timeline: $TIMELINE_JSON" >&2
      TIMELINE_JSON="[]"
    fi

    COMMIT_EXIT=0
    HEAD_COMMIT_JSON=$(gh api "repos/$REPO/commits/$HEAD_SHA" 2>&1) || COMMIT_EXIT=$?
    if [[ $COMMIT_EXIT -ne 0 ]]; then
      echo "::warning::PR #$PR_NUM: failed to fetch head commit $HEAD_SHA: $HEAD_COMMIT_JSON" >&2
      HEAD_COMMIT_JSON="{}"
    fi
  fi
fi

# Path 1: Non-author human APPROVED review on the current head SHA.
if APPROVER=$(find_valid_approved_review "$REVIEWS_JSON" "$HEAD_SHA" "$PR_AUTHOR"); then
  echo "✓ PR #$PR_NUM approved by non-author reviewer '$APPROVER' on head SHA $HEAD_SHA."
  write_summary "### ✅ Merge Eligibility Gate — Passed (Human Review Approved)"
  write_summary "- **PR:** #$PR_NUM (\`${HEAD_SHA:0:12}\`)"
  write_summary "- **Requirement:** $TRIGGER_DESC"
  write_summary "- **Approval:** Non-author \`APPROVED\` review by \`$APPROVER\` on current head SHA."
  exit 0
fi

# Path 2: Human-applied `manual-review-approved` label recorded after the latest head commit.
if [[ "$HAS_MANUAL_APPROVED" == "true" && "$SYNCHRONIZE_CLEARED" != "true" ]]; then
  if LABEL_APPROVAL=$(find_valid_manual_approval_label "$TIMELINE_JSON" "$HEAD_COMMIT_JSON"); then
    echo "✓ PR #$PR_NUM approved via human-applied 'manual-review-approved' label ($LABEL_APPROVAL) after latest head commit."
    write_summary "### ✅ Merge Eligibility Gate — Passed (Maintainer Sign-Off Label)"
    write_summary "- **PR:** #$PR_NUM (\`${HEAD_SHA:0:12}\`)"
    write_summary "- **Requirement:** $TRIGGER_DESC"
    write_summary "- **Approval:** Human-applied \`manual-review-approved\` label by \`$LABEL_APPROVAL\`."
    exit 0
  fi
fi

echo "::error::PR #$PR_NUM requires human approval before merging (${TRIGGER_DESC}). Submit a non-author APPROVED review on commit ${HEAD_SHA}, or apply the 'manual-review-approved' label after inspecting the latest diff." >&2
write_summary "### ❌ Merge Eligibility Gate — Blocked (Human Review Required)"
write_summary "- **PR:** #$PR_NUM (\`${HEAD_SHA:0:12}\`)"
write_summary "- **Trigger:** $TRIGGER_DESC"
write_summary "- **How to unblock:** Submit a non-author \`APPROVED\` review on commit \`${HEAD_SHA:0:12}\`, or (for sole maintainer) inspect the diff and apply the \`manual-review-approved\` label after the latest commit."
exit 1
