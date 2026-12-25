#!/usr/bin/env bash
# ============================================================
# FILE: .github/actions/check-sensitive-paths/check-sensitive-paths.sh
# PURPOSE:
#   Evaluate a newline-separated list of changed PR file paths against
#   the canonical security-sensitive path patterns in sensitive-paths.txt.
#   Shared by pr-labeler.yml and auto-merge-jules.yml via the
#   ./.github/actions/check-sensitive-paths composite action.
#
# RESPONSIBILITIES:
#   - Load patterns from sensitive-paths.txt (fail closed if missing/empty)
#   - Match changed file paths using case-insensitive fixed-string search
#     (grep -qiF) identical to the original auto-merge-jules.yml gate
#   - Emit high_risk and risk_reason outputs safely to GITHUB_OUTPUT
#     (using randomized EOF delimiters) or stdout
#
# ARCHITECTURE ROLE:
#   Single matcher implementation invoked by check-sensitive-paths/action.yml
#   and directly testable in local shell verification.
#
# KEY ELEMENTS:
#   - --github-output flag to write outputs to $GITHUB_OUTPUT
#   - --patterns-file <path> optional override for testing
#   - CHANGED_FILES env var (or stdin if unset)
#
# DEPENDENCIES:
#   - bash, grep, openssl
#   - .github/actions/check-sensitive-paths/sensitive-paths.txt
#
# DATA FLOW:
#   Input:
#     CHANGED_FILES env var (newline-separated paths) or stdin
#   Output:
#     high_risk=true|false and risk_reason=<string>
#
# CHANGE NOTES:
#   - 2026-12-25: extracted from auto-merge-jules.yml:L235-L275 to share
#     exact matching logic with pr-labeler.yml; fails closed if the
#     pattern file is missing or contains zero patterns.
#
# AI AGENT NOTES:
#   - Keep grep -qiF matching semantics identical to auto-merge-jules.yml
#   - Never use static EOF delimiters when writing to $GITHUB_OUTPUT
# ============================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PATTERNS_FILE="${SCRIPT_DIR}/sensitive-paths.txt"
WRITE_GITHUB_OUTPUT=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --github-output)
      WRITE_GITHUB_OUTPUT=true
      shift
      ;;
    --patterns-file)
      if [[ $# -lt 2 ]]; then
        echo "::error::Missing value for --patterns-file" >&2
        exit 1
      fi
      PATTERNS_FILE="$2"
      shift 2
      ;;
    *)
      echo "::error::Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [[ ! -f "$PATTERNS_FILE" ]]; then
  echo "::error::Sensitive patterns file not found: $PATTERNS_FILE" >&2
  exit 1
fi

SENSITIVE_PATTERNS=()
while IFS= read -r line || [[ -n "$line" ]]; do
  # Strip trailing CR if present
  line="${line%$'\r'}"
  # Skip blank lines and comment lines
  [[ -z "$line" || "$line" == \#* ]] && continue
  SENSITIVE_PATTERNS+=("$line")
done < "$PATTERNS_FILE"

if [[ ${#SENSITIVE_PATTERNS[@]} -eq 0 ]]; then
  echo "::error::No sensitive patterns loaded from $PATTERNS_FILE (failing closed)" >&2
  exit 1
fi

if [[ -n "${CHANGED_FILES+x}" ]]; then
  INPUT_FILES="$CHANGED_FILES"
else
  INPUT_FILES="$(cat)"
fi

HIGH_RISK=false
RISK_REASON=""

while IFS= read -r file || [[ -n "$file" ]]; do
  file="${file%$'\r'}"
  [[ -z "$file" ]] && continue
  for pattern in "${SENSITIVE_PATTERNS[@]}"; do
    if printf '%s\n' "$file" | grep -qiF -- "$pattern"; then
      HIGH_RISK=true
      RISK_REASON="File matches sensitive pattern '$pattern': $file"
      break 2
    fi
  done
done <<< "$INPUT_FILES"

if [[ "$WRITE_GITHUB_OUTPUT" == "true" ]]; then
  if [[ -z "${GITHUB_OUTPUT:-}" ]]; then
    echo "::error::GITHUB_OUTPUT is not set" >&2
    exit 1
  fi
  REASON_EOF="EOF_$(openssl rand -hex 16)"
  {
    echo "high_risk=${HIGH_RISK}"
    echo "risk_reason<<${REASON_EOF}"
    printf '%s\n' "$RISK_REASON"
    echo "${REASON_EOF}"
  } >> "$GITHUB_OUTPUT"
else
  echo "high_risk=${HIGH_RISK}"
  echo "risk_reason=${RISK_REASON}"
fi
