#!/usr/bin/env bash
# ============================================================
# FILE: scripts/sync-jules-prs.sh
# PURPOSE:
#   Daily local-only sync runner for pull requests opened by Jules
#   scheduled tasks. Fetches remote drift, checks out each open Jules
#   PR branch, rebases it onto origin/main, and runs the repo quality
#   gates (ESLint + tsc). Never merges, never pushes.
#
# RESPONSIBILITIES:
#   - Discover open Jules PRs via gh (branch/author filters)
#   - Guard the working tree (prompt or auto-stash when dirty)
#   - Rebase each Jules branch onto origin/main, gate per branch
#
# ARCHITECTURE ROLE:
#   Operator cron/systemd job plus manual review helper. Consumed by
#   humans reviewing Jules output; read docs/operations/jules-sync.md first.
#
# KEY ELEMENTS:
#   - list_jules_prs, ensure_clean_tree, sync_one, run_gates, main
#
# DEPENDENCIES:
#   - git, gh (authenticated via gh auth login), jq
#   - Local node_modules for eslint/tsc (npm ci if missing)
#
# DATA FLOW:
#   Input:
#     Open GitHub PRs (JULES_PATTERN/JULES_AUTHORS/--pr filter)
#   Output:
#     Local branches rebased; PASS/FAIL log in .logs/jules-sync.log
#
# CHANGE NOTES:
#   - Local-only by construction: no push/merge/pr-merge commands exist
#   - Rebase conflicts abort cleanly; branch left intact, marked FAIL
#   - No unit test runner in repo: gates are eslint + tsc (+ opt build)
#
# AI AGENT NOTES:
#   - Keep filters in sync with Jules branch conventions (jules/*)
#   - Cron runs non-interactive: always auto-stash, never prompt
#   - Trunk protection holds: this script never writes to main
# ============================================================
set -euo pipefail

# ---- configuration (all env-overridable) ----
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASE_BRANCH="${BASE_BRANCH:-main}"
JULES_PATTERN="${JULES_PATTERN:-^jules}"
JULES_AUTHORS="${JULES_AUTHORS:-jules}"
MAX_SCAN="${MAX_SCAN:-50}"
LOG_DIR="${LOG_DIR:-$REPO_ROOT/.logs}"
LOG_FILE="${LOG_FILE:-$LOG_DIR/jules-sync.log}"

LIST_ONLY=0
NO_REBASE=0
SKIP_GATES=0
WITH_BUILD=0
ASSUME_YES=0
PR_ARGS=()

usage() {
  cat <<EOF
Usage: $(basename "$0") [options]

Sync open Jules PRs locally: fetch, checkout, rebase onto
origin/$BASE_BRANCH, run gates. Local only: never pushes or merges.

Options:
  --pr N        Sync a specific PR number (repeatable, bypasses filter)
  --list-only   List matching Jules PRs and exit (no checkout)
  --no-rebase   Skip the rebase onto origin/$BASE_BRANCH
  --skip-gates  Skip eslint/tsc verification
  --with-build  Also run npm run build per branch (slow)
  --pattern RE  Override Jules branch filter (default: $JULES_PATTERN)
  --base BR     Override integration branch (default: $BASE_BRANCH)
  --yes         Non-interactive: auto-stash dirty tree without prompting
  -h, --help    Show this help
Env: BASE_BRANCH JULES_PATTERN JULES_AUTHORS MAX_SCAN LOG_DIR LOG_FILE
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
    --no-rebase) NO_REBASE=1; shift ;;
    --skip-gates) SKIP_GATES=1; shift ;;
    --with-build) WITH_BUILD=1; shift ;;
    --pattern) JULES_PATTERN="$2"; shift 2 ;;
    --base) BASE_BRANCH="$2"; shift 2 ;;
    --yes) ASSUME_YES=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown option: $1 (see --help)" ;;
  esac
done

cd "$REPO_ROOT"
git rev-parse --is-inside-work-tree >/dev/null || die "Not inside a git work tree"
command -v gh >/dev/null || die "gh CLI not found"
command -v jq >/dev/null || die "jq not found"
gh auth status >/dev/null 2>&1 || die "gh not authenticated (run: gh auth login)"
mkdir -p "$LOG_DIR"

if [ ! -d node_modules ]; then
  log "node_modules missing; running npm ci for gate tooling"
  npm ci >>"$LOG_FILE" 2>&1 || die "npm ci failed"
fi

# Pairs of "number<TAB>headRef<TAB>url<TAB>title", one per line.
list_jules_prs() {
  gh pr list --state open --limit "$MAX_SCAN" \
    --json number,title,headRefName,author,url \
    | jq -r --arg pat "$JULES_PATTERN" --arg auth "$JULES_AUTHORS" \
      '.[] | select((.headRefName | test($pat; "i"))
        or (.author.login | test($auth; "i")))
        | "\(.number)\t\(.headRefName)\t\(.url)\t\(.title)"'
}

pr_meta() {
  gh pr view "$1" --json number,headRefName,url,title \
    --jq '"\(.number)\t\(.headRefName)\t\(.url)\t\(.title)"'
}

ensure_clean_tree() {
  [ -z "$(git status --porcelain)" ] && return 0
  if [ "$ASSUME_YES" = 1 ] || [ ! -t 0 ]; then
    log "Dirty tree detected; auto-stashing tracked changes"
  else
    printf 'Working tree dirty. Stash tracked changes and continue? [y/N] '
    read -r ans
    [[ "$ans" =~ ^[Yy]$ ]] || die "Aborted: dirty working tree"
  fi
  git stash push -m "jules-sync auto-stash $(date -u +%FT%TZ)" >>"$LOG_FILE" 2>&1 \
    || die "git stash failed"
}

run_gates() {
  local fails=0
  log "  gate: npx eslint src/ --quiet"
  if npx eslint "src/" --quiet >>"$LOG_FILE" 2>&1; then
    log "  gate eslint: PASS"
  else
    log "  gate eslint: FAIL"; fails=1
  fi
  log "  gate: npx tsc --noEmit"
  if npx tsc --noEmit >>"$LOG_FILE" 2>&1; then
    log "  gate tsc: PASS"
  else
    log "  gate tsc: FAIL"; fails=1
  fi
  if [ "$WITH_BUILD" = 1 ]; then
    log "  gate: npm run build"
    if npm run build >>"$LOG_FILE" 2>&1; then
      log "  gate build: PASS"
    else
      log "  gate build: FAIL"; fails=1
    fi
  fi
  return "$fails"
}

sync_one() {
  local num="$1" head="$2" url="$3" title="$4" result
  log "--- PR #$num ($head): $title <$url>"
  if git show-ref --quiet "refs/heads/$head"; then
    git checkout -q "$head" >>"$LOG_FILE" 2>&1 \
      || { log "  checkout local $head FAILED (in another worktree?)"; return 1; }
    if ! git merge --ff-only "origin/$head" >>"$LOG_FILE" 2>&1; then
      log "  origin/$head not fast-forwardable (locally rebased before?);"
      log "  leaving local state intact (SKIP; delete the local branch to re-sync)"
      return 1
    fi
  else
    gh pr checkout "$num" >>"$LOG_FILE" 2>&1 \
      || { log "  gh pr checkout #$num FAILED"; return 1; }
  fi
  if [ "$NO_REBASE" = 0 ]; then
    git fetch origin "$BASE_BRANCH" >>"$LOG_FILE" 2>&1
    if git rebase "origin/$BASE_BRANCH" >>"$LOG_FILE" 2>&1; then
      log "  rebase onto origin/$BASE_BRANCH: OK"
    else
      git rebase --abort >>"$LOG_FILE" 2>&1 || true
      log "  rebase onto origin/$BASE_BRANCH: CONFLICT (aborted, branch intact)"
      return 1
    fi
  fi
  if [ "$SKIP_GATES" = 0 ]; then
    if run_gates; then result=PASS; else result=FAIL; fi
  else
    result=GATES-SKIPPED
  fi
  log "  PR #$num result: $result (local branch: $head)"
  [ "$result" = FAIL ] && return 1
  return 0
}

# ---- main flow ----
log "=== jules-sync start (base=$BASE_BRANCH pattern=$JULES_PATTERN) ==="
git fetch --all --prune >>"$LOG_FILE" 2>&1 || die "git fetch failed"

TARGETS=()
while IFS= read -r line; do
  [ -n "$line" ] && TARGETS+=("$line")
done < <(list_jules_prs)
if [ "${#PR_ARGS[@]}" -gt 0 ]; then
  for n in "${PR_ARGS[@]}"; do
    TARGETS+=("$(pr_meta "$n")")
  done
fi

if [ "${#TARGETS[@]}" -eq 0 ]; then
  log "No open Jules PRs matched (pattern=$JULES_PATTERN). Nothing to do."
  exit 0
fi

log "Matched ${#TARGETS[@]} Jules PR(s):"
for line in "${TARGETS[@]}"; do
  IFS=$'\t' read -r n h _u t <<<"$line"
  log "  #$n $h :: $t"
done

[ "$LIST_ONLY" = 1 ] && exit 0

ensure_clean_tree
START_BRANCH="$(git branch --show-current)"
PASS=0
FAIL=0
for line in "${TARGETS[@]}"; do
  IFS=$'\t' read -r n h u t <<<"$line"
  if sync_one "$n" "$h" "$u" "$t"; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
  fi
done

if [ -n "$START_BRANCH" ] && git show-ref --quiet "refs/heads/$START_BRANCH"; then
  git checkout -q "$START_BRANCH" >>"$LOG_FILE" 2>&1 || true
fi
log "=== jules-sync done: PASS=$PASS FAIL=$FAIL (log: $LOG_FILE) ==="
[ "$FAIL" -eq 0 ]
