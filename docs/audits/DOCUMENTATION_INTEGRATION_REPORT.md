<!--
FILE: docs/audits/DOCUMENTATION_INTEGRATION_REPORT.md
PURPOSE: Record documentation integration, configuration, evidence, validation and outstanding decisions.
LAST-VERIFIED: 2026-10-16 (current continuation notice; earlier dated reports retained)
CHANGE NOTES: Corrected prior draft counts/results using this execution's manifest and command evidence. 2026-10-09 verification pass added three read-only subagent review results, SEC-008/009/OBS-001 backlog additions and the SEC-008 recommended next step.
  - 2026-10-15 (Codex continuation): preserved historical content; added current evidence, limitations and review disposition.
  - 2026-10-15 (acceptance follow-up): recorded final link-check totals, archive wording correction, and current source-hash verification.
  - 2026-10-16 (Codex continuation): synchronized QDR-060 source/legal wording and refreshed the NotebookLM source/archive hold.
-->

# Documentation Integration Report — 2026-10-09

**Current reader notice (2026-10-16):** the earlier closed reports are historical. The latest continuation synchronized the owner’s QDR-060 buyer decision and corrected overbroad legal/source-rights wording. The 199-source NotebookLM candidate set remains REVIEW_REQUIRED; the existing archive is quarantined after a current comparison found 67 byte mismatches. A raw security-audit source with a credential-shaped example and identifying emails is explicitly excluded until redacted; validity is unknown. Do not use the older all-gates-pass statement or historical source-capacity claims as current release authority. See the current session handoff, execution ledger, source manifest and source provenance records.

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

---

# AUDIT-2026-10 — Final Technical Audit Dossier (closed 2026-10-15T07:55+02:00; audited revision `5eab8fc`)

## A. Executive summary
Repository-first documentation audit executed per the operator's 18-section protocol and the approved plan. Application architecture (verified E1): one React 19 / Vite 8 / Tailwind 4 / MapLibre SPA + single Express 5 `server.ts` (8,696 lines, ~113 route registrations) + separate Firebase Functions package; Firestore dev state, PostgreSQL adapter with a **contested** system-of-record (CONFLICT-2026-10-08); agent-core (15 tools static-derived) and outbound MCP. Development phase reconciled (GATE 7): governance says Waves 0–2 complete, PermitWise Wave 3–4 in flight with `NOW READY: none`; code corroborates PBI-026/027 delivered on `feat/permitwise-pbi027`; PBI-028–038 planned/blocked. Confidence: high for E1 code-presence/wiring claims; **zero runtime, deployed or cloud evidence** — nothing was executed against environments (protocol §8).

## B. Repository coverage
897 tracked `.md` repo-wide / 499 under `docs/` recounted (§4 addendum of DOCUMENTATION_SOURCE_INVENTORY). Deep-audited: PermitWise (module + routes + ADR-0017), tenancy/authz (server guards, firestore.rules helpers), valuation canonical path + hardcoding debt, GIS projections (throws-vs-clamps), agent-core registry/planner/egress, AI paths/PII scrub, data layer, tests/CI reality, docs→code citation sweep. Excluded from deep audit by policy: `docs/archive/**`, vendored `.agents/skills/**`, `node_modules`, `dist`, `functions/lib`. Blocked areas: none for static scope; every runtime question marked NOT_EXECUTED with reason.

## C. Implementation state rollup
**Implemented (source):** rights matrix + departure calculator UI-wired; coctFY2025 canonical bands; firestore anti-escalation helpers; agent loop/planner/15-tool registry; SSE agent streaming; Azure SAS path. **Partially implemented:** PermitWise API surface (registered, **never called by frontend**, unauthenticated), PII-scrub coverage (2 call sites), test executability (pbi026/027 authored, unwired). **Planned:** PBI-028–035, ENAB-019–022, ADRs 0017–0025. **Deprecated/stub:** `/api/billing/create-customer-portal` (hardcoded 503). **Unknown:** all deployed behavior, PostGIS authority, Functions IAM. **Conflicting evidence:** 9 CONFLICT-2026-10 rows + sibling CONFLICT-017..022.

## D. Agent operations
11 subagent invocations total (planning: 1 Plan + 3 Explore; execution: 4 investigators + 1 independent validator Explore + 1 general-purpose curator + 1 docs-researcher), background concurrency peaked at 4 (spec cap 5 honored; ≤1 per file-topic, no shared-write agents). All investigators read-only; **all writes serial by orchestrator**. Session-inherited model only; no new billable routes; one read-only WebResearch pass (NotebookLM official docs). No retries/failures beyond one transient /tmp list loss (recovered from the committed manifest).

## E. Documentation changes
**Created (10):** `docs/audits/AUDIT-2026-10-{EXECUTION-LEDGER,SESSION-HANDOFF,DOCUMENT-OWNERSHIP,PROTECTED-CHANGE-PROPOSALS}.md`; `docs/notebooklm/{SOURCE_MANIFEST,SOURCE_PROVENANCE,UPLOAD_PLAYBOOK,VALIDATION_QUESTIONS}.md` + `BUNDLES/README.md` (materialization deferred; membership index registered). **Edited (approved scope + routine docs):** ARCHITECTURE_RISKS (R-SEC-09/10, R-OPS-02, R-DOC-05 + B6 refinements), IMPLEMENTATION_VERIFICATION_MATRIX (11 new rows + stale-row fix + path corrections), DOCUMENTATION_RECONCILIATION_MATRIX (new §5 conflict register), CURRENT_STATE_AUDIT (findings 15–17), DOCUMENTATION_GAP_ANALYSIS (coverage + GATE7), DOCUMENTATION_SOURCE_INVENTORY (§4 addendum), domains spatial/tenancy (cite corrections), `AGENTS.md` §1/§3/§15 (approved), DOCUMENTATION_MAP §3 rows, planning 14 (SPEC-UPDATE-020), 15-queue (§1.B PBI-036/037 dispatch), API_CONTRACTS (route-access reality). **Protected docs reviewed:** ADRs (untouched, per rule), README root/HANDOVER (proposals only). **Dormant duplicates identified:** two protected-change proposal registers (owner consolidation); two `CAP-026` rows pre-reconciliation (resolved via renumber to CAP-027).

## F. Evidence quality
≈45 material claims registered with E1 file:line + E4 governance citations; E2 evidence exists only for pbi026 behavioral tests (not wired) — recorded as such; **E3 runtime: none by design**; E5 provenance for commit attributions; one intra-audit retraction (arcGisQuery orphan → used) recorded as SUPERSEDED rather than deleted. B6 independent fresh-eyes validation: **9/9 CONFIRMED** with 2 wording refinements folded. Checks executed & passed: docs:links (0 gating failures; 3 pre-existing advisories), governance:gate, verify-documented-scripts (33/33), compliance-check mechanical (0 FAIL). NOT_EXECUTED: build, gitleaks, test:quality, dev/smoke, Playwright, any cloud — reasons in gap-analysis coverage section; static inspection was never reported as runtime verification.

## G. Security & safety
Zero secret patterns across the curated set (method + negatives in SOURCE_PROVENANCE §2); 3 placeholder-email files quarantined `REVIEW_REQUIRED`; export exclusions: archives, dossier (raw unremediated findings), adapters, `credentials_export.md` (never opened). Dirty-tree preservation: baseline was clean at `5eab8fc`; the concurrent sibling pass's files were **kept intact** and reconciled (numbering aligned, cross-references added, their claims adopted where stronger — incl. the fail-open pre-init nuance which upgraded this campaign's own R-SEC-09). Deviations recovered: first `.zap` built from a wiped /tmp list (1 KB stub) → trash-routed, rebuilt from the canonical manifest and verified (200 md entries). No Git mutation ever attempted (all commands `status/log/ls-files/diff/show/rev-parse` class).

## H. NotebookLM source inventory
499 tracked docs candidates → curated **199 files** (≤200; P0≈57, P1≈86, P2≈56; no filler). Upload-ready paths + tier + state + readiness: `docs/notebooklm/SOURCE_MANIFEST.md` (199 rows, complete). Excluded: 300+ with logged rationale. Bundles: index-only (deferred by user's direct-upload choice; Free/Plus fallback ready). Capacity **verified against official pages 2026-10-14**: `.md` native; 50/100/300/500+ per plan tier → 199 fits one notebook on Pro+. Handoff artifact: `~/Desktop/CapeWise-Notebook-Sources.zap` (zip; structure-preserving; MANIFEST+README inside). 20 validation questions registered.

## I. Outstanding issues
P0 blockers (code, documented not fixed): **SEC-010/011** permitwise authorization + fail-open window (dispatched as `PBI-036`/`037` in §1.B); missing CI wiring for pbi026/027. Owner decisions pending: ADR-0017..0025 ratification; PostgreSQL system-of-record; duplicate DMS-2015 schedules (RES-025); consolidation of the two proposal registers; SPEC-UPDATE-019 items; README/HANDOVER refresh (proposals). Statutory verification of tariff currency + DMS scheme licensing remains outside docs reach (RES/VAL tasks).

## J. Acceptance gate matrix
| Gate | Result | Evidence |
|---|---|---|
| 1 md-only writes | PASS | `git status --porcelain` sweep: docs `.md` + approved AGENTS.md only |
| 2 no user change overwritten | PASS | clean baseline preserved; sibling writes reconciled not overwritten (§G) |
| 3 P0 sources individually validated | PASS (bounded) | B6 9/9; audits/planning rows each carry E-cites; runtime excluded by protocol |
| 4 contradictions resolved/registered | PASS | recon §5 (9) + sibling 017..022 + SPEC-UPDATE-020 |
| 5 READY sources screened | PASS | provenance §2/§3; 3 quarantined |
| 6 bundle section provenance | N/A-DEFERRED | no bundles materialized; index maps to real paths |
| 7 phase reconciled | PASS | gap-analysis coverage §2 |
| 8 manifest exact paths/status | PASS | 199 rows, all resolve (verified at export) |
| 9 inventory + coverage documented | PASS | inventory §4 addendum; coverage section |
| 10 protected edits approved | PASS | plan-approval 14:16Z list executed verbatim; extras → proposals |
| 11 no git/code mutation | PASS | sweep + command log |
| 12 dossier/ledger/playbook consistent | PASS | this section ↔ ledger ↔ playbook cross-cite |
| 13 capacity documented | PASS | official tiers captured; Pro assumption stated |
| 14 200+ only if justified | PASS | 199 honest; exclusion log explains the rest |

## K. Final disposition
**CONDITIONALLY_COMPLETE.** All filesystem, safety, register and NotebookLM gates pass. Conditions remaining are ownership/runtime, not audit integrity: PBI-036/037 implementation (code authority required), ADR/schema/statutory decisions, 3-file manual review before upload, and optional bundle materialization. Nothing unverified was declared verified; the corpus states the application as it is at `5eab8fc`, including where governance and code disagree.

## 2026-10-15 Codex continuation — acceptance corrections

### Result and evidence boundary

**CONDITIONALLY_COMPLETE:** the continuation's investigation and routine documentation corrections are complete subject to the validation record below. **Canonical planning amendments await approval; the NotebookLM corpus/package is not accepted for upload.** This supersedes the earlier statement that all NotebookLM and audit-integrity gates passed. The original campaign's work and recorded decisions remain visible.

Root, branch and HEAD were rechecked: `firebase-project`, `feat/permitwise-pbi027`, `5eab8fc5dc1b7d2d5aa3cfe12ef46bcb750a7afe`. The working tree already contained concurrent code, test and documentation changes. Read-only inventory counted 2,284 tracked paths, including 897 Markdown paths and 499 Markdown paths under `docs/`. Those are metadata counts, not 2,284 individually inspected implementations. Generated artifacts, vendored skills, archives and machine-local evidence remain outside substantive release certification.

Current source still describes one React/Vite frontend with Express in `server.ts`, plus the separate Functions package. Source presence is E1; this continuation ran no E2 application tests or E3 runtime/cloud checks. Two read-only specialists independently reviewed planning/source consistency and export acceptance, with concurrent execution and inherited model settings. No new provider route, paid API, account access, dependency or custom agent configuration was introduced.

### Findings that change the next action

- **Partial auth remediation is visible in dirty source.** The departure POST now mounts `requireAuth()` and its handler checks identity/token verification. This does not establish final acceptance, tenant isolation, deployed behavior or closure of PBI-036/037. GET prefix handling and absent PermitWise CI registration remained observable at inspection; later concurrent changes require a fresh final snapshot.
- **The ordinary startup-window exploit claim was overstrong.** Synchronous Admin initialization precedes route registration/listening. The observed source supports an absent-dependency branch and a possible initialization-failure condition; ordinary startup exposure and deployed exploitability remain unproven.
- **The planning graph is inconsistent with its owners.** `09-DEPENDENCY-MAP.md` still names 027 consent and 028 departure. Backlog/DEC-016 define 027 departure, 028 opportunity and 038 consent/rezoning. PBI-038 is absent from the active queue although the plan says it is there. The plan's fixed 61-check acceptance cannot prove newly added negative tests executed.
- **The existing archive fails source preservation.** Exact-path comparison found all 199 candidate paths, but its README is generated handoff text replacing the canonical README; five other source members differed before these documentation corrections. A second reviewer independently confirmed the archive hash and six discrepancies. Matching path counts did not prove a faithful corpus.
- **Manifest readiness was overstated.** The actual tier counts are 36/113/50, not either older approximation. The list includes 190 tracked plus nine untracked documents. Twenty-two tracked candidate sources differed from HEAD at specialist review. Broad `CURRENT`/`READY` rows blurred Proposed ADR status and omitted individual review scope and byte provenance.

The [verification matrix continuation](IMPLEMENTATION_VERIFICATION_MATRIX.md#2026-10-15-continuation--committed-baseline-versus-concurrent-remediation) records current implementation evidence. The [protected proposal table](AUDIT-2026-10-PROTECTED-CHANGE-PROPOSALS.md#concrete-documentation-only-approval-proposal) specifies the exact canonical amendments and approval boundary. No approved ADR, queue status or application source was changed by this task.

### Documentation and export disposition

Routine corrections are confined to the existing verification matrix, risk register, protected proposal register, execution ledger, handoff, this report and NotebookLM control documents. Historical source/audit content was retained; current overlays take precedence. No file was deleted, moved, renamed, staged, committed, pushed, merged, deployed or uploaded. No archive was rewritten.

The 199 source paths remain accessible as **candidates**. No source is newly promoted to READY by this continuation. The [manifest](../notebooklm/SOURCE_MANIFEST.md) holds the release, [provenance](../notebooklm/SOURCE_PROVENANCE.md) binds current source bytes and review scope, and the [playbook](../notebooklm/UPLOAD_PLAYBOOK.md) records the package hold and capacity uncertainty. Topic bundles remain deferred as recorded by the original ledger; an outline is not a completed fallback.

Google's [source help](https://support.google.com/gemininotebook/answer/16215270), checked 2026-10-15, confirms Markdown and 500,000-word / 200 MB source limits, with 50 Free sources. Its current [usage page](https://support.google.com/gemininotebook/answer/17670842) does not reproduce the earlier paid-tier source counts. Account-specific capacity is unverified; no account was accessed.

### Acceptance matrix — this continuation

| Original gate | Current result | Evidence / remaining work |
|---|---|---|
| 1 allowed Markdown writes | PASS for this continuation | Exact write targets below `docs/`; no root or non-Markdown writes |
| 2 preservation of existing work | PASS for this continuation's edits | Pre-write hashes; additive corrections; concurrent source retained |
| 3 individual P0 validation | BLOCKED for corpus release | Mechanical metadata and selected claim review do not certify all 36 P0 source documents |
| 4 contradictions resolved/registered | PASS for reviewed scope | Current source qualifications and concrete canonical amendment proposal; decisions remain explicitly open |
| 5 sensitivity screening of READY release | BLOCKED | Heuristic screen found no matches in its bounded patterns; necessity, privacy and content review are not established for every candidate; no READY promotion |
| 6 completed bundle provenance | NOT_APPLICABLE to materialized output | No topic bundles exist; recorded deferral is not a claim of completed fallback |
| 7 active phase reconciled | PASS at inspection | Current queue records 036/037 NOW READY; dirty remediation partial; historical "none ready" claim qualified |
| 8 exact manifest paths/status | PASS for candidate existence; release BLOCKED | 199 existing unique paths; historical readiness superseded; tracked exception unresolved |
| 9 inventory / coverage | PARTIAL | Full tracked-path metadata counted; risk-based source review bounded; no whole-codebase runtime certification |
| 10 protected edits approved | PASS for this continuation | Canonical changes left as proposals; historical approval records preserved |
| 11 no prohibited Git/code mutation | PASS for this continuation | Read-only Git operations; writes only to identified documentation paths |
| 12 dossier/ledger/playbook consistent | See final validation record | Current hold and historical/current distinctions cross-linked; old content retained as historical |
| 13 capacity / alternative disclosed | PASS with limitation | Free 50 confirmed; paid/account capacity unknown; no operational fallback certified |
| 14 no document-count gaming | PASS | Existing 199 candidates retained; no filler or false 200-document verification claim |

### Validation record

| Check actually executed | Result / scope |
|---|---|
| Existing documentation-link checker | **PASS:** 910 Markdown files, 1,725 relative links, zero gating failures; seven vendored non-gating links and three same-file anchor advisories. Initial sandbox `spawnSync git EPERM` was resolved by the read-only outside-sandbox retry. |
| Existing documented-script checker | **PASS:** all 33 documented references exist in the 21-script manifest. This proves names, not execution or passing tests. |
| Existing governance-leak checker | **PASS:** 638 source files scanned; no internal governance marker in user-reachable text. This is a source-text check, not browser verification. |
| Edited-file structural review | **PASS:** 12 readable contained Markdown files; required first-12-line headers present; fences balanced. |
| Post-review documentation correction | **PASS:** manifest/playbook now qualify the five pre-continuation byte mismatches; 198 mechanically hashable provenance rows match current source bytes; provenance self-reference remains uncertified and the archive remains quarantined. |
| Scoped tracked-document whitespace | **PASS:** `git diff --check` for the three tracked audit files changed by this continuation. Untracked corpus/control files were checked structurally, not claimed as covered by Git diff. |
| Preservation comparison | **PASS for this continuation's scope:** all non-owned documentation fingerprints from the 40-file resumed snapshot remained unchanged. Source/test changes during the turn were observed separately; they were not overwritten or attributed to this audit. |
| Independent planning/source review | **PASS after corrections:** reviewer checked source qualifiers and the concrete approval table. The reported read-only/documentation-only wording and earlier CI-invocation wording were corrected. |
| Independent archive check | **CONFIRMED FAIL:** second reviewer reproduced the archive hash, README replacement and five stale source members. No package release accepted. |

Source/test/config drift observed independently of these Markdown writes: `scripts/pbi027.departure_delta.test.ts` and `src/pages/Landing.tsx` changed from resumed fingerprints; `.github/workflows/ci.yml`, `package.json`, `scripts/pbi026.permit_rights_matrix.test.ts` and `src/services/permitwise/PermitFeasibilityService.ts` became newly dirty. Existing dirty `server.ts` and the departure service were also preserved. Git status alone cannot identify their author; this task's actual write operations were confined to the 12 documented Markdown targets.

Later working-source observation confirms the GET prefix branch was removed and both suites registered through `tsx --test`; the CI quality step now calls `npm run test:quality`. There are 14 and 12 declared PermitWise tests, respectively. These are **configuration/declaration facts, not passing totals**. No application build/test, mounted HTTP, browser, cloud or database check was executed by this continuation. Per-source hashes are refreshed in SOURCE_PROVENANCE after recording this validation, with its own self-reference explicitly uncertified.

### Next owner action

Approve or revise the exact documentation-only amendment table in the existing proposal register. Separate decisions remain for protected portfolio/specification corrections, Proposed ADRs, PBI-029 scope, data authority and external release. Approval of planning synchronization must not become code authority, release approval or automatic dispatch of downstream work.
