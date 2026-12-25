#!/usr/bin/env bash
# ============================================================
# FILE: scripts/maintenance/triage-superseded-prs.sh
# PURPOSE:
#   One-time and repeatable operator maintenance script to inspect,
#   quarantine, or close the 45 confirmed dead pull requests in
#   220631948/capewise (38 PR #862 branches + 7 superseded PRs on
#   master 3e306c5c). Disables autoMergeRequest first on the 4
#   priority dead PRs (#832, #835, #837, #852) to eliminate
#   duplicate merge risk and CI churn.
#
# RESPONSIBILITIES:
#   - Default to non-mutating --dry-run inspection of all 45 PRs
#   - Highlight and process priority autoMergeRequest PRs (#832,
#     #835, #837, #852) before the remaining backlog
#   - Ensure `superseded` and `do-not-merge` labels exist before
#     applying them
#   - Post exactly one idempotent audit comment per PR naming the
#     superseding PR (#862 / 931aba631b20e4844de1645f9e69e70541fef0ea)
#     or superseding master commit (3e306c5c)
#   - Support --quarantine (label-only, keeps PRs open) and --close
#     (quarantine + explicit maintainer-initiated closure)
#
# ARCHITECTURE ROLE:
#   Manual operator runbook script complementing the automated,
#   non-closing label quarantine in .github/workflows/jules-pr-reconcile.yml.
#
# KEY ELEMENTS:
#   - PRIORITY_AUTOMERGE_PRS: #832, #835, #837, #852
#   - PR_862_MERGED_PRS: 38 open PR branches merged via PR #862
#   - MASTER_SUPERSEDED_PRS: 7 PRs superseded by master (3e306c5c)
#   - ensure_labels, disable_auto_merge, post_audit_comment_once,
#     triage_pr, main
#
# DEPENDENCIES:
#   - bash, jq, gh (authenticated GitHub CLI required for
#     --quarantine and --close; optional in --dry-run)
#
# DATA FLOW:
#   Input:
#     CLI mode (--dry-run | --quarantine | --close), optional --repo
#     and --offline flags, plus live PR metadata from `gh pr view`
#   Output:
#     Human-readable triage report; in mutating modes, disabled
#     autoMergeRequest, `superseded` + `do-not-merge` labels, one
#     idempotent audit comment, and (in --close) PR closure
#
# CHANGE NOTES:
#   - Default mode is --dry-run; GitHub state is never mutated
#     unless --quarantine (--apply) or --close is explicitly passed
#   - Already-closed or already-merged PRs are skipped cleanly
#   - Audit comments embed <!-- capewise-superseded-triage --> so
#     re-running the script never posts duplicate comments
#
# AI AGENT NOTES:
#   - Keep the 45-PR manifest aligned with the PR #862 audit
#   - Never make this script close PRs by default; closure must
#     always require an explicit --close flag from a maintainer
# ============================================================

set -euo pipefail

REPO="${REPO:-220631948/capewise}"
MODE="dry-run"
OFFLINE=false

readonly PR_862_MERGE_SHA="931aba631b20e4844de1645f9e69e70541fef0ea"
readonly MASTER_SUPERSEDED_SHA="3e306c5c"
readonly AUDIT_MARKER="<!-- capewise-superseded-triage -->"

# 4 confirmed dead PRs that retained active autoMergeRequest in the audit.
# These are always processed first to eliminate duplicate-merge risk immediately.
readonly -a PRIORITY_AUTOMERGE_PRS=(
  832
  835
  837
  852
)

# 38 open PR branches merged into master via PR #862 (931aba631b20e4844de1645f9e69e70541fef0ea).
readonly -a PR_862_MERGED_PRS=(
  668 675 683 687 697 698 724 729 750 769
  770 771 772 774 775 777 778 779 780 781
  782 783 784 785 786 787 788 789 791 792
  793 794 800 803 822 832 835 837
)

# 7 PRs superseded by newer commits on master (3e306c5c).
readonly -a MASTER_SUPERSEDED_PRS=(
  649 650 692 700 708 721 852
)

usage() {
  cat <<'EOF'
Usage: scripts/maintenance/triage-superseded-prs.sh [OPTIONS]

Inspect, quarantine, or close the 45 confirmed dead PRs (38 branches merged via
PR #862 plus 7 PRs superseded on master 3e306c5c). Always disables
autoMergeRequest first on #832, #835, #837, and #852.

Modes (mutually exclusive; default: --dry-run):
  --dry-run      Print the 45 confirmed dead PRs and highlight #832, #835, #837,
                 and #852 without mutating GitHub state (default)
  --quarantine   Ensure labels exist, disable autoMergeRequest (priority PRs
                 first), apply `superseded` + `do-not-merge`, and post one
                 idempotent audit comment while keeping PRs open
  --apply        Alias for --quarantine
  --close        Perform all --quarantine actions and close each still-open PR

Options:
  --repo OWNER/REPO   Target GitHub repository (default: 220631948/capewise)
  --offline           Skip live `gh` status lookups during --dry-run
  -h, --help          Show this help message and exit
EOF
}

die() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

is_in_array() {
  local needle="$1"
  shift
  local item
  for item in "$@"; do
    if [[ "$item" == "$needle" ]]; then
      return 0
    fi
  done
  return 1
}

reason_for_pr() {
  local pr="$1"
  if is_in_array "$pr" "${PR_862_MERGED_PRS[@]}"; then
    printf 'Merged via PR #862 (%s)' "$PR_862_MERGE_SHA"
  else
    printf 'Superseded by master (%s)' "$MASTER_SUPERSEDED_SHA"
  fi
}

comment_body_for_pr() {
  local pr="$1"
  local action_note="$2"
  if is_in_array "$pr" "${PR_862_MERGED_PRS[@]}"; then
    cat <<EOF
${AUDIT_MARKER}
This pull request was already incorporated into \`master\` via PR #862 (merge commit \`${PR_862_MERGE_SHA}\`).

- **Action taken:** ${action_note}
- **Labels applied:** \`superseded\`, \`do-not-merge\`
- **Auto-merge:** disabled (if previously enabled)
EOF
  else
    cat <<EOF
${AUDIT_MARKER}
This pull request has been superseded by newer commits on \`master\` (verified at \`${MASTER_SUPERSEDED_SHA}\`).

- **Action taken:** ${action_note}
- **Labels applied:** \`superseded\`, \`do-not-merge\`
- **Auto-merge:** disabled (if previously enabled)
EOF
  fi
}

require_gh_auth() {
  command -v gh >/dev/null 2>&1 || die "gh CLI is required for --${MODE}"
  command -v jq >/dev/null 2>&1 || die "jq is required for --${MODE}"
  if ! gh auth status >/dev/null 2>&1; then
    die "gh CLI is not authenticated. Run 'gh auth login' before using --${MODE}."
  fi
}

can_query_live_gh() {
  if [[ "$OFFLINE" == true ]]; then
    return 1
  fi
  command -v gh >/dev/null 2>&1 && command -v jq >/dev/null 2>&1 && gh auth status >/dev/null 2>&1
}

ensure_labels() {
  printf 'Ensuring repository labels exist in %s...\n' "$REPO"
  gh label create "superseded" \
    --repo "$REPO" \
    --color "cfd3d7" \
    --description "PR changes are already merged or superseded on master" \
    --force >/dev/null
  gh label create "do-not-merge" \
    --repo "$REPO" \
    --color "b60205" \
    --description "Blocks automated branch sync and auto-merge workflows" \
    --force >/dev/null
}

fetch_pr_meta() {
  local pr="$1"
  gh pr view "$pr" \
    --repo "$REPO" \
    --json number,state,title,autoMergeRequest,labels,comments \
    2>/dev/null || printf '{}'
}

disable_auto_merge_if_enabled() {
  local pr="$1"
  local meta="$2"
  local has_auto_merge
  has_auto_merge="$(printf '%s\n' "$meta" | jq -r '.autoMergeRequest != null' 2>/dev/null || echo "false")"
  if [[ "$has_auto_merge" == "true" ]]; then
    printf '  [auto-merge] PR #%s: disabling autoMergeRequest...\n' "$pr"
    gh pr merge "$pr" --repo "$REPO" --disable-auto >/dev/null
  else
    printf '  [auto-merge] PR #%s: autoMergeRequest already disabled\n' "$pr"
  fi
}

post_audit_comment_once() {
  local pr="$1"
  local meta="$2"
  local action_note="$3"
  local existing_count
  existing_count="$(printf '%s\n' "$meta" | jq -r --arg marker "$AUDIT_MARKER" '[.comments[]?.body | select(contains($marker))] | length' 2>/dev/null || echo "0")"
  if [[ "$existing_count" != "0" ]]; then
    printf '  [comment]    PR #%s: audit comment already present (skipping)\n' "$pr"
    return 0
  fi

  local body
  body="$(comment_body_for_pr "$pr" "$action_note")"
  printf '  [comment]    PR #%s: posting audit comment...\n' "$pr"
  gh pr comment "$pr" --repo "$REPO" --body "$body" >/dev/null
}

build_all_dead_prs() {
  local -a merged=()
  local pr
  for pr in "${PR_862_MERGED_PRS[@]}" "${MASTER_SUPERSEDED_PRS[@]}"; do
    merged+=("$pr")
  done
  printf '%s\n' "${merged[@]}" | sort -nu
}

run_dry_run() {
  local live=false
  if can_query_live_gh; then
    live=true
  fi

  local -a all_prs=()
  local pr
  while IFS= read -r pr; do
    [[ -n "$pr" ]] && all_prs+=("$pr")
  done < <(build_all_dead_prs)

  printf '============================================================\n'
  printf 'CapeWise Superseded PR Bulk Triage (DRY RUN — no mutations)\n'
  printf 'Repository: %s\n' "$REPO"
  printf 'Confirmed dead PRs: %d (38 merged via PR #862 + 7 superseded on master %s)\n' "${#all_prs[@]}" "$MASTER_SUPERSEDED_SHA"
  if [[ "$live" == true ]]; then
    printf 'Live GitHub lookup: enabled\n'
  else
    printf 'Live GitHub lookup: skipped (offline or unauthenticated gh; showing verified manifest)\n'
  fi
  printf '============================================================\n\n'

  printf 'Priority autoMergeRequest PRs (processed FIRST to stop duplicate merges):\n'
  for pr in "${PRIORITY_AUTOMERGE_PRS[@]}"; do
    local reason state auto_flag
    reason="$(reason_for_pr "$pr")"
    state="MANIFEST"
    auto_flag="PRIORITY-AUTOMERGE"
    if [[ "$live" == true ]]; then
      local meta
      meta="$(fetch_pr_meta "$pr")"
      state="$(printf '%s\n' "$meta" | jq -r '.state // "UNKNOWN"' 2>/dev/null || echo "UNKNOWN")"
      if [[ "$(printf '%s\n' "$meta" | jq -r '.autoMergeRequest != null' 2>/dev/null || echo "false")" == "true" ]]; then
        auto_flag="AUTO-MERGE-ENABLED"
      else
        auto_flag="auto-merge-off"
      fi
    fi
    printf '  [!] #%-4s | %-8s | %-18s | %s\n' "$pr" "$state" "$auto_flag" "$reason"
  done

  printf '\nAll %d confirmed dead PRs:\n' "${#all_prs[@]}"
  printf '%-6s | %-10s | %-18s | %s\n' "PR" "Priority" "State" "Superseding Source"
  printf '%-6s-+-%-10s-+-%-18s-+-%s\n' "------" "----------" "------------------" "----------------------------------------------------"

  for pr in "${all_prs[@]}"; do
    local priority="standard"
    if is_in_array "$pr" "${PRIORITY_AUTOMERGE_PRS[@]}"; then
      priority="AUTO-MERGE"
    fi

    local state="MANIFEST"
    if [[ "$live" == true ]]; then
      local meta
      meta="$(fetch_pr_meta "$pr")"
      state="$(printf '%s\n' "$meta" | jq -r '.state // "UNKNOWN"' 2>/dev/null || echo "UNKNOWN")"
    fi

    local reason
    reason="$(reason_for_pr "$pr")"
    printf '#%-5s | %-10s | %-18s | %s\n' "$pr" "$priority" "$state" "$reason"
  done

  printf '\nPlanned actions when run with --quarantine or --close:\n'
  printf '  1. Ensure labels `superseded` and `do-not-merge` exist in %s.\n' "$REPO"
  printf '  2. Disable autoMergeRequest first on priority PRs: #832, #835, #837, #852.\n'
  printf '  3. For each still-open PR among the %d dead PRs:\n' "${#all_prs[@]}"
  printf '     - Disable autoMergeRequest (if enabled)\n'
  printf '     - Apply labels `superseded` and `do-not-merge`\n'
  printf '     - Post one idempotent audit comment referencing PR #862 or master %s\n' "$MASTER_SUPERSEDED_SHA"
  printf '     - (--close only) Close the PR\n'
}

triage_single_pr() {
  local pr="$1"
  local action_note="$2"
  local meta state
  meta="$(fetch_pr_meta "$pr")"
  state="$(printf '%s\n' "$meta" | jq -r '.state // "UNKNOWN"' 2>/dev/null || echo "UNKNOWN")"

  if [[ "$state" != "OPEN" ]]; then
    printf 'PR #%s: state is %s — skipping mutation.\n' "$pr" "$state"
    return 0
  fi

  printf 'PR #%s: processing (%s)...\n' "$pr" "$(reason_for_pr "$pr")"
  disable_auto_merge_if_enabled "$pr" "$meta"

  printf '  [labels]     PR #%s: applying superseded,do-not-merge...\n' "$pr"
  gh pr edit "$pr" --repo "$REPO" --add-label "superseded,do-not-merge" >/dev/null

  post_audit_comment_once "$pr" "$meta" "$action_note"

  if [[ "$MODE" == "close" ]]; then
    printf '  [close]      PR #%s: closing pull request...\n' "$pr"
    gh pr close "$pr" --repo "$REPO" >/dev/null
  fi
}

run_apply() {
  require_gh_auth
  ensure_labels

  local action_note
  if [[ "$MODE" == "close" ]]; then
    action_note="Quarantined and closed by maintainer bulk triage"
  else
    action_note="Quarantined (labels applied, kept open for explicit maintainer closure)"
  fi

  printf '\n=== Phase 1: Priority autoMergeRequest PRs (#832, #835, #837, #852) ===\n'
  local pr
  for pr in "${PRIORITY_AUTOMERGE_PRS[@]}"; do
    triage_single_pr "$pr" "$action_note"
  done

  printf '\n=== Phase 2: Remaining confirmed dead PRs ===\n'
  while IFS= read -r pr; do
    [[ -z "$pr" ]] && continue
    if is_in_array "$pr" "${PRIORITY_AUTOMERGE_PRS[@]}"; then
      continue
    fi
    triage_single_pr "$pr" "$action_note"
  done < <(build_all_dead_prs)

  printf '\nCompleted bulk triage in --%s mode for %s.\n' "$MODE" "$REPO"
}

main() {
  local mode_set=false
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --dry-run)
        if [[ "$mode_set" == true && "$MODE" != "dry-run" ]]; then
          die "Cannot combine --dry-run with --${MODE}"
        fi
        MODE="dry-run"
        mode_set=true
        shift
        ;;
      --quarantine|--apply)
        if [[ "$mode_set" == true && "$MODE" != "quarantine" ]]; then
          die "Cannot combine $1 with --${MODE}"
        fi
        MODE="quarantine"
        mode_set=true
        shift
        ;;
      --close)
        if [[ "$mode_set" == true && "$MODE" != "close" ]]; then
          die "Cannot combine --close with --${MODE}"
        fi
        MODE="close"
        mode_set=true
        shift
        ;;
      --repo)
        [[ $# -ge 2 ]] || die "--repo requires an OWNER/REPO argument"
        REPO="$2"
        shift 2
        ;;
      --offline)
        OFFLINE=true
        shift
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        die "Unknown argument: $1 (run with --help for usage)"
        ;;
    esac
  done

  if [[ "$MODE" == "dry-run" ]]; then
    run_dry_run
  else
    run_apply
  fi
}

main "$@"
