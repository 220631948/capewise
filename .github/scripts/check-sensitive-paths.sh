#!/usr/bin/env bash
# ============================================================
# FILE: .github/scripts/check-sensitive-paths.sh
# PURPOSE:
#   Check newline-separated changed file paths on stdin against
#   the shared security-sensitive pattern list in
#   .github/sensitive-paths.txt.
#
# RESPONSIBILITIES:
#   - Load non-empty, non-comment patterns from the patterns file
#   - Fail closed (exit 2) if the patterns file is missing/empty
#   - Match each file path using case-insensitive fixed-string
#     substring matching (grep -qiF --)
#
# EXIT CODES:
#   - 0: No changed files matched any sensitive pattern
#   - 1: At least one changed file matched a sensitive pattern
#        (prints the match reason to stdout)
#   - 2: Configuration or usage error (fail closed)
#
# DEPENDENCIES:
#   - .github/sensitive-paths.txt
#   - bash, grep
#
# CHANGE NOTES:
#   - 2026-12-25: created to share sensitive-path classification
#     between pr-labeler.yml and auto-merge-jules.yml.
#   - 2026-12-29: pr-labeler.yml consolidated into pr-guardrails.yml.
# ============================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PATTERNS_FILE="${SCRIPT_DIR}/../sensitive-paths.txt"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --patterns)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "ERROR: --patterns requires a file path" >&2
        exit 2
      fi
      PATTERNS_FILE="$2"
      shift 2
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

if [[ ! -r "$PATTERNS_FILE" ]]; then
  echo "ERROR: Sensitive patterns file not readable: $PATTERNS_FILE" >&2
  exit 2
fi

SENSITIVE_PATTERNS=()
while IFS= read -r raw_line || [[ -n "$raw_line" ]]; do
  # Trim leading/trailing whitespace and CR
  line="${raw_line%$'\r'}"
  line="${line#"${line%%[![:space:]]*}"}"
  line="${line%"${line##*[![:space:]]}"}"
  [[ -z "$line" || "$line" == \#* ]] && continue
  SENSITIVE_PATTERNS+=("$line")
done < "$PATTERNS_FILE"

if [[ ${#SENSITIVE_PATTERNS[@]} -eq 0 ]]; then
  echo "ERROR: No sensitive patterns loaded from: $PATTERNS_FILE" >&2
  exit 2
fi

while IFS= read -r file || [[ -n "$file" ]]; do
  file="${file%$'\r'}"
  [[ -z "$file" ]] && continue
  for pattern in "${SENSITIVE_PATTERNS[@]}"; do
    if printf '%s\n' "$file" | grep -qiF -- "$pattern"; then
      printf "File matches sensitive pattern '%s': %s\n" "$pattern" "$file"
      exit 1
    fi
  done
done

exit 0
