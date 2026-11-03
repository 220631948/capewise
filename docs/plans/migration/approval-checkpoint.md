<!--
FILE: docs/plans/migration/approval-checkpoint.md
PURPOSE: Checkpoint register, operator approval criteria, and mandatory stop conditions
         for the geospatial intelligence and Earth Observation migration.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created approval checkpoint and stop-condition register.
-->

# Geospatial Intelligence Migration Approval Checkpoint

This document records the formal checkpoint status, required operator approvals, and stop conditions governing the transition from research and planning to code implementation.

---

## 1. Research & Planning Phase Completion Status

| Milestone / Deliverable | Status | Verification Evidence |
|---|:---:|---|
| **Research Catalog Suite (`docs/planning/research/*`)** | **COMPLETE** | 6 technical documents + README index created and verified. |
| **Target Architecture & ADRs (`docs/architecture/*`, `docs/decisions/*`)** | **COMPLETE** | System architecture with Mermaid diagrams, `ADR-0028`, and `ADR-0029` authored. |
| **Feature Specifications (`docs/plans/features/*`)** | **COMPLETE** | Feature opportunity matrix and 4 domain feature specs authored. |
| **Migration & Backlog Suite (`docs/plans/migration/*`)** | **COMPLETE** | Roadmap, dependency graph, risk register, DoD, and PBIs 051-060 authored. |
| **Code Implementation State** | **HELD (PLANNING ONLY)** | Zero product code modified in `src/` or `server.ts` during this phase. |

---

## 2. Mandatory Implementation Approval Gates

Before any implementation work begins on `PBI-051` (PMTiles Cadastre) or subsequent items:

1. **Operator Approval Requirement:** The operator must review and approve `ADR-0028` (Cloud-Native Vector Tiling & STAC Raster Architecture) and `ADR-0029` (GISCARTA External Tile Boundary Contract).
2. **Work Allocation Gate:** Exactly one `READY` task may be claimed at a time, executed in an isolated branch/worktree, and accompanied by automated tests.
3. **Statutory & Security Invariants:** All implementations must preserve `coctFY2025()` municipal rates, DMS 2015 zoning rules, EPSG:4326 coordinate standards, and zero governance leaks in product surfaces (`npm run governance:gate`).

---

## 3. Mandatory Stop Conditions (`AGENTS.md` §21.5)

Implementation or deployment MUST stop immediately if:
- Required operator authorization is absent or ambiguous.
- A proposed dependency introduces AGPL or restrictive viral copyleft licenses into the client bundle.
- Personal identifying information (POPIA) is detected in unredacted ingestion feeds.
- Any quality gate (`npm run test:quality`, `tsc`, `eslint`, `docs:links`) fails.
