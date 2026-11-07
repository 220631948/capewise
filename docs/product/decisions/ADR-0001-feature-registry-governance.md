<!--
FILE: docs/product/decisions/ADR-0001-feature-registry-governance.md
PURPOSE: Product architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
id: ADR-0001
title: Feature Registry Governance and Lifecycle Architecture
status: IMPLEMENTED
date: 2026-09-21
decision_owner: Principal Product Architect
technical_owner: Engineering Orchestrator
scope:
  - Product documentation
  - Feature lifecycle governance
  - Subagent-driven development contracts
related_features:
  - CW-PLT-001
related_workflows:
  - WF-PLATFORM-001
supersedes: null
superseded_by: null
review_due: 2027-09-21
---

# ADR-0001: Feature Registry Governance and Lifecycle Architecture

## 1. Decision Summary

CapeWise will maintain `docs/product/feature-registry.md` as the single canonical index for all platform capabilities. Every material capability is assigned an immutable stable identifier (`CW-<DOMAIN>-<NNN>`) and mapped across a standardized lifecycle state, delivery state, and recommendation.

## 2. Status

`IMPLEMENTED` — Initialized with 50+ capabilities across 12 domains, verified by repository source inspection.

## 3. Context

Prior to this decision, product capabilities, roadmap items, and technical debt were documented across multiple fragmented Markdown files (`product-backlog-matrix.md`, `next-best-feature-recommendation.md`, `implementation-roadmap.md`, `HANDOVER.md`). This fragmentation caused AI agents and engineering leads to duplicate work, misjudge feature completeness, and introduce drift between code and documentation.

## 4. Decision Drivers

- **Canonical Truth**: A single definitive index that prevents documentation drift across human and AI developers.
- **Stable Identifiers**: Permanent IDs (`CW-PAR-001`, `CW-VAL-001`) that never change when priorities, releases, or owners shift.
- **Evidence-Backed**: No feature may be marked `COMPLETE` without concrete file paths, exported symbols, and automated test proof.
- **Agent Alignment**: Compatibility with Antigravity Boost and Subagent-Driven Development (SDD) orchestration protocols.

## 5. Constraints and Invariants

- Feature IDs are immutable and never re-used after retirement or merging.
- No feature may be marked `COMPLETE` unless reachable end-to-end, tested, and documented.
- Deprecated features remain permanently listed with their rationale or successor pointer.

## 6. Considered Options

### Option A: Distributed Component Documentation (Colocated READMEs)
- **Advantages**: Keeps docs adjacent to code.
- **Disadvantages**: Impossible to obtain a platform-wide roadmap view; high overhead for cross-cutting spatial workflows.

### Option B: Canonical Registry under `docs/product/` (Selected)
- **Advantages**: Unified index, stable IDs, clear governance, seamless ingestion by AI agents.
- **Disadvantages**: Requires disciplined update triggers during pull requests.

## 7. Decision

Adopt Option B. Establish `docs/product/feature-registry.md` as the primary index, supported by `capability-map.md`, `workflow-inventory.md`, `feature-backlog.md`, and `decisions/`.

## 8. Consequences

- **Positive**: Complete clarity on platform completeness; eliminates speculative development.
- **Negative**: PRs touching features require updating the registry table and `last_verified` date.
- **Technical Debt Introduced**: None; reduces existing documentation debt.

## 9. Verification Plan

- Check that every feature row links to repository evidence.
- Verify that duplicate IDs do not exist in `docs/product/feature-registry.md`.
- Automated sanity test: verify that cited files exist on disk.
