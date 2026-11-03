<!--
FILE: docs/DOCUMENTATION_GOVERNANCE.md
PURPOSE: Defines documentation ownership, authoritative sources, update triggers, required evidence, review procedures, stale-document detection, versioning, decision records, agent handoff requirements, and quality gates.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES: Created as part of documentation architecture consolidation. Draws on AGENTS.md §19.14 (14 duties) and docs/AGENT_DOCUMENTATION_RULES.md (14 directives).
-->

# Documentation Governance

## 1. Purpose

This file establishes how CapeWise documentation is owned, updated, validated, and retired. It is the lightweight governance layer for `docs/` and complements (never overrides) root `AGENTS.md` §19 and `docs/AGENT_DOCUMENTATION_RULES.md`.

## 2. Document ownership hierarchy

Authority descends in this order. Where two documents disagree, the higher one wins.

| Level | Owner | Governs |
|---|---|---|
| 1 | Direct user instruction (current session) | Any specific task |
| 2 | Root `AGENTS.md` | Universal repo policy, precedence, governance |
| 3 | `docs/DOCUMENTATION_MAP.md` | Concern → authoritative document routing |
| 4 | Canonical domain docs (`docs/engineering/domains/`, `docs/features/`, `docs/planning/`) | Deep technical contracts and specifications |
| 5 | `docs/` principal documents (`PRD.md`, `ARCHITECTURE.md`, `RULES.md`, `DESIGN.md`, `TASKS.md`, `MEMORY.md`, `API_CONTRACTS.md`, `DATA_MODEL.md`, `SECURITY.md`, `TESTING.md`, `DEPLOYMENT.md`, `GIS_DATA_GOVERNANCE.md`) | Consolidated subject summaries |
| 6 | Directory-scoped nested `AGENTS.md` | Subsystem-local conventions only |
| 7 | Tool adapters (`CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md`, `.claude/rules/`, `.github/instructions/`) | Compression + routing only; never new facts |

## 3. Authoritative sources by concern

| Concern | Authoritative entry point | Executable evidence to check |
|---|---|---|
| Agent behaviour, git gates, completion standard | Root `AGENTS.md` §2, §11, §18 | `AGENTS.md`, `.githooks/`, CI workflows |
| Which document owns concern X | `docs/DOCUMENTATION_MAP.md` §3 | `DOCUMENTATION_MAP.md` |
| Directory taxonomy of `docs/` | `docs/README.md` | `docs/README.md` |
| Documentation lifecycle & status vocabulary | `docs/AGENT_DOCUMENTATION_RULES.md` | `AGENT_DOCUMENTATION_RULES.md` |
| Product identity, users, value proposition | `docs/PRODUCT.md` | `PRODUCT.md`, `REQUIREMENTS.md` |
| Approved product requirements | `docs/REQUIREMENTS.md` + `docs/specifications/01-PRODUCT-REQUIREMENTS.md` | `REQUIREMENTS.md` |
| System architecture (current + target) | `docs/ARCHITECTURE.md` + `docs/architecture/` | Source code, `server.ts`, `src/` |
| Architectural decisions | `docs/decisions/` (three ADR sequences — cite full path) | `decision-log.md`, each ADR index |
| Feature definitions (product scope) | `docs/product/feature-registry.md` | `feature-registry.md` |
| Feature specifications (engineering) | `docs/features/` (`FEAT-*`) | `features/` |
| API contracts & endpoints | `docs/API_CONTRACTS.md` | `server.ts` (executable truth) |
| Database / data model | `docs/DATA_MODEL.md` | `src/db/schema.ts`, `drizzle.config.ts` |
| Security model, tenant isolation | `docs/SECURITY.md` + `docs/engineering/domains/tenancy-and-authorization.md` | `firestore.rules`, `server.ts` auth middleware |
| GIS provenance, CRS, projections | `docs/GIS_DATA_GOVERNANCE.md` + `docs/engineering/domains/spatial-and-projections.md` | Source coordinate handling |
| Municipal valuation math | `docs/engineering/domains/municipal-valuation.md` | `src/services/SpatialComputationService.ts`, `coctFY2025()` |
| Gemini / AI integration | `docs/ai/gemini-integration.md` | `server.ts` `/api/gemini`, `src/services/geminiService.ts` |
| Agent-core, planner, MCP | `docs/architecture/` + `docs/agent/` | `src/agent-core/`, `registry.ts` |
| Testing strategy | `docs/TESTING.md` + `docs/planning/12-QUALITY-GATES.md` | `package.json` test scripts (real names) |
| Deployment & operations | `docs/DEPLOYMENT.md` + `docs/OPERATIONS.md` + `docs/engineering/domains/cloud-and-deployment.md` | `firebase.json`, `.firebaserc`, CI workflows |
| Observability | `docs/OBSERVABILITY.md` | Diagnostic panels, `/api/health` |

## 4. Update triggers

Any change to behavior, contracts, APIs, schemas, authorization, evidence, CRS, deployment, owner decisions, or documented commands triggers a matching update to headers, contracts, specs, traceability, and navigation.

Mandatory update locations after any code or config change:

1. Affected `FILE:` documentation header sections (AGENTS.md §8)
2. Affected `docs/` design/contract doc
3. `docs/planning/13-TRACEABILITY-MATRIX.md` (if a feature spec changed)
4. `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` (if a spec was relocated or substantially altered)
5. `docs/DOCUMENTATION_MAP.md` §3/§4 (if ownership or a contested boundary changed)
6. Root `AGENTS.md` §15 freshness entry (if a documented contract moved)

Always run `node scripts/qa/verify-doc-links.mjs` after moving or renaming a document.

## 5. Required evidence

Every documentation claim must carry one of these status tags (from `docs/AGENT_DOCUMENTATION_RULES.md`):

| Status | Meaning | Required backing |
|---|---|---|
| VERIFIED | Direct evidence supports the bounded claim | `file:line`, probe command + date, or test output |
| PARTIAL | Relevant code exists but acceptance is incomplete | Source path + gap description |
| PLANNED | Explicitly required or scheduled | Planning queue entry |
| PROPOSED | Awaiting decision | Proposal source, no implementation claim |
| SUPERSEDED | Replaced with cited evidence/decision | Replacement reference |
| UNKNOWN | Insufficient evidence | Explicit "unknown" label |

`BLOCKED` and `RESEARCH_REQUIRED` are workflow states, not implementation maturity.

**Never** fabricate file paths, line references, statutory figures, benchmark scores, or test outputs. Absence of evidence is reported as absence, not silence.

## 6. Review procedures

- **Docs-writer review:** After any documentation change, the repo-registered `docs-writer` subagent (definition: `docs/agent/agents/docs-writer.md`) audits documentation integrity, reviews affected matrices, and records changes. On hosts that do not load it, perform the same checklist inline.
- **Link validation:** `node scripts/qa/verify-doc-links.mjs` must pass (zero broken active links, zero `file:///` or root-absolute targets). It scans tracked and new-untracked Markdown.
- **Mermaid validation:** `node scripts/qa/verify-mermaid-blocks.mjs` for any Mermaid diagrams.
- **Governance-leak scan:** `npm run governance:gate` — internal governance markers (`AGENTS.md §N`, `Spec §N`, etc.) must not appear in user-reachable output.
- **Secret scan:** `npm run security:scan` (gitleaks) must remain clean on changed Markdown.

## 7. Stale-document detection

### Review schedule

| Document class | Review interval | Trigger |
|---|---|---|
| Canonical entry-point docs (`PRD.md`, `ARCHITECTURE.md`, `RULES.md`, `DESIGN.md`, `TASKS.md`, `MEMORY.md`, `CHANGELOG.md`) | Quarterly, or on any contract change | `LAST-VERIFIED` older than 90 days; source/config change in cited files |
| Deep domain docs (`docs/engineering/domains/`, `docs/features/`, `docs/planning/`) | Per planning cycle, or on ADR acceptance | Approved ADR, spec change, or gate failure citing the doc |
| Navigation (`DOCUMENTATION_MAP.md`, `INDEX.md`, `README.md`) | On any document move/rename/archive | `verify-doc-links.mjs` failure; new canonical doc added |
| Audit reports (`docs/audits/`) | After each audit cycle | New finding registered; remediation backlog updated |

A document is candidate-stale when any of these hold:

- Its `LAST-VERIFIED` date is > 6 months old and the underlying system has changed since.
- It describes a capability whose implementation was removed or replaced (check `git log` on the cited source files).
- It duplicates another document's concern without an arbitration row in `DOCUMENTATION_MAP.md` §4.
- It contains a `CURRENT` label that is not backed by inspected source (per AGENTS.md §19.4, imported `CURRENT` means reported October baseline, not fresh verification).

Stale candidates are flagged via `memory_feedback` / `memory_lint` on the ai-memory wiki, or recorded in `docs/audits/` as a finding. Fix the content or archive — never silently delete.

## 8. Versioning and decision records

- ADR lifecycle: Proposed → owner review → Accepted/Rejected → Superseded/Deprecated (with replacement reference). Record decision maker/date, rationale/alternatives, compatibility/migration, required tests.
- Three ADR sequences coexist (`docs/decisions/ADR/`, `docs/product/decisions/`, supplied `docs/decisions/ADR-00*`); IDs collide across trees. **Always cite ADRs by full path, never by bare number.**
- Never approve a PROPOSED ADR by citing it.
- Never renumber ADRs. Preserve old decisions in `docs/archive/`.

## 9. Agent handoff requirements

- Every meaningful work session ends with a completion note in `.ai-memory/` (one per chat-prompt task): AI tool used, branch, task as stated, progress (done vs pending), changed files, verification tail (gate commands run + result, or explicit "NOT RUN").
- Handoffs are created via `memory_handoff_begin` when wrapping up; resumed via `memory_handoff_accept` / `where did we leave off`.
- `.ai-memory/` is gitignored machine-local state: never commit it, never treat its contents as binding repo policy over code.
- For cross-project reports, use `memory_message_send` (a wiki page is not a message and never reaches another project's inbox).

## 10. Documentation quality gates (Definition of Done)

Before declaring a documentation task complete:

- [ ] Every `VERIFIED` claim has inspected source/probe evidence and bounded confidence.
- [ ] All internal relative links resolve (`verify-doc-links.mjs` passes).
- [ ] Mermaid syntax renders (`verify-mermaid-blocks.mjs` passes).
- [ ] No internal governance markers appear in user-reachable strings (`governance:gate` passes).
- [ ] No secrets, PII, or credentials in changed Markdown (`security:scan` passes).
- [ ] Affected `FILE:` headers updated (AGENTS.md §8).
- [ ] Traceability matrix updated if a feature spec changed.
- [ ] Superseded material archived to `docs/archive/<date>-<reason>/` with provenance README — never deleted without review.
- [ ] No production source code modified; git diff contains only authorized doc changes.
- [ ] `docs-writer` review recorded (inline if subagent unavailable).

## 11. Archive policy

- Archive-not-delete: superseded or historical material moves to `docs/archive/<date>-<reason>/` with a provenance README.
- Archive pages are evidence, not instruction — a fresh clone cannot see gitignored `.ai-memory/`, so nothing binding may live only there.
- Preserve filenames required by tools or workflows; record every move/merge/archive/deletion in `docs/governance/cleanup-manifest.md`.

## 12. Navigable entry points

All principal documents are directly discoverable from `docs/README.md` (directory taxonomy) and `docs/DOCUMENTATION_MAP.md` (concern → authority routing). `docs/INDEX.md` provides the canonical navigation index.
