<!--
 * ============================================================
 * FILE: docs/product/product-backlog-matrix.md
 * PURPOSE:
 *   Comprehensive product evolution backlog matrix mapping every
 *   functional area of CapeWise across existing capabilities,
 *   evidence, identified gaps, opportunities, user value,
 *   technical complexity, risk profile, priority, and engineering decisions.
 *
 * RESPONSIBILITIES:
 *   - Provide an exhaustive, evidence-backed evaluation grid
 *   - Follow the schema: Area | Existing Capability | Evidence | Gap | Opportunity | User Value | Complexity | Risk | Priority | Decision
 *   - Ground priority decisions in real user workflows (e.g., 5 Retreat Road)
 *
 * ARCHITECTURE ROLE:
 *   Canonical product backlog artifact for sprint planning and
 *   engineering execution under Antigravity Boost.
 *
 * KEY ELEMENTS:
 *   - 10 Functional Areas
 *   - Concrete Evidence Citations (Files, Tests, Endpoints)
 *   - Implementation Decisions (Proceed, Refactor, Defer)
 *
 * DEPENDENCIES:
 *   - docs/competitive/competitor-feature-gaps.md
 *   - docs/product/implementation-roadmap.md
 *   - src/services/SpatialComputationService.ts
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Created for Antigravity Boost Product Evolution Campaign.
 *
 * AI AGENT NOTES:
 *   - Must maintain strict adherence to schema columns without omission.
 * ============================================================
 -->

# CapeWise Product Evolution Backlog Matrix

## 1. Backlog Evaluation Grid

| Area | Existing Capability | Evidence | Gap | Opportunity | User Value | Complexity | Risk | Priority | Decision |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Property Search & Cadastre** | Multi-tier Erf search, suburb autocomplete, offline cadastre fallback for 700k+ parcels | `src/hooks/useErfSearch.ts`, `src/services/offlineCadastreService.ts` | Occasional latency on initial cold start before index warm-up; complex sectional title schemes require parent erf disambiguation | Instant sectional scheme child-unit breakdown; visual boundary preview in search dropdown | **High (9/10)** | Low | Low | **P0** | **Proceed:** Enhance autocomplete dropdown with instant SG26 badge and zoning pill. |
| **2. Zoning & Planning Rights** | DMS 2015 base zone lookup (SR1, GR, GB, MU) with floor factor, coverage, and height limits | `src/services/SpatialComputationService.ts`, `src/services/planning/ParcelPotentialService.ts` | Secondary dwelling and setback calculations are embedded in services but not fully surfaced in property inspection drawer | Expose interactive "Development Rights" tab showing max permitted bulk, second dwelling feasibility, and setback lines | **Very High (10/10)** | Medium | Low | **P0** | **DELIVERED & VERIFIED:** Hardened all 10 Planning Studios with WCAG-compliant tabpanel ARIA relationships and contrast. |
| **3. Municipal Valuation & Rates** | Canonical GV2025 roll rates computation via `coctFY2025()`, residential/commercial factors, rebate | `src/services/SpatialComputationService.ts`, `capewise-quality.regression.test.ts` (26/26 PASS) | Municipal utilities breakdown (water, electricity basic access) uses fixed tiers; missing property owner objection deadline guide | Add dynamic tariff slider allowing users to adjust consumption tiers and simulate rate objection savings | **High (9/10)** | Low | Low | **P0** | **DELIVERED & VERIFIED:** Embedded CoCT Statutory Rates & Service Charges breakdown widget in AddDealDialog and drawer. |
| **4. Spatial Buffering & Catchment** | Deterministic 500m circular buffer via Turf.js with parcel intersection and amenity count | `src/agent-core/tools/spatialBuffer.ts`, `src/agent-core/tools/spatialIntersection.ts` | Client map canvas does not always draw the live buffer polygon when clicking a single parcel on the main MapPage | Add instant "Scan 500m Radius" button in MapPage inspector triggering visual buffer circle and statistics | **Very High (10/10)** | Medium | Low | **P0** | **DELIVERED & VERIFIED:** Implemented 1-click 500m catchment buffer generator, amenity scanner, drawing persistence, and auto-clear on MapPage. |
| **5. Environmental & Flood Risk** | Cape Flats stormwater retention basin and flood hazard risk index computation | `src/services/PropertySpatialContextService.ts`, `CommunityMappingService.ts` | Low-lying stormwater layer toggle on MapPage is tucked away in advanced menu | Promote "Stormwater & Flood Risk" badge directly onto the parcel summary header for low-lying areas (Retreat, Cafda, Lotus River) | **High (8/10)** | Low | Low | **P0** | **Proceed:** Expose high-visibility flood risk badge and water-table advisory for vulnerable Erven. |
| **6. 3D Terrain & Building Extrusion** | MapLibre GL 3D terrain elevation mesh and fill-extrusion building heights | `src/components/landing/TerrainHeroMap.tsx`, `src/pages/app/MapPage.tsx` | Building heights in residential areas rely on generic 3m/floor approximations where OSM tags are missing | Allow users to toggle between "Current Estimated Height" and "Zoning Permitted Max Height Envelope" (10m–12m) | **High (8/10)** | Medium | Medium | **P1** | **Proceed:** Add 3D Zoning Envelope visualizer option in Map controls. |
| **7. Comparable Sales & CMA** | Comparable sales algorithm calculating distance-weighted price/m² and valuation variance | `src/services/comparableSalesService.ts`, `scripts/poc6-demo.ts` | User cannot currently filter comps by transaction date or zoning similarity in the UI drawer | Add interactive Comparable Sales list inside Property Detail Drawer with radius and date filters | **High (9/10)** | Medium | Low | **P1** | **Proceed:** Surface comps list with distance and deviation score in parcel drawer. |
| **8. Due Diligence Dossier Export** | Client-ready PDF export structure with property specs, zoning, and valuation overview | `src/utils/pdfExport.ts`, `src/pages/app/ProjectDetailPage.tsx` | Map snapshot capture on mobile can timeout or produce blank tiles under slow WebGL contexts | Add server-side static map thumbnail rendering fallback for PDF generation | **High (8/10)** | Medium | Medium | **P1** | **Proceed:** Harden PDF generation with fallback static basemap images. |
| **9. Deals CRM & Acquisition Pipeline** | Kanban board pipeline with stages (Discovery, Diligence, Offer, Closed) and financial notes | `src/pages/app/DealsPage.tsx` | One-click "Add to Deals" button from MapPage property drawer is missing direct state synchronization | Wire "Add to Pipeline" button on MapPage to seamlessly append active parcel into DealsPage state | **High (8/10)** | Low | Low | **P1** | **DELIVERED & VERIFIED:** Wired AddDealDialog with CoCT statutory rates pre-population and direct DealsPage Kanban persistence. |
| **10. AI Spatial Intelligence Agent** | Rule-based engine + Gemini DAG planner executing multi-step queries via ArcGIS REST | `src/agent-core/`, `server.ts` (`/api/agent/run`), `poc6-demo.ts` | Web UI chat rail does not auto-populate coordinates or parcel context from selected map pin | Add "Ask CapeWise AI about this Erf" action in parcel drawer that pre-fills agent prompt with Erf metadata | **Very High (10/10)** | Low | Low | **P0** | **DELIVERED & VERIFIED:** Bridged selected parcel metadata directly into UnifiedIntelligenceRail. |

---

## 2. Sprint Backlog Execution Priorities

### Priority Tier P0 (Immediate Delivery — This Campaign)
1. **P0-1: MapPage Property Due Diligence Deep-Dive (5 Retreat Road / Erf 1029 Calibration):**
   - Wire complete statutory valuation breakdown (`coctFY2025()`).
   - Wire DMS 2015 zoning rights (max height, floor factor, secondary dwelling allowance).
   - Wire 1-click 500m buffer analysis with amenity and parcel counts.
   - Wire Cape Flats flood / stormwater hazard indicator.
   - Wire "Ask AI" context bridge into Unified Intelligence Rail.

2. **P0-2: Enhanced Autocomplete Search Dropdown:**
   - Instant SG26 code, suburb, and zoning badge display during search input.

### Priority Tier P1 (Next Sprints)
1. **P1-1: 3D Zoning Maximum Height Envelope Overlay.**
2. **P1-2: Interactive Comparable Sales Drawer with filters.**
3. **P1-3: "Add to Deals Pipeline" direct synchronization from MapView.**
