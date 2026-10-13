<!--
FILE: docs/audits/DOCUMENTATION_INTEGRATION_REPORT.md
PURPOSE: Record documentation integration, configuration, evidence, validation and outstanding decisions.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: Corrected prior draft counts/results using this execution's manifest and command evidence. 2026-10-09 verification pass added three read-only subagent review results, SEC-008/009/OBS-001 backlog additions and the SEC-008 recommended next step.
-->

# Documentation Integration Report — 2026-10-09

## Executive summary

The supplied 35-document v0.2 suite is reconciled with the repository documentation and source evidence. The canonical AGENTS policy now includes §19.1–19.13; Claude, Gemini and GitHub Copilot documentation routing is aligned. Source inventory, gap analysis, architecture risks, current state audit, verification matrix, reconciliation plan and prioritized backlog are present. No product feature was implemented. No commit, push, merge, reset, rebase or deployment occurred.

Validation checked 53 Markdown files and 188 relative links/anchors with zero path/anchor errors, 42 code fences, 48 documentation headers, and a redacted Gitleaks scan. The installed Mermaid parser failed to load its package module, so rendering is BLOCKED. Browser, cloud and app quality gates were not run because this task changed documentation only.

Pre-edit branch/HEAD were main / ebd205f8f814e75bc8a4e16270c59c773e579b2b. HEAD is unchanged. Other working-tree files changed concurrently; they are explicitly listed below and were not edited by this task.

## Documentation integration

- **Source:** user-specified directory /home/mr/Downloads/CapeWise_Documentation_v0.2 (not the adjacent ZIP), containing 35 Markdown documents totaling 159,489 bytes.
- **Initial compare:** 35 destinations existed; 31 were byte-identical to source and four already held project-specific merges. Full per-file decisions and source hashes are in DOCUMENTATION_SOURCE_INVENTORY.md.
- **Decisions:** 15 source documents had substantive merge/reconciliation while preserving existing value; 20 source bodies were retained with provenance metadata/evidence pointers. Zero skipped. No source content was invented.
- **Root file portability:** a concurrent .gitignore edit added exceptions for the root suite. ARCHITECTURE.md, DESIGN.md and CONTRIBUTING.md now appear untracked and not ignored. This task did not modify .gitignore or publish these files; inclusion in a fresh clone awaits review/publication of that separate change.
- Existing target copies are recoverable at /tmp/capewise-doc-review-01a11f7e/before.

## AI agent configuration

- AGENTS.md §19.1–19.13 now covers project identity, structure, task navigation, evidence hierarchy, workflow, stack verification, security/GIS constraints, testing, approvals, documentation, reports and forbidden operations. Sections 1–18 keep their numbering.
- CLAUDE.md and GEMINI.md point to canonical instructions and retain tool-specific commands/conventions.
- .github/instructions/documentation-suite.instructions.md routes documentation tasks to AGENTS.md and docs governance. The GIS/valuation adapter received a corrected current rate-debt pointer.
- Five other existing scoped GitHub instruction files and Copilot instructions were left unchanged. No global agent configuration or skills were changed.
- docs/AGENT_DOCUMENTATION_RULES.md specifies ownership, status, evidence, ADR and feature lifecycles, update triggers, safe edits, validation and definition of done.

## Architecture verification

Manifests/source declare React 19, Vite 8, Tailwind 4, MapLibre 6, Express 5, Firebase and Drizzle. These are local source facts, not deployed-version proof. The audit identified source-level risks in tenant onboarding/member updates, invitation redemption, Firestore rules, imported map tiles, Lo19 transformation, inferred SG26 identifiers, statutory parcel fallbacks, geometry validation, planning evidence defaults, divergent rates and dossier authenticity claims.

No live exploit, current municipal tariff, cloud IAM, deployed version, external dataset licensing or report download was verified. The matrix distinguishes code evidence from deployment/runtime tests and records positive search controls without claiming whole-API certification.

## Documentation reconciliation

Reconciled README Vite/environment/API-development claims and machine-specific links; restored linked task navigation; corrected the architecture AI-path and Null-Island statements; namespaced colliding product requirement IDs; clarified that current source/configuration is authoritative for implementation and approved requirements/ADRs for intent; corrected use of example environment files as authority; and recorded the third ADR namespace. COM/REV provider, pricing and report-verification choices remain unapproved.

## Engineering backlog

Highest-priority items include SEC-001 onboarding/member tenant rebinding, SEC-002 invitation redemption, SEC-003 Firestore membership rules, SEC-004 imported tile authorization, GIS-001 CRS conversion, GIS-002 parcel identity, GIS-003 missing/synthetic source values, GIS-004 geometry validation, GIS-005 planning evidence, VAL-001 rate parity and REP-001 artifact integrity. Each backlog item includes category, evidence, priority/status, affected modules, dependencies, acceptance criteria, tests, owner role and blockers. Nothing was implemented.

## Validation

| Check | Result |
|---|---|
| Repository, branch and HEAD recorded | PASS: main / ebd205f8f814e75bc8a4e16270c59c773e579b2b; HEAD unchanged. |
| Source inventory/content compare | PASS: 35 source files, 31 identical, four existing merges, zero skipped. |
| Local Markdown links/anchors | PASS: node /tmp/capewise_validate_docs.mjs; 53 files, 189 relative links, zero errors. |
| Code fences | PASS: 42 balanced in the same validator. |
| Mermaid rendering | BLOCKED: 15 diagrams found; installed package import failed with missing /home/mr/node_modules/mermaid/dist/mermaid.core.mjs. No package installation attempted. |
| Gitleaks on documentation scan set | PASS: gitleaks detect --no-git --source /tmp/capewise-doc-review-01a11f7e/gitleaks-documentation --redact --no-banner --report-format json --report-path /tmp/capewise-doc-review-01a11f7e/gitleaks.json. Output: no leaks found in the documentation scan set. |
| Documentation headers | PASS: first-12-line check on 48 files. |
| Documented npm scripts | PASS: node scripts/qa/verify-documented-scripts.mjs reported 27 references and 15 scripts valid. |
| Whitespace | PASS: git diff --check returned exit code 0 on final check. |
| TypeScript/lint/build/quality/full-repository security scan | SKIPPED: no application implementation changed; existing source tree is dirty. |
| Browser/Firebase/Functions/Azure/SQL/external providers | SKIPPED: no runtime/deployment tests were performed. |
| Isolated auth/search tests | PASS from bounded read-only reviewer: empty optional database/Algolia environment overrides; tsx --test scripts/auth-guard.test.ts scripts/search-authorization.test.ts; 25 passed, 0 failed. These two suites do not certify the full API/rules. |
| GIS/valuation/report probes | PASS as bounded local probes: PROJ comparison, coordinate fallback, SG26 collision, invalid geometry, canonical-versus-legacy R1m/SR1 calculation, report preflight field mutation. No live or browser behavior inferred. |

## Concurrent working-tree changes

The following non-documentation paths changed relative to the pre-edit checksum snapshot. This agent did not modify them; preserve and review independently:

- .gitignore: exceptions for root Markdown appeared during the audit.
- src/contexts/ConnectionHealthContext.tsx
- src/components/landing/TerrainHeroMap.tsx had an initial dirty change and changed further during the audit.
- docs/performance/artifacts/probe/opt053-services6-after.json
- docs/performance/artifacts/probe/opt053-services6-before.json
- docs/performance/artifacts/probe/opt053-services6-probe.mjs

Two existing performance reports also changed further during the audit and were not edited by this documentation integration.

## Changed files

Relative to the pre-edit snapshot, 49 Markdown paths changed; two existing performance reports are concurrent changes. One new Markdown file, docs/audits/DOCUMENTATION_SOURCE_INVENTORY.md, was added. The 35 source suite files, audits/plans, root readmes, handbook, tool adapters and scoped instructions are accounted for in this report and the inventory. Concurrent source/config and performance-probe changes above are not claimed as task changes.

No changes to application logic, database schemas or migrations were made by this task. No Git history/publication operation occurred.

## Outstanding decisions

- Review the concurrent .gitignore/root-document changes and publish separately if intended.
- Accept, reject or defer the four supplied Proposed ADRs by full path.
- Resolve requirement IDs and COM/REV provider, priority, pricing and verification-contract differences.
- Obtain current tariff, dataset licensing, cloud/IAM, deployment and restore evidence before marking those areas verified.

## Follow-up execution — 2026-10-09 (post-implementation reconciliation)

After the integration commit (29a0ce7), commit dea33ca implemented SEC-001 source guards without a documentation pass, leaving this audit set stale. This follow-up pass reconciled the documents to the implemented code and revalidated.

- **Documentation reconciliation:** CURRENT_STATE_AUDIT.md findings 1/4 updated to MITIGATED / PARTIALLY MITIGATED with current citations (server.ts:7135, :7151, :7265, :7308–7318, :7459, :7467). ARCHITECTURE_RISKS.md downgraded R-SEC-01/R-SEC-02 and partially downgraded R-SEC-03. IMPLEMENTATION_VERIFICATION_MATRIX.md raised the onboarding and add-member rows to VERIFIED source + contract test. PRIORITIZED_ENGINEERING_BACKLOG.md recorded SEC-001 as IMPLEMENTED with open runtime/decision residuals and documented SEC-002 partial mitigation. DOCUMENTATION_RECONCILIATION_PLAN.md recorded this pass.
- **Verification evidence:** `npx tsx scripts/test_security_tenant_isolation.ts` → Security Suite Summary: Passed 28, Failed 0 (2026-10-09). Contract assertions cover onboarding rebind/takeover guards, add-member cross-tenant guards, invite rebind guard, production seed guard and route/rules authorization markers. Firestore emulator runtime allow/deny was NOT executed.
- **Scope:** Documentation only. No application code changed; no commit, push, merge, reset, rebase or deployment performed. Concurrent uncommitted work (src/, docs/performance/, index.html, tsconfig.json) was preserved untouched.
- **Updated recommended next step:** Execute the open SEC-001 residual as an authorized Firebase-emulator task: add-member/member-update and onboarding runtime A/B allow/deny tests, with the product owner's onboarding and membership lifecycle decision. Do not pair with commercial launch work.

## Verification pass — 2026-10-09 (three read-only subagent reviews)

A third pass dispatched three read-only reviewers (explore, code-reviewer, general) plus plan-orchestrator reconciliation over the reconciled state. No files were changed by the reviewers; the parent integrated findings into the matrix and backlog.

- **Explore (suite + links):** PASS — 35/35 files present at exact paths, 150/150 relative links resolve, fences balanced, docs/README navigation pointers all exist. Gitignore conflict resolved by direct re-check: `.gitignore` now carries `!ARCHITECTURE.md`/`!DESIGN.md`/`!CONTRIBUTING.md` negations (a committed concurrent change, not by this task); `git check-ignore` exit=1 — DOC-002's prior "BLOCKED on non-md edit" premise was stale and the backlog now marks it COMPLETED.
- **Code-reviewer (governance):** CLEAN verdict on AGENTS.md/CLAUDE.md/GEMINI.md/.github/instructions/documentation-suite.instructions.md — no secrets, dangerous commands, weakened gates, contradictions or unrequested authority grants found.
- **General (architecture):** deck.gl VERIFIED-ABSENT (matrix row already superseded by the concurrent pass); Zustand/BigQuery/Algolia/PostGIS VERIFIED with citations; Azure SAS uid-scoped VERIFIED; rate limiting VERIFIED-PRESENT (7 limiters); audit logging VERIFIED-ABSENT; **`/api/maps/session` (server.ts:3951) has NO auth/tenant guard** — first concrete fully-unguarded route; `/api/context/property-dossier` authenticated but tenant scoping unobserved.
- **Backlog additions:** SEC-008 (authenticate /api/maps/session, P0 PLANNED), SEC-009 (tenant-scope dossier, P1 PLANNED), OBS-001 (audit logging, P1 PLANNED); DOC-004 gained the ADR-record reconciliation gap (README marks ADR-001/002 Approved but bodies still say "Proposed direction" and records lack who/commit/migration/tests).
- **Commits observed during session (not made by this task):** 29a0ce7 (docs integration) and dea33ca (SEC-001 implementation, 108 insertions in server.ts + test file).

## Suggested commit message

docs(capewise): integrate documentation suite and reconcile architecture

## Recommended next step

**SEC-008 — authenticate `/api/maps/session`** (P0, PLANNED): the only concrete fully-unguarded route with file:line evidence (server.ts:3951), the smallest correct change (requireAuth + tenant scoping + isolation tests), and the prerequisite for OBS-001 audit logging. Pair with the open SEC-001 residual (emulator A/B runtime tests + owner lifecycle decision); do not pair with commercial launch work.

## Source-of-truth routing pass — 2026-10-09 13:25–13:46 SAST

This pass addressed the one structural gap the earlier passes left: **no document declared which source governs which
concern**, and **no gate could notice a broken link**. Both now exist, and both are wired into governance.

### What changed

1. **`docs/DOCUMENTATION_MAP.md` — created.** Concern → authority table with a *"does **not** own"* column, four
   arbitrated boundaries (`CW-*` vs `FEAT-*`; ADR identity; performance-baseline separation; where implementation status
   lives), role-based reading order, and three open ownership decisions. It is deliberately a router: §1 is a division
   of labour that hands directory taxonomy to `docs/README.md`, lifecycle/status vocabulary to
   `AGENT_DOCUMENTATION_RULES.md`, and precedence to `AGENTS.md` §2 — because a map that restates facts becomes a second
   authority that rots.
2. **`scripts/qa/verify-doc-links.mjs` — created and then hardened three times.** It resolves every relative Markdown
   link in tracked **and unstaged** `.md` files, fails on `file:///` and root-absolute targets, and groups archive /
   vendored-skill trees as non-gating. Its own two defects were found and fixed by testing it against ground truth:
   a GitHub-slug rule that collapsed spaces and produced false-positive anchors, and an external-link test that let
   `file://` through.
3. **486 broken links repaired, zero documents deleted.** `docs/audits/DOCUMENTATION_SOURCE_INVENTORY.md` had been
   rewritten with repo-root-relative targets — 471 links that resolve on no filesystem; the map's first draft carried 66
   `file:///home/mr/…` targets. Both corrected to relative paths; the pre-edit copies are preserved under
   `.ai-memory/evidence/2026-10-09-documentation-integration/` because the inventory's content belongs to a concurrent
   uncommitted pass.
4. **Governance wired (AGENTS.md — security-sensitive per §17; diff reviewed line by line).**
   *§19.3* minimum-reading line now routes "which document governs X?" to the map. *New §19.14 Documentation
   Source-of-Truth and Maintenance Policy* states the fourteen duties, each bound to the canonical owner of that rule
   rather than re-derived — the only genuinely new behavioural rules are: read the map before choosing a document
   (duty 1), cite an ADR by full path (duty 5, per map §4.2), run `node scripts/qa/verify-doc-links.mjs` after creating
   or moving any document (duty 10), and no new tracked instruction surface without a `.gitignore` negation (duty 14
   via §16). *§15* freshness re-stamped to `2026-10-09`. `docs/README.md` gained one routing row and the agent
   reading-path row; `AGENT_DOCUMENTATION_RULES.md` gained the map pointer in §Ownership and the gate command in its
   Definition of Done. Adapters (`CLAUDE.md`, `GEMINI.md`, `.github/instructions/`, `.claude/rules/`) were **left
   unchanged on purpose**: they compress `AGENTS.md`, so the new section is reachable through the existing pointer chain,
   and duplicating fourteen duties into four adapters would create exactly the drift §2 forbids.

### Validation — actual output tails

| Check | Command | Result |
|---|---|---|
| Link gate | `node scripts/qa/verify-doc-links.mjs` | **PASS** — `markdown files scanned : 858 (tracked + unstaged; node_modules excluded)`, `relative links check : 1342`, `broken (active) : 0`, `absolute local links : 0`, `broken (vendored) : 7 [not gating]`, `missing same-file anchor: 3 [advisory]`, `RESULT: PASS (0 gating failure(s))` (re-run 2026-10-09 13:53 SAST; the 1331/13 figures recorded at 13:46 were superseded by a concurrent agent's edits landing between runs) |
| Typecheck | `npx tsc --noEmit` | **PASS** — `TSC_EXIT=0` |
| Lint | `npx eslint "src/" --quiet` | **PASS** — no output, `ESLINT_EXIT=0` |
| Quality regression | `npm run test:quality` | **PASS** — `SUMMARY passed=40 failed=0`, `QUALITY_EXIT=0` |
| Secret scan | `npm run security:scan` | **PASS** — `747 commits scanned`, `scanned ~81295692 bytes (81.30 MB) in 30.3s`, `no leaks found`, `SCAN_EXIT=0` |
| Whitespace (this pass's files) | `git diff --check -- AGENTS.md docs/README.md docs/AGENT_DOCUMENTATION_RULES.md docs/audits/DOCUMENTATION_INTEGRATION_REPORT.md docs/audits/DOCUMENTATION_SOURCE_INVENTORY.md` | **PASS, `OWN_CHECK_EXIT=0`** after one correction: the first whole-tree run flagged `docs/AGENT_DOCUMENTATION_RULES.md:97 new blank line at EOF`, which was genuinely introduced here — the pre-edit copy is at `.ai-memory/evidence/2026-10-09-documentation-integration/AGENT_DOCUMENTATION_RULES.pre-eof-fix.md` and the trailing blank was removed. The earlier "1 flag, accepted" entry was superseded: an accepted exception must be an exception, not an unexamined leftover. |
| Whitespace (whole tree) | `git diff --check \| wc -l` → **18** | **NOT FIXED — deliberately, and they are not this pass's.** Every remaining flag is a two-trailing-space Markdown *hard break* inside a `>` blockquote in `docs/architecture/service-boundaries.md:12-14`, `docs/architecture/system-overview.md:12-14`, `docs/gods-eye-view-provider-registry.md:13`, `docs/security/24-hour-architectural-security-audit-report.md:13` and `docs/superpowers/plans/2026-10-02-…:6`. Those files were last written 13:24–13:41 by a concurrent agent working in the same tree; editing them to silence a cosmetic warning would rewrite another agent's uncommitted work (§18.3) and would change their rendering. |
| Scope attribution | `find src index.html tsconfig.json server.ts -newermt '2026-10-09 12:45' -type f \| wc -l` → **0** (re-run 13:52 SAST); newest dirty app file mtime **11:12** vs pass window **13:25–13:53** | `src/`, `index.html`, `tsconfig.json` **were already modified before this session began** and were not touched by it. Stating "the source tree is clean" would be false — stating "this pass introduced no application change" is supported by the two lines above. |
| Markdown lint | — | **NOT RUN: no markdownlint preset exists in this repo**; the structure checks that do exist are in the gate row above (fences/links). Heavy linters were not installed, per task constraint. |
| Mermaid syntax | visual/structural check of the single `flowchart TD` block in the map | **PASS by inspection; NOT mechanically validated** — no mermaid tooling is installed. |
| Git operations | `git status --short` | **No commit, push, merge, reset, rebase or deploy performed.** All work is unstaged: 3 new docs + 1 new script + 6 edited files. |

### Outstanding decisions from this pass

1. `ADR-0001` vs `ADR-0016` in `docs/product/decisions/` — same subject, different statuses; needs owner acceptance, not editing.
2. Supplied v0.2 root files (`REPOSITORY_AUDIT.md`, `TRACEABILITY.md`, `ROADMAP.md`, `BACKLOG.md`) — keep as baseline vs
   move/archive; the map records this as undecided and nothing was moved.
3. No complete `CW-*` → `FEAT-*` crosswalk exists in `docs/product/feature-registry.md`, so traceability has a gap at the
   definition↔spec boundary.
4. Should `verify-doc-links.mjs` become a CI step in the `validate` job? It runs in seconds over 858 files; that is a
   pipeline change and was not made unasked.

### Suggested commit message (not executed)

```
docs(governance): add source-of-truth map, link gate, and §19.14 maintenance policy

Establishes which document owns which concern (docs/DOCUMENTATION_MAP.md), a
documentation-only link validator that fails on unresolvable and non-portable
file:// targets (scripts/qa/verify-doc-links.mjs), and wires both into AGENTS.md
§19.3/§19.14, docs/README.md and AGENT_DOCUMENTATION_RULES.md. Repairs 486
broken links; no document was merged, moved, archived or removed.
```

### Recommended next step for this area

Register `node scripts/qa/verify-doc-links.mjs` as a CI step next to the existing `validate` job — a gate nobody runs is
how 471 broken links sat in a governance document undetected.
