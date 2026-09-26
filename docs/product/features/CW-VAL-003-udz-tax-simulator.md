<!--
 * ============================================================
 * FILE: docs/product/features/CW-VAL-003-udz-tax-simulator.md
 * PURPOSE:
 *   Spec for CW-VAL-003 (UDZ tax incentive simulator). COMPLETE/PRODUCTION/P1
 *   capability simulating Urban Development Zone incentives in the Tax tab.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record UDZ simulation inputs/outputs and studio display.
 *   - Acceptance criteria for incentive simulation.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: UdzTaxSimulatorStudio + UdzTaxService tax path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md VAL row; src/components/tax/UdzTaxSimulatorStudio.tsx
 *   - src/services/tax/UdzTaxService.ts
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly.
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 * ============================================================
 -->
---
id: CW-VAL-003
title: UDZ tax incentive simulator
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Valuation & Finance Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-VAL-003: UDZ Tax Incentive Simulator

## Summary

COMPLETE/PRODUCTION/P1 capability that simulates Urban Development Zone (UDZ)
tax incentives for a selected parcel in the lazily loaded Tax tab studio.

## Current Implementation

- **UI**: `src/components/tax/UdzTaxSimulatorStudio.tsx` — UDZ simulation
  studio surface.
- **Service**: `src/services/tax/UdzTaxService.ts` — UDZ incentive calculation
  logic backing the studio.
- **Host**: `RightDetailDrawer` Tax tab (lazy) surface.

## Evidence

- `src/components/tax/UdzTaxSimulatorStudio.tsx` — UDZ simulator studio.
- `src/services/tax/UdzTaxService.ts` — UDZ tax service.

## Current Behavior

- Tax tab surfaces UDZ incentive simulation outputs for parcels in scope,
  driven by the dedicated tax service.

## Requirements

- Simulation math must remain deterministic and service-driven; no hardcoded
  incentive figures in UI.
- All valuations feeding simulation resolve through `coctFY2025()` where
  applicable (P0 TRUST rule, AGENTS.md S5).

## Acceptance Criteria

- AC-1: Studio renders UDZ simulation outputs backed by `UdzTaxService`.
- AC-2: No hardcoded incentive figures in UI paths.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
