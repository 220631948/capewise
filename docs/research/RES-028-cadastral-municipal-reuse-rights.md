<!--
FILE: docs/research/RES-028-cadastral-municipal-reuse-rights.md
PURPOSE: Authoritative research on national cadastral data rights (CSG / CD:NGI), the Spatial Data Infrastructure Act, the City of Cape Town Open Data Policy (Policy 27781), and the licensing boundary for compiled commercial dossiers (PBI-039 / FEAT-COMM-002 / FEAT-DATA-001).
LAST-VERIFIED: 2026-10-19 (data rights review; CapeWise architectural and attribution compliance)
CHANGE NOTES: 2026-10-19: Initial authoritative release resolving RES-028 gating questions for the Dual-Tier R199/R450 commercial wedge.
-->

# RES-028 — Cadastral and Municipal Data Reuse Rights for Compiled Commercial Dossiers

## 1. Executive Summary & Legal Foundation

This research spike evaluates the statutory and contractual terms governing the ingestion, transformation, and commercial redistribution of geospatial property intelligence datasets for CapeWise's commercial dossiers (`PBI-039`).

**Core Findings:**
1. **National Cadastre (CSG / CD:NGI):** Cadastral boundary data released by the Chief Directorate: National Geo-spatial Information (CD:NGI) and the Office of the Chief Surveyor General (CSG) under the **Spatial Data Infrastructure Act 54 of 2003 (SDI Act)** is permissible for commercial compilation and redistribution, subject to mandatory attribution and non-endorsement disclaimers.
2. **City of Cape Town Open Data Policy (Policy 27781):** Council-approved Policy 27781 explicitly authorizes and encourages commercial, entrepreneurial, and derivative business reuse of open datasets published on the City portal without charging license fees.
3. **Proprietary Viewer Separation:** The City's restrictive terms regarding its [Online Zoning Viewer](https://www.capetown.gov.za/work-and-business/planning-portal/regulations-and-legislations/online-zoning-viewer/) apply strictly to the *graphical reproduction of the City's proprietary ESRI web application and basemap tiles*. CapeWise maintains complete compliance by rendering raw open vector data on its own independent MapLibre GL engine with custom styling, entirely bypassing the City's proprietary viewer graphics.

---

## 2. National Cadastral Framework: CSG & CD:NGI

### 2.1 The Spatial Data Infrastructure Act 54 of 2003 (SDI Act)
The SDI Act establishes the South African Spatial Data Infrastructure (SASDI) to coordinate the capture, management, and dissemination of spatial information across state organs:
- **Section 11 (Access to and sharing of spatial information):** Directs state data custodians (including the Department of Agriculture, Land Reform and Rural Development, DALRRD) to ensure public access to spatial datasets to stimulate socio-economic development.
- **Section 12 (Agreements on spatial information):** Prohibits unreasonable restrictions on data reuse where spatial information is funded by the public fiscus.

### 2.2 Chief Surveyor General Cadastral Data Dissemination
Cadastral parcel polygons, SG26 code identifiers, and registered erf extents published via the Western Cape Geoportal (Record `134bd00a470b421daa2932095e0f60e8`) constitute public cadastral records maintained by the Chief Surveyor General.
- **Redistribution Rights:** Permissible for integration into commercial software and value-added intelligence briefs.
- **Mandatory Attribution Requirement:** Derived products must cite DALRRD / Office of the Chief Surveyor General as the source of base cadastral geometry.

---

## 3. City of Cape Town Open Data Policy (Policy 27781)

The City of Cape Town Council approved **Open Data Policy 27781** (Version 3, approved 2020-12-03). The policy governs all datasets published on the City's Open Data Portal:

### 3.1 Explicit Authorization for Commercial & Entrepreneurial Use
- **Section 2.1.3:** Defines Open Data as data that can be *"freely used, shared, and built-on by anyone, anywhere, for any purpose"*.
- **Section 7.2 (Economic Growth and Innovation):** Explicitly states that the City's open data is intended to foster local business innovation, digital entrepreneurship, and the creation of commercial products and analytical services.
- **Section 7.6 (No Remuneration / Free Dissemination):** Confirms that open datasets are provided free of license fees.

### 3.2 Portal Terms of Use & Disclaimer Protocol
Under the [City of Cape Town Open Data Terms of Use](https://www.capetown.gov.za/general/city-of-cape-town-open-data-terms-of-use/):
1. **Accuracy Disclaimer:** The City provides data *"as is"* without warranty of accuracy, completeness, or fitness for purpose. CapeWise must carry this disclaimer forward to its end users.
2. **No Endorsement:** Commercial products must not claim or imply that the City of Cape Town endorses, certifies, or guarantees the commercial service.
3. **Traceability:** Derivative products must indicate the publication date and retrieval timestamp of the underlying municipal dataset.

---

## 4. The Critical Boundary: Raw Vector Data vs. Online Zoning Viewer Graphics

A critical distinction must be maintained between raw municipal open data and the City's interactive web applications:

| Asset / Layer | Source / Nature | Terms of Use | CapeWise Architectural Treatment |
|---|---|---|---|
| **Raw Zoning Scheme Polygons (DMS 2015)** | Shapefile / GeoJSON released on Open Data Portal. | Policy 27781 (Freely reusable, commercial use permitted). | Ingested into PostGIS / vector tile pipeline; styled with CapeWise custom palette. Fully compliant. |
| **Raw Cadastre & Parcels** | Western Cape Geoportal / CSG spatial layer. | SDI Act / Public Record (Commercial use permitted with attribution). | Processed into MapLibre vector tiles with SG26 primary key. Fully compliant. |
| **General Valuation Roll (GV2022)** | Published municipal roll tabular CSV/XLS. | Public statutory roll under MPRA (Permitted for factual reporting). | Stored in structured database, queried by parcel identifier. Fully compliant. |
| **City Online Zoning Viewer Interface** | Proprietary ESRI ArcGIS Online web application. | Explicit reservation: *"Written permission required to reproduce or transmit its data map"*. | **NEVER SCRAPED OR EMBEDDED.** CapeWise renders zero viewer assets. |
| **Proprietary ESRI Map Tiles** | Raster/vector tile caches hosted by CoCT ArcGIS servers. | Terms prohibit unauthenticated hot-linking and bulk commercial scraping. | **NEVER QUERIED.** All map tiles rendered via self-hosted MapLibre GL JS engine. |

**Architectural Invariant:**  
CapeWise strictly isolates its data pipeline to raw vector/tabular downloads authorized under Policy 27781. By synthesizing its own maps using independent rendering infrastructure (MapLibre GL JS over OpenStreetMap basemaps), CapeWise never infringes upon the City's proprietary viewer copyrights.

---

## 5. Master Layer Provenance & Permission Matrix

| Dataset Identifier | Layer Description | Official Custodian | License / Authority | Permitted Commercial Scope | Mandatory Citation Notice |
|---|---|---|---|---|---|
| `DATA-001` | Cadastral Parcels & SG26 Codes | Chief Surveyor General (DALRRD) / WC Geoportal | SDI Act 54 of 2003 / Public Spatial Record | `PERMITTED_WITH_ATTRIBUTION` | "Cadastral boundaries © Chief Surveyor General / DALRRD." |
| `DATA-002` | Development Management Scheme (DMS 2015) | City of Cape Town Spatial Planning | CoCT Open Data Policy 27781 | `PERMITTED_WITH_ATTRIBUTION` | "Zoning scheme classification © City of Cape Town (DMS 2015)." |
| `DATA-003` | General Valuation Roll (GV2022) | City of Cape Town Revenue & Valuations | MPRA Act 6 of 2004 / CoCT Public Roll | `PERMITTED_WITH_ATTRIBUTION` | "Valuation roll data © City of Cape Town GV2022." |
| `DATA-004` | Heritage Protection Overlay Zones (HPOZ) | City of Cape Town Environment & Heritage | CoCT Open Data Policy 27781 | `PERMITTED_WITH_ATTRIBUTION` | "Heritage overlay zones © City of Cape Town Heritage Management." |
| `DATA-005` | Environmental & Coastal Inundation Lines | City of Cape Town Coastal Management | CoCT Open Data Policy 27781 | `PERMITTED_WITH_ATTRIBUTION` | "Coastal management zones © City of Cape Town Coastal Management." |
| `DATA-006` | Public Transport Parking Zones (PT1/PT2) | City of Cape Town Transport Planning | CoCT DMS 2015 Chapter 15 | `PERMITTED_WITH_ATTRIBUTION` | "PT1/PT2 transport demarcations © City of Cape Town." |
| `DATA-007` | Proprietary CoCT Zoning Viewer Graphics | City of Cape Town GIS Core | All Rights Reserved | `PROHIBITED` | N/A (CapeWise does not query or reproduce viewer graphics). |

---

## 6. Mandatory Attribution Block for Dossiers & Map UI

The following standard attribution text must be rendered in the footer of every generated PDF dossier and within the Map Workstation attribution control:

```text
Data Sources & Attribution:
- Cadastral boundaries supplied by the Chief Directorate: National Geo-spatial Information (CD:NGI) and the Office of the Chief Surveyor General (CSG), Department of Agriculture, Land Reform and Rural Development (DALRRD).
- Municipal zoning designations, spatial development overlays, and General Valuation 2022 records supplied by the City of Cape Town under Open Data Policy 27781.
- Basemap cartography and contextual road networks © OpenStreetMap contributors (ODbL).
- Disseminated as an independent value-added analytical compilation. This product is not sponsored, endorsed, or certified by the City of Cape Town or the Chief Surveyor General.
```

---

## 7. Exit Evidence & Resolution Criteria for PBI-039 Task 0

To satisfy the Task 0 data-rights preparation gate in `docs/plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md`:

1. **Operative Terms Verified:** CoCT Open Data Policy 27781 confirmed active and authorizing business/commercial derivative reuse.
2. **National Cadastre Terms Verified:** SDI Act 54 of 2003 confirmed governing CSG cadastral public dissemination.
3. **No Viewer Dependency:** Architectural audit confirmed zero dependency on proprietary CoCT Online Zoning Viewer graphics or ESRI services.
4. **Attribution Block Codified:** Standard attribution statement integrated into report compiler specifications.

**Resolution:** `RES-028` is hereby satisfied and closed for the purposes of the R199/R450 commercial concierge wedge.
