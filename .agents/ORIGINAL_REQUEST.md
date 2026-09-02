# Original User Request

## Initial Request — 2026-09-02T14:21:36Z

# Teamwork Project Prompt — Launched

> Status: Launched — Delegated to teamwork_preview
> Goal: Execute full multi-agent teamwork workflow
> Requested team: Full multi-agent GIS engineering team (Workers + Critics + Challengers + Playwright/Chrome DevTools Auditors)

CapeWise Enterprise GIS is an urban property intelligence platform for the City of Cape Town and Western Cape, combining ArcGIS Pro-style spatial analytical power with Salesforce-grade multi-tenant property SaaS workflows.

Working directory: `/home/mr/Desktop/firebase-project`
Integrity mode: `development`

## Requirements

### R1. ArcGIS Pro-Style Spatial Selection & Geoprocessing
- Enhance `MapPage.tsx` and `src/components/map/` with ArcGIS Pro-style spatial tools:
  - **Lasso & Multi-Parcel Spatial Intersect**: Allow users to draw freehand lasso or polygon boxes to select multiple parcels simultaneously.
  - **Parametric Geodesic Buffer Engine**: Interactive distance sliders (50m, 100m, 250m, 500m, 1000m, 2000m) generating geodesic Turf.js polygons on the fly with live feature intersection counting.
  - **Spatial Join & Amenity Scoring Matrix**: Calculate walkability and proximity metrics for essential amenities (Schools, Hospitals, Police Stations, Train Stations, Open Spaces) across all selected parcels.

### R2. Salesforce-Grade Property Deal Pipeline & Asset Valuation Stages
- Enhance `/app/deals` and `src/pages/app/DealsPage.tsx`:
  - Interactive Kanban and tabular views with stages: *Discovery / Sourcing*, *Valuation & Rates Audit (GV2025)*, *Zoning Feasibility & Scheme Rights (DMS 2015)*, *Conveyancing & Due Diligence (SHA-256 Sealed)*, *Closed Won*.
  - Direct deal creation from any selected parcel on the map canvas.
  - Automatic yield, bulk potential, statutory municipal rate overhead, and return calculation.

### R3. Comprehensive Vector Layer Ingestion & MapLibre Canvas Styling
- Direct MapLibre GL rendering for all statutory Cape Town cadastral and zoning layers:
  - Single Residential (`SR1`/`SR2`), General Residential (`GR1`-`GR6`), Mixed Use (`MU1`-`MU3`), General Business (`GB1`-`GB7`), Industrial (`GI`/`LI`), Public Open Space (`POS`/`OS`), Utility/Transport (`UT`/`TR`), and Agricultural (`AG`/`RU`).
  - High-contrast cadastral erf boundaries and plot limit dimensions.
  - Interactive hover tooltip and right-side inspection drawer with real-time CoCT statutory rates breakdown.

### R4. Cadastre Spreadsheet Modal & Multi-Format Data Hub
- Full spreadsheet view (`CadastreDataTableModal.tsx`) with real-time filtering, column sorting, and instant camera zoom.
- One-click RFC 4180-compliant CSV, GeoJSON, and JSON dataset exports.

### R5. Multi-Browser Journey Automation & Deep Runtime Inspection
- **Playwright MCP**: Automate and record multi-step user workflows across `/app/map`, `/app/deals`, `/app/analytics`, and `/register-tenant`.
- **Chrome DevTools MCP**: Deep inspection ensuring zero source-mapped console errors, zero runtime exceptions, zero network failures, and 100% Lighthouse Accessibility & SEO scores.

---

## Acceptance Criteria

### GIS SaaS & Feature Quality
- [ ] ArcGIS Pro-style multi-parcel lasso selection, parametric buffer generator, and spatial intersect compute accurately.
- [ ] Deal Pipeline on `/app/deals` seamlessly integrates parcel valuation, zoning rights, and status progression.
- [ ] Vector layers render directly on MapLibre canvas with distinct zoning scheme colors without layer flickering.
- [ ] Cadastre spreadsheet modal exports clean CSV and GeoJSON datasets.

### Verification & Quality Gates
- [ ] Zero TypeScript errors (`npx tsc --noEmit`).
- [ ] Zero ESLint errors (`npx eslint "src/" --quiet`).
- [ ] 100% Lighthouse Accessibility and SEO scores.
- [ ] Clean runtime execution verified in live browser with Chrome DevTools MCP and Playwright MCP.
