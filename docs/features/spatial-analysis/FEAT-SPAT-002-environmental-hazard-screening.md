<!--
FILE: docs/features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md
PURPOSE: Level B Feature Brief for Environmental Hazard & Climate Screener (Floods & Coastal Setbacks).
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Feature Brief)
-->

# FEAT-SPAT-002 — Environmental Hazard & Climate Screener

## Document Control
- **Status:** `PLANNED` (Target Wave 3)
- **Priority:** `P2` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** Senior GIS Specialist / Environmental Risk Analyst
- **Product Domain:** Spatial Analysis & GIS (`SPAT`)
- **Source Documents:** `SRC-007`, `SRC-016`, `SRC-025`, `SRC-026`

---

## 1. Value Proposition & Customer Problem
Properties across metropolitan Cape Town face acute climate vulnerabilities: 1:50 and 1:100 year riverine floodlines, coastal management setback lines, sea-level rise erosion, and mountain wildfire buffer zones. Commercial banks and property underwriters increasingly require climate risk screening during mortgage due diligence. Currently, buyers must manually search regional water affairs documents.

---

## 2. Target Users & Commercial Mechanism
- **Target Users:** Property Underwriters, Insurance Risk Assessors, Coastal Property Buyers, Conveyancers.
- **Commercial Packaging:** Included as a certified risk section in the Evidence-Sealed Due Diligence Dossier (`FEAT-REP-001`) and in Professional / Team subscriptions.

---

## 3. Scope & Key Capabilities
- Ingestion of provincial 1:50 and 1:100 year flood risk vector layers (`DATA-007`).
- Ingestion of City of Cape Town Coastal Management Setback lines.
- Automated spatial intersection check: Computes if parcel boundary overlaps any hazard zone.
- Risk summary badge: "Flood Risk: None / Low / Severe (1:50 Year Inundation)".

---

## 4. Architectural & Data Dependencies
- **Data Dependency:** `DATA-007` (WCG Floodlines & Coastal Vectors).
- **Technical Enablers:** Turf.js spatial intersection pipeline (`@turf/intersect`).
- **Parent Dossier:** `FEAT-REP-001`.

---

## 5. Critical Unknowns & Research Gates
- Freshness and vector accuracy of provincial water catchment floodline shapefiles.
- Statutory liability of false negative flood declarations; mitigated via standard advisory disclaimers.

---
*End of Feature Brief FEAT-SPAT-002*
