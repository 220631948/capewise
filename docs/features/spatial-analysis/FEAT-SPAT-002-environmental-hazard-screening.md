<!--
FILE: docs/features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md
PURPOSE: Level B Feature Brief for Environmental Hazard & Climate Screener (Floods & Coastal Setbacks).
LAST-VERIFIED: 2026-11-02 (PBI-016 implemented and verified locally; 25/25 tests passing in 2 suites)
AUTHORITY: High (Product Feature Brief)
CHANGE NOTES:
  - 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - 2026-11-02 (SPEC-UPDATE-085 / PBI-016): Implemented and verified locally across 7 TDD phases under `feat/pbi-016-flood-screener` (QDR-088 quad-state verdict, QDR-071 UTM Zone 34S metric distance, zero "clear" badge enforcement, PostGIS migration, authenticated Express routes POST & GET /api/spatial/parcels/:sg26/environmental-hazard, mapLayerRegistry entry, and EnvironmentalHazardCard UI). Verified: 25/25 tests passing.
-->

# FEAT-SPAT-002 — Environmental Hazard & Climate Screener

## Document Control
- **Status:** `CURRENT` (implemented and verified locally under PBI-016; 25/25 tests pass; total repo tests 476/476)
- **Priority:** `P2` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** Senior GIS Specialist / Environmental Risk Analyst
- **Product Domain:** Spatial Analysis & GIS (`SPAT`)
- **Source Documents:** `SRC-007`, `SRC-016`, `SRC-025`, `SRC-026`

---

## Portfolio disposition — 2026-11-02

- **Evidence classification:** `verified-locally`. Evaluated against 25 automated TDD & component tests (`scripts/pbi016.environmental_hazard.test.ts` 20/20, `EnvironmentalHazardCard.unit.test.ts` 5/5) and total repository test suite (476/476 PASS).
- **Sequence / buyer outcome:** Implemented via static seed offline fallback (`coctEnvironmentalHazards.ts`) and PostGIS UTM Zone 34S function (`environmental_hazards.sql`).
- **Required boundary:** Describes mapped intersections at dataset scale/date. Missing coverage and unmapped micro-catchments return `NO_MAPPED_INTERSECTION` with explicit statutory caveat; no certified flood-clear badge.
- **Acceptance / adverse case:** Outside layer extent / unmapped returns NO_MAPPED_INTERSECTION; Null Island returns UNKNOWN; direct intersection returns HAZARD_INTERSECTS; 100m proximity returns BUFFER_PROXIMITY; zero "clear" or "flood-safe" badges.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md), [plan](../../plans/2026-10-31-feat-spat-002-environmental-flood-screener-tdd-plan.md). Remaining architecture and performance figures below are verified against active code.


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
