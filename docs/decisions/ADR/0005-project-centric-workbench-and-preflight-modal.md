<!--
FILE: docs/decisions/ADR/0005-project-centric-workbench-and-preflight-modal.md
PURPOSE: Architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# ADR 0005: Project-Centric Spatial Workbench & Publication Preflight Modal Architecture

## Status
**ACCEPTED** (2026-08-31)

## Context
Following the Antigravity 3.0 Socratic Interview & Design Alignment, the platform architecture requires a unified, project-centric workflow connecting spatial analysis, research questions, evidence collections, findings, and publication gates into an integrated experience.

## Decisions
1. **Dual Workspace Architecture**:
   - Primary workflow: Project-Centric Workspace (`/app/projects/:projectId/*`) encapsulating Overview, Site, Research, Evidence, Findings, Maps, Reports, and Agent Runs.
   - Secondary workflow: Global Explore Mode (`/app/map`) for ad-hoc parcel exploration and quick project creation.
2. **Hybrid Socratic Research Briefs**:
   - Projects auto-populate baseline statutory questions (Valuation bands, zoning rules, 500m amenity buffer).
   - Analysts can create custom research inquiries; AI agents suggest risk probes for flagged municipal anomalies.
3. **Strict Finding Provenance & Conflict Surfacing**:
   - Findings require non-empty verified evidence links (`linkedEvidenceIds`).
   - Contradictory evidence triggers a `Conflict / Review Required` status badge and surfaces in preflight checks.
4. **Two-Step Publishing Preflight Modal**:
   - Preflight checklist evaluates Identity, Coordinates, Evidence links, and Governance before report generation.
   - Passing preflight generates a cryptographic SHA-256 sealed snapshot (`ImmutableReportSnapshot`) and opens PDF/print export.
   - Fatal errors strictly block snapshot creation and PDF download.
5. **Embedded Supervised Agent Inspector**:
   - Right-side collapsible drawer displaying live agent execution phase (Frame -> Plan -> Act -> Verify -> Close), tool invocations, and collected evidence items.

## Consequences & Tradeoffs
- **Positives**: Complete alignment with modern Linear/Notion-like ergonomics, 100% provenance traceability, and zero-hallucination report publication.
- **Tradeoffs**: Requires strict multi-tab state persistence across project assets.
