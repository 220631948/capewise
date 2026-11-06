<!--
FILE: docs/decisions/ADR/0006-tri-panel-dashboard-contextual-map-and-role-gated-sealing.md
PURPOSE: Architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# ADR 0006: Tri-Panel Dashboard, Contextual Spatial Actions, and Role-Gated Publication Sealing

## Status
**ACCEPTED** (2026-08-31)

## Context
Following the completion of the Antigravity 3.0 Socratic alignment across all 5 application layers, specific UX ergonomics, role governance, and agent autonomy boundaries require formal architecture codification.

## Decisions
1. **Tri-Panel Intelligence Dashboard (`/app`)**:
   - **Panel 1 (Top)**: System Health KPIs & Quality Metrics (Evidence completeness, preflight pass rates, active agent tasks).
   - **Panel 2 (Middle)**: Actionable "Needs Attention" Work Queue (Pending preflight checks, unresolved mandatory research questions, review requests).
   - **Panel 3 (Bottom)**: Active & Recent Projects Grid with quick-access spatial thumbnails and provenance status badges.
2. **Contextual Spatial Action Bar on Map Selection**:
   - Selecting a parcel in the Hero Map Workspace activates a floating contextual action bar providing 1-click tools (250m/500m geodesic buffers, amenity catchment, CoCT sliding-tier valuation rate lookup).
   - All executed calculations automatically log into the active project's evidence ledger.
3. **Stateful Socratic Research Brief Matrix**:
   - Research questions track a formal 4-state lifecycle: `UNRESOLVED` -> `EVIDENCE_ATTACHED` -> `CALCULATED` -> `RESOLVED_WITH_FINDING`.
   - Mandatory questions remaining `UNRESOLVED` trigger fatal preflight blocks.
4. **Role-Gated Cryptographic Publication Authority**:
   - `super_admin`, `tenant_admin`, and designated Project Owners possess authority to seal final immutable SHA-256 snapshots (`ImmutableReportSnapshot`).
   - `standard_user` analysts can execute preflight audits and preview draft watermarked reports.
5. **Supervised Agent Autonomy with Mutation Ask-Gates**:
   - Background agents have full compute autonomy for spatial mathematics, cadastre queries, and document fact extractions.
   - Any state-mutating actions (saving findings, modifying project records, billable external APIs) are gated behind explicit human approval.

## Consequences & Tradeoffs
- **Positives**: Complete alignment with modern enterprise GIS expectations, zero unvetted findings, and strict tenant role governance.
- **Tradeoffs**: Requires maintaining real-time status synchronization between research questions and compiled findings.
