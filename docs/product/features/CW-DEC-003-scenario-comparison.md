/**
 * ============================================================
 * FILE: docs/product/features/CW-DEC-003-scenario-comparison.md
 * PURPOSE:
 *   Spec for CW-DEC-003 (Scenario comparison: multi-parcel or multi-zoning).
 *   PARTIAL/BETA/P1 capability hosting /app/compare with weighted scoring
 *   and CSV. Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record scenario comparison inputs/outputs and scoring display.
 *   - Acceptance criteria for compare matrix and export.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: ComparePage scoring path + portfolio summary.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md DEC row; src/pages/app/ComparePage.tsx
 *   - src/components/map/selection/MultiParcelPortfolioSummary.tsx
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
 * ============================================================
 */
---
id: CW-DEC-003
title: Scenario comparison (multi-parcel or multi-zoning)
status: PARTIAL
delivery: BETA
priority: P1
recommendation: KEEP
owner: Principal Product Strategist & Urban Planning Lead
confidence: MEDIUM
last_verified: 2026-09-22
---

# CW-DEC-003: Scenario Comparison (Multi-Parcel or Multi-Zoning)

## Summary

PARTIAL/BETA/P1 capability hosting scenario comparison at `/app/compare` with
extent, affordability, and evidence weighting plus CSV export. Coverage remains
partial per the capability registry audit pass.

## Current Implementation

- **Page**: `src/pages/app/ComparePage.tsx` — compare surface delegating
  weighted scoring and CSV export to `assembleComparisonDossier` and
  `exportComparisonDossierCsv` in `src/services/comparisonDossierService.ts`.
- **Summary**: `src/components/map/selection/MultiParcelPortfolioSummary.tsx`
  — multi-parcel portfolio summary feeding comparison.

## Evidence

- `src/pages/app/ComparePage.tsx` — compare page with scoring and CSV.
- `src/components/map/selection/MultiParcelPortfolioSummary.tsx` — portfolio
  summary.

## Current Behavior

- `/app/compare` renders the scenario matrix with weighted scoring and CSV
  export for multi-parcel and multi-zoning inputs.

## Requirements

- Scoring must remain deterministic weighting across extent, affordability,
  and evidence inputs.
- Export must preserve scored fields without introducing unverified metrics.

## Acceptance Criteria

- AC-1: Compare page renders the scenario matrix with weighted scores.
- AC-2: CSV export preserves scored scenario fields.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
