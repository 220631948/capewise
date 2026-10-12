#!/usr/bin/env bash
# ============================================================
# FILE: scripts/discover-agents.sh
# PURPOSE: Convenience alias. Forwards to the single implementation at
#          scripts/quality/discover-instructions.sh. No logic belongs here.
# LAST-VERIFIED: 2026-10-09
# ============================================================
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$DIR/quality/discover-instructions.sh" "$@"
