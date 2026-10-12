#!/usr/bin/env bash
# ============================================================
# FILE: scripts/quality/discover-instructions.sh
# PURPOSE:
#   Canonical resolver for AGENTS.md §20 directory-scoped instruction discovery.
#   Given a path, prints the instruction chain from repository root down to that
#   directory in parent-to-child order; with no argument, lists every nested
#   AGENTS.md in the working tree.
#
# RESPONSIBILITIES:
#   - Resolve the ordered chain for a file or directory target
#   - Default to PATHS ONLY (cheap); --cat is an explicit opt-in for contents
#   - --json for machine consumers
#   - Enumerate nested files including UNTRACKED ones (the whole point is to see
#     the file that was just written)
#
# ARCHITECTURE ROLE:
#   Pre-write gate tool per AGENTS.md §20.1 — invoked before creating, editing,
#   moving or deleting a file, and before delegating to a subagent. Reading,
#   listing and searching are NOT gated.
#
# WHY --cat IS NOT THE DEFAULT:
#   Contents mode on a root target emits the whole handbook (610+ lines) per call,
#   spending more context than the gate saves. List the chain, then read only the
#   scoped files not already loaded.
#
# USAGE:
#   bash scripts/quality/discover-instructions.sh [--list|--json|--cat] [--all] [target-path]
#
# DEPENDENCIES: bash, git (falls back to find when git is unavailable)
# NOTE: scripts/discover-instructions.sh and scripts/discover-agents.sh are thin
#       wrappers that forward here. There is exactly one implementation.
# ============================================================

set -uo pipefail

MODE="list"
TARGET=""
ALL=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --list|-l) MODE="list"; shift ;;
    --cat|-c)  MODE="cat"; shift ;;
    --json|-j) MODE="json"; shift ;;
    --all|-a)  ALL=true; shift ;;
    --help|-h)
      sed -n '2,32p' "$0"
      exit 0
      ;;
    *)
      [[ -z "$TARGET" ]] && TARGET="$1"
      shift
      ;;
  esac
done

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$REPO_ROOT" || exit 1

DISCOVERED=()

# Enumerate every AGENTS.md in the working tree, tracked or not. Deliberately NOT
# `git ls-files`: the nested files this gate exists to surface are frequently
# untracked the moment they are written, and an untracked-blind listing would
# report an empty chain. `.ai-memory/` is excluded: it holds dated evidence
# snapshots, and a stale backup must never be offered as live governance.
all_instruction_files() {
  find . -name AGENTS.md \
    -not -path './node_modules/*' \
    -not -path './.git/*' \
    -not -path './.agents/*' \
    -not -path './.claude/*' \
    -not -path './.ai-memory/*' \
    -not -path '*/.qoder/*' \
    -not -path './dist/*' 2>/dev/null \
    | sed 's|^\./||' | sort
}

if [[ "$ALL" == true || ( "$MODE" == "list" && -z "$TARGET" ) ]]; then
  while IFS= read -r f; do
    [[ -n "$f" ]] && DISCOVERED+=("$f")
  done < <(all_instruction_files)
else
  [[ -z "$TARGET" ]] && TARGET="."

  # Normalise to a repo-relative path; reject anything outside the repository.
  if [[ "$TARGET" = /* ]]; then
    ABS="$TARGET"
  else
    ABS="$REPO_ROOT/$TARGET"
  fi
  ABS="$(realpath -m "$ABS" 2>/dev/null || printf '%s' "$ABS")"
  if [[ "$ABS" != "$REPO_ROOT" && "$ABS" != "$REPO_ROOT"/* ]]; then
    printf 'ERROR: target %s resolves outside the repository root\n' "$TARGET" >&2
    exit 1
  fi
  REL="${ABS#"$REPO_ROOT"}"
  REL="${REL#/}"

  [[ -f "$REPO_ROOT/AGENTS.md" ]] && DISCOVERED+=("AGENTS.md")

  # Walk root -> target directory, parent-to-child. For a file target, use its
  # containing directory; the file itself is never a directory so it adds nothing.
  DIR="$REPO_ROOT/$REL"
  [[ -f "$DIR" ]] && DIR="$(dirname "$DIR")"
  SUB="${DIR#"$REPO_ROOT"}"
  SUB="${SUB#/}"
  if [[ -n "$SUB" && "$SUB" != "." ]]; then
    current=""
    IFS='/' read -ra parts <<< "$SUB"
    for part in "${parts[@]}"; do
      [[ -z "$part" ]] && continue
      current="${current:+$current/}$part"
      [[ -f "$current/AGENTS.md" ]] && DISCOVERED+=("$current/AGENTS.md")
    done
  fi
fi

case "$MODE" in
  json)
    if [[ ${#DISCOVERED[@]} -eq 0 ]]; then
      echo '[]'
    else
      printf '%s\n' "${DISCOVERED[@]}" | node -e '
        let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{
          process.stdout.write(JSON.stringify(d.trim().split("\n").filter(Boolean))+"\n");
        });'
    fi
    ;;
  cat)
    if [[ ${#DISCOVERED[@]} -eq 0 ]]; then
      echo "No AGENTS.md found in the chain for: ${TARGET:-.}"
      exit 0
    fi
    for f in "${DISCOVERED[@]}"; do
      printf '\n============================================================\n'
      printf '=== INSTRUCTION FILE: %s ===\n' "$f"
      printf '============================================================\n'
      cat "$f"
    done
    ;;
  *)
    if [[ ${#DISCOVERED[@]} -eq 0 ]]; then
      echo "No AGENTS.md found in the chain for: ${TARGET:-.}"
      exit 0
    fi
    printf '%s\n' "${DISCOVERED[@]}"
    ;;
esac
