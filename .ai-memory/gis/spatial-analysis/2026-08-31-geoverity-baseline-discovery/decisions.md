# Session Decisions: GeoVerity / CapeWise Autonomous Engineering

## Decision 1: GeoVerity Parent Platform Architecture
- **Date**: 2026-08-31
- **Status**: APPROVED (User-confirmed via Kickoff Gate)
- **Context**: Transition from single-city CapeWise moniker to multi-region GeoVerity Spatial Intelligence Platform.
- **Decision**: Position GeoVerity as the parent platform (GeoVerity Intelligence, Maps, Evidence, Research, Agent, Reports) while keeping CapeWise / City of Cape Town (CoCT) as the flagship reference tenant and verified statutory data pack.
- **ADR Reference**: `docs/decisions/ADR/0001-geoverity-platform-capewise-reference-tenant.md`

## Decision 2: Artifact-First Evidence Governance
- **Date**: 2026-08-31
- **Status**: APPROVED
- **Context**: Maintain high traceability, zero hallucinations, and rigorous spatial/security invariants across agent operations.
- **Decision**: Populate and actively synchronize canonical yaml matrices (`project-state.yaml`, `capability-matrix.yaml`, `risk-register.yaml`, `evidence-ledger.yaml`, `test-matrix.yaml`, tech/library/tool/skill/subagent registries) in `artifacts/` and `docs/`.
