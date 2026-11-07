<!--
FILE: docs/product/features/CW-DEC-001-development-feasibility-summary.md
PURPOSE: Product feature definition (CW-*).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
id: CW-DEC-001
title: Development Feasibility Summary & Multi-Criteria Assessment
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: IMPROVE
owner: Principal Product Strategist & Urban Planning Lead
confidence: HIGH
last_verified: 2026-09-22
---

# CW-DEC-001: Development Feasibility Summary & Multi-Criteria Assessment

## Summary

Aggregates parcel cadastre, DMS 2015 statutory zoning bulk limits, FY2025 municipal rates liabilities, and environmental overlay constraints into an at-a-glance development feasibility evaluation matrix.

## User and Problem

- **Target User**: Property Developer, Investment Analyst, Urban Planner.
- **Job to be Done**: Screen parcels rapidly for development potential (FAR, maximum height, permitted coverage, monthly municipal holding costs, and hazard risks).
- **Current Problem**: Users had to navigate across multiple disparate tabs (Property, Zoning, Rates, Environment) to manually transcribe metrics into spreadsheets.
- **Current Workaround**: Manual mental synthesis or off-platform Excel models.

## Decision-Chain Alignment

Culminating stage of `PROPERTY -> PARCEL -> ZONING -> PLANNING -> ENVIRONMENT -> ANALYSIS -> EVIDENCE -> DECISION`.
Synthesizes all preceding data points into clear go/no-go developmental indicators.

## Current Implementation

- **Entry Points**: `RightDetailDrawer` header badge bar, Planning tab development summary, `/app/compare` scenario matrix.
- **Components**:
  - `src/components/map/drawer/ParcelStatutoryBadgeBar.tsx`: Rapid statutory strip (Zoning, Extent, Rates/mo, FAR, Max Height).
  - `src/components/property/DevelopmentRightsCard.tsx`: Permitted building envelope calculations.
  - `src/services/SpatialComputationService.ts`: `coctFY2025()` municipal rates resolver.
  - `src/services/zoning/ZoningEnvelopeMassingService.ts`: Statutory FAR, coverage, building height calculations.

## Evidence

- Commit `87dc895`: `feat(drawer): Task 4 - ParcelStatutoryBadgeBar for at-a-glance property intelligence`.
- `src/components/map/drawer/ParcelStatutoryBadgeBar.tsx` (verified zero lint warnings, design token compliant).
- `src/components/property/DevelopmentRightsCard.tsx`.

## Key Metrics Evaluated

1. **Permitted Bulk (GFA)**: `areaSqm * FAR`.
2. **Maximum Footprint**: `areaSqm * coveragePercentage`.
3. **Statutory Height Envelope**: DMS 2015 maximum building height in metres.
4. **Holding Cost Burden**: Monthly municipal rates calculated via CoCT FY2025 statutory rate factors.
5. **Overlay Risk Discount**: Deduction applied if stormwater flood hazard or heritage overlay is present.
