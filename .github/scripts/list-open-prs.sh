#!/usr/bin/env bash
# ============================================================
# FILE: .github/scripts/list-open-prs.sh
# PURPOSE:
#   Enumerate all open pull requests for a repository using
#   cursor-paginated GitHub GraphQL queries in bounded batches
#   (default 20 PRs per page) with exponential backoff retries
#   for transient HTTP 502/503/504 errors.
#
# RESPONSIBILITIES:
#   - Paginate through all open PRs past GitHub CLI's 100-PR
#     unpaginated limit using explicit GraphQL endCursor loops
#   - Support optional expensive fields (--include-merge-state,
#     --include-auto-merge, --include-changed-files) so callers
#     only request fields they need
#   - Retry transient HTTP 502, 503, and 504 errors per page
#     with exponential backoff (up to 4 attempts by default)
#   - Fail closed with a clear diagnostic message on stderr and
#     non-zero exit status on exhausted retries or API errors
#   - Emit a compact JSON array to stdout matching `gh pr list
#     --json` field shapes (including flattened `.labels` array)
#
# EXIT CODES:
#   - 0: Successfully fetched all pages and printed JSON array
#   - 1: GraphQL/HTTP error or exhausted retries
#   - 2: Usage or argument validation error
#
# DEPENDENCIES:
#   - bash, gh (GitHub CLI), jq
#
# CHANGE NOTES:
#   - 2026-12-27: created to replace unpaginated `gh pr list --limit 100`
#     calls in auto-rebase-and-merge.yml and jules-pr-reconcile.yml,
#     eliminating GraphQL HTTP 502 crashes and 100-PR truncation.
# ============================================================

set -euo pipefail

REPO=""
BASE_BRANCH=""
PAGE_SIZE=20
MAX_ATTEMPTS=4
INCLUDE_MERGE_STATE=false
INCLUDE_AUTO_MERGE=false
INCLUDE_CHANGED_FILES=false
STATS_FILE=""
BACKOFF_BASE="${LIST_OPEN_PRS_BACKOFF_BASE:-2}"

usage() {
  cat >&2 <<'EOF'
Usage: list-open-prs.sh --repo OWNER/REPO [options]

Options:
  --repo OWNER/REPO         Required. GitHub repository in owner/repo format.
  --base BRANCH             Optional. Filter open PRs by base branch name.
  --page-size N             Optional. PRs per GraphQL page (1..100, default: 20).
  --max-attempts N          Optional. Max attempts per page on 502/503/504 (1..10, default: 4).
  --include-merge-state     Optional. Request mergeStateStatus in GraphQL query.
  --include-auto-merge      Optional. Request autoMergeRequest in GraphQL query.
  --include-changed-files   Optional. Request changedFiles in GraphQL query.
  --stats-file PATH         Optional. Write JSON fetch stats to PATH.
  -h, --help                Show this help message.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "ERROR: --repo requires an OWNER/REPO value" >&2
        exit 2
      fi
      REPO="$2"
      shift 2
      ;;
    --base)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "ERROR: --base requires a branch name" >&2
        exit 2
      fi
      BASE_BRANCH="$2"
      shift 2
      ;;
    --page-size)
      if [[ $# -lt 2 || ! "$2" =~ ^[1-9][0-9]*$ || "$2" -gt 100 ]]; then
        echo "ERROR: --page-size must be an integer between 1 and 100" >&2
        exit 2
      fi
      PAGE_SIZE="$2"
      shift 2
      ;;
    --max-attempts)
      if [[ $# -lt 2 || ! "$2" =~ ^[1-9][0-9]*$ || "$2" -gt 10 ]]; then
        echo "ERROR: --max-attempts must be an integer between 1 and 10" >&2
        exit 2
      fi
      MAX_ATTEMPTS="$2"
      shift 2
      ;;
    --include-merge-state)
      INCLUDE_MERGE_STATE=true
      shift
      ;;
    --include-auto-merge)
      INCLUDE_AUTO_MERGE=true
      shift
      ;;
    --include-changed-files)
      INCLUDE_CHANGED_FILES=true
      shift
      ;;
    --stats-file)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "ERROR: --stats-file requires a file path" >&2
        exit 2
      fi
      STATS_FILE="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage
      exit 2
      ;;
  esac
done

if [[ -z "$REPO" || ! "$REPO" =~ ^[^/[:space:]]+/[^/[:space:]]+$ ]]; then
  echo "ERROR: --repo must be provided in OWNER/REPO format" >&2
  exit 2
fi

if [[ ! "$BACKOFF_BASE" =~ ^[0-9]+$ ]]; then
  echo "ERROR: LIST_OPEN_PRS_BACKOFF_BASE must be a non-negative integer" >&2
  exit 2
fi

OWNER="${REPO%%/*}"
NAME="${REPO#*/}"

EXTRA_FIELDS=""
if [[ "$INCLUDE_MERGE_STATE" == "true" ]]; then
  EXTRA_FIELDS+=$'\n        mergeStateStatus'
fi
if [[ "$INCLUDE_AUTO_MERGE" == "true" ]]; then
  EXTRA_FIELDS+=$'\n        autoMergeRequest { enabledAt mergeMethod }'
fi
if [[ "$INCLUDE_CHANGED_FILES" == "true" ]]; then
  EXTRA_FIELDS+=$'\n        changedFiles'
fi

QUERY_VARS='$owner: String!, $name: String!, $pageSize: Int!, $endCursor: String'
PR_FILTER_ARGS='states: [OPEN], first: $pageSize, after: $endCursor, orderBy: { field: CREATED_AT, direction: DESC }'
if [[ -n "$BASE_BRANCH" ]]; then
  QUERY_VARS+=', $baseRefName: String!'
  PR_FILTER_ARGS+=', baseRefName: $baseRefName'
fi

GRAPHQL_QUERY="query(${QUERY_VARS}) {
  repository(owner: \$owner, name: \$name) {
    pullRequests(${PR_FILTER_ARGS}) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        number
        title
        state
        isDraft
        isCrossRepository
        maintainerCanModify
        mergeable
        headRefName
        headRefOid
        baseRefName
        labels(first: 100) {
          nodes {
            name
          }
        }${EXTRA_FIELDS}
      }
    }
  }
}"

TMP_DIR="$(mktemp -d /tmp/list-open-prs.XXXXXX)"
trap 'rm -rf "$TMP_DIR"' EXIT

PAGES_JSONL="${TMP_DIR}/pages.jsonl"
: > "$PAGES_JSONL"

is_transient_error() {
  local text="$1"
  printf '%s\n' "$text" | grep -qiE '(HTTP[[:space:]]*50[234]|502[[:space:]]+Bad[[:space:]]+Gateway|503[[:space:]]+Service[[:space:]]+Unavailable|504[[:space:]]+Gateway[[:space:]]+Time-?out|status[[:space:]:]+50[234])'
}

END_CURSOR=""
PAGES_FETCHED=0
TOTAL_RETRIES=0

while true; do
  PAGES_FETCHED=$((PAGES_FETCHED + 1))

  GH_ARGS=(
    api graphql
    -f "query=${GRAPHQL_QUERY}"
    -f "owner=${OWNER}"
    -f "name=${NAME}"
    -F "pageSize=${PAGE_SIZE}"
  )
  if [[ -n "$BASE_BRANCH" ]]; then
    GH_ARGS+=(-f "baseRefName=${BASE_BRANCH}")
  fi
  if [[ -n "$END_CURSOR" ]]; then
    GH_ARGS+=(-f "endCursor=${END_CURSOR}")
  fi

  RESP_FILE="${TMP_DIR}/resp_${PAGES_FETCHED}.json"
  ERR_FILE="${TMP_DIR}/err_${PAGES_FETCHED}.log"

  PAGE_OK=false
  ATTEMPT=1
  while [[ "$ATTEMPT" -le "$MAX_ATTEMPTS" ]]; do
    : > "$RESP_FILE"
    : > "$ERR_FILE"

    GH_EXIT=0
    gh "${GH_ARGS[@]}" > "$RESP_FILE" 2> "$ERR_FILE" || GH_EXIT=$?

    if [[ "$GH_EXIT" -eq 0 ]]; then
      if jq -e '((.errors // []) | length == 0) and (.data.repository.pullRequests.nodes | type == "array")' "$RESP_FILE" >/dev/null 2>&1; then
        PAGE_OK=true
        break
      fi
    fi

    COMBINED_ERR="$(cat "$ERR_FILE" "$RESP_FILE" 2>/dev/null || true)"
    ERR_SUMMARY="$(printf '%s' "$COMBINED_ERR" | tr '\r\n' ' ' | sed 's/[[:space:]]\+/ /g' | cut -c1-300)"

    if is_transient_error "$COMBINED_ERR"; then
      if [[ "$ATTEMPT" -lt "$MAX_ATTEMPTS" ]]; then
        DELAY=$((BACKOFF_BASE * (1 << (ATTEMPT - 1))))
        echo "WARNING: GraphQL page ${PAGES_FETCHED} for ${REPO} failed with transient error on attempt ${ATTEMPT}/${MAX_ATTEMPTS}; retrying in ${DELAY}s: ${ERR_SUMMARY}" >&2
        TOTAL_RETRIES=$((TOTAL_RETRIES + 1))
        if [[ "$DELAY" -gt 0 ]]; then
          sleep "$DELAY"
        fi
        ATTEMPT=$((ATTEMPT + 1))
        continue
      fi
      echo "ERROR: Exhausted ${MAX_ATTEMPTS} attempt(s) fetching open PRs for ${REPO} on GraphQL page ${PAGES_FETCHED} (transient HTTP 502/503/504): ${ERR_SUMMARY}" >&2
      exit 1
    fi

    echo "ERROR: Failed fetching open PRs for ${REPO} on GraphQL page ${PAGES_FETCHED} (exit ${GH_EXIT}): ${ERR_SUMMARY}" >&2
    exit 1
  done

  if [[ "$PAGE_OK" != "true" ]]; then
    echo "ERROR: Exhausted ${MAX_ATTEMPTS} attempt(s) fetching open PRs for ${REPO} on GraphQL page ${PAGES_FETCHED}." >&2
    exit 1
  fi

  jq -c '[.data.repository.pullRequests.nodes[] | select(. != null) | .labels = (.labels.nodes // [])]' "$RESP_FILE" >> "$PAGES_JSONL"

  HAS_NEXT_PAGE="$(jq -r '.data.repository.pullRequests.pageInfo.hasNextPage // false' "$RESP_FILE")"
  NEXT_CURSOR="$(jq -r '.data.repository.pullRequests.pageInfo.endCursor // ""' "$RESP_FILE")"

  if [[ "$HAS_NEXT_PAGE" != "true" ]]; then
    break
  fi

  if [[ -z "$NEXT_CURSOR" || "$NEXT_CURSOR" == "$END_CURSOR" ]]; then
    echo "ERROR: GraphQL pagination stalled on page ${PAGES_FETCHED} for ${REPO} (hasNextPage=true with invalid endCursor)." >&2
    exit 1
  fi

  END_CURSOR="$NEXT_CURSOR"
done

COMBINED_JSON="$(jq -s -c 'add // []' "$PAGES_JSONL")"
TOTAL_PRS="$(printf '%s\n' "$COMBINED_JSON" | jq 'length')"

if [[ -n "$STATS_FILE" ]]; then
  jq -n -c \
    --argjson pages_fetched "$PAGES_FETCHED" \
    --argjson total_prs "$TOTAL_PRS" \
    --argjson retries "$TOTAL_RETRIES" \
    '{pages_fetched: $pages_fetched, total_prs: $total_prs, retries: $retries}' > "$STATS_FILE"
fi

printf '%s\n' "$COMBINED_JSON"
