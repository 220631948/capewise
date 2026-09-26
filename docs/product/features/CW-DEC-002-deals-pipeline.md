<!--
 * ============================================================
 * FILE: docs/product/features/CW-DEC-002-deals-pipeline.md
 * PURPOSE:
 *   Spec for CW-DEC-002 (Deals / acquisition pipeline: CRM Kanban).
 *   COMPLETE/PRODUCTION/P1 capability hosting /app/deals with drawer
 *   prefill. Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record deals pipeline inputs/outputs and prefill display.
 *   - Acceptance criteria for Kanban and drawer prefill workflow.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: DealsPage + AddDealDialog + RightDetailDrawer prefill path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md DEC row; src/pages/app/DealsPage.tsx
 *   - src/components/deals/AddDealDialog.tsx
 *   - src/components/map/RightDetailDrawer.tsx
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly.
 *   - Registry-cited drawer path resolves to src/components/map/
 *     RightDetailDrawer.tsx (not drawer/ subdirectory); flagged for
 *     registry correction.
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 * ============================================================
 -->
---
id: CW-DEC-002
title: Deals / acquisition pipeline (CRM Kanban)
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Principal Product Strategist & Urban Planning Lead
confidence: HIGH
last_verified: 2026-09-22
---

# CW-DEC-002: Deals / Acquisition Pipeline (CRM Kanban)

## Summary

COMPLETE/PRODUCTION/P1 capability hosting the deals acquisition pipeline CRM
Kanban at `/app/deals` with parcel prefill (erf, address, value, zoning) from
the detail drawer.

## Current Implementation

- **Page**: `src/pages/app/DealsPage.tsx` — `/app/deals` Kanban surface.
- **Dialog**: `src/components/deals/AddDealDialog.tsx` — deal creation with
  parcel prefill.
- **Prefill**: `src/components/map/RightDetailDrawer.tsx` — drawer prefill
  source (erf, address, value, zoning).

## Evidence

- `src/pages/app/DealsPage.tsx` — deals page.
- `src/components/deals/AddDealDialog.tsx` — add-deal dialog.
- `src/components/map/RightDetailDrawer.tsx` — drawer prefill source.

## Current Behavior

- `/app/deals` renders the acquisition Kanban; drawer actions prefill erf,
  address, value, and zoning into new deals.

## Requirements

- Prefill must pass parcel identity without duplicating valuation logic in
  the deals surface.
- Valuation context resolves through `coctFY2025()` only where applicable.

## Acceptance Criteria

- AC-1: Deals page renders the Kanban pipeline via the evidence paths.
- AC-2: Drawer prefill populates erf, address, value, and zoning in the
  add-deal dialog.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
