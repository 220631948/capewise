#!/usr/bin/env bash
# ============================================================
# FILE: scripts/merge-and-pull-jules-prs.sh
# PURPOSE:
#   Automated runner to discover open Jules PRs, update branches,
#   squash-merge clean PRs into origin/master respecting branch
#   protection gates, and safely fast-forward local master
#   without disrupting active feature branches.
#
# RESPONSIBILITIES:
#   - Discover open Jules PRs via gh CLI (branch/author filters)
#   - Detect mergeability, draft status, and security/review labels
#   - Rebase branches behind master via gh pr update-branch --rebase
#   - Squash-merge eligible PRs via gh pr merge --squash (--auto)
#   - Safely fast-forward local master (git fetch origin master:master)
#   - Maintain detailed run audit logs in .logs/jules-merge.log
#
# ARCHITECTURE ROLE:
#   Operator automation & background sidecar script. Consumed by
#   scheduled Antigravity sidecar and terminal operator runs.
#
# KEY ELEMENTS:
#   - list_jules_prs, evaluate_and_merge_pr, sync_local_master, main
#
# DEPENDENCIES:
#   - git, gh CLI (authenticated), jq
#
# DATA FLOW:
#   Input:
#     Open GitHub pull requests in repository (matching Jules filters)
#   Output:
#     Squash-merged PRs on GitHub, fast-forwarded local master branch,
#     structured execution log in .logs/jules-merge.log
#
# CHANGE NOTES:
#   - Safe local sync: uses 'git fetch origin master:master' when on a
#     feature branch to prevent disrupting uncommitted work.
#   - Guarded merge: never bypasses branch protection (--admin omitted).
#   - Rebase conflicts abort cleanly; blocked PRs skipped with notice.
#   - 2026-12-29: added GitHub Actions queue-depth backpressure check
#     (default threshold: 15 queued runs) and branch-update batch cap
#     (default: 5 updates per run) to align with auto-rebase-and-merge.yml.
#
# AI AGENT NOTES:
#   - Remote trunk default is master (origin/HEAD).
#   - Sensitive path rules enforced server-side via rulesets and workflows.
#   - Keep filter patterns aligned with Jules naming conventions.
# ============================================================
set -euo pipefail

# ---- configuration (all env-overridable) ----
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASE_BRANCH="${BASE_BRANCH:-master}"
JULES_PATTERN="${JULES_PATTERN:-^jules}"
JULES_AUTHORS="${JULES_AUTHORS:-jules}"
MAX_SCAN="${MAX_SCAN:-50}"
MAX_UPDATES="${MAX_UPDATES:-5}"
MAX_QUEUED_RUNS="${MAX_QUEUED_RUNS:-15}"
LOG_DIR="${LOG_DIR:-$REPO_ROOT/.logs}"
LOG_FILE="${LOG_FILE:-$LOG_DIR/jules-merge.log}"

LIST_ONLY=0
DRY_RUN=0
SKIP_LOCAL_SYNC=0
QUEUE_BACKPRESSURE=0
UPDATED_COUNT=0
PR_ARGS=()

usage() {
  cat <<EOF
Usage: $(basename "$0") [options]

Rebase, squash-merge, and pull open Jules PRs:
1. Discover open PRs matching Jules branch/author conventions.
2. Rebase behind branches and squash-merge clean PRs via GitHub API.
3. Fast-forward local $BASE_BRANCH safely.

Options:
  --pr N          Process a specific PR number (repeatable, bypasses filter)
  --list-only     List matching Jules PRs and their merge states, then exit
  --dry-run       Evaluate PRs without updating, merging, or pulling
  --skip-sync     Skip fast-forwarding local $BASE_BRANCH
  --pattern RE    Override Jules branch filter (default: $JULES_PATTERN)
  --base BR       Override target trunk branch (default: $BASE_BRANCH)
  --max-updates N Maximum branch updates per run (default: $MAX_UPDATES)
  --max-queued N  Skip branch updates when queued Actions runs exceed N (default: $MAX_QUEUED_RUNS)
  -h, --help      Show this help message

Env: BASE_BRANCH JULES_PATTERN JULES_AUTHORS MAX_SCAN MAX_UPDATES MAX_QUEUED_RUNS LOG_DIR LOG_FILE
EOF
}

log() {
  local line
  line="[$(date -u +%FT%TZ)] $*"
  echo "$line" | tee -a "$LOG_FILE"
}

die() {
  log "ERROR: $*"
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --pr) PR_ARGS+=("$2"); shift 2 ;;
    --list-only) LIST_ONLY=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --skip-sync) SKIP_LOCAL_SYNC=1; shift ;;
    --pattern) JULES_PATTERN="$2"; shift 2 ;;
    --base) BASE_BRANCH="$2"; shift 2 ;;
    --max-updates) MAX_UPDATES="$2"; shift 2 ;;
    --max-queued) MAX_QUEUED_RUNS="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown option: $1 (see --help)" ;;
  esac
done

[[ "$MAX_UPDATES" =~ ^[0-9]+$ ]] || die "Invalid MAX_UPDATES='$MAX_UPDATES': must be a non-negative integer"
[[ "$MAX_QUEUED_RUNS" =~ ^[0-9]+$ ]] || die "Invalid MAX_QUEUED_RUNS='$MAX_QUEUED_RUNS': must be a non-negative integer"

cd "$REPO_ROOT"
git rev-parse --is-inside-work-tree >/dev/null || die "Not inside a git work tree"
command -v gh >/dev/null || die "gh CLI not found"
command -v jq >/dev/null || die "jq not found"
gh api user >/dev/null 2>&1 || die "gh not authenticated (run: gh auth login)"
mkdir -p "$LOG_DIR"

check_actions_queue_depth() {
  local repo queued_runs in_progress_runs
  repo="${REPO:-$(gh repo view --json nameWithOwner --jq '.nameWithOwner' 2>/dev/null || true)}"
  if [ -z "$repo" ]; then
    log "WARNING: Unable to determine repository nameWithOwner; enabling fail-closed queue backpressure for branch updates."
    QUEUE_BACKPRESSURE=1
    return 0
  fi

  queued_runs="$(gh api "repos/$repo/actions/runs?status=queued&per_page=1" --jq '.total_count' 2>/dev/null || echo "")"
  in_progress_runs="$(gh api "repos/$repo/actions/runs?status=in_progress&per_page=1" --jq '.total_count' 2>/dev/null || echo "unknown")"
  if [[ ! "$in_progress_runs" =~ ^[0-9]+$ ]]; then
    in_progress_runs="unknown"
  fi

  if [[ ! "$queued_runs" =~ ^[0-9]+$ ]]; then
    log "WARNING: Failed to query GitHub Actions queue depth for $repo; enabling fail-closed backpressure (skipping branch updates)."
    QUEUE_BACKPRESSURE=1
  elif [ "$queued_runs" -gt "$MAX_QUEUED_RUNS" ]; then
    log "BACKPRESSURE: GitHub Actions queue depth is elevated (queued=$queued_runs > threshold=$MAX_QUEUED_RUNS, in_progress=$in_progress_runs); skipping branch updates."
    QUEUE_BACKPRESSURE=1
  else
    log "Actions queue depth healthy: queued=$queued_runs (threshold=$MAX_QUEUED_RUNS), in_progress=$in_progress_runs, max_updates=$MAX_UPDATES."
    QUEUE_BACKPRESSURE=0
  fi
}

list_jules_prs() {
  gh pr list --state open --base "$BASE_BRANCH" --limit "$MAX_SCAN" \
    --json number,title,headRefName,author,url,isDraft,mergeable,labels,updatedAt \
    | jq -r --arg pat "$JULES_PATTERN" --arg auth "$JULES_AUTHORS" \
      'sort_by(.updatedAt // "", .number)
        | .[]
        | select((.headRefName | test($pat; "i"))
          or (.author.login | test($auth; "i")))
        | "\(.number)\t\(.headRefName)\t\(.url)\t\(.isDraft)\t\(.mergeable)\t\(.title)"'
}

evaluate_and_merge_pr() {
  local num="$1" head="$2" url="$3" is_draft="$4" mergeable="$5" title="$6"
  log "--- Evaluating PR #$num ($head): $title <$url>"

  if [ "$is_draft" = "true" ]; then
    log "  PR #$num is DRAFT: skipping automatic merge."
    return 2
  fi

  if [ "$mergeable" = "CONFLICTING" ]; then
    log "  PR #$num has MERGE CONFLICTS: skipping automatic merge."
    return 3
  fi

  local pr_json
  pr_json="$(gh pr view "$num" --json mergeStateStatus,labels 2>>"$LOG_FILE" || echo "{}")"
  local merge_state
  merge_state="$(echo "$pr_json" | jq -r '.mergeStateStatus // "UNKNOWN"')"
  local has_blocking_label
  has_blocking_label="$(echo "$pr_json" | jq -r '[.labels[]?.name | select(. == "do-not-merge" or . == "manual-review" or . == "no-automerge")] | length')"
  local has_no_autoupdate
  has_no_autoupdate="$(echo "$pr_json" | jq -r '[.labels[]?.name | select(. == "no-autoupdate")] | length')"

  if [ "$has_blocking_label" -gt 0 ]; then
    log "  PR #$num has blocking label (do-not-merge / manual-review / no-automerge): skipping."
    return 4
  fi

  log "  PR #$num mergeStateStatus: $merge_state"

  if [ "$LIST_ONLY" = 1 ]; then
    return 0
  fi

  if [ "$merge_state" = "BEHIND" ]; then
    if [ "$has_no_autoupdate" -gt 0 ]; then
      log "  PR #$num has no-autoupdate label: skipping remote rebase update."
      return 4
    fi
    if [ "$QUEUE_BACKPRESSURE" = 1 ]; then
      log "  PR #$num branch update deferred: GitHub Actions queue backpressure active (threshold=$MAX_QUEUED_RUNS)."
      return 4
    fi
    if [ "$UPDATED_COUNT" -ge "$MAX_UPDATES" ]; then
      log "  PR #$num branch update deferred: batch cap reached ($UPDATED_COUNT/$MAX_UPDATES)."
      return 4
    fi
    log "  PR #$num branch is behind $BASE_BRANCH. Attempting remote rebase update ($((UPDATED_COUNT + 1))/$MAX_UPDATES)..."
    if [ "$DRY_RUN" = 1 ]; then
      log "  [DRY-RUN] Would run: gh pr update-branch $num --rebase"
      UPDATED_COUNT=$((UPDATED_COUNT + 1))
    else
      if gh pr update-branch "$num" --rebase >>"$LOG_FILE" 2>&1; then
        log "  PR #$num branch rebased successfully onto $BASE_BRANCH."
        UPDATED_COUNT=$((UPDATED_COUNT + 1))
      else
        log "  PR #$num remote rebase update failed (conflicts or lock). Skipping."
        return 5
      fi
    fi
  elif [ "$merge_state" = "DIRTY" ]; then
    log "  PR #$num has dirty merge conflicts. Skipping."
    return 3
  fi

  if [ "$DRY_RUN" = 1 ]; then
    log "  [DRY-RUN] Would squash-merge PR #$num into $BASE_BRANCH (gh pr merge $num --squash --auto)"
    return 0
  fi

  log "  Submitting squash auto-merge for PR #$num..."
  if gh pr merge "$num" --squash --auto >>"$LOG_FILE" 2>&1; then
    log "  PR #$num squash merge enabled/completed successfully."
    return 0
  else
    log "  PR #$num merge request failed (see log for details)."
    return 1
  fi
}

sync_local_master() {
  log "--- Synchronizing local $BASE_BRANCH with origin/$BASE_BRANCH ---"
  git fetch origin "$BASE_BRANCH" >>"$LOG_FILE" 2>&1 || die "git fetch origin $BASE_BRANCH failed"

  local current_branch
  current_branch="$(git branch --show-current 2>/dev/null || echo "")"
  log "  Current active branch: ${current_branch:-DETACHED_HEAD}"

  if [ "$current_branch" != "$BASE_BRANCH" ]; then
    log "  Active branch is not $BASE_BRANCH. Safely fast-forwarding local $BASE_BRANCH pointer without checking out..."
    if git fetch origin "$BASE_BRANCH":"$BASE_BRANCH" >>"$LOG_FILE" 2>&1; then
      log "  Local $BASE_BRANCH fast-forwarded successfully to origin/$BASE_BRANCH."
    else
      log "  WARNING: Local $BASE_BRANCH could not be fast-forwarded (local commits diverged?). Please inspect manually."
    fi
  else
    log "  Already on $BASE_BRANCH. Checking working tree..."
    local is_dirty
    is_dirty="$(git status --porcelain)"
    if [ -n "$is_dirty" ]; then
      log "  Working tree dirty: auto-stashing tracked changes..."
      git stash push -m "jules-merge-sync auto-stash $(date -u +%FT%TZ)" >>"$LOG_FILE" 2>&1
      git pull --ff-only origin "$BASE_BRANCH" >>"$LOG_FILE" 2>&1 || log "  WARNING: git pull --ff-only failed."
      git stash pop >>"$LOG_FILE" 2>&1 || log "  WARNING: git stash pop encountered conflicts. Inspect git stash list."
    else
      git pull --ff-only origin "$BASE_BRANCH" >>"$LOG_FILE" 2>&1 || log "  WARNING: git pull --ff-only failed."
    fi
    log "  Local $BASE_BRANCH up-to-date with origin/$BASE_BRANCH."
  fi
}

# ---- main flow ----
log "=== jules-merge start (base=$BASE_BRANCH pattern=$JULES_PATTERN) ==="

TARGETS=()
if [ "${#PR_ARGS[@]}" -gt 0 ]; then
  for n in "${PR_ARGS[@]}"; do
    pr_info="$(gh pr view "$n" --json number,headRefName,url,isDraft,mergeable,title \
      --jq '"\(.number)\t\(.headRefName)\t\(.url)\t\(.isDraft)\t\(.mergeable)\t\(.title)"' 2>/dev/null || true)"
    [ -n "$pr_info" ] && TARGETS+=("$pr_info")
  done
else
  while IFS= read -r line; do
    [ -n "$line" ] && TARGETS+=("$line")
  done < <(list_jules_prs)
fi

if [ "${#TARGETS[@]}" -eq 0 ]; then
  log "No open Jules PRs matched. Nothing to merge."
  if [ "$SKIP_LOCAL_SYNC" = 0 ] && [ "$LIST_ONLY" = 0 ] && [ "$DRY_RUN" = 0 ]; then
    sync_local_master
  fi
  log "=== jules-merge done: 0 PRs matched (log: $LOG_FILE) ==="
  exit 0
fi

log "Matched ${#TARGETS[@]} open Jules PR(s):"
for line in "${TARGETS[@]}"; do
  IFS=$'\t' read -r n h _u _d _m t <<<"$line"
  log "  #$n ($h) :: $t"
done

if [ "$LIST_ONLY" = 1 ]; then
  log "=== jules-merge list-only complete ==="
  exit 0
fi

check_actions_queue_depth

SUCCESS_COUNT=0
SKIP_COUNT=0
FAIL_COUNT=0

for line in "${TARGETS[@]}"; do
  IFS=$'\t' read -r n h u d m t <<<"$line"
  rc=0
  evaluate_and_merge_pr "$n" "$h" "$u" "$d" "$m" "$t" || rc=$?
  case "$rc" in
    0) SUCCESS_COUNT=$((SUCCESS_COUNT + 1)) ;;
    2|3|4) SKIP_COUNT=$((SKIP_COUNT + 1)) ;;
    *) FAIL_COUNT=$((FAIL_COUNT + 1)) ;;
  esac
done

if [ "$SKIP_LOCAL_SYNC" = 0 ] && [ "$DRY_RUN" = 0 ]; then
  sync_local_master
fi

log "=== jules-merge summary: Succeeded=$SUCCESS_COUNT Skipped=$SKIP_COUNT Failed=$FAIL_COUNT ==="
exit 0
