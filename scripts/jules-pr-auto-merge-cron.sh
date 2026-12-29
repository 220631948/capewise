#!/usr/bin/env bash
# ============================================================
# FILE: scripts/jules-pr-auto-merge-cron.sh
# PURPOSE:
#   Cron-safe scheduler wrapper for the existing Jules PR
#   rebase-and-merge runner. Resolves open PRs that a maintainer
#   has explicitly authorised with the `auto-merge` label, then
#   delegates each one to scripts/merge-and-pull-jules-prs.sh.
#   Adds single-instance locking, preflight checks, structured
#   logging, and a safe-by-default invocation that never touches
#   the shared working tree.
#
# RESPONSIBILITIES:
#   - Acquire a non-blocking flock lease so only one run is active
#   - Preflight: repo identity, gh auth, no in-progress Git op
#   - Resolve PRs carrying the authorisation label (repeatable)
#   - Delegate merge/rebase decisions to the existing runner
#   - Default to --skip-sync; local master sync is opt-in
#   - Emit a ready-to-paste crontab line (--print-cron)
#
# ARCHITECTURE ROLE:
#   Operator-side scheduler. It deliberately contains NO merge
#   logic of its own. GitHub Actions already reconciles every
#   30 minutes (jules-pr-reconcile.yml + auto-merge-jules.yml)
#   and updates stale branches on push to master and every 6 hours
#   with a merge update (auto-rebase-and-merge.yml). This wrapper
#   exists only as a workstation fallback and as the rebase-strategy path.
#
# KEY ELEMENTS:
#   - preflight, resolve_authorised_prs, run_inner, print_cron
#
# DEPENDENCIES:
#   - bash, git, gh, flock, timeout, jq (via inner script)
#   - scripts/merge-and-pull-jules-prs.sh (the actual runner)
#   - XDG_CACHE_HOME (default ~/.cache) for lock + logs
#
# DATA FLOW:
#   Input:  --label/--base/--sync/--dry-run/--list-only flags
#   Output: exit 0 on success or benign skip, non-zero on failure
#
# CHANGE NOTES:
#   - Authorisation is the `auto-merge` label, matching the
#     documented policy in .github/workflows/auto-merge-jules.yml:
#     Jules PRs are created under the owner identity, so there is
#     no separate bot account to filter on.
#   - --skip-sync is forced unless --sync is passed, because the
#     shared checkout is frequently dirty and owned by other agents.
#   - --sync refuses a dirty tree unless --force-sync is given; the
#     inner runner may stash/pull in that mode.
#   - A held lock is a normal exit 0: cron must not mail failures
#     for overlapping ticks.
#   - 2026-12-29: added GitHub Actions queue-depth backpressure check
#     (default threshold: 15 queued runs) and default batch cap of 5
#     deterministically sorted non-draft, conflict-free PRs per tick.
#
# AI AGENT NOTES:
#   - Do not add merge logic here; extend the inner runner instead.
#   - Do not install a crontab automatically. Print it, let the
#     operator decide (--print-cron).
#   - This wrapper does not bypass branch protection; the inner
#     runner uses gh pr merge --squash --auto.
# ============================================================
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
INNER="$SCRIPT_DIR/merge-and-pull-jules-prs.sh"

CACHE_ROOT="${XDG_CACHE_HOME:-$HOME/.cache}/capewise"
LOCK_FILE="$CACHE_ROOT/locks/jules-reconcile.lock"
LOG_FILE="${JULES_CRON_LOG:-$CACHE_ROOT/logs/jules-cron.log}"

LABEL="auto-merge"
LABEL_SET=0
BASE_BRANCH="${BASE_BRANCH:-master}"
SYNC=0
FORCE_SYNC=0
TIMEOUT_SECS="${JULES_CRON_TIMEOUT:-900}"
MAX_UPDATES="${MAX_UPDATES:-5}"
MAX_QUEUED_RUNS="${MAX_QUEUED_RUNS:-15}"
LIST_ONLY=0
PASSTHRU=()
PRINT_CRON=0

usage() {
  cat <<EOF
Usage: $(basename "$0") [options]

Cron-safe wrapper around scripts/merge-and-pull-jules-prs.sh.
Merges only open PRs carrying the authorisation label.

Options:
  --label NAME      Authorisation label to require (default: $LABEL, repeatable)
  --base BR         Target trunk branch (default: $BASE_BRANCH)
  --dry-run         Evaluate without rebasing or merging
  --list-only       List matched PRs and exit
  --sync            Fast-forward local $BASE_BRANCH after merging
  --force-sync      Allow --sync even when the worktree is dirty
  --timeout SECS    Per-PR hard timeout in seconds (default: $TIMEOUT_SECS)
  --max-updates N   Maximum PRs/branch updates per tick (default: $MAX_UPDATES)
  --max-queued N    Skip tick when queued Actions runs exceed N (default: $MAX_QUEUED_RUNS)
  --print-cron      Print a crontab line for this script and exit
  -h, --help        Show this help

Env: BASE_BRANCH MAX_UPDATES MAX_QUEUED_RUNS JULES_CRON_LOG JULES_CRON_TIMEOUT XDG_CACHE_HOME
EOF
}

log() { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }

# --- lease -----------------------------------------------------------------
acquire_lease() {
  mkdir -p -- "$(dirname -- "$LOCK_FILE")" "$(dirname -- "$LOG_FILE")"
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    log "SKIPPED_LEASE_HELD: another reconciler holds $LOCK_FILE"
    exit 0
  fi
  printf '%s pid=%s\n' "$(date -u +%FT%TZ)" "$$" >&9 || true
}

# --- preflight -------------------------------------------------------------
preflight() {
  local toplevel
  toplevel="$(git -C "$REPO_ROOT" rev-parse --show-toplevel 2>/dev/null || true)"
  if [ "$toplevel" != "$REPO_ROOT" ]; then
    log "PREFLIGHT_FAIL: $REPO_ROOT is not a git top-level (got '${toplevel:-none}')"
    return 1
  fi

  if ! command -v gh >/dev/null 2>&1; then
    log "PREFLIGHT_FAIL: gh not on PATH"
    return 1
  fi
  if ! gh auth status >/dev/null 2>&1; then
    log "PREFLIGHT_FAIL: gh is not authenticated"
    return 1
  fi
  if [ ! -x "$INNER" ]; then
    log "PREFLIGHT_FAIL: inner runner missing or not executable: $INNER"
    return 1
  fi

  local op
  for op in rebase-merge rebase-apply MERGE_HEAD CHERRY_PICK_HEAD BISECT_LOG; do
    if [ -e "$REPO_ROOT/.git/$op" ]; then
      log "PREFLIGHT_FAIL: in-progress git operation detected (.git/$op)"
      return 1
    fi
  done

  if [ "$SYNC" = 1 ] && [ "$FORCE_SYNC" = 0 ]; then
    if [ -n "$(git -C "$REPO_ROOT" status --porcelain 2>/dev/null)" ]; then
      log "PREFLIGHT_SKIP_SYNC: worktree is dirty; dropping --sync (pass --force-sync to override)"
      SYNC=0
    fi
  fi
  return 0
}

# --- Actions queue backpressure --------------------------------------------
check_actions_queue_depth() {
  local repo queued_runs in_progress_runs
  repo="${REPO:-$(gh repo view --json nameWithOwner --jq '.nameWithOwner' 2>/dev/null || true)}"
  if [ -z "$repo" ]; then
    log "SKIPPED_QUEUE_BACKPRESSURE: unable to resolve repository nameWithOwner (fail-closed)"
    return 1
  fi

  queued_runs="$(gh api "repos/$repo/actions/runs?status=queued&per_page=1" --jq '.total_count' 2>/dev/null || echo "")"
  in_progress_runs="$(gh api "repos/$repo/actions/runs?status=in_progress&per_page=1" --jq '.total_count' 2>/dev/null || echo "unknown")"
  if [[ ! "$in_progress_runs" =~ ^[0-9]+$ ]]; then
    in_progress_runs="unknown"
  fi

  if [[ ! "$queued_runs" =~ ^[0-9]+$ ]]; then
    log "SKIPPED_QUEUE_BACKPRESSURE: failed to query Actions queue depth for $repo (fail-closed)"
    return 1
  fi

  if [ "$queued_runs" -gt "$MAX_QUEUED_RUNS" ]; then
    log "SKIPPED_QUEUE_BACKPRESSURE: queued=$queued_runs > threshold=$MAX_QUEUED_RUNS (in_progress=$in_progress_runs)"
    return 1
  fi

  log "Actions queue depth healthy: queued=$queued_runs (threshold=$MAX_QUEUED_RUNS), in_progress=$in_progress_runs, max_updates=$MAX_UPDATES"
  return 0
}

# --- PR resolution ---------------------------------------------------------
# PRs are selected by authorisation label only. Jules PRs share the owner
# GitHub identity, so an identity filter would match nothing and hide them.
resolve_authorised_prs() {
  local label_args=() l
  for l in $LABEL; do label_args+=(--label "$l"); done
  gh pr list --state open --base "$BASE_BRANCH" --limit 100 "${label_args[@]}" \
    --json number,title,headRefName,isDraft,mergeable,labels,updatedAt 2>>"$LOG_FILE" \
    | jq -r --argjson max "$MAX_UPDATES" '
      [ .[]
        | select(.isDraft == false)
        | select((.mergeable // "UNKNOWN") != "CONFLICTING")
        | select((any(.labels[]?; .name == "manual-review" or .name == "no-automerge" or .name == "do-not-merge" or .name == "no-autoupdate")) | not)
      ]
      | sort_by(.updatedAt // "", .number)
      | .[0:$max]
      | .[]
      | "\(.number)\t\(.headRefName)\t\(.title)"
    '
}

run_inner() {
  local pr="$1" rc=0
  local args=(--pr "$pr" --base "$BASE_BRANCH" --max-updates "$MAX_UPDATES" --max-queued "$MAX_QUEUED_RUNS")
  if [ "$SYNC" = 1 ]; then args+=(--sync); else args+=(--skip-sync); fi
  if [ "${#PASSTHRU[@]}" -gt 0 ]; then args+=("${PASSTHRU[@]}"); fi

  log "RUN inner: merge-and-pull-jules-prs.sh ${args[*]}"
  timeout "$TIMEOUT_SECS" "$INNER" "${args[@]}" >>"$LOG_FILE" 2>&1 || rc=$?
  if [ "$rc" -eq 124 ]; then
    log "TIMEOUT PR #$pr after ${TIMEOUT_SECS}s"
  elif [ "$rc" -ne 0 ]; then
    log "FAILED PR #$pr (exit $rc; see .logs/jules-merge.log)"
  else
    log "OK PR #$pr"
  fi
  return "$rc"
}

print_cron() {
  local ghdir path
  ghdir="$(dirname -- "$(command -v gh)")"
  path="$(printf '%s:/usr/local/bin:/usr/bin:/bin' "$ghdir" | tr ':' '\n' | awk '!seen[$0]++' | paste -sd: -)"
  printf '7,37 * * * * PATH=%s %s >> %s 2>&1\n' \
    "$path" "$SCRIPT_DIR/$(basename -- "$0")" "$LOG_FILE"
}

# --- main ------------------------------------------------------------------
while [ "$#" -gt 0 ]; do
  case "$1" in
    --label)
      if [ -z "$2" ]; then printf 'error: --label requires a value\n' >&2; exit 2; fi
      if [ "$LABEL_SET" = 0 ]; then LABEL=""; LABEL_SET=1; fi
      LABEL="${LABEL:+$LABEL }$2"; shift 2 ;;
    --base)       BASE_BRANCH="$2"; shift 2 ;;
    --dry-run)    PASSTHRU+=(--dry-run); shift ;;
    --list-only)  LIST_ONLY=1; PASSTHRU+=(--list-only); shift ;;
    --sync)       SYNC=1; shift ;;
    --force-sync) FORCE_SYNC=1; shift ;;
    --timeout)    TIMEOUT_SECS="$2"; shift 2 ;;
    --max-updates) MAX_UPDATES="$2"; shift 2 ;;
    --max-queued) MAX_QUEUED_RUNS="$2"; shift 2 ;;
    --print-cron) PRINT_CRON=1; shift ;;
    -h|--help)    usage; exit 0 ;;
    *)            printf 'unknown argument: %s\n\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ ! "$MAX_UPDATES" =~ ^[0-9]+$ ]]; then
  printf 'error: --max-updates must be a non-negative integer (got %s)\n' "$MAX_UPDATES" >&2
  exit 2
fi
if [[ ! "$MAX_QUEUED_RUNS" =~ ^[0-9]+$ ]]; then
  printf 'error: --max-queued must be a non-negative integer (got %s)\n' "$MAX_QUEUED_RUNS" >&2
  exit 2
fi

if [ "$PRINT_CRON" = 1 ]; then print_cron; exit 0; fi

acquire_lease
log "=== jules-cron start (label=${LABEL} base=$BASE_BRANCH sync=$SYNC max_updates=$MAX_UPDATES max_queued=$MAX_QUEUED_RUNS) ==="
preflight || { log "=== jules-cron abort: preflight failed ==="; exit 1; }

if [ "$LIST_ONLY" = 0 ]; then
  if ! check_actions_queue_depth; then
    log "=== jules-cron done: deferred due to Actions queue backpressure ==="
    exit 0
  fi
fi

mapfile -t PRS < <(resolve_authorised_prs || true)
if [ "${#PRS[@]}" -eq 0 ]; then
  log "No open PR carries the '${LABEL}' label. Nothing to do."
  log "=== jules-cron done: 0 PRs ==="
  exit 0
fi

log "Matched ${#PRS[@]} authorised PR(s)."
failed=0
while IFS=$'\t' read -r num branch title; do
  [ -n "${num:-}" ] || continue
  log "PR #$num [$branch] ${title}"
  run_inner "$num" || failed=$((failed + 1))
done < <(printf '%s\n' "${PRS[@]}")

log "=== jules-cron done: ${#PRS[@]} PRs, $failed failure(s) ==="
[ "$failed" -eq 0 ] || exit 1
exit 0
