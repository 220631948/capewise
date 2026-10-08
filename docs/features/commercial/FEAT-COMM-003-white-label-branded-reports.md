<!--
FILE: docs/features/commercial/FEAT-COMM-003-white-label-branded-reports.md
PURPOSE: Level B Feature Brief for White-Label & Branded Corporate Reports.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Feature Brief)
-->

# FEAT-COMM-003 — White-Label & Branded Corporate Reports

## Document Control
- **Status:** `PROPOSED` (Target Wave 4)
- **Priority:** `P3` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** Enterprise Product Specialist / Frontend Design Lead
- **Product Domain:** Commercial & Monetization (`COMM`)
- **Source Documents:** `SRC-010`, `SRC-025`, `SRC-026`

---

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
- Retains small tamper-evident cryptographic seal badge: *"Verified by CapeWise Trust Ledger"*.

---

## 4. Architectural & Data Dependencies
- **Parent Feature:** `FEAT-REP-001` (Due Diligence Dossier).
- **Technical Enablers:** `ENAB-003` (Tenant Settings), `ENAB-006` (PDF Generation Pipeline).

---

## 5. Critical Unknowns & Research Gates
- Agency demand elasticity: Assessing whether branding justifies a R1,500/mo tier premium.

---
*End of Feature Brief FEAT-COMM-003*
