<!--
 * ============================================================
 * FILE: docs/product/features/CW-PLN-001-base-zoning-dms2015.md
 * PURPOSE:
 *   Technical specification for Cape Town Development Management Scheme
 *   (DMS 2015) Base Zoning & Statutory Planning Envelope Engine.
 *
 * RESPONSIBILITIES:
 *   - Document statutory zoning codes, primary uses, and development parameters.
 *   - Detail setback calculation, coverage, FAR, and maximum permissible heights.
 *   - Map PlanningSchemeService and ZoningEnvelopeMassingService architecture.
 *
 * ARCHITECTURE ROLE:
 *   Canonical product specification governing the ZONING and PLANNING stages
 *   in the CapeWise decision chain (PROPERTY -> PARCEL -> ZONING -> PLANNING).
 *
 * KEY ELEMENTS:
 *   - DMS 2015 zoning classification parser & resolution engine
 *   - Setback, FAR, height, and coverage calculators
 *   - ZoningTab and PlanningTab drawer integration
 *
 * DEPENDENCIES:
 *   - src/services/planning/PlanningSchemeService.ts
 *   - src/services/planning/ZoningEnvelopeMassingService.ts
 *   - src/types/spatial.ts
 *
 * CHANGE NOTES:
 *   - 2026-09-21: Reconciled Bolt regex memoization with 215/215 heritage tests.
 *
 * AI AGENT NOTES:
 *   - All zoning resolutions must reflect statutory DMS 2015 rules.
 * ============================================================
 -->

---
id: CW-PLN-001
title: Base Zoning & DMS 2015 Statutory Development Scheme Rules
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Urban Planning Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-PLN-001: Base Zoning & DMS 2015 Statutory Development Scheme Rules

## Summary

Statutory planning engine implementing the City of Cape Town Municipal Planning By-Law Development Management Scheme (DMS 2015). Accurately resolves base zoning categories, primary and consent uses, maximum building heights, floor area ratios (FAR), site coverage, and boundary setbacks.

## User and Problem

- **Target User**: Town Planners, Property Developers, Architects, Valuation Analysts.
- **Job to be Done**: Instantly assess statutory development potential, allowable bulk, and zoning compliance for any land parcel in the Cape Town metropolitan area.
- **Current Problem**: Calculating statutory bulk requires manual navigation of the 200+ page DMS 2015 schedule, cross-referencing parcel land extent brackets with setback tables.
- **Current Workaround**: Engaging external town planning consultants for basic preliminary envelope assessments.

## Decision-Chain Alignment

Forms the critical core of the **ZONING** and **PLANNING** steps in the canonical chain:
`PROPERTY -> PARCEL -> ZONING -> PLANNING -> ENVIRONMENT -> ANALYSIS -> EVIDENCE -> DECISION`.

## Current Implementation

- **Core Services**:
  - `src/services/planning/PlanningSchemeService.ts`: DMS scheme classification, permitted uses, consent use catalogs.
  - `src/services/planning/ZoningEnvelopeMassingService.ts`: Parametric development envelope calculations (FAR, height, coverage, setbacks, buildable footprint).
- **UI Components**:
  - `src/components/map/drawer/ZoningTab.tsx`: Primary zoning classification, description, and permitted use lists.
  - `src/components/map/drawer/PlanningTab.tsx`: Bulk envelope metrics, setback cards, and heritage overlay indicators.
  - `src/components/map/drawer/ParcelStatutoryBadgeBar.tsx`: Instant header pills for `Zoning`, `Extent`, `FAR`, and `Max Height`.
- **Test Coverage**:
  - `scripts/test-planning-heritage.ts`: 215/215 statutory planning tests passing.
  - `src/services/planning/capewise-quality.regression.test.ts`: 37/37 regression tests passing.

## Statutory Rules Matrix (DMS 2015)

| Base Zone | Category | Standard FAR | Max Coverage | Max Height (Wall/Ridge) | Baseline Street Setback |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **SR1** | Single Residential | 1.0 | 50% - 75% | 8.0m - 10.0m | 3.5m - 5.0m (extent-graded) |
| **GR1** | Group Housing | 0.9 | 50% | 8.5m - 10.0m | 3.5m |
| **GR2** | General Residential | 1.0 | 60% | 15.0m | 4.5m |
| **GB1** | General Business | 1.5 | 100% | 15.0m | 0.0m |
| **GB7** | General Business | 12.0 | 100% | 60.0m+ | 0.0m |
| **MU1** | Mixed Use | 1.5 | 100% | 15.0m | 0.0m |
| **GI1** | General Industry | 2.0 | 75% | 18.0m | 5.0m |

## Requirements

- **Parcel Area Scaling**: Setbacks and coverage limits must dynamically adjust based on registered parcel area (e.g. SR1 parcels < 200m², 200–650m², > 650m²).
- **Performance**: Parameter lookups must execute in sub-1ms using precompiled regex matches and bounded LRU caching.
- **Advisory Guardrail**: All UI planning surfaces must clearly state: "Statutory parameters advisory only; subject to official City of Cape Town Zoning Certificate".
