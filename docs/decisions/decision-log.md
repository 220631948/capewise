<!--
FILE: docs/decisions/decision-log.md
PURPOSE: Architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# GeoVerity / CapeWise — Architecture Decision Log

This log indexes all formal Architecture Decision Records (ADRs) governing the GeoVerity Spatial Intelligence Platform.

> **ID-collision warning (2026-10-06, IA migration audit).** This legacy tree (`docs/decisions/ADR/`) and the product tree (`docs/product/decisions/`, indexed at [ADR-0001 feature registry](../product/decisions/README.md)) are **two independent ADR sequences that reuse the same numbers for different decisions**. `ADR-0001` and `ADR-0004` each name two unrelated decisions across the two trees, and `ADR-0002` / `ADR-0003` are recorded here with **no ADR file** while the product tree has files under those numbers. Identifiers are preserved as-is — never renumber an existing ADR. When citing one of these IDs in prose, always include its path. Consolidating the two sequences requires owner acceptance and is an open decision, not an applied change.

| ADR ID | Title | Status | Date | Decision Summary |
| :--- | :--- | :--- | :--- | :--- |
| **ADR-0001** | [GeoVerity Platform Hierarchy & CapeWise Reference Tenant](ADR/0001-geoverity-platform-capewise-reference-tenant.md) | **ACCEPTED** | 2026-08-31 | Establish GeoVerity as parent spatial intelligence platform; CapeWise / CoCT remains the flagship reference tenant & statutory data pack. |
| **ADR-0002** | Dual Persistence Engine (Firestore NoSQL + Cloud SQL PostgreSQL) — *no ADR file in this tree; ID reused by [product ADR-0002](../product/decisions/ADR-0002-map-interaction-mode-ownership.md) for a different decision* | **ACCEPTED** | 2026-08-20 | Firestore for real-time reactive user state & workspaces; PostgreSQL for relational CRM, observations & leads. |
| **ADR-0003** | EPSG Invariants & Statutory CoCT Valuation Sliding-Tier Framework — *no ADR file in this tree; ID reused by [product ADR-0003](../product/decisions/ADR-0003-statutory-valuation-source-of-truth.md) for a different decision* | **ACCEPTED** | 2026-08-25 | Standardize EPSG:4326 for storage, EPSG:3857 for canvas rendering, and July 1st fiscal year rate bands. |
| **ADR-0004** | [Deterministic Evidence-Finding-Preflight Pipeline & Cryptographic Sealing](ADR/0004-evidence-finding-preflight-cryptographic-sealing.md) | **ACCEPTED** | 2026-08-31 | Mandate 100% evidence-to-finding provenance, fatal preflight blocking on orphan data, and SHA-256 report sealing. |
| **ADR-0005** | [Project-Centric Spatial Workbench & Publication Preflight Modal](ADR/0005-project-centric-workbench-and-preflight-modal.md) | **ACCEPTED** | 2026-08-31 | Establish dual workspace mode, hybrid socratic briefs, strict conflict badges, two-step preflight modal, and embedded agent drawer. |
| **ADR-0006** | [Tri-Panel Dashboard, Contextual Spatial Actions, and Role-Gated Sealing](ADR/0006-tri-panel-dashboard-contextual-map-and-role-gated-sealing.md) | **ACCEPTED** | 2026-08-31 | Establish tri-panel dashboard hierarchy, floating contextual parcel tools, stateful research brief matrix, and role-gated publication. |
| **ADR-0007** | [Omni-Search Command Palette, Active Overlay Registry, and Landing Modernization](ADR/0007-omni-search-overlay-registry-and-landing-modernization.md) | **ACCEPTED** | 2026-08-31 | Unify search into Cmd+K palette, coordinate overlay docking, harden Recharts containers, and modernize landing copy. |
| **ADR-0008** | [Unified Urban Planning Intelligence Domain](ADR/0008-urban-planning-intelligence-domain.md) | **ACCEPTED** | 2026-09-04 | One shared planning domain (registry, evidence, jobs, bounded agent) for ten capabilities; live ODP FeatureServers; Bearer-strict planning auth. |
| **ADR-0009** | [Phase 3 Environmental + AI Property Intelligence](ADR/0009-phase3-environmental-ai-intelligence.md) | **ACCEPTED** | 2026-09-12 | Indexed 2026-10-06 — this ADR existed in `ADR/` but was missing from this log. Phase 3 environmental/AI intelligence scope. |
| **ADR-0010** | [Neighborhood Profile & Accessibility Intelligence](ADR/0010-neighborhood-profile-accessibility.md) | **ACCEPTED** | 2026-09-13 | Indexed 2026-10-06 — file existed in `ADR/` unlinked. Eleven decisions: no composite score in v1, Turf straight-line geodesic distance, explicit user trigger, radius allowlist, Places New field masks, 30-day tenant cache TTL, CBD fixture mode, transit caveat, MapLibre layer order, agent-core tool, routes-api unconfigured disclosure. |
| **ADR-0015** | [Spatial UI Evolution & Tri-Panel Workbench](ADR/ADR-0015-spatial-ui-evolution-and-tri-panel-workbench.md) | **ACCEPTED** | 2026-09-17 | Indexed 2026-10-06 — file existed in `ADR/` unlinked, and is the only file in this tree using the `ADR-NNNN-` filename prefix instead of `NNNN-`. Thirteen interview mandates covering OmniSearch, spatial-tool FSM, and mobile responsive behaviour. |

**Sequence gaps in this tree:** `ADR-0011`–`ADR-0014` were never allocated here. `0002` / `0003` are summary-only records with no file.
