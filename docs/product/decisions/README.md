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

| ADR | Title | Status | Date | Related Features | Superseded By |
|-----|-------|--------|------|------------------|---------------|
| [ADR-0001](ADR-0001-feature-registry-governance.md) | Feature Registry Governance & Lifecycle | `IMPLEMENTED` | 2026-09-21 | `CW-PLT-001` | None |
| [ADR-0002](ADR-0002-map-interaction-mode-ownership.md) | Unified Map Interaction Mode Ownership | `IMPLEMENTED` | 2026-09-21 | `CW-MAP-003`, `CW-SPA-001` | None |
| [ADR-0003](ADR-0003-statutory-valuation-source-of-truth.md) | CoCT Valuation Rates Sole Source of Truth | `IMPLEMENTED` | 2026-09-21 | `CW-VAL-001` | None |
| [ADR-0004](ADR-0004-ai-evidence-contract.md) | AI Evidence Grounding & Citation Contract | `ACCEPTED` | 2026-09-22 | `CW-AIX-001`, `CW-AIX-003` | None |

## Creating an ADR

1. Confirm that the issue requires a durable architectural or cross-cutting decision.
2. Search existing ADRs for overlap.
3. Allocate the next unused four-digit sequence number (`ADR-0004`, etc.).
4. Use the full template specified in the product documentation governance guide.
5. Link affected feature IDs (`CW-XXX-NNN`) and workflow IDs (`WF-XXX-NNN`).
6. Compare at least two credible alternatives with explicit tradeoffs.
7. Record negative consequences, technical debt introduced, and rollback strategy.
8. Keep the ADR `PROPOSED` until reviewed and accepted.
9. Update this index in the same commit.
10. Mark it `IMPLEMENTED` only after automated test verification exists.
