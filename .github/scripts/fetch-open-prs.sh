#!/usr/bin/env bash
# ============================================================
# FILE: .github/scripts/fetch-open-prs.sh
# PURPOSE:
#   Fetch open pull requests for a repository using paginated
#   GitHub GraphQL queries in small batches (default 20 per page)
#   with retry/backoff so PR-sweeping workflows avoid GitHub
#   GraphQL 502 Bad Gateway timeouts when requesting computed
#   fields like `mergeable` and `mergeStateStatus`.
#
# RESPONSIBILITIES:
#   - Paginate `repository.pullRequests(states: [OPEN])` via
#     `gh api graphql` using small page sizes (default 20)
#   - Order results oldest-first (`CREATED_AT ASC`)
#   - Retry transient GraphQL/network failures (502/503/504) up
#     to 3 attempts per page with backoff
#   - Degrade gracefully if a later page fails after retries by
#     emitting a warning and returning PRs fetched so far
#   - Output a normalized JSON array on stdout compatible with
#     existing workflow `jq` consumers
#
# USAGE:
#   GH_TOKEN=... bash .github/scripts/fetch-open-prs.sh \
#     --repo owner/name [--base master] [--page-size 20] [--max-pages 50]
#
# DEPENDENCIES:
#   - gh CLI, jq, bash
#
# CHANGE NOTES:
#   - 2026-12-31: created to replace unpaginated `gh pr list --limit 100`
#     queries that triggered GitHub GraphQL 502 Bad Gateway failures.
#   - 2026-12-31: included normalized `author` (`is_bot`, `login`) metadata
#     matching `gh pr view --json author` so sweep workflows can identify
#     verified Dependabot pull requests.
# ============================================================

set -euo pipefail

REPO=""
BASE_BRANCH=""
PAGE_SIZE=20
MAX_PAGES=50
MAX_RETRIES=3

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "ERROR: --repo requires owner/name" >&2
        exit 2
      fi
      REPO="$2"
      shift 2
      ;;
    --base)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --base requires a branch name" >&2
        exit 2
      fi
      BASE_BRANCH="$2"
      shift 2
      ;;
    --page-size)
      if [[ $# -lt 2 || ! "$2" =~ ^[1-9][0-9]*$ ]]; then
        echo "ERROR: --page-size must be a positive integer" >&2
        exit 2
      fi
      PAGE_SIZE="$2"
      shift 2
      ;;
    --max-pages)
      if [[ $# -lt 2 || ! "$2" =~ ^[1-9][0-9]*$ ]]; then
        echo "ERROR: --max-pages must be a positive integer" >&2
        exit 2
      fi
      MAX_PAGES="$2"
      shift 2
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

if [[ -z "$REPO" || "$REPO" != */* ]]; then
  echo "ERROR: --repo must be provided in owner/name format" >&2
  exit 2
fi

if (( PAGE_SIZE > 50 )); then
  echo "ERROR: --page-size must be <= 50 to avoid GraphQL 502 timeouts" >&2
  exit 2
fi

OWNER="${REPO%%/*}"
NAME="${REPO#*/}"
if [[ -z "$OWNER" || -z "$NAME" || "$NAME" == */* ]]; then
  echo "ERROR: invalid --repo format: $REPO" >&2
  exit 2
fi

# shellcheck disable=SC2016
GRAPHQL_QUERY='
query($owner: String!, $name: String!, $pageSize: Int!, $cursor: String, $baseRefName: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(
      states: [OPEN]
      baseRefName: $baseRefName
      first: $pageSize
      after: $cursor
      orderBy: { field: CREATED_AT, direction: ASC }
    ) {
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
        createdAt
        headRefName
        headRefOid
        baseRefName
        mergeable
        mergeStateStatus
        changedFiles
        author {
          __typename
          login
        }
        autoMergeRequest {
          enabledAt
          mergeMethod
        }
        labels(first: 30) {
          nodes {
            name
          }
        }
      }
    }
  }
}
'

PAGES_FILE="$(mktemp /tmp/fetch-open-prs.XXXXXX.jsonl)"
trap 'rm -f "$PAGES_FILE"' EXIT

CURSOR=""
PAGE_NUM=0
FETCHED_ANY=false

while (( PAGE_NUM < MAX_PAGES )); do
  PAGE_NUM=$((PAGE_NUM + 1))
  RESPONSE=""
  PAGE_OK=false

  for attempt in $(seq 1 "$MAX_RETRIES"); do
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
    if [[ -n "$CURSOR" ]]; then
      GH_ARGS+=(-f "cursor=${CURSOR}")
    fi

    API_EXIT=0
    RESPONSE=$(gh "${GH_ARGS[@]}" 2>&1) || API_EXIT=$?

    if [[ $API_EXIT -eq 0 ]] && printf '%s\n' "$RESPONSE" | jq -e '.data.repository.pullRequests.nodes | type == "array"' >/dev/null 2>&1; then
      PAGE_OK=true
      break
    fi

    echo "::warning::fetch-open-prs.sh: GraphQL page ${PAGE_NUM} attempt ${attempt}/${MAX_RETRIES} failed (exit=${API_EXIT}): ${RESPONSE:0:300}" >&2
    if (( attempt < MAX_RETRIES )); then
      sleep $(( attempt * 3 ))
    fi
  done

  if [[ "$PAGE_OK" != "true" ]]; then
    if [[ "$FETCHED_ANY" == "true" ]]; then
      echo "::warning::fetch-open-prs.sh: stopping pagination at page ${PAGE_NUM} after ${MAX_RETRIES} failed attempts; returning PRs collected from earlier pages." >&2
      break
    else
      echo "::error::fetch-open-prs.sh: failed to fetch page 1 of open PRs after ${MAX_RETRIES} attempts." >&2
      exit 1
    fi
  fi

  FETCHED_ANY=true

  # Normalize each PR node and append to JSONL accumulator.
  printf '%s\n' "$RESPONSE" | jq -c '
    .data.repository.pullRequests.nodes[]? |
    {
      number,
      title,
      state,
      isDraft,
      isCrossRepository,
      maintainerCanModify,
      createdAt,
      headRefName,
      headRefOid,
      baseRefName,
      mergeable: (.mergeable // "UNKNOWN"),
      mergeStateStatus: (.mergeStateStatus // "UNKNOWN"),
      changedFiles: (.changedFiles // 0),
      author: (
        if .author == null then null
        elif .author.__typename == "Bot" then { is_bot: true, login: ("app/" + (.author.login // "")) }
        else { is_bot: false, login: (.author.login // "") }
        end
      ),
      autoMergeRequest,
      labels: (.labels.nodes // [])
    }
  ' >> "$PAGES_FILE"

  HAS_NEXT=$(printf '%s\n' "$RESPONSE" | jq -r '.data.repository.pullRequests.pageInfo.hasNextPage // false')
  NEXT_CURSOR=$(printf '%s\n' "$RESPONSE" | jq -r '.data.repository.pullRequests.pageInfo.endCursor // ""')

  if [[ "$HAS_NEXT" != "true" || -z "$NEXT_CURSOR" || "$NEXT_CURSOR" == "$CURSOR" ]]; then
    break
  fi
  CURSOR="$NEXT_CURSOR"
done

if [[ -s "$PAGES_FILE" ]]; then
  jq -s '.' "$PAGES_FILE"
else
  echo '[]'
fi
