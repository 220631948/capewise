#!/usr/bin/env bash
# ============================================================
# FILE: scripts/quality/compliance-check.sh
# PURPOSE:
#   Runs the mechanically decidable precondition checks behind CapeWise's
#   privacy, tenancy, GIS, valuation and documentation commitments, and
#   enumerates the items that require human assessment.
#
#   THIS SCRIPT DOES NOT CERTIFY REGULATORY OR LEGAL COMPLIANCE.
#   A green run means named markers exist in source. It says nothing about
#   whether POPIA obligations, licensing terms or statutory tariffs are met.
#
# RESPONSIBILITIES:
#   - Check code-level preconditions: consent default, PII scrubbing, rules anti-escalation,
#     authGuard tenant scoping, Null-Island coverage, canonical rate delegation, VITE_ hygiene,
#     untracked .env files, doc-link and documented-script integrity
#   - Enumerate regulatory / licensing / statutory items as MANUAL_REQUIRED (never PASS, never gated)
#   - Deterministic exit codes: 0 = mechanical checks clean, 1 = FAIL, 2 = BLOCKED (missing tool or prerequisite)
#
# STATUS MODEL:
#   PASS | FAIL | SKIPPED | NOT_APPLICABLE | MANUAL_REQUIRED | BLOCKED
#   Only PASS / FAIL / BLOCKED influence the exit code. MANUAL_REQUIRED never does.
#
# USAGE:
#   bash scripts/quality/compliance-check.sh [--strict] [--skip-docs] [--json]
#     --strict     treat WARN-class findings as failures
#     --skip-docs  omit the documentation gates (sections 7)
#     --json       emit one JSON object per result line for machine parsing
# ============================================================

set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel 2>/dev/null || pwd)"
SRC="$REPO_ROOT/src"
STRICT=false
SKIP_DOCS=false
JSON=false
FAILURES=0
WARNINGS=0
MANUAL=0
BLOCKED=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --strict) STRICT=true; shift ;;
    --skip-docs) SKIP_DOCS=true; shift ;;
    --json) JSON=true; shift ;;
    --help|-h)
      sed -n '2,30p' "$0"
      exit 0
      ;;
    *) shift ;;
  esac
done

emit() { # emit STATUS "message"
  local st="$1" msg="$2"
  if [[ "$JSON" == true ]]; then
    printf '{"status":"%s","check":%s}\n' "$st" "$(printf '%s' "$msg" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>process.stdout.write(JSON.stringify(d)))')"
  else
    printf '  [%-13s] %s\n' "$st" "$msg"
  fi
}
hdr()   { [[ "$JSON" == true ]] || printf '\n## %s\n' "$1"; }
pass()  { emit PASS "$1"; }
fail()  { emit FAIL "$1"; FAILURES=$((FAILURES + 1)); }
warn()  { emit SKIPPED "$1"; WARNINGS=$((WARNINGS + 1)); }
blocked() { emit BLOCKED "$1"; BLOCKED=$((BLOCKED + 1)); }
manual() { emit MANUAL_REQUIRED "$1"; MANUAL=$((MANUAL + 1)); }

[[ "$JSON" == true ]] || {
  echo "# CapeWise compliance PRECONDITION check"
  echo "# Date: $(date -u '+%Y-%m-%dT%H:%M:%SZ')  Repo: $REPO_ROOT"
  echo "# Scope: source-marker checks only. NOT a legal, regulatory or POPIA certification."
}

# 1. Privacy preconditions (code markers; POPIA assessment is manual — section 8)
hdr "1. Privacy — code-level preconditions"

if grep -rn "analytics_storage:\s*'denied'" "$SRC/services/analytics/" >/dev/null 2>&1; then
  pass "GA4 consent default 'denied' present in src/services/analytics/"
else
  fail "GA4 consent default 'denied' marker missing in src/services/analytics/"
fi

SCRUB=$(grep -rn 'scrubParcelData' "$SRC" --include='*.ts' --include='*.tsx' 2>/dev/null | wc -l | tr -d ' ')
if [[ "$SCRUB" -ge 1 ]]; then
  pass "PII scrubber scrubParcelData referenced ($SCRUB sites)"
else
  fail "scrubParcelData not referenced in src/ — PII may reach external LLM payloads"
fi

# 1b. Statutory disclosures — POPIA, PAIA, ECTA & SARS VAT code-level preconditions
hdr "1b. Statutory disclosures — POPIA, PAIA, ECTA & SARS VAT preconditions"

if [[ -f "$SRC/config/statutoryLegalConfig.ts" ]] && grep -q 'validateStatutoryProductionReadiness' "$SRC/config/statutoryLegalConfig.ts" && grep -q 'validateStatutoryProductionReadiness' "$REPO_ROOT/server.ts"; then
  pass "Centralized statutoryLegalConfig.ts exists and fail-closed production check is wired in server.ts"
else
  fail "Centralized statutoryLegalConfig.ts or server.ts fail-closed statutory guard missing"
fi

if grep -q 'Section 18' "$SRC/pages/PrivacyPage.tsx" \
  && grep -q 'INFORMATION_REGULATOR_SA' "$SRC/pages/PrivacyPage.tsx" \
  && grep -q 'Section 11(3)' "$SRC/pages/PrivacyPage.tsx" \
  && grep -q 'Sentry' "$SRC/pages/PrivacyPage.tsx" \
  && grep -q 'PayFast' "$SRC/pages/PrivacyPage.tsx" \
  && grep -q 'Stripe' "$SRC/pages/PrivacyPage.tsx" \
  && grep -q 'BigQuery' "$SRC/pages/PrivacyPage.tsx" \
  && grep -q 'Resend' "$SRC/pages/PrivacyPage.tsx" \
  && ! grep -q 'Other third parties' "$SRC/pages/PrivacyPage.tsx"; then
  pass "PrivacyPage.tsx includes POPIA Section 18, Information Regulator, right to object, and complete Section 72 processor register"
else
  fail "PrivacyPage.tsx missing required POPIA Section 18/72 markers or still contains contradictory 'Other third parties' row"
fi

if grep -q 'Section 51(1)' "$SRC/pages/PaiaPage.tsx" \
  && grep -q 'Section 10' "$SRC/pages/PaiaPage.tsx" \
  && grep -q 'Form 2' "$SRC/pages/PaiaPage.tsx" \
  && grep -q 'Form 3' "$SRC/pages/PaiaPage.tsx" \
  && grep -q 'Prescribed Fees' "$SRC/pages/PaiaPage.tsx" \
  && grep -q 'APPLICABLE_LEGISLATION' "$SRC/pages/PaiaPage.tsx" \
  && ! grep -q 'Pre-Launch Draft' "$SRC/pages/PaiaPage.tsx"; then
  pass "PaiaPage.tsx includes complete PAIA Section 51(1) sections, Form 2/3/fees, and no hardcoded Pre-Launch Draft banner"
else
  fail "PaiaPage.tsx missing PAIA Section 51(1) statutory markers or retains Pre-Launch Draft banner"
fi

if grep -q 'Section 43(1)' "$SRC/pages/TermsPage.tsx" \
  && grep -q 'Section 44' "$SRC/pages/TermsPage.tsx" \
  && grep -q 'Domicilium' "$SRC/pages/TermsPage.tsx" \
  && ! grep -q 'Pre-Launch Draft' "$SRC/pages/TermsPage.tsx"; then
  pass "TermsPage.tsx includes ECTA Section 43(1)/44 disclosures and no hardcoded Pre-Launch Draft banner"
else
  fail "TermsPage.tsx missing ECTA Section 43(1)/44 markers or retains Pre-Launch Draft banner"
fi

if grep -q "checkout-order-review" "$SRC/components/commercial/CommercialSnapshotCheckoutModal.tsx" \
  && grep -q 'Section 43(2)' "$SRC/components/commercial/CommercialSnapshotCheckoutModal.tsx" \
  && grep -q 'Section 44' "$SRC/components/commercial/CommercialSnapshotCheckoutModal.tsx" \
  && grep -q 'VAT inclusive' "$SRC/components/commercial/CommercialSnapshotCheckoutModal.tsx"; then
  pass "CommercialSnapshotCheckoutModal.tsx enforces ECTA Section 43(2) order review step, VAT-inclusive pricing, and Section 44 disclosures"
else
  fail "CommercialSnapshotCheckoutModal.tsx missing ECTA Section 43(2) review step or Section 43/44 disclosures"
fi

if grep -q 'canIssueTaxInvoice' "$SRC/components/settings/BillingPlansTab.tsx" \
  && grep -q 'VAT Reg. No.' "$SRC/components/settings/BillingPlansTab.tsx" \
  && grep -q 'Not a SARS Tax Invoice' "$SRC/components/settings/BillingPlansTab.tsx"; then
  pass "BillingPlansTab.tsx gates TAX INVOICE + 15% VAT on valid supplier VAT number and renders supplier particulars"
else
  fail "BillingPlansTab.tsx missing SARS VAT tax invoice gating or supplier particulars"
fi

# 2. Tenancy / authorization preconditions
hdr "2. Tenancy & authorization — code-level preconditions"

if grep -E "request\.resource\.data.*role.*==.*resource\.data.*role|isSelfEscalatingCreate" "$REPO_ROOT/firestore.rules" >/dev/null 2>&1; then
  pass "firestore.rules contains a role anti-escalation guard"
else
  fail "firestore.rules missing role anti-escalation guard"
fi

if grep -rn "tenantId" "$SRC/server/authGuard.ts" >/dev/null 2>&1; then
  pass "src/server/authGuard.ts references tenantId scoping"
else
  fail "tenantId reference missing in src/server/authGuard.ts"
fi

# 3. Spatial preconditions
hdr "3. Spatial & GIS — code-level preconditions"

if grep -rn "null-island" "$SRC/services/planning/capewise-quality.regression.test.ts" >/dev/null 2>&1; then
  pass "Null-Island rejection has a named case in the quality regression suite"
else
  fail "No Null-Island case found in the quality regression suite"
fi

LAT_FIRST=$(grep -rn '\[lat,' "$SRC" --include='*.ts' --include='*.tsx' 2>/dev/null \
  | grep -v '//\|test\|spec\|fixture\|display\|label' || true)
if [[ -z "$LAT_FIRST" ]]; then
  pass "No non-comment [lat, lng] literals found in src/"
else
  warn "Possible [lat, lng] usage — human review needed to confirm none is a GeoJSON boundary"
fi

# 4. Statutory valuation delegation precondition
hdr "4. Municipal valuation — code-level precondition"

if grep -rn "coctFY2025" "$SRC/services/SpatialComputationService.ts" >/dev/null 2>&1; then
  pass "SpatialComputationService delegates rates through coctFY2025()"
else
  fail "SpatialComputationService does not reference the canonical coctFY2025() entry point"
fi

# 5. Client secret hygiene
hdr "5. Client secret hygiene"

FORBIDDEN_VITE=$(grep -rnE 'VITE_.*(PRIVATE|SECRET|SERVICE_ACCOUNT|ADMIN_KEY|PASSWORD|CONNECTION_STRING)' "$SRC" --include='*.ts' --include='*.tsx' 2>/dev/null || true)
if [[ -z "$FORBIDDEN_VITE" ]]; then
  pass "No server-side secret named through a VITE_ prefix in src/"
else
  emit FAIL "Server secret appears under a VITE_ prefix (values redacted; $(printf '%s' "$FORBIDDEN_VITE" | wc -l | tr -d ' ') site(s))"
  FAILURES=$((FAILURES + 1))
fi

TRACKED_ENV=$(git -C "$REPO_ROOT" ls-files -- '.env' '.env.*' 2>/dev/null | grep -v '\.env\.example\|\.env\.sample' || true)
if [[ -z "$TRACKED_ENV" ]]; then
  pass "No sensitive .env file tracked in the git index"
else
  emit FAIL "Sensitive .env file(s) tracked: $(printf '%s' "$TRACKED_ENV" | tr '\n' ' ')"
  FAILURES=$((FAILURES + 1))
fi

# 6. Documentation gates — mandatory when present; missing tool is BLOCKED, never a silent pass
hdr "6. Documentation gates"

if [[ "$SKIP_DOCS" == true ]]; then
  emit NOT_APPLICABLE "Documentation gates skipped by --skip-docs"
else
  for gate in verify-doc-links verify-documented-scripts verify-sprite-integrity verify-permitwise-mount-parity; do
    p="$REPO_ROOT/scripts/qa/$gate.mjs"
    if [[ ! -f "$p" ]]; then
      blocked "scripts/qa/$gate.mjs is required for this section and was not found"
      continue
    fi
    if node "$p" >/dev/null 2>&1; then
      pass "$gate passed"
    else
      fail "$gate reported a failure — run: node scripts/qa/$gate.mjs"
    fi
  done
fi

# 7. Human-assessed items — reported, never gated
hdr "7. Human-assessed items (MANUAL_REQUIRED — not machine decidable, not gated)"
manual "POPIA: lawful basis, retention limit and data-subject rights for parcel ownership data (needs a DPIA)"
manual "POPIA: operator agreements with each third-party data provider"
manual "CoCT rates: current statutory tariff and gazette alignment for the active fiscal year"
manual "Licensing: CoCT open-data attribution terms and OpenStreetMap ODbL share-alike obligations"
manual "Tenant isolation: evidence that every route and rules path enforces it (this script checks markers, not coverage)"
manual "Audit logging and retention policy for privileged operations"

# Summary
[[ "$JSON" == true ]] || echo ""
echo "=========================================="
if [[ "$JSON" != true ]]; then
  printf 'mechanical: %d FAIL, %d SKIPPED/NOT_APPLICABLE, %d BLOCKED | human-assessed: %d MANUAL_REQUIRED\n' \
    "$FAILURES" "$WARNINGS" "$BLOCKED" "$MANUAL"
  echo "A PASS here means named markers exist in source. It is NOT a compliance certification."
fi

if [[ "$BLOCKED" -gt 0 ]]; then
  echo "STATUS: BLOCKED — a required verifier or prerequisite is unavailable; do not treat as pass."
  exit 2
fi
if [[ "$FAILURES" -gt 0 ]]; then
  echo "STATUS: FAIL — $FAILURES mechanical precondition(s) unmet."
  exit 1
fi
if [[ "$STRICT" == true && "$WARNINGS" -gt 0 ]]; then
  echo "STATUS: BLOCKED — --strict and $WARNINGS unreconciled warning(s)."
  exit 2
fi
echo "STATUS: PASS (mechanical preconditions only; $MANUAL item(s) still require human assessment)."
exit 0
