#!/usr/bin/env bash
# ============================================================
# FILE: .github/scripts/check-sensitive-paths.sh
# PURPOSE:
#   Evaluate a newline-delimited list of changed file paths
#   (read from stdin) against the shared security-sensitive
#   path patterns in .github/sensitive-paths.txt.
#
# RESPONSIBILITIES:
#   - Load non-empty, non-comment patterns from the patterns file
#   - Fail closed (exit 2) if the patterns file is missing or empty
#   - Perform case-insensitive fixed-string matching against each
#     changed file path
#   - Report the first matching pattern and file path on stdout
#
# ARCHITECTURE ROLE:
#   Shared helper invoked by .github/workflows/pr-labeler.yml
#   and .github/workflows/auto-merge-jules.yml from the trusted
#   base branch checkout.
#
# DATA FLOW:
#   Input:
#     stdin: newline-separated changed file paths
#     --patterns <path>: optional path to patterns file
#       (defaults to .github/sensitive-paths.txt)
#   Output:
#     exit 0: zero sensitive-path matches (low risk)
#     exit 1: sensitive-path match found; prints reason on stdout
#     exit 2: configuration or usage error (fail closed)
#
# CHANGE NOTES:
#   - 2026-12-25: initial implementation unifying sensitive-path
#     classification between pr-labeler.yml and auto-merge-jules.yml.
#
# AI AGENT NOTES:
#   - Always fail closed (exit 2) when patterns cannot be loaded
#   - Keep matching semantics (grep -qiF --) identical across callers
# ============================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PATTERNS_FILE="${SCRIPT_DIR}/../sensitive-paths.txt"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --patterns)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "Error: --patterns requires a file path" >&2
        exit 2
      fi
      PATTERNS_FILE="$2"
      shift 2
      ;;
    *)
      echo "Error: unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

if [[ ! -f "$PATTERNS_FILE" || ! -r "$PATTERNS_FILE" ]]; then
  echo "Error: sensitive-paths file not found or unreadable: $PATTERNS_FILE" >&2
  exit 2
fi

SENSITIVE_PATTERNS=()
while IFS= read -r raw_line || [[ -n "$raw_line" ]]; do
  line="${raw_line%$'\r'}"
  # Trim leading/trailing whitespace
  line="${line#"${line%%[![:space:]]*}"}"
  line="${line%"${line##*[![:space:]]}"}"
  [[ -z "$line" || "$line" == \#* ]] && continue
  SENSITIVE_PATTERNS+=("$line")
done < "$PATTERNS_FILE"

if [[ ${#SENSITIVE_PATTERNS[@]} -eq 0 ]]; then
  echo "Error: sensitive-paths file contains zero patterns: $PATTERNS_FILE" >&2
  exit 2
fi

while IFS= read -r raw_file || [[ -n "$raw_file" ]]; do
  file="${raw_file%$'\r'}"
  [[ -z "$file" ]] && continue
  for pattern in "${SENSITIVE_PATTERNS[@]}"; do
    if printf '%s\n' "$file" | grep -qiF -- "$pattern"; then
      printf "File matches sensitive pattern '%s': %s\n" "$pattern" "$file"
      exit 1
    fi
  done
done

exit 0
