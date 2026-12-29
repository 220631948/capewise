#!/usr/bin/env bash
# FILE: scripts/hooks/file-header-guard.sh
# PURPOSE:
#   Claude Code PostToolUse hook (matcher Write|Edit). Blocks creation of a
#   NEW tracked-extension source file that lacks the FILE: header block
#   required by AGENTS.md §8 and .claude/rules/documentation-headers.md.
#
# RESPONSIBILITIES:
#   - Read tool_input.file_path from the hook JSON on stdin
#   - No-op for non-source extensions, directories, and files already tracked
#     by git (existing debt is retired by backfill-file-headers.mjs instead)
#   - Emit hook JSON {"decision":"block"} only for a new headerless source file
#
# ARCHITECTURE ROLE:
#   Enforcement half of the header contract; scripts/hooks/backfill-file-headers.mjs
#   is the migration half. Runs after every write, so a violation is caught
#   before the file reaches a commit.
#
# KEY ELEMENTS:
#   - case glob on the extension (source only, not .md/.json/.css config)
#   - git ls-files --error-unmatch to distinguish new from existing
#
# DEPENDENCIES:
#   - jq (hook JSON parse), git, head, grep
#
# DATA FLOW:
#   Input:
#     stdin: {"tool_name":"Write","tool_input":{"file_path":"..."}}
#   Output:
#     stdout: hook JSON block decision, or nothing
#
# CHANGE NOTES:
#   - 2026-11-28: created. Pre-existing pipe test showed a false positive
#     because grep anchored FILE: at column 0; the real format is
#     ` * FILE: path` inside a /** */ block, so the check is unanchored.
#
# AI AGENT NOTES:
#   - Never fire on an existing file: that converts a debt report into a
#     hard stop on every edit of an unbackfilled file.
#   - The blank-`jq`-fallback guard below keeps the hook silent when the
#     payload has no file_path (a Read-shaped payload piped to a Write hook).

set -uo pipefail

f=$(jq -r '.tool_input.file_path // empty' 2>/dev/null) || exit 0
[ -n "$f" ] || exit 0

case "$f" in
  *.ts|*.tsx|*.js|*.jsx|*.mjs) ;;
  *) exit 0 ;;
esac

[ -f "$f" ] || exit 0

# Already tracked => existing file, debt is the backfill script's problem.
if git ls-files --error-unmatch "$f" >/dev/null 2>&1; then
  exit 0
fi

if grep -q 'FILE:' < <(head -n 15 "$f"); then
  exit 0
fi

printf '{"decision":"block","reason":"New source file %s lacks the required FILE: header block (AGENTS.md §8). Skeleton: scripts/hooks/backfill-file-headers.mjs"}' "$f"