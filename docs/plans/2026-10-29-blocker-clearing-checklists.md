<!--
FILE: docs/plans/2026-10-29-blocker-clearing-checklists.md
PURPOSE:
  Blocker-clearing checklists for RISK-019 (GitHub Actions runner outage) and RISK-020 (firestore.rules deploy).
  Follows DEC-018 (keep schedules failing loudly, use local gates + --admin bypass).
  References 11-RISK-ASSUMPTION-DECISION-REGISTER.md.

CHANGE NOTES:
  - 2026-10-29: Initial creation per user request.
-->

# Blocker-Clearing Checklists (2026-10-29)

**References:** [`docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md`](../planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md) — `RISK-019`, `RISK-020`, `DEC-018`  
**Decision:** `DEC-018` — Keep schedules failing loudly; use local gates + explicit `--admin` bypass until runner capacity restored.

> **Note:** `scripts/firestore_rules.static.test.ts` is **not** wired into `npm run test:quality` (see test header). Run it directly with `npx tsx --test scripts/firestore_rules.static.test.ts`.

---

## RISK-019: Account-Level GitHub Actions Runner Outage

**Status:** OPEN (HIGH)  
**Severity:** HIGH  
**Impact:** Required status check `CI & Security Checks` (context from `ci.yml`) cannot be satisfied. Every merge to `master`/`main` needs restored Actions capacity or operator `--admin` bypass. Jules auto-merge automation is silently inoperative.

### Pre-flight Verification
- [ ] **Confirm rule set**: Verify branch protection rule `Protect Default Branch (master & main)` (id `22940676`) requires context `CI & Security Checks` with `strict_required_status_checks_policy: true`.
- [ ] **Check runner capacity**: Run `gh api /repos/{owner}/{repo}/actions/runners` — expect `total_count: 0` or runners unavailable. Document result.
- [ ] **Check recent workflow runs**: Sample last ~10 runs on `master`/`main` via `gh run list --limit 10 --branch master` (and `main` if exists). Confirm no successful `CI & Security Checks` contexts recorded on real workflow events (Dependabot dynamic jobs may pass).
- [ ] **Inspect failing job**: Pick a recent failed run and inspect `Lint, Typecheck & Build` job — expect `runner_id: 0`, `runner_name: ""`, `steps: []` after ~3s.
- [ ] **Verify automation state**: Confirm scheduled workflows (`auto-merge-jules.yml`, `update-jules-prs.yml`, `jules-pr-reconcile.yml`, `dependabot-automerge.yml`) are present but not executing merge steps.

### Local Gates (Required Before Merge)
- [ ] **ESLint**: `npx eslint "src/" --quiet` — must pass with 0 errors
- [ ] **TypeScript**: `npx tsc --noEmit` — must pass with 0 errors  
- [ ] **Build**: `npm run build` — must succeed
- [ ] **Quality regression**: `npm run test:quality` — must pass (132/132 expected per recent verification)
- [ ] **Security scan**: `npm run security:scan` (gitleaks) — must pass
- [ ] **Security gate (staged/worktree)**: `npm run security:gate -- --staged` — must be clean
- [ ] **Compliance check**: `npm run compliance:check` — review MANUAL_REQUIRED items (never gate)
- [ ] **Docs links**: `npm run docs:links` — must pass with 0 failures
- [ ] **Governance leak check**: `npm run governance:gate -- --dir .` — must pass
- [ ] **Firestore rules static test** (if rules changed): `npx tsx --test scripts/firestore_rules.static.test.ts` — see RISK-020

### Merge Procedure (With Outage)
- [ ] **Prepare PR**: Ensure branch is rebased onto resolved trunk (`git fetch --all --prune`, rebase onto `origin/HEAD`)
- [ ] **Run all local gates**: Execute checklist above, paste output tails in PR description
- [ ] **Update branch if needed**: If PR shows "expected" status checks, run `gh pr update-branch <PR_NUMBER>` to trigger check recording
- [ ] **Request admin bypass**: With local gate evidence attached, use `gh pr merge <PR_NUMBER> --admin --merge` (or appropriate merge strategy). Document bypass reason in merge commit/PR notes.
- [ ] **Record evidence**: In merge commit message or PR comment, explicitly state "Local gates passed + operator --admin bypass due to RISK-019 (Actions runner outage)". Update `docs/planning/13-TRACEABILITY-MATRIX.md` §10 if applicable.
- [ ] **Verify post-merge**: Confirm merge succeeded and branch protection was bypassed as expected.

### Ongoing Monitoring
- [ ] **Track runner recovery**: Monitor GitHub Actions status and `/actions/runners` for capacity restoration
- [ ] **Keep schedules loud**: Do **NOT** disable scheduled workflows per DEC-018. They must remain failing visibly.
- [ ] **Update risk status**: When runners are restored and `CI & Security Checks` context records successfully on real events, update `RISK-019` status in `11-RISK-ASSUMPTION-DECISION-REGISTER.md` and remove bypass requirement.

### Rollback Notes
- If merge causes issues and runners are still down, use standard rollback procedures. Admin bypass may be needed again if branch protection is re-applied.

---

## RISK-020: Firestore Rules Deploy

**Status:** CLOSED IN SOURCE (2026-10-27, commit `8187663` / PR #500) — **NOT DEPLOYED**  
**Severity:** CRITICAL (historical)  
**Issue:** `firestore.rules` previously allowed any authenticated user to create rows in `impersonation_logs`. Fixed to `allow create: if false;` with Admin SDK writes only. Static test corrected but not wired to `test:quality`.

### Pre-Deployment Verification
- [ ] **Verify source fix**: Confirm `firestore.rules` line ~216 has `allow create: if false;` for `impersonation_logs` match block
- [ ] **Run static test**: `npx tsx --test scripts/firestore_rules.static.test.ts` — all 6 tests must pass
- [ ] **Review rules diff**: `git diff firestore.rules` to confirm only intended changes
- [ ] **Check other affected rules**: Verify `__platform__/superadmin/auditLogs`, `auditLogs`, `tenant_invites`, `invites`, `audit_logs`, `system_internal/auditLogs` remain properly locked per test expectations
- [ ] **Confirm Admin SDK usage**: Verify `server.ts:8693` uses Admin SDK for impersonation log writes (bypasses rules) — source inspection done per risk register

### Deployment Steps
- [ ] **Authenticate**: Ensure Firebase CLI authenticated (`firebase login`) and project set (`firebase use capewise-fd-dev`)
- [ ] **Deploy rules only**: `firebase deploy --only firestore:rules`
- [ ] **Capture deployment output**: Save full output for audit trail
- [ ] **Verify deployment**: Check Firebase Console → Firestore → Rules shows updated rules with timestamp

### Post-Deployment Verification
- [ ] **Emulator/client deny test** (if possible): Test client SDK create attempt against `impersonation_logs` should be denied
- [ ] **Admin SDK write test**: Verify server-side Admin SDK writes still succeed (functional check)
- [ ] **Update risk status**: Once deployed and verified, update `RISK-020` status in `11-RISK-ASSUMPTION-DECISION-REGISTER.md` from "CLOSED IN SOURCE" to "CLOSED (DEPLOYED)" with deployment date/commit
- [ ] **Consider wiring test**: Decide whether to add `scripts/firestore_rules.static.test.ts` to `test:quality` (separate authorization per risk register — `ENAB-024`-class work)

### Rollback Notes
- If deployment causes issues, previous rules version can be rolled back via Firebase Console or redeploy from prior commit
- The `if false` rule is safe (denies all client writes) — Admin SDK bypass is unaffected

---

## Verification Commands (Quick Reference)

```bash
# RISK-019 local gates
npx eslint "src/" --quiet
npx tsc --noEmit
npm run build
npm run test:quality
npm run security:scan
npm run security:gate -- --staged
npm run compliance:check
npm run docs:links
npm run governance:gate -- --dir .

# RISK-020
npx tsx --test scripts/firestore_rules.static.test.ts
firebase deploy --only firestore:rules
```

**Last Updated:** 2026-10-29  
**Owner:** DevOps Lead (RISK-019) / Security Eng (RISK-020)  
**Status:** Ready for execution

---

## Findings (2026-10-29)

- **RES-004 Outreach Prep:** RFI document, vendor tracking matrix, email templates (all 4 vendors), test cases, evaluation scoring rubric, and POPIA/compliance checklists are complete and ready for manual dispatch. All vendors marked as "Prep complete - ready for manual dispatch". No automated emails sent (as instructed). Legal review required before signing any data license. Focus on explicit caching rights for hybrid DB model.
