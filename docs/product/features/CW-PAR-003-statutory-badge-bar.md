<!--
FILE: docs/product/features/CW-PAR-003-statutory-badge-bar.md
PURPOSE: Product feature definition (CW-*).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
id: CW-PAR-003
title: Parcel Statutory Badge Bar
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Staff Frontend Architect
confidence: HIGH
last_verified: 2026-09-21
---

# CW-PAR-003: Parcel Statutory Badge Bar

## Summary

Compact horizontal statutory intelligence strip rendered inside `RightDetailDrawer` directly above the tab bar, giving analysts immediate at-a-glance visibility into Zoning, Extent m², Monthly Rates ZAR, Floor Area Ratio (FAR), and Maximum Building Height.

## User and Problem

- **Target User**: Property Analysts, Acquisition Specialists, Urban Valuers.
- **Job to be Done**: Rapidly evaluate whether a parcel meets statutory development criteria without switching through multiple tabs.
- **Current Problem**: Previously, users had to click into "Valuation" to see rates, "Planning" to see FAR and height, and "Property" to see extent.
- **Current Workaround**: Clicking back and forth between drawer tabs to cross-reference basic property metrics.

## Decision-Chain Alignment

Bridges **PARCEL**, **ZONING**, **PLANNING**, and **VALUATION** into a unified 5-badge executive summary bar.

## Current Implementation

- **Entry Point**: Mounted inside `RightDetailDrawer.tsx` line 700, immediately above `DrawerTabBar`.
- **Component**: `src/components/map/drawer/ParcelStatutoryBadgeBar.tsx`.
- **Barrels**: Exported from `src/components/map/drawer/index.ts`.
- **Services Fed**: Memoized `coctRatesResult` (`SpatialComputationService.coctFY2025()`) and `zoningEnvelope` (`ZoningEnvelopeMassingService`).

## Evidence

- Commit `87dc895`: `feat(drawer): Task 4 - ParcelStatutoryBadgeBar for at-a-glance property intelligence`.
- Verified in `RightDetailDrawer.tsx` lines 700–710.
- Design Tokens: Clean compliance with `surface-*` and `primary-*` tokens; zero raw colors.

## Badge Specifications

1. **Zoning**: Displays statutory base zone code (e.g. `SR1`, `GB5`, `MU2`) with primary accent styling.
2. **Extent**: Displays rounded square meter area (e.g. `750 m²`) formatted with locale commas.
3. **Rates/mo**: Displays statutory monthly municipal rates in ZAR from `coctFY2025()` (e.g. `R 630`).
4. **FAR**: Displays permitted Floor Area Ratio from statutory envelope (e.g. `1.00`, `4.00`).
5. **Max Height**: Displays statutory height ceiling in meters (e.g. `10m`, `25m`).

## Accessibility & Responsiveness

- `role="region"` with `aria-label="Statutory property summary"`.
- Horizontal scroll container with `custom-scrollbar` and `overflow-x-auto` for compact mobile viewing.
