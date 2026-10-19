<!--
FILE: docs/features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md
PURPOSE: Level B Feature Brief for Heritage Protection Overlay Zone (HPOZ) & Section 34 Screener.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Brief)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-PLAN-002 — Heritage Protection Overlay (HPOZ) & Section 34 Screener

## Document Control
- **Status:** `PROPOSED` — documented intent/research; implementation readiness and evidence gates remain open.
- **Priority:** `P2` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** Town Planning Architect / Legal Regulatory Analyst
- **Product Domain:** Town Planning & Zoning (`PLAN`)
- **Source Documents:** `SRC-001`, `SRC-007`, `SRC-025`

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `documented-unverified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** RESEARCH FIRST; DATA-006 and RES-007.
- **Required boundary:** HPOZ membership, heritage grading and reliable structure age are separate evidence fields. Cadastre registration date is not construction year. Obtain qualified review of legal trigger wording.
- **Acceptance / adverse case:** Unknown age remains unknown; outside a mapped HPOZ is not heritage-clear; a 60-year age flag is a review prompt until applicability/exemptions are checked against the current source.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Value Proposition & Customer Problem
In historic Cape Town suburbs (City Bowl, Bo-Kaap, Wynberg, Simon's Town), alterations or demolitions of structures older than 60 years require formal permits from Heritage Western Cape (HWC) under Section 34 of the National Heritage Resources Act (NHRA Act 25 of 1999). Additionally, properties situated within municipal Heritage Protection Overlay Zones (HPOZ) are subject to strict aesthetic guidelines and tribunal hearings. Discovering these restrictions late halts development projects for 6 to 12 months.

---

## 2. Target Users & Commercial Mechanism
- **Target Users:** Architects, Residential Renovation Buyers, Urban Developers, Town Planners.
- **Commercial Packaging:** Included in Professional and Team subscriptions; compiled as a dedicated compliance section in Due Diligence Dossiers.

---

## 3. Scope & Key Capabilities
- Spatial intersection with City of Cape Town Heritage Protection Overlay Zones (`DATA-006`).
- Record structure age only from an appropriate dated source; cadastre registration date must not stand in for construction year.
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
