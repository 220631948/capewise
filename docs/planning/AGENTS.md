<!--
FILE: docs/planning/AGENTS.md
PURPOSE: Scoped instructions for the CapeWise 16-document master planning suite and task queue.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: 2026-10-09: Created per Master Task v3.0 directory-scoped instruction architecture.
-->

# CapeWise Planning Instructions (`docs/planning/AGENTS.md`)

This file governs the strategic planning suite, task queues, and capability tracking in `docs/planning/`. Universal platform rules remain in the repository root [`../../AGENTS.md`](../../AGENTS.md), and general documentation rules remain in [`../AGENTS.md`](../AGENTS.md).

---

## 1. The 16-Document Master Planning System

The planning suite coordinates portfolio releases, priorities, and implementation traceability:

- `00-PLANNING-INDEX.md`: Master index and system structure.
- `01-EXECUTIVE-SUMMARY.md`: Strategic vision and platform milestones.
- `02-CURRENT-CAPABILITY-MATRIX.md`: Ground-truth assessment of verified capabilities today.
- `03-SYSTEM-ARCHITECTURE.md`: Architecture overview and roadmap targets.
- `04-DATA-PIPELINE-STRATEGY.md`: Ingestion, cadastral, and spatial pipeline plans.
- `05-AI-ML-STRATEGY.md`: Spatial AI agent, hybrid planner, and Gemini integration roadmap.
- `06-COMMERCIAL-STRATEGY.md`: Monetization, subscription tiers, and entitlement specs.
- `07-SECURITY-COMPLIANCE.md`: DevSecOps, POPIA privacy, and tenancy roadmap.
- `08-INFRASTRUCTURE-DEVOPS.md`: Cloud deployment, Azure App Service, and CI/CD targets.
- `09-OBSERVABILITY-MONITORING.md`: Tracing, health probes, and logging strategy.
- `10-DEVELOPMENT-METHODOLOGY.md`: SDD engineering processes and test-driven standards.
- `11-DEPENDENCY-GRAPH.md`: Subsystem dependency map and critical path analysis.
- `12-QUALITY-GATES.md`: Quality regression gates and merge thresholds.
- `13-TRACEABILITY-MATRIX.md`: End-to-end traceability (Requirements → Specs → Code → Tests).
- `14-SPECIFICATION-UPDATE-REGISTER.md`: Audit ledger for specification changes.
- `15-NEXT-WORK-QUEUE.md`: Prioritized task queue for development waves.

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
