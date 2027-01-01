<!--
  FILE: docs/product/capability-map.md
  PURPOSE: Domain-level capability overview mapping what CapeWise can do today, what is partial, what foundations exist, and what is over/underbuilt.
  Last verified: 2026-09-21
-->

# CapeWise Capability Map

> **Domain-level architectural view of platform maturity, foundations, and capability gaps.**  
> Governed by the core decision chain:  
> `PROPERTY -> PARCEL -> ZONING -> PLANNING -> ENVIRONMENT -> ANALYSIS -> EVIDENCE -> DECISION`

---

## 1. Executive Capability Assessment

CapeWise is a map-centric Urban Property Intelligence and Spatial Decision Platform focused on the City of Cape Town (CoCT) and Western Cape municipal boundary.

### What CapeWise Can Do Today (Mature / Production)
- **High-Precision Cadastre Discovery**: Instant resolution of over 700,000 parcels across Cape Town using dual-tier IndexedDB cadastre cache, live ArcGIS Open Data fallback, and Algolia fuzzy search (`CW-PAR-001`).
- **Statutory Municipal Valuation & Rates**: Deterministic CoCT General Valuation (GV2025/GV2024/GV2026) rates calculation with residential rebates and R300,000 threshold deductions via `SpatialComputationService.coctFY2025()` (`CW-VAL-001`).
- **Zoning & Bulk Rights Computation**: Automated DMS 2015 development parameter resolution (FAR, building height limits, coverage ceilings, setback lines) and 3D extrusion envelope features (`CW-PLN-001`, `CW-PLN-002`).
- **Environmental Hazard & Catchment Buffers**: Cape Flats low-lying stormwater retention basin detection and automated geodesic 500m circular catchment buffer analysis (`CW-ENV-001`, `CW-ENV-003`).
- **Interactive Multi-Panel Map Canvas**: Responsive MapLibre GL canvas with resizable discovery rails, detailed inspection drawers, docked control stacks, and top command pills (`CW-MAP-001`, `CW-MAP-004`).
- **Autonomous GIS Spatial Agent**: Multi-step natural language spatial query engine powered by Google GenAI (`gemini-3-flash-preview` / `gemini-2.5-flash`), with live ArcGIS REST and OSM Overpass integration (`CW-AIX-001`).
- **Multi-Tenant Enterprise RBAC**: Tenant-isolated Firestore security rules, server token verification, role allowlists, and super-admin audit tools (`CW-ENT-001`, `CW-ENT-002`).

### What Users Can Only Partially Accomplish (Gaps & Fragmentation)
- **Due Diligence Dossier Export (`CW-PAR-004`)**: PDF generation works for basic parcel overviews, but static map snapshot capture can fail or render blank under mobile WebGL contexts.
- **Comparable Sales Studio (`CW-VAL-002`)**: Algorithm accurately computes distance-weighted deviation scores, but filtering by transaction date or zoning similarity in the drawer UI requires tighter state synchronization.
- **Sectional Title Disambiguation (`CW-PAR-001`)**: Searching a sectional scheme resolves the parent parcel correctly, but child unit breakdowns and exclusive-use areas are not yet broken down.
- **Heritage Conservation Management (`CW-PLN-004`)**: HPOZ overlay boundaries and grading display accurately, but historical survey permit applications cannot yet be drafted directly from the drawer.

### Strategic Imbalances (Overbuilt vs. Underbuilt)
- **Overbuilt**: 3D terrain and massing visualization has multiple competing prototypes (`TerrainHeroMap`, `Map3DPage`, `Parcel3DMassingCard`) relative to the primary 2D statutory planning workflows.
- **Underbuilt**: Automated MPBL Section 137 zoning certificate application preparation and objection letter generation for municipal valuations are high-demand workflows with limited direct automation.

---

## 2. Capability Domains Matrix

```mermaid
flowchart TD
    PAR["Property & Parcel (PAR)"] --> PLN["Planning & Zoning (PLN)"]
    PLN --> VAL["Valuation & Rates (VAL)"]
    VAL --> ENV["Environmental & Risk (ENV)"]
    ENV --> SPA["Spatial Analysis (SPA)"]
    SPA --> DEC["Decision Intelligence (DEC)"]
    DEC --> AIX["AI & Copilot (AIX)"]
    
    subgraph Core Foundations
        MAP["Map Canvas & Cartography (MAP)"]
        DAT["Data & GIS Connectors (DAT)"]
        ENT["Enterprise & Tenancy (ENT)"]
        EXP["Experience & Accessibility (EXP)"]
    end
```

### 2.1 Property & Parcel Intelligence (`CW-PAR`)
- **Maturity**: 80% Production Ready
- **Primary Anchor**: Erf 1029, Cafda Village / Retreat calibration
- **Capabilities**:
  - `CW-PAR-001`: Parcel Search (Complete)
  - `CW-PAR-002`: Parcel Identity Card (Complete)
  - `CW-PAR-003`: Statutory Badge Bar (Complete)
  - `CW-PAR-004`: Property Dossier PDF Export (Partial)
  - `CW-PAR-005`: Bookmarks & Notes (Partial)
  - `CW-PAR-006`: Multi-Parcel Portfolio Summary (Partial)

### 2.2 Planning, Zoning & Development Rights (`CW-PLN`)
- **Maturity**: 85% Production Ready
- **Primary Authority**: City of Cape Town Development Management Scheme (DMS 2015)
- **Capabilities**:
  - `CW-PLN-001`: Base Zone Parameter Resolver (Complete)
  - `CW-PLN-002`: Statutory Setbacks & Buildable Footprint (Complete)
  - `CW-PLN-003`: Development Rights Card (Complete)
  - `CW-PLN-004`: HPOZ Heritage Overlay Register (Partial)
  - `CW-PLN-005`: Site Assembly Consolidation Studio (Partial)

### 2.3 Valuation, Taxation & Market (`CW-VAL`)
- **Maturity**: 90% Production Ready
- **Primary Authority**: CoCT General Valuation Roll (GV2025 / GV2024 / GV2026)
- **Capabilities**:
  - `CW-VAL-001`: Municipal Valuation & Statutory Rates Engine (Complete)
  - `CW-VAL-002`: Comparable Sales Finder & CMA (Complete)
  - `CW-VAL-003`: SARS Section 13quad UDZ Tax Simulator (Complete)
  - `CW-VAL-004`: AI-Assisted Market Valuation (Complete)
  - `CW-VAL-005`: Historical Deed Transactions (Partial)

### 2.4 Environmental & Spatial Risk (`CW-ENV`)
- **Maturity**: 75% Production Ready
- **Primary Datasets**: Cape Flats Stormwater Catchments, Table Mountain Fire Runout, Air Quality
- **Capabilities**:
  - `CW-ENV-001`: Cape Flats Low-Lying Stormwater Hazard (Complete)
  - `CW-ENV-002`: Air Quality, Wildfire & NDVI Index (Complete)
  - `CW-ENV-003`: 500m Parametric Geodesic Buffer (Complete)
  - `CW-ENV-004`: Rooftop Solar Insolation Potential (Partial)

### 2.5 Map Canvas & Spatial Tooling (`CW-MAP` & `CW-SPA`)
- **Maturity**: 90% Production Ready
- **Primary Stack**: MapLibre GL 6.6, Deck.GL, Turf.js (Zero-allocation AABB)
- **Capabilities**:
  - `CW-MAP-001`: EPSG:4326 High-Performance Vector Canvas (Complete)
  - `CW-MAP-002`: Layer Panel & Dynamic Metadata Registry (Complete)
  - `CW-MAP-003`: Spatial Action Pill Top Command Bar (Complete)
  - `CW-MAP-004`: Synchronized Workspace Panel Layout (Complete)
  - `CW-SPA-001`: Interactive Geometry Vector Drawing (Complete)
  - `CW-SPA-002`: Geodesic Distance & Polygon Area Measurement (Complete)
  - `CW-SPA-003`: Parametric Buffer Generator (Complete)

### 2.6 AI & Spatial Decision Intelligence (`CW-AIX` & `CW-DEC`)
- **Maturity**: 80% Production Ready
- **Primary Models**: `@google/genai` with `gemini-3-flash-preview` DAG planner
- **Capabilities**:
  - `CW-AIX-001`: Natural Language Spatial Agent (Complete)
  - `CW-AIX-002`: Viewport-Grounded Market Chat (Complete)
  - `CW-AIX-003`: PII-Scrubbed Parcel Insights (Partial)
  - `CW-DEC-001`: Development Feasibility Synthesis (Complete)
  - `CW-DEC-002`: Deals Acquisition CRM Kanban (Partial)

---

## 3. Foundation Capabilities Matrix

| Foundation | Architecture Layer | Status | Key Contract |
|------------|-------------------|--------|--------------|
| **Coordinate System** | Map & DB Boundary | `COMPLETE` | EPSG:4326 WGS84 `[lng, lat]` everywhere |
| **Municipal Rates** | Statutory Engine | `COMPLETE` | `coctFY2025()` sole entry point (no hardcoded rates) |
| **Design Tokens** | Styling & Theme | `COMPLETE` | `src/index.css` `@theme` only; zero raw colors |
| **Tenant Isolation** | Security & API | `COMPLETE` | Bearer token auth + tenant claims on `/api/*` and Firestore rules |
| **Zero-Allocation Spatial Filter** | Performance | `COMPLETE` | O(1) coordinate bounding box & AABB check without Turf allocations |
| **Accessibility (WCAG 2.2 AA)** | User Experience | `COMPLETE` | 44px touch targets, visible focus rings, ARIA live regions |
