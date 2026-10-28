<!--
FILE: docs/decisions/README.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-27 (ADR-0026 indexed; ADR-0027 registered as Proposed)
CHANGE NOTES: 2026-10-27: indexed ADR-0026 (file existed, table did not list it — an inventory gap, not a decision change) and registered Proposed ADR-0027 for FEAT-SOL-001. 2026-10-13: registered Proposed ADR-005 under scoped documentation approval; no architecture acceptance. 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Architecture Decision Records

These are **candidate decisions only**. `Proposed` ADRs are not permission to alter the current project. A project owner must inspect source, weigh alternatives and mark `Accepted` with a dated decision before any ADR becomes binding.

| ADR | Subject | Status |
|---|---|---|
| [ADR-001](ADR-001-identity-and-tenancy.md) | Identity, tenant and server authorization ownership | Approved (2026-10-09) |
| [ADR-002](ADR-002-spatial-coordinate-contract.md) | CRS interchange and metric computation boundaries | Approved (2026-10-09) |
| [ADR-003](ADR-003-report-artifacts.md) | Evidence manifest and independently verifiable report artifacts | Proposed |
| [ADR-004](ADR-004-commercial-ledger.md) | Commercial entitlement/credit/usage ledger | Proposed |
| [ADR-005](ADR-005-deal-workflow-and-activity-atomicity.md) | Deal workflow commands, activity and required audit atomicity (PBI-014) | Proposed (2026-10-13; implementation blocked) |
| [ADR-008](ADR-008-persistent-webgl-cinematic-landing.md) | Persistent WebGL canvas architecture and AWS Terrarium DEM for cinematic landing | Approved (2026-10-14) |
| [ADR-0017](ADR-0017-permitwise-modular-architecture.md) | PermitWise internal domain module vs microservices rewrite | Proposed (2026-10-14; Gate 2 pending) |
| [ADR-0018](ADR-0018-assessment-execution-orchestration.md) | Assessment execution orchestration & version-pinned async jobs | Proposed (2026-10-14; Gate 2 pending) |
| [ADR-0019](ADR-0019-property-identity-and-cadastral-lineage.md) | Property identity, SG26 parcel code and cadastral subdivision lineage | Proposed (2026-10-14; Gate 2 pending) |
| [ADR-0020](ADR-0020-multi-tenant-intelligence-isolation.md) | Multi-tenant intelligence isolation vs public spatial cache reuse | Proposed (2026-10-14; Gate 2 pending) |
| [ADR-0021](ADR-0021-commercial-entitlement-report-lifecycle.md) | Commercial transaction, quota entitlement and report delivery lifecycle | Proposed (2026-10-14; Gate 2 pending) |
| [ADR-0022](ADR-0022-regulatory-change-and-report-validity.md) | Regulatory change detection and immutable historical report validity | Proposed (2026-10-14; Gate 2 pending) |
| [ADR-0023](ADR-0023-audit-first-documentation-governance.md) | Audit-first documentation governance & single source of truth | Proposed (2026-10-14; Gate 2 pending) |
| [ADR-0024](ADR-0024-gis-data-provenance-and-spatial-compute.md) | GIS data provenance, licensing boundaries and temporal reproducibility | Proposed (2026-10-14; Gate 2 pending) |
| [ADR-0025](ADR-0025-explainable-scoring-and-ai-boundaries.md) | Explainable scoring, hard regulatory blocker gates and AI boundaries | Proposed (2026-10-14; Gate 2 pending) |
| [ADR-0026](ADR-0026-locked-architecture-and-ux-tradeoffs.md) | Locked architecture and UX tradeoffs (ten calibration decisions) | Approved (2026-10-16) |
| [ADR-0027](ADR-0027-solar-storage-architecture.md) | Solar & storage architecture boundaries (`FEAT-SOL-001`) | Proposed (2026-10-27) |

The legacy ADR/ and product/decisions/ registries are also active. Supplied four Proposed ADRs are a third sequence with colliding IDs. Never cite by number alone; include full path.

Use the [template](ADR-000-template.md). If accepted, record who decided, the effective commit, migration plan, tests and any superseded ADRs.
