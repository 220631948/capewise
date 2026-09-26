<!--
 * ============================================================
 * FILE: docs/product/decisions/ADR-0016-feature-registry-governance.md
 * PURPOSE:
 *   Durable decision: docs/product/feature-registry.md is the canonical
 *   feature index with immutable CW-* IDs; governance rules for add,
 *   change, complete, deprecate, reject; PR checklist and CI hooks.
 *
 * RESPONSIBILITIES:
 *   - Single canonical view; stable identifiers; no duplicate systems
 *
 * ARCHITECTURE ROLE:
 *   Product governance ADR (PROPOSED pending owner acceptance).
 *
 * KEY ELEMENTS:
 *   - Registry + features/ + workflows + backlog ownership and lifecycle
 *
 * DEPENDENCIES:
 *   - ../feature-registry.md, ../open-questions.md (OQ-003)
 *
 * DATA FLOW:
 *   Input: audit need for canonical reference
 *   Output: authoritative governance once ACCEPTED
 *
 * CHANGE NOTES:
 *   - 2026-09-21: Proposed from repository audit.
 *
 * AI AGENT NOTES:
 *   - Status PROPOSED until Product and Architecture accepts
 * ============================================================
 -->

---
id: ADR-0016
title: Feature Registry Governance
status: PROPOSED
date: 2026-09-21
decision_owner: Product and Architecture
technical_owner: UNKNOWN
scope:
  - Product documentation
  - Feature lifecycle
related_features: []
related_workflows:
  - WF-PROPERTY-001
supersedes: null
superseded_by: null
review_due: null
---

# ADR-0016: Feature Registry Governance

## 1. Decision summary

`docs/product/feature-registry.md` is the canonical CapeWise feature index.
Material capabilities carry immutable `CW-<DOMAIN>-<NNN>` IDs with dedicated
specs under `docs/product/features/`. Legacy backlog docs defer to it; no
parallel registry may be created.

## 2. Status

`PROPOSED` — needs Product and Architecture acceptance (OQ-003 context:
legacy ADR-0001..0014 files are missing; this ADR restarts the owned sequence
at 0016 without claiming their numbers).

## 3. Context

Two backlog systems coexisted (`product-backlog-matrix.md`, roadmap phases)
plus per-package walkthroughs, while 30+ bot PRs generated doc noise. Agents
need one traceable reference for scope, maturity, evidence, and roadmap state.
Repository evidence: `docs/product/` listing; 9 closed bot DRAFT PRs (#114–122).

## 4. Decision drivers

Single canonical view; stable IDs across roadmap/implementation/tests; low
maintenance cost; agent-compatible traceability; no duplicate systems.

## 5. Constraints and invariants

Tenant isolation never rests on docs; EPSG:4326 storage unchanged; repo
instructions take precedence; IDs immutable and never reused; accepted
decisions auditable in git history.

## 6. Considered options

### Option A: Canonical registry (adopted pattern)

File-per-feature + index + workflows + backlog + ADRs under `docs/product/`.
Advantages: traceable, agent-friendly, cheap. Disadvantages: upfront authoring
cost (~60 specs). Risks: staleness without PR-checklist enforcement.

### Option B: Wiki/Notion-only product docs

Advantages: richer editing. Disadvantages: detached from repo evidence,
invisible to coding agents, no git audit trail. Rejected: violates
repository-first operating contract.

### Option C: Status-quo (matrix + roadmap + walkthroughs)

Advantages: zero cost. Disadvantages: overlapping sources already diverged;
no stable IDs; bot-PR noise ungoverned. Rejected: the problem statement.

## 7. Decision

Adopt Option A. `feature-registry.md` is canonical; `features/` holds specs;
`workflow-inventory.md`, `feature-backlog.md`, `capability-map.md`,
`open-questions.md` are supporting; `decisions/` holds ADRs from 0016 up.
Legacy matrix/roadmap remain as history and defer on conflicts.

## 8. Rationale

Only Option A gives agents stable IDs bound to file evidence with git history,
at the cost of one authoring pass. B detaches truth from repo; C preserves the
divergence that motivated the audit.

## 9. Consequences

Positive: one scope reference for SDD briefs; reviewable maturity changes.
Negative: authors must update specs with code (PR-checklist burden).
Debt: P2 specs deferred — recorded in backlog, owner Product.

## 10. Architecture and data impact

Docs only. No runtime, schema, CRS, auth, or infra impact. `NOT APPLICABLE`
beyond documentation imports/exports.

## 11. Security, privacy, and tenancy impact

Registry must never contain secrets, PII, or tenant data — evidence links are
file paths and commit refs only. No auth boundary changes.

## 12. Accessibility and UX impact

`NOT APPLICABLE` (documentation artifact).

## 13. Performance and operational impact

Negligible (markdown). Monitoring: optional link-check CI later (not in audit).

## 14. Implementation plan

Phase 1 (this audit): index + map + workflows + backlog + questions + ADR +
P0/P1/EXP specs. Phase 2: P2 specs. Phase 3: PR-checklist enforcement + link CI.

## 15. Migration and compatibility

Legacy docs untouched (history). No data migration. Rollout: immediate on
acceptance.

## 16. Failure modes and mitigations

Staleness: mitigated by PR checklist (§7.12) and `last_verified` discipline.
ID collision: mitigated by immutable allocation + index review.

## 17. Verification plan

Registry rows link specs; specs link evidence; spot-check on each campaign;
`last_verified` changes only with evidence review.

## 18. Rollback strategy

Revertible by git revert; no data coupling. Irreversible: none.

## 19. Alternatives rejected

Options B and C (see §6).

## 20. Open questions

- OQ-003: missing legacy ADRs 0001–0014 (non-blocking).

## 21. Related records

Features: registry-wide. Workflows: WF-PROPERTY-001. Evidence: `docs/product/`
listing 2026-09-21; closed PRs #114–122.

## 22. Decision acceptance

- Decision owner: Product and Architecture
- Accepted by: UNKNOWN — Acceptance date: UNKNOWN — Conditions: none recorded

## 23. Change log

- 2026-09-21: ADR proposed.
