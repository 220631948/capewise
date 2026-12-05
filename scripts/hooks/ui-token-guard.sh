#!/usr/bin/env bash
# ============================================================
# FILE: scripts/hooks/ui-token-guard.sh
# PURPOSE:
#   Claude Code PostToolUse hook (matcher Write|Edit). Re-runs the repository's
#   own UI token audit (npm run ui:tokens) when a source file under src/ is
#   edited, so a raw-hex / indigo-* / slate-* surface or border cannot be
#   introduced by an edit without the edit surfacing it.
#
# RESPONSIBILITIES:
#   - Read tool_input.file_path from the hook JSON on stdin
#   - No-op for every path outside src/ (the audit tree-scans; per-file would
#     need a flag the script does not have)
#   - Emit hook JSON {"decision":"block"} when the audit FAILS
#   - Stay silent on LEDGER classes (warn-only until --strict is the default)
#
# ARCHITECTURE ROLE:
#   Design-token contract enforcement at edit time. The repo has NO other
#   ui:tokens coverage: it is not in .github/workflows/ci.yml and not in
#   .githooks/pre-push. Without this hook the contract is a doc nobody runs.
#
# KEY ELEMENTS:
#   - npm run ui:tokens (node scripts/qa/verify-ui-ux-static-tokens.mjs)
#   - exit-code discriminator: FAIL vs LEDGER vs clean
#
# DEPENDENCIES:
#   - jq (hook JSON parse), npm, node
#
# DATA FLOW:
#   Input:
#     stdin: {"tool_name":"Edit","tool_input":{"file_path":"src/..."}}
#     repo:  src/** scanned by the audit script
#   Output:
#     stdout: hook JSON block decision on FAIL, or nothing
#
# CHANGE NOTES:
#   - 2026-11-28: created. Task #2 of the automation-gap set.
#
# AI AGENT NOTES:
#   - Do NOT pass --strict. LEDGER is warn until the backfill reaches zero;
#     auto-flipping is a governed decision (docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md),
#     not a hook's to make.
#   - The audit is a tree scan, so a false "clean" after an unrelated file is
#     still a true clean. Cost is bounded by the script's own runtime.

set -uo pipefail

f=$(jq -r '.tool_input.file_path // empty' 2>/dev/null) || exit 0
[ -n "$f" ] || exit 0

case "$f" in
  src/*.ts|src/*.tsx|src/*.js|src/*.jsx) ;;
  *) exit 0 ;;
esac

out=$(npm run ui:tokens --silent 2>/dev/null)
rc=$?

if [ "$rc" -ne 0 ]; then
  # stderr is discarded so Node DeprecationWarnings cannot pollute the reason.
  # grep filters the audit findings down to the actionable lines.
  # The two seds flatten newlines and escape backslashes/quotes so the emitted
  # JSON stays valid — a literal newline inside a JSON string is a parse error
  # for jq and for the hook consumer.
  findings=$(printf '%s\n' "$out" \
    | grep -E 'Forbidden|off-contract|contrast|contract class|Gate failed|✖|LEDGER' \
    | head -12 \
    | sed -e :a -e N -e '$!ba' -e 's/\n/ \\n/g' -e 's/\\/\\\\/g' -e 's/"/\\"/g')
  printf '{"decision":"block","reason":"npm run ui:tokens FAILED after editing %s:\\n%s\\n\\nRun `npm run ui:tokens` for detail. New files must use primary-*/surface-*/state-* tokens, never slate-*/zinc-*/indigo-* or raw hex."}' "$f" "$findings"
  exit 0
fi