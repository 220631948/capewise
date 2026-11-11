<!--
FILE: docs/product/decisions/README.md
PURPOSE: Product architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Architecture Decision Records (ADRs)

Architecture Decision Records capture durable decisions that affect multiple features, platform boundaries, spatial correctness, security, tenancy, data contracts, or long-term maintainability.

## Status Definitions

- `PROPOSED`: Under review and not yet authoritative
- `ACCEPTED`: Approved and currently authoritative
- `IMPLEMENTED`: Accepted and verified in the production implementation
- `SUPERSEDED`: Replaced by a newer ADR
- `DEPRECATED`: Still present but no longer recommended for new work
- `REJECTED`: Considered and intentionally not adopted

## Index

> **ID-collision warning (2026-10-06, IA migration audit).** The numbers in this table are **not unique across the repository**. [`docs/decisions/decision-log.md`](../../decisions/decision-log.md) runs a second, older sequence in which `ADR-0001` = GeoVerity Platform Hierarchy and `ADR-0004` = Evidence-Finding-Preflight & Cryptographic Sealing — different decisions from the `ADR-0001` / `ADR-0004` rows below. Bare `ADR-0004` citations in `docs/architecture/provenance-model.md` and `docs/agent/agent-architecture.md` are therefore ambiguous and must be read with their path. Historical identifiers are preserved; do not renumber. Consolidating the two sequences needs owner acceptance.

| ADR | Title | Status | Date | Related Features | Superseded By |
|-----|-------|--------|------|------------------|---------------|
| [ADR-0001](ADR-0001-feature-registry-governance.md) | Feature Registry Governance & Lifecycle | `IMPLEMENTED` | 2026-09-21 | `CW-PLT-001` | None — but same subject as ADR-0016 below |
| [ADR-0002](ADR-0002-map-interaction-mode-ownership.md) | Unified Map Interaction Mode Ownership | `IMPLEMENTED` | 2026-09-21 | `CW-MAP-003`, `CW-SPA-001` | None |
| [ADR-0003](ADR-0003-statutory-valuation-source-of-truth.md) | CoCT Valuation Rates Sole Source of Truth | `IMPLEMENTED` | 2026-09-21 | `CW-VAL-001` | None |
| [ADR-0004](ADR-0004-ai-evidence-contract.md) | AI Evidence Grounding & Citation Contract | `ACCEPTED` | 2026-09-22 | `CW-AIX-001`, `CW-AIX-003` | None |
| [ADR-0016](ADR-0016-feature-registry-governance.md) | Feature Registry Governance (canonical-governance proposal) | `PROPOSED` | 2026-09-21 | `CW-PLT-001` | Duplicates ADR-0001 subject — consolidate on one ID pending owner acceptance (flagged in [`feature-registry.md`](../feature-registry.md) and [`features/README.md`](../features/README.md)) |

`ADR-0005` through `ADR-0015` are **unavailable in this sequence**: `0005`–`0010` and `0015` are taken by [`docs/decisions/ADR/`](../../decisions/ADR/). Next free number here is `ADR-0017`.

## Creating an ADR

1. Confirm that the issue requires a durable architectural or cross-cutting decision.
2. Search existing ADRs for overlap.
3. Allocate the next unused four-digit sequence number. **Check both ADR trees before allocating** — `docs/decisions/ADR/` and this directory; as of 2026-10-06 the next number free in both is `ADR-0017`. A number taken in either tree is taken.
4. Use the full template specified in the product documentation governance guide.
5. Link affected feature IDs (`CW-XXX-NNN`) and workflow IDs (`WF-XXX-NNN`).
6. Compare at least two credible alternatives with explicit tradeoffs.
7. Record negative consequences, technical debt introduced, and rollback strategy.
8. Keep the ADR `PROPOSED` until reviewed and accepted.
9. Update this index in the same commit.
10. Mark it `IMPLEMENTED` only after automated test verification exists.
