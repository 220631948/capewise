<!--
FILE: docs/features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md
PURPOSE: Level B Feature Brief for Environmental Hazard & Climate Screener (Floods & Coastal Setbacks).
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Brief)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-SPAT-002 — Environmental Hazard & Climate Screener

## Document Control
- **Status:** `PROPOSED` — documented intent/research; implementation readiness and evidence gates remain open.
- **Priority:** `P2` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** Senior GIS Specialist / Environmental Risk Analyst
- **Product Domain:** Spatial Analysis & GIS (`SPAT`)
- **Source Documents:** `SRC-007`, `SRC-016`, `SRC-025`, `SRC-026`

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `documented-unverified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** RESEARCH FIRST; DATA-007 validity and source review.
- **Required boundary:** Describe mapped intersections at dataset scale/date. Missing coverage, outside extent and failed retrieval differ from no intersection; weather/DEM cannot replace official hazard evidence.
- **Acceptance / adverse case:** Outside layer extent shows UNAVAILABLE; no intersection reads no mapped intersection in named dataset; unknown accuracy/boundary touch requires review; no certified flood-clear badge.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Value Proposition & Customer Problem
Properties across metropolitan Cape Town face acute climate vulnerabilities: 1:50 and 1:100 year riverine floodlines, coastal management setback lines, sea-level rise erosion, and mountain wildfire buffer zones. Commercial banks and property underwriters increasingly require climate risk screening during mortgage due diligence. Currently, buyers must manually search regional water affairs documents.

---

## 2. Target Users & Commercial Mechanism
- **Target Users:** Property Underwriters, Insurance Risk Assessors, Coastal Property Buyers, Conveyancers.
- **Commercial Packaging:** Included as a source-qualified screening section in the Evidence-Sealed Due Diligence Dossier (`FEAT-REP-001`) and in Professional / Team subscriptions.

---

## 3. Scope & Key Capabilities
- Ingestion of provincial 1:50 and 1:100 year flood risk vector layers (`DATA-007`).
- Ingestion of City of Cape Town Coastal Management Setback lines.
- Automated spatial intersection check: Computes if parcel boundary overlaps any hazard zone.
- Risk summary badge: "Mapped intersection / No mapped intersection / Unknown coverage — source and date".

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
