<!--
FILE: docs/archive/historical-audits/walkthrough.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Property Intelligence Package — Walkthrough & User Guide

## Overview

The **Property Intelligence Package** transforms the core property due diligence experience across the entire discovery-to-decision loop:

```
OmniSearch (⌘K) ───► Map Parcel Selection ───► Overview Card ───► Real Cadastre Comps ───► Honest Dossier Export
(Area & Confidence)   (Unobstructed Canvas)     (Key Metrics Grid)   (100-pt Scoring)        (SARS §13quad Tax)
```

---

## 1. OmniSearch Result Preview Cards (⌘K)

When searching for an Erf number or street address via the global palette:
- **Instant Previews**: Each parcel hit displays the cadastral Erf number, suburb, and an instant Extent tag (e.g. `495 m²`).
- **Data Confidence Badges**: Sourced directly on the hit preview:
  - `VERIFIED` (Green): Official cadastre record from the 700k+ Cape Town parcel database.
  - `ESTIMATED` (Amber): Google Places geocoded approximate coordinate.
- **Zoning Badges**: Distinct color-coded pills identify the zoning family (e.g., `SR1` green, `GB5` blue, `MU2` purple).
- **Navigation**: Full keyboard control (ArrowUp / ArrowDown / Enter) synchronized with mouse hover.

---

## 2. Enhanced Property Overview Card

Clicking any parcel on the map mounts the parcel inspection drawer with the new `PropertyOverviewCard`:
- **Identity Header**: 
  - Canonical property address and Erf number.
  - 26-character Surveyor-General (SG26) code with a 1-click clipboard copy button.
  - Suburb and municipality.
  - SARS Section 13quad UDZ status badge indicating whether the parcel is inside an urban development zone.
- **Key Metrics Grid**:
  - **Area (m²)**: Calculated extent with hectare/acre conversion.
  - **Zoning (DMS 2015)**: Base zone code and classification.
  - **Municipal Valuation (ZAR)**: GV2025 roll valuation.
  - **Monthly Rates (ZAR)**: Calculated via `SpatialComputationService.coctFY2025()` including statutory R300,000 residential exclusion and municipal utility services.
  - **Land-use**: Official CoCT classification description.
  - **Coordinates**: EPSG:4326 `[longitude, latitude]` with a 1-click clipboard copy button.
- **Quick Actions Row**:
  - `+ Add to Deals`: Instantly pre-populates and opens the CRM acquisition deal dialog.
  - `Ask AI`: Bridges the selected parcel metadata directly into the CapeWise AI Spatial Intelligence chat rail.
  - `Export Report`: Generates a client-ready due diligence PDF dossier.
  - `Compare`: Pins the parcel for side-by-side comparison across spatial attributes.

---

## 3. Real Cadastre Comparable Sales (CMA)

Switching to the **Comparables** tab opens the upgraded CMA engine:
- **Real Cadastre Discovery**: Synthetic/deterministic candidate generation has been completely eliminated. All candidate properties are queried from the real Cape Town cadastre database within a 1km–2km radius.
- **100-Point Scoring Matrix**:
  - **Zoning Match (30 pts)**: Evaluates exact match vs same zoning family.
  - **Area Delta (25 pts)**: Penalizes variance relative to the subject parcel extent.
  - **Valuation Delta (25 pts)**: Compares municipal roll values computed via `coctFY2025()`.
  - **Proximity (20 pts)**: Evaluates precise geodesic distance in meters via Turf.js.
- **Honest Provenance Tiers**:
  - Valuation is labeled `COMPUTED` (GV2025 Roll).
  - Transaction sale price is labeled `UNAVAILABLE` ("Deeds Office data not integrated").
- **Map Interaction**: Clicking any comparable candidate triggers a smooth camera fly-to on the map canvas.

---

## 4. De-fabricated Due Diligence Dossier Export

Clicking `Export Report` produces an authoritative, client-ready PDF:
- **Zero Fallback Fiction**: Missing valuation records render explicitly as "Unknown — insufficient data" with no invented 4%-growth valuation trajectories.
- **SARS Section 13quad Tax Position**: Evaluates whether the parcel falls inside the Cape Town CBD, Woodstock/Salt River, or Voortrekker Road UDZ demarcation.
- **Indicative Boundary Disclaimers**: Prominently cautions that boundary demarcations are approximations to be verified against Government Gazette No. 26860 before filing.
