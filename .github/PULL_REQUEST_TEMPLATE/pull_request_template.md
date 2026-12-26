<!--
============================================================
FILE: .github/PULL_REQUEST_TEMPLATE/pull_request_template.md
PURPOSE:
  PR checklist enforcing repo contracts: gates green, FILE headers
  truthful, no secrets, trunk-safe base. Rendered by GitHub on
  every new pull request.

RESPONSIBILITIES:
  - Remind authors of gates, headers, and tenancy implications

ARCHITECTURE ROLE:
  Served by GitHub PR UI; complements required status checks.

KEY ELEMENTS:
  - Summary, verification, checklist (gates/headers/secrets/roles)

DEPENDENCIES:
  - AGENTS.md sections 10 (headers) and 14 (gates, trunk)

DATA FLOW:
  Input:
    Author-filled sections
  Output:
    Reviewable PR body

CHANGE NOTES:
  - Keep the gate commands byte-identical to ci.yml/AGENTS.md 14

AI AGENT NOTES:
  - Fill Verification with pasted command tails, never bare claims
============================================================
-->

## Summary
<!-- What changes and why. Link issues/ADRs. -->

## Verification
<!-- Paste tails, not claims. -->
- `npm run typecheck` → exit (paste tail):
- `npm run lint` → exit (paste tail):
- `npm run test:discover` → exit (paste tail):
- CI (`CI & Security Checks` — `lint-typecheck-build`, 4-shard `tests`, `security-compliance`, `a11y-audit`, `functions-build`; CodeQL, GitGuardian): link or status

## Checklist
- [ ] `npm run typecheck` exit 0 on a clean tree
- [ ] `npm run lint` exit 0
- [ ] `npm run test:discover` exit 0 (or `npm run gates` exit 0)
- [ ] Every touched/added source file carries a truthful `FILE:` header (AGENTS.md → "File Documentation Headers")
- [ ] No secrets, tokens, or connection strings in the diff (Gitleaks-gated)
- [ ] Base is `master`; branch rebased (`git pull --rebase origin master`), no merge bubbles
- [ ] Role/tenancy impact considered (`super_admin` / `tenant_admin` / `standard_user`); no write-escalation paths
- [ ] Spatial changes keep EPSG:4326 interchange + `[0,0]` rejection intact
- [ ] No hardcoded CoCT rate factors (delegate to `coctFY2025()`)
