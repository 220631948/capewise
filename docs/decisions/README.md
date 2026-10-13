<!--
FILE: docs/decisions/README.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-13 (PBI-014 index update only; broader baseline 2026-10-09)
CHANGE NOTES: 2026-10-13: registered Proposed ADR-005 under scoped documentation approval; no architecture acceptance. 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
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

The legacy ADR/ and product/decisions/ registries are also active. Supplied four Proposed ADRs are a third sequence with colliding IDs. Never cite by number alone; include full path.

Use the [template](ADR-000-template.md). If accepted, record who decided, the effective commit, migration plan, tests and any superseded ADRs.
