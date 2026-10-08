<!--
FILE: docs/features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md
PURPOSE: Level B Feature Brief for Heritage Protection Overlay Zone (HPOZ) & Section 34 Screener.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Feature Brief)
-->

# FEAT-PLAN-002 — Heritage Protection Overlay (HPOZ) & Section 34 Screener

## Document Control
- **Status:** `PLANNED` (Target Wave 3)
- **Priority:** `P2` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** Town Planning Architect / Legal Regulatory Analyst
- **Product Domain:** Town Planning & Zoning (`PLAN`)
- **Source Documents:** `SRC-001`, `SRC-007`, `SRC-025`

---

## 1. Value Proposition & Customer Problem
In historic Cape Town suburbs (City Bowl, Bo-Kaap, Wynberg, Simon's Town), alterations or demolitions of structures older than 60 years require formal permits from Heritage Western Cape (HWC) under Section 34 of the National Heritage Resources Act (NHRA Act 25 of 1999). Additionally, properties situated within municipal Heritage Protection Overlay Zones (HPOZ) are subject to strict aesthetic guidelines and tribunal hearings. Discovering these restrictions late halts development projects for 6 to 12 months.

---

## 2. Target Users & Commercial Mechanism
- **Target Users:** Architects, Residential Renovation Buyers, Urban Developers, Town Planners.
- **Commercial Packaging:** Included in Professional and Team subscriptions; compiled as a dedicated compliance section in Due Diligence Dossiers.

---

## 3. Scope & Key Capabilities
- Spatial intersection with City of Cape Town Heritage Protection Overlay Zones (`DATA-006`).
- Automatic calculation of estimated structure age based on historical building plan index or cadastre registration date.
- Heritage Grading classification lookup (Grade I, II, IIIA, IIIB, IIIC, Not Conservation-Worthy).
- Trigger alert: "Section 34 Trigger: Structure > 60 years old. HWC Demolition Permit Required."

---

## 4. Architectural & Data Dependencies
- **Data Dependency:** `DATA-006` (CoCT HPOZ Layer & Provincial Heritage Register).
- **Research Spikes:** `RES-007` (HWC Structure Age Data Access).

---

## 5. Critical Unknowns & Research Gates
- Availability of complete building construction year metadata across municipal cadastre records.

---
*End of Feature Brief FEAT-PLAN-002*
