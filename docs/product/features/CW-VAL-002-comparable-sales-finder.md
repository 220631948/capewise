<!--
 * ============================================================
 * FILE: docs/product/features/CW-VAL-002-comparable-sales-finder.md
 * PURPOSE:
 *   Spec for CW-VAL-002 (Comparable Sales Finder with distance-weighted
 *   CMA). COMPLETE/PRODUCTION/P1 capability ranking offline cadastre
 *   comparables in the Market tab. Mirrors CW-PLN-002 structure per
 *   feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record comparable ranking inputs/outputs and confidence badges.
 *   - Acceptance criteria for distance-weighted CMA display.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: ComparableSalesFinder + SpatialComputationService valuation path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md VAL row; src/components/property/ComparableSalesFinder.tsx
 *   - src/services/SpatialComputationService.ts
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly.
 *   - Registry-cited src/services/comparableSalesService.ts did not resolve;
 *     scoring resolves via SpatialComputationService.coctFY2025() per Finder
 *     header; flagged for registry correction.
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - Never hardcode rates in UI per P0 TRUST rule.
 * ============================================================
 -->
---
id: CW-VAL-002
title: Comparable Sales Finder with distance-weighted CMA
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Valuation & Finance Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-VAL-002: Comparable Sales Finder with Distance-Weighted CMA

## Summary

COMPLETE/PRODUCTION/P1 capability that generates and ranks up to 10 comparable
property records within a 1km (up to 2km) buffer of the active parcel centroid
using the offline cadastre index, with distance-weighted CMA scoring and
4-tier data confidence badges in the Market tab.

## Current Implementation

- **UI**: `src/components/property/ComparableSalesFinder.tsx` — offline
  cadastre query, Turf geodesic distance, zoning/area/valuation scoring,
  ranked top-10 display with fly-to events.
- **Valuation**: `src/services/SpatialComputationService.ts` — `coctFY2025()`
  roll valuations consumed by the Finder scoring matrix.
- **Host**: `RightDetailDrawer` Market tab surface.

## Evidence

- `src/components/property/ComparableSalesFinder.tsx` — comparable engine
  (offline cadastre, Turf distance, scoring matrix, confidence badges).
- `src/services/SpatialComputationService.ts` — `coctFY2025()` valuation
  resolver backing Finder scores.
- Registry-cited `src/services/comparableSalesService.ts` did not resolve on
  disk (2026-09-22); comparable panels present at
  `src/components/property/ComparableSalesPanel.tsx`,
  `src/components/valuation/ComparableSalesPanel.tsx`.

## Current Behavior

- Market tab surfaces ranked comparables with distance, zoning match, area
  variance, and valuation consistency scores plus confidence badges.
- Subject parcel is filtered by erf number or ID; search buffer boundaries
  are enforced.

## Requirements

- Ranking must remain deterministic from offline cadastre inputs plus Turf
  geodesic distance (EPSG:4326).
- All valuations resolve through `coctFY2025()`; no hardcoded rates in UI,
  export, or wrappers (P0 TRUST rule, AGENTS.md S5).
- Coordinates enforce EPSG:4326 `[lng, lat]` with `[0,0]` rejection.

## Acceptance Criteria

- AC-1: Finder returns up to 10 ranked comparables with distance-weighted
  scores and confidence badges.
- AC-2: Valuation scores resolve via `coctFY2025()` only.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
