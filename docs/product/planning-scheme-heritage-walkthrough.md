<!--
FILE: docs/product/planning-scheme-heritage-walkthrough.md
PURPOSE: Product planning or feature document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Product Walkthrough — Planning Scheme & Heritage Spatial Register Package

**CapeWise Urban Property Intelligence**  
**Audience:** Urban Planners, Property Developers, Conveyancers, Investment Analysts  
**Version:** 2026-09-14  

---

## 1. Overview & Business Value

Property due diligence in Cape Town frequently stumbles on two statutory friction points:
1. **Heritage Protection Overlay Zones (HPOZ)**: Discovering late that a site is inside an HPOZ or adjacent to one triggers Section 34 of the National Heritage Resources Act (NHRA Act 25 of 1999), requiring Heritage Western Cape / City approval for any structural changes to buildings older than 60 years.
2. **Development Management Scheme (DMS Item 21(b) and Item 53) Secondary Dwelling Rights**: Determining whether a property can build a second dwelling ("granny flat") or rental unit by primary right without expensive rezoning or consent applications.

The **Planning Scheme & Heritage Spatial Register Package** integrates authoritative statutory data directly into the map canvas, inspector drawers, and due diligence dossiers.

---

## 2. Key Features & Visual Walkthrough

### 2.1 Dynamic Heritage Clearance & HPOZ Proximity Engine
When an erf is selected anywhere on the map:
- **Inside Promulgated HPOZ**:
  - The drawer header and Property Overview Card surface an amber/gold badge:
    `🏛️ HPOZ: Bo-Kaap Historic Precinct (Grade 1)` with a `VERIFIED` confidence tier.
  - The statutory warning reminds the user: *"NHRA §34 permit required for alterations (>60 yrs)"*.
- **Within 50m Advisory Buffer**:
  - Properties within 50m of an HPOZ border receive a blue badge:
    `🏛️ Near HPOZ: Cape Town Central & St George's (50m Buffer)` with a `COMPUTED` confidence tier.
  - Advises on visual impact and contextual streetscape guidelines.
- **Clear Standing**:
  - Properties outside formal HPOZ demarcations display an emerald badge:
    `🛡️ No Heritage Overlay` (`VERIFIED`), confirming clear statutory heritage standing.

### 2.2 Interactive Statutory Development Rights Card
Located at the top of the **Planning Tab** in the Right Detail Drawer:
- **Zoning Header**: Clearly displays the resolved zoning code (e.g. `SR1`, `GB5`, `MU2`), its official category (`Residential`, `Commercial`, `Mixed-Use`), and parcel extent in square meters.
- **Adaptive Feasibility**:
  - **For Single Residential (SR1/SR2)**:
    - Feasibility Banner: `✓ Second Dwelling: Permitted (MPBL §35 Primary Right)`.
    - Key Metrics:
      - **Max Footprint**: Statutory 120m² ceiling (or 50% of existing floor space).
      - **Max Height**: 8.0m to roof pitch / 6.0m to wall plate.
      - **Parking Requirement**: 1 bay in standard zones, 0 bays in PT2 transit corridors.
      - **Site Coverage**: Exact percentage ceiling (e.g. 50% on a 750m² lot = 375m²).
    - Collapsible Statutory Conditions: Expandable list with 44px touch targets detailing building line setbacks, utility connections, and plan submission guidelines.
  - **For Commercial & Mixed-Use (GB/MU/GI)**:
    - Permissible Floor Space: Max gross floor area (GFA) calculated from Floor Factor FAR (e.g., FAR 4.0 on 1000m² = 4,000m² GFA).
    - Height Limits: Maximum roof height in meters (e.g., 25.0m for GB5, 60.0m for GB7).
    - Primary Permitted Uses: Pill badges highlighting `Business premises`, `Offices`, `Flats (upper floors)`, `Retail`, etc.

### 2.3 Statutory Boundary Setback & Buildable Footprint Inset
- In the **3D Massing & Zoning Envelope** view and layer selector:
  - The **Buildable Setback Envelope** layer renders the parcel's permissible building footprint after subtracting street and common boundary setbacks.
  - Styled in clean brand cyan (`#06b6d4`), the envelope highlights the usable portion of the lot versus the sterilized setback margins.
  - Gracefully alerts analysts when narrow or small erven are geometrically constrained.

### 2.4 Due Diligence PDF Dossier — Section 5
When generating an official property PDF report for banks, clients, or council submissions:
- **Section 5: Statutory Development Rights & Heritage Clearance (Advisory)**:
  - Documents the HPOZ status, heritage grading, and proclamation gazette notice.
  - Prints the complete DMS 2015 parameter summary: zoning classification, coverage ceiling, permissible bulk, second dwelling eligibility, and boundary setback dimensions.
  - Includes standard legal disclaimers confirming advisory standing under City of Cape Town bylaws.

---

## 3. Promulgated Heritage Nodes Included in Offline Dataset
1. **Bo-Kaap Historic Precinct**: Grade 1 / National Heritage Site (Gazette No. 2019/33)
2. **Cape Town Central & St George's Historic Precinct**: Grade 2 / Provincial Heritage
3. **Wynberg Historic Village & Chelsea Core**: Grade 3A / Local Heritage Conservation Area
4. **Simon's Town Historic Naval Precinct**: Grade 2 / Provincial Heritage
5. **Retreat Historical Station Precinct**: Grade 3A / Local Heritage Conservation Area

All node boundaries are embedded in EPSG:4326 GeoJSON, ensuring zero network latency and 100% offline availability in field and desktop workflows.
