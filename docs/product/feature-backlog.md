<!--
  FILE: docs/product/feature-backlog.md
  PURPOSE: Prioritized product backlog for upcoming sprints based on repository evidence and user value.
  Last verified: 2026-09-21
-->

# CapeWise Product Feature Backlog

> **Actionable, prioritized candidate features for subsequent engineering sprints.**  
> Grounded in verified gaps from the capability audit and repository inspection.

---

## Priority Tier Summary

| Tier | Focus | Candidate Features | Status |
|------|-------|--------------------|--------|
| **P0** | Immediate Trust & Correctness | 3 Features | Active / Ready |
| **P1** | High-Value Product Differentiation | 4 Features | Queued |
| **P2** | Operational Polish & Deferrable | 4 Features | Backlog |
| **EXPERIMENT** | Technical / Market Validation | 2 Features | Proposed |
| **NOT_RECOMMENDED** | Anti-Patterns & Misaligned | 3 Items | Rejected |

---

## Priority Tier P0 (Immediate Delivery — Core Correctness)

### `CW-PAR-004-ENH`: Server-Side Static Map Thumbnail Fallback for PDF Dossiers
- **Feature ID**: `CW-PAR-004`
- **Why Now**: Users generating Due Diligence dossiers on mobile or low-power devices occasionally experience blank map captures due to WebGL context loss.
- **Expected Outcome**: 100% reliable PDF dossier generation with crisp cadastral boundary overview regardless of client browser GPU state.
- **Prerequisites**: `/api/streetview/static` or headless MapLibre worker on Azure App Service backend.
- **Smallest Useful Scope**: Backend endpoint `GET /api/map/static-thumbnail?bbox=...` returning a cached PNG image for PDF inclusion when client WebGL capture times out.
- **Major Risk**: Backend server memory footprint under concurrent PDF generation requests.
- **Evidence Confidence**: `HIGH` (verified in `pdfGenerator.ts`).

### `CW-VAL-005`: Deeds Office Ownership & Historical Transaction Ledger
- **Feature ID**: `CW-VAL-005`
- **Why Now**: Property valuers and acquisition teams require historical transfer prices and deed dates to establish long-term price trend trajectories.
- **Expected Outcome**: Historical transaction table inside Property Drawer Market tab with transfer dates, purchase prices, and inflation-adjusted CAGR.
- **Prerequisites**: Ingestion of historical CoCT transfer data or Deeds Office partner feed.
- **Smallest Useful Scope**: Tabular display of the last 3 registered transfers for the selected Erf with date, amount (ZAR), and buyer type (Individual vs. Entity).
- **Major Risk**: POPIA compliance regarding individual private owner names (must remain scrubbed).
- **Evidence Confidence**: `HIGH` (ValuationTab component structure already has placeholder slot).

### `CW-PLN-004-ENH`: MPBL Section 137 Zoning Certificate Application Assistant
- **Feature ID**: `CW-PLN-004`
- **Why Now**: Every formal property transaction in Cape Town requires an MPBL Section 137 zoning certificate from the municipal planning portal.
- **Expected Outcome**: One-click generation of the pre-filled City of Cape Town DAMS (Development Application Management System) submission package.
- **Prerequisites**: DMS 2015 parameter resolver and property metadata.
- **Smallest Useful Scope**: Exportable one-page PDF/Word document containing official Erf number, SG26 code, registered owner reference, applicable DMS zone, and direct link to City portal.
- **Major Risk**: Municipal portal form updates requiring template adjustments.
- **Evidence Confidence**: `HIGH`.

---

## Priority Tier P1 (High-Value Next Release Capabilities)

### `CW-VAL-002-ENH`: Interactive Comparable Sales Studio Filtering
- **Feature ID**: `CW-VAL-002`
- **Why Now**: While the CMA algorithm computes distance-weighted deviation scores, users cannot dynamically filter comps by date range or specific zoning sub-categories.
- **Expected Outcome**: Real-time slider for transaction recency (6, 12, 24, 36 months) and zoning filter chips inside the Market tab.
- **Prerequisites**: `ComparableSalesFinder.tsx` state synchronization with `ValuationTab.tsx`.
- **Smallest Useful Scope**: Connect existing `compRadiusKm`, `compZoningMatchOnly`, and `compDateWindowMonths` state directly into the CMA scoring pipeline.
- **Major Risk**: Zero matches returned in sparse rural/industrial zones (requires auto-expanding radius fallback).
- **Evidence Confidence**: `HIGH` (UI controls already exist, requires query pipe wiring).

### `CW-PLN-005`: Site Assembly & Consolidation Studio
- **Feature ID**: `CW-PLN-005`
- **Why Now**: Urban developers frequently acquire 2–4 adjacent erven to consolidate into a higher-density mixed-use scheme.
- **Expected Outcome**: Multi-select adjacent parcels on the map and compute the combined site area, aggregated bulk GFA, and blended municipal rates.
- **Prerequisites**: `MultiParcelPortfolioSummary.tsx` and Turf.js union operations.
- **Smallest Useful Scope**: Multi-select up to 5 contiguous parcels, calculate combined boundary polygon via `turf.union`, and display aggregated permitted development footprint.
- **Major Risk**: Handling complex multi-polygon geometries with non-contiguous selections.
- **Evidence Confidence**: `MEDIUM`.

### `CW-SPA-004`: Advanced Spatial Layer Intersection & Clipping
- **Feature ID**: `CW-SPA-004`
- **Why Now**: Environmental and planning consultants need to clip custom drawn search boundaries against municipal flood plains and biodiversity corridors.
- **Expected Outcome**: Visual intersection overlay highlighting the exact portion of a drawn site affected by statutory constraints.
- **Prerequisites**: `spatialFilter.ts` zero-allocation AABB and Turf geometry intersection.
- **Smallest Useful Scope**: Intersection calculation between user drawing and active environmental overlay layer with percentage overlap badge.
- **Major Risk**: Main-thread WebGL freezing on high-vertex coastal polygons.
- **Evidence Confidence**: `HIGH`.

### `CW-DEC-002-ENH`: 1-Click "Add to Deals Pipeline" Map Integration
- **Feature ID**: `CW-DEC-002`
- **Why Now**: Friction exists between discovering a high-potential Erf on the map and tracking it in the Deals CRM Kanban.
- **Expected Outcome**: "Add to Deals" button on the map detail drawer that automatically instantiates a new opportunity card with pre-filled rates and valuation.
- **Prerequisites**: `AddDealDialog.tsx` state bridge to MapPage.
- **Smallest Useful Scope**: Pre-fill deal name, address, Erf number, and asking price directly from selected map parcel into deal creation dialog.
- **Major Risk**: Duplicate deal creation for the same parcel.
- **Evidence Confidence**: `HIGH` (both pages exist, direct button bridge missing).

---

## Priority Tier P2 (Valuable but Safely Deferrable)

### `CW-MAP-005`: 3D Massing Extrusion Shader Upgrades
- **Feature ID**: `CW-MAP-005`
- **Why Now**: Current building extrusions use standard flat-shaded MapLibre polygons without ambient occlusion or sunlight shadows.
- **Expected Outcome**: Photorealistic sun-angle shadows based on Cape Town latitude and local solar time.
- **Recommendation**: `DEFER` until 2D core workflows achieve 100% completion.
- **Evidence Confidence**: `HIGH`.

### `CW-COL-004`: Real-Time Collaborative Canvas Cursors
- **Feature ID**: `CW-COL-004`
- **Why Now**: Multiple team members viewing the same project cannot see each other's live cursor movements.
- **Recommendation**: `DEFER` — asynchronous commenting and shared bookmarks satisfy current enterprise requirements.
- **Evidence Confidence**: `MEDIUM`.

---

## Experiments (Require Validation)

### `CW-EXP-001`: Satellite Imagery NDVI Change Detection
- **Feature ID**: `CW-ENV-005`
- **Concept**: Use public Sentinel-2 L2A COG imagery to detect vegetative clearing or construction progress over a 12-month window.
- **Validation Gate**: Verify whether 10m resolution is sufficient for typical 300–800m² urban parcels in Cape Town.
- **Evidence Confidence**: `LOW`.

---

## Not Recommended (Explicit Anti-Patterns)

### 1. Direct Vertex AI / BigQuery Heavy Cloud Migration
- **Rationale**: CapeWise operates with exceptional speed on Node.js/Express, Firebase, and Azure Blob Storage. Migrating to complex GCP Vertex AI or Cloud SQL adds substantial recurring operational cost without improving user property intelligence.
- **Decision**: `REJECT`.

### 2. Monolithic Commercial Street View Wrapper
- **Rationale**: Google Maps Street View API has restrictive terms of service regarding offline storage and high transactional cost. CapeWise's existing hybrid imagery approach is legally compliant and cost-effective.
- **Decision**: `REJECT`.

### 3. Unbounded Autonomous Web Scraping of Private Property Portals
- **Rationale**: Scraping private portals (Property24, PrivateProperty) introduces legal copyright liabilities and brittle selectors. Official municipal rolls and verified deeds data are the only defensible sources of statutory truth.
- **Decision**: `REJECT`.
