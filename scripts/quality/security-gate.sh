#!/usr/bin/env bash
# ============================================================
# FILE: scripts/quality/security-gate.sh
# PURPOSE:
#   Scoped secret-scanning gate for CapeWise. Wraps the modern Gitleaks
#   interface (gitleaks git / gitleaks dir) so a developer, a hook and CI can
#   ask for the same check with the same exit semantics.
#
#   This is the ON-DEMAND and HOOK-DELEGATED layer. Both .githooks/pre-commit
#   (--staged) and .githooks/pre-push (--full) delegate to this script so secret
#   scanning fails closed when gitleaks is absent. `npm run security:scan`
#   still runs `gitleaks detect` over full history and is what CI's gitleaks
#   action complements. Availability of a scan is NOT authorization to push.
#
# RESPONSIBILITIES:
#   - Modes: staged | worktree | dir <path> | range <rev-list> | full
#   - Detect gitleaks presence and version; BLOCKED (exit 2) when absent unless --allow-fallback
#   - Always pass .gitleaks.toml so reviewed allow-lists are respected
#   - Always --redact: secret VALUES must never reach stdout, logs, CI artifacts or PR text
#   - Reject forbidden sensitive filenames in the staged index
#   - Deterministic exit codes and optional JSON output for CI parsing
#
# EXIT CODES: 0 PASS | 1 FAIL (findings) | 2 BLOCKED (scanner could not run — never a pass) | 3 SKIPPED | 4 NOT_APPLICABLE
#
# USAGE:
#   bash scripts/quality/security-gate.sh [--staged|--worktree|--dir PATH|--range REVS|--full]
#                                         [--allow-fallback] [--json] [--skip]
# ============================================================

set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel 2>/dev/null || pwd)"
CONFIG_PATH="$REPO_ROOT/.gitleaks.toml"
MODE="staged"
TARGET_DIR="$REPO_ROOT"
TARGET_RANGE="HEAD~1..HEAD"
ALLOW_FALLBACK=false
JSON=false
STATUS=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --staged)        MODE="staged"; shift ;;
    --worktree)      MODE="worktree"; shift ;;
    --dir)           MODE="dir"; if [[ $# -ge 2 && "$2" != --* ]]; then TARGET_DIR="$2"; shift 2; else shift; fi ;;
    --range)         MODE="range"; if [[ $# -ge 2 && "$2" != --* ]]; then TARGET_RANGE="$2"; shift 2; else shift; fi ;;
    --full)          MODE="full"; shift ;;
    --allow-fallback) ALLOW_FALLBACK=true; shift ;;
    --json)          JSON=true; shift ;;
    --skip)          echo "STATUS: SKIPPED"; exit 3 ;;
    --help|-h)       sed -n '2,28p' "$0"; exit 0 ;;
    *)
      # Unknown or removed flags must never be swallowed: a silently-ignored option is
      # how a gate stops enforcing while still printing a clean result.
      printf 'BLOCKED - unknown argument: %s\n' "$1" >&2
      sed -n '2,28p' "$0" >&2
      exit 2 ;;
  esac
done

say() { [[ "$JSON" == true ]] || printf '%s\n' "$*"; }
result() { # result PASS|FAIL|BLOCKED|NOT_APPLICABLE "label"
  if [[ "$JSON" == true ]]; then
    printf '{"status":"%s","check":%s}\n' "$1" "$(printf '%s' "$2" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>process.stdout.write(JSON.stringify(d)))')"
  else
    printf '  [%-14s] %s\n' "$1" "$2"
  fi
}

say "# CapeWise security gate — mode: $MODE  repo: $REPO_ROOT"
say "# Redaction is always on; findings report location and rule, never the value."

# 1. Forbidden sensitive filenames in the staged index
STAGED_FORBIDDEN=$(git -C "$REPO_ROOT" diff --cached --name-only 2>/dev/null \
  | grep -E '(\.env(\..+)?$|credentials?_?export\.(json|md)$|seeded_credentials\.json$|\.pem$|\.key$|\.pfx$|\.pkcs12$)' \
  | grep -vE '(^|/)\.env\.(example|sample)$' || true)
if [[ -n "$STAGED_FORBIDDEN" ]]; then
  result FAIL "forbidden sensitive file(s) staged: $(printf '%s' "$STAGED_FORBIDDEN" | tr '\n' ' ')"
  STATUS=1
else
  result PASS "no forbidden sensitive files in the staged index"
fi

# 1b. Unredacted console.log/info/debug calls on sensitive identifiers in server code
SENSITIVE_CONSOLE_REGEX='console\.(log|info|debug)\(.*\b(email|password|pass|token|cleanCode|secret|apiKey|saKey|FIREBASE_SERVICE_ACCOUNT_KEY|idToken|bearer|idOrRegistrationNumber)\b'
SENSITIVE_CONSOLE_HITS=$(grep -rnE --exclude='*.test.ts' --exclude='*.spec.ts' "$SENSITIVE_CONSOLE_REGEX" \
  "$REPO_ROOT/server.ts" "$REPO_ROOT/src/server" 2>/dev/null \
  | grep -vE '^[[:space:]]*//' || true)
if [[ -n "$SENSITIVE_CONSOLE_HITS" ]]; then
  SENSITIVE_CONSOLE_SUMMARY=$(printf '%s\n' "$SENSITIVE_CONSOLE_HITS" | awk -F: '{print $1 ":" $2}' | sed "s|$REPO_ROOT/||g" | head -n 10 | tr '\n' ' ')
  result FAIL "unredacted server console.log on sensitive identifier(s) (use src/server/logger.ts): ${SENSITIVE_CONSOLE_SUMMARY}"
  STATUS=1
else
  result PASS "no unredacted server console.log calls on sensitive identifiers"
fi

# 2. Scanner availability
if ! command -v gitleaks >/dev/null 2>&1; then
  if [[ "$ALLOW_FALLBACK" != true ]]; then
    result BLOCKED "gitleaks not found in PATH — a weaker regex fallback is not a substitute for the mandatory scanner"
    say ""
    say "Install gitleaks (see docs/engineering/SECURITY_AND_GIT_GATES.md), or pass --allow-fallback"
    say "to accept reduced coverage explicitly."
    [[ "$JSON" == true ]] || echo "STATUS: BLOCKED"
    exit 2
  fi
  say "# gitleaks absent — degraded regex fallback accepted via --allow-fallback"
  SECRET_PATTERNS='(ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{82}|sk_live_[0-9a-zA-Z]{24}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----)'
  case "$MODE" in
    staged)   SCAN_INPUT=$(git -C "$REPO_ROOT" diff --cached -U0 2>/dev/null | grep -E "$SECRET_PATTERNS" || true) ;;
    range)    SCAN_INPUT=$(git -C "$REPO_ROOT" log -p "$TARGET_RANGE" 2>/dev/null | grep -E "$SECRET_PATTERNS" || true) ;;
    dir)      SCAN_INPUT=$(grep -rnE "$SECRET_PATTERNS" "$TARGET_DIR" 2>/dev/null | grep -v 'node_modules/' || true) ;;
    *)        SCAN_INPUT=$(git -C "$REPO_ROOT" grep -nE "$SECRET_PATTERNS" 2>/dev/null || true) ;;
  esac
  if [[ -n "$SCAN_INPUT" ]]; then
    result FAIL "fallback pattern scan matched credential-shaped strings ($(printf '%s' "$SCAN_INPUT" | wc -l | tr -d ' ') line(s), values redacted)"
    STATUS=1
  else
    result NOT_APPLICABLE "fallback pattern scan found nothing — coverage is far below gitleaks; do not treat as a clean scan"
  fi
  [[ "$JSON" == true ]] || echo "STATUS: $([[ $STATUS -eq 0 ]] && echo NOT_APPLICABLE || echo FAIL)"
  exit $STATUS
fi

GL_VERSION=$(gitleaks version 2>/dev/null | head -1 | tr -d '\r')
say "# gitleaks ${GL_VERSION:-version unknown}"

GITLEAKS_ARGS=(--redact --no-banner)
if [[ -f "$CONFIG_PATH" ]]; then
  GITLEAKS_ARGS+=(-c "$CONFIG_PATH")
else
  say "# WARNING: no .gitleaks.toml found; default rule set in use"
fi

run() { # run "label" gitleaks-subcommand-and-target...
  # The gitleaks args are assembled HERE, not by the caller: appending flags to
  # GITLEAKS_ARGS after the caller expanded "${GITLEAKS_ARGS[@]}" would be a no-op.
  local label="$1"; shift
  local out rc report="" cmd=("$@")
  if [[ "$JSON" == true ]]; then
    report=$(mktemp)
    cmd+=(--redact --no-banner -f json -r "$report")
    [[ -f "$CONFIG_PATH" ]] && cmd+=(-c "$CONFIG_PATH")
  else
    cmd+=("${GITLEAKS_ARGS[@]}")
  fi
  # Retry up to 3 times if gitleaks panics (e.g. diff parser racing under concurrent
  # index mutation). A panic is a tool failure, not a leak verdict; real findings (rc=1)
  # fail immediately on the first try.
  local try
  for try in 1 2 3; do
    out=$("${cmd[@]}" 2>&1); rc=$?
    if [[ $rc -ne 0 ]] && printf '%s\n' "$out" | grep -q 'panic:'; then
      if [[ $try -lt 3 ]]; then
        say "# WARNING: gitleaks panicked on $label (try $try/3) — retrying..."
        sleep 1
        continue
      fi
    fi
    break
  done
  if [[ $rc -eq 0 ]]; then
    result PASS "$label"
  elif [[ $rc -eq 1 ]]; then
    # rc 1 == leaks found. Report rule + file + line only; values are never surfaced.
    local summary='(rule/file/line unavailable)'
    if [[ -n "$report" && -s "$report" ]]; then
      # shellcheck disable=SC2016
      summary=$(node -e '
        const fs=require("fs");
        let out="(empty report)";
        try{
          const raw=fs.readFileSync(process.argv[1],"utf8").trim();
          const j=JSON.parse(raw);
          // Verified schema for this build: RuleID / StartLine / File (PascalCase);
          // Match and Secret already read "REDACTED" because --redact is applied at
          // report-generation time. Never surface Match, Secret or Description.
          const arr=Array.isArray(j)?j:(j.findings||[]);
          out=arr.slice(0,12)
            .map(f=>`${f.RuleID||f.ruleId||f.rule||"?"}@${f.File||f.file||f.Path||"?"}:${f.StartLine||f.line||f.Line||"?"}`).join(" ") || "(report empty)";
        }catch(e){out="(unparsable report)"}
        process.stdout.write(out);
      ' "$report" 2>/dev/null || echo '(report parse failed)')
    fi
    result FAIL "$label — findings (values redacted): ${summary}"
    STATUS=1
  else
    result BLOCKED "$label — gitleaks exited $rc (tool failure, not a verdict): $(printf '%s\n' "$out" | tail -2 | tr '\n' ' ')"
    # A scanner that never ran cannot certify a clean tree. BLOCKED is recorded for every
    # mode: the previous code only raised the exit status under `--strict`, so default mode
    # left STATUS at 0 and the script printed "✅ STATUS: PASS" and exited 0 after a tool
    # failure — a fail-open of exactly the class AGENTS.md §18.6 forbids. That flag was
    # removed as part of this fix because nothing passed it and it did nothing. A real
    # finding (1) stays the stricter verdict when both occur.
    if [[ $STATUS -eq 0 ]]; then STATUS=2; fi
  fi
  # stdout/stderr silenced: this machine routes rm through a Trash interceptor that
  # prints a banner, which would corrupt --json output.
  [[ -n "$report" ]] && rm -f "$report" >/dev/null 2>&1
}

case "$MODE" in
  staged)   run "staged index"            gitleaks git --staged "$REPO_ROOT" ;;
  worktree) run "uncommitted worktree"    gitleaks git --pre-commit "$REPO_ROOT" ;;
  dir)      run "filesystem: $TARGET_DIR" gitleaks dir "$TARGET_DIR" ;;
  range)    run "commit range: $TARGET_RANGE" gitleaks git --log-opts="$TARGET_RANGE" "$REPO_ROOT" ;;
  full)     run "recent history (-500)"   gitleaks git --log-opts="-500" "$REPO_ROOT"
            run "working tree"            gitleaks dir "$REPO_ROOT" ;;
esac

say ""
case $STATUS in
  0) VERDICT=PASS ;;
  1) VERDICT=FAIL ;;
  2) VERDICT=BLOCKED ;;
  3) VERDICT=SKIPPED ;;
  4) VERDICT=NOT_APPLICABLE ;;
  *) VERDICT=FAIL ;;
esac
if [[ "$JSON" == true ]]; then
  printf '{"status":"%s","mode":"%s"}\n' "$VERDICT" "$MODE"
elif [[ $STATUS -eq 0 ]]; then
  echo "✅ STATUS: PASS — $MODE scanned clean."
elif [[ $STATUS -eq 2 ]]; then
  echo "⛔ STATUS: BLOCKED — a scanner could not run. This is NOT a pass; fix the tool and re-run."
else
  echo "❌ STATUS: FAIL — remediate findings; do not allow-list without review, and never rewrite history to hide a secret."
fi
exit $STATUS
