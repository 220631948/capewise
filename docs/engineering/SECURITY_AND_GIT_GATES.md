<!--
FILE: docs/engineering/SECURITY_AND_GIT_GATES.md
PURPOSE: DevSecOps security scanning, compliance verification, Git trunk protection, and PR governance protocols for CapeWise.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: 2026-10-09: Created per Master Task v3.0 DevSecOps and Git safety governance specification.
-->

# CapeWise Security, Secrets, and Git Safety Protocol

This document establishes the mandatory security scanning, compliance validation, Git trunk protection, and Pull Request (PR) governance workflows for all coding agents and human contributors on the CapeWise platform.

---

## 1. Non-Negotiable Git Invariants

1. **Trunk Protection Invariant:**
   - **NEVER** commit, rebase, or work directly on trunk (`master` or `main`).
   - Dynamic trunk resolution is mandatory: run `git rev-parse --abbrev-ref origin/HEAD` (currently resolving to `origin/master`).
   - Never hardcode branch names in automated commands.
2. **Dedicated Short-Lived Branches:**
   - All work must occur on dedicated branches: `feat/*`, `fix/*`, `chore/*`.
   - Before branching, always fetch upstream: `git fetch --all --prune`.
   - Base branches on the freshest upstream tracking branch, never on stale local state.
3. **Prohibited Autonomous Actions:**
   Without explicit, in-session user authorization, agents must **NEVER**:
   - Run `git push` or `git push --force`.
   - Perform automated `git merge` or `git rebase` into shared branches.
   - Automatically resolve semantic merge conflicts.
   - Delete local or remote branches.
   - Execute deployment scripts (`npm run deploy:*`).
   - Discard uncommitted user changes or stashes (`git reset --hard`, `git clean -fd`).

---

## 2. Pre-Integration & PR Discovery Checklist

Before any integration, PR creation, or branch handoff, execute the following 10-step inspection:

```bash
# 1. Verify working-tree cleanliness
git status --short

# 2. Inspect current branch and commit HEAD
git branch -vv
git log -1 --oneline

# 3. Verify remote configurations
git remote -v

# 4. Resolve canonical upstream trunk dynamically
TRUNK=$(git rev-parse --abbrev-ref origin/HEAD)
echo "Current trunk reference: $TRUNK"

# 5. Fetch remote state
git fetch --all --prune

# 6. Check divergence between local branch and upstream tracking
git log HEAD..@{u} --oneline 2>/dev/null || echo "No upstream branch configured"
git log @{u}..HEAD --oneline 2>/dev/null || echo "Local changes unpushed"

# 7. Discover associated GitHub Pull Requests (if gh CLI is available)
if command -v gh >/dev/null 2>&1; then
  CURRENT_BRANCH=$(git branch --show-current)
  gh pr list --head "$CURRENT_BRANCH" --state open || echo "PR state query failed"
else
  echo "gh CLI unavailable: Pull Request state unknown (do not assume none exists)"
fi
```

### Remote Unreachable Handling
If remote access fails due to credentials, offline sandbox, or network limitations, report:
> **PR State Unknown:** Remote inspection could not verify existing PRs. Proceeding assuming local isolated work only.

Never claim "no PR exists" merely because the query timed out or failed.

---

## 3. Conflict Resolution Protocol

When merge or rebase conflicts occur, agents must follow this 8-step resolution lifecycle:

1. **Identify Collisions:** Run `git status` and list conflicting file paths.
2. **Read Surrounding Context:** Inspect both versions in their entirety, alongside relevant specifications in `docs/features/`.
3. **Analyze Consequences:** Determine behavioral and security ramifications of each side.
4. **Formulate Resolution Options:** Provide clear options (Option A: ours, Option B: theirs, Option C: synthesized hybrid).
5. **Recommend Safest Option:** Clearly recommend the option that preserves security invariants and tenant isolation.
6. **Obtain Authorization:** Prompt user for selection before applying changes.
7. **Apply Synthesis:** Edit files cleanly, removing conflict markers.
8. **Rerun Quality Gates:** Execute all test and security checks before continuing.

**Strict Prohibition:** Never resolve conflicts by blindly applying `--ours` or `--theirs` across entire files or trees.

---

## 4. Mandatory Quality & Security Gates

The authoritative gate list is `AGENTS.md` §11 — this file deliberately does not maintain its own
count, because a second number is how a mandatory gate quietly disappears. The four below are the
minimum that must be green before a task is complete or staged for review:

```bash
npx tsc --noEmit                        # Gate 1 — compilation
npx eslint "src/" --quiet               # Gate 2 — lint
npm run test:quality                    # Gate 3 — regression suite
bash scripts/quality/security-gate.sh --staged   # Gate 4 — scoped secret scan
```

Any change that touches user-reachable text adds `npm run governance:gate -- --dir .` (§18.10),
and any docs/instruction change adds `npm run docs:links`.

`bash scripts/quality/compliance-check.sh` is **advisory, not a completion gate** (see §5). Run it when the
change touches privacy, tenancy, valuation or provenance surface, and paste its tail — but a `BLOCKED`
result there means a human assessment is outstanding, not that the code is unshippable, and a `PASS` there
never means "compliant".

### Layers, and which one blocks

| Layer | What runs | Blocks what |
|---|---|---|
| `.githooks/pre-commit` | forbidden-file list + `gitleaks protect --staged`, with a 3-try retry because gitleaks' diff parser panics when other agents mutate the index in this shared worktree, + the §18.10 governance-leak scan (`verify-user-facing-governance-leaks.mjs --staged`) | the commit |
| `.githooks/pre-push` | `gitleaks detect` (history) + eslint + tsc | the push |
| `scripts/quality/security-gate.sh` | `staged \| worktree \| dir \| range \| full` on the modern `gitleaks git` / `gitleaks dir` interface | whatever invokes it — CI, an agent, a human |
| `scripts/qa/verify-user-facing-governance-leaks.mjs` | AST classification of literal vs comment text; internal markers in user-reachable strings, statutory citations allowlisted with reasons | the commit (hook) and the build (CI) |
| `.github/workflows/ci.yml` `validate` job | gitleaks action + eslint + tsc + build + quality regression + doc-links + governance-leak gate + security-gate | merge, via the required `"CI & Security Checks"` status context |
| `scripts/quality/compliance-check.sh` | mechanical preconditions + `MANUAL_REQUIRED` register | nothing automatically |

Two secret scans therefore exist in CI on purpose (QDR-007): the action scans the PR diff, and our own step
exercises `.gitleaks.toml` and our exit codes so a misconfigured action cannot silently stop scanning. When
they disagree, the **stricter result governs** and the disagreement is a finding to report, not to average away.

The required status context is the **`gate` job's name**, `CI & Security Checks` — GitHub matches required
checks against job names, not workflow names. `gate` declares `needs: [validate]` and deliberately has no
`if: always()`, so a failing step inside `validate` propagates and blocks the merge. That is why new steps
belong in `validate`: a brand-new top-level job would not be part of the required context and would gate
nothing until someone added it to branch protection.

### Scanner policy

- Prefer what the repository already runs. Do not add a second SAST, dependency or container scanner without
  naming the gap it closes (`AGENTS.md` §18.2) — an unjustified scanner is noise that gets ignored.
- Categories worth covering, in order of what this stack actually has: secrets, dependency vulnerabilities
  (`npm audit` / the existing CodeQL workflow), IaC and hosting configuration, security-sensitive rules review
  (`firestore.rules`, `storage.rules`). Container and license gates are `NOT_APPLICABLE` until a container
  image or redistribution path exists — say so rather than pretending to check.
- Never download and execute a third-party scanner in-session without inspection and explicit authorization.

### Exit code semantics

- `0` `PASS` — the check executed and found nothing.
- `1` `FAIL` — a real finding; completion is blocked.
- `2` `BLOCKED` — the tool or a prerequisite was missing. This is **not** a pass and must be reported with the reason.
- `3` `SKIPPED` / `4` `NOT_APPLICABLE` — intentional, with a recorded reason.

Only `PASS`, and a justified `NOT_APPLICABLE`, satisfy a mandatory gate.

## 5. Secret findings are incidents, not lint errors

- **Never expose the value.** `--redact` is applied at report-generation time; output rule, file and line only.
  Do not paste a raw finding into a chat, PR body, commit message, log or `.ai-memory/` note.
- **Do not allow-list to make it go away.** Adding a pattern to `.gitleaks.toml` or `.gitleaksignore` requires a
  reviewed justification and a dated comment naming the file and why it is not a credential — the existing
  allow-list entries all do this.
- **A newly detected credential is live until proven otherwise.** Contain it: revoke or rotate at the provider,
  then remove it from the working tree. Deleting the line does not un-leak it.
- **Never rewrite published Git history to hide a secret.** Rotation is the remediation; history rewriting is a
  separate, explicitly authorized operation (§18.3).
- Report the outcome as: what was found where (redacted), what was rotated, what remains outstanding.

## 5b. Compliance checking boundary

`compliance-check.sh` verifies that named **code markers** exist — a consent default, a PII scrubber call, a
rules anti-escalation guard, canonical rate delegation, no `VITE_`-prefixed server secret, no tracked `.env`,
and the two documentation gates. It additionally lists the items no script can decide as `MANUAL_REQUIRED`:
POPIA lawful basis, retention and data-subject rights, operator agreements, the current CoCT gazette,
attribution and share-alike obligations, and evidence that tenancy is enforced across every route rather than
merely present in one guard.

Those rows never emit `PASS` and never affect the exit code. **A green run is not a compliance
certification**, and no agent may paraphrase it as one; the legal and regulatory assessment belongs to a
named human owner.

---

## 6. Pull Request Documentation Standards

Every PR description or handoff report must provide:

1. **Task / Issue ID:** Reference to requirement or backlog queue item.
2. **Governing Specification:** Path to feature spec (`docs/features/FEAT-*`) or ADR.
3. **Implementation Summary:** Concise bullet points of what changed and why.
4. **Security & Tenancy Impact:** Analysis of custom claims, permissions, or Firestore rules touched.
5. **Quality Gate Verification:** Output tails of `tsc`, `eslint`, `test:quality`, `security-gate.sh`, and `compliance-check.sh`.
6. **Known Limitations & Rollback:** Plan for reverting the change if anomalies appear in staging.
