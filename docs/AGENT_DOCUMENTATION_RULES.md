<!--
FILE: docs/AGENT_DOCUMENTATION_RULES.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# AI Coding Agent: Documentation and Change Protocol

**Role:** Extend and reconcile CapeWise documentation with the **actual current code**; do not retrofit code to a guessed diagram.

## First action: inspect, then plan

1. Read the current `README`, `AGENTS.md` or repo-level agent rules, `package.json`/lockfiles, app routes, Express API registrations, Firebase rules, Drizzle/migrations, CI/deploy config and the canonical six planning specs if present.
2. List conflicts with this starter. Classify maturity as `VERIFIED`, `PARTIAL`, `PLANNED`, `PROPOSED`, `SUPERSEDED` or `UNKNOWN`; track `RESEARCH_REQUIRED` and `BLOCKED` separately; include evidence paths and version/commit.
3. **Do not overwrite existing** `DESIGN.md`, `ARCHITECTURE.md` or six-spec spine. Propose merge/diff if one exists.
4. Produce documentation changes before code changes, and wait for explicit approval for broad architectural refactors or destructive migrations.

## Hard constraints

- Do not fabricate completed features, official municipal records, routes, tables, legal approvals, benchmark results or screenshots.
- Do not introduce Next.js/Laravel, FastAPI, old MapLibre/Vite packages or new services based on superseded history.
- No secrets in docs or client code; no client-enforced-only tenants/roles/paid quotas.
- Do not substitute default zeros/Null-Island for missing Cape Town parcel or zoning evidence.
- Keep EPSG:4326 `[longitude, latitude]` interchange semantics explicit, and prove projected/geodesic metrics.
- Respect source licence, POPIA and the advisory/official distinction.
- Existing user changes and branch state always take precedence over agent plans.
- Do not bundle licensed reference PDFs or redistribute copyrighted datasets.

## Documentation update checklist

- [ ] Locate relevant source paths/commit, feature owner and tests.
- [ ] Update impacted DESIGN/ARCHITECTURE/PRODUCT/API/DATA/SECURITY/TESTING docs, not all files indiscriminately.
- [ ] Update status and traceability from V2/V3 to V1 only with evidence.
- [ ] Add ADR for architectural tradeoff and rejected alternatives.
- [ ] Run Markdown link checks, Mermaid rendering/checks if available, and repo-defined CI without claiming success unless logs show it.
- [ ] Report exact files changed, baseline facts verified, remaining blockers and open questions.

## Acceptance criteria for documentation PR

- Every `CURRENT` assertion has a path or demonstrable dated source; no silent assumptions.
- All internal relative links resolve; Mermaid syntax renders.
- Each key workflow defines success/failure/empty/denied/partial states.
- Access control, source provenance, CRS and commercial billing boundaries are represented consistently.
- Source-of-truth conflicts are documented, never covered up by editing history.

## Governance supplement (2026-10-09)

### Ownership and authority

Product owner owns intended behavior/pricing; architecture owner reviews ADRs; domain engineers own technical contracts; QA owns evidence classification; documentation maintainers own navigation and link consistency. Names remain TBD rather than invented. AGENTS.md owns agent policy; adapters only reference/compress it. For current implementation use inspected source/config/tests and dated probes; for intended behavior use explicit owner decisions, approved ADRs and approved specifications. Never rewrite a requirement merely because code is incomplete.

### Status classification and evidence

VERIFIED = direct evidence supports the bounded claim; PARTIAL = relevant code exists but acceptance is incomplete; PLANNED = explicitly required/scheduled; PROPOSED = awaiting decision; SUPERSEDED = replaced with cited evidence/decision; UNKNOWN = insufficient evidence. BLOCKED and RESEARCH_REQUIRED are workflow states. Imported CURRENT means reported October baseline unless separately verified. Record file/symbol/line, inspection date, command/output where run, confidence and runtime limitations. Schema/config existence does not prove deployment.

### ADR and specification lifecycle

ADR: Proposed → owner review → Accepted/Rejected → Superseded/Deprecated with replacement reference. Record decision maker/date, rationale/alternatives, compatibility/migration and required tests before acceptance. Preserve old decisions; never approve through document installation. Three ADR namespaces coexist (`decisions/ADR/`, `product/decisions/`, supplied `decisions/ADR-00*`); cite the full path and consult each index before allocating IDs.

Feature: proposal → approved acceptance contract → scoped plan → authorized implementation → behavior verification → specification/backlog update. Keep proposal status until owner approval and PARTIAL until all acceptance checks pass. Canonical domain feature specs remain the established specification home; supplied feature drafts are cross-references, not silently superseding replacements.

### Update triggers and safe editing

Changes to behavior, contracts, APIs, schemas, authorization, evidence, CRS, deployment, owner decisions or documented commands trigger matching headers/contracts/specs/traceability/navigation updates. Record initial Git state and inspect existing target diffs; preserve recoverable copies before replacing drafts. Edit only authorized paths, avoid unrelated code/global-agent changes, and never expose secrets/PII. Explicit documentation authorization permits scoped edits after a plan; it does not authorize feature implementation or publication.

### Validation and Definition of Done

- All expected source documents are accounted for by content comparison and explicit decision in the [inventory](audits/DOCUMENTATION_SOURCE_INVENTORY.md).
- Local links/anchors resolve; fences/headings are consistent; diagram syntax is checked where functional tooling exists, with blocked tools recorded.
- Current claims have inspected source/probe evidence and bounded confidence; intended requirements and Proposed ADRs retain their status.
- Agent adapters resolve to AGENTS.md without a competing hierarchy, relaxed safety gates or unintended authority.
- Secret scanning covers changed/new Markdown, including untracked/ignored files; commands/logs remain redacted.
- Final hash/status comparison confirms existing non-documentation files and Git HEAD were unchanged; docs-writer checklist review is recorded.
- PASS/FAIL/SKIPPED/BLOCKED outcomes and remaining portability/runtime limits appear in the [integration report](audits/DOCUMENTATION_INTEGRATION_REPORT.md). A blocked gate prevents an unqualified fully-complete claim.
