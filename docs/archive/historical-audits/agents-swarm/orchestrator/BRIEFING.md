<!--
FILE: docs/archive/historical-audits/agents-swarm/orchestrator/BRIEFING.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Enterprise GIS Platform Engineering — Briefing & Mission Plan

## Project Lead / Orchestrator Briefing
**Authoritative Request**: `ORIGINAL_REQUEST.md`  
**System Architecture & Standards**: `AGENTS.md`, `GEMINI.md`  
**Working Directory**: `/home/mr/Desktop/firebase-project/.agents/orchestrator`

---

## 1. Executive Summary & Deliverables

CapeWise Enterprise GIS is an urban property intelligence platform for the City of Cape Town and Western Cape, combining ArcGIS Pro-style spatial analytical power with Salesforce-grade multi-tenant property SaaS workflows.

### Requirement Matrix:
- **R1: ArcGIS Pro-Style Spatial Selection & Geoprocessing**
  - Lasso & Multi-Parcel Spatial Intersect (freehand lasso and polygon bounding selection across parcels).
  - Parametric Geodesic Buffer Engine (50m, 100m, 250m, 500m, 1000m, 2000m with Turf.js geodesic calculations and live feature count).
  - Spatial Join & Amenity Scoring Matrix (walkability and proximity metrics for Schools, Hospitals, Police, Train Stations, Open Spaces).
- **R2: Salesforce-Grade Property Deal Pipeline & Asset Valuation Stages**
  - Interactive Kanban and tabular views with 5 statutory stages:
    1. *Discovery / Sourcing*
    2. *Valuation & Rates Audit (GV2025)*
    3. *Zoning Feasibility & Scheme Rights (DMS 2015)*
    4. *Conveyancing & Due Diligence (SHA-256 Sealed)*
    5. *Closed Won*
  - Direct deal creation from any selected parcel on the map canvas.
  - Automatic yield, bulk potential, statutory municipal rate overhead, and return calculation.
- **R3: Comprehensive Vector Layer Ingestion & MapLibre Canvas Styling**
  - Direct MapLibre GL rendering for all statutory Cape Town cadastral and zoning layers:
    - SR1/SR2, GR1-GR6, MU1-MU3, GB1-GB7, GI/LI, POS/OS, UT/TR, AG/RU.
    - High-contrast cadastral erf boundaries and plot limits.
    - Interactive hover tooltip and right-side inspection drawer with real-time CoCT statutory rates breakdown.
- **R4: Cadastre Spreadsheet Modal & Multi-Format Data Hub**
  - Full spreadsheet view (`CadastreDataTableModal.tsx`) with real-time filtering, column sorting, camera zoom.
  - One-click RFC 4180-compliant CSV, GeoJSON, and JSON dataset exports.
- **R5: Multi-Browser Journey Automation & Deep Runtime Inspection**
  - Playwright & Chrome DevTools verification across key journeys.
  - Zero console errors, zero runtime exceptions, zero network failures, 100% Lighthouse Accessibility & SEO scores.

---

## 2. Quality Gates & Mandates
1. **TypeScript & Linting**: `npx tsc --noEmit` and `npx eslint "src/" --quiet` must pass with 0 errors.
2. **Spatial Invariants**: All backend / interchange coordinates EPSG:4326 `[lng, lat]`, visual EPSG:3857. Null-Island rejection.
3. **CoCT Municipal Valuation**: Official sliding-tier formulas with statutory residential rebate (first R300,000) and tariff factors.
4. **Mandatory File Headers**: Strict compliance with AGENTS.md Section 10 header skeleton on every touched file.
5. **Tailwind CSS 4**: Tokens in `src/index.css` (primary-500, surface-*, state-*, etc.).
