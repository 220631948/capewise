#!/usr/bin/env bash
# ============================================================
# FILE: scripts/discover-instructions.sh
# PURPOSE: Compatibility wrapper. The single implementation of directory-scoped
#          instruction discovery lives at scripts/quality/discover-instructions.sh
#          alongside the other quality gates. Do not add logic here.
# LAST-VERIFIED: 2026-10-09
# CHANGE NOTES: 2026-10-09: two divergent helpers existed (this one dumped contents by
#          default, the scripts/quality/ one listed paths but enumerated only tracked
#          files). Merged into scripts/quality/; this path is retained as a forwarder
#          because it was already cited by AGENTS.md §20.4.
# ============================================================
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$DIR/quality/discover-instructions.sh" "$@"
