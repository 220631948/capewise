<!--
FILE: docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md
PURPOSE: Level B Feature Brief for Pay-Per-Export Transactional Checkout.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Feature Brief)
-->

# FEAT-COMM-002 — Pay-Per-Export Transactional Checkout

## Document Control
- **Status:** `PLANNED` (Target Wave 1)
- **Priority:** `P1` | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** FinOps Engineer / Conversion Rate Optimization Lead
- **Product Domain:** Commercial & Monetization (`COMM`)
- **Source Documents:** `SRC-013`, `SRC-025`, `SRC-026`

---

## 1. Value Proposition & Customer Problem
Casual homebuyers, conveyancers handling infrequent Cape Town matters, and one-off investors need an unwatermarked, evidence-sealed property due diligence dossier but refuse to commit to an ongoing monthly subscription (R850/mo). A frictionless, one-click transactional checkout captures this long-tail demand.

---

## 2. Target Users & Commercial Mechanism
- **Target Users:** Private Homebuyers, Occasional Conveyancers, Individual Sellers.
- **Commercial Packaging:** One-off transaction priced at **R350 per unwatermarked PDF dossier** (or R450 for commercial valuation objection packs).

---

## 3. Scope & Key Capabilities
- One-click checkout modal directly embedded in the parcel detail drawer (`RightDetailDrawer.tsx`).
- Instant payment via PayFast (Credit Card / Instant EFT) or Stripe.
- Post-payment issuance of an authenticated, cryptographically signed 24-hour download token.
- Immediate automated download triggering upon redirect back to CapeWise.

---

## 4. Architectural & Data Dependencies
- **Technical Enablers:** `ENAB-004` (Payment Gateway Engine), `ENAB-005` (Entitlements), `FEAT-REP-001` (Dossier Engine).
- **Research Spikes:** `RES-003` (Conveyancer Willingness-to-Pay Price Elasticity).

---

## 5. Critical Unknowns & Research Gates
- Merchant fee overhead on single R350 transactions (PayFast charges ~3.5% + R2.00).

---
*End of Feature Brief FEAT-COMM-002*
