<!--
FILE: docs/features/commercial/FEAT-COMM-003-white-label-branded-reports.md
PURPOSE: Level B Feature Brief for White-Label & Branded Corporate Reports.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Brief)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-COMM-003 — White-Label & Branded Corporate Reports

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P3` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** Enterprise Product Specialist / Frontend Design Lead
- **Product Domain:** Commercial & Monetization (`COMM`)
- **Source Documents:** `SRC-010`, `SRC-025`, `SRC-026`

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** LATER; branding demand and repeat workflow evidence first.
- **Required boundary:** Branding may change presentation but cannot hide source attribution, uncertainty, report revision or reviewer responsibility. Reuse REP-001 rendering rather than a parallel report engine.
- **Acceptance / adverse case:** A tenant cannot select another tenant’s logo or report; hostile SVG/custom text is rejected or sanitized; a low-contrast brand color falls back to accessible presentation.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Value Proposition & Customer Problem
Major real estate agencies (Pam Golding, Rawson, Seeff) and town planning consultancies present due diligence dossiers to high-net-worth clients and institutional boards. They require reports to showcase their corporate logos, corporate hex colors, and custom disclaimers rather than CapeWise default branding.

---

## 2. Target Users & Commercial Mechanism
- **Target Users:** Corporate Real Estate Franchises, Architectural Practices, Institutional Broking Houses.
- **Commercial Packaging:** Exclusive to Team Tier (R2,450/mo) and Enterprise Tier. Drives tier expansion.

---

## 3. Scope & Key Capabilities
- Tenant branding settings view in organization admin (`/app/settings/branding`).
- Upload corporate logo (SVG/PNG) stored in Azure Blob Storage.
- Custom corporate disclaimer and primary accent color customization.
- Dynamic injection into `pdf-lib` header and footer templates during dossier generation.
- Retains small tamper-evident cryptographic seal badge: a precise integrity label only after REP-002 artifact verification acceptance; source truth is a separate question.

---

## 4. Architectural & Data Dependencies
- **Parent Feature:** `FEAT-REP-001` (Due Diligence Dossier).
- **Technical Enablers:** `ENAB-003` (Tenant Settings), `ENAB-006` (PDF Generation Pipeline).

---

## 5. Critical Unknowns & Research Gates
- Agency demand elasticity: Assessing whether branding justifies a R1,500/mo tier premium.

---
*End of Feature Brief FEAT-COMM-003*
