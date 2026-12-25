<!-- FILE: docs/research/user-segment-analysis.md -->
# CapeWise User Segment Analysis

Generated: 2026-12-22 (SAST)
Methodology: Analysis of codebase capabilities, CoCT open data availability, and competitor landscape.

---

## 1. Current Target Segments (Already Served)

### 1.1 Property Buyers & Sellers (Cape Town)
**Status:** CURRENT  
**Capabilities:** Interactive map, parcel search, erf identification, valuation appeal, comparables  
**Gaps:** Real deeds feed (CAP-024 MISSING), sectional title unit door mapping (P2-01)

### 1.2 Town Planners & Urban Designers
**Status:** CURRENT/PARTIAL  
**Capabilities:** DMS 2015 zoning engine, 3D massing, site assembly, development precedent, heritage lookup  
**Gaps:** Topographic slope compensation (RES-006), export to IFC/OBJ (P2-03), 3D clash detection (P3-03)

### 1.3 Property Developers & Investors
**Status:** PARTIAL  
**Capabilities:** Site assembly studio, comparable sales, valuation appeal, flood/environmental risk  
**Gaps:** Real NDVI pixel sampling (P2-02), predictive valuation (P4-03), COG/STAC environmental intelligence (P3-01)

---

## 2. Expansion Segments (Validated Opportunities)

### 2.1 Architects
**Problem:** Need zoning envelopes, height limits, setback rules, heritage constraints for early design  
**CapeWise Fit:** ZoningEnvelopeMassingService + HeritageService + 3D massing viewer  
**Value Prop:** Instant zoning envelope + heritage constraint check before engaging architect  
**Monetization:** TIER_2_FEASIBILITY (R450) detailed feasibility reports  
**Implementation:** P2-03 (IFC/OBJ export), P3-03 (3D clash detection), P4-01 (natural language queries)

### 2.2 Municipal Departments (Cape Town + Western Cape)
**Problem:** Fragmented property data across departments, no unified due diligence view  
**CapeWise Fit:** Unified parcel + zoning + valuation + heritage + flood risk in one interface  
**Value Prop:** Single pane of glass for property administration, evidence-backed decisions  
**Monetization:** Enterprise license / API access  
**Implementation:** P3-04 (provincial expansion), P5-03 (additional data sources)

### 2.3 Environmental Consultants
**Problem:** Need flood risk, NDVI vegetation, conservation overlays, slope analysis  
**CapeWise Fit:** EnvironmentalHazardCard, NdviVegetationCard, WildfireRiskCard, flood risk routes  
**Value Prop:** Real spectral NDVI (P2-02), COG/STAC pixel sampling (P3-01), provincial conservation overlays (P3-04)  
**Monetization:** TIER_2_FEASIBILITY environmental reports  
**Implementation:** P2-02, P3-01, P3-04

### 2.4 Real Estate Agents
**Problem:** Need quick property comps, valuation trends, suburb comparisons for clients  
**CapeWise Fit:** ComparableSalesFinder, ValuationTrendMiniChart, SuburbChoroplethLayer  
**Value Prop:** Instant comps + valuation trend + suburb context on one map  
**Monetization:** TIER_1_FACTUAL (R199) parcel reports  
**Implementation:** P2-01 (sectional title units), P4-02 (AI-assisted reports)

### 2.5 Infrastructure & Utility Organizations
**Problem:** Need property context for network planning, wayleave applications  
**CapeWise Fit:** Parcel intelligence, suburb boundaries, zoning, development potential  
**Value Prop:** Geospatial context for infrastructure planning  
**Monetization:** Enterprise API  
**Implementation:** P3-04 (provincial expansion), P3-02 (DuckDB-spatial analytics)

### 2.6 Researchers & Academic Institutions
**Problem:** Need spatial data exports, time-series analysis, reproducible research  
**CapeWise Fit:** PMTiles export, GeoParquet, PDF reports, duplicate spatial data  
**Value Prop:** Open data access + analytical exports + reproducible reports  
**Monetization:** Academic discounts / research grants  
**Implementation:** P3-02 (DuckDB-spatial + GeoParquet), P4-04 (digital twin / 4D)

---

## 3. Segment Prioritization Matrix

| Segment | Value | Feasibility | Differentiation | Priority | Key Tasks |
|---------|-------|-------------|-----------------|----------|-----------|
| Property Buyers/Sellers | High | High | High (CoCT data moat) | P1 | P2-01, CAP-024 |
| Town Planners | High | Medium | High (DMS 2015 + heritage) | P1 | P2-03, RES-006 |
| Developers/Investors | High | Medium | High (GeoAI DAG) | P2 | P2-02, P3-01 |
| Architects | Medium | High | Medium (IFC/OBJ export) | P2 | P2-03, P4-01 |
| Municipal Departments | High | Low | Very High (unified view) | P3 | P3-04, P5-03 |
| Environmental Consultants | Medium | Medium | High (real NDVI) | P3 | P2-02, P3-01 |
| Real Estate Agents | Medium | High | Medium (comps + trends) | P3 | P4-02 |
| Infrastructure/Utilities | Medium | Low | Medium (spatial context) | P4 | P3-02 |
| Researchers | Low | High | Low (exports exist) | P5 | P3-02, P4-04 |

---

## 4. Monetization Mapping

| Tier | Price | Segments | Features |
|------|-------|----------|----------|
| TIER_1_FACTUAL | R199 | Buyers, agents, researchers | Parcel report, comparables, valuation trend |
| TIER_2_FEASIBILITY | R450 | Planners, developers, consultants | Feasibility report, 3D massing, environmental intelligence |
| Enterprise | Custom | Municipal, utilities, consultants | API access, provincial data, bulk exports |
| Founder Concierge | R251+ | High-touch clients | Manual due diligence, upgrade deltas |

---

## 5. Implementation Dependencies

- **P1-01 (PayFast production)** — Required before any paid tier can go live
- **P1-03 (tenant isolation)** — Required before multi-tenant SaaS (municipal/enterprise)
- **P5-01 (competitor research)** — DONE, see competitor-intelligence.md
- **P5-02 (user segments)** — DONE, this document
