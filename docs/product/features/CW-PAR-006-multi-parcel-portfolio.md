<!--
 * ============================================================
 * FILE: docs/product/features/CW-PAR-006-multi-parcel-portfolio.md
 * PURPOSE: Spec for multi-parcel portfolio summary (PARTIAL, BETA, P2).
 * CHANGE NOTES: 2026-09-21 created from audit.
 * AI AGENT NOTES: Aggregations must label derived values; never present
 *   sums as municipal records.
 * ============================================================
 -->

---
id: CW-PAR-006
title: Multi-parcel portfolio summary
status: PARTIAL
delivery: BETA
priority: P2
recommendation: DEFER
owner: UNKNOWN
confidence: MEDIUM
last_verified: 2026-09-21
---

# CW-PAR-006: Multi-parcel portfolio summary

## Summary

Aggregate view over multi-selected parcels (count, extent, value roll-up).

## User and problem

- Target user: developer (site assembly), analyst. Job: size a multi-erf play.
- Problem: per-parcel drawer doesn't aggregate.
- Workaround: spreadsheet.

## Decision-chain alignment

PARCEL → ANALYSIS aggregation.

## Current implementation

- Entry: MapPage multi-select mode.
  `src/components/map/selection/MultiParcelPortfolioSummary.tsx`.

## Evidence

Component path (static trace; aggregation correctness unverified).

## Current behavior

Selection set renders summary surface; mixed-zoning handling unverified.

## Gap assessment

- Missing: verified aggregation math; export of summary.
- Impact: LOW-MEDIUM (feeds CW-PLN-005 assembly).

## Scope

- Minimum: verified count/extent roll-up with derived labels.
- Future: portfolio export; assembly handoff.
- Non-goals: portfolio valuation opinion.

## Requirements

- GIS-1: extent sums in m² with CRS note; derived labelling mandatory.

## Dependencies

Selection state; valuation service (read-only).

## Risks and edge cases

Mixed-zoning roll-ups misleading without per-zone split.

## Success metrics

Assembly-studio handoff usage.

## Acceptance criteria

Sums match fixture parcels; derived labels present.

## Test strategy

Unit: aggregation fixtures incl. mixed zoning.

## Delivery plan

DEFER (P2) behind assembly studio maturation.

## Change log

- 2026-09-21: created.
