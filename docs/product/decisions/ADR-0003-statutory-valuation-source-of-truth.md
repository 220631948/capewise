<!--
FILE: docs/product/decisions/ADR-0003-statutory-valuation-source-of-truth.md
PURPOSE: Product architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
id: ADR-0003
title: City of Cape Town Statutory Rates Calculation Sole Source of Truth
status: IMPLEMENTED
date: 2026-09-21
decision_owner: Urban Property Intelligence Lead
technical_owner: Principal Systems Architect
scope:
  - Valuation & Taxation formulas
  - Municipal tariff bands
  - Legal compliance & trust boundaries
related_features:
  - CW-VAL-001
  - CW-PAR-003
related_workflows:
  - WF-VAL-001
  - WF-PROP-003
supersedes: null
superseded_by: null
review_due: 2027-06-30
---

# ADR-0003: City of Cape Town Statutory Rates Calculation Sole Source of Truth

## 1. Decision Summary

All municipal property rates, rebates, fixed water tariffs, and refuse overhead calculations across CapeWise must route exclusively through `SpatialComputationService.coctFY2025()` (and `COCT_TEMPORAL_VALUATION_BANDS`). Hardcoding municipal rates, percentage factors, or rebate thresholds in UI components, report generators, or API proxies is strictly prohibited (P0 Trust Invariant).

## 2. Status

`IMPLEMENTED` — Enforced by automated regression test `rates/retreat-fy2025-regression` in `capewise-quality.regression.test.ts` (37/37 passing).

## 3. Context

Municipal valuations and rates in South Africa are legally governed by the Local Government: Municipal Property Rates Act (MPRA) and promulgated annual municipal tariff schedules. In earlier prototypes, multiple UI components (`RightDetailDrawer`, `AddDealDialog`, `ValuationTab`) independently hardcoded rate factors (e.g. `0.0063` or `0.0061`), causing discrepancies when financial years rolled over.

## 4. Decision Drivers

- **Zero Calculation Drift**: A single verified mathematical formula used across parcel cards, statutory badge bars, valuation drawers, deals pipeline, and PDF dossiers.
- **Statutory Fidelity**: Accurate modeling of City of Cape Town Council promulgated tariffs:
  - Residential Rate Factor: `0.0063` (FY2025), `0.0065` (FY2026)
  - Commercial / Business Factor: `0.0126` (FY2025), `0.0130` (FY2026)
  - Statutory Residential Exclusion: First R300,000 of market value exempt.
  - Formula: `monthlyPropertyRatesZar = (taxableValuation * rateFactor) / 12`.
- **Temporal Versioning**: Seamless support for historical and forward-looking valuation rolls (`2024`, `2025`, `2026`).

## 5. Constraints and Invariants

- Never invent or fabricate valuation rates in UI fallbacks.
- If valuation data is missing from the roll, surface "Insufficient data" rather than a guess.
- AI-generated market estimates must always carry the label: `"AI-generated insight based on available data."`

## 6. Decision

`SpatialComputationService.coctFY2025()` is the sole entry point for current financial year rates. All components (`ParcelStatutoryBadgeBar`, `ValuationTab`, `AddDealDialog`, `pdfGenerator`) must consume this service.

## 7. Consequences

- **Positive**: Absolute mathematical consistency across the entire application; 100% auditability for land surveyors and valuers.
- **Negative**: Annual municipal budget updates require a single coordinated update in `COCT_TEMPORAL_VALUATION_BANDS`.

## 8. Verification Plan

- Pinned regression test `rates/retreat-fy2025-regression`:
  - R1,500,000 residential valuation → `R 630.00/mo` rates.
  - R5,000,000 commercial valuation → `R 5,250.00/mo` rates.
- Static analysis: regex scan ensuring no raw rate factors exist in `src/components/`.
