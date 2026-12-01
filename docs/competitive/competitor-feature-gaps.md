/**
 * ============================================================
 * FILE: docs/competitive/competitor-feature-gaps.md
 * PURPOSE:
 *   Technical gap analysis scoring competitor vulnerabilities and
 *   defining prioritized feature interventions using the Competitive
 *   Priority Score (CPS) and Cape Town Multiplier (CTM).
 *
 * RESPONSIBILITIES:
 *   - Formulate the Competitive Priority Score (0-100) mathematical model
 *   - Define the Cape Town Multiplier (1.0x - 1.5x) weighting framework
 *   - Score 15 critical feature opportunities across PropTech whitespace
 *   - Rank feature interventions into immediate, near-term, and roadmap tiers
 *
 * ARCHITECTURE ROLE:
 *   Quantitative prioritization engine bridging competitive intelligence
 *   with product engineering sprint backlogs.
 *
 * KEY ELEMENTS:
 *   - CPS Mathematical Formula & Weight Breakdown
 *   - Cape Town Multiplier (CTM) Statutory Criteria
 *   - Prioritized Feature Gap Matrix (15 Evaluated Capabilities)
 *   - High-Value Implementation Interventions
 *
 * DEPENDENCIES:
 *   - docs/competitive/competitive-landscape.md
 *   - docs/competitive/competitive-matrix.md
 *   - docs/competitive/cape-town-competitors.md
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Initial release for Antigravity Boost Product Evolution.
 *
 * AI AGENT NOTES:
 *   - Scores must be calculated transparently with component sub-scores.
 * ============================================================
 */

# Competitor Feature Gaps & Prioritization Engine

## 1. Competitive Priority Score (CPS) Methodology

To remove subjective bias from product roadmapping, all feature gaps are evaluated through a quantitative scoring framework combining four objective vectors plus a local statutory multiplier:

$$\text{Base CPS} = \text{User Demand} + \text{Competitor Deficit} + \text{Technical Moat} + \text{Implementation Velocity}$$

$$\text{Weighted CPS} = \text{Base CPS} \times \text{Cape Town Multiplier (CTM)}$$

### 1.1 Vector Definitions & Scale (0–100 Total Base)
1. **User Demand & Value ($\text{UD} \in [0, 30]$):**
   - Direct impact on buyer/developer decisions, transaction speed, and capital risk reduction.
   - *High (25–30):* Critical deal-breaking statutory due diligence (rates, zoning limits, flood risk).
   - *Medium (15–24):* Value-add analytics (comparable sales, school proximity).
   - *Low (0–14):* Niche or cosmetic capabilities.

2. **Competitor Deficit / Market Whitespace ($\text{CD} \in [0, 30]$):**
   - Inability or failure of existing players (Lightstone, Property24, CCT CityMap, Cape Town Property Prices) to deliver this capability.
   - *High (25–30):* Total market blindspot; zero competitors provide interactive/live version.
   - *Medium (15–24):* Delivered poorly, via static paid PDF or clunky government GIS only.
   - *Low (0–14):* Saturated; standard listing features already provided by Property24.

3. **Technical Moat & CapeWise Synergy ($\text{TM} \in [0, 20]$):**
   - How strongly the feature leverages CapeWise's proprietary stack (Turf.js EPSG:4326/3857, MapLibre 3D, ArcGIS REST, CoCT rates engine).
   - *High (16–20):* Deep integration with 3D WebGL, spatial buffering, and municipal algorithms.
   - *Medium (10–15):* Standard database or UI enhancement.
   - *Low (0–9):* Generic third-party API wrapper.

4. **Implementation Velocity ($\text{IV} \in [0, 20]$):**
   - Speed of engineering delivery vs complexity risk.
   - *High (16–20):* Can be delivered within 1–2 sprints using existing architectural hooks.
   - *Medium (10–15):* Requires moderate data pipeline or UI refactoring.
   - *Low (0–9):* Heavy infrastructure or uncertain third-party dependency.

### 1.2 Cape Town Multiplier ($\text{CTM} \in [1.0, 1.5]$)
The Cape Town Multiplier weights capabilities that leverage unique local statutory, climatic, and municipal dynamics:
- **1.5x Multiplier:** Direct dependency on CoCT Municipal Planning By-Law (DMS 2015), General Valuation Roll (GV2025), or Cape Flats stormwater catchment.
- **1.3x Multiplier:** Strong Western Cape regional relevance (Table Mountain terrain, coastal zone management, heritage overlays).
- **1.1x Multiplier:** General South African municipal relevance with Cape Town flavor.
- **1.0x Multiplier:** Generic real estate feature with no geographic specificity.

---

## 2. Quantitative Gap Scoring Matrix

| Ref ID | Feature / Capability Description | UD (30) | CD (30) | TM (20) | IV (20) | Base CPS (100) | CTM | Weighted CPS | Priority Tier |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **GAP-01** | **Automated DMS 2015 Zoning Rights Engine** (Floor factor, height, setback, 2nd dwelling check) | 29 | 29 | 19 | 17 | **94** | 1.5x | **141.0** | **P0 - Critical** |
| **GAP-02** | **Statutory CoCT Rates & Utilities Calculator** (GV2025 roll, rebates, water/power tariff slabs) | 28 | 28 | 18 | 19 | **93** | 1.5x | **139.5** | **P0 - Critical** |
| **GAP-03** | **Interactive 500m Buffer & Catchment Scanner** (Parcels, transit, clinics, schools within walking radius) | 27 | 26 | 19 | 18 | **90** | 1.4x | **126.0** | **P0 - Critical** |
| **GAP-04** | **One-Click Due Diligence Dossier Export** (Client-ready PDF with zoning, rates, map cutout, comps) | 28 | 25 | 16 | 17 | **86** | 1.3x | **111.8** | **P1 - High** |
| **GAP-05** | **Low-Lying Stormwater & Aquifer Flood Risk Layer** (Cape Flats retention basins, wetland overlays) | 25 | 27 | 18 | 16 | **86** | 1.5x | **129.0** | **P0 - Critical** |
| **GAP-06** | **3D Terrain & Building Envelope Extrusion** (Visual height limits vs mountain slope contours) | 24 | 28 | 19 | 15 | **86** | 1.4x | **120.4** | **P1 - High** |
| **GAP-07** | **Verified Comparable Deeds Sales Benchmark** (Deeds office registered transfers vs asking prices) | 27 | 18 | 15 | 16 | **76** | 1.3x | **98.8** | **P1 - High** |
| **GAP-08** | **Planning Application Tracking Portal** (Submissions, public comment notices, rezoning status) | 22 | 26 | 14 | 13 | **75** | 1.4x | **105.0** | **P1 - High** |
| **GAP-09** | **Urban Development Zone (UDZ) Tax Simulator** (SARS Section 13quad accelerated depreciation) | 21 | 25 | 15 | 17 | **78** | 1.4x | **109.2** | **P1 - High** |
| **GAP-10** | **Multi-Parcel Assembly & Consolidation Feasibility** (Merge contiguous Erven for larger schemes) | 23 | 27 | 17 | 12 | **79** | 1.3x | **102.7** | **P1 - High** |
| **GAP-11** | **Satellite Vegetation & Heat Island Index (NDVI)** (Sentinel-2 multispectral surface analysis) | 18 | 28 | 17 | 14 | **77** | 1.2x | **92.4** | **P2 - Medium** |
| **GAP-12** | **Deals Pipeline / Acquisition CRM** (Kanban board, due diligence status, valuation notes) | 22 | 20 | 13 | 18 | **73** | 1.1x | **80.3** | **P2 - Medium** |
| **GAP-13** | **Outbound MCP Server for Desktop AI Tools** (Claude Desktop, Cursor, local agent tools) | 19 | 28 | 18 | 15 | **80** | 1.1x | **88.0** | **P2 - Medium** |
| **GAP-14** | **Public Infrastructure Capacity Warnings** (Substation power constraints, sewer pipe capacity) | 24 | 26 | 16 | 11 | **77** | 1.3x | **100.1** | **P1 - High** |
| **GAP-15** | **School Catchment & Feeder Zone Mapper** (WCED public school zoning boundaries) | 22 | 19 | 13 | 16 | **70** | 1.2x | **84.0** | **P2 - Medium** |

---

## 3. High-Priority Feature Interventions (Top 5 Backlog Items)

Based on the quantitative Weighted CPS rankings, the top 5 mandatory feature interventions are:

### 1. GAP-01: Automated DMS 2015 Zoning Rights & Entitlement Engine (Score: 141.0)
- **Problem:** Developers spend thousands on town planning consultations just to calculate maximum bulk and permitted uses.
- **Intervention:** Expand `src/services/SpatialComputationService.ts` and UI cards to display:
  - Base Zone rules (SR1, GR1-GR6, GB1-GB7, MU1-MU3).
  - Maximum floor factor and permissible Gross Leasable Area (GLA).
  - Maximum wallplate and top-of-roof height.
  - Street, common boundary, and rear setbacks.
  - Secondary dwelling entitlements under DMS 2015 §21 (up to 60m² or 100m² without rezoning).

### 2. GAP-02: Statutory CoCT Municipal Rates & Utilities Engine (Score: 139.5)
- **Problem:** Property buyers only see asking prices; they are blindsided by monthly municipal rates and utility grid tariffs.
- **Intervention:** Implement live statutory calculator directly in `/app/map` property drawer:
  - Base residential rate factor: `0.0063` (canonical `coctFY2025()`).
  - Statutory deduction: First R300,000 exempt from property rates.
  - Commercial rate factor: `0.0126`.
  - Water, electricity, refuse, and sewerage tier estimations.

### 3. GAP-05: Cape Flats Stormwater & Flood Catchment Risk Overlay (Score: 129.0)
- **Problem:** Catastrophic winter storms flood low-lying Cape Town suburbs, destroying un-researched developments.
- **Intervention:** Integrate Cape Flats seasonal high water table and 1:50-year stormwater catchment polygons into the spatial analysis panel, raising automated drainage risk alerts when parcels fall within flood zones.

### 4. GAP-03: Interactive 500m Buffer & Catchment Scanner (Score: 126.0)
- **Problem:** Buyers cannot evaluate local amenity accessibility (MyCiTi / Metrorail transit, schools, clinics) within 10 minutes walk.
- **Intervention:** Expose a single-click 500m circular buffer around any selected parcel, computing count of intersected properties, mean valuation, public transport proximity, and walking radius.

### 5. GAP-06: 3D Terrain & Building Envelope Extrusion (Score: 120.4)
- **Problem:** 2D flat maps cannot show how building height interacts with Table Mountain slope and sightlines.
- **Intervention:** MapLibre 3D fill-extrusion layers rendering permissible zoning height envelopes alongside terrain elevation contours.
