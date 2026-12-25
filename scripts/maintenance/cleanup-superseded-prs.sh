#!/usr/bin/env bash
# ============================================================
# FILE: scripts/maintenance/cleanup-superseded-prs.sh
# PURPOSE:
#   Detects and closes open pull requests whose changes are already
#   merged into or superseded on the base branch (default: master),
#   using read-only Git plumbing without ever checking out or
#   executing PR branch code.
#
# RESPONSIBILITIES:
#   - Fetch origin/<base> and open PR refs (pull/<n>/head) into an
#     isolated temporary ref namespace without checking out PR code
#   - Identify superseded PRs via zero-diff (git diff --quiet
#     origin/<base>...<pr_ref>) or git patch-id --stable matching
#     against recent base branch history
#   - Support an explicit --pr-list allowlist for one-time or
#     maintainer-approved cleanup of confirmed dead PRs
#   - Disable autoMergeRequest first on matched PRs using
#     `gh pr merge --disable-auto`
#   - Post one idempotent audit comment citing the superseding commit
#     or PR, then close each matched PR without deleting branches
#   - Write a structured Markdown summary table to $GITHUB_STEP_SUMMARY
#     (when set) and stdout
#
# ARCHITECTURE ROLE:
#   Shared maintenance engine invoked both by the scheduled/manual
#   GitHub Actions workflow (.github/workflows/pr-superseded-cleanup.yml)
#   and locally by maintainers for dry-run audits or targeted cleanup.
#
# KEY ELEMENTS:
#   - git_fetch: ephemeral GH_TOKEN credential helper (respects
#     persist-credentials: false)
#   - build_master_patch_index: streams base history through
#     `git patch-id --stable`
#   - inspect_pr: classifies each PR (zero-diff, patch-id,
#     explicit-allowlist, active-diff, protected-label, already-closed)
#   - disable_automerge_phase & close_prs_phase: two-phase mutation
#   - write_summary: renders counts and Markdown audit table
#
# DEPENDENCIES:
#   - bash >= 4.0 (associative arrays), git, gh CLI, jq, awk
#   - Optional env: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_STEP_SUMMARY,
#     BASE_BRANCH
#
# DATA FLOW:
#   Input:
#     Open PR metadata from GitHub (`gh pr list` / `gh pr view`),
#     fetched Git objects for origin/<base> and pull/<n>/head
#   Output:
#     Auto-merge disabled, idempotent audit comments, closed PRs
#     (in live mode), and Markdown summary table on stdout and
#     $GITHUB_STEP_SUMMARY
#
# CHANGE NOTES:
#   - Never checks out PR code, never force-pushes, never rebases,
#     and never passes --delete-branch to `gh pr close`
#   - Re-running on an already-processed or already-closed PR posts
#     no duplicate comment and exits 0
#   - Skips PRs labeled `manual-review` or `do-not-close` during
#     automated sweeps
#
# AI AGENT NOTES:
#   - Keep `bash -n` and `shellcheck` clean on every edit
#   - Keep all Git inspection strictly read-only plumbing
# ============================================================

set -euo pipefail

# ---- defaults ----
BASE_BRANCH="${BASE_BRANCH:-master}"
REPO="${GITHUB_REPOSITORY:-}"
DRY_RUN=false
PR_LIST_RAW=""
HISTORY_COMMITS=500
MAX_PRS=100
SUPERSEDING_REF=""
SUMMARY_FILE="${GITHUB_STEP_SUMMARY:-}"
COMMENT_MARKER="<!-- superseded-pr-cleanup:v1 -->"
TEMP_REF_PREFIX="refs/pr-cleanup"

# ---- usage ----
usage() {
  cat <<'EOF'
Usage: scripts/maintenance/cleanup-superseded-prs.sh [options]

Detect and close superseded or already-merged PRs against origin/<base>
using read-only Git plumbing (never checks out or executes PR code).

Options:
  --dry-run                Preview candidates and summary without mutating GitHub
  --pr-list LIST           Comma- or space-separated PR numbers (e.g. "649,650,#832")
                           to process explicitly (allows closing confirmed dead PRs
                           that still carry follow-up diffs)
  --base BRANCH            Base branch to compare against (default: master)
  --repo OWNER/REPO        GitHub repository (default: $GITHUB_REPOSITORY or origin)
  --history-commits N      Number of base commits to index for patch-id matching
                           (default: 500)
  --limit N                Max open PRs to list in automated sweep (default: 100)
  --superseding-ref REF    Fallback superseding PR/commit label for --pr-list entries
  --summary-file PATH      Write Markdown summary table to PATH (default: $GITHUB_STEP_SUMMARY)
  -h, --help               Show this help message
EOF
}

log() {
  printf '[%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" >&2
}

die() {
  log "ERROR: $*"
  exit 1
}

# ---- parse args ----
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    --pr-list)
      [[ $# -ge 2 ]] || die "--pr-list requires an argument"
      PR_LIST_RAW="$2"
      shift 2
      ;;
    --base)
      [[ $# -ge 2 ]] || die "--base requires an argument"
      BASE_BRANCH="$2"
      shift 2
      ;;
    --repo)
      [[ $# -ge 2 ]] || die "--repo requires an argument"
      REPO="$2"
      shift 2
      ;;
    --history-commits)
      [[ $# -ge 2 ]] || die "--history-commits requires an argument"
      HISTORY_COMMITS="$2"
      shift 2
      ;;
    --limit)
      [[ $# -ge 2 ]] || die "--limit requires an argument"
      MAX_PRS="$2"
      shift 2
      ;;
    --superseding-ref)
      [[ $# -ge 2 ]] || die "--superseding-ref requires an argument"
      SUPERSEDING_REF="$2"
      shift 2
      ;;
    --summary-file)
      [[ $# -ge 2 ]] || die "--summary-file requires an argument"
      SUMMARY_FILE="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown option: $1 (see --help)"
      ;;
  esac
done

# Validate numeric options
[[ "$HISTORY_COMMITS" =~ ^[0-9]+$ ]] || die "--history-commits must be a non-negative integer"
[[ "$MAX_PRS" =~ ^[0-9]+$ && "$MAX_PRS" -gt 0 ]] || die "--limit must be a positive integer"

# ---- prerequisites ----
command -v git >/dev/null 2>&1 || die "git is required"
command -v gh >/dev/null 2>&1 || die "gh CLI is required"
command -v jq >/dev/null 2>&1 || die "jq is required"
command -v awk >/dev/null 2>&1 || die "awk is required"

git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "Must run inside a git repository"

# Derive OWNER/REPO from origin remote when not explicitly set
derive_repo() {
  local remote_url
  remote_url="$(git remote get-url origin 2>/dev/null || true)"
  if [[ "$remote_url" =~ github\.com[:/]([^/]+/[^/.]+)(\.git)?$ ]]; then
    printf '%s\n' "${BASH_REMATCH[1]}"
  fi
}

if [[ -z "$REPO" ]]; then
  REPO="$(derive_repo)"
fi
[[ -n "$REPO" ]] || die "Could not determine repository; pass --repo OWNER/REPO or set GITHUB_REPOSITORY"

# ---- ephemeral git fetch helper (supports persist-credentials: false) ----
ORIGIN_URL="$(git remote get-url origin 2>/dev/null || true)"
git_fetch() {
  if [[ -n "${GH_TOKEN:-}" && "$ORIGIN_URL" == https://github.com/* ]]; then
    # shellcheck disable=SC2016
    git -c 'credential.helper=!f() { printf "username=x-access-token\npassword=%s\n" "$GH_TOKEN"; }; f' \
      fetch --no-tags --quiet "$@"
  else
    git fetch --no-tags --quiet "$@"
  fi
}

# ---- cleanup temporary PR refs on exit ----
FETCHED_REFS=()
# shellcheck disable=SC2317
cleanup_refs() {
  local ref
  for ref in "${FETCHED_REFS[@]}"; do
    git update-ref -d "$ref" 2>/dev/null || true
  done
}
trap cleanup_refs EXIT

# ---- parse explicit --pr-list ----
EXPLICIT_PRS=()
declare -A EXPLICIT_PR_SET=()
if [[ -n "$PR_LIST_RAW" ]]; then
  # Normalize commas, semicolons, newlines, and whitespace into tokens
  normalized_list="$(printf '%s' "$PR_LIST_RAW" | tr ',;\r\n' '    ')"
  for token in $normalized_list; do
    cleaned="${token#\#}"
    [[ -n "$cleaned" ]] || continue
    [[ "$cleaned" =~ ^[0-9]+$ ]] || die "Invalid PR number in --pr-list: '$token'"
    if [[ -z "${EXPLICIT_PR_SET[$cleaned]+x}" ]]; then
      EXPLICIT_PR_SET["$cleaned"]=1
      EXPLICIT_PRS+=("$cleaned")
    fi
  done
fi

# ---- fetch base branch and build patch-id index ----
log "Fetching origin/${BASE_BRANCH} (read-only plumbing)..."
git_fetch origin "${BASE_BRANCH}:refs/remotes/origin/${BASE_BRANCH}" \
  || die "Failed to fetch origin/${BASE_BRANCH}"

BASE_REF="refs/remotes/origin/${BASE_BRANCH}"
BASE_SHORT_SHA="$(git rev-parse --short "$BASE_REF")"
log "Base ref ${BASE_REF} is at ${BASE_SHORT_SHA}"

declare -A MASTER_PATCH_IDS=()
build_master_patch_index() {
  local count=0
  local patch_id commit_sha
  if [[ "$HISTORY_COMMITS" -eq 0 ]]; then
    return 0
  fi
  log "Indexing patch IDs for last ${HISTORY_COMMITS} non-merge commits on origin/${BASE_BRANCH}..."
  while read -r patch_id commit_sha; do
    [[ -n "$patch_id" && -n "$commit_sha" ]] || continue
    # Keep the most recent commit SHA for each patch-id
    if [[ -z "${MASTER_PATCH_IDS[$patch_id]+x}" ]]; then
      MASTER_PATCH_IDS["$patch_id"]="$commit_sha"
      count=$((count + 1))
    fi
  done < <(
    git log --no-merges -n "$HISTORY_COMMITS" --format='commit %H' -p --no-ext-diff "$BASE_REF" \
      | git patch-id --stable
  )
  log "Indexed ${count} unique patch IDs from origin/${BASE_BRANCH}"
}

build_master_patch_index

# ---- helper: format superseding commit/PR reference ----
format_commit_ref() {
  local sha="$1"
  local short_sha subject
  short_sha="$(git rev-parse --short "$sha" 2>/dev/null || printf '%s' "${sha:0:8}")"
  subject="$(git log -1 --format=%s "$sha" 2>/dev/null || true)"
  if [[ "$subject" =~ \(#([0-9]+)\) ]]; then
    # shellcheck disable=SC2016
    printf 'PR #%s (`%s`)' "${BASH_REMATCH[1]}" "$short_sha"
  else
    # shellcheck disable=SC2016
    printf 'commit `%s`' "$short_sha"
  fi
}

# ---- helper: sanitize text for Markdown table cells ----
md_escape() {
  printf '%s' "$1" | tr '\r\n' '  ' | sed 's/|/\\|/g'
}

# ---- helper: load candidate PRs ----
PR_JSON_LINES=()
load_candidates() {
  local pr_num pr_json
  if [[ "${#EXPLICIT_PRS[@]}" -gt 0 ]]; then
    log "Loading ${#EXPLICIT_PRS[@]} explicitly listed PR(s) from ${REPO}..."
    for pr_num in "${EXPLICIT_PRS[@]}"; do
      pr_json=""
      if pr_json="$(gh pr view "$pr_num" \
        --repo "$REPO" \
        --json number,title,state,baseRefName,headRefName,headRefOid,labels,autoMergeRequest \
        2>/dev/null)"; then
        PR_JSON_LINES+=("$(printf '%s' "$pr_json" | jq -c '.')")
      else
        log "WARN: Could not fetch PR #${pr_num} from ${REPO}"
        PR_JSON_LINES+=("$(jq -nc --argjson n "$pr_num" '{number:$n,title:"(not found)",state:"NOT_FOUND",baseRefName:"",headRefName:"",headRefOid:"",labels:[],autoMergeRequest:null}')")
      fi
    done
  else
    log "Listing up to ${MAX_PRS} open PRs in ${REPO}..."
    local raw_list
    raw_list="$(gh pr list \
      --repo "$REPO" \
      --state open \
      --limit "$MAX_PRS" \
      --json number,title,state,baseRefName,headRefName,headRefOid,labels,autoMergeRequest)"
    while IFS= read -r line; do
      [[ -n "$line" ]] && PR_JSON_LINES+=("$line")
    done < <(printf '%s\n' "$raw_list" | jq -c '.[]')
  fi
}

load_candidates

# ---- inspection state ----
INSPECTED_COUNT=0
MATCHED_COUNT=0
CLOSED_COUNT=0
AUTO_MERGE_DISABLED_COUNT=0
SKIPPED_COUNT=0
ALREADY_CLOSED_COUNT=0
REVIEW_COUNT=0
ERROR_COUNT=0

# Matched PR records (ordered with autoMergeRequest PRs first during mutation)
MATCHED_AUTOMERGE_PRS=()
MATCHED_OTHER_PRS=()
declare -A PR_TITLE_MAP=()
declare -A PR_METHOD_MAP=()
declare -A PR_SUPERSEDED_BY_MAP=()
declare -A PR_AUTOMERGE_MAP=()
declare -A PR_ACTION_MAP=()

# Summary table rows (preserved in inspection order, updated after mutations)
ORDERED_PRS=()

inspect_pr() {
  local pr_json="$1"
  local pr_num pr_title pr_state base_ref has_automerge has_protected_label
  pr_num="$(printf '%s' "$pr_json" | jq -r '.number')"
  pr_title="$(printf '%s' "$pr_json" | jq -r '.title // ""' | cut -c1-72)"
  pr_state="$(printf '%s' "$pr_json" | jq -r '.state // "UNKNOWN"')"
  base_ref="$(printf '%s' "$pr_json" | jq -r '.baseRefName // ""')"
  has_automerge="$(printf '%s' "$pr_json" | jq -r 'if .autoMergeRequest != null then "true" else "false" end')"
  has_protected_label="$(printf '%s' "$pr_json" | jq -r 'if any(.labels[]?; .name == "manual-review" or .name == "do-not-close") then "true" else "false" end')"

  INSPECTED_COUNT=$((INSPECTED_COUNT + 1))
  ORDERED_PRS+=("$pr_num")
  PR_TITLE_MAP["$pr_num"]="$pr_title"
  PR_AUTOMERGE_MAP["$pr_num"]="$has_automerge"

  local is_explicit=false
  if [[ -n "${EXPLICIT_PR_SET[$pr_num]+x}" ]]; then
    is_explicit=true
  fi

  if [[ "$pr_state" == "NOT_FOUND" ]]; then
    PR_METHOD_MAP["$pr_num"]="not-found"
    PR_SUPERSEDED_BY_MAP["$pr_num"]="-"
    PR_ACTION_MAP["$pr_num"]="skipped (PR not found)"
    SKIPPED_COUNT=$((SKIPPED_COUNT + 1))
    return 0
  fi

  if [[ "$pr_state" != "OPEN" ]]; then
    PR_METHOD_MAP["$pr_num"]="already-closed"
    PR_SUPERSEDED_BY_MAP["$pr_num"]="-"
    PR_ACTION_MAP["$pr_num"]="already closed (${pr_state,,})"
    ALREADY_CLOSED_COUNT=$((ALREADY_CLOSED_COUNT + 1))
    return 0
  fi

  if [[ "$is_explicit" == false && "$base_ref" != "$BASE_BRANCH" ]]; then
    PR_METHOD_MAP["$pr_num"]="non-target-base"
    PR_SUPERSEDED_BY_MAP["$pr_num"]="-"
    PR_ACTION_MAP["$pr_num"]="skipped (base: ${base_ref})"
    SKIPPED_COUNT=$((SKIPPED_COUNT + 1))
    return 0
  fi

  if [[ "$is_explicit" == false && "$has_protected_label" == "true" ]]; then
    PR_METHOD_MAP["$pr_num"]="protected-label"
    PR_SUPERSEDED_BY_MAP["$pr_num"]="-"
    PR_ACTION_MAP["$pr_num"]="skipped (manual-review/do-not-close)"
    SKIPPED_COUNT=$((SKIPPED_COUNT + 1))
    return 0
  fi

  # Fetch PR head ref without checking out PR code
  local pr_ref="${TEMP_REF_PREFIX}/pull/${pr_num}"
  if ! git_fetch origin "+refs/pull/${pr_num}/head:${pr_ref}"; then
    if [[ "$is_explicit" == true ]]; then
      local fallback_ref="${SUPERSEDING_REF:-origin/${BASE_BRANCH} (\`${BASE_SHORT_SHA}\`)}"
      PR_METHOD_MAP["$pr_num"]="explicit-allowlist"
      PR_SUPERSEDED_BY_MAP["$pr_num"]="$fallback_ref"
      MATCHED_COUNT=$((MATCHED_COUNT + 1))
      if [[ "$has_automerge" == "true" ]]; then
        MATCHED_AUTOMERGE_PRS+=("$pr_num")
      else
        MATCHED_OTHER_PRS+=("$pr_num")
      fi
      return 0
    fi
    PR_METHOD_MAP["$pr_num"]="fetch-failed"
    PR_SUPERSEDED_BY_MAP["$pr_num"]="-"
    PR_ACTION_MAP["$pr_num"]="skipped (failed to fetch pull/${pr_num}/head)"
    SKIPPED_COUNT=$((SKIPPED_COUNT + 1))
    return 0
  fi
  FETCHED_REFS+=("$pr_ref")

  local detected_method=""
  local superseded_by=""

  # Detection 1: zero-diff against origin/<base>...<pr_ref>
  local diff_rc=0
  git diff --quiet "${BASE_REF}...${pr_ref}" 2>/dev/null || diff_rc=$?
  if [[ "$diff_rc" -eq 0 ]]; then
    detected_method="zero-diff"
    if git merge-base --is-ancestor "$pr_ref" "$BASE_REF" 2>/dev/null; then
      local merge_sha
      merge_sha="$(git log --ancestry-path --merges --reverse "${pr_ref}..${BASE_REF}" --format='%H' 2>/dev/null | head -n 1 || true)"
      if [[ -n "$merge_sha" ]]; then
        superseded_by="$(format_commit_ref "$merge_sha")"
      else
        local pr_sha
        pr_sha="$(git rev-parse "$pr_ref")"
        superseded_by="$(format_commit_ref "$pr_sha")"
      fi
    else
      superseded_by="origin/${BASE_BRANCH} (\`${BASE_SHORT_SHA}\`)"
    fi
  fi

  # Detection 2: patch-id matching on all non-merge commits in origin/<base>..<pr_ref>
  if [[ -z "$detected_method" && "$diff_rc" -eq 1 && "${#MASTER_PATCH_IDS[@]}" -gt 0 ]]; then
    local commit_sha patch_id
    local non_empty_commits=0
    local matched_commits=0
    local all_matched=true
    local last_master_sha=""

    while IFS= read -r commit_sha; do
      [[ -n "$commit_sha" ]] || continue
      patch_id="$(git show --format= --patch --no-ext-diff "$commit_sha" | git patch-id --stable | awk '{print $1}')"
      # Ignore empty commits (e.g. "re-run CI" empty commits)
      if [[ -z "$patch_id" ]]; then
        continue
      fi
      non_empty_commits=$((non_empty_commits + 1))
      if [[ -n "${MASTER_PATCH_IDS[$patch_id]+x}" ]]; then
        matched_commits=$((matched_commits + 1))
        last_master_sha="${MASTER_PATCH_IDS[$patch_id]}"
      else
        all_matched=false
        break
      fi
    done < <(git rev-list --no-merges "${BASE_REF}..${pr_ref}" 2>/dev/null || true)

    if [[ "$all_matched" == true && "$non_empty_commits" -gt 0 && "$matched_commits" -eq "$non_empty_commits" ]]; then
      detected_method="patch-id"
      superseded_by="$(format_commit_ref "$last_master_sha")"
    else
      # Fallback: check combined PR diff patch-id (catches squash-merged multi-commit PRs)
      local combined_pid
      combined_pid="$(git diff --no-ext-diff "${BASE_REF}...${pr_ref}" 2>/dev/null | git patch-id --stable | awk '{print $1}')"
      if [[ -n "$combined_pid" && -n "${MASTER_PATCH_IDS[$combined_pid]+x}" ]]; then
        detected_method="patch-id (squash)"
        superseded_by="$(format_commit_ref "${MASTER_PATCH_IDS[$combined_pid]}")"
      fi
    fi
  fi

  # Detection 3: explicit allowlist (--pr-list) for confirmed dead PRs with residual diffs
  if [[ -z "$detected_method" && "$is_explicit" == true ]]; then
    detected_method="explicit-allowlist"
    superseded_by="${SUPERSEDING_REF:-origin/${BASE_BRANCH} (\`${BASE_SHORT_SHA}\`)}"
  fi

  if [[ -n "$detected_method" ]]; then
    PR_METHOD_MAP["$pr_num"]="$detected_method"
    PR_SUPERSEDED_BY_MAP["$pr_num"]="$superseded_by"
    MATCHED_COUNT=$((MATCHED_COUNT + 1))
    if [[ "$has_automerge" == "true" ]]; then
      MATCHED_AUTOMERGE_PRS+=("$pr_num")
    else
      MATCHED_OTHER_PRS+=("$pr_num")
    fi
  else
    PR_METHOD_MAP["$pr_num"]="active-diff"
    PR_SUPERSEDED_BY_MAP["$pr_num"]="-"
    PR_ACTION_MAP["$pr_num"]="needs review (non-empty diff)"
    REVIEW_COUNT=$((REVIEW_COUNT + 1))
    SKIPPED_COUNT=$((SKIPPED_COUNT + 1))
  fi
}

for pr_json in "${PR_JSON_LINES[@]}"; do
  inspect_pr "$pr_json"
done

# ---- build ordered mutation queue (autoMergeRequest PRs first) ----
MUTATION_QUEUE=()
for pr_num in "${MATCHED_AUTOMERGE_PRS[@]}"; do
  MUTATION_QUEUE+=("$pr_num")
done
for pr_num in "${MATCHED_OTHER_PRS[@]}"; do
  MUTATION_QUEUE+=("$pr_num")
done

# ---- execute mutations (or dry-run annotations) ----
if [[ "$DRY_RUN" == true ]]; then
  for pr_num in "${MUTATION_QUEUE[@]}"; do
    if [[ "${PR_AUTOMERGE_MAP[$pr_num]}" == "true" ]]; then
      PR_ACTION_MAP["$pr_num"]="dry-run: would disable auto-merge, comment & close"
    else
      PR_ACTION_MAP["$pr_num"]="dry-run: would comment & close"
    fi
  done
else
  # Phase 1: Disable autoMergeRequest on every matched PR first
  declare -A AUTOMERGE_DISABLED_MAP=()
  for pr_num in "${MATCHED_AUTOMERGE_PRS[@]}"; do
    log "Disabling auto-merge on PR #${pr_num}..."
    if gh pr merge "$pr_num" --repo "$REPO" --disable-auto >/dev/null 2>&1; then
      AUTOMERGE_DISABLED_MAP["$pr_num"]=1
      AUTO_MERGE_DISABLED_COUNT=$((AUTO_MERGE_DISABLED_COUNT + 1))
    else
      log "WARN: Failed to disable auto-merge on PR #${pr_num} (continuing)"
      AUTOMERGE_DISABLED_MAP["$pr_num"]=0
    fi
  done

  # Phase 2: Post one idempotent audit comment and close each matched PR (without deleting branches)
  for pr_num in "${MUTATION_QUEUE[@]}"; do
    method="${PR_METHOD_MAP[$pr_num]}"
    superseded_by="${PR_SUPERSEDED_BY_MAP[$pr_num]}"

    # Idempotency check: skip posting duplicate audit comment if marker already present
    # shellcheck disable=SC2016
    existing_comments="$(gh pr view "$pr_num" \
      --repo "$REPO" \
      --json comments 2>/dev/null \
      | jq -r --arg marker "$COMMENT_MARKER" '[.comments[]?.body | select(contains($marker))] | length' \
      2>/dev/null || echo "0")"

    comment_status="commented"
    if [[ "$existing_comments" -gt 0 ]]; then
      log "Audit comment already present on PR #${pr_num}; skipping duplicate comment."
      comment_status="comment-exists"
    else
      audit_body="${COMMENT_MARKER}"$'\n'"Closing this pull request because its changes are already merged into or superseded on \`${BASE_BRANCH}\`."$'\n\n'"- **Detection method:** \`${method}\`"$'\n'"- **Superseded by:** ${superseded_by}"$'\n\n'"No branch was deleted by this cleanup. Reopen or apply the \`do-not-close\` / \`manual-review\` label if further work is needed."
      log "Posting audit comment on PR #${pr_num}..."
      if ! gh pr comment "$pr_num" --repo "$REPO" --body "$audit_body" >/dev/null 2>&1; then
        log "ERROR: Failed to comment on PR #${pr_num}"
        PR_ACTION_MAP["$pr_num"]="error (comment failed)"
        ERROR_COUNT=$((ERROR_COUNT + 1))
        continue
      fi
    fi

    log "Closing PR #${pr_num} (branch preserved)..."
    if gh pr close "$pr_num" --repo "$REPO" >/dev/null 2>&1; then
      CLOSED_COUNT=$((CLOSED_COUNT + 1))
      if [[ "${AUTOMERGE_DISABLED_MAP[$pr_num]:-0}" -eq 1 ]]; then
        PR_ACTION_MAP["$pr_num"]="auto-merge disabled, ${comment_status}, closed"
      else
        PR_ACTION_MAP["$pr_num"]="${comment_status}, closed"
      fi
    else
      log "ERROR: Failed to close PR #${pr_num}"
      PR_ACTION_MAP["$pr_num"]="error (close failed)"
      ERROR_COUNT=$((ERROR_COUNT + 1))
    fi
  done
fi

# ---- render summary ----
render_summary() {
  local mode_label="LIVE"
  [[ "$DRY_RUN" == true ]] && mode_label="DRY-RUN"

  printf '## Superseded PR Cleanup (%s) — %s\n\n' "$mode_label" "$(date -u '+%Y-%m-%d %H:%M UTC')"
  # shellcheck disable=SC2016
  printf -- '- **Repository:** `%s`\n' "$REPO"
  # shellcheck disable=SC2016
  printf -- '- **Base branch:** `%s` (`%s`)\n' "$BASE_BRANCH" "$BASE_SHORT_SHA"
  printf -- '- **Inspected:** %d\n' "$INSPECTED_COUNT"
  printf -- '- **Matched superseded:** %d\n' "$MATCHED_COUNT"
  printf -- '- **Closed:** %d\n' "$CLOSED_COUNT"
  printf -- '- **Auto-merge disabled:** %d\n' "$AUTO_MERGE_DISABLED_COUNT"
  printf -- '- **Skipped (active/protected/other):** %d (%d flagged for maintainer review)\n' "$SKIPPED_COUNT" "$REVIEW_COUNT"
  printf -- '- **Already closed:** %d\n' "$ALREADY_CLOSED_COUNT"
  printf -- '- **Errors:** %d\n\n' "$ERROR_COUNT"

  printf '| PR | Title | Detection | Superseded By | Auto-Merge | Action |\n'
  printf '|----|-------|-----------|---------------|------------|--------|\n'
  if [[ "${#ORDERED_PRS[@]}" -eq 0 ]]; then
    printf '| - | No candidate PRs found | - | - | - | - |\n'
  else
    local pr_num title method superseded automerge action
    for pr_num in "${ORDERED_PRS[@]}"; do
      title="$(md_escape "${PR_TITLE_MAP[$pr_num]}")"
      method="${PR_METHOD_MAP[$pr_num]}"
      superseded="${PR_SUPERSEDED_BY_MAP[$pr_num]}"
      automerge="${PR_AUTOMERGE_MAP[$pr_num]}"
      action="$(md_escape "${PR_ACTION_MAP[$pr_num]}")"
      # shellcheck disable=SC2016
      printf '| #%s | %s | `%s` | %s | %s | %s |\n' \
        "$pr_num" "$title" "$method" "$superseded" "$automerge" "$action"
    done
  fi
}

SUMMARY_CONTENT="$(render_summary)"
printf '%s\n' "$SUMMARY_CONTENT"
if [[ -n "$SUMMARY_FILE" ]]; then
  printf '%s\n' "$SUMMARY_CONTENT" >> "$SUMMARY_FILE"
fi

if [[ "$ERROR_COUNT" -gt 0 ]]; then
  exit 1
fi
exit 0
