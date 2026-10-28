<!--
FILE: docs/planning/AGENTS.md
PURPOSE: Scoped instructions for the CapeWise 16-document master planning suite and task queue.
LAST-VERIFIED: 2026-10-28
CHANGE NOTES:
  - 2026-10-28: Refreshed for current state; confirmed alignment with root AGENTS.md §21 and 15-NEXT-WORK-QUEUE.md.
  - 2026-10-12: Reconciled §1 16-document list with `00-PLANNING-INDEX.md` §4 (`CONFLICT-GOV-01`).
  - 2026-10-09: Created per Master Task v3.0 directory-scoped instruction architecture.
-->

# CapeWise Planning Instructions (`docs/planning/AGENTS.md`)

This file governs the strategic planning suite, task queues, and capability tracking in `docs/planning/`. Universal platform rules remain in the repository root [`../../AGENTS.md`](../../AGENTS.md), and general documentation rules remain in [`../AGENTS.md`](../AGENTS.md).

---

## 1. The 16-Document Master Planning System

The planning suite coordinates portfolio releases, priorities, and implementation traceability:

- [`00-PLANNING-INDEX.md`](00-PLANNING-INDEX.md): Planning System Master Index — entry point, ontology, hierarchy, ID registry, governance workflow.
- [`01-EVIDENCE-AND-SOURCE-REGISTER.md`](01-EVIDENCE-AND-SOURCE-REGISTER.md): Evidence & Source Register — comprehensive audit of all documents, code forensics, and conflict resolutions.
- [`02-CURRENT-CAPABILITY-MATRIX.md`](02-CURRENT-CAPABILITY-MATRIX.md): Current Capability Matrix — forensic evaluation of existing CapeWise functionality (`CAP-001`+).
- [`03-FEATURE-PORTFOLIO.md`](03-FEATURE-PORTFOLIO.md): Master Feature Portfolio — domain-organized capability catalogue (`FEAT-*`) across 12 product domains.
- [`04-COMMERCIAL-FEATURE-PORTFOLIO.md`](04-COMMERCIAL-FEATURE-PORTFOLIO.md): Commercial Feature Portfolio — monetization mechanisms, buyer personas, willingness-to-pay hypotheses, packaging.
- [`05-PRODUCT-BACKLOG.md`](05-PRODUCT-BACKLOG.md): Actionable Product Backlog — ranked backlog items (`PBI-001`+), multi-dimensional prioritization scores.
- [`06-TECHNICAL-ENABLER-BACKLOG.md`](06-TECHNICAL-ENABLER-BACKLOG.md): Technical Enabler Backlog — architecture, security, billing, jobs, test infrastructure (`ENAB-001`+).
- [`07-RESEARCH-VALIDATION-BACKLOG.md`](07-RESEARCH-VALIDATION-BACKLOG.md): Research & Validation Backlog — legal, statutory, data, and market research questions (`RES-001`+).
- [`08-DATA-AND-LICENSING-BACKLOG.md`](08-DATA-AND-LICENSING-BACKLOG.md): Data & Licensing Backlog — data provider catalog, commercial usage rights, freshness, fallbacks (`DATA-001`+).
- [`09-DEPENDENCY-MAP.md`](09-DEPENDENCY-MAP.md): System Dependency Map — critical path diagrams, Mermaid dependency graphs, cross-domain blockers.
- [`10-DELIVERY-WAVES.md`](10-DELIVERY-WAVES.md): Long-Horizon Delivery Waves — strategic execution sequence across Waves 0 through 7 and commercial decision gates (`CDG-01`..`03`).
- [`11-RISK-ASSUMPTION-DECISION-REGISTER.md`](11-RISK-ASSUMPTION-DECISION-REGISTER.md): Risk, Assumption & Decision Register — `RISK-xxx`, `ASM-xxx`, `DEC-xxx`, and Open Questions (`OQ-xxx`).
- [`12-QUALITY-GATES.md`](12-QUALITY-GATES.md): Quality Gates & Delivery Standards — 15 mandatory verification gates, Definition of Ready, Definition of Done.
- [`13-TRACEABILITY-MATRIX.md`](13-TRACEABILITY-MATRIX.md): End-to-End Traceability Matrix — bidirectional traceability (Goals → Requirements → Features → Backlog → Waves) and commercial-import crosswalk.
- [`14-SPECIFICATION-UPDATE-REGISTER.md`](14-SPECIFICATION-UPDATE-REGISTER.md): Specification Update Register — formal amendment queue (`SPEC-UPDATE-xxx`) for the core 01–06 specs.
- [`15-NEXT-WORK-QUEUE.md`](15-NEXT-WORK-QUEUE.md): Next Work Queue — immediate operational triage (`NOW READY`, `NEXT`, `RESEARCH FIRST`, `BLOCKED`, `LATER`, `DEFERRED`).

---

## 2. Planning Governance Rules

1. **Next-Work Queue Discipline (`15-NEXT-WORK-QUEUE.md`):**
   - The task queue defines priority order, but **does NOT grant automatic authorization** to implement production features.
   - Agents must inspect dependencies and obtain explicit user authorization before beginning feature implementation.
2. **Capability Matrix Integrity (`02-CURRENT-CAPABILITY-MATRIX.md`):**
   - Capabilities may only be classified as `VERIFIED` when backed by concrete test evidence or working source code.
   - Never mark future roadmap milestones as complete.
3. **Traceability Synchronization:**
   - Whenever a feature or specification moves, update `13-TRACEABILITY-MATRIX.md` and log the update in `14-SPECIFICATION-UPDATE-REGISTER.md`.

---

## 3. Verification Commands

Before completing planning updates, run:

```bash
# Verify link integrity across planning suite
node scripts/qa/verify-doc-links.mjs
```
