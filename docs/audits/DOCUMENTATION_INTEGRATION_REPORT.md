<!--
FILE: docs/audits/DOCUMENTATION_INTEGRATION_REPORT.md
PURPOSE: Record documentation integration, configuration, evidence, validation and outstanding decisions.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: Corrected prior draft counts/results using this execution's manifest and command evidence.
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

## Suggested commit message

docs(capewise): integrate documentation suite and reconcile architecture

## Recommended next step

Scope SEC-001 as a separately authorized API and Firebase emulator task. First agree on approved onboarding/member lifecycle; then add tenant-negative tests. Do not pair it with commercial launch work.
