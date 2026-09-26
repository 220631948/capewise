<!--
 * ============================================================
 * FILE: docs/product/features/CW-VAL-005-transaction-history.md
 * PURPOSE:
 *   Spec for CW-VAL-005 (Property transaction history). PARTIAL/BETA/P2
 *   capability surfacing transaction sections in the Market tab with
 *   incomplete data sourcing. Mirrors CW-PLN-002 structure per
 *   feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record transaction history display and sourcing gaps.
 *   - Acceptance criteria for Market tab transaction section.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: ValuationTab transaction section path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md VAL row; src/components/map/drawer/ValuationTab.tsx
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly (PARTIAL/BETA).
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - PARTIAL reflects incomplete transaction data sourcing.
 * ============================================================
 -->
---
id: CW-VAL-005
title: Property transaction history
status: PARTIAL
delivery: BETA
priority: P2
recommendation: KEEP
owner: Valuation & Finance Lead
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-VAL-005: Property Transaction History

## Summary

PARTIAL/BETA/P2 capability that presents property transaction history sections
in the Market tab. Display is present; underlying data sourcing remains
incomplete per the capability registry audit pass.

## Current Implementation

- **UI**: `src/components/map/drawer/ValuationTab.tsx` — transaction section
  present within the valuation tab.
- **Host**: `RightDetailDrawer` Market tab surface.

## Evidence

- `src/components/map/drawer/ValuationTab.tsx` — transaction section present,
  data sourcing incomplete (per registry).

## Current Behavior

- Market tab renders a transaction history section; coverage is partial due
  to incomplete sourcing.

## Requirements

- Transaction display must signal sourcing completeness and avoid presenting
  unavailable deeds data as verified.
- Statutory context feeding the tab resolves through `coctFY2025()` only
  (P0 TRUST rule, AGENTS.md S5).

## Acceptance Criteria

- AC-1: Transaction section renders in the Market tab host.
- AC-2: Incomplete sourcing is signaled; no fabricated transaction figures.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
