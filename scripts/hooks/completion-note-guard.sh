#!/usr/bin/env bash
# ============================================================
# FILE: scripts/hooks/completion-note-guard.sh
# PURPOSE:
#   Claude Code Stop hook. Verifies the AGENTS.md §11 completion protocol was
#   followed: a timestamped note exists in .ai-memory/ dated today. Nothing in
#   git or CI can check this — .ai-memory/ is gitignored, and the note is the
#   only durable record of what changed and what was verified.
#
# RESPONSIBILITIES:
#   - Read the transcript's edited-file list from the hook JSON on stdin
#   - No-op when no source file under the governed globs was edited
#   - Warn (systemMessage) when today's completion note is absent
#   - NEVER block: a Stop hook that blocks traps the session in a loop
#
# ARCHITECTURE ROLE:
#   The only enforcement point for the local-completion contract. pre-commit
#   covers secrets/governance, pre-push covers eslint/tsc/gitleaks, CI covers
#   build/tests/compliance/docs-links. The completion note is invisible to all
#   three, which is why it lives here and nowhere else.
#
# KEY ELEMENTS:
#   - trans_dirty: files edited this turn, from tool_input in the JSON
#   - trans_dated: today's date in SAST (+0200), matching the note convention
#
# DEPENDENCIES:
#   - jq, date, find
#
# DATA FLOW:
#   Input:
#     stdin: Stop-hook JSON including tool_use records
#   Output:
#     stdout: hook JSON with systemMessage, or nothing
#
# CHANGE NOTES:
#   - 2026-11-28: created. Task #4 of the automation-gap set.
#
# AI AGENT NOTES:
#   - Advisory only. If the note is genuinely not needed (doc-only turn, or a
#     turn that changed nothing), the warning is noise and should be ignored.
#   - The transcript field path is best-effort; a Stop hook receives the full
#     turn transcript, and jq failures must degrade to silence, never to a
#     hard stop.

set -uo pipefail

edited=$(jq -r '[.. | .tool_input?.file_path? // empty] | unique | .[]' 2>/dev/null) || exit 0

touched_src=0
while IFS= read -r f; do
  [ -n "$f" ] || continue
  case "$f" in
    src/*.ts|src/*.tsx|src/*.js|src/*.jsx|server.ts|scripts/*.mjs|scripts/*.ts|e2e-verification/*.ts)
      [ -f "$f" ] && touched_src=1
      ;;
  esac
done <<< "$edited"

[ "$touched_src" -eq 1 ] || exit 0

today=$(TZ=Africa/Johannesburg date +%Y-%m-%d)
note=$(find .ai-memory -maxdepth 1 -name "${today}T*" -type f 2>/dev/null | head -1)

if [ -z "$note" ]; then
  printf '{"systemMessage":"No .ai-memory/%sT* completion note found for a turn that edited source. AGENTS.md §11 requires one before reporting complete."}' "$today"
fi