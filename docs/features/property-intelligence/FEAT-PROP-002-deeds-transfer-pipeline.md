<!--
FILE: docs/features/property-intelligence/FEAT-PROP-002-deeds-transfer-pipeline.md
PURPOSE: Level B Feature Brief for Deeds Office Registered Transfer Pipeline & Price Velocity Tracker.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Feature Brief)
-->

# FEAT-PROP-002 — Registered Deeds Transfers & Price Velocity Tracker

## Document Control
- **Status:** `PARTIAL` (Target Wave 3)
- **Priority:** `P2` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** Data Platform Lead / Financial Modeling Analyst
- **Product Domain:** Property Intelligence & Identity (`PROP`)
- **Source Documents:** `SRC-004`, `SRC-016`, `SRC-025`, `SRC-027` (REV-05)

---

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
