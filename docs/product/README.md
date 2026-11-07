<!--
  FILE: docs/product/README.md
  PURPOSE: Product documentation index and governance guide for CapeWise.
  LAST-VERIFIED: 2026-11-06
  CHANGE NOTES:
    - 2026-11-06: Modernized FILE header fields per §8; added CHANGE NOTES.
-->

# CapeWise Product Documentation

This directory is the canonical source of product knowledge for the CapeWise Urban Property Intelligence platform. It governs feature definitions, workflow inventories, architectural decisions, and the feature registry.

## Directory Map

| Path | Purpose |
|------|---------|
| `README.md` | This file — documentation index and governance |
| `feature-registry.md` | **Canonical index** of all CapeWise capabilities |
| `capability-map.md` | Domain-level capability overview |
| `workflow-inventory.md` | End-to-end user workflows and their completeness |
| `feature-backlog.md` | Prioritised candidate features for future campaigns |
| `open-questions.md` | Unresolved product questions requiring decision |
| `decisions/` | Architectural Decision Records (ADR-XXXX) |
| `features/CW-<DOMAIN>-<NNN>-<slug>.md` | Individual feature specifications |
| `CAPEWISE_PROJECT_DOCUMENTATION.md` | Legacy comprehensive project doc |
| `overview.md` | System overview |
| `product-backlog-matrix.md` | Sprint-era backlog evaluation grid |
| `implementation-roadmap.md` | Phased implementation roadmap |
| `next-best-feature-recommendation.md` | Feature recommendation analysis |

## Canonical Files

1. **`feature-registry.md`** — the definitive registry. All other backlog docs defer to it.
2. **`decisions/`** — all architectural decision records live here; they are permanent.
3. **`features/`** — per-feature specifications, linked from the registry.

## Status Definitions

| Status | Meaning |
|--------|---------|
| `COMPLETE` | Implemented and usable end-to-end |
| `PARTIAL` | Present but missing essential behaviour |
| `FRAGMENTED` | Exists across competing/disconnected implementations |
| `HIDDEN` | Functional but difficult to discover |
| `BROKEN` | Present but materially unreliable |
| `MISSING` | No meaningful implementation after inspection |
| `UNKNOWN` | Evidence insufficient |
| `DEPRECATED` | Being removed with a documented replacement |

## Priority Definitions

| Priority | Meaning |
|----------|---------|
| `P0` | Required for correctness, security, or core workflow completion |
| `P1` | High-value next-release capability |
| `P2` | Safely deferrable |
| `EXPERIMENT` | Requires user/data/technical validation |
| `NOT_RECOMMENDED` | Weak fit, insufficient data, or excessive cost |

## Update Protocol

- **Feature registry rows** are updated when a feature's status, priority, or evidence changes.
- **Feature IDs are immutable** — never renumber because priority changed.
- **Deprecated features** remain in the registry with their replacement or reason.
- **ADRs** are append-only — superseded decisions remain with a `SUPERSEDED_BY` pointer.
- **Pull requests** touching product features must update the registry row and `Last verified` date.
