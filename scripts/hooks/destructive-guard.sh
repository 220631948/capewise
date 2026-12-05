#!/usr/bin/env bash
# ============================================================
# FILE: scripts/hooks/destructive-guard.sh
# PURPOSE:
#   Claude Code PreToolUse hook (matcher Bash). Denies shell commands whose
#   effect is unrecoverable or outside the sandbox's intent: filesystem
#   wipes, git history rewrites, force pushes, database drops, and
#   destructive git checkouts/resets.
#
# RESPONSIBILITIES:
#   - Read tool_input.command from the hook JSON on stdin
#   - Deny (permissionDecision deny) on the destructiveness patterns below
#   - Allow everything else, silently
#
# ARCHITECTURE ROLE:
#   PreToolUse is the only hook event that can stop a command BEFORE it runs.
#   PostToolUse and Stop hooks fire after the damage, so this is the correct
#   place for a destructive-operation guard.
#
# KEY ELEMENTS:
#   - CASE_INSENSITIVE-ish pattern list matched with grep -E on a
#     newline-normalised command string
#   - Emits hookSpecificOutput.permissionDecision = deny (PreToolUse contract;
#     the top-level "decision":"block" field is deprecated for PreToolUse)
#
# DEPENDENCIES:
#   - jq (hook JSON parse), grep
#
# DATA FLOW:
#   Input:
#     stdin: {"tool_name":"Bash","tool_input":{"command":"..."}}
#   Output:
#     stdout: hook JSON deny decision, or nothing
#
# CHANGE NOTES:
#   - 2026-11-28: created. Task #2 of the automation-gap set.
#   - 2026-11-28: two matching bugs found by pipe test and fixed before the
#     hook was wired. (1) A multi-line pattern argument made grep treat the
#     blank line as an EMPTY pattern, which matches every command and denied
#     everything. (2) Joining the array into one pattern with spaces broke
#     [[:space:]]+ matching, so the hook silently allowed every rm/reset/push.
#     Now one grep per element.
#   - 2026-11-29: re-verified in a fresh session. Two patterns added for
#     relative-root wipes (`rm -rf .`, `rm -rf ./*`) that the leading-`/`
#     anchor missed. Verified `rm -rf ./dist` still passes.
#
# AI AGENT NOTES:
#   - This is an allow-by-default denylist. It is a speed bump against
#     careless unrecoverable commands, NOT a security boundary; a determined
#     operator can always reword a command.
#   - The patterns are matched as substrings of the whole command, so a
#     legitimate `rm ./dist -rf` sequenced after `rm -rf /` style debris is
#     rare enough not to warrant balanced-bracket parsing.

set -uo pipefail

cmd=$(jq -r '.tool_input.command // empty' 2>/dev/null) || exit 0
[ -n "$cmd" ] || exit 0

# Bash array, one ERE per element. NOT a multi-line string: GNU grep treats each
# newline in a pattern argument as a separate pattern, so a multiline string with
# a blank line hands grep an EMPTY pattern — which matches every line and makes
# this hook deny everything.
PATTERNS=(
  'rm[[:space:]]+-[a-z]*r[a-z]*f[[:space:]]+/'
  'rm[[:space:]]+-[a-z]*f[a-z]*r[[:space:]]+/'
  # Relative-root wipes. The two patterns above anchor on `/` immediately after
  # the flags, so they only catch root-absolute paths — `rm -rf ./src` and
  # `rm -rf ./*` used to slip through, and `./src` is a far more plausible
  # careless command in this repo than `rm -rf /`. `rm -rf ./dist` and
  # `rm -rf ./src` are still allowed: `([[:space:]]|$)` needs the path to END
  # at the slash, so an ordinary build clean is never blocked.
  'rm[[:space:]]+-[a-z]*[rf][a-z]*[rf][[:space:]]+\./?\*'
  'rm[[:space:]]+-[a-z]*[rf][a-z]*[rf][[:space:]]+\./?([[:space:]]|$)'
  'rm[[:space:]]+--no-preserve-root'
  'git[[:space:]]+reset[[:space:]]+--hard([[:space:]]|$)'
  'git[[:space:]]+clean[[:space:]]+-[a-z]*[fdxq]'
  'git[[:space:]]+push([[:space:]]+[^[:space:]]+)*[[:space:]]+--force([[:space:]]|$)'
  'git[[:space:]]+push([[:space:]]+[^[:space:]]+)*[[:space:]]+-f([[:space:]]|$)'
  'git[[:space:]]+checkout[[:space:]]+--([[:space:]]|$)'
  'git[[:space:]]+branch[[:space:]]+-D([[:space:]]|$)'
  'git[[:space:]]+filter-branch'
  'git[[:space:]]+reflog[[:space:]]+expire'
  'git[[:space:]]+update-ref[[:space:]]+-d'
  'dropdb([[:space:]]|$)'
  'drop[[:space:]]+(database|table)([[:space:]]|$)'
  'mkfs\.'
  'dd[[:space:]]+if='
  ':\(\)[[:space:]]*\{[[:space:]]*:\|:&[[:space:]]*\}'
)

for re in "${PATTERNS[@]}"; do
  if printf '%s' "$cmd" | grep -Eiq "$re"; then
    printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Destructive command blocked by scripts/hooks/destructive-guard.sh. If this is genuinely required, run it from your own terminal."},"systemMessage":"destructive-guard.sh denied a Bash command"}'
    exit 0
  fi
done

exit 0