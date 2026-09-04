# GeoVerity / CapeWise — Architecture Decision Log

This log indexes all formal Architecture Decision Records (ADRs) governing the GeoVerity Spatial Intelligence Platform.

| ADR ID | Title | Status | Date | Decision Summary |
| :--- | :--- | :--- | :--- | :--- |
| **ADR-0001** | [GeoVerity Platform Hierarchy & CapeWise Reference Tenant](ADR/0001-geoverity-platform-capewise-reference-tenant.md) | **ACCEPTED** | 2026-08-31 | Establish GeoVerity as parent spatial intelligence platform; CapeWise / CoCT remains the flagship reference tenant & statutory data pack. |
| **ADR-0002** | Dual Persistence Engine (Firestore NoSQL + Cloud SQL PostgreSQL) | **ACCEPTED** | 2026-08-20 | Firestore for real-time reactive user state & workspaces; PostgreSQL for relational CRM, observations & leads. |
| **ADR-0003** | EPSG Invariants & Statutory CoCT Valuation Sliding-Tier Framework | **ACCEPTED** | 2026-08-25 | Standardize EPSG:4326 for storage, EPSG:3857 for canvas rendering, and July 1st fiscal year rate bands. |
| **ADR-0004** | [Deterministic Evidence-Finding-Preflight Pipeline & Cryptographic Sealing](ADR/0004-evidence-finding-preflight-cryptographic-sealing.md) | **ACCEPTED** | 2026-08-31 | Mandate 100% evidence-to-finding provenance, fatal preflight blocking on orphan data, and SHA-256 report sealing. |
| **ADR-0005** | [Project-Centric Spatial Workbench & Publication Preflight Modal](ADR/0005-project-centric-workbench-and-preflight-modal.md) | **ACCEPTED** | 2026-08-31 | Establish dual workspace mode, hybrid socratic briefs, strict conflict badges, two-step preflight modal, and embedded agent drawer. |
| **ADR-0006** | [Tri-Panel Dashboard, Contextual Spatial Actions, and Role-Gated Sealing](ADR/0006-tri-panel-dashboard-contextual-map-and-role-gated-sealing.md) | **ACCEPTED** | 2026-08-31 | Establish tri-panel dashboard hierarchy, floating contextual parcel tools, stateful research brief matrix, and role-gated publication. |
| **ADR-0007** | [Omni-Search Command Palette, Active Overlay Registry, and Landing Modernization](ADR/0007-omni-search-overlay-registry-and-landing-modernization.md) | **ACCEPTED** | 2026-08-31 | Unify search into Cmd+K palette, coordinate overlay docking, harden Recharts containers, and modernize landing copy. |
| **ADR-0008** | [Unified Urban Planning Intelligence Domain](ADR/0008-urban-planning-intelligence-domain.md) | **ACCEPTED** | 2026-09-04 | One shared planning domain (registry, evidence, jobs, bounded agent) for ten capabilities; live ODP FeatureServers; Bearer-strict planning auth. |
