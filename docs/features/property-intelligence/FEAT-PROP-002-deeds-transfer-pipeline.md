<!--
FILE: docs/features/property-intelligence/FEAT-PROP-002-deeds-transfer-pipeline.md
PURPOSE: Level B Feature Brief for Deeds Office Registered Transfer Pipeline & Price Velocity Tracker.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Brief)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-PROP-002 — Registered Deeds Transfers & Price Velocity Tracker

## Document Control
- **Status:** `PROPOSED` — documented intent/research; implementation readiness and evidence gates remain open.
- **Priority:** `P2` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** Data Platform Lead / Financial Modeling Analyst
- **Product Domain:** Property Intelligence & Identity (`PROP`)
- **Source Documents:** `SRC-004`, `SRC-016`, `SRC-025`, `SRC-027` (REV-05)

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `documented-unverified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** RESEARCH FIRST; licensed feed, dates and reuse permission.
- **Required boundary:** Separate asking price, transfer consideration, registration date and agreement date. Preserve corrections, non-arm’s-length flags, duplicates and unit/parent identities before trend calculations.
- **Acceptance / adverse case:** A duplicate/corrected sale is not double-counted; a listing cannot become a registered transfer; inadequate sample coverage withholds a suburb trend rather than fabricating certainty.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Value Proposition & Customer Problem
Listing portals show asking prices that deviate by 15%–30% from registered transfer prices. Investors and property valuers need actual registered sales history from the Deeds Office to determine true market velocity, price per square meter growth trends, and historical capital appreciation.

---

## 2. Target Users & Commercial Mechanism
- **Target Users:** Property Valuers, Real Estate Economists, Commercial Acquisition Directors.
- **Commercial Packaging:** Included in Professional (R850/mo) and Team (R2,450/mo) subscriptions. Gated on free tiers.

---

## 3. Scope & Key Capabilities
- Ingestion of monthly Cape Town deeds transfer records from commercial data providers (`DATA-004`).
- Price per m² trend charts across allotment areas over 5-year and 10-year rolling windows.
- Suburb turnover velocity metrics (number of transfers registered per quarter).
- Automated POPIA filtering stripping natural person identities before client delivery (`RISK-001`).

---

## 4. Architectural & Data Dependencies
- **Data Dependency:** `DATA-004` (Deeds Office feed). **Hard prerequisite.**
- **Technical Enablers:** `ENAB-010` (Background Ingestion Worker), `ENAB-012` (Search Sync).
- **Research Spikes:** `RES-002` (POPIA Anonymization Standards).

---

## 5. Critical Unknowns & Research Gates
- Final vendor API pricing per 1,000 deeds transfer queries (`RES-004`).
- Historical backfill licensing terms for 2015–2025 Western Cape transfer data.

---
*End of Feature Brief FEAT-PROP-002*
