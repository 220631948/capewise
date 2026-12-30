#!/usr/bin/env bash
# ============================================================
# FILE: .github/scripts/resolve-superseded-conflicts.sh
# PURPOSE:
#   Bare-Git superseded-conflict resolver for open PRs targeting
#   `master`. Verifies that a conflicting PR collides ONLY on an
#   allowlisted file whose PR-side diff is 100% a registered
#   superseded patch already landed on `origin/master`, then builds
#   and fast-forward-pushes a merge commit using pure bare-Git
#   plumbing (`merge-tree`, `read-tree`, `update-index`,
#   `write-tree`, `commit-tree`) without ever checking out PR code.
#
# RESPONSIBILITIES:
#   - Verify three fail-closed gates per PR:
#       1. Open, non-draft, same-repo, targeting base branch,
#          without `do-not-merge` or `no-autoupdate` labels
#       2. `git merge-tree --write-tree --name-only` reports ONLY
#          allowlisted file paths (starting with `vite.config.ts`)
#       3. `git diff -U0 <merge-base>..<headRefOid> -- <file>` has
#          100% of changed lines matching a registered superseded-
#          patch signature verified present on `origin/master`
#   - Construct the merge commit via bare-Git plumbing with
#     `-c core.hooksPath=/dev/null`, taking `origin/master`'s exact
#     blob for the superseded file while preserving all other PR
#     and master changes from the 3-way merge tree
#   - Push fast-forward only (never `--force`) strictly using the
#     minted GitHub App installation token (`APP_TOKEN`), failing
#     closed whenever `APP_TOKEN` is unavailable on HTTPS remotes
#   - Enforce bounded per-run batch size (`--max-batch`) and per-PR
#     error isolation
#   - Record resolved, eligible (dry-run), skipped multi-file,
#     skipped non-allowlisted, skipped signature-mismatch, and
#     error counts in `$GITHUB_STEP_SUMMARY` and optional JSON output
#
# DEPENDENCIES:
#   - bash, git (>= 2.38 for merge-tree --write-tree), jq, python3
#   - .github/scripts/verify-superseded-diff.py
#
# CHANGE NOTES:
#   - 2026-12-29: Created to clear single-file `vite.config.ts`
#     (`vite/preload-helper`) conflicts triggered by PR #1669
#     without weakening workflow security or executing PR code.
#
# AI AGENT NOTES:
#   - Never check out PR working trees or execute PR-contributed code.
#   - Never force-push or rewrite PR branch history.
#   - Never fall back to `GITHUB_TOKEN` for git push.
# ============================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERIFIER_SCRIPT="${SCRIPT_DIR}/verify-superseded-diff.py"

# Allowlisted files eligible for superseded-conflict resolution.
ALLOWLISTED_FILES=("vite.config.ts")

PRS_FILE=""
REPO="${REPO:-${GITHUB_REPOSITORY:-}}"
REMOTE_URL=""
BASE_REF="master"
MAX_BATCH=""
DRY_RUN="false"
SUMMARY_FILE="${GITHUB_STEP_SUMMARY:-}"
OUTPUT_JSON=""
AUTHOR_NAME="capewise-automation[bot]"
AUTHOR_EMAIL="capewise-automation[bot]@users.noreply.github.com"

usage() {
  cat <<'EOF'
Usage: resolve-superseded-conflicts.sh [options]
  --prs-file <path>       JSON array of PR objects (or "-" for stdin)
  --repo <owner/name>     GitHub repository (default: $REPO or $GITHUB_REPOSITORY)
  --remote-url <url>      Git remote URL (default: https://github.com/<repo>.git)
  --base-ref <ref>        Base branch name (default: master)
  --max-batch <n>         Max PRs to resolve per run (default: 25 live, 0=unlimited dry-run)
  --dry-run               Evaluate eligibility and report without pushing
  --summary-file <path>   Append Markdown summary (default: $GITHUB_STEP_SUMMARY)
  --output-json <path>    Write structured JSON report to file
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --prs-file)
      [[ $# -ge 2 ]] || { echo "ERROR: --prs-file requires a value" >&2; exit 2; }
      PRS_FILE="$2"
      shift 2
      ;;
    --repo)
      [[ $# -ge 2 ]] || { echo "ERROR: --repo requires a value" >&2; exit 2; }
      REPO="$2"
      shift 2
      ;;
    --remote-url)
      [[ $# -ge 2 ]] || { echo "ERROR: --remote-url requires a value" >&2; exit 2; }
      REMOTE_URL="$2"
      shift 2
      ;;
    --base-ref)
      [[ $# -ge 2 ]] || { echo "ERROR: --base-ref requires a value" >&2; exit 2; }
      BASE_REF="$2"
      shift 2
      ;;
    --max-batch)
      [[ $# -ge 2 ]] || { echo "ERROR: --max-batch requires a value" >&2; exit 2; }
      MAX_BATCH="$2"
      shift 2
      ;;
    --dry-run)
      DRY_RUN="true"
      shift
      ;;
    --summary-file)
      [[ $# -ge 2 ]] || { echo "ERROR: --summary-file requires a value" >&2; exit 2; }
      SUMMARY_FILE="$2"
      shift 2
      ;;
    --output-json)
      [[ $# -ge 2 ]] || { echo "ERROR: --output-json requires a value" >&2; exit 2; }
      OUTPUT_JSON="$2"
      shift 2
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ -z "$PRS_FILE" ]]; then
  echo "ERROR: --prs-file is required" >&2
  exit 2
fi

if [[ ! -r "$VERIFIER_SCRIPT" ]]; then
  echo "ERROR: Diff verifier script not readable: $VERIFIER_SCRIPT" >&2
  exit 2
fi

if [[ -z "$MAX_BATCH" ]]; then
  if [[ "$DRY_RUN" == "true" ]]; then
    MAX_BATCH="0"
  else
    MAX_BATCH="25"
  fi
fi

if ! [[ "$MAX_BATCH" =~ ^[0-9]+$ ]]; then
  echo "ERROR: --max-batch must be a non-negative integer (got '$MAX_BATCH')" >&2
  exit 2
fi

if [[ -z "$REMOTE_URL" ]]; then
  if [[ -z "$REPO" ]]; then
    echo "ERROR: --repo or --remote-url is required" >&2
    exit 2
  fi
  REMOTE_URL="https://github.com/${REPO}.git"
fi

is_https_remote="false"
if [[ "$REMOTE_URL" == https://* || "$REMOTE_URL" == http://* ]]; then
  is_https_remote="true"
fi

is_allowlisted_file() {
  local candidate="$1"
  local allowed
  for allowed in "${ALLOWLISTED_FILES[@]}"; do
    if [[ "$candidate" == "$allowed" ]]; then
      return 0
    fi
  done
  return 1
}

WORK_DIR="$(mktemp -d /tmp/superseded-resolver.XXXXXX)"
BARE_REPO="${WORK_DIR}/repo.git"
RESULTS_JSONL="${WORK_DIR}/results.jsonl"
INPUT_PRS_TMP="${WORK_DIR}/input-prs.json"
touch "$RESULTS_JSONL"
trap 'rm -rf "$WORK_DIR"' EXIT

if [[ "$PRS_FILE" == "-" ]]; then
  cat > "$INPUT_PRS_TMP"
else
  cp "$PRS_FILE" "$INPUT_PRS_TMP"
fi

if ! jq -e 'type == "array"' "$INPUT_PRS_TMP" >/dev/null 2>&1; then
  echo "ERROR: PRs input is not a valid JSON array" >&2
  exit 2
fi

TOTAL_INPUT=$(jq 'length' "$INPUT_PRS_TMP")

APP_TOKEN_VAL="${APP_TOKEN:-}"
FETCH_TOKEN_VAL="${FETCH_TOKEN:-${APP_TOKEN_VAL:-${GH_TOKEN:-}}}"

FETCH_AUTH_ARGS=()
PUSH_AUTH_ARGS=()
if [[ "$is_https_remote" == "true" ]]; then
  if [[ -n "$FETCH_TOKEN_VAL" ]]; then
    FETCH_AUTH_B64="$(printf 'x-access-token:%s' "$FETCH_TOKEN_VAL" | base64 | tr -d '\r\n')"
    FETCH_AUTH_ARGS=(-c "http.https://github.com/.extraheader=AUTHORIZATION: basic ${FETCH_AUTH_B64}")
  fi
  if [[ -n "$APP_TOKEN_VAL" ]]; then
    PUSH_AUTH_B64="$(printf 'x-access-token:%s' "$APP_TOKEN_VAL" | base64 | tr -d '\r\n')"
    PUSH_AUTH_ARGS=(-c "http.https://github.com/.extraheader=AUTHORIZATION: basic ${PUSH_AUTH_B64}")
  fi
fi

RESOLVED_COUNT=0
ELIGIBLE_DRY_RUN_COUNT=0
SKIPPED_INELIGIBLE_COUNT=0
SKIPPED_CLEAN_COUNT=0
SKIPPED_MULTI_FILE_COUNT=0
SKIPPED_NON_ALLOWLISTED_COUNT=0
SKIPPED_SIGNATURE_MISMATCH_COUNT=0
SKIPPED_MISSING_TOKEN_COUNT=0
SKIPPED_BATCH_LIMIT_COUNT=0
ERROR_COUNT=0

record_result() {
  local pr_num="$1"
  local head_ref="$2"
  local status="$3"
  local detail="$4"
  local conflict_count="${5:-0}"
  local conflict_files_json="${6:-[]}"
  local commit_sha="${7:-}"

  jq -nc \
    --argjson number "$pr_num" \
    --arg head_ref "$head_ref" \
    --arg status "$status" \
    --arg detail "$detail" \
    --argjson conflict_count "$conflict_count" \
    --argjson conflicting_files "$conflict_files_json" \
    --arg commit_sha "$commit_sha" \
    '{
      number: $number,
      head_ref: $head_ref,
      status: $status,
      detail: $detail,
      conflict_count: $conflict_count,
      conflicting_files: $conflicting_files,
      commit_sha: $commit_sha
    }' >> "$RESULTS_JSONL"
}

write_outputs() {
  local mode_label="Live"
  [[ "$DRY_RUN" == "true" ]] && mode_label="Dry-run"

  if [[ -n "$OUTPUT_JSON" ]]; then
    local results_array
    if [[ -s "$RESULTS_JSONL" ]]; then
      results_array=$(jq -s '.' "$RESULTS_JSONL")
    else
      results_array='[]'
    fi
    jq -n \
      --arg mode "$mode_label" \
      --argjson total_input "$TOTAL_INPUT" \
      --argjson resolved "$RESOLVED_COUNT" \
      --argjson eligible_dry_run "$ELIGIBLE_DRY_RUN_COUNT" \
      --argjson skipped_ineligible "$SKIPPED_INELIGIBLE_COUNT" \
      --argjson skipped_clean "$SKIPPED_CLEAN_COUNT" \
      --argjson skipped_multi_file "$SKIPPED_MULTI_FILE_COUNT" \
      --argjson skipped_non_allowlisted "$SKIPPED_NON_ALLOWLISTED_COUNT" \
      --argjson skipped_signature_mismatch "$SKIPPED_SIGNATURE_MISMATCH_COUNT" \
      --argjson skipped_missing_token "$SKIPPED_MISSING_TOKEN_COUNT" \
      --argjson skipped_batch_limit "$SKIPPED_BATCH_LIMIT_COUNT" \
      --argjson errors "$ERROR_COUNT" \
      --argjson results "$results_array" \
      '{
        mode: $mode,
        counts: {
          total_input: $total_input,
          resolved: $resolved,
          eligible_dry_run: $eligible_dry_run,
          skipped_ineligible: $skipped_ineligible,
          skipped_clean: $skipped_clean,
          skipped_multi_file: $skipped_multi_file,
          skipped_non_allowlisted: $skipped_non_allowlisted,
          skipped_signature_mismatch: $skipped_signature_mismatch,
          skipped_missing_token: $skipped_missing_token,
          skipped_batch_limit: $skipped_batch_limit,
          errors: $errors
        },
        results: $results
      }' > "$OUTPUT_JSON"
  fi

  if [[ -n "$SUMMARY_FILE" ]]; then
    {
      echo ""
      echo "### Superseded Conflict Resolver (${mode_label})"
      echo ""
      if [[ "$DRY_RUN" != "true" && "$is_https_remote" == "true" && -z "$APP_TOKEN_VAL" ]]; then
        echo "> ⚠️ **Fail-closed:** GitHub App installation token (\`APP_TOKEN\`) is unavailable. Zero conflict resolution pushes were performed."
        echo ""
      fi
      if [[ "$TOTAL_INPUT" -eq 0 ]]; then
        echo "No conflicting PR candidates queued for superseded-conflict resolution."
      else
        echo "| PR | Branch | Outcome | Details |"
        echo "|----|--------|---------|---------|"
        if [[ -s "$RESULTS_JSONL" ]]; then
          while IFS= read -r row; do
            local r_pr r_branch r_status r_detail safe_branch safe_detail
            r_pr=$(printf '%s\n' "$row" | jq -r '.number')
            r_branch=$(printf '%s\n' "$row" | jq -r '.head_ref')
            r_status=$(printf '%s\n' "$row" | jq -r '.status')
            r_detail=$(printf '%s\n' "$row" | jq -r '.detail')
            safe_branch=$(printf '%s' "$r_branch" | tr -d '`\r\n|' | cut -c1-80)
            safe_detail=$(printf '%s' "$r_detail" | tr -d '\r\n|' | cut -c1-140)
            echo "| #${r_pr} | \`${safe_branch}\` | ${r_status} | ${safe_detail} |"
          done < "$RESULTS_JSONL"
        fi
        echo ""
        echo "- Resolved & pushed: ${RESOLVED_COUNT}"
        echo "- Eligible (dry-run): ${ELIGIBLE_DRY_RUN_COUNT}"
        echo "- Skipped (multi-file conflict): ${SKIPPED_MULTI_FILE_COUNT}"
        echo "- Skipped (non-allowlisted file): ${SKIPPED_NON_ALLOWLISTED_COUNT}"
        echo "- Skipped (signature mismatch): ${SKIPPED_SIGNATURE_MISMATCH_COUNT}"
        echo "- Skipped (ineligible PR metadata): ${SKIPPED_INELIGIBLE_COUNT}"
        echo "- Skipped (already clean): ${SKIPPED_CLEAN_COUNT}"
        echo "- Skipped (batch limit reached): ${SKIPPED_BATCH_LIMIT_COUNT}"
        echo "- Skipped (missing App token): ${SKIPPED_MISSING_TOKEN_COUNT}"
        echo "- Per-PR errors: ${ERROR_COUNT}"
      fi
    } >> "$SUMMARY_FILE"
  fi
}

if [[ "$TOTAL_INPUT" -eq 0 ]]; then
  echo "No conflicting PR candidates to inspect."
  write_outputs
  exit 0
fi

# Fail closed before any remote push if live mode over HTTPS lacks APP_TOKEN.
CAN_PUSH="true"
if [[ "$DRY_RUN" == "true" ]]; then
  CAN_PUSH="false"
elif [[ "$is_https_remote" == "true" && -z "$APP_TOKEN_VAL" ]]; then
  echo "::warning::APP_TOKEN is unavailable; failing closed and skipping all superseded-conflict pushes."
  CAN_PUSH="false"
fi

# Initialize bare repository with hooks disabled: PR code is never checked out or executed.
git -c core.hooksPath=/dev/null init --bare --quiet "$BARE_REPO"

if ! git -C "$BARE_REPO" \
  -c core.hooksPath=/dev/null \
  "${FETCH_AUTH_ARGS[@]}" \
  fetch --quiet --no-tags "$REMOTE_URL" \
  "+refs/heads/${BASE_REF}:refs/remotes/origin/${BASE_REF}"; then
  echo "::error::Failed to fetch base branch '${BASE_REF}' from remote." >&2
  exit 1
fi

MASTER_SHA=$(git -C "$BARE_REPO" -c core.hooksPath=/dev/null rev-parse "refs/remotes/origin/${BASE_REF}")

# Cache master blobs for allowlisted files once.
MASTER_BLOBS_DIR="${WORK_DIR}/master-blobs"
mkdir -p "$MASTER_BLOBS_DIR"
for allowed_file in "${ALLOWLISTED_FILES[@]}"; do
  safe_key="${allowed_file//\//__}"
  if git -C "$BARE_REPO" -c core.hooksPath=/dev/null cat-file -e "${MASTER_SHA}:${allowed_file}" 2>/dev/null; then
    git -C "$BARE_REPO" -c core.hooksPath=/dev/null show "${MASTER_SHA}:${allowed_file}" > "${MASTER_BLOBS_DIR}/${safe_key}"
  fi
done

process_pr() {
  local pr_json="$1"

  local pr_num pr_state base_ref head_ref head_sha is_draft is_cross_repo mergeable merge_state
  pr_num=$(printf '%s\n' "$pr_json" | jq -r '.number')
  pr_state=$(printf '%s\n' "$pr_json" | jq -r '.state // "UNKNOWN"')
  base_ref=$(printf '%s\n' "$pr_json" | jq -r '.baseRefName // ""')
  head_ref=$(printf '%s\n' "$pr_json" | jq -r '.headRefName // ""')
  head_sha=$(printf '%s\n' "$pr_json" | jq -r '.headRefOid // ""')
  is_draft=$(printf '%s\n' "$pr_json" | jq -r 'if .isDraft == false then "false" else "true" end')
  is_cross_repo=$(printf '%s\n' "$pr_json" | jq -r 'if .isCrossRepository == false then "false" else "true" end')
  mergeable=$(printf '%s\n' "$pr_json" | jq -r '.mergeable // "UNKNOWN"')
  merge_state=$(printf '%s\n' "$pr_json" | jq -r '.mergeStateStatus // "UNKNOWN"')

  # Gate 1: PR metadata eligibility (fail closed).
  if [[ "$pr_state" != "OPEN" || "$base_ref" != "$BASE_REF" ]]; then
    SKIPPED_INELIGIBLE_COUNT=$((SKIPPED_INELIGIBLE_COUNT + 1))
    record_result "$pr_num" "$head_ref" "skipped_ineligible" "state=${pr_state}, base=${base_ref}"
    return 0
  fi
  if [[ "$is_draft" != "false" ]]; then
    SKIPPED_INELIGIBLE_COUNT=$((SKIPPED_INELIGIBLE_COUNT + 1))
    record_result "$pr_num" "$head_ref" "skipped_ineligible" "draft PR"
    return 0
  fi
  if [[ "$is_cross_repo" != "false" ]]; then
    SKIPPED_INELIGIBLE_COUNT=$((SKIPPED_INELIGIBLE_COUNT + 1))
    record_result "$pr_num" "$head_ref" "skipped_ineligible" "cross-repository fork PR"
    return 0
  fi
  if printf '%s\n' "$pr_json" | jq -e 'any(.labels[]?; .name == "do-not-merge" or .name == "no-autoupdate")' >/dev/null 2>&1; then
    SKIPPED_INELIGIBLE_COUNT=$((SKIPPED_INELIGIBLE_COUNT + 1))
    record_result "$pr_num" "$head_ref" "skipped_ineligible" "opt-out label (do-not-merge / no-autoupdate)"
    return 0
  fi
  if [[ "$mergeable" != "CONFLICTING" && "$merge_state" != "DIRTY" ]]; then
    SKIPPED_INELIGIBLE_COUNT=$((SKIPPED_INELIGIBLE_COUNT + 1))
    record_result "$pr_num" "$head_ref" "skipped_ineligible" "not conflicting (mergeable=${mergeable}, mergeStateStatus=${merge_state})"
    return 0
  fi
  if [[ -z "$head_ref" || "$head_ref" == -* || "$head_ref" == *".."* || "$head_ref" =~ [[:space:]] ]]; then
    SKIPPED_INELIGIBLE_COUNT=$((SKIPPED_INELIGIBLE_COUNT + 1))
    record_result "$pr_num" "$head_ref" "skipped_ineligible" "invalid headRefName"
    return 0
  fi
  if ! [[ "$head_sha" =~ ^[0-9a-f]{40}$ ]]; then
    SKIPPED_INELIGIBLE_COUNT=$((SKIPPED_INELIGIBLE_COUNT + 1))
    record_result "$pr_num" "$head_ref" "skipped_ineligible" "invalid headRefOid"
    return 0
  fi

  # Enforce bounded batch limit in live mode (or when explicitly set > 0).
  if [[ "$MAX_BATCH" -gt 0 ]]; then
    local processed_hits="$RESOLVED_COUNT"
    [[ "$DRY_RUN" == "true" ]] && processed_hits="$ELIGIBLE_DRY_RUN_COUNT"
    if [[ "$processed_hits" -ge "$MAX_BATCH" ]]; then
      SKIPPED_BATCH_LIMIT_COUNT=$((SKIPPED_BATCH_LIMIT_COUNT + 1))
      record_result "$pr_num" "$head_ref" "skipped_batch_limit" "per-run batch limit (${MAX_BATCH}) reached"
      return 0
    fi
  fi

  # Fetch PR branch ref into bare repo (prefer refs/heads/<head_ref> for same-repo PRs,
  # fall back to refs/pull/<pr_num>/head).
  local pr_local_ref="refs/remotes/origin/pr-${pr_num}"
  if ! git -C "$BARE_REPO" \
    -c core.hooksPath=/dev/null \
    "${FETCH_AUTH_ARGS[@]}" \
    fetch --quiet --no-tags "$REMOTE_URL" \
    "+refs/heads/${head_ref}:${pr_local_ref}" 2>/dev/null; then
    if ! git -C "$BARE_REPO" \
      -c core.hooksPath=/dev/null \
      "${FETCH_AUTH_ARGS[@]}" \
      fetch --quiet --no-tags "$REMOTE_URL" \
      "+refs/pull/${pr_num}/head:${pr_local_ref}" 2>/dev/null; then
      echo "::warning::PR #${pr_num}: failed to fetch branch ref '${head_ref}'."
      ERROR_COUNT=$((ERROR_COUNT + 1))
      record_result "$pr_num" "$head_ref" "error" "failed to fetch PR ref"
      return 0
    fi
  fi

  local fetched_sha
  fetched_sha=$(git -C "$BARE_REPO" -c core.hooksPath=/dev/null rev-parse "$pr_local_ref")
  if [[ "$fetched_sha" != "$head_sha" ]]; then
    echo "::warning::PR #${pr_num}: head SHA moved (${head_sha:0:8} -> ${fetched_sha:0:8}); skipping to avoid stale merge."
    ERROR_COUNT=$((ERROR_COUNT + 1))
    record_result "$pr_num" "$head_ref" "error" "head SHA changed during fetch (TOCTOU guard)"
    return 0
  fi

  # Gate 2: Inspect merge-tree conflicts (bare-Git, no checkout).
  local merge_out merge_rc=0
  set +e
  merge_out=$(git -C "$BARE_REPO" \
    -c core.hooksPath=/dev/null \
    merge-tree --write-tree --name-only --no-messages \
    "$fetched_sha" "$MASTER_SHA" 2>/dev/null)
  merge_rc=$?
  set -e

  if [[ "$merge_rc" -eq 0 ]]; then
    SKIPPED_CLEAN_COUNT=$((SKIPPED_CLEAN_COUNT + 1))
    record_result "$pr_num" "$head_ref" "skipped_clean" "merge-tree reported zero conflicts"
    return 0
  elif [[ "$merge_rc" -gt 1 ]]; then
    echo "::warning::PR #${pr_num}: git merge-tree exited with status ${merge_rc}."
    ERROR_COUNT=$((ERROR_COUNT + 1))
    record_result "$pr_num" "$head_ref" "error" "git merge-tree failed (exit ${merge_rc})"
    return 0
  fi

  local conflict_tree_oid conflict_files conflict_count conflict_files_json
  conflict_tree_oid=$(printf '%s\n' "$merge_out" | head -n 1)
  conflict_files=$(printf '%s\n' "$merge_out" | tail -n +2 | sed '/^$/d' | sort -u)
  conflict_count=$(printf '%s\n' "$conflict_files" | sed '/^$/d' | wc -l | tr -d ' ')
  conflict_files_json=$(printf '%s\n' "$conflict_files" | sed '/^$/d' | jq -R . | jq -s .)

  if [[ "$conflict_count" -eq 0 ]]; then
    ERROR_COUNT=$((ERROR_COUNT + 1))
    record_result "$pr_num" "$head_ref" "error" "merge-tree exited 1 with empty conflict list"
    return 0
  fi

  local non_allowlisted_files=()
  local allowlisted_hits=()
  local f
  while IFS= read -r f; do
    [[ -z "$f" ]] && continue
    if is_allowlisted_file "$f"; then
      allowlisted_hits+=("$f")
    else
      non_allowlisted_files+=("$f")
    fi
  done <<< "$conflict_files"

  if [[ ${#non_allowlisted_files[@]} -gt 0 ]]; then
    local sample_others
    sample_others=$(printf '%s, ' "${non_allowlisted_files[@]:0:3}")
    sample_others="${sample_others%, }"
    if [[ ${#allowlisted_hits[@]} -gt 0 || "$conflict_count" -gt 1 ]]; then
      SKIPPED_MULTI_FILE_COUNT=$((SKIPPED_MULTI_FILE_COUNT + 1))
      record_result "$pr_num" "$head_ref" "skipped_multi_file" \
        "${conflict_count} conflicting files (includes ${sample_others})" \
        "$conflict_count" "$conflict_files_json"
    else
      SKIPPED_NON_ALLOWLISTED_COUNT=$((SKIPPED_NON_ALLOWLISTED_COUNT + 1))
      record_result "$pr_num" "$head_ref" "skipped_non_allowlisted" \
        "non-allowlisted conflict: ${sample_others}" \
        "$conflict_count" "$conflict_files_json"
    fi
    return 0
  fi

  # Gate 3: Verify 100% of changed lines in git diff <merge-base>..<headRefOid> -- <file>
  # match a registered superseded-patch signature already on origin/master.
  local merge_base
  if ! merge_base=$(git -C "$BARE_REPO" -c core.hooksPath=/dev/null merge-base "$MASTER_SHA" "$fetched_sha" 2>/dev/null); then
    echo "::warning::PR #${pr_num}: failed to compute merge-base with ${BASE_REF}."
    ERROR_COUNT=$((ERROR_COUNT + 1))
    record_result "$pr_num" "$head_ref" "error" "merge-base lookup failed" "$conflict_count" "$conflict_files_json"
    return 0
  fi

  local diff_file="${WORK_DIR}/pr-${pr_num}.diff"
  for f in "${allowlisted_hits[@]}"; do
    local safe_key="${f//\//__}"
    local master_blob_file="${MASTER_BLOBS_DIR}/${safe_key}"
    if [[ ! -f "$master_blob_file" ]]; then
      SKIPPED_SIGNATURE_MISMATCH_COUNT=$((SKIPPED_SIGNATURE_MISMATCH_COUNT + 1))
      record_result "$pr_num" "$head_ref" "skipped_signature_mismatch" \
        "origin/${BASE_REF} missing ${f}" "$conflict_count" "$conflict_files_json"
      return 0
    fi

    git -C "$BARE_REPO" -c core.hooksPath=/dev/null \
      diff --unified=0 "${merge_base}..${fetched_sha}" -- "$f" > "$diff_file"

    local verify_out verify_rc=0
    set +e
    verify_out=$(python3 "$VERIFIER_SCRIPT" --file "$f" --master-file "$master_blob_file" --diff-file "$diff_file" 2>&1)
    verify_rc=$?
    set -e

    if [[ "$verify_rc" -ne 0 ]]; then
      echo "PR #${pr_num}: rejected by diff signature verifier (${f}): ${verify_out}"
      SKIPPED_SIGNATURE_MISMATCH_COUNT=$((SKIPPED_SIGNATURE_MISMATCH_COUNT + 1))
      record_result "$pr_num" "$head_ref" "skipped_signature_mismatch" \
        "${f}: ${verify_out}" "$conflict_count" "$conflict_files_json"
      return 0
    fi
  done

  # All 3 gates passed!
  if [[ "$DRY_RUN" == "true" ]]; then
    ELIGIBLE_DRY_RUN_COUNT=$((ELIGIBLE_DRY_RUN_COUNT + 1))
    echo "PR #${pr_num}: ELIGIBLE (dry-run) for superseded resolution (${allowlisted_hits[*]})."
    record_result "$pr_num" "$head_ref" "eligible_dry_run" \
      "verified superseded conflict (${allowlisted_hits[*]})" "$conflict_count" "$conflict_files_json"
    return 0
  fi

  if [[ "$CAN_PUSH" != "true" ]]; then
    SKIPPED_MISSING_TOKEN_COUNT=$((SKIPPED_MISSING_TOKEN_COUNT + 1))
    record_result "$pr_num" "$head_ref" "skipped_missing_token" \
      "verified eligible (${allowlisted_hits[*]}) but APP_TOKEN unavailable (fail-closed)" \
      "$conflict_count" "$conflict_files_json"
    return 0
  fi

  # Build resolved merge commit using pure bare-Git plumbing.
  local tmp_index="${WORK_DIR}/index-${pr_num}"
  rm -f "$tmp_index"

  GIT_INDEX_FILE="$tmp_index" git -C "$BARE_REPO" -c core.hooksPath=/dev/null read-tree "$conflict_tree_oid"

  for f in "${allowlisted_hits[@]}"; do
    local ls_line file_mode file_type file_oid
    ls_line=$(git -C "$BARE_REPO" -c core.hooksPath=/dev/null ls-tree "$MASTER_SHA" -- "$f")
    file_mode=$(printf '%s\n' "$ls_line" | awk '{print $1}')
    file_type=$(printf '%s\n' "$ls_line" | awk '{print $2}')
    file_oid=$(printf '%s\n' "$ls_line" | awk '{print $3}')

    if [[ "$file_type" != "blob" || ! "$file_oid" =~ ^[0-9a-f]{40}$ || ( "$file_mode" != "100644" && "$file_mode" != "100755" ) ]]; then
      echo "::warning::PR #${pr_num}: invalid master ls-tree entry for ${f}: ${ls_line}"
      ERROR_COUNT=$((ERROR_COUNT + 1))
      record_result "$pr_num" "$head_ref" "error" "invalid master blob metadata for ${f}" "$conflict_count" "$conflict_files_json"
      return 0
    fi

    GIT_INDEX_FILE="$tmp_index" git -C "$BARE_REPO" -c core.hooksPath=/dev/null \
      update-index --cacheinfo "${file_mode},${file_oid},${f}"
  done

  local resolved_tree
  resolved_tree=$(GIT_INDEX_FILE="$tmp_index" git -C "$BARE_REPO" -c core.hooksPath=/dev/null write-tree)
  rm -f "$tmp_index"

  # Defense-in-depth: confirm resolved allowlisted file(s) contain no conflict markers.
  for f in "${allowlisted_hits[@]}"; do
    if git -C "$BARE_REPO" -c core.hooksPath=/dev/null show "${resolved_tree}:${f}" | grep -qE '^(<<<<<<< |=======$|>>>>>>> )'; then
      echo "::warning::PR #${pr_num}: conflict markers detected in resolved ${f}; aborting push."
      ERROR_COUNT=$((ERROR_COUNT + 1))
      record_result "$pr_num" "$head_ref" "error" "conflict markers remained in ${f}" "$conflict_count" "$conflict_files_json"
      return 0
    fi
  done

  local files_label
  files_label=$(printf '%s, ' "${allowlisted_hits[@]}")
  files_label="${files_label%, }"

  local commit_msg merge_commit
  commit_msg=$(printf "Merge branch '%s' into %s\n\nAutomatically resolved verified superseded conflict in %s using origin/%s blob via bare-Git plumbing." \
    "$BASE_REF" "$head_ref" "$files_label" "$BASE_REF")

  merge_commit=$(
    GIT_AUTHOR_NAME="$AUTHOR_NAME" \
    GIT_AUTHOR_EMAIL="$AUTHOR_EMAIL" \
    GIT_COMMITTER_NAME="$AUTHOR_NAME" \
    GIT_COMMITTER_EMAIL="$AUTHOR_EMAIL" \
    git -C "$BARE_REPO" -c core.hooksPath=/dev/null \
      commit-tree "$resolved_tree" \
      -p "$fetched_sha" \
      -p "$MASTER_SHA" \
      -m "$commit_msg"
  )

  # Fast-forward-only push (no `+` refspec, no `--force`) using GitHub App token.
  local push_out push_rc=0
  set +e
  push_out=$(git -C "$BARE_REPO" \
    -c core.hooksPath=/dev/null \
    "${PUSH_AUTH_ARGS[@]}" \
    push --quiet "$REMOTE_URL" "${merge_commit}:refs/heads/${head_ref}" 2>&1)
  push_rc=$?
  set -e

  if [[ "$push_rc" -eq 0 ]]; then
    RESOLVED_COUNT=$((RESOLVED_COUNT + 1))
    echo "PR #${pr_num}: resolved superseded conflict (${files_label}) and pushed ${merge_commit:0:8}."
    record_result "$pr_num" "$head_ref" "resolved" \
      "merged ${BASE_REF} (${merge_commit:0:8}), resolved ${files_label}" \
      "$conflict_count" "$conflict_files_json" "$merge_commit"
  else
    echo "::warning::PR #${pr_num}: fast-forward push failed: ${push_out}"
    ERROR_COUNT=$((ERROR_COUNT + 1))
    record_result "$pr_num" "$head_ref" "error" \
      "push failed (fast-forward only)" "$conflict_count" "$conflict_files_json"
  fi
}

while IFS= read -r pr; do
  [[ -z "$pr" ]] && continue
  # Per-PR error isolation: one failing PR must never abort the remaining queue.
  if ! process_pr "$pr"; then
    pr_num_fallback=$(printf '%s\n' "$pr" | jq -r '.number // 0' 2>/dev/null || echo "0")
    head_ref_fallback=$(printf '%s\n' "$pr" | jq -r '.headRefName // "unknown"' 2>/dev/null || echo "unknown")
    echo "::warning::PR #${pr_num_fallback}: unexpected error during superseded conflict resolution."
    ERROR_COUNT=$((ERROR_COUNT + 1))
    record_result "$pr_num_fallback" "$head_ref_fallback" "error" "unexpected resolver error"
  fi
done < <(jq -c '.[]' "$INPUT_PRS_TMP")

write_outputs
exit 0
